import { leadsProject, MOST_HANDED_MS, type Project, type VecdoBot, type Workspace } from '@vecdo/protocol'
import { createContext } from 'react'
import { timeOfDay } from '../task/transcript.ts'
import { untilWord } from './plan.ts'

/** Everything that is handed over at once, while it counts (`everythingNow`). `null`: it is not. */
type All = VecdoBot['everything']

/** Whether a project comes with everything: not This computer, nor one that the user took back since. */
const comesWith = (
  everything: All,
  { id, computer }: Pick<Project, 'id' | 'computer'>,
): everything is NonNullable<All> => leadsProject({ id, computer }, everything)

/** The later of two ends. One without an end is the latest. */
const later = (a: number | null, b: number | null) => (a === null || b === null ? null : Math.max(a, b))

/**
 * Until when the bot leads a whole project, by itself or with everything: `null` until the user takes it back, and
 * `undefined` when it does not.
 */
export function ledUntil(
  project: Pick<Project, 'id' | 'computer' | 'handedAt' | 'handedUntil'>,
  everything: All,
): number | null | undefined {
  const own = project.handedAt ? (project.handedUntil ?? null) : undefined
  if (!comesWith(everything, project)) return own
  return own === undefined ? everything.until : later(own, everything.until)
}

/**
 * Until when the bot leads a task that the user handed over by itself: the later one, where it comes with its project or
 * with everything too. Not with everything where they took it back since, or a main chat above it (`ledTasks`).
 * `mainOf`: the task of the main chat that split one off.
 */
export function endOfTask(
  workspace: Workspace,
  project: Project | undefined,
  everything: All,
  mainOf: (task: Workspace) => Workspace | undefined,
): number | null {
  const own = ownEnd(workspace, project)
  if (!project || !comesWith(everything, project)) return own
  const seen = new Set<string>()
  for (let at: Workspace | undefined = workspace; at && !seen.has(at.id); at = mainOf(at)) {
    if (everything.kept.includes(at.id)) return own
    seen.add(at.id)
  }
  return later(own, everything.until)
}

/** What the user can hand to Vecdo Bot, as it is now. */
interface Handable {
  id: string
  name: string
  /** Whether its project has Full access, of which the bot takes a part away. */
  full: boolean
  /** Whether the bot leads it, so that the user can take it back. */
  led: boolean
  /** Until when it is led, `null` until the user takes it back. None where only its main chat could say so. */
  until?: number | null
}
export interface HandedTask extends Handable {
  /** The name of its project. */
  project: string
}
export interface HandedProject extends Handable {
  /** How many tasks it has that are not archived, and how many of them the user keeps for themselves until now. */
  tasks: number
  kept: number
}

/** What the cards and lines of its chat need of what is handed over, and how the user does it. `null`: not in its chat. */
export const HandOvers = createContext<
  | (Handables & {
      /** Whether the bot is on, so that anything can be handed over at all. */
      on: boolean
      /** Whether it answers the questions of its tasks, which the card says. */
      answering: boolean
      /** `until`: a time, or `null` until the user takes it back. */
      hand: (workspaceId: string, to: boolean, until?: number | null) => Promise<unknown>
      handProject: (projectId: string, to: boolean, until?: number | null) => Promise<unknown>
    })
  | null
>(null)

interface Handables {
  /** `null`: the task is gone or archived. */
  task: (workspaceId: string) => HandedTask | null
  /** `null`: Vecdo has forgotten the project. */
  project: (projectId: string) => HandedProject | null
}

/** The tasks and projects of the window by their ids, for a card that was shown before they became what they are now. */
export function handables({
  projects,
  workspaces,
  led,
  botId,
  everything = null,
  placeOf = () => undefined,
  titleOf,
}: {
  projects: readonly Project[]
  workspaces: readonly Workspace[]
  /** The workspaces of the tasks that the bot leads. */
  led: ReadonlySet<string>
  botId: string | null
  everything?: All
  /** The workspace of a chat. */
  placeOf?: (chatId: string) => string | undefined
  titleOf: (workspaceId: string) => string | undefined
}): Handables {
  const projectOf = (id: string) => projects.find((one) => one.id === id)
  const mainOf = ({ leadChatId }: Workspace) => {
    const place = leadChatId === null ? undefined : placeOf(leadChatId)
    return place === undefined ? undefined : workspaces.find(({ id }) => id === place)
  }
  const untilOfTask = (workspace: Workspace) => {
    const project = projectOf(workspace.projectId)
    if (workspace.handedAt) return endOfTask(workspace, project, everything, mainOf)
    if (workspace.leadChatId !== null) return workspace.leadChatId === botId ? null : undefined
    return project && ledUntil(project, everything)
  }
  return {
    task: (id) => {
      const workspace = workspaces.find((one) => one.id === id)
      if (!workspace || workspace.archivedAt !== null) return null
      const project = projectOf(workspace.projectId)
      const until = led.has(id) ? untilOfTask(workspace) : undefined
      return {
        ...{ id, name: titleOf(id) ?? workspace.name, project: project?.name ?? 'a project that is gone' },
        ...{ full: project?.access === 'full', led: led.has(id) },
        ...(until === undefined ? {} : { until }),
      }
    },
    project: (id) => {
      const project = projectOf(id)
      if (!project) return null
      const { name, access } = project
      const until = ledUntil(project, everything)
      const tasks = tasksIn(workspaces, id)
      return {
        ...{ id, name, full: access === 'full', led: until !== undefined, tasks: tasks.length, kept: keptIn(tasks) },
        ...(until === undefined ? {} : { until }),
      }
    },
  }
}

