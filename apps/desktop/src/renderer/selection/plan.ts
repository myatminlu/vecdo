import type { Chat } from '@vecdo/protocol'
import { canMark, doneMeans } from '../done/plan.ts'
import { isAway, isHidden } from '../shell/hiding.ts'
import { canPause, isWorking } from '../shell/pause-plan.ts'
import type { Task } from '../shell/plan.ts'
import type { Chosen } from './store.ts'

// What can be done with the tasks that the user chose, and what is said of it before and after. Each button is for those
// of them to which it means something, and says how many these are where they are not all. No React here, so that tests can
// check it. What the engine then finds when the turn of each comes counts more than what stands here.

/** What the bar does to tasks at once, in its order. Account, model and effort are apart, because each is a choice. */
export const ACTS = ['done', 'hide', 'show', 'archive', 'restore', 'pause', 'resume', 'change', 'remove'] as const
export type Act = (typeof ACTS)[number]

const isArchived = ({ workspace }: Task): boolean => workspace.archivedAt !== null

/** `pausing`: the chats whose agents still end a step before they pause (`PauseState`). */
export interface Now {
  tasks: readonly Task[]
  chats: readonly Chat[]
  pausing: readonly string[]
}

const BUSY = 'at work or waiting for you'

/**
 * Why something is not done to a task, after "that is" or "that are". `null`: it is. Neither Archive nor Delete takes one
 * whose agent works or waits, as for one task alone.
 */
function whyNot(act: Act, task: Task, pausing: readonly string[]): string | null {
  const { chat } = task
  if (act === 'restore') return isArchived(task) ? null : 'not archived'
  if (act === 'remove') return isWorking(chat) ? BUSY : null
  if (isArchived(task)) return 'archived'
  switch (act) {
    case 'done':
      return canMark(task) ? null : chat.lastTurn ? 'done already' : 'without a message yet'
    case 'hide':
      return isAway(task) ? 'hidden already' : null
    case 'show':
      return isHidden(task) ? null : 'not hidden'
    case 'archive':
      return isWorking(chat) ? BUSY : null
    case 'pause':
      if (pausing.includes(chat.id) || chat.status === 'paused') return 'paused already'
      return canPause(chat) ? null : 'not at work'
    // One that still ends its step is taken back before it pauses.
    case 'resume':
      return chat.status === 'paused' || pausing.includes(chat.id) ? null : 'not paused'
    case 'change':
      return chat.lastTurn ? null : 'without a message yet'
  }
}

/** The tasks that each main chat split off, by the workspace of the main chat. */
function byMain({ tasks, chats }: Pick<Now, 'tasks' | 'chats'>): ReadonlyMap<unknown, readonly Task[]> {
  const places = new Map(chats.map(({ id, workspaceId }) => [id, workspaceId]))
  return Map.groupBy(tasks, ({ workspace: { leadChatId } }) => leadChatId && places.get(leadChatId))
}

/** These tasks and what they split off, and what that split off, as far as `takes` says. Each once, these first. */
function withOwn(
  these: readonly Task[],
  below: ReadonlyMap<unknown, readonly Task[]>,
  takes: (own: Task, main: Task) => boolean,
): Task[] {
  const all = [...new Map(these.map((task) => [task.workspace.id, task])).values()]
  const there = new Set(all.map(({ workspace }) => workspace.id))
  // It gets longer while it is walked through.
  for (const main of all)
    for (const own of below.get(main.workspace.id) ?? []) {
      if (there.has(own.workspace.id) || !takes(own, main)) continue
      there.add(own.workspace.id)
      all.push(own)
    }
  return all
}

/**
 * The tasks that chosen main chats split off, and are not chosen themselves: they are not in what is done until the user
 * says so. Of a main chat that is archived its archived ones, and of any other those that are not, as the lists have them.
 */
export const ownOf = (chosen: readonly Task[], now: Pick<Now, 'tasks' | 'chats'>): Task[] =>
  withOwn(chosen, byMain(now), (own, main) => isArchived(own) === isArchived(main)).slice(
    new Set(chosen.map(({ workspace }) => workspace.id)).size,
  )

/** What is chosen, as tasks. */
export interface Picked {
  /** Those that the user ticked and sees. */
  ticked: Task[]
  /** What the main chats among them split off, and is not ticked itself. */
  own: Task[]
  /** All that something is done to: those, and these too when the user said so. */
  tasks: Task[]
}

export function pickedOf({ ids, along }: Pick<Chosen, 'ids' | 'along'>, now: Pick<Now, 'tasks' | 'chats'>): Picked {
  const byId = new Map(now.tasks.map((task) => [task.workspace.id, task]))
  const ticked = ids.flatMap((id) => byId.get(id) ?? [])
  const own = ownOf(ticked, now)
  return { ticked, own, tasks: along ? [...ticked, ...own] : ticked }
}

