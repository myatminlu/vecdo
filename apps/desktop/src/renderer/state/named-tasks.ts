import {
  atTime,
  type Chat,
  type Project,
  pullSays,
  type Stood,
  stateOf,
  type TaskPull,
  type Workspace,
} from '@vecdo/protocol'
import { createContext, useMemo } from 'react'
import { type MarkIs, markOf, standsWords } from '../parts/task-marks.ts'
import { isHidden } from '../shell/hiding.ts'
import { type Task, tasksOf } from '../shell/plan.ts'
import { pullAddress, pullKey } from './pulls.ts'
import { useSame } from './same.ts'

// The tasks as their names stand above what Vecdo Bot says of them, as the owner chose on 2026-12-30. Which task that is comes
// only from what the engine knows: the tasks that it woke the bot for, by their ids, and those that made a pull request to
// which a passage links, by its whole address. A name in the words of an agent never makes one, because two tasks can have
// the same name, and any text can have one in it: an agent that means a task links to its id (linked-tasks.ts).

export interface NamedTask {
  title: string
  /** What tells it from another task of exactly the same name: its project, or its branch where that is the same too. */
  beside: string | null
  /** How it stands now, also above words from long ago. */
  is: MarkIs
  /** Its project, and that it was put away. */
  where: string[]
  /** What the words for that are made of, only for a name that shows: hundreds of tasks would take a while. */
  stands: Stood
  pulls: readonly TaskPull[]
}

/** How it stands in words, with its project and its pull requests: for the pointer that rests on its name. */
export const tipOf = ({ title, where, stands, pulls }: NamedTask, now = Date.now()): string =>
  [title, [...where, standsWords(stands, now)].join(' · '), ...pulls.map((pull) => pullSays(pull, now))].join('\n')

/** What its name is for who hears the screen. */
export const saysOf = ({ title, where, stands }: NamedTask, now = Date.now()): string =>
  [title, ...where, standsWords(stands, now)].join('. ')

export interface NamedTasks {
  /** By its workspace. One that was deleted is not there. */
  tasks: Readonly<Record<string, NamedTask>>
  /** The tasks that made a pull request, by the key of its address. */
  pulls: Readonly<Record<string, readonly string[]>>
}

export type Known = Readonly<{ projects: Project[]; workspaces: Workspace[]; chats: Chat[] }>

/** All tasks, and what each of them is for who reads its name. */
export function namesOf({ projects, workspaces, chats }: Known) {
  const nameOf = new Map(projects.map(({ id, name }) => [id, name]))
  const all = tasksOf(workspaces, chats)
  const sameName = new Map<string, Task[]>()
  for (const task of all) sameName.set(task.chat.title, [...(sameName.get(task.chat.title) ?? []), task])
  const besideOf = ({ workspace, chat }: Task, now: number): string | null => {
    const others = (sameName.get(chat.title) ?? []).filter((one) => one.workspace.id !== workspace.id)
    if (others.length === 0) return null
    const project = nameOf.get(workspace.projectId)
    if (project && others.every((one) => one.workspace.projectId !== workspace.projectId)) return project
    return workspace.branch ?? `began ${atTime(workspace.createdAt, now)}`
  }
  const named = (task: Task, now = Date.now()): NamedTask => {
    const { workspace, chat } = task
    const { status, waitingFor, rests, lined, pulls = [] } = chat
    const project = nameOf.get(workspace.projectId)
    const away = workspace.archivedAt !== null ? 'Archived' : isHidden(task) ? 'Hidden' : null
    return {
      ...{ title: chat.title, beside: besideOf(task, now), is: markOf(chat), pulls },
      where: [...(project ? [project] : []), ...(away ? [away] : [])],
      // Without what changes with each word that its agent writes.
      stands: { status, waitingFor, rests, lined, lastTurn: null, updatedAt: 0, state: stateOf(chat) },
    }
  }
  return { all, named }
}

export function namedTasks(known: Known, now = Date.now()): NamedTasks {
  const { all, named } = namesOf(known)
  const tasks = Object.fromEntries(all.map((task): [string, NamedTask] => [task.workspace.id, named(task, now)]))
  return { tasks, pulls: madeBy(known.workspaces, known.chats) }
}

/** Which tasks made each pull request. The main chat of a task shows that one too, and has not made it. */
function madeBy(workspaces: readonly Workspace[], chats: readonly Chat[]): Record<string, string[]> {
  const whose = new Map(chats.map(({ id, workspaceId }) => [id, workspaceId]))
  const mainOf = new Map(workspaces.map(({ id, leadChatId }) => [id, leadChatId && whose.get(leadChatId)]))
  const pulls = new Map<string, Set<string>>()
  for (const { workspaceId, pulls: own = [] } of chats) {
    for (const { url } of own) {
      const address = pullAddress(url)
      if (!address) continue
      const key = pullKey(address)
      pulls.set(key, (pulls.get(key) ?? new Set()).add(workspaceId))
    }
  }
  return Object.fromEntries(
    [...pulls].map(([key, tasks]) => {
      const mains = new Set([...tasks].map((id) => mainOf.get(id)))
      return [key, [...tasks].filter((id) => !mains.has(id))]
    }),
  )
}

/** The names, the same object until something that they show changes, so that they are drawn only for that. */
export function useNamedTasks({ projects, workspaces, chats }: Known): NamedTasks {
  return useSame(useMemo(() => namedTasks({ projects, workspaces, chats }), [projects, workspaces, chats]))
}

/** The names of a chat that shows them, and what a press on one does. `null`: it shows none, like the chat of a task. */
export const Names = createContext<(NamedTasks & { open: (workspaceId: string) => void }) | null>(null)

/** The marks of a task that needs the user, the one that says most first. */
const NEEDS: readonly MarkIs[] = ['needs', 'asks', 'later']

/** Whether a problem stopped it or it needs the user now: as long as that is so, nothing that tells of it hides it. */
export const isOpen = (task: NamedTask | undefined): boolean =>
  task !== undefined && (task.is === 'problem' || NEEDS.includes(task.is))

/** How many of these tasks a problem stopped and how many need the user now, for where their names do not show. */
export function openOf(
  { tasks }: Pick<NamedTasks, 'tasks'>,
  ids: readonly string[],
): { is: MarkIs; count: number; says: string }[] {
  const marks = ids.flatMap((id) => tasks[id]?.is ?? [])
  const stopped = marks.filter((is) => is === 'problem').length
  const needs = marks.filter((is) => NEEDS.includes(is)).length
  const which = NEEDS.find((is) => marks.includes(is))
  return [
    ...(stopped > 0 ? [{ is: 'problem' as const, count: stopped, says: `${stopped} stopped by a problem` }] : []),
    ...(which ? [{ is: which, count: needs, says: `${needs} ${needs === 1 ? 'needs' : 'need'} you` }] : []),
  ]
}

/** The tasks that made the pull requests at these addresses, each once, in their order. */
export function tasksAt({ pulls }: Pick<NamedTasks, 'pulls'>, urls: readonly string[]): string[] {
  const found = urls.flatMap((url) => {
    const address = pullAddress(url)
    return address ? (pulls[pullKey(address)] ?? []) : []
  })
  return [...new Set(found)]
}