/** Whether a task stays the bot's when its own time is over: the user handed over its project after it. */
const goesOn = ({ keptAt }: Pick<Workspace, 'keptAt'>, project: Pick<Project, 'handedAt'> | null | undefined) =>
  !keptAt && !!project?.handedAt

/** Until when the bot leads a task that the user handed over by itself, `null` until they take it back. */
function ownEnd(task: Workspace, project: Project | undefined): number | null {
  const { handedUntil = null } = task
  if (handedUntil === null || !goesOn(task, project)) return handedUntil
  return project?.handedUntil ? Math.max(handedUntil, project.handedUntil) : null
}

/** The tasks that come with a project, not the archived ones. */
export const tasksIn = (workspaces: readonly Workspace[], projectId: string) =>
  workspaces.filter((workspace) => workspace.projectId === projectId && workspace.archivedAt === null)

/** How many of them the user keeps for themselves until now. */
export const keptIn = (tasks: readonly Workspace[]) =>
  tasks.filter(({ keptAt, handedAt }) => keptAt && !handedAt).length

/**
 * How long something is handed over: until the next morning, for a day, for a week, or until the user takes it back.
 * `asked`: until the time that they named when they asked the bot for the card.
 */
export type HowLong = 'asked' | 'morning' | 'day' | 'week' | 'open'

const HOUR = 60 * 60_000

/** The next 8 in the morning, on the clock of the user. One that comes within the hour is too soon to be meant. */
export function nextMorning(now: number): number {
  const at = new Date(now)
  at.setHours(8, 0, 0, 0)
  while (at.getTime() - now < HOUR) at.setDate(at.getDate() + 1)
  return at.getTime()
}

/** Until when it is, from now. `null`: until the user takes it back. `asked`: the time that they named. */
export const untilOf = (how: HowLong, now: number, asked: number | null = null): number | null =>
  ({ asked, morning: nextMorning(now), day: now + 24 * HOUR, week: now + MOST_HANDED_MS, open: null })[how]

/**
 * What is chosen before the user chooses: the time that they named. One that is over or too long is never made longer
 * for them, so then nothing is chosen, and `why` says it. Without one it has no end, as the owner chose it.
 */
export function firstChoice(asked: number | null, now: number): { how: HowLong | null; why: string | null } {
  if (asked === null) return { how: 'open', why: null }
  if (asked <= now)
    return { how: null, why: `The time that you named, ${untilWord(asked, now)}, is over. Choose another one.` }
  if (asked > now + MOST_HANDED_MS)
    return { how: null, why: 'Seven days are the most, or until you take it back. Choose one.' }
  return { how: asked === nextMorning(now) ? 'morning' : 'asked', why: null }
}

/** The choices as the user says them, first the time that they named unless it is one of the others. */
export function howLongs(now: number, asked: number | null = null): { value: HowLong; label: string }[] {
  const morning = nextMorning(now)
  const named = firstChoice(asked, now).how === 'asked' && asked !== null ? asked : null
  // Two mornings, like at half past seven, are told apart by their day.
  const same = named !== null && timeOfDay(named) === timeOfDay(morning)
  return [
    ...(named === null ? [] : [{ value: 'asked' as const, label: `Until ${untilWord(named, now)}` }]),
    { value: 'morning', label: `Until ${same ? untilWord(morning, now) : timeOfDay(morning)}` },
    { value: 'day', label: '24 hours' },
    { value: 'week', label: '7 days' },
    { value: 'open', label: 'Until I take it back' },
  ]
}

/** "this morning" before it has come, like at night, else "tomorrow morning". */
export const morningWord = (now: number): string =>
  new Date(nextMorning(now)).toDateString() === new Date(now).toDateString() ? 'this morning' : 'tomorrow morning'

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

/**
 * The tasks that come with a project: those that are there now, not the archived ones, and those that begin later.
 * `kept`: how many of them the user keeps for themselves until now, which come along too.
 */
export function withLater(tasks: number, kept = 0): string {
  const all =
    tasks === 0 ? 'None yet, and those that begin later' : `${count(tasks, 'task')}, and those that begin later`
  if (kept === 0) return all
  return `${all}, also ${kept === 1 ? 'the one that you keep' : `the ${kept} that you keep`} for yourself until now`
}

/** "2 projects and 1 task". */
export const howMany = (projects: number, tasks: number): string =>
  [projects > 0 ? [count(projects, 'project')] : [], tasks > 0 ? [count(tasks, 'task')] : []].flat().join(' and ')

/**
 * What taking one task back means, under "Take back from Vecdo Bot": until when the bot would have had it, or what stays
 * with the bot, because the task came with everything, with its project or with its main chat.
 */
export function backNote(
  task: Pick<Workspace, 'handedAt' | 'handedUntil' | 'keptAt' | 'leadChatId'>,
  project: Pick<Project, 'name' | 'handedAt'> | null,
  botId: string,
  now = Date.now(),
  everything = false,
): string {
  if (everything) return 'Only this one. All the rest stays with it'
  const { handedAt, handedUntil, leadChatId } = task
  if (handedAt && handedUntil && !goesOn(task, project)) return `Handed over until ${untilWord(handedUntil, now)}`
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
      .map((task) => {
        const project = projects.find(({ id }) => id === task.projectId)
        return {
          ...{ kind: 'task' as const, id: task.id, until: ownEnd(task, project) },
          name: titleOf(task.id) ?? task.name,
        }
      }),
  ]
}
