import type { Chat, FinishedTask, Workspace } from '@vecdo/protocol'

/** From how many finished tasks on the sidebar offers to clean them up: one or two are no mess. */
export const OFFERED_FROM = 3

const count = (many: number, one: string, more = `${one}s`) => `${many.toLocaleString('en')} ${many === 1 ? one : more}`

/** A few names, and how many more there are: ".env, data/ and 2 more". */
const names = (all: readonly string[]) =>
  all.length > 3 ? `${all.slice(0, 2).join(', ')} and ${all.length - 2} more` : all.join(', ')

/** What to look at before a task goes that is not finished, in a few words. `copy`: it works on a folder without git. */
export function reasonOf(task: FinishedTask, copy: boolean): string {
  if (task.unknown) return 'Vecdo could not read its folder'
  const reasons = [
    task.commits > 0 && `${count(task.commits, 'commit')} not in the main branch`,
    task.files > 0 &&
      (copy ? `${count(task.files, 'file')} not in your folder` : `${count(task.files, 'file')} not committed`),
    task.terminal && 'a program runs in its terminal',
    task.cutOff && 'its last turn did not finish',
    task.leads > 0 && `${count(task.leads, 'task')} it split off ${task.leads === 1 ? 'is' : 'are'} still here`,
  ].filter((reason) => reason !== false)
  if (reasons.length === 0) return task.changed ? finishedText(task, copy) : 'Nothing changed in it yet'
  const text = reasons.join(' · ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** Why nothing is missed when a finished task goes. */
export function finishedText(task: FinishedTask, copy: boolean): string {
  if (!task.changed) return 'It changed nothing'
  return copy ? 'Your folder has all of it' : 'All in the main branch'
}

/** What goes for good with a task, because no git and no backup has it. Empty when there is nothing like that. */
export const goesForGood = ({ onlyHere }: Pick<FinishedTask, 'onlyHere'>) =>
  onlyHere.length > 0 ? `Only here, goes for good: ${names(onlyHere)}` : ''

/** The finished tasks that are still there and do not work, from what an earlier look found. */
export function stillFinished(
  found: readonly string[],
  workspaces: readonly Workspace[],
  chats: readonly Chat[],
): string[] {
  const live = new Set(workspaces.filter(({ archivedAt }) => archivedAt === null).map(({ id }) => id))
  for (const { workspaceId, status } of chats)
    if (status === 'running' || status === 'waiting') live.delete(workspaceId)
  return found.filter((id) => live.has(id))
}

/** How many tasks were left out, as they work or wait for the user. */
export const workingText = (many: number) =>
  many === 0
    ? ''
    : `${tasksText(many)} ${many === 1 ? 'works or waits' : 'work or wait'} for you and ${many === 1 ? 'stays' : 'stay'}`

/** "3 tasks". */
export const tasksText = (many: number) => count(many, 'task')
