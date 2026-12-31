import { createHash } from 'node:crypto'
import {
  isOnServer,
  isRead,
  type LineFate,
  lessOf,
  NOBODY,
  NOWHERE,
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
// read it, like at a limit, without the internet or for the agent of another company, nothing more runs than without
// this: once in a turn its agent hears that it does the rest first, and then a line is decided at once as it was.

/** How many lines of an agent are read after it was told to write one more plainly, but for those that only look. */
const READ_AFTER = 3
/**
 * How often it is told so in a row, with none of these lines in between that needed nobody, and how often in ten minutes,
 * so that nobody tries one way after the other without an end. After that a line is decided as it stands. By the lines of
 * 11 days on a real computer that is one of 200 of those that nobody could tell.
 */
const MOST_TOLD = { inARow: 2, lately: 15 } as const
const LATELY_MS = 10 * 60_000
/** Of how many turns, and of how many chats, something is kept here. The oldest goes first. */
const KEPT = 500
/** Of how many lines of a chat it is kept that they were decided as they stand. */
const DECIDED = 100

/** A line, as the policy has judged it. */
export interface LineToJudge<By extends ReadsWith> {
  line: string
  /** `folder`: `null` where neither the CLI nor the line itself says in which one it runs. */
  place: Omit<LinePlace, 'folder'> & { folder: string | null }
  /** The system on which it runs, like "macOS". */
  system: string
  /** The own branch of the task, where it has one. */
  branch: string | null
  where: Where
  /** What the user would be asked about, or what would be left out (`needOf`). */
  open: readonly Concern[]
  /** The turn of one agent: what it was told counts there alone. */
  turn: string
  /** Its chat: a line that was decided there as it stands is not sent back again, also once the user said yes to it. */
  chat: string
  /**
   * Two models of the login with which the agent works, and in which language they write. `nobody`: they may not read just
   * now, like while the user has paused that login. `null`: nobody reads for this agent.
   */
  readers: { by: readonly [By, By]; language: string } | 'nobody' | null
  stop?: AbortSignal
}

/** What the engine saw of what a turn made on other computers. */
type Own = Pick<OwnThere, 'takes' | 'copyOf'>

export interface LineVerdict {
  fate: LineFate
  /** By what it runs, where it does: both read all of it, or it only looks, or its own turn made what it takes away. */
  by?: 'read' | 'looks' | 'own'
  /** Both read all of it and are sure what it does: in other words nobody could tell more of it. */
  whole?: true
  /** Tells what the line runs, where it was read (`LineFiles.same`). */
  same?: string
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
  /** It heard that nobody can read just now. */
  nobody: boolean
}

export class LineJudge<By extends ReadsWith = ReadsWith> {
  readonly #reader: Pick<LineReader<By>, 'read' | 'isAway'>
  readonly #own: Own | null
  readonly #now: () => number
  readonly #told = new Map<string, Told>()
  /** The lines of a chat that were decided as they stand, by their hash. */
  readonly #decided = new Map<string, Set<string>>()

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
    const { line, open, turn, chat } = given
    const told = this.#told.get(turn)
    const isNew = told !== undefined && told.next > 0 && !told.lines.has(line)
    const isWatched = needOf(open) === 'watches'
    if (isWatched && !isNew) return AS_BEFORE
    const wasDecided = this.#decided.get(chat)?.has(hashOf(line)) === true
    const isLast = wasDecided || (told !== undefined && (told.lines.has(line) || this.#isEnough(told)))
    const verdict = await this.#look(given, { told, isNew, isLast })
    const { does } = verdict.fate
    if (!isWatched && does !== 'runs' && does !== 'plainer') this.#decides(chat, line)
    return verdict
  }

  /**
   * What becomes of a line that takes away on another computer only what its own turn made there, by what the engine saw
   * itself: no model reads it, and no word of anybody is needed for it. `null`: that is not what it does.
   */
  ofOwn(given: Pick<LineToJudge<By>, 'line' | 'open' | 'turn'>): LineVerdict | null {
    const { line, open, turn } = given
    const own = this.#own
    const takes = open.length > 0 && open.every(isOnServer) ? own?.takes(turn, line) : null
    const told = this.#told.get(turn)
    if (takes === 'own') {
      if (told) told.inARow = 0
      return { fate: { does: 'runs' }, by: 'own', there: true, still: () => own?.takes(turn, line) === 'own' }
    }
    // How to write it is known here, so it needs only one more try, however often others were told so.
    if (!takes || told?.lines.has(line)) return null
    return this.#tells(given, { why: OWN, write: takes.write }, { there: true })
  }

  async #look(
    given: LineToJudge<By>,
    { told, isNew, isLast }: { told: Told | undefined; isNew: boolean; isLast: boolean },
  ): Promise<LineVerdict> {
    const { line, open, turn, readers, where } = given
    const need = needOf(open)
    const looks = onlyLooks(line, given.place.dialect)
    if (need === 'watches' && looks) return AS_BEFORE
    const itsOwn = this.ofOwn(given)
    if (itsOwn) return itsOwn
    // What the policy finds in it is asked as before, also of a line that only looks.
    const isPlain = looks && need === 'opens'
    const isAway = readers === null || readers === 'nobody' || readers.by.some((one) => this.#reader.isAway(one))
    if (isAway && !isPlain) return this.#withNobody(given, isLast)
    const { folder } = given.place
    // Which files its names mean nobody can tell then. What the policy finds is asked anyway, wherever it runs.
    if (folder === null) return isLast || need === 'words' ? AS_BEFORE : this.#tells(given, NOWHERE)
    const copyOf = (host: string, path: string) => this.#own?.copyOf(turn, host, path) ?? null
    const place = { ...given.place, folder, copyOf }
    const read = lineFiles(line, place)
    // Another program beside it may reach that computer in its own way, of which nothing is shown.
    const isMore = need === 'less' && !read.onlyThere
    const seen = isMore ? { ...read, whole: false, hidden: [...read.hidden, BESIDE] } : read
    const there = !seen.whole && (seen.there ?? []).length > 0
    const still = () => {
      const now = lineFiles(line, place)
      return now.mark === read.mark && now.whole === read.whole
    }
    if (isPlain && seen.whole) return { fate: { does: 'runs' }, by: 'looks', there, still }
    if (isAway) return AS_BEFORE
    const { say, readings } = isRead(open, seen, { isNew, isLast })
      ? await this.#both(given, place, seen)
      : { say: sayOf(null, seen, where), readings: [] }
    const how = { told: isLast, asks: where.asks }
    const less = seen.whole && readings.length > 0 ? lessOf(open, readings, how) : null
    const fate = less ?? together(open, say, isLast)
    if (fate.does === 'plainer') return this.#tells(given, fate, { there, reads: true })
    if (fate.does === 'asBefore' && say.does === 'untold' && say.away) return this.#withNobody(given, isLast)
    if (told && isNew) {
      const needsNobody = fate.does === 'runs' || (fate.does === 'asBefore' && need === 'watches')
      if (--told.next === 0 || needsNobody) told.inARow = 0
    }
    // What did not show them what it is may be another thing the next time, however sure they are of the rest.
    const isAll = fate.does === 'critical' && fate.way === undefined && !fate.finds.includes('unseen')
    const isSure = fate.does === 'less' || isAll
    const whole = seen.whole && isSure ? { whole: true as const } : {}
    return { fate, ...(fate.does === 'runs' ? { by: 'read' as const } : {}), ...whole, same: seen.same, there, still }
  }

  /** Whether its agent was told so often that a line is decided as it stands. */
  #isEnough({ inARow, when }: Told): boolean {
    const since = this.#now() - LATELY_MS
    return inARow >= MOST_TOLD.inARow || when.filter((at) => at > since).length >= MOST_TOLD.lately
  }

  /** What two readers make of it, who read it at the same time and hear nothing of each other. */
  async #both(
    { system, branch, where, readers, stop }: LineToJudge<By>,
    { folder, folders, dialect = 'sh' }: LinePlace,
    seen: LineFiles,
  ): Promise<{ say: Say; readings: (Reading | null)[] }> {
    if (readers === null || readers === 'nobody') return { say: sayOf(null, seen, where), readings: [] }
    const text = { ...seen, dialect, system, folder, folders, branch }
    const { by, language } = readers
    const reads = (one: By) => this.#reader.read(text, { by: one, language, ...(stop ? { stop } : {}) })
    const [first, second] = await Promise.all([reads(by[0]), reads(by[1])])
    return {
      say: ofBoth(sayOf(first.reading, seen, where), sayOf(second.reading, seen, where)),
      readings: [first.reading, second.reading],
    }
  }

  /**
   * Nobody can read it now, so nothing runs by that. Its agent hears it once in a turn, before anybody is asked, so that
   * what else there is to do does not wait for the user. After that all is decided at once.
   */
  #withNobody({ line, turn, open, readers }: LineToJudge<By>, isLast: boolean): LineVerdict {
    const need = needOf(open)
    const told = this.#told.get(turn)
    if (!readers || isLast || told?.nobody || (need !== 'opens' && need !== 'less')) return AS_BEFORE
    const its = this.#toldIn(turn)
    its.nobody = true
    its.lines.add(line)
    return { fate: { does: 'plainer', ...NOBODY }, there: false, still: () => true }
  }

  /**
   * Its agent hears how to write it, before anybody is asked. `reads`: it hears what was made of its line, so what it
   * writes next is read in any case, and no word of that helps anybody past the policy.
   */
  #tells(
    { line, turn }: Pick<LineToJudge<By>, 'line' | 'turn'>,
    words: { why: string; write?: string; how?: string },
    { there = false, reads = false }: { there?: boolean; reads?: boolean } = {},
  ): LineVerdict {
    const told = this.#toldIn(turn)
    told.lines.add(line)
    told.inARow++
    told.when = [...told.when, this.#now()].slice(-MOST_TOLD.lately)
    if (reads) told.next = READ_AFTER
    return { fate: { ...words, does: 'plainer' }, there, still: () => true }
  }

  #toldIn(turn: string): Told {
    const none = (): Told => ({ lines: new Set(), inARow: 0, when: [], next: 0, nobody: false })
    return newest(this.#told, turn, this.#told.get(turn) ?? none())
  }

  #decides(chat: string, line: string): void {
    const lines = newest(this.#decided, chat, this.#decided.get(chat) ?? new Set<string>())
    lines.add(hashOf(line))
    const [oldest] = lines
    if (lines.size > DECIDED && oldest !== undefined) lines.delete(oldest)
  }
}

/** Puts a value last among all, of which the oldest goes beyond `KEPT`. */
function newest<T>(all: Map<string, T>, key: string, value: T): T {
  all.delete(key)
  all.set(key, value)
  const [oldest] = all.keys()
  if (all.size > KEPT && oldest !== undefined) all.delete(oldest)
  return value
}

const hashOf = (line: string): string => createHash('sha256').update(line).digest('base64')

const AS_BEFORE: LineVerdict = { fate: { does: 'asBefore' }, there: false, still: () => true }

/** Why a line with a script for another computer is not seen whole when it does something else too. */
const BESIDE = 'What else the line runs or writes beside that, which may reach another computer too'

/** Why an agent hears how to write a line that takes away what its own turn made on another computer. */
const OWN = 'By its name nobody can tell that this is still what you made there yourself.'
