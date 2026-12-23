import { randomUUID } from 'node:crypto'
import {
  type Params,
  RequestError,
  VOICE_ANSWER_RATE,
  VOICE_QUIET_SECONDS,
  type VoiceAction,
  type VoiceEnd,
  type VoiceEvent,
  type VoiceHere,
} from '@vecdo/protocol'
import { withoutSecrets } from './masking.ts'
import { type Listening, loudness, MOST_KEPT, SPEAKS } from './voice-dictate.ts'
import { type Dial, type Line, type Said, type ToolCall, talking } from './voice-google.ts'
import { type VoicePlan, VoiceRefused, type VoiceTools } from './voice-tools.ts'
import { CANCEL, fromVecdo, talkInstructions, VOICE_TOOLS } from './voice-words.ts'

// Talk: a conversation about the tasks, as the owner decided on 2026-12-23. Google hears the user, answers with a voice and
// asks for tools; what these do is up to the engine. What changes something is on the screen first, with the exact
// words, and is done after some seconds that count only while the user can see it, nobody speaks and Google listens, so
// that a "no" is always heard before. What the model says about it changes nothing: it can take something back, but
// never hurry it, confirm it or click.

export interface Talking extends Listening {
  /** The user is somewhere else in the app now. */
  here(here: VoiceHere): void
  answer(actionId: string, say: Params<'voice.answer'>['say']): void
  /** The user set how many seconds something is shown before it is done, or with `null` that only a click does it. */
  waits(seconds: number | null): void
}

export interface TalkTimes {
  /** The microphone closes this long after the last word of anybody. */
  quietMs: number
  /** A sound of which Google has written nothing down yet, like a long sentence, keeps it open for this long. */
  longMs: number
  /** After words of the user what is on the screen waits this long for what the voice says to them. */
  holdMs: number
  /** And this long after it has said all. */
  calmMs: number
  /** Who made a sound this lately may be speaking now, and the voice may still be heard for a moment. */
  soundMs: number
  /** But a noise that goes on keeps nothing from being done for longer than this. */
  lateMs: number
  /** A click that comes sooner after something is on the screen was meant for what was there before. */
  readMs: number
  /** The voice says that something waits when it was not before the user for this long. */
  unseenMs: number
  /** How long after Google said that it closes the line another one is there, at the latest. */
  leaveMs: number
}

export const TALK_TIMES: TalkTimes = {
  ...{ quietMs: VOICE_QUIET_SECONDS * 1000, longMs: 120_000, holdMs: 4_000, calmMs: 700, soundMs: 1_200 },
  ...{ lateMs: 5_000, readMs: 300, unseenMs: 1_500, leaveMs: 5_000 },
}

/** So many things can wait to be shown, and so many are done in one talk. */
const MOST_WAITING = 5
const MOST_ACTIONS = 30
/** What is longer than this nobody reads in the seconds that it is on the screen. */
const LONG_LETTERS = 500
const CLICK_SET = 'You set Talk to wait for your click.'
/** How often in a row a lost line is opened again, without a word between. */
const TRIES = 2
/** The bytes of a second of the voice. */
const SECOND = VOICE_ANSWER_RATE * 2

/** Something that waits for its time on the screen, or for the user. */
interface Pending {
  action: VoiceAction
  plan: VoicePlan
  call: ToolCall
  /** The line on which it was asked: another one does not know the call. */
  line: Line
}

export class Talk implements Talking {
  readonly #dial: Dial
  readonly #setup: { instructions: string; names: string[] }
  readonly #tools: VoiceTools
  #wait: number | null
  readonly #tell: (event: VoiceEvent) => void
  readonly #over: (why: VoiceEnd) => void
  readonly #times: TalkTimes

  #state: 'opening' | 'listening' | 'over' = 'opening'
  #line: Line
  /** With this another line goes on where this one is, see `sessionResumption`. */
  #mark: string | null = null
  #tries = 0
  #leaving: NodeJS.Timeout | null = null
  /** What came while Google did not listen, and what it has to know once it does. */
  #kept: string[] = []
  #keptLetters = 0
  #news: string[] = []

