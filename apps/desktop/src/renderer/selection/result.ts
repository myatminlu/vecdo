import { atTime, type LeftAsItIs, type Result, type Resumed } from '@vecdo/protocol'
import type { Task } from '../shell/plan.ts'
import type { WindowNote } from '../shell/WindowNote.tsx'
import { tasksWords } from './plan.ts'

// What is said after something was done to many tasks: one sentence for all that it was done to, one Undo for all of it,
// and one list of those that stayed as they were, with why. The same reason is said once, for all that have it. No React
// here, so that tests can check it.

/** A task that stayed as it was, with why, in sentences that do not name it. */
export interface Stayed {
  title: string
  why: string
}

/** Tasks that stayed for the same reason, and what can be done about it. */
export interface StayedLine {
  titles: string[]
  why: string
  again?: { name: string; go: (before: Report) => void } | undefined
}

/** Takes back what was done. One that rejects took nothing back, and can be pressed again. */
export type Undo = () => Promise<TakenBack>

export interface TakenBack {
  /** Those that stayed as they are, with why. */
  stayed?: Stayed[]
  /** For those that it did not get to, like on a disk that is full: why, and what takes them back once that is over. */
  rest?: { why: string; undo: Undo; isAll: boolean } | undefined
}

/**
 * What was done with one press, and with what the user then chose for those that had stayed. That goes on from the same
 * report, so that one Undo takes back all of it.
 */
export interface Report {
  /** A sentence for each thing that was done. */
  words: string[]
  /** What takes each of them back. */
  undo: Undo[]
  /** Files went for good with some, so that not all of it comes back. */
  lost: boolean
  stayed: StayedLine[]
}

export const NOTHING_DONE: Report = { words: [], undo: [], lost: false, stayed: [] }

/** What was said before and what was done now, in one. */
export const joined = (before: Report, now: Partial<Report>): Report => ({
  words: [...before.words, ...(now.words ?? []).filter(Boolean)],
  undo: [...before.undo, ...(now.undo ?? [])],
  lost: before.lost || (now.lost ?? false),
  stayed: [...before.stayed, ...(now.stayed ?? [])],
})

/** Long enough to read what became of many tasks and to reach for Undo. */
const OFFERED_MS = 20_000
/** What only says that it worked goes sooner. */
const SAID_MS = 6_000

/** The line at the top of the window for it. With tasks that stayed, or with nothing to take back, see `goesAfter`. */
export function noteOf(report: Report, onUndo: () => void): WindowNote {
  const { words, undo, lost, stayed } = report
  const notDone = stayed.map((line) => {
    const { titles, why, again } = line
    // What the user does about these is not said of them any more, and all else is.
    const rest = { ...report, stayed: stayed.filter((one) => one !== line) }
    return { titles, why, ...(again ? { action: { name: again.name, onPick: () => again.go(rest) } } : {}) }
  })
  return {
    words: words.join(' ') || 'Nothing was changed.',
    // Not all of it comes back, so it is not called Undo, as after one task.
    ...(undo.length > 0 ? { action: { name: lost ? 'Restore' : 'Undo', onPick: onUndo } } : {}),
    ...(notDone.length > 0 ? { notDone } : { goesAfter: undo.length > 0 ? OFFERED_MS : SAID_MS }),
  }
}

/** Those that have the same reason together, in the order in which the reasons came. */
export const byWhy = <One extends { why: string }>(all: readonly One[]): { why: string; these: One[] }[] =>
  [...Map.groupBy(all, ({ why }) => why)].map(([why, these]) => ({ why, these }))

export const stayedLines = (stayed: readonly Stayed[]): StayedLine[] =>
  byWhy(stayed).map(({ why, these }) => ({ titles: these.map(({ title }) => title), why }))

/** A task that the engine left as it was, with what it said of it. */
export type LeftTask = LeftAsItIs & { task: Task; title: string }

export const leftTasks = (left: readonly LeftAsItIs[], these: readonly Task[]): LeftTask[] =>
  left.flatMap((one) => {
    const task = these.find(({ workspace }) => workspace.id === one.workspaceId)
    return task ? [{ ...one, task, title: task.chat.title }] : []
  })

/** Tasks at the beginning of a sentence: one by its name, more by how many they are. `are`: what follows, for one and more. */
export function sayOf(tasks: readonly Task[], [is, are]: readonly [one: string, more: string]): string {
  const [one] = tasks
  return tasks.length === 1 && one ? `“${one.chat.title}” ${is}` : `${tasksWords(tasks.length)} ${are}`
}

type Switched = Result<'chat.switchMany'>['switched']

/** When tasks have what they were given, like "2 once the step that runs is done, and 3 when they work again". */
export function whenWords(switched: Switched): string {
  const of = (...when: Switched[number]['when'][]) => switched.filter((one) => when.includes(one.when)).length
  const parts = [
    { count: of('kept', 'soon'), one: 'now', more: 'now' },
    { count: of('step'), one: 'once the step that runs is done', more: 'once the step that runs is done' },
    { count: of('next'), one: 'when it works again', more: 'when they work again' },
  ].filter(({ count }) => count > 0)
  const said = parts.map(({ count, one, more }) => `${parts.length > 1 ? `${count} ` : ''}${count === 1 ? one : more}`)
  return said.length > 1 ? `: ${said.slice(0, -1).join(', ')} and ${said.at(-1)}` : ` ${said.join('')}`
}

export const asSentence = (words: string) => (['.', '!', '?'].some((end) => words.endsWith(end)) ? words : `${words}.`)

/** Of tasks that go on after a pause those that do not work yet, with until when, like for the reset of a limit. */
export function waitingLines(waits: Resumed['waits'] = [], now = Date.now()): Stayed[] {
  return waits.map(({ title, why, until, reason }) => {
    const when = until ? atTime(until, now) : reason === 'limit' ? 'when that resets' : 'after that'
    return { title, why: `${asSentence(why)} It goes on by itself ${when}.` }
  })
}

/** Those that could not go on. */
export const failedLines = (failed: Resumed['failed']): Stayed[] =>
  failed.map(({ title, why }) => ({ title, why: asSentence(why) }))
