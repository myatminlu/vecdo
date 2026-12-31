import {
  isOnServer,
  isRead,
  type LineFate,
  lessOf,
  needOf,
  ofBoth,
  type Say,
  sayOf,
  together,
  type Where,
} from './line-fates.ts'
import { type LineFiles, type LinePlace, lineFiles } from './line-files.ts'
import type { LineReader, ReadsWith } from './line-reader.ts'
import type { Reading } from './line-reader-words.ts'
import type { OwnThere } from './own-there.ts'
import { onlyLooks } from './plain-lines.ts'
import type { Concern } from './policy.ts'

// The way of a command line through its readers, where the policy would have the user asked or a step left out. It comes
// after the policy and never in its place: a line of which the policy asks nothing does not wait here.
//
// What needs no model comes first: a line that word by word only looks (plain-lines.ts), and one that takes away on
// another computer only what its own turn made there (own-there.ts). Else two models read it at the same time, with all
// that it runs, and a table says what becomes of what both say (line-fates.ts). Where they cannot tell, its agent writes
// the line more plainly before anybody is asked, and the lines that it writes next are read in any case. Where nobody can
// read it, like at a limit, without the internet or for the agent of another company, all is at once as it was without
// this: nothing more runs, and nothing waits.

/** How many lines of an agent are read after it was told to write one more plainly, but for those that only look. */
const READ_AFTER = 3
/**
 * How often it is told so in a row, with none of these lines in between that needed nobody, and how often in ten minutes,
 * so that nobody tries one way after the other without an end. After that a line is decided as it stands. By the lines of
 * 11 days on a real computer that is one of 200 of those that nobody could tell.
 */
const MOST_TOLD = { inARow: 2, lately: 15 } as const
const LATELY_MS = 10 * 60_000
/** Of how many turns it is kept what their agents were told. The oldest goes first. */
const TURNS = 500

/** A line, as the policy has judged it. */
export interface LineToJudge<By extends ReadsWith> {
  line: string
  place: LinePlace
  /** The system on which it runs, like "macOS". */
  system: string
  /** The own branch of the task, where it has one. */
  branch: string | null
  where: Where
  /** What the user would be asked about, or what would be left out (`needOf`). */
  open: readonly Concern[]
  /** The turn of one agent: what it was told counts there alone. */
  turn: string
  /** Two models of the login with which the agent works, and in which language they write. `null`: nobody may read it. */
  readers: { by: readonly [By, By]; language: string } | null
  stop?: AbortSignal
}

/** What the engine saw of what a turn made on other computers. */
type Own = Pick<OwnThere, 'takes' | 'copyOf'>

export interface LineVerdict {
  fate: LineFate
  /** Whether something runs on another computer that could not be shown, as its agent hears with `plainerWords`. */
  there: boolean
  /** Whether the line and all that it runs are what they were when it was read. To be asked right before it runs. */
  still: () => boolean
}

/** What the agent of a turn was told. */
interface Told {
  /** The lines that it was to write more plainly. */
  lines: Set<string>
  /** How often in a row (`MOST_TOLD`). */
  inARow: number
  /** When, the last one last. */
  when: number[]
  /** How many of its next lines are read in any case. */
  next: number
}

export class LineJudge<By extends ReadsWith = ReadsWith> {
  readonly #reader: Pick<LineReader<By>, 'read' | 'isAway'>
  readonly #own: Own | null
  readonly #now: () => number
  readonly #told = new Map<string, Told>()

  /** `own`: without it nothing counts as made by the turn itself. */
  constructor(reader: Pick<LineReader<By>, 'read' | 'isAway'>, own: Own | null = null, now: () => number = Date.now) {
    this.#reader = reader
    this.#own = own
    this.#now = now
  }

  /** Forgets a turn that is over. */
  ends(turn: string): void {
    this.#told.delete(turn)
  }

