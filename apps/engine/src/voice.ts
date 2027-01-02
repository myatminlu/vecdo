import {
  type Params,
  RequestError,
  VOICE_DEFAULTS,
  type VoiceEnd,
  type VoiceEvent,
  type VoiceHere,
  type VoiceKeyState,
} from '@vecdo/protocol'
import { withoutSecrets } from './masking.ts'
import type { Store } from './store.ts'
import { DICTATE_TIMES, type DictateTimes, Dictation, type Listening } from './voice-dictate.ts'
import { checkKey, type Dial, dialer, GOOGLE, type Google } from './voice-google.ts'
import { TALK_TIMES, type Talking, type TalkTimes } from './voice-talk.ts'

// The microphone of the user, as the owner decided on 2026-12-23: the one thing that Vecdo itself sends to a provider
// (AGENTS.md). It is open only from one press of a button to the next, for one window at a time, and not longer than the
// minutes of a day that the user set. The key of Google AI Studio is the app's, which keeps it sealed: the engine has it
// in memory alone, only while it is used, and never says it again. No sound is stored or logged.

/** The client that opened the microphone. */
export interface Speaker {
  voice(id: string, event: VoiceEvent): void
}

/** Begins to talk (voice-talk.ts): what that needs of the rest of the engine is not needed here. */
export type StartTalk = (parts: {
  dial: Dial
  here: VoiceHere
  names: string[]
  wait: number | null
  tell: (event: VoiceEvent) => void
  over: (why: VoiceEnd) => void
  times: TalkTimes
}) => Talking

export interface VoiceTimes {
  /** A key that was not used for this long is forgotten: the app says it again before each use. */
  forgetMs: number
  /** How often the minutes of the day are written down while the microphone is open. */
  countMs: number
  /** How long Google may take until it listens. */
  openMs: number
  /** After which waits a key that Google does not know yet is asked about again. */
  againMs: number[]
  dictate: DictateTimes
  talk: TalkTimes
}

const TIMES: VoiceTimes = {
  ...{ forgetMs: 10 * 60_000, countMs: 15_000, openMs: 12_000, againMs: [4_000, 8_000] },
  ...{ dictate: DICTATE_TIMES, talk: TALK_TIMES },
}

/** Visible letters without a space. Google does not say how its keys look, and changed it once already. */
const KEY = /^[\x21-\x7e]{16,300}$/
/** As many names as help. Google takes 1,000. */
const NAMES = 300
const NAME_LETTERS = 60
/** Words of this work that a model of speech does not expect. */
const WORDS = ['Vecdo', 'Claude Code', 'Codex', 'Gemini', 'Antigravity', 'pull request', 'commit', 'worktree']
/** As many ids of the last requests as a repeated one is known by. */
const PAST = 100

interface Open {
  id: string
  speaker: Speaker
  listening: Listening
  talking: Talking | null
  /** Since when its time is not written down yet. */
  countedAt: number
  /** Counts its time now and then, and closes it when the minutes of the day are used up. */
  counting: NodeJS.Timeout
  spent: NodeJS.Timeout | null
}

export class Voice {
  readonly #store: Store
  readonly #google: Google
  readonly #times: VoiceTimes
  readonly #now: () => number
  readonly #startTalk: StartTalk | null
  #key: string | null = null
  /** Counts how often the user gave a key or took it away: what Google says later of one before is not used. */
  #given = 0
  #forgetting: NodeJS.Timeout | null = null
  #open: Open | null = null
  readonly #past: string[] = []

  constructor({
    store,
    talk = null,
    google = GOOGLE,
    times = {},
    now = Date.now,
  }: {
    store: Store
    talk?: StartTalk | null
    google?: Google | undefined
    times?: Partial<VoiceTimes> | undefined
    now?: (() => number) | undefined
  }) {
    this.#store = store
    this.#startTalk = talk
    this.#google = google
    this.#times = { ...TIMES, ...times }
    this.#now = now
  }

