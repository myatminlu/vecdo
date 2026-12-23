import { VOICE_QUIET_SECONDS, type VoiceEnd, type VoiceEvent } from '@vecdo/protocol'
import { type Dial, type Line, type Said, transcribing } from './voice-google.ts'

// Dictate: what the user says becomes text for a message box. One line to Google, on which the user says one thing from
// one press of the button to the next. What was heard is never thrown away: when Google does not come to its last words,
// like when the connection is lost, what it had heard until then is what the user gets.

/** What of a microphone the engine works with, also of Talk. */
export interface Listening {
  /** A piece of the sound, in base64. */
  sound(data: string): void
  /** The user has said all. `why`: or what else ended it. */
  finish(why: VoiceEnd): void
  /** Closes at once, with nothing more to say. */
  close(): void
}

export interface DictateTimes {
  /** The microphone closes after this long without a word. */
  quietMs: number
  /** As long as Google takes at once is 10 minutes: before that it ends by itself, with the last words. */
  longestMs: number
  /** How long the last words may take. */
  lastMs: number
  /** How long the last words may still come after Google said that it is done, because the two have no order. */
  lateMs: number
  /** How long Google may add something to its last words. */
  moreMs: number
}

export const DICTATE_TIMES: DictateTimes = {
  ...{ quietMs: VOICE_QUIET_SECONDS * 1000, longestMs: 9.5 * 60_000 },
  ...{ lastMs: 12_000, lateMs: 3_000, moreMs: 700 },
}

/** Sound that comes before Google listens is sent then: at most this much of it, which is about half a minute. */
export const MOST_KEPT = 1_500_000
/** From this many letters on, last words that are less than this part of what Google heard before have lost some. */
const LOST = { letters: 400, part: 0.35 }
/** Louder than this somebody speaks, also while Google has not written anything down yet: -42 dB. */
export const SPEAKS = 0.008

/** How loud a piece of sound is, from 0 to 1. */
export function loudness(data: string): number {
  const bytes = Buffer.from(data, 'base64')
  const count = bytes.length >> 1
  if (count === 0) return 0
  let sum = 0
  for (let at = 0; at < count; at++) sum += (bytes.readInt16LE(at * 2) / 32_768) ** 2
  return Math.sqrt(sum / count)
}

/** Two pieces of what was said as one text. */
export function joined(before: string, after: string): string {
  if (!before || !after) return before || after
  return /\s$/.test(before) || /^[\s.,!?;:၊။)\]}]/.test(after) ? before + after : `${before} ${after}`
}

export class Dictation implements Listening {
  readonly #line: Line
  readonly #tidy: boolean
  readonly #tell: (event: VoiceEvent) => void
  readonly #over: (why: VoiceEnd) => void
  readonly #times: DictateTimes
  #state: 'opening' | 'listening' | 'finishing' | 'over' = 'opening'
  /** What came before Google listened. */
  #kept: string[] = []
  #keptLetters = 0
  /** What Google heard for good, and what it hears now after that. */
  #sure = ''
  #now = ''
  /** Why the user, or Vecdo, ended it. */
  #why: VoiceEnd = 'done'
  /** After that: whether the last words came, and whether Google said that it is done. */
  #lastCame = false
  #saidAll = false
  #quiet: NodeJS.Timeout | null = null
  #longest: NodeJS.Timeout | null = null
  #ending: { at: number; timer: NodeJS.Timeout } | null = null