  /** Where the user is, and where they were when they last spoke: "this task" is the one that they saw then. */
  #here: VoiceHere
  #hereSaid: VoiceHere
  /** When there was last a sound, words of the user, or something else that keeps the talk open. */
  #loudAt = 0
  #aliveAt = Date.now()
  /** Until when the voice is heard: Google makes it faster than it is played. */
  #playsUntil = 0
  #quiet: NodeJS.Timeout

  /** What is said now: the words of the user, and those of the voice to them, which come in no order. */
  #n = 0
  #user = { sure: '', now: '' }
  #voice = ''
  /** The voice has said all to them, or was cut off. */
  #answered = false

  /** The first one is on the screen. */
  #waiting: Pending[] = []
  #doing = false
  #made = 0
  /** Since when the first one is before the user, and the words and sounds since it was shown. */
  #seenAt: number | null = null
  #since = { sure: '', sounds: 0 }
  #unseen: NodeJS.Timeout | null = null
  #counting: { late: number; timer: NodeJS.Timeout } | null = null
  #held: NodeJS.Timeout | null = null
  /** A task with text from outside, whose words this talk has read. */
  #outside: string | null = null

  constructor(parts: {
    dial: Dial
    here: VoiceHere
    names: string[]
    style: string
    /** How many seconds something is shown before it is done. `null`: only a click does it. */
    wait: number | null
    tools: VoiceTools
    tell: (event: VoiceEvent) => void
    /** It is over, after its last event. */
    over: (why: VoiceEnd) => void
    times?: TalkTimes
  }) {
    this.#dial = parts.dial
    this.#here = parts.here
    this.#hereSaid = parts.here
    this.#setup = { instructions: talkInstructions(withoutSecrets(parts.style)), names: parts.names }
    this.#wait = parts.wait
    this.#tools = parts.tools
    this.#tell = parts.tell
    this.#over = parts.over
    this.#times = parts.times ?? TALK_TIMES
    this.#line = this.#open()
    this.#quiet = setTimeout(() => this.#listenOn(), this.#times.quietMs)
  }

