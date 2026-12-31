import { isOutOfSight, stateOf } from '@vecdo/protocol'
import iconHide from '../assets/icon-hide.svg'
import iconShow from '../assets/icon-show.svg'
import { type Filter, stillThere } from '../parts/filtering.ts'
import type { Task } from './plan.ts'

// Which tasks the lists leave out because the user hid them, and the filter that shows these again, the same in the sidebar
// and on the Board. The rule is the one of every client (`isOutOfSight`): what came to need the user after that is there all
// the same. No React here, so that tests can check it.

/** Whether the lists leave a task out: it is hidden, and nothing new in it needs the user. */
export const isAway = ({ workspace, chat }: Pick<Task, 'workspace' | 'chat'>): boolean => isOutOfSight(workspace, chat)

/** Whether the user hid a task, also one that is in the lists all the same. An archived one is in none of them. */
export const isHidden = ({ workspace }: Pick<Task, 'workspace'>): boolean =>
  !!workspace.hiddenAt && workspace.archivedAt === null

/** What the mark of a hidden task says, also why the lists have it all the same. `null`: it is not hidden. */
export function hiddenWords(task: Pick<Task, 'workspace' | 'chat'>): string | null {
  if (!isHidden(task)) return null
  if (isAway(task)) return 'Hidden'
  return `Hidden, and here again because ${stateOf(task.chat).is === 'problem' ? 'a problem stopped it' : 'it needs you'}`
}

/** Tasks in a sentence: by name when it is one, with those that it split off, else how many. `all`: with those too. */
const inWords = (picked: readonly Pick<Task, 'chat'>[], all: number): string => {
  const [one] = picked
  if (!one || picked.length > 1) return `${all} tasks`
  const its = all - 1
  return `“${one.chat.title}”${its > 0 ? ` and its ${its === 1 ? 'task' : `${its} tasks`}` : ''}`
}

/**
 * Said after tasks were hidden or are in the lists again, where those that newly needed the user were already. `all`: to
 * how many it was done, with the tasks of main chats.
 */
export function hidNote(picked: readonly Pick<Task, 'workspace' | 'chat'>[], all: number, hidden: boolean): string {
  const [is, stays] = all === 1 ? ['is', 'stays'] : ['are', 'stay']
  const were = picked.length === all && !picked.some(isAway)
  const how = hidden ? `${is} hidden` : were ? `${stays} in the lists` : `${is} in the lists again`
  return `${inWords(picked, all)} ${how}.`
}

/**
 * How tasks that were hidden, and are shown now, are hidden again as they were: in these parts, one after the other. What
 * is hidden with one request has one time, by which the tasks of a main chat come back with it. So one that the user had
 * hidden by itself goes before its main chat, and stays hidden when that one is shown. `were`: as they were while hidden.
 */
export function hiddenAgain(ids: readonly string[], were: readonly Task[]): string[][] {
  const byId = new Map(were.map((task) => [task.workspace.id, task]))
  const those = ids.flatMap((id) => byId.get(id) ?? [])
  const byChat = new Map(those.map((task) => [task.chat.id, task]))
  const places = new Map<string, number>()
  const placeOf = ({ workspace: { id, leadChatId, hiddenAt } }: Task): number => {
    const known = places.get(id)
    if (known !== undefined) return known
    // Also what is said while its main chat is looked at, so that this ends whatever they name.
    places.set(id, 0)
    const main = leadChatId ? byChat.get(leadChatId) : undefined
    const place = main ? placeOf(main) + (main.workspace.hiddenAt === hiddenAt ? 0 : 1) : 0
    places.set(id, place)
    return place
  }
  for (const task of those) placeOf(task)
  const parts = Map.groupBy(ids, (id) => places.get(id) ?? 0)
  return [...parts].toSorted(([a], [b]) => b - a).map(([, part]) => part)
}

/** What the filter can be set to. With nothing chosen a list has all but the hidden tasks. */
const CHOICES = [{ id: 'hidden' }, { id: 'shown' }] as const

/** Whether the filter leaves a task: those that are chosen, or as always while nothing is. */
export const inView = (chosen: readonly string[], task: Task): boolean =>
  chosen.length === 0 ? !isAway(task) : chosen.includes(isHidden(task) ? 'hidden' : 'shown')

export interface Seen {
  /** What is chosen, of what was kept: nothing once nothing is hidden, because then the filter is not there either. */
  visibility: string[]
  /** What a list is about before it is filtered: every task while the user chose something here, else those in sight. */
  tasks: Task[]
  /** How many are hidden. */
  hidden: number
}

/** The tasks for a list, of all that it could show. */
export function seenOf(all: readonly Task[], kept: string[]): Seen {
  const hidden = all.filter(isHidden).length
  const visibility = stillThere(kept, hidden > 0 ? CHOICES : [])
  return { visibility, hidden, tasks: visibility.length > 0 ? [...all] : all.filter((task) => !isAway(task)) }
}

/** The filter, only while something is hidden: whoever hides nothing never sees it. */
export function visibilityFilter({ hidden, visibility }: Seen, onChoose: Filter['onChoose']): Filter[] {
  if (hidden === 0) return []
  return [
    {
      ...{ one: 'visibility', many: 'tasks', chosen: visibility, onChoose },
      options: [
        { id: 'hidden', name: 'Hidden', icon: iconHide, detail: String(hidden) },
        { id: 'shown', name: 'Not hidden', icon: iconShow },
      ],
      usual: { name: 'All but hidden', label: `${hidden} hidden` },
    },
  ]
}
