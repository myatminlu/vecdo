import { createHash } from 'node:crypto'
import {
  type LineToRead,
  lineText,
  READER_VERSION,
  type Reading,
  readerInstructions,
  readingIn,
} from './line-reader-words.ts'

// Who reads a command line that the policy cannot read, or of which it only knows patterns: a model in a clean session,
// without a tool, a file or a word of the chat. It says what the line does (line-reader-words.ts), a table says what
// becomes of that (line-fates.ts), and nobody waits for the user meanwhile.
//
// This module only sees to it that a line is read once, soon, and never for nothing: the same text is not read twice,
// the same question at the same time is one, few are read at once, and when the reader is away, like at a limit or
// without the internet, a line hears so at once. What becomes of it then is what became of it without a reader. So a
// reader that is away never lets through more, and never makes a queue of questions either: for each model of a login one
// line in a while finds out whether it is back.

/** How long one try may take, and how often a line is tried: once more after an answer that is none, or too late. */
const TRY_MS = 20_000
const TRIES = 2
/** How long a line waits for its turn before nobody reads it. */
const WAIT_MS = 30_000
/** How many are read at the same time. Each is a program of its own on this computer, and takes its memory. */
const AT_ONCE = 4
/** After that many that could not be read in a row, a model of a login is away: for so long, then twice as long. */
const FAILS = 2
const AWAY_MS = { first: 30_000, most: 10 * 60_000 } as const
/** How many answers are kept, in memory alone. The oldest that nobody asked for again goes first. */
const KEPT = 2_000

/** Who reads: a login and its model. Neither is chosen here. */
export interface ReadsWith {
  account: string
  model: string
}

export interface ReaderHands<By extends ReadsWith> {
  /**
   * Asks a model once, in a clean session without any tool, and gives its words, or `null` when it could not be had, like
   * at a limit, without a sign-in or without the internet. Ends soon after `stop`.
   */
  ask(by: By, question: { instructions: string; text: string; stop: AbortSignal }): Promise<string | null>
  now?: () => number
  tryMs?: number
  waitMs?: number
}

/** Why nobody read a line: the reader is away, was too slow, gave no answer that counts, or nobody waits any more. */
export type NotRead = 'away' | 'late' | 'unclear' | 'stopped'

export type Read = { reading: Reading; again: boolean } | { reading: null; why: NotRead }

interface Question {
  answer: Promise<Read>
  /** How many wait for it. Without anybody it is stopped. */
  waiting: number
  stop: AbortController
}

export class LineReader<By extends ReadsWith = ReadsWith> {
  readonly #hands: ReaderHands<By>
  readonly #now: () => number
  readonly #kept = new Map<string, Reading>()
  readonly #questions = new Map<string, Question>()
  readonly #line: (() => void)[] = []
  #reads = 0
  /** Of each model of a login: how many failed in a row, until when it is away, and whether a line looks for it now. */
  readonly #away = new Map<string, { fails: number; until: number; looks: boolean }>()

  constructor(hands: ReaderHands<By>) {
    this.#hands = hands
    this.#now = hands.now ?? Date.now
  }