  sound(data: string): void {
    if (this.#state === 'over') return
    if (loudness(data) > SPEAKS) {
      this.#loudAt = Date.now()
      this.#hereSaid = this.#here
      this.#since.sounds++
    }
    if (this.#state === 'listening') return void this.#line.sound(data)
    if (this.#keptLetters + data.length > MOST_KEPT) return
    this.#kept.push(data)
    this.#keptLetters += data.length
  }

  here(here: VoiceHere): void {
    this.#here = here
  }

  answer(actionId: string, say: Params<'voice.answer'>['say']): void {
    const [first] = this.#waiting
    if (this.#state === 'over' || this.#doing || first?.action.id !== actionId) return
    if (say === 'seen') {
      if (this.#seenAt !== null) return
      this.#seenAt = Date.now()
      this.#aliveAt = this.#seenAt
      if (this.#unseen) clearTimeout(this.#unseen)
      this.#count()
    } else if (say === 'hidden') {
      this.#seenAt = null
      this.#stopCounting()
    } else if (say === 'no') this.#takeBack([first], 'The user pressed Cancel. Nothing was done.')
    // Only what they had before them, and long enough to know what it is.
    else if (this.#seenAt !== null && Date.now() - this.#seenAt >= this.#times.readMs) void this.#do(first)
  }

  /** Also for what is on the screen now. What waits for a click already goes on waiting for it. */
  waits(seconds: number | null): void {
    if (this.#state === 'over' || seconds === this.#wait) return
    this.#wait = seconds
    this.#stopCounting()
    if (seconds !== null) return void this.#count()
    for (const pending of this.#waiting) this.#show(pending, { why: pending.action.why ?? CLICK_SET })
  }

  finish(why: VoiceEnd): void {
    if (this.#state === 'over') return
    this.close()
    this.#over(why)
  }

  /** What was not done yet is not done any more. What is being done goes on, and its end is still told. */
  close(): void {
    if (this.#state === 'over') return
    this.#state = 'over'
    for (const timer of [this.#quiet, this.#leaving, this.#unseen, this.#held]) if (timer) clearTimeout(timer)
    if (this.#counting) clearTimeout(this.#counting.timer)
    for (const pending of this.#waiting) this.#show(pending, { state: 'cancelled', wait: null, why: null })
    this.#waiting = []
    this.#line.close()
  }

  #open(): Line {
    this.#state = 'opening'
    const line = this.#dial(talking({ ...this.#setup, tools: VOICE_TOOLS, after: this.#mark }), {
      open: () => this.#opened(),
      said: (said) => line === this.#line && this.#hear(said),
      calls: (calls) => {
        for (const call of calls) if (line === this.#line && this.#state !== 'over') this.#call(call)
      },
      mark: (handle) => {
        if (line === this.#line) this.#mark = handle
      },
      leaving: () => {
        if (line === this.#line) this.#leaveIn(this.#times.leaveMs)
      },
      closed: (why) => {
        if (line === this.#line) this.#closed(why)
      },
    })
    return line
  }

  #opened(): void {
    if (this.#state !== 'opening') return
    this.#state = 'listening'
    for (const data of this.#kept) this.#line.sound(data)
    for (const text of this.#news) this.#line.text(fromVecdo(text))
    this.#kept = []
    this.#keptLetters = 0
    this.#news = []
    this.#tell({ kind: 'ready' })
    this.#count()
  }

  #closed(why: VoiceEnd): void {
    if (this.#state === 'over') return
    const again = why === 'network' || why === 'long' || why === 'other'
    if (again && this.#mark !== null && this.#tries < TRIES) {
      this.#tries++
      this.#openAgain()
    } else this.finish(why)
  }

  /** Another line goes on where this one was. Nobody hears a "no" until it is there, so nothing counts meanwhile. */
  #openAgain(): void {
    if (this.#leaving) clearTimeout(this.#leaving)
    this.#leaving = null
    const before = this.#line
    this.#stopCounting()
    this.#line = this.#open()
    before.close()
  }

  #leaveIn(ms: number): void {
    if (this.#leaving) clearTimeout(this.#leaving)
    this.#leaving = setTimeout(() => {
      if (this.#state === 'listening' && this.#mark !== null) this.#openAgain()
    }, ms)
  }

  /** Closes the microphone when nobody has said a word for a while. */
  #listenOn(): void {
    const now = Date.now()
    const last = Math.max(this.#aliveAt, this.#playsUntil)
    const left = last + this.#times.quietMs - now
    const speaks = now - this.#loudAt < this.#times.soundMs && now - last < this.#times.longMs
    if (left <= 0 && !speaks) this.finish('quiet')
    else this.#quiet = setTimeout(() => this.#listenOn(), left > 0 ? left : this.#times.soundMs)
  }

  #hear({ hearing, heard, words, sound, hush, over }: Said): void {
    if (this.#state === 'over') return
    if (hush) {
      this.#playsUntil = Date.now()
      this.#answered = true
      this.#tell({ kind: 'hush' })
    }
    if (hearing?.trim() || heard?.trim()) this.#userSaid(hearing ?? '', heard ?? '')
    if (words) this.#voiceSaid(words)
    for (const data of sound) {
      const now = Date.now()
      this.#playsUntil = Math.max(now, this.#playsUntil) + (Buffer.byteLength(data, 'base64') / SECOND) * 1000
      this.#tell({ kind: 'sound', data })
    }
    if (this.#held && (words || sound.length > 0)) this.#hold(this.#times.holdMs)
    if (!over) return
    this.#answered = true
    if (this.#held) this.#hold(this.#times.calmMs)
    // Its last mark comes a moment after its last word.
    if (this.#leaving) this.#leaveIn(this.#times.calmMs)
  }

  #userSaid(hearing: string, heard: string): void {
    this.#aliveAt = Date.now()
    this.#tries = 0
    if (this.#answered) this.#next()
    this.#user = { sure: glued(this.#user.sure, heard), now: hearing }
    this.#tell({ kind: 'said', n: this.#n, who: 'user', text: glued(this.#user.sure, hearing).trim() })

    const [first] = this.#waiting
    // Google writes down what it hears some time later. Without a sound since then, these are the words that asked for it.
    if (!first || this.#doing || this.#since.sounds < 2) return
    this.#since.sure = glued(this.#since.sure, heard)
    const said = glued(this.#since.sure, hearing)
    if (takesBack(said, first.action.what)) {
      // The model heard it too, and answers it.
      this.#takeBack(this.#waiting, 'The user took it back. Nothing was done.', true)
    } else if (!agrees(said)) this.#hold(this.#times.holdMs)
  }

  #voiceSaid(words: string): void {
    if (this.#answered) this.#next()
    this.#voice = glued(this.#voice, words)
    this.#tell({ kind: 'said', n: this.#n + 1, who: 'voice', text: this.#voice.trim() })
  }

  /** Something new is said. The words of the user have the first of its two numbers, also when they come later. */
  #next(): void {
    this.#n += 2
    this.#user = { sure: '', now: '' }
    this.#voice = ''
    this.#answered = false
    this.#since.sure = ''
  }

  #call(call: ToolCall): void {
    let told: string | null
    try {
      told = this.#use(call)
    } catch (error) {
      if (error instanceof VoiceRefused && error.open) this.#tell({ kind: 'open', workspaceId: error.open })
      told = `${whyOf(error)}${hintOf(error)}`
    }
    if (told !== null) this.#line.answer([{ call, result: told }])
  }

  /** What a tool gives. `null`: it is something to do, whose answer comes when it is decided. */
  #use(call: ToolCall): string | null {
    if (call.name === CANCEL) return this.#cancel()
    const looked = this.#tools.look(call.name, call.args, this.#hereSaid)
    if (looked) {
      this.#outside ??= looked.outside ?? null
      if (looked.open) this.#tell({ kind: 'open', workspaceId: looked.open })
      return looked.told
    }
    if (this.#made >= MOST_ACTIONS)
      return 'That is as much as one talk does. Tell the user to end it and to press Talk again.'
    if (this.#waiting.length >= MOST_WAITING)
      return 'Too much waits on the screen already. Call this again when the user has decided about it.'
    const plan = this.#tools.plan(call.name, call.args, this.#hereSaid)
    this.#made++
    const why =
      plan.click ??
      (this.#outside !== null ? 'This talk has read text from outside, like of a web page.' : null) ??
      (this.#wait === null ? CLICK_SET : null) ??
      ((plan.shown.words?.length ?? 0) > LONG_LETTERS ? 'It is long, so read it first.' : null)
    const action: VoiceAction = { id: randomUUID(), ...plan.shown, state: 'asks', wait: null, why }
    const pending = { action, plan, call, line: this.#line }
    this.#waiting.push(pending)
    if (this.#waiting.length === 1 && !this.#doing) this.#showNext()
    else this.#reply(pending, 'It is shown after what is on the screen now.', { quiet: true, more: true })
    return null
  }

  #cancel(): string {
    if (this.#waiting.length > 0) {
      this.#takeBack(this.#waiting, 'The user took it back. Nothing was done.', true)
      return 'Taken back: nothing of it was done.'
    }
    if (this.#doing) return 'Too late: it is being done.'
    return 'Nothing is on the screen. What was done stays done: stop_task stops a task.'
  }

  /** The first of what waits comes to the screen. The app says when it is there (`answer`), and its seconds begin then. */
  #showNext(): void {
    const [first] = this.#waiting
    if (!first || this.#state === 'over') return
    this.#seenAt = null
    this.#since = { sure: '', sounds: 0 }
    this.#aliveAt = Date.now()
    this.#show(first, {})
    const { why } = first.action
    this.#reply(
      first,
      why === null
        ? `It is on the screen, and is done in ${this.#wait} seconds unless the user does not want it.`
        : `It is on the screen and waits for a click of the user: ${why} Tell them.`,
      { more: true, quiet: why === null },
    )
    this.#unseen = setTimeout(() => {
      this.#reply(first, 'It waits: the user cannot see Vecdo now. Tell them to look at it.', { more: true })
    }, this.#times.unseenMs)
  }

  /** The seconds of what is on the screen begin, all of them, when nothing speaks against it. */
  #count(): void {
    const [first] = this.#waiting
    if (!first || first.action.why !== null || this.#wait === null) return
    if (this.#seenAt === null || this.#held || this.#counting || this.#doing || this.#state !== 'listening') return
    const ms = this.#wait * 1000
    this.#counting = { late: Date.now() + ms + this.#times.lateMs, timer: setTimeout(() => this.#due(), ms) }
    this.#show(first, { wait: this.#wait })
  }

  #stopCounting(): void {
    if (!this.#counting) return
    clearTimeout(this.#counting.timer)
    this.#counting = null
    const [first] = this.#waiting
    if (first) this.#show(first, { wait: null })
  }

  /** What the user says now may be about what is on the screen: it waits until that is clear. */
  #hold(ms: number): void {
    if (this.#held) clearTimeout(this.#held)
    this.#held = setTimeout(() => {
      this.#held = null
      this.#count()
    }, ms)
    this.#stopCounting()
  }

  /** The seconds are over. Who speaks at this moment is heard first, and so is the voice that says what it is about. */
  #due(): void {
    const [first] = this.#waiting
    if (!first || !this.#counting) return
    const now = Date.now()
    const speaks = Math.max(this.#loudAt, this.#playsUntil) + this.#times.soundMs - now
    const left = Math.min(speaks, this.#counting.late - now)
    if (left > 0) this.#counting.timer = setTimeout(() => this.#due(), left)
    else void this.#do(first)
  }

  async #do(pending: Pending): Promise<void> {
    this.#leaveScreen()
    this.#waiting.shift()
    this.#doing = true
    this.#show(pending, { state: 'doing', wait: null, why: null })
    try {
      const { workspaceId, told } = await pending.plan.run(this.#outside)
      this.#show(pending, { state: 'done', workspaceId })
      this.#reply(pending, told)
    } catch (error) {
      const why = whyOf(error)
      this.#show(pending, { state: 'failed', why })
      this.#reply(pending, `It did not work, and nothing was done: ${why}${hintOf(error)}`)
    }
    this.#doing = false
    this.#aliveAt = Date.now()
    this.#showNext()
  }

  /** `quiet`: the model knows it already. */
  #takeBack(all: Pending[], told: string, quiet = false): void {
    if (all.length === 0) return
    const taken = new Set(all)
    this.#leaveScreen()
    this.#waiting = this.#waiting.filter((pending) => !taken.has(pending))
    for (const pending of taken) {
      this.#show(pending, { state: 'cancelled', wait: null, why: null })
      this.#reply(pending, told, { quiet })
    }
    this.#aliveAt = Date.now()
    if (!this.#doing) this.#showNext()
  }

  /** Nothing of what was on the screen counts for what comes next. */
  #leaveScreen(): void {
    if (this.#counting) clearTimeout(this.#counting.timer)
    if (this.#held) clearTimeout(this.#held)
    if (this.#unseen) clearTimeout(this.#unseen)
    this.#counting = null
    this.#held = null
    this.#unseen = null
  }

  #show(pending: Pending, changes: Partial<VoiceAction>): void {
    pending.action = { ...pending.action, ...changes }
    this.#tell({ kind: 'action', action: pending.action })
  }

  /** `more`: another answer to the same call comes. */
  #reply({ call, line }: Pending, result: string, { quiet = false, more = false } = {}): void {
    if (this.#state === 'listening' && line === this.#line) this.#line.answer([{ call, result, quiet, more }])
    // A line that was opened again does not know the call any more, only what came of it.
    else if (!quiet && !more && this.#state !== 'over') {
      if (this.#state === 'listening') this.#line.text(fromVecdo(result))
      else this.#news.push(result)
    }
  }
}

/** Why something did not work, for the model and the user. What nobody expected stays in the log of the engine. */
function whyOf(error: unknown): string {
  if (error instanceof VoiceRefused || error instanceof RequestError) return error.message
  console.error('Talk could not do something', error)
  return 'Vecdo could not do it.'
}

/** What only the model has to know of it. */
const hintOf = (error: unknown): string => (error instanceof VoiceRefused && error.hint ? ` ${error.hint}` : '')

/** Two pieces of what somebody says, which bring their own spaces, but not always after a sentence. */
export function glued(before: string, piece: string): string {
  return /[.!?။၊…]$/.test(before) && /^\S/.test(piece) ? `${before} ${piece}` : before + piece
}

/** Up to so many letters somebody only says yes or no. In a longer sentence only its beginning counts. */
const SHORT = 40
const BEGINS = 12

/**
 * What takes something back: "don't", "wait", and in Burmese "မ…နဲ့" with any verb, but not "မနက်ဖြန်နဲ့". Heard wrong it only
 * keeps something from being done, and the user says it again.
 */
const BACK = new RegExp(
  [
    String.raw`\b(?:cancel|don'?t|do not|never ?mind|wait|hold on|hang on|not (?:now|yet|that|this)|no(?! problem))\b`,
    String.raw`မ(?!နက်|နေ့)[\u1000-\u1021][\u1000-\u109f]{0,14}?(?:နဲ့|နှင့်)`,
    'မ(?:ပို့|လုပ်|ခိုင်း|စ|ရပ်)(?:ပါ|လိုက်|သေး|တော့)*(?:ဘူး|ဦး|အုံး)',
    'မဟုတ်|မလို|နေ(?:ပါ)?(?:ဦး|အုံး)|ခဏ|ဖျက်(?:လိုက်|ပါ|ပစ်)|ကင်ဆယ်',
  ].join('|'),
)
/** The same, but not where the question is whether a task stops. */
const STOPS = /\bstop\b|ရပ်/

/** Whether the user does not want what is on the screen, from all that they said since it was there. */
export function takesBack(said: string, what: VoiceAction['what']): boolean {
  const text = said.normalize('NFC').toLowerCase().replaceAll('’', "'").trim()
  // Burmese has no spaces between its words, and Google puts some where it likes.
  const close = text.replace(/(?<=[\u1000-\u109f])\s+(?=[\u1000-\u109f])/g, '')
  const at = [BACK, ...(what === 'stop' ? [] : [STOPS])].map((words) => close.search(words)).filter((n) => n >= 0)
  return at.length > 0 && (close.length <= SHORT || Math.min(...at) < BEGINS)
}

const YES =
  /^(?:(?:ok(?:ay)?|yes|yeah|yep|sure|right|good|fine|perfect|thanks?|thank you|please|send(?: it)?|go(?: ahead)?|do it|ဟုတ်(?:ကဲ့|တယ်|ပြီ|ပါ)*|အိုကေ|ကောင်း(?:ပြီ|ပါ|တယ်)*|(?:ပို့|လုပ်)(?:လိုက်|ပါ|ပေး|တော့)*|အင်း|အေး|ရ(?:ပြီ|ပါ|တယ်)+|ကျေးဇူး(?:ပဲ|တင်ပါတယ်)?)[\s.,!။၊]*)+$/

/** Whether the user only says yes. It hurries nothing, but it stops no seconds either. */
export const agrees = (said: string): boolean => YES.test(said.normalize('NFC').toLowerCase().trim())
