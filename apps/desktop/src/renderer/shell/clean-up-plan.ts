import type { Chat, FinishedTask, Project, Workspace } from '@vecdo/protocol'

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

const works = (workspace: Workspace, chats: readonly Chat[]) =>
  chats.some(
    ({ workspaceId, status }) => workspaceId === workspace.id && (status === 'running' || status === 'waiting'),
  )

/**
 * The tasks that cleaning up is about, of one project or of all, from what the app knows already, so that its list is
 * there at once: `resting` could go, and `working` work or wait for the user now and stay. What is left in each, only
 * the engine can say (`storage.finished`), which also has the last word on which tasks these are. Never the runs of
 * automations, nor the chats of This computer.
 */
export function cleanUpScope(
  projects: readonly Project[],
  workspaces: readonly Workspace[],
  chats: readonly Chat[],
  projectId: string | null,
): { resting: Workspace[]; working: number } {
  const own = new Set(
    projects.filter(({ id, computer }) => !computer && (!projectId || id === projectId)).map(({ id }) => id),
  )
  const live = workspaces.filter(
    ({ projectId: of, archivedAt, automationId }) => own.has(of) && archivedAt === null && automationId === null,
  )
  const resting = live.filter((workspace) => !works(workspace, chats))
  return { resting, working: live.length - resting.length }
}

/**
 * Only its commits keep it from being finished, as far as this computer knows: the server of its project may know that
 * they are merged, so it is asked before the task is put under Look first.
 */
export const mayBeMerged = (task: FinishedTask) =>
  !task.finished &&
  !task.unknown &&
  task.commits > 0 &&
  task.files === 0 &&
  task.onlyHere.length === 0 &&
  !task.terminal &&
  !task.cutOff &&
  task.leads === 0

/** What the button and the title say about sizes of which some are not measured yet: the least that it is. */
export function sizeText(bytes: number, measured: number, of: number, format: (bytes: number) => string): string {
  if (measured === 0 || of === 0) return ''
  return measured < of ? `over ${format(bytes)}` : format(bytes)
}

/** How many tasks were left out, as they work or wait for the user. */
export const workingText = (many: number) =>
  many === 0
    ? ''
    : `${tasksText(many)} ${many === 1 ? 'works or waits' : 'work or wait'} for you and ${many === 1 ? 'stays' : 'stay'}`

/** "3 tasks". */
export const tasksText = (many: number) => count(many, 'task')
