import { MOST_HANDED_MS, type Project, type Workspace } from '@vecdo/protocol'
import { createContext } from 'react'
import { timeOfDay } from '../task/transcript.ts'
import { untilWord } from './plan.ts'

/** A task on the card with which the user hands it to Vecdo Bot, as it is now. */
export interface HandedTask {
  id: string
  name: string
  project: string
  /** `taken`: the user can take it back. `with`: it is led with its main chat or its project, and comes back with that. */
  led: 'no' | 'taken' | 'with'
}

/** What the cards and lines of its chat need of what is handed over, and how the user does it. `null`: not in its chat. */
export const HandOvers = createContext<{
  /** `null`: the task is gone or archived. */
  find: (workspaceId: string) => HandedTask | null
  /** `null`: Vecdo has forgotten the project. */
  project: (projectId: string) => Project | null
  /** Whether the bot is on, so that a task can be handed over at all. */
  on: boolean
  /** Whether it answers the questions of its tasks, which the card says. */
  answering: boolean
  hand: (workspaceId: string, to: boolean) => Promise<unknown>
  handProject: (projectId: string, to: boolean) => Promise<unknown>
} | null>(null)

/** How long something is handed over: until the next morning, for a day, for a week, or until the user takes it back. */
export type HowLong = 'morning' | 'day' | 'week' | 'open'

const HOUR = 60 * 60_000

/** The next 8 in the morning, on the clock of the user. One that comes within the hour is too soon to be meant. */
export function nextMorning(now: number): number {
  const at = new Date(now)
  at.setHours(8, 0, 0, 0)
  while (at.getTime() - now < HOUR) at.setDate(at.getDate() + 1)
  return at.getTime()
}

/** Until when it is, from now. `null`: until the user takes it back. */
export const untilOf = (how: HowLong, now: number): number | null =>
  ({ morning: nextMorning(now), day: now + 24 * HOUR, week: now + MOST_HANDED_MS, open: null })[how]

/** The choices as the user says them. */
export const howLongs = (now: number): { value: HowLong; label: string }[] => [
  { value: 'morning', label: `Until ${timeOfDay(nextMorning(now))}` },
  { value: 'day', label: '24 hours' },
  { value: 'week', label: '7 days' },
  { value: 'open', label: 'Until I take it back' },
]

/** "this morning" before it has come, like at night, else "tomorrow morning". */
export const morningWord = (now: number): string =>
  new Date(nextMorning(now)).toDateString() === new Date(now).toDateString() ? 'this morning' : 'tomorrow morning'

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

/** The tasks that come with a project: those that are there now, not the archived ones, and those that begin later. */
export const withLater = (tasks: number): string =>
  tasks === 0 ? 'None yet, and those that begin later' : `${count(tasks, 'task')}, and those that begin later`

/**
 * What taking one task back means, under "Take back from Vecdo Bot": until when the bot would have had it, or what stays
 * with the bot, because the task came with its project or with its main chat.
 */
export function backNote(
  { handedAt, handedUntil, leadChatId }: Pick<Workspace, 'handedAt' | 'handedUntil' | 'leadChatId'>,
  project: Pick<Project, 'name' | 'handedAt'> | null,
  botId: string,
  now = Date.now(),
): string {
  if (handedAt && handedUntil) return `Handed over until ${untilWord(handedUntil, now)}`
  if (project?.handedAt) return `Only this one. ${project.name} stays with it`
  if (handedAt || leadChatId === botId) return 'It works on as your own task'
  return 'Only this one. Its main chat stays with it'
}

/** What the user has handed over, for the board: whole projects first, then tasks one by one, the newest first. */
export interface HandedRow {
  kind: 'project' | 'task'
  id: string
  name: string
  /** `null`: until the user takes it back. */
  until: number | null
}

export function handedRows(
  projects: readonly Project[],
  workspaces: readonly Workspace[],
  titleOf: (workspaceId: string) => string | undefined,
): HandedRow[] {
  const newest = (a: { handedAt?: number | null }, b: { handedAt?: number | null }) =>
    (b.handedAt ?? 0) - (a.handedAt ?? 0)
  return [
    ...projects
      .filter(({ handedAt }) => handedAt)
      .toSorted(newest)
      .map(({ id, name, handedUntil = null }) => ({ kind: 'project' as const, id, name, until: handedUntil })),
    ...workspaces
      .filter(({ handedAt, archivedAt }) => handedAt && archivedAt === null)
      .toSorted(newest)
      .map(({ id, name, handedUntil = null }) => ({
        ...{ kind: 'task' as const, id, until: handedUntil },
        name: titleOf(id) ?? name,
      })),
  ]
}
