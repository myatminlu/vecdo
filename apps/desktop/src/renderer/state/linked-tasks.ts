import { createContext, useContext, useSyncExternalStore } from 'react'
import type { Task } from '../shell/plan.ts'
import { type Known, type NamedTask, namesOf, saysOf } from './named-tasks.ts'
import { sameDeep } from './same.ts'

// The tasks that an agent names in what the user reads, as the owner asked on 2027-01-01: each name is pressed like a card
// of the Board, and the chat of its task comes in from the right. An agent writes the id with the name (`taskIdOf` of the
// protocol), and here it is looked up among the tasks that the engine has. What is not there, or is the beginning of more
// than one, leads nowhere and stays words: to open none is better than to open the wrong one. A press only shows the chat.

export interface LinkedTask {
  workspaceId: string
  task: NamedTask
}

interface Made {
  named: (task: Task) => NamedTask
  /** By their workspaces. */
  tasks: ReadonlyMap<string, Task>
  /** The chats and the tasks by the beginning of their ids, which is all that Vecdo Bot writes of one. */
  ids: ReadonlyMap<string, readonly { id: string; workspaceId: string }[]>
}

/** So much of an id is enough to look for it. */
const BEGINNING = 8

/** All tasks of the window by their ids, for whatever links to one. */
export class KnownTasks {
  #known: Known | null = null
  /** Made once somebody asks after something changed: most of the time no name of a task is on the screen. */
  #made: Made | null = null
  #version = 0
  readonly #read = new Map<string, { version: number; is: LinkedTask | null }>()
  readonly #listeners = new Set<() => void>()

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  /** Takes the tasks as they are now. Whoever shows one is drawn again only when something of that one changed. */
  take({ projects, workspaces, chats }: Known): void {
    const before = this.#known
    if (before?.projects === projects && before.workspaces === workspaces && before.chats === chats) return
    this.#known = { projects, workspaces, chats }
    this.#made = null
    this.#version += 1
    for (const listener of this.#listeners) listener()
  }

  /** The one task with this id, or whose id begins so. The same object as long as nothing of it changed. */
  of(id: string): LinkedTask | null {
    const last = this.#read.get(id)
    if (last?.version === this.#version) return last.is
    const now = this.#find(id)
    const is = last && sameDeep(last.is, now) ? last.is : now
    this.#read.set(id, { version: this.#version, is })
    return is
  }

  #find(id: string): LinkedTask | null {
    if (!this.#known) return null
    this.#made ??= made(this.#known)
    const { ids, tasks, named } = this.#made
    const fits = (ids.get(id.slice(0, BEGINNING)) ?? []).filter((one) => one.id.startsWith(id))
    const workspaceId = fits[0]?.workspaceId
    if (!workspaceId || fits.some((one) => one.workspaceId !== workspaceId)) return null
    const task = tasks.get(workspaceId)
    return task ? { workspaceId, task: named(task) } : null
  }
}

function made(known: Known): Made {
  const all = [
    ...known.chats.map(({ id, workspaceId }) => ({ id, workspaceId })),
    ...known.workspaces.map(({ id }) => ({ id, workspaceId: id })),
  ]
  const ids = new Map<string, { id: string; workspaceId: string }[]>()
  for (const one of all) {
    const begins = one.id.slice(0, BEGINNING)
    const others = ids.get(begins)
    if (others) others.push(one)
    else ids.set(begins, [one])
  }
  const { all: tasks, named } = namesOf(known)
  return { ids, named, tasks: new Map(tasks.map((task) => [task.workspace.id, task])) }
}

/** The tasks of the window. `null` where there are none, like in a preview: a name is only words then. */
export const LinkedTasks = createContext<KnownTasks | null>(null)

/** What a press on the name of a task does where it stands. In the chat of the panel the other one comes in its place. */
export const OpensTask = createContext<((workspaceId: string) => void) | null>(null)

const NEVER = () => () => {}

/** The task to which a name links, and how it stands now. `null`: there is not exactly one. */
export function useLinkedTask(id: string): LinkedTask | null {
  const tasks = useContext(LinkedTasks)
  const read = () => tasks?.of(id) ?? null
  return useSyncExternalStore(tasks ? tasks.subscribe : NEVER, read, read)
}

/** The words of a text that are letters or numbers, without the signs and the joiners between them. */
const wordsOf = (text: string): string[] =>
  text
    .normalize('NFC')
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean)

/**
 * Whether words say the name of a task as the user sees it, also when they are only a part of it. Else the name stands
 * beside them, so that nobody opens another task than they think, like by an older name or by what a text calls it.
 */
export function saysName(words: string, title: string): boolean {
  const name = wordsOf(title).join('')
  const said = wordsOf(words)
  return said.length > 0 && said.every((word) => name.includes(word))
}

/** What a link to a task is for who hears the screen: its words, and then which task that is and how it stands. */
export const linkSays = (words: string, { task }: LinkedTask): string => `${words}: opens the chat of ${saysOf(task)}`
