import { type Chat, type FinishedTask, namesText, type Project, tasksText, type Workspace } from '@vecdo/protocol'
import { hasNothingOpen } from '../parts/task-marks.ts'

// The card with which Vecdo Bot offers to clean up says the same of a task, in the same words.
export { finishedText, reasonOf, tasksText } from '@vecdo/protocol'

/** From how many finished tasks on the sidebar offers to clean them up: one or two are no mess. */
export const OFFERED_FROM = 3

/** What goes for good with a task, because no git and no backup has it. Empty when there is nothing like that. */
export const goesForGood = ({ onlyHere }: Pick<FinishedTask, 'onlyHere'>) =>
  onlyHere.length > 0 ? `Only here, goes for good: ${namesText(onlyHere)}` : ''

/** Whether the user hid a task: they keep it, so it is never offered to clean up as one of the finished. */
export const isKept = (workspaces: readonly Workspace[], id: string): boolean =>
  !!workspaces.find((workspace) => workspace.id === id)?.hiddenAt

/**
 * The finished tasks that are still there, that nobody hid and in which nothing has opened since, from what an earlier
 * look found.
 */
export function stillFinished(
  found: readonly string[],
  workspaces: readonly Workspace[],
  chats: readonly Chat[],
): string[] {
  const live = new Set(
    workspaces.filter(({ archivedAt, hiddenAt }) => archivedAt === null && !hiddenAt).map(({ id }) => id),
  )
  for (const chat of chats) if (!hasNothingOpen(chat)) live.delete(chat.workspaceId)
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
  !task.open &&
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

/** How many tasks were left out: their agents work, or wait for the user or for a command. */
export const workingText = (many: number) =>
  many === 0
    ? ''
    : `${tasksText(many)} ${many === 1 ? 'is in the middle of its work and stays' : 'are in the middle of their work and stay'}`
