import { z } from 'zod'
import type { FinishedTask, TaskLosses } from './index.ts'

// Cleaning up finished tasks: the words that the app's own list and the card of Vecdo Bot share, and what is on that
// card. The bot only names tasks, or leaves it to the engine to find them, as the owner chose on 2026-12-23 (D1). All
// that the card says of them the engine reads itself, from its database, git and the disk, and the user presses.

const Id = z.uuid()

/** How many tasks are on one card at most: as many as somebody looks at before they press. */
export const CLEAN_UP_AT_ONCE = 20

/** A finished task on the card, as the engine found it. */
export const CleanUpTask = z.object({
  workspaceId: Id,
  name: z.string(),
  project: z.string(),
  /** Why nothing is missed when it goes, like "Merged into the main branch". */
  because: z.string(),
  /**
   * What its folders take on the disk, `null` when that could not be measured in time, which is never 0. What they share
   * with others, like installed packages, counts in full in each of them.
   */
  takes: z.int().min(0).nullable(),
  /** What surely gets free when it goes: only what nothing else has too. `null` where the system does not say it. */
  frees: z.int().min(0).nullable(),
  /** When it was last used. */
  usedAt: z.int(),
  /** The user has not read all of it. */
  unread: z.boolean(),
  /** How many points its last answer left to the user (`decide` of its status). */
  asks: z.int().min(0),
  /**
   * What else speaks against it, like "Its main chat works and may go on with it" or that the user kept it the last time.
   * One with this or with `asks` is not ticked by itself.
   */
  doubt: z.string().nullable(),
})
export type CleanUpTask = z.infer<typeof CleanUpTask>

/** Whether something speaks against it, so that it goes only when the user ticks it by itself. */
export const isDoubted = ({ asks, doubt }: Pick<CleanUpTask, 'asks' | 'doubt'>): boolean => asks > 0 || doubt !== null

/** What the card shows. */
export const CleanUpCard = z.object({
  tasks: z.array(CleanUpTask).min(1).max(CLEAN_UP_AT_ONCE),
  /** How many other tasks are finished and could go too, for which this card has no room. */
  more: z.int().min(0),
})
export type CleanUpCard = z.infer<typeof CleanUpCard>

/** What the user left ticked on the card when they pressed. */
export const CleanUpChoice = z.object({ workspaceIds: z.array(Id).min(1).max(CLEAN_UP_AT_ONCE) })
export type CleanUpChoice = z.infer<typeof CleanUpChoice>

/** How it went with one task of the card. */
export const CleanUpOutcome = z.object({
  workspaceId: Id,
  /**
   * `waits`: its turn has not come. `goes`: it is looked at again and removed now. `gone`: its folders are removed.
   * `stays`: nothing of it was removed, see `why`, also when the user stopped before its turn.
   */
  state: z.enum(['waits', 'goes', 'gone', 'stays']),
  /** Why it stays, or what is not as it should be although it went. */
  why: z.string().nullable(),
})
export type CleanUpOutcome = z.infer<typeof CleanUpOutcome>

/** How it goes with all that the user pressed for, one after the other. */
export const CleanUpResult = z.object({
  tasks: z.array(CleanUpOutcome).max(CLEAN_UP_AT_ONCE),
  /** What the disk of the tasks had free before the first one went and after the last one so far, as the system says it. */
  free: z.object({ before: z.int(), now: z.int() }).nullable(),
})
export type CleanUpResult = z.infer<typeof CleanUpResult>

const count = (many: number, one: string, more = `${one}s`) => `${many.toLocaleString('en')} ${many === 1 ? one : more}`

/** "3 tasks". */
export const tasksText = (many: number) => count(many, 'task')

/** What to look at before a task goes that is not finished, in a few words. `copy`: it works on a folder without git. */
export function reasonOf(task: FinishedTask, copy: boolean): string {
  if (task.unknown) return 'Vecdo could not read its folder'
  const reasons = [
    // What is open says more than that its last turn did not finish.
    task.open ?? (task.cutOff && 'its last turn did not finish'),
    task.commits > 0 && `${count(task.commits, 'commit')} not in the main branch`,
    task.files > 0 &&
      (copy ? `${count(task.files, 'file')} not in your folder` : `${count(task.files, 'file')} not committed`),
    task.terminal && 'a program runs in its terminal',
    task.leads > 0 && `${count(task.leads, 'task')} it split off ${task.leads === 1 ? 'is' : 'are'} still here`,
  ].filter((reason) => reason !== false)
  if (reasons.length === 0) return task.changed ? finishedText(task, copy) : 'Nothing changed in it yet'
  const text = reasons.join(' · ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** Why nothing is missed when a finished task goes. */
export function finishedText(task: Pick<FinishedTask, 'changed'>, copy: boolean): string {
  if (!task.changed) return 'It changed nothing'
  return copy ? 'Your folder has all of it' : 'Merged into the main branch'
}

/** How many of the tasks that stayed are named, each with why. */
const STAYED_NAMED = 3

/** What stayed when finished tasks were cleaned up by themselves, the first of them each with why. `null`: nothing did. */
export function stayedText(stayed: readonly { name: string; why: string }[]): string | null {
  if (stayed.length === 0) return null
  const more = stayed.length - STAYED_NAMED
  const named = stayed.slice(0, STAYED_NAMED).map(({ name, why }) => `“${name}” stays: ${why}.`)
  return [...named, ...(more > 0 ? [`${more} more ${more === 1 ? 'stays' : 'stay'} too.`] : [])].join(' ')
}

/** What a finished task has that no git and no backup has, by names: ".env, data/ and 2 more". */
export const namesText = (all: readonly string[]) =>
  all.length > 3 ? `${all.slice(0, 2).join(', ')} and ${all.length - 2} more` : all.join(', ')

/** Why a task is not archived without a word: what would go for good with it. `null`: nothing would. */
export function lossText({ names, known }: Pick<TaskLosses, 'names' | 'known'>): string | null {
  if (!known) return 'Vecdo could not read its folder'
  return names.length > 0 ? `only its folder has ${namesText(names)}` : null
}