  constructor({
    dial,
    tidy,
    names,
    tell,
    over,
    times = DICTATE_TIMES,
  }: {
    dial: Dial
    tidy: boolean
    names: string[]
    tell: (event: VoiceEvent) => void
    /** It is over, after its last event. */
    over: (why: VoiceEnd) => void
    times?: DictateTimes
  }) {
    this.#tidy = tidy
    this.#tell = tell
    this.#over = over
    this.#times = times
    this.#line = dial(transcribing({ tidy, names }), {
      open: () => this.#open(),
      said: (said) => this.#said(said),
      closed: (why) => this.#closed(why),
    })
    this.#speaks()
  }

  sound(data: string): void {
    if (this.#state === 'finishing' || this.#state === 'over') return
    if (loudness(data) > SPEAKS) this.#speaks()
    if (this.#state === 'listening') return void this.#line.sound(data)
    if (this.#keptLetters + data.length > MOST_KEPT) return
    this.#kept.push(data)
    this.#keptLetters += data.length
  }

  finish(why: VoiceEnd): void {
    if (this.#state === 'finishing' || this.#state === 'over') return
    const listens = this.#state === 'listening'
    this.#state = 'finishing'
    this.#why = why
    this.#clear()
    if (listens) this.#line.end()
    this.#endIn(this.#times.lastMs)
  }

  close(): void {
    if (this.#state === 'over') return
    this.#state = 'over'
    this.#clear()
    if (this.#ending) clearTimeout(this.#ending.timer)
    this.#line.close()
  }

  #open(): void {
    if (this.#state === 'over') return
    this.#line.begin()
    for (const data of this.#kept) this.#line.sound(data)
    this.#kept = []
    // The user had said all before Google listened.
    if (this.#state === 'finishing') return void this.#line.end()
    this.#state = 'listening'
    this.#longest = setTimeout(() => this.finish('long'), this.#times.longestMs)
    this.#tell({ kind: 'ready' })
  }

  #said({ hearing, heard, over }: Said): void {
    if (this.#state === 'over') return
    const before = this.#text()
    // Tidied it is the whole text again, word for word the next piece.
    const was = this.#tidy ? before : this.#now
    if (hearing !== null) this.#now = hearing
    // An empty one takes nothing away: whether the user deleted all with their voice or Google heard nothing, they see in
    // the box what was heard, and decide.
    if (heard?.trim()) {
      const words = was.length >= LOST.letters && heard.length < was.length * LOST.part ? was : heard
      this.#sure = this.#tidy ? words : joined(this.#sure, words)
      this.#now = ''
    }
    const text = this.#text()
    if (text !== before) {
      this.#speaks()
      this.#tell({ kind: 'hearing', text })
    }
    if (this.#state !== 'finishing') return
    if (heard !== null) this.#lastCame = true
    if (over) this.#saidAll = true
    // The last words and "I am done" have no order: both came, or one did and the other gets a moment.
    if (this.#lastCame && this.#saidAll) this.#endIn(0)
    else if (this.#lastCame) this.#endIn(this.#times.moreMs)
    else if (this.#saidAll) this.#endIn(this.#times.lateMs)
  }

  #closed(why: VoiceEnd): void {
    if (this.#state === 'over') return
    this.#end(this.#state === 'finishing' && this.#lastCame ? this.#why : why)
  }

  #text(): string {
    return joined(this.#sure, this.#now).trim()
  }

  /** Somebody speaks, so the microphone stays open. */
  #speaks(): void {
    if (this.#state === 'finishing' || this.#state === 'over') return
    if (this.#quiet) return void this.#quiet.refresh()
    this.#quiet = setTimeout(() => this.finish('quiet'), this.#times.quietMs)
  }

  /** Ends then, or earlier when that was said before. */
  #endIn(ms: number): void {
    const at = Date.now() + ms
    if (this.#ending && this.#ending.at <= at) return
    if (this.#ending) clearTimeout(this.#ending.timer)
    this.#ending = { at, timer: setTimeout(() => this.#end(this.#why), ms) }
  }

  #end(why: VoiceEnd): void {
    const words = this.#text()
    this.close()
    this.#tell({ kind: 'words', text: words })
    this.#over(why)
  }

  #clear(): void {
    if (this.#quiet) clearTimeout(this.#quiet)
    if (this.#longest) clearTimeout(this.#longest)
  }
}