  /** Whether a line would hear at once that this one does not read it: a limit may be that of one model alone. */
  isAway(by: By): boolean {
    const away = this.#away.get(nameOf(by))
    return away !== undefined && away.fails >= FAILS && (away.looks || this.#now() < away.until)
  }

  /**
   * What a line does. `mark` tells the text of the line and of all that it runs from any other (`LineFiles.mark`): the
   * same is not read twice, whoever asks. Never fails, and takes no longer than its tries and its turn.
   */
  async read(
    line: LineToRead & { mark: string },
    { by, language, stop }: { by: By; language: string; stop?: AbortSignal },
  ): Promise<Read> {
    const text = lineText(line)
    const { model } = by
    const key = createHash('sha256')
      .update(JSON.stringify([READER_VERSION, model, language, line.mark, text]))
      .digest('hex')
    const known = this.#kept.get(key)
    if (known) {
      this.#kept.delete(key)
      this.#kept.set(key, known)
      return { reading: known, again: true }
    }
    if (stop?.aborted) return { reading: null, why: 'stopped' }
    const instructions = readerInstructions(language, (line.there ?? []).length > 0)
    const open = this.#questions.get(key) ?? this.#ask(key, by, { instructions, text })
    open.waiting++
    const leaves = Promise.withResolvers<Read>()
    const left = () => leaves.resolve({ reading: null, why: 'stopped' })
    stop?.addEventListener('abort', left)
    try {
      return await Promise.race([open.answer, leaves.promise])
    } finally {
      stop?.removeEventListener('abort', left)
      if (--open.waiting === 0) open.stop.abort()
    }
  }

  #ask(key: string, by: By, given: { instructions: string; text: string }): Question {
    const stop = new AbortController()
    const answer = this.#tries(by, given, stop.signal).then((read) => {
      this.#questions.delete(key)
      if (read.reading) this.#keep(key, read.reading)
      return read
    })
    const question = { answer, waiting: 0, stop }
    this.#questions.set(key, question)
    return question
  }

  #keep(key: string, reading: Reading): void {
    this.#kept.set(key, reading)
    const [oldest] = this.#kept.keys()
    if (this.#kept.size > KEPT && oldest !== undefined) this.#kept.delete(oldest)
  }

  async #tries(by: By, given: { instructions: string; text: string }, stop: AbortSignal): Promise<Read> {
    const none = (why: NotRead): Read => ({ reading: null, why })
    if (this.isAway(by)) return none('away')
    // The first line after such a time finds out for the others.
    const away = this.#away.get(nameOf(by))
    if (away && away.fails >= FAILS) away.looks = true
    try {
      if (!(await this.#turn(stop))) return none(stop.aborted ? 'stopped' : 'late')
      try {
        let why: NotRead = 'away'
        // What cannot be had now cannot be had a moment later either, so only a slow or an unclear one is tried again.
        for (let n = 0; n < TRIES && (n === 0 || why !== 'away'); n++) {
          const said = await this.#once(by, given, stop)
          if (stop.aborted) return none('stopped')
          if (typeof said === 'string') {
            this.#away.delete(nameOf(by)) // It answers, whatever it says.
            const reading = readingIn(said, given.text)
            if (reading) return { reading, again: false }
          }
          why = typeof said === 'string' ? 'unclear' : (said?.why ?? 'away')
        }
        if (why !== 'unclear') this.#failed(nameOf(by))
        return none(why)
      } finally {
        this.#reads--
        this.#line.shift()?.()
      }
    } finally {
      const now = this.#away.get(nameOf(by))
      if (now) now.looks = false
    }
  }

  /** One try: its words, or why there are none. */
  async #once(
    by: By,
    given: { instructions: string; text: string },
    stop: AbortSignal,
  ): Promise<string | { why: NotRead } | null> {
    const own = new AbortController()
    const over = Promise.withResolvers<{ why: NotRead }>()
    const ends = (why: NotRead) => {
      over.resolve({ why })
      own.abort()
    }
    const stopped = () => ends('stopped')
    const timer = setTimeout(() => ends('late'), this.#hands.tryMs ?? TRY_MS)
    stop.addEventListener('abort', stopped)
    try {
      return await Promise.race([this.#hands.ask(by, { ...given, stop: own.signal }).catch(() => null), over.promise])
    } finally {
      clearTimeout(timer)
      stop.removeEventListener('abort', stopped)
    }
  }

  /** Waits until it is this line's turn. `false` when it took too long, or nobody waits for it any more. */
  #turn(stop: AbortSignal): Promise<boolean> {
    if (stop.aborted) return Promise.resolve(false)
    if (this.#reads < AT_ONCE) {
      this.#reads++
      return Promise.resolve(true)
    }
    const { promise, resolve } = Promise.withResolvers<boolean>()
    const begins = () => {
      clearTimeout(timer)
      stop.removeEventListener('abort', leaves)
      this.#reads++
      resolve(true)
    }
    const leaves = () => {
      clearTimeout(timer)
      stop.removeEventListener('abort', leaves)
      const at = this.#line.indexOf(begins)
      if (at >= 0) this.#line.splice(at, 1)
      resolve(false)
    }
    const timer = setTimeout(leaves, this.#hands.waitMs ?? WAIT_MS)
    stop.addEventListener('abort', leaves)
    this.#line.push(begins)
    return promise
  }

  #failed(name: string): void {
    const fails = (this.#away.get(name)?.fails ?? 0) + 1
    const lasts = fails < FAILS ? 0 : Math.min(AWAY_MS.first * 2 ** (fails - FAILS), AWAY_MS.most)
    this.#away.set(name, { fails, until: this.#now() + lasts, looks: false })
  }
}

const nameOf = ({ account, model }: ReadsWith): string => `${account} ${model}`