/** The tasks that the engine hides or shows with these, by the same rule as `Store.hideWorkspaces`. */
function hiddenWith(these: readonly Task[], now: Now, hidden: boolean): Task[] {
  const at = ({ workspace }: Task) => workspace.hiddenAt ?? null
  return withOwn(
    these,
    byMain(now),
    (own, main) => !isArchived(own) && (at(own) === at(main) || (hidden && at(own) === null)),
  )
}

/** What can be done, each with the tasks that it would be done to. */
export type CanDo = Record<Act, Task[]>

export function canDo(chosen: readonly Task[], now: Now): CanDo {
  const of = (act: Act) => chosen.filter((task) => whyNot(act, task, now.pausing) === null)
  return {
    done: of('done'),
    hide: hiddenWith(of('hide'), now, true),
    show: hiddenWith(of('show'), now, false),
    archive: of('archive'),
    restore: of('restore'),
    pause: of('pause'),
    resume: of('resume'),
    change: of('change'),
    remove: of('remove'),
  }
}

export const tasksWords = (count: number): string => `${count} ${count === 1 ? 'task' : 'tasks'}`

/** What each does, in the tooltip of its button. `one`: it is for a single task. */
const DOES: Record<Act, (one: boolean) => string> = {
  done: doneMeans,
  hide: (one) =>
    one
      ? 'Out of the lists, until you show it again or it needs you. Nothing of it stops or goes.'
      : 'Out of the lists, until you show them again or they need you. Nothing of them stops or goes.',
  show: () => 'The sidebar and the Board have them again.',
  archive: (one) =>
    one
      ? 'Its folder goes, to free the disk. Its chat, its branch and its changes stay, and Restore brings it back.'
      : 'Their folders go, to free the disk. Their chats, branches and changes stay, and Restore brings them back.',
  restore: (one) =>
    one
      ? 'Its folder is there again, on its branch and with its changes.'
      : 'Their folders are there again, on their branches and with their changes.',
  pause: () => 'Each agent ends the step that runs first. What it waits for is kept.',
  resume: () => 'Each goes on where it was, with the account that it has.',
  change: () =>
    'What works goes on with it after the step that runs. The others have it for what comes next: none starts.',
  remove: () => 'For good, with the folder and the chat. Vecdo looks first at what would be lost, and asks.',
}

/** What is said of those that are left out, like "Not the 2 that are at work or waiting for you: stop or pause them first." */
function leftOut(act: Act, chosen: readonly Task[], { pausing }: Now): string[] {
  const reasons = Map.groupBy(chosen, (task) => whyNot(act, task, pausing))
  return [...reasons].flatMap(([why, { length: count }]) => {
    if (why === null) return []
    const who = chosen.length === 1 ? 'It is' : count === 1 ? 'Not the one that is' : `Not the ${count} that are`
    return [`${who} ${why}${why === BUSY ? `: stop or pause ${count === 1 ? 'it' : 'them'} first` : ''}.`]
  })
}

/** A button of the bar, or a row in the menu of a task that is chosen with others. */
export interface Offered {
  act: Act
  /** Those that it is done to. Empty: it means something to them, but none can have it now, which its tooltip says. */
  tasks: Task[]
  /** For how many it is, where these are not just the ones that are chosen. */
  count: number | null
  title: string
}

/** What the bar offers for the chosen tasks: only what means something to one of them. */
export function offeredFor(chosen: readonly Task[], now: Now): Offered[] {
  const can = canDo(chosen, now)
  const ids = new Set(chosen.map(({ workspace }) => workspace.id))
  return ACTS.flatMap((act): Offered[] => {
    const tasks = can[act]
    // Stopping them first is all that is missing, so it is there and says that.
    const later =
      (act === 'archive' || act === 'remove') && chosen.some((task) => whyNot(act, task, now.pausing) === BUSY)
    if (tasks.length === 0 && !later) return []
    const own = tasks.filter(({ workspace }) => !ids.has(workspace.id)).length
    const [were, them] = [own === 1 ? 'was' : 'were', chosen.length === 1 ? 'it' : 'them']
    const also = own > 0 ? [`And ${tasksWords(own)} that ${were} split off from ${them}.`] : []
    const title = [DOES[act](tasks.length === 1), ...also, ...leftOut(act, chosen, now)].join('\n')
    return [{ act, tasks, count: tasks.length === chosen.length && own === 0 ? null : tasks.length, title }]
  })
}
