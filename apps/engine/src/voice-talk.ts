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
// words, and is done after some seconds, so that a "no" is always heard before: they count only while one would be
// heard, with the words in front of the user, the microphone on, nobody who speaks, and a sign of Google that all has
// arrived there. Where that is not sure, only a click does it. What the model says about it changes nothing: it can take
// something back, but never hurry it, confirm it or click.

export interface Talking extends Listening {
  /** The user is somewhere else in the app now. */
  here(here: VoiceHere): void
  answer(actionId: string, say: Params<'voice.answer'>['say']): void
  /** The user turned the microphone off for a while, or on again. */
  mutes(muted: boolean): void
  /** The user set how many seconds something is shown before it is done, or with `null` that only a click does it. */
  waits(seconds: number | null): void
}

export interface TalkTimes {
  /** The microphone closes this long after the last word of anybody. */
  quietMs: number
  /** A sound of which Google has written nothing down yet, like a long sentence, keeps it open for this long. */
  longMs: number
  /** This long after the last word or click of the user nothing that Google says keeps it open. */
  aloneMs: number
  /** After words of the user what is on the screen waits this long for what the voice says to them. */
  holdMs: number
  /** And this long after it has said all. */
  calmMs: number
  /** Google has written down what somebody said this long after they said it. */
  hearMs: number
  /** Who speaks for this long, and Google writes nothing down, is a noise, or not heard. */
  noiseMs: number
  /** Nobody hears the user when the microphone, or Google, gave no sign for this long. */
  deafMs: number
  /** When Google gives none for this long, only a click does what is on the screen. */
  lostMs: number
  /** The voice may still be heard for this long after its last sound. */
  soundMs: number
  /** Google may write down this much later than something is on the screen what the user said to ask for it. */
  askedMs: number
  /** A click that comes sooner after something is on the screen was meant for what was there before. */
  readMs: number
  /** The voice says that something waits when it was not before the user for this long. */
  unseenMs: number
  /** What was done or taken back is on the screen for this long before the next comes, and what failed for longer. */
  cameMs: number
  failedMs: number
  /** How long after Google said that it closes the line another one is there, at the latest. */
  leaveMs: number
}

export const TALK_TIMES: TalkTimes = {
  ...{ quietMs: VOICE_QUIET_SECONDS * 1000, longMs: 120_000, aloneMs: 180_000, holdMs: 4_000, calmMs: 700 },
  ...{ hearMs: 2_500, noiseMs: 10_000, deafMs: 1_000, lostMs: 5_000, soundMs: 1_200, askedMs: 1_500 },
  ...{ readMs: 300, unseenMs: 1_500, cameMs: 1_500, failedMs: 4_000, leaveMs: 5_000 },
}

/** So many things can wait for the user, and so many are done in one talk. */
const MOST_WAITING = 5
const MOST_ACTIONS = 30
/** How often in a row a lost line is opened again, without a word between. */
const TRIES = 2
/** The bytes of a second of the voice. */
const SECOND = VOICE_ANSWER_RATE * 2
/** How often it is looked whether the seconds count, and how often Google is asked for a sign meanwhile. */
const LOOK_MS = 100
const SIGN_MS = 1_000
/** One loud piece of sound may be a click or a bump. Two that are nearer than this are somebody who speaks. */
const NEAR_MS = 500

/** So many letters somebody reads in a second. A new line is as much as some of them. */
const READ_LETTERS = 25
/** What is longer than this nobody reads while it waits for them. */
const LONG_LETTERS = 500

// Why only a click does something, for the user.
const CLICK_SET = 'You set Talk to wait for your click.'
const LONG = 'It is long, so read it first.'
const PART = 'Not all of it fits here, so read it first.'
const OUTSIDE = 'This talk has read text from outside, like of a web page.'
const NOISE = 'It hears something all the time, so it waits for your click.'
const LOST = 'Google does not say whether it hears you, so it waits for your click.'
const MAYBE = 'You said something that may mean no, so it waits for your click.'

/** Something that waits for its time on the screen, or for the user. */
interface Pending {
  action: VoiceAction
  plan: VoicePlan
  call: ToolCall
  /** The line on which it was asked: another one does not know the call. */
  line: Line
  /** When it was asked, and how many loud sounds there were until then. */
  asked: { at: number; sounds: number }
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
  /** When something last kept the talk open, and when the user last said or clicked something. */
  #aliveAt = Date.now()
  #userAt = Date.now()
  /** Until when the voice plays, because Google makes it faster than that, and until when it can be heard in it. */
  #playsUntil = 0
  #voiceUntil = 0
  #quiet: NodeJS.Timeout

