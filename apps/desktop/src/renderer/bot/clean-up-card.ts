import { type CardWords, CleanUpCard, CleanUpChoice, CleanUpResult, type CleanUpTask, tasksText } from '@vecdo/protocol'
import { formatBytes } from '../settings/storage.ts'

// What the card that cleans up finished tasks says for what is ticked on it (CleanUpMiddle.tsx). Which tasks are on it,
// and what each is, only the engine says (`cards/clean-up.ts`).

/** The tasks on the card. `null`: from an engine that says them in another way than this app reads them. */
export const viewOf = ({ view }: Pick<CardWords, 'view'>): CleanUpCard | null =>
  CleanUpCard.safeParse(view).data ?? null

export const resultOf = (result: unknown): CleanUpResult | null => CleanUpResult.safeParse(result).data ?? null

/** The ids that are ticked. */
export const tickedOf = (choice: unknown): string[] => CleanUpChoice.safeParse(choice).data?.workspaceIds ?? []

/**
 * What is ticked at first: all that are finished, but those that something speaks against, like that the last answer left
 * the user something to decide. Its points would go out of the Decision Box with it, so that takes a click of the user.
 */
export const firstTicked = (words: CardWords): CleanUpChoice | undefined => {
  const tasks = viewOf(words)?.tasks
  return tasks && { workspaceIds: tasks.filter((task) => !isDoubted(task)).map(({ workspaceId }) => workspaceId) }
}

const isDoubted = ({ asks, doubt }: Pick<CleanUpTask, 'asks' | 'doubt'>): boolean => asks > 0 || doubt !== null

/**
 * What the box above all of them does. While any is ticked it takes out all, and else it ticks those that were at first:
 * one that something speaks against is ticked only by itself.
 */
export const tickAll = (tasks: readonly CleanUpTask[], ticked: readonly string[]): string[] =>
  ticked.length > 0 ? [] : tasks.filter((task) => !isDoubted(task)).map(({ workspaceId }) => workspaceId)

/** What gets free with these, `null` when it is known of none. `all`: whether it is known of each. */
export function freedBy(tasks: readonly CleanUpTask[]): { bytes: number; all: boolean } | null {
  const known = tasks.flatMap(({ frees }) => frees ?? [])
  if (known.length === 0) return null
  return { bytes: known.reduce((sum, bytes) => sum + bytes, 0), all: known.length === tasks.length }
}

/** "3 of 5 tasks ticked", and what gets free with them. */
export function tickedText(tasks: readonly CleanUpTask[], ticked: readonly string[]): { many: string; frees: string } {
  const going = tasks.filter(({ workspaceId }) => ticked.includes(workspaceId))
  const freed = freedBy(going)
  return {
    many: `${going.length} of ${tasksText(tasks.length)} ticked`,
    frees: going.length === 0 ? '' : freed ? `frees at least ${formatBytes(freed.bytes)}` : '',
  }
}

/** The button says what goes with this press. */
export function cleanUpButton(words: CardWords, choice: unknown): { label?: string; blocked?: string } {
  const view = viewOf(words)
  if (!view) return { blocked: 'This Vecdo cannot show which tasks these are. Update it first.' }
  const ticked = tickedOf(choice)
  const going = view.tasks.filter(({ workspaceId }) => ticked.includes(workspaceId))
  if (going.length === 0) return { label: 'Clean up', blocked: 'Tick a task first' }
  const freed = freedBy(going)
  const frees = freed ? ` · frees ${freed.all ? '' : 'at least '}${formatBytes(freed.bytes)}` : ''
  return { label: `Clean up ${tasksText(going.length)}${frees}` }
}

/** What the user may still want to look at in a task before it goes. Empty when there is nothing. */
export function hintOf({ unread, asks, doubt }: Pick<CleanUpTask, 'unread' | 'asks' | 'doubt'>): string {
  const left = asks === 1 ? '1 point' : `${asks} points`
  const small = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)
  const against = [asks > 0 ? `its last answer left you ${left}` : '', doubt ? small(doubt) : ''].filter(Boolean)
  const why = against.length > 0 ? `not ticked by itself: ${against.join(', and ')}` : ''
  const text = [unread ? 'not read yet' : '', why].filter(Boolean).join(' · ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}
