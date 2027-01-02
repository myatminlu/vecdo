import { dayOf, daysAgo } from '@/words/time'
import { type Agent, type Idea, type Item, STATES, type State, type Task, type World } from './world'

// What the pages make of the tasks and the ideas. Nothing here knows a screen or a language.

/** The columns of the board. A problem needs the user like a question does, so both stand in the first one. */
export const COLUMNS = ['you', 'working', 'watching', 'paused', 'done'] as const satisfies readonly State[]
export type Column = (typeof COLUMNS)[number]
export const columnOf = (state: State): Column => (state === 'bad' ? 'you' : state)
export const statesOf = (column: Column): State[] => STATES.filter((state) => columnOf(state) === column)

export interface Filter {
  /** Words that stand in the name of a task or its project. */
  words: string
  states: readonly State[]
  projects: readonly string[]
  agents: readonly Agent[]
  unread: boolean
}
export const NO_FILTER: Filter = { words: '', states: [], projects: [], agents: [], unread: false }

/** How many things are chosen in the filter. What is searched for stands in its own field and does not count. */
export const chosenIn = ({ states, projects, agents, unread }: Filter): number =>
  states.length + projects.length + agents.length + (unread ? 1 : 0)

/** The column that the filter shows alone. */
export const onlyColumn = ({ states }: Filter): Column | null =>
  COLUMNS.find((column) => {
    const own = statesOf(column)
    return states.length === own.length && own.every((state) => states.includes(state))
  }) ?? null

export const isFiltered = (filter: Filter): boolean => chosenIn(filter) > 0 || filter.words.trim() !== ''

export function filtered(tasks: readonly Task[], { words, states, projects, agents, unread }: Filter): Task[] {
  const wanted = words.toLocaleLowerCase().split(/\s+/).filter(Boolean)
  return tasks.filter((task) => {
    if (states.length > 0 && !states.includes(task.state)) return false
    if (projects.length > 0 && !projects.includes(task.project)) return false
    if (agents.length > 0 && !agents.includes(task.agent)) return false
    if (unread && !task.unread) return false
    const text = `${task.name} ${task.project} ${task.now ?? ''}`.toLocaleLowerCase()
    return wanted.every((word) => text.includes(word))
  })
}

/** What needs the user first, then what is newest: in each state the same order as on the computer. */
export function inOrder(tasks: readonly Task[]): Task[] {
  return [...tasks].sort((a, b) => STATES.indexOf(a.state) - STATES.indexOf(b.state) || b.at - a.at)
}

export type GroupBy = 'state' | 'project' | 'day'
export interface Group {
  /** A column, the name of a project, or how many days ago: 0, 1 or 2 for all that is earlier. */
  key: string
  tasks: Task[]
}

/** The groups of the board. Every column is there, also an empty one, so that each stays in its place. */
export function grouped(tasks: readonly Task[], by: GroupBy, now: number): Group[] {
  const sorted = inOrder(tasks)
  if (by === 'state')
    return COLUMNS.map((key) => ({ key, tasks: sorted.filter((task) => columnOf(task.state) === key) }))
  if (by === 'day') {
    // A computer whose clock is a little ahead may write a time of tomorrow, and nothing is left out for that.
    const ago = ({ at }: Task) => Math.min(Math.max(daysAgo(at, now), 0), 2)
    return [0, 1, 2]
      .map((days) => ({ key: String(days), tasks: sorted.filter((task) => ago(task) === days) }))
      .filter((group) => group.tasks.length > 0)
  }
  const names = [...new Set(sorted.map((task) => task.project))]
  return names
    .map((key) => ({ key, tasks: sorted.filter((task) => task.project === key) }))
    .sort((a, b) => b.tasks.length - a.tasks.length || a.key.localeCompare(b.key))
}

interface Counts {
  /** What waits for the user: questions and problems, each task once. */
  turn: number
  working: number
  /** What ended today by the clock of the phone. */
  today: number
}
export function countsOf(tasks: readonly Task[], now: number): Counts {
  const is = (column: Column) => tasks.filter((task) => columnOf(task.state) === column)
  return {
    turn: is('you').length,
    working: is('working').length,
    today: is('done').filter((task) => daysAgo(task.at, now) === 0).length,
  }
}

/** Whether nothing is left to stop. A task may go on again while the bot is still stopped. */
export const isAllStopped = ({ bot, tasks }: Pick<World, 'bot' | 'tasks'>): boolean =>
  bot.is === 'stopped' && !tasks.some(({ state }) => state === 'working')

/**
 * What was said last in the chat of the bot, which is another one with each word that comes. What the bot does before it
 * answers is nothing that the user misses while they read further up.
 */
export function saidLast(items: readonly Item[]): string | undefined {
  const last = items.at(-1)
  return last && last.kind !== 'step' ? `${last.id} ${last.text}` : undefined
}

/** The ideas that still wait for the user, and those that became a task, each with the newest first. */
export function ideasOf(ideas: readonly Idea[]): { open: Idea[]; used: Idea[] } {
  return {
    open: ideas.filter(({ usedAt }) => usedAt === null).sort((a, b) => b.at - a.at),
    used: ideas.filter(({ usedAt }) => usedAt !== null).sort((a, b) => (b.usedAt ?? 0) - (a.usedAt ?? 0)),
  }
}

/**
 * One idea of an earlier day for each day, one after the other, so that none is forgotten. It is the same the whole day,
 * and once it became a task there is none until tomorrow.
 */
export function ideaOfDay(ideas: readonly Idea[], now: number): Idea | null {
  const today = dayOf(now)
  const old = ideas
    .filter(({ at, usedAt }) => at < today && (usedAt === null || usedAt >= today))
    .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))
  const day = new Date(now)
  const days = Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()) / 86_400_000
  const one = old[days % old.length]
  return one?.usedAt === null ? one : null
}

/** Where the files are that stand anywhere in it. */
export function urisIn(shown: unknown): string[] {
  if (typeof shown !== 'object' || shown === null) return []
  if ('uri' in shown) return typeof shown.uri === 'string' ? [shown.uri] : []
  return Object.values(shown).flatMap(urisIn)
}