  /** What is said now: the words of the user, and those of the voice to them, which come in no order. */
  #n = 0
  #user = { sure: '', now: '' }
  #voice = ''
  /** The voice has said all to them, or was cut off. */
  #answered = false

  /** What is on the screen and asks the user, and what comes there after it. */
  #asks: Pending | null = null
  #waiting: Pending[] = []
  #doing = false
  /** What came of the last one still shows. */
  #resting: NodeJS.Timeout | null = null
  #made = 0
  /** Since when what is on the screen is before the user, and since when its seconds count, all of them each time. */
  #seenAt: number | null = null
  #countsFrom: number | null = null
  #looking: NodeJS.Timeout | null = null
  #unseen: NodeJS.Timeout | null = null
  /** What the user said since something came to the screen, as far as it does not change any more. */
  #said = ''

  // Whether a "no" would be heard now.
  #muted = false
  /** When the last piece of the microphone came, the last loud one, and how many of these there were. */
  #pieceAt = 0
  #loudAt = 0
  #sounds = 0
  /** Google has written something down since the last loud one. */
  #written = true
  /** Until when Google may not have written down what was said, and since when somebody speaks without a word of it. */
  #writesUntil = 0
  #speaksFrom = 0
  /** Until when the voice may not have answered what the user said. */
  #answersUntil = 0
  /** Since when Google is asked for a sign that all has arrived there, and when the last one came. */
  #asked: { at: number } | null = null
  #signAt: number | null = null