  /** What becomes of a line. Nothing of it runs here. */
  async judge(given: LineToJudge<By>): Promise<LineVerdict> {
    const { line, open, turn, readers, where } = given
    const own = this.#own
    const place = { ...given.place, copyOf: (host: string, path: string) => own?.copyOf(turn, host, path) ?? null }
    const told = this.#told.get(turn)
    const isNew = told !== undefined && told.next > 0 && !told.lines.has(line)
    const isLast = told !== undefined && (told.lines.has(line) || this.#isEnough(told))
    const need = needOf(open)
    const looks = onlyLooks(line, place.shell)
    if (need === 'watches' && (!isNew || looks)) return AS_BEFORE
    const takes = open.length > 0 && open.every(isOnServer) ? own?.takes(turn, line) : null
    if (takes === 'own') {
      if (told) told.inARow = 0
      return { fate: { does: 'runs' }, there: true, still: () => own?.takes(turn, line) === 'own' }
    }
    // How to write it is known here, so it needs only one more try, however often others were told so.
    if (takes && !told?.lines.has(line)) {
      this.#tells(turn, line)
      return { fate: { does: 'plainer', why: OWN, write: takes.write }, there: true, still: () => true }
    }
    // What the policy finds in it is asked as before, also of a line that only looks.
    const isPlain = looks && need === 'opens'
    const isAway = !readers || readers.by.some((one) => this.#reader.isAway(one))
    if (isAway && !isPlain) return AS_BEFORE
    const read = lineFiles(line, place)
    // Another program beside it may reach that computer in its own way, of which nothing is shown.
    const isMore = need === 'less' && !read.onlyThere
    const seen = isMore ? { ...read, whole: false, hidden: [...read.hidden, BESIDE] } : read
    const there = !seen.whole && (seen.there ?? []).length > 0
    const still = () => {
      const now = lineFiles(line, place)
      return now.mark === read.mark && now.whole === read.whole
    }
    if (isPlain && seen.whole) return { fate: { does: 'runs' }, there, still }
    if (isAway) return AS_BEFORE
    const { say, readings } = isRead(open, seen, { isNew, isLast })
      ? await this.#both({ ...given, place }, seen)
      : { say: sayOf(null, seen, where), readings: [] }
    const less = seen.whole && readings.length > 0 ? lessOf(open, readings, isLast) : null
    const fate = less ?? together(open, say, isLast)
    if (fate.does === 'plainer') this.#tells(turn, line)
    else if (told && isNew) {
      const needsNobody = fate.does === 'runs' || (fate.does === 'asBefore' && need === 'watches')
      if (--told.next === 0 || needsNobody) told.inARow = 0
    }
    return { fate, there, still }
  }

  /** Whether its agent was told so often that a line is decided as it stands. */
  #isEnough({ inARow, when }: Told): boolean {
    const since = this.#now() - LATELY_MS
    return inARow >= MOST_TOLD.inARow || when.filter((at) => at > since).length >= MOST_TOLD.lately
  }

  /** What two readers make of it, who read it at the same time and hear nothing of each other. */
  async #both(given: LineToJudge<By>, seen: LineFiles): Promise<{ say: Say; readings: (Reading | null)[] }> {
    const { place, system, branch, where, readers, stop } = given
    if (!readers) return { say: sayOf(null, seen, where), readings: [] }
    const { folder, folders, shell = 'sh' } = place
    const text = { ...seen, shell, system, folder, folders, branch }
    const { by, language } = readers
    const reads = (one: By) => this.#reader.read(text, { by: one, language, ...(stop ? { stop } : {}) })
    const [first, second] = await Promise.all([reads(by[0]), reads(by[1])])
    return {
      say: ofBoth(sayOf(first.reading, seen, where), sayOf(second.reading, seen, where)),
      readings: [first.reading, second.reading],
    }
  }

  #tells(turn: string, line: string): void {
    const told: Told = this.#told.get(turn) ?? { lines: new Set(), inARow: 0, when: [], next: 0 }
    told.lines.add(line)
    told.inARow++
    told.when = [...told.when, this.#now()].slice(-MOST_TOLD.lately)
    told.next = READ_AFTER
    this.#told.delete(turn)
    this.#told.set(turn, told)
    const [oldest] = this.#told.keys()
    if (this.#told.size > TURNS && oldest !== undefined) this.#told.delete(oldest)
  }
}

const AS_BEFORE: LineVerdict = { fate: { does: 'asBefore' }, there: false, still: () => true }

/** Why a line with a script for another computer is not seen whole when it does something else too. */
const BESIDE = 'What else the line runs or writes beside that, which may reach another computer too'

/** Why an agent hears how to write a line that takes away what its own turn made on another computer. */
const OWN = 'By its name nobody can tell that this is still what you made there yourself.'
