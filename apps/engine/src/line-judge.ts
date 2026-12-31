import { isRead, type LineFate, needOf, ofBoth, type Say, sayOf, together, type Where } from './line-fates.ts'
import { type LineFiles, type LinePlace, lineFiles } from './line-files.ts'
import type { LineReader, ReadsWith } from './line-reader.ts'
import { onlyLooks } from './plain-lines.ts'
import type { Concern } from './policy.ts'

// The way of a command line through its readers, where the policy would have the user asked or a step left out. It comes
// after the policy and never in its place: a line of which the policy asks nothing does not wait here.
//
// What needs no model comes first: a line that word by word only looks (plain-lines.ts). Else two models read it at the
// same time, with all that it runs, and a table says what becomes of what both say (line-fates.ts). Where they cannot
// tell, its agent writes the line more plainly before anybody is asked, and the lines that it writes next are read in any
// case. Where nobody can read it, like at a limit, without the internet or for the agent of another company, all is at
// once as it was without this: nothing more runs, and nothing waits.

/** How many lines of an agent are read after it was told to write one more plainly, but for those that only look. */
const READ_AFTER = 3
/** How often it is told so before that many went by in between. After that a line is decided as it stands. */
const MOST_TOLD = 2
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

export interface LineVerdict {
  fate: LineFate
  /** Whether the line and all that it runs are what they were when it was read. To be asked right before it runs. */
  still: () => boolean
}

/** What the agent of a turn was told. */
interface Told {
  /** The lines that it was to write more plainly. */
  lines: Set<string>
  /** How often, without `READ_AFTER` lines in between. */
  times: number
  /** How many of its next lines are read in any case. */
  next: number
}

export class LineJudge<By extends ReadsWith = ReadsWith> {
  readonly #reader: Pick<LineReader<By>, 'read' | 'isAway'>
  readonly #told = new Map<string, Told>()

  constructor(reader: Pick<LineReader<By>, 'read' | 'isAway'>) {
    this.#reader = reader
  }

  /** Forgets a turn that is over. */
  ends(turn: string): void {
    this.#told.delete(turn)
  }

  /** What becomes of a line. Nothing of it runs here. */
  async judge(given: LineToJudge<By>): Promise<LineVerdict> {
    const { line, place, open, turn, readers, where } = given
    const told = this.#told.get(turn)
    const isNew = told !== undefined && told.next > 0 && !told.lines.has(line)
    const need = needOf(open)
    const looks = onlyLooks(line, place.shell)
    if (need === 'watches' && (!isNew || looks)) return AS_BEFORE
    // What the policy finds in it is asked as before, also of a line that only looks.
    const isPlain = looks && need === 'opens'
    const isAway = !readers || readers.by.some((one) => this.#reader.isAway(one))
    if (isAway && !isPlain) return AS_BEFORE
    const seen = lineFiles(line, place)
    const still = () => {
      const now = lineFiles(line, place)
      return now.mark === seen.mark && now.whole === seen.whole
    }
    if (isPlain && seen.whole) return { fate: { does: 'runs' }, still }
    if (isAway) return AS_BEFORE
    const say = isRead(open, seen, isNew) ? await this.#both(given, seen) : sayOf(null, seen, where)
    const wasTold = told !== undefined && (told.lines.has(line) || told.times >= MOST_TOLD)
    const fate = together(open, say, wasTold)
    if (fate.does === 'plainer') this.#tells(turn, line)
    else if (told && isNew && --told.next === 0) told.times = 0
    return { fate, still }
  }

  /** What two readers make of it, who read it at the same time and hear nothing of each other. */
  async #both(given: LineToJudge<By>, seen: LineFiles): Promise<Say> {
    const { place, system, branch, where, readers, stop } = given
    if (!readers) return sayOf(null, seen, where)
    const { folder, folders, shell = 'sh' } = place
    const text = { ...seen, shell, system, folder, folders, branch }
    const { by, language } = readers
    const reads = (one: By) => this.#reader.read(text, { by: one, language, ...(stop ? { stop } : {}) })
    const [first, second] = await Promise.all([reads(by[0]), reads(by[1])])
    return ofBoth(sayOf(first.reading, seen, where), sayOf(second.reading, seen, where))
  }

  #tells(turn: string, line: string): void {
    const told = this.#told.get(turn) ?? { lines: new Set(), times: 0, next: 0 }
    told.lines.add(line)
    told.times++
    told.next = READ_AFTER
    this.#told.delete(turn)
    this.#told.set(turn, told)
    const [oldest] = this.#told.keys()
    if (this.#told.size > TURNS && oldest !== undefined) this.#told.delete(oldest)
  }
}

const AS_BEFORE: LineVerdict = { fate: { does: 'asBefore' }, still: () => true }