  async key({ key, check }: Params<'voice.key'>): Promise<VoiceKeyState> {
    if (key === null) {
      this.#given++
      this.#forget()
      // Nothing is wrong: the user did it.
      this.#end('cancelled')
      return { state: 'none', why: null }
    }
    const given = key.trim()
    if (!KEY.test(given)) return { state: 'refused', why: 'This does not look like a key of Google AI Studio.' }
    if (!check) {
      this.#use(given)
      return { state: 'unknown', why: null }
    }
    const now = ++this.#given
    const known = await checkKey(given, this.#google, this.#times.againMs)
    if (known.state !== 'refused' && now === this.#given) this.#use(given)
    return known
  }

  /** What goes wrong comes as the end of it, so that the app has one place for it. */
  start(speaker: Speaker, { id, kind, here }: Params<'voice.start'>): void {
    if (this.#past.includes(id)) return
    const open = this.#open
    if (open && open.speaker !== speaker) throw new RequestError('busy', 'Another window of Vecdo is listening now.')
    const { voice = VOICE_DEFAULTS } = this.#store.getSettings()
    if (!voice[kind]) throw new RequestError('invalid', 'This is off in Settings › Voice and spelling.')
    this.#past.push(id)
    if (this.#past.length > PAST) this.#past.shift()
    // A window has one microphone: what it says next is not said to what was open.
    this.#end('cancelled')
    const tell = (event: VoiceEvent) => speaker.voice(id, event)
    const key = this.#key
    if (key === null) return void tell({ kind: 'ended', why: 'key' })
    if (this.#left(voice.minutesADay) <= 0) return void tell({ kind: 'ended', why: 'spent' })
    this.#use(key)
    const parts = {
      ...{ dial: dialer(key, this.#google, this.#times.openMs), tell, names: voice.names ? this.#names() : WORDS },
      over: (why: VoiceEnd) => this.#closed(id, why),
    }
    const talking =
      kind === 'talk' && this.#startTalk
        ? this.#startTalk({ ...parts, here, wait: voice.wait, times: this.#times.talk })
        : null
    if (kind === 'talk' && !talking) return void tell({ kind: 'ended', why: 'other' })
    const listening = talking ?? new Dictation({ ...parts, tidy: voice.tidy, times: this.#times.dictate })
    this.#open = {
      ...{ id, speaker, listening, talking, countedAt: this.#now(), spent: null },
      counting: setInterval(() => this.#count(), this.#times.countMs),
    }
    this.#limit(this.#open, voice.minutesADay)
  }

  sound(speaker: Speaker, { id, data }: Params<'voice.sound'>): void {
    this.#of(speaker, id)?.listening.sound(data)
  }

  done(speaker: Speaker, { id }: Params<'voice.done'>): void {
    this.#of(speaker, id)?.listening.finish('done')
  }

  stop(speaker: Speaker, { id }: Params<'voice.stop'>): void {
    if (this.#of(speaker, id)) this.#end('cancelled')
  }

  here(speaker: Speaker, { id, here }: Params<'voice.here'>): void {
    this.#of(speaker, id)?.talking?.here(here)
  }

  mute(speaker: Speaker, { id, muted }: Params<'voice.mute'>): void {
    this.#of(speaker, id)?.talking?.mutes(muted)
  }

  answer(speaker: Speaker, { id, actionId, say }: Params<'voice.answer'>): void {
    this.#of(speaker, id)?.talking?.answer(actionId, say)
  }

  /** The settings changed, which counts at once: what the user turned off ends, and the rest goes on as they set it. */
  changed(): void {
    const open = this.#open
    if (!open) return
    const { voice = VOICE_DEFAULTS } = this.#store.getSettings()
    if (!voice[open.talking ? 'talk' : 'dictate']) return void this.#end('cancelled')
    open.talking?.waits(voice.wait)
    this.#limit(open, voice.minutesADay)
  }

  /** How many seconds the microphone was open today. */
  today(): number {
    this.#count()
    const { day, seconds } = this.#store.getVoiceDay()
    return day === dayOf(this.#now()) ? Math.round(seconds) : 0
  }

  /** The window went away, and its microphone with it. */
  leave(speaker: Speaker): void {
    if (this.#open?.speaker === speaker) this.#end(null)
  }

  close(): void {
    this.#forget()
    this.#end(null)
  }

  /** What this client opened, while it is open. */
  #of(speaker: Speaker, id: string): Open | null {
    return this.#open?.id === id && this.#open.speaker === speaker ? this.#open : null
  }

  /** Closes what is open at once. `why`: for its window, `null` when nobody hears it any more. */
  #end(why: VoiceEnd | null): void {
    const open = this.#open
    if (!open) return
    open.listening.close()
    this.#closed(open.id, why)
  }

  #closed(id: string, why: VoiceEnd | null): void {
    const open = this.#open
    if (open?.id !== id) return
    this.#count()
    clearInterval(open.counting)
    if (open.spent) clearTimeout(open.spent)
    this.#open = null
    if (this.#key !== null) this.#use(this.#key)
    if (why) open.speaker.voice(id, { kind: 'ended', why })
  }

  /** How many seconds of the day the microphone may still be open. */
  #left(minutesADay: number | null): number {
    return minutesADay === null ? Number.POSITIVE_INFINITY : Math.max(0, minutesADay * 60 - this.today())
  }

  /** Closes it once the minutes of the day are used up. */
  #limit(open: Open, minutesADay: number | null): void {
    if (open.spent) clearTimeout(open.spent)
    const left = this.#left(minutesADay)
    open.spent =
      left === Number.POSITIVE_INFINITY ? null : setTimeout(() => open.listening.finish('spent'), left * 1000)
  }

  /** Writes down how long the microphone was open since the last time. */
  #count(): void {
    const open = this.#open
    if (!open) return
    const now = this.#now()
    const seconds = Math.max(0, now - open.countedAt) / 1000
    open.countedAt = now
    const day = dayOf(now)
    const before = this.#store.getVoiceDay()
    this.#store.setVoiceDay({ day, seconds: (before.day === day ? before.seconds : 0) + seconds })
  }

  /** Keeps the key until it was not used for a while. */
  #use(key: string): void {
    this.#key = key
    if (this.#forgetting) clearTimeout(this.#forgetting)
    this.#forgetting = setTimeout(() => {
      if (!this.#open) this.#forget()
    }, this.#times.forgetMs)
    this.#forgetting.unref()
  }

  #forget(): void {
    this.#key = null
    if (this.#forgetting) clearTimeout(this.#forgetting)
    this.#forgetting = null
  }

  /** What the user calls their work, so that Google hears it right: the newest tasks first. */
  #names(): string[] {
    const projects = this.#store.listProjects().filter(({ hiddenAt, computer }) => hiddenAt === null && !computer)
    const tasks = this.#store.listWorkspaces().filter(({ archivedAt }) => archivedAt === null)
    const names = [...projects.map(({ name }) => name), ...tasks.toReversed().map(({ name }) => name)]
    const known = names.flatMap((name) => {
      const word = withoutSecrets(name).trim()
      return word && word.length <= NAME_LETTERS ? [word] : []
    })
    return [...new Set([...WORDS, ...known])].slice(0, NAMES)
  }
}

/** The day on this computer, like 2026-12-23. */
function dayOf(at: number): string {
  const day = new Date(at)
  return [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((part) => String(part).padStart(2, '0')).join('-')
}