  /** A task with text from outside, whose words this talk has read. */
  #outside: string | null = null
  /** The user said something since a task was last put on the screen. */
  #spoke = true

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
    this.#pieceAt = Date.now()
    if (loudness(data) > SPEAKS) this.#loud(this.#pieceAt)
    if (this.#state === 'listening') return void this.#line.sound(data)
    if (this.#keptLetters + data.length > MOST_KEPT) return
    this.#kept.push(data)
    this.#keptLetters += data.length
  }

  here(here: VoiceHere): void {
    this.#here = here
  }

  answer(actionId: string, say: Params<'voice.answer'>['say']): void {
    const asks = this.#asks
    if (asks?.action.id !== actionId) return
    const now = Date.now()
    if (say === 'hidden') {
      this.#seenAt = null
      this.#look()
    } else if (say === 'seen' || say === 'part') {
      if (say === 'part') this.#onlyClick(PART, [asks])
      if (this.#seenAt !== null) return
      this.#seenAt = now
      this.#aliveAt = now
      if (this.#unseen) clearTimeout(this.#unseen)
      this.#look()
    } else {
      this.#userAt = now
      if (say === 'no') this.#takeBack([asks], 'The user pressed Cancel. Nothing was done.')
      // Only what they had before them, and long enough to know what it is.
      else if (this.#seenAt !== null && now - this.#seenAt >= this.#times.readMs) void this.#do(asks)
    }
  }

  mutes(muted: boolean): void {
    this.#muted = muted
    this.#look()
  }

  /** Also for what is on the screen now. What waits for a click already goes on waiting for it. */
  waits(seconds: number | null): void {
    if (this.#state === 'over' || seconds === this.#wait) return
    this.#wait = seconds
    if (seconds === null) {
      this.#onlyClick(CLICK_SET, this.#all(), true)
      return
    }
    this.#stopCounting()
    this.#look()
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
    const all = this.#all()
    this.#leaveScreen()
    this.#waiting = []
    for (const timer of [this.#quiet, this.#leaving, this.#resting]) if (timer) clearTimeout(timer)
    for (const pending of all) this.#show(pending, { state: 'cancelled', wait: null, why: null })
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
    // What was said meanwhile arrives there only now.
    if (this.#kept.length > 0) this.#unwritten(Date.now())
    this.#kept = []
    this.#keptLetters = 0
    this.#news = []
    this.#tell({ kind: 'ready' })
    this.#look()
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
    this.#line = this.#open()
    this.#asked = null
    this.#signAt = null
    before.close()
    this.#look()
  }

  #leaveIn(ms: number): void {
    if (this.#leaving) clearTimeout(this.#leaving)
    this.#leaving = setTimeout(() => {
      if (this.#state === 'listening' && this.#mark !== null) this.#openAgain()
    }, ms)
  }

  /** Closes the microphone when nobody has said a word for a while, and when only Google goes on talking. */
  #listenOn(): void {
    const now = Date.now()
    const { quietMs, longMs, aloneMs, soundMs } = this.#times
    const last = Math.min(Math.max(this.#aliveAt, this.#voiceUntil), this.#userAt + aloneMs)
    const left = last + quietMs - now
    const speaks = now - this.#loudAt < soundMs && now - last < longMs
    if (left <= 0 && !speaks) this.finish('quiet')
    else this.#quiet = setTimeout(() => this.#listenOn(), left > 0 ? left : soundMs)
  }

  #hear({ hearing, heard, words, sound, hush, over }: Said): void {
    if (this.#state === 'over') return
    const now = Date.now()
    if (hush) {
      this.#playsUntil = now
      this.#voiceUntil = Math.min(this.#voiceUntil, now)
      this.#answered = true
      this.#tell({ kind: 'hush' })
    }
    if (hearing?.trim() || heard?.trim()) this.#userSaid(hearing ?? '', heard ?? '')
    if (words) this.#voiceSaid(words)
    for (const data of sound) {
      this.#playsUntil = Math.max(now, this.#playsUntil) + (Buffer.byteLength(data, 'base64') / SECOND) * 1000
      if (loudness(data) > SPEAKS) this.#voiceUntil = this.#playsUntil
      this.#tell({ kind: 'sound', data })
    }
    if (now < this.#answersUntil) {
      if (over) this.#answersUntil = now + this.#times.calmMs
      else if (words || sound.length > 0) this.#answersUntil = now + this.#times.holdMs
    }
    if (!over) return
    this.#answered = true
    // Its last mark comes a moment after its last word.
    if (this.#leaving) this.#leaveIn(this.#times.calmMs)
  }

  #userSaid(hearing: string, heard: string): void {
    const now = Date.now()
    this.#aliveAt = now
    this.#userAt = now
    this.#speaksFrom = now
    this.#spoke = true
    // Said too softly for a loud sound, unless these are the words of the last one, which may come late.
    const { hearMs, lostMs } = this.#times
    if (now - this.#loudAt >= (this.#written ? hearMs : lostMs)) this.#hereSaid = this.#here
    this.#written = true
    this.#tries = 0
    if (this.#answered) this.#next()
    this.#user = { sure: glued(this.#user.sure, heard), now: hearing }
    this.#tell({ kind: 'said', n: this.#n, who: 'user', text: glued(this.#user.sure, hearing).trim() })

    const [first] = this.#all()
    // Google writes down what it hears some time later. Without a sound since then, these are the words that asked for it.
    if (!first || (this.#sounds - first.asked.sounds < 2 && now - first.asked.at < this.#times.askedMs)) return
    this.#said = glued(this.#said, heard)
    const said = glued(this.#said, hearing)
    const meant = takesBack(said, first.action.what)
    // The model heard it too, and answers it.
    if (meant === 'no') this.#takeBack(this.#all(), 'The user took it back. Nothing was done.', true)
    else if (meant === 'maybe') this.#onlyClick(MAYBE, this.#all(), true)
    else if (agrees(said)) this.#writesUntil = now
    else {
      this.#answersUntil = now + this.#times.holdMs
      this.#look()
    }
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
    this.#said = ''
  }

  #call(call: ToolCall): void {
    let told: string | null
    try {
      told = this.#use(call)
    } catch (error) {
      const shown = error instanceof VoiceRefused && error.open !== null && this.#openTask(error.open)
      told = `${whyOf(error)}${hintOf(error)}${shown ? ' It is on the screen of the user now.' : ''}`
    }
    if (told !== null) this.#line.answer([{ call, result: told }])
  }

  /** What a tool gives. `null`: it is something to do, whose answer comes when it is decided. */
  #use(call: ToolCall): string | null {
    if (call.name === CANCEL) return this.#cancel()
    const looked = this.#tools.look(call.name, call.args, this.#hereSaid)
    if (looked) {
      this.#outside ??= looked.outside ?? null
      if (looked.open && !this.#openTask(looked.open)) {
        return 'Not opened: another one came to the screen since the user last spoke. Ask them first.'
      }
      return looked.told
    }
    if (this.#made >= MOST_ACTIONS)
      return 'That is as much as one talk does. Tell the user to end it and to press Talk again.'
    if (this.#all().length >= MOST_WAITING)
      return 'Too much waits on the screen already. Call this again when the user has decided about it.'
    const plan = this.#tools.plan(call.name, call.args, this.#hereSaid)
    this.#made++
    const why =
      plan.click ??
      (this.#outside !== null ? OUTSIDE : null) ??
      (this.#wait === null ? CLICK_SET : null) ??
      (sizeOf(plan.shown.words) > LONG_LETTERS ? LONG : null)
    const action: VoiceAction = { id: randomUUID(), ...plan.shown, state: 'asks', wait: null, why }
    const asked = { at: Date.now(), sounds: this.#sounds }
    const pending = { action, plan, call, line: this.#line, asked }
    this.#waiting.push(pending)
    if (this.#asks || this.#doing || this.#resting) {
      this.#reply(pending, 'It is shown after what is on the screen now.', { quiet: true, more: true })
      return null
    }
    // What was said until now asked for it.
    this.#writesUntil = asked.at
    this.#answersUntil = asked.at
    this.#showNext()
    return null
  }

  #cancel(): string {
    const all = this.#all()
    if (all.length > 0) {
      this.#takeBack(all, 'The user took it back. Nothing was done.', true)
      return 'Taken back: nothing of it was done.'
    }
    if (this.#doing) return 'Too late: it is being done.'
    return 'Nothing is on the screen. What was done stays done: stop_task stops a task.'
  }

  /**
   * Puts a task on the screen, once for each thing that the user says: a button of it, like one that allows something,
   * may come to where they are about to click. Whether it is there now.
   */
  #openTask(workspaceId: string): boolean {
    if (workspaceId === this.#here.workspaceId) return true
    if (!this.#spoke) return false
    this.#spoke = false
    this.#tell({ kind: 'open', workspaceId })
    return true
  }

  /** What is not decided yet: what is on the screen, and what comes there after it. */
  #all(): Pending[] {
    return this.#asks ? [this.#asks, ...this.#waiting] : this.#waiting
  }

  /** The next one comes to the screen. The app says when it is there (`answer`), and its seconds begin then. */
  #showNext(): void {
    const next = this.#waiting.shift()
    if (!next) return
    this.#asks = next
    this.#aliveAt = Date.now()
    this.#show(next, {})
    const { why } = next.action
    this.#reply(
      next,
      why === null
        ? `It is on the screen, and is done in ${this.#secondsOf(next)} seconds unless the user does not want it.`
        : `It is on the screen and waits for a click of the user: ${why} Tell them.`,
      { more: true, quiet: why === null },
    )
    this.#unseen = setTimeout(() => {
      this.#reply(next, 'It waits until Vecdo is in front of the user. Tell them to look at it.', { more: true })
    }, this.#times.unseenMs)
    this.#looking = setInterval(() => this.#look(), LOOK_MS)
  }

  /** So long the user has to read it: longer than they set where it is more than a line or two. */
  #secondsOf({ action }: Pending): number {
    return Math.max(this.#wait ?? 0, Math.ceil(sizeOf(action.words) / READ_LETTERS))
  }

  /** Whether the seconds of what is on the screen count now, and whether they are over. */
  #look(): void {
    const asks = this.#asks
    if (!asks || asks.action.why !== null) return
    const now = Date.now()
    const seconds = this.#secondsOf(asks)
    this.#askSign(now)
    const never = this.#hearsNever(now)
    if (never) this.#onlyClick(never, [asks])
    else if (!this.#hears(now)) this.#stopCounting()
    else if (this.#countsFrom === null) {
      this.#countsFrom = now
      this.#show(asks, { wait: seconds })
    } else if (now - this.#countsFrom >= seconds * 1000 && now >= this.#playsUntil + this.#times.soundMs) {
      void this.#do(asks)
    }
  }

  /** Why waiting for a moment in which a "no" is heard has no end: Google gives no sign, or something is loud all the time. */
  #hearsNever(now: number): string | null {
    if (this.#asked && now - this.#asked.at >= this.#times.lostMs) return LOST
    return now < this.#writesUntil && now - this.#speaksFrom >= this.#times.noiseMs ? NOISE : null
  }

  /** Whether the user has it before them, has said nothing that is not clear yet, and a "no" would be heard now. */
  #hears(now: number): boolean {
    const { deafMs } = this.#times
    const google = this.#signAt !== null && (this.#asked === null || now - this.#asked.at < deafMs)
    const microphone = !this.#muted && now - this.#pieceAt < deafMs
    const clear = now >= this.#writesUntil && now >= this.#answersUntil
    return this.#seenAt !== null && this.#state === 'listening' && google && microphone && clear
  }

  #loud(now: number): void {
    const speaks = now - this.#loudAt < NEAR_MS
    this.#loudAt = now
    this.#hereSaid = this.#here
    this.#written = false
    this.#sounds++
    if (!speaks) return
    this.#spoke = true
    this.#unwritten(now)
    this.#look()
  }

  /** What is said until now may be a "no", until Google has had the time to write it down. */
  #unwritten(now: number): void {
    if (now >= this.#writesUntil) this.#speaksFrom = now
    this.#writesUntil = now + this.#times.hearMs
  }

  /** Asks Google now and then for a sign, which comes once all that was said before it has arrived there. */
  #askSign(now: number): void {
    if (this.#state !== 'listening' || this.#asked) return
    if (this.#signAt !== null && now - this.#signAt < SIGN_MS) return
    const asked = { at: now }
    this.#asked = asked
    this.#line.reached(() => {
      if (this.#asked !== asked) return
      this.#asked = null
      this.#signAt = Date.now()
      // What was said meanwhile has come there only now.
      if (this.#signAt - now >= this.#times.deafMs) this.#unwritten(this.#signAt)
    })
  }

  #stopCounting(): void {
    if (this.#countsFrom === null) return
    this.#countsFrom = null
    if (this.#asks) this.#show(this.#asks, { wait: null })
  }

  /** From now on only a click does these. `quiet`: the model says nothing about it. */
  #onlyClick(why: string, which: Pending[], quiet = false): void {
    for (const pending of which) {
      if (pending.action.why !== null) continue
      pending.action = { ...pending.action, wait: null, why }
      // The others are not on the screen yet.
      if (pending !== this.#asks) continue
      this.#countsFrom = null
      this.#show(pending, {})
      this.#reply(pending, `It is not done by itself any more: ${why} Tell the user.`, { more: true, quiet })
    }
  }

  async #do(pending: Pending): Promise<void> {
    this.#leaveScreen()
    this.#doing = true
    this.#show(pending, { state: 'doing', wait: null, why: null })
    let shows = this.#times.cameMs
    try {
      const { workspaceId, told } = await pending.plan.run(this.#outside)
      this.#show(pending, { state: 'done', workspaceId })
      this.#reply(pending, told)
    } catch (error) {
      const why = whyOf(error)
      shows = this.#times.failedMs
      this.#show(pending, { state: 'failed', why })
      this.#reply(pending, `It did not work, and nothing was done: ${why}${hintOf(error)}`)
    }
    this.#doing = false
    this.#aliveAt = Date.now()
    this.#rest(shows)
  }

  /** `quiet`: the model knows it already. */
  #takeBack(taken: Pending[], told: string, quiet = false): void {
    this.#waiting = this.#waiting.filter((pending) => !taken.includes(pending))
    if (this.#asks && taken.includes(this.#asks)) {
      this.#leaveScreen()
      this.#rest(this.#times.cameMs)
    }
    for (const pending of taken) {
      this.#show(pending, { state: 'cancelled', wait: null, why: null })
      this.#reply(pending, told, { quiet })
    }
    this.#aliveAt = Date.now()
  }

  /** Nothing of what was on the screen counts for what comes next. */
  #leaveScreen(): void {
    if (this.#unseen) clearTimeout(this.#unseen)
    if (this.#looking) clearInterval(this.#looking)
    this.#asks = null
    this.#seenAt = null
    this.#countsFrom = null
    this.#said = ''
  }

  /** What came of something is there for a moment before the next comes, so that the user sees it, and clicks nothing else. */
  #rest(ms: number): void {
    if (this.#state === 'over') return
    this.#resting = setTimeout(() => {
      this.#resting = null
      this.#showNext()
    }, ms)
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

/** How much the user has to read, in letters. */
const sizeOf = (words: string | null): number =>
  words === null ? 0 : words.length + (words.split('\n').length - 1) * READ_LETTERS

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

/** Up to so many letters somebody only says yes or no. In a longer sentence only what it begins with is surely that. */
const SHORT = 40
const BEGINS = 12

/** What takes something back: "don't", "wait", and in Burmese "မ…နဲ့" with any verb, but not "မနက်ဖြန်နဲ့". */
const BACK = new RegExp(
  [
    String.raw`\b(?:cancel|abort|undo|don'?t|do not|never ?mind|wait|hold (?:on|off|it)|hang on|no(?! problem)|nope|nah)\b`,
    String.raw`\bnot (?:now|yet|that|this|so fast|right)\b|\b(?:that|it|this)(?:'s| is) (?:all )?(?:wrong|a mistake)\b`,
    String.raw`\bforget (?:it|that|about)\b|\b(?:scratch|skip|leave) (?:it|that)\b|\btake (?:it|that) back\b`,
    String.raw`မ(?!နက်|နေ့)[\u1000-\u1021][\u1000-\u109f]{0,14}?(?:နဲ့|နှင့်)`,
    'မ(?:ပို့|လုပ်|ခိုင်း|ပြော|ဖြေ|ထည့်|စ|ရပ်)(?:ပါ|လိုက်|သေး|တော့|ချင်|စေချင်)*(?:ဘူး|ဦး|အုံး)',
    'မဟုတ်|မလို|နေ(?:ပါ)?(?:ဦး|အုံး)|ခဏ|ဖျက်(?:လိုက်|ပါ|ပစ်)|က(?:င်|န်|က်)ဆယ်',
  ].join('|'),
)
/** The same, but not where the question is whether a task stops. */
const STOPS = /\bstop\b|ရပ်/
/** What may mean the same: any other "not", also of Burmese ("မ…ဘူး"), and how people begin to say something else. */
const UNSURE = new RegExp(
  [
    String.raw`\b(?:not|never|\w+n't|wrong|mistake|oops|sorry|actually|instead|rather|later|my mind)\b`,
    String.raw`မ(?!နက်|နေ့)[\u1000-\u1021][\u1000-\u109f]{0,20}?(?:ဘူး|ဘဲ|ပဲ)|မှား|နောက်မှ|ထားလိုက်`,
  ].join('|'),
)

/**
 * What the user means for what is on the screen, from all that they said since it was there. `no` takes it back, and
 * after `maybe` only a click does it: heard wrong, both only cost the user a click or another word. A "no" that is not
 * here, like one of another language, the model hears (`CANCEL`), and all of the seconds count again after its answer.
 */
export function takesBack(said: string, what: VoiceAction['what']): 'no' | 'maybe' | null {
  const text = said.normalize('NFC').toLowerCase().replaceAll('’', "'").trim()
  // Burmese has no spaces between its words, and Google puts some where it likes.
  const close = text.replace(/(?<=[\u1000-\u109f])\s+(?=[\u1000-\u109f])/g, '')
  const at = [BACK, ...(what === 'stop' ? [] : [STOPS])].map((words) => close.search(words)).filter((n) => n >= 0)
  if (at.length > 0 && (close.length <= SHORT || Math.min(...at) < BEGINS)) return 'no'
  return at.length > 0 || UNSURE.test(close) ? 'maybe' : null
}

const YES =
  /^(?:(?:ok(?:ay)?|yes|yeah|yep|sure|right|good|fine|perfect|thanks?|thank you|please|send(?: it)?|go(?: ahead)?|do it|ဟုတ်(?:ကဲ့|တယ်|ပြီ|ပါ)*|အိုကေ|ကောင်း(?:ပြီ|ပါ|တယ်)*|(?:ပို့|လုပ်)(?:လိုက်|ပါ|ပေး|တော့)*|အင်း|အေး|ရ(?:ပြီ|ပါ|တယ်)+|ကျေးဇူး(?:ပဲ|တင်ပါတယ်)?)[\s.,!။၊]*)+$/

/** Whether the user only says yes. It hurries nothing, but it stops no seconds either. */
export const agrees = (said: string): boolean => YES.test(said.normalize('NFC').toLowerCase().trim())
