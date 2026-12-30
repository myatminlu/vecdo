import {
  type Account,
  ago,
  asksIn,
  type Chat,
  type GithubRepo,
  GOES_ON_SOON,
  type Project,
  searchWords,
  todoOf,
  type Workspace,
  waitsForUser,
} from '@vecdo/protocol'
import { dayLabel } from '../decisions/plan.ts'
import { modelName, type Place } from '../new-conversation/plan.ts'
import { shownAfter } from '../parts/closing.ts'
import { keptChoice, lets, stillThere } from '../parts/filtering.ts'
import { urlIn, withoutUrl } from '../task/left.ts'
import { leadOf, type Member, membersByLead } from './lead.ts'

// What the sidebar shows, from the data of the engine. No React here, so that tests can check it.

/** What the user calls a task: a workspace with its newest chat. */
export interface Task {
  workspace: Workspace
  chat: Chat
}

/** Where the main part of the window is. */
import type { LogPart } from '../decisions/plan.ts'
import type { SettingsPage } from '../settings/plan.ts'

export type Route =
  | { kind: 'new'; projectId: string | null }
  | { kind: 'task'; workspaceId: string }
  /** Vecdo Bot: one chat for all projects, with the board beside it. */
  | { kind: 'bot' }
  /** `adding`: with Add an account open. */
  | { kind: 'accounts'; adding: boolean }
  /**
   * What was decided, and what is always allowed. What waits is in the sidebar. `tab`: with what is set aside for the
   * user, or the log of what was done without asking, of one chat or of all. `log`: a part of what the bot did.
   */
  | { kind: 'decisions'; tab?: 'aside' | 'done'; chatId?: string | null; log?: LogPart }
  /** A page of Settings, which has a sidebar of its own. `skill`: a skill to open there, like one that an agent used. */
  | { kind: 'settings'; page: SettingsPage; skill?: string }
  /** A new conversation in a tab beside the open tasks of its project. */
  | { kind: 'draft'; id: string }
  /** The page of a project: its tasks by day. */
  | { kind: 'project'; projectId: string }
  /** The tasks that Vecdo starts by itself at the times the user set. */
  | { kind: 'automations' }
  /** What the user keeps for later. */
  | { kind: 'ideas' }
  /** One automation, to change it and see its runs, or a new one with `null`, filled in with one of the examples. */
  | { kind: 'automation'; id: string | null; example?: number | null }

/** A new conversation in a tab, not sent yet, so only the app knows it. Its id stands among the ids of the tasks. */
export interface DraftTab {
  storageKey?: string
  id: string
  projectId: string
  initialPlace?: Place
  initialAlso?: readonly string[]
}

export const isDraft = (id: string) => id.startsWith('new:')
export const draftId = () => `new:${crypto.randomUUID()}`

/** Every task, each with its newest chat. A workspace whose chat is not made yet is no task yet. */
export function tasksOf(workspaces: Workspace[], chats: Chat[]): Task[] {
  const newest = new Map<string, Chat>()
  for (const chat of chats) {
    const other = newest.get(chat.workspaceId)
    if (!other || chat.createdAt >= other.createdAt) newest.set(chat.workspaceId, chat)
  }
  return workspaces.flatMap((workspace) => {
    const chat = newest.get(workspace.id)
    return chat ? [{ workspace, chat }] : []
  })
}

/** What an answer left to the user, "Left to you": its first point, how many there are, and since when. */
export interface LeftToUser {
  text: string
  count: number
  at: number
}

/** The points of each finished answer, once: a finished answer does not change. By the id of its turn. */
const leftIn = new Map<string, LeftToUser | null>()

/**
 * What the last answer of a chat asks the user in its status, `null` for nothing. Only while nothing came after it:
 * any turn that starts closes the points, like in the chat, and so does skipping them (`answeredSince`). While its turn
 * still runs and only waits, the engine says what there is to do instead (`todoOf` of the protocol). `dropped`: the
 * numbers of those that they dropped on the list of what is set aside, on any device (`BotBoard.dropped`).
 */
export function leftToUser(
  { status, lastTurn }: Pick<Chat, 'status' | 'lastTurn'>,
  dropped: readonly number[] = [],
): LeftToUser | null {
  if (status !== 'finished' || !lastTurn?.result || lastTurn.endedAt === null) return null
  const key = [lastTurn.id, ...dropped].join(' ')
  const known = leftIn.get(key)
  if (known !== undefined) return known
  // As in the engine (`todoIn`): what asks them something. A note is only in the answer, which is unread until then.
  const asks = asksIn(lastTurn.result).filter((_, n) => !dropped.includes(n + 1))
  const [first] = asks
  const left = first ? { text: inOneLine(first.text), count: asks.length, at: lastTurn.endedAt } : null
  // The newest thousand are enough for the chats of a sidebar.
  if (leftIn.size >= 1_000) leftIn.delete(leftIn.keys().next().value ?? '')
  leftIn.set(key, left)
  return left
}

/**
 * What stands beside "Decision Box": how many wait, what finished tasks left to the user, and what is set aside for them.
 * There is room for a dozen letters, so nothing stands beside "4 set aside" while nothing waits.
 */
export function boxCount({ waiting, left, aside }: { waiting: number; left: number; aside: number }): string {
  if (aside > 0 && waiting === 0 && left === 0) return `${aside} set aside`
  const counts = [String(waiting), left > 0 ? `${left} left` : '', aside > 0 ? `${aside} aside` : '']
  return counts.filter(Boolean).join(' · ')
}

/** A point as one line of a list: without its address, and without the marks of Markdown. */
const inOneLine = (text: string) =>
  withoutUrl(text, urlIn(text)).replace(/[*`]+/g, '').replace(/\s+/g, ' ').trim() || text

/**
 * What the sidebar lists: the projects that are not hidden, and their tasks that are not archived. The hidden projects
 * come back from its menu.
 */
export function sidebarOf(projects: Project[], tasks: Task[]): { listed: Project[]; hidden: Project[]; tasks: Task[] } {
  const listed = projects.filter(({ hiddenAt }) => hiddenAt === null)
  const shown = new Set(listed.map(({ id }) => id))
  return {
    listed,
    hidden: projects.filter(({ hiddenAt }) => hiddenAt !== null),
    tasks: tasks.filter(({ workspace }) => workspace.archivedAt === null && shown.has(workspace.projectId)),
  }
}

/** Says that a chat is in another project now, and which of its tasks stayed, with why the first did. */
export function movedNote(title: string, project: string, stayed: readonly { name: string; why: string }[]): string {
  const [first, ...more] = stayed
  const moved = `"${title}" is in ${project} now.`
  if (!first) return moved
  return `${moved} ${more.length === 0 ? `"${first.name}" stayed` : `${stayed.length} of its tasks stayed`}: ${first.why}`
}

/** Branches that stay after a delete, said once. */
export const keptNote = (kept: string[]) =>
  `${kept.join(', ')} ${kept.length === 1 ? 'stays' : 'stay'} in the repository, because ${kept.length === 1 ? 'it has' : 'they have'} commits that are not merged anywhere.`

/** The projects that were used last first, then the newest. Like "Recent" in the menu of folders. */
export function recentProjects(projects: Project[]): Project[] {
  return projects.toSorted((a, b) => (b.usedAt ?? 0) - (a.usedAt ?? 0) || b.createdAt - a.createdAt)
}

export interface SidebarProject {
  project: Project
  /**
   * Its tasks that do not wait for the user, the one that did something last first. A main chat stays here also while
   * it waits, with the tasks it split off under it, which are not here by themselves.
   */
  tasks: Task[]
  /** The tasks of each main chat among them, by its workspace, numbered in the order they were made. */
  members: ReadonlyMap<string, Member[]>
  /** All its tasks, also those in the Decision Box. */
  count: number
  /** Completed tasks in this project whose latest activity has not been read yet (including sub-task members). */
  unread: number
}

/** How the sidebar shows the tasks: under their projects, by day, by what they do, or in one list. */
export type Grouping = 'project' | 'date' | 'status' | 'none'

export const GROUPINGS: readonly Grouping[] = ['project', 'date', 'status', 'none']

/** What the sidebar orders by: when it was used last, when it was made, its name, or as the user dragged the projects. */
export type ProjectSort = 'recent' | 'created' | 'name' | 'manual'

export const SORTS: readonly ProjectSort[] = ['recent', 'created', 'name', 'manual']

/** How the user set up the sidebar, in the menu of its heading. Kept in the window, like the folded projects. */
export interface SidebarView {
  group: Grouping
  sort: ProjectSort
  /** The other way round: the oldest first, or Z to A. Your own order has no other way round. */
  reversed: boolean
  /** The ids of the projects in the order the user dragged them. New projects come first, like in Recent. */
  manual: string[]
  /** Only the tasks of these projects, else of all. */
  projects: string[]
  /** Only the tasks whose newest turn ran on one of these accounts, else on any. */
  accounts: string[]
  /** Only the tasks whose newest turn ran with one of these models, by their ids as the CLIs say them, else with any. */
  models: string[]
  /** Show only unread finished/completed tasks across the scoped project(s). */
  unreadOnly: boolean
}

/** What the sidebar can be filtered by, with nothing chosen: every task is listed. */
export const NO_FILTERS: Pick<SidebarView, 'projects' | 'accounts' | 'models'> = {
  projects: [],
  accounts: [],
  models: [],
}

export const DEFAULT_VIEW: SidebarView = {
  group: 'project',
  sort: 'recent',
  reversed: false,
  manual: [],
  ...NO_FILTERS,
  unreadOnly: false,
}

/** Whether only some projects, accounts or models are listed. */
export const isFiltered = ({ projects, accounts, models }: typeof NO_FILTERS) =>
  projects.length > 0 || accounts.length > 0 || models.length > 0

/** Whether the view is the one Vecdo starts with, for Reset to defaults. The own order of the projects is kept. */
export const isDefaultView = (view: SidebarView) =>
  view.group === 'project' && view.sort === 'recent' && !view.reversed && !isFiltered(view) && !view.unreadOnly

/**
 * The view kept in the window, also one from before there were more ways than an order, from before the tasks could be
 * filtered by account and model, or from when only one of each could be chosen (`project`, `account` and `model`).
 * Anything else is the default.
 */
export function keptView(kept: unknown): SidebarView {
  if (!kept || typeof kept !== 'object') return DEFAULT_VIEW
  const view = kept as Partial<Record<keyof SidebarView | 'project' | 'account' | 'model', unknown>>
  const one = <T extends string>(value: unknown, all: readonly T[], otherwise: T): T =>
    all.includes(value as T) ? (value as T) : otherwise
  return {
    group: one(view.group, GROUPINGS, 'project'),
    sort: one(view.sort, SORTS, 'recent'),
    reversed: view.reversed === true,
    manual: Array.isArray(view.manual) ? view.manual.filter((id): id is string => typeof id === 'string') : [],
    projects: keptChoice(view.projects ?? view.project),
    accounts: keptChoice(view.accounts ?? view.account),
    models: keptChoice(view.models ?? view.model),
    unreadOnly: view.unreadOnly === true,
  }
}

/** What the tasks of the sidebar can be filtered by besides their project: who did their newest turns, and with what. */
export interface TaskFilters {
  /** The accounts that the newest turn of a task ran on, in the order they were added. */
  accounts: Account[]
  /** The models of those turns, named and ordered as the accounts list them, like in the composer. */
  models: { id: string; name: string }[]
}

/**
 * The accounts and the models that the tasks of the sidebar used for their newest turns, for its menu. An account that
 * was removed from Vecdo is not among them: it has no name any more. A model that no account lists any more keeps the
 * name the CLI ran it by, after the others.
 */
export function taskFiltersOf(tasks: readonly Task[], accounts: readonly Account[]): TaskFilters {
  const turns = tasks.flatMap(({ chat }) => (chat.lastTurn ? [chat.lastTurn] : []))
  const ran = new Set(turns.map(({ accountId }) => accountId))
  const used = new Set(turns.map(({ model }) => model))
  const listed = new Set(accounts.flatMap((account) => account.info?.models.map(({ id }) => id) ?? []))
  const unlisted = [...used].filter((id) => !listed.has(id)).toSorted()
  return {
    accounts: accounts.filter(({ id }) => ran.has(id)),
    models: [...[...listed].filter((id) => used.has(id)), ...unlisted].map((id) => {
      const account = accounts.find(({ info }) => info?.models.some((model) => model.id === id))
      return { id, name: account ? modelName(account, id) : id }
    }),
  }
}

/**
 * The view as it can be shown: a project that is gone filters nothing any more, and neither does an account or a model
 * that none of the tasks has any more, so that what the user cannot choose in the menu never hides their tasks.
 */
export function viewOf(view: SidebarView, projects: Project[], filters?: TaskFilters): SidebarView {
  const there = {
    projects: stillThere(view.projects, projects),
    accounts: filters ? stillThere(view.accounts, filters.accounts) : view.accounts,
    models: filters ? stillThere(view.models, filters.models) : view.models,
  }
  return there.projects === view.projects && there.accounts === view.accounts && there.models === view.models
    ? view
    : { ...view, ...there }
}

/**
 * The tasks that the accounts and the models of the view leave: those whose newest turn ran on one of these accounts and
 * with one of these models. A task that has no turn yet matches none of them. The projects and "Unread only" filter where
 * the lists are made, so a task is listed when it matches all that are set.
 */
export function filteredTasks(tasks: Task[], view: Pick<SidebarView, 'accounts' | 'models'>): Task[] {
  if (view.accounts.length === 0 && view.models.length === 0) return tasks
  return tasks.filter(
    ({ chat: { lastTurn } }) => lets(view.accounts, lastTurn?.accountId) && lets(view.models, lastTurn?.model),
  )
}

/**
 * The tasks that a list does not show although it is of them, by their workspaces, so that they are counted at its end
 * and nobody takes them for lost. Not one that waits for the user, which is in the Decision Box whatever is filtered.
 */
export function filteredOut(tasks: readonly Task[], listed: readonly Task[]): ReadonlySet<string> {
  const there = new Set(listed.map(({ workspace }) => workspace.id))
  const out = tasks.filter(({ workspace, chat }) => !there.has(workspace.id) && !waitsForUser(chat))
  return new Set(out.map(({ workspace }) => workspace.id))
}

/**
 * The projects in the order the user chose for the sidebar. This computer is one of them, ordered and dragged like a
 * folder, as the owner wanted on 2026-12-10.
 */
export function orderedProjects(
  projects: Project[],
  view: Pick<SidebarView, 'sort' | 'reversed' | 'manual'>,
): Project[] {
  if (view.sort === 'manual') {
    const place = (id: string) => view.manual.indexOf(id)
    const fresh = recentProjects(projects).filter(({ id }) => place(id) === -1)
    const placed = projects.filter(({ id }) => place(id) !== -1).toSorted((a, b) => place(a.id) - place(b.id))
    return [...fresh, ...placed]
  }
  const sorted =
    view.sort === 'name'
      ? projects.toSorted((a, b) => a.name.localeCompare(b.name))
      : view.sort === 'created'
        ? projects.toSorted((a, b) => b.createdAt - a.createdAt)
        : recentProjects(projects)
  return view.reversed ? sorted.toReversed() : sorted
}

export function sidebarProjects(
  projects: Project[],
  tasks: Task[],
  view: SidebarView = DEFAULT_VIEW,
  chats: Chat[] = [],
  seeingChatId: string | null = null,
): SidebarProject[] {
  const shown = projects.filter(({ id }) => lets(view.projects, id))
  const byLead = membersByLead(tasks, chats)
  // A task of a main chat that is there sits under it; one whose main chat is gone, or in a project that a filter leaves
  // out, stands by itself. So does one whose main chat sits under another one itself, like where Vecdo Bot leads only
  // that: a row has its tasks one deep.
  const isMember = (task: Task): boolean => {
    const lead = leadOf(task, chats)
    const main = lead === null ? undefined : tasks.find(({ workspace }) => workspace.id === lead)
    return main !== undefined && lets(view.projects, main.workspace.projectId) && !isMember(main)
  }
  const rows = orderedProjects(shown, view).map((project) => {
    const own = tasks.filter(({ workspace }) => workspace.projectId === project.id)
    return {
      project,
      tasks: own
        .filter((task) => !isMember(task) && (!waitsForUser(task.chat) || byLead.has(task.workspace.id)))
        .toSorted((a, b) => b.chat.updatedAt - a.chat.updatedAt),
      members: new Map([...byLead].filter(([lead]) => own.some(({ workspace }) => workspace.id === lead))),
      count: own.length,
      unread: own.filter(({ chat }) => isUnreadChat(chat, chat.id === seeingChatId)).length,
    }
  })
  // Filtered by account or model, `tasks` are only those that match, and a project that has none of them is left out.
  return view.accounts.length === 0 && view.models.length === 0 ? rows : rows.filter(({ count }) => count > 0)
}

/** Tasks under one heading of the sidebar, when they are not under their projects. */
export interface TaskGroup {
  key: string
  /** Like "Today" or "Working". None for the one list of all tasks. */
  name: string | null
  tasks: Task[]
}

/** The headings by what the tasks do, in this order. Those that wait for the user are in the Decision Box. */
const STATUS_GROUPS: { name: string; statuses: Chat['status'][] | 'lined' }[] = [
  { name: 'Working', statuses: ['running'] },
  // Whatever stopped them before, they wait for their turn to go on by themselves.
  { name: GOES_ON_SOON, statuses: 'lined' },
  { name: 'Paused', statuses: ['paused'] },
  { name: 'Stopped by a problem', statuses: ['failed'] },
  { name: 'Done', statuses: ['finished'] },
  { name: 'Stopped', statuses: ['stopped', 'interrupted'] },
  { name: 'Not started', statuses: ['new'] },
]

/** The order of the tasks under a heading. Your own order is for projects: tasks go by when they did something. */
function taskOrder(view: Pick<SidebarView, 'sort' | 'reversed'>): (a: Task, b: Task) => number {
  const by =
    view.sort === 'name'
      ? (a: Task, b: Task) => a.chat.title.localeCompare(b.chat.title)
      : view.sort === 'created'
        ? (a: Task, b: Task) => b.workspace.createdAt - a.workspace.createdAt
        : (a: Task, b: Task) => b.chat.updatedAt - a.chat.updatedAt
  return view.reversed && view.sort !== 'manual' ? (a, b) => by(b, a) : by
}

/**
 * The tasks of the sidebar when they are not under their projects: by the day they last did something (or were made,
 * when they are sorted so), by what they do, or in one list. Those that wait for the user are in the Decision Box.
 */
export function taskGroups(tasks: Task[], view: SidebarView, now = Date.now()): TaskGroup[] {
  const shown = tasks.filter(({ chat, workspace }) => !waitsForUser(chat) && lets(view.projects, workspace.projectId))
  const order = taskOrder(view)
  if (view.group === 'status')
    return STATUS_GROUPS.flatMap(({ name, statuses }) => {
      const own = shown.filter(({ chat: { lined, status } }) =>
        lined || statuses === 'lined' ? lined && statuses === 'lined' : statuses.includes(status),
      )
      return own.length > 0 ? [{ key: name, name, tasks: own.toSorted(order) }] : []
    })
  if (view.group === 'date') {
    const at = (task: Task) => (view.sort === 'created' ? task.workspace.createdAt : task.chat.updatedAt)
    const oldestFirst = view.reversed && (view.sort === 'recent' || view.sort === 'created')
    const days: TaskGroup[] = []
    for (const task of shown.toSorted((a, b) => (oldestFirst ? at(a) - at(b) : at(b) - at(a)))) {
      const day = dayLabel(at(task), now)
      const last = days.at(-1)
      if (last?.key === day) last.tasks.push(task)
      else days.push({ key: day, name: day, tasks: [task] })
    }
    return days.map((day) => ({ ...day, tasks: day.tasks.toSorted(order) }))
  }
  return shown.length > 0 ? [{ key: 'all', name: null, tasks: shown.toSorted(order) }] : []
}

/** What the mark in front of a task shows: that it waits for the user too when they have something to do for it. */
export const markStatus = (chat: Pick<Chat, 'status' | 'rests'>): Chat['status'] =>
  waitsForUser(chat) ? 'waiting' : chat.status

/** Whether a task shows its time as running: its agent works, or it waits for the engine to go on. */
export const isRunning = (chat: Chat) => markStatus(chat) === 'running'

/** What says whether the user has read a chat. */
type ReadSide = Pick<Chat, 'status' | 'lastSeq' | 'readSeq' | 'rests' | 'lined'>

/**
 * Whether the agent of a chat has ended an answer that asks nothing of the user, and its turn runs on only for its
 * commands in the background (`Rests`): there is something to read, as after a turn, although it still works.
 */
const hasAnswered = ({ status, rests }: ReadSide): boolean => status === 'running' && !!rests && !rests.todo

/**
 * Whether a completed chat, or one that has answered and only waits for its commands, has activity the user has not read
 * yet (matches `tabMark`'s `'answer'` rule). Not one that the user paused, nor one that waits for its turn to go on by
 * itself: it is not done, and pausing many tasks, or a restart, should not fill the unread ones with all of them.
 */
export function isUnreadChat(chat: ReadSide, seen = false): boolean {
  if (seen || chat.lined || chat.readSeq === undefined || chat.lastSeq <= chat.readSeq) return false
  // Only up to its answer: that one of its commands ended after it is nothing to read.
  if (hasAnswered(chat)) return chat.readSeq < (chat.rests?.seq ?? 0)
  return chat.status !== 'running' && chat.status !== 'waiting' && chat.status !== 'new' && chat.status !== 'paused'
}

/** Whether a chat can be toggled between read and unread from menus. */
export function canToggleRead(chat: ReadSide): boolean {
  if (chat.lined || chat.readSeq === undefined || chat.lastSeq <= 0) return false
  if (hasAnswered(chat)) return true
  return chat.status !== 'running' && chat.status !== 'waiting' && chat.status !== 'new'
}

/** Unread completed tasks, ordered by `view` (newest activity first by default), optionally only those of some projects. */
export function unreadTasksOf(
  tasks: readonly Task[],
  seeingChatId: string | null = null,
  projectIds: readonly string[] = [],
  view: Pick<SidebarView, 'sort' | 'reversed'> = DEFAULT_VIEW,
): Task[] {
  return tasks
    .filter(
      ({ workspace, chat }) => lets(projectIds, workspace.projectId) && isUnreadChat(chat, chat.id === seeingChatId),
    )
    .toSorted(taskOrder(view))
}

/**
 * What a tab above the chat shows after its title, as the owner chose on 2026-12-09: Pixel V in the colour of its agent
 * while it works, and else a dot only for what the user has not seen yet, amber when it asks them something and blue for
 * the rest, like a new answer. A tab that the user has seen shows nothing. The amber dot of something that they have to do
 * outside the chat stays until it is done, as they chose on 2026-12-23: having read it is not having done it.
 */
export type TabMark = { kind: 'working'; colour: string } | { kind: 'answer' } | { kind: 'question' } | null

/**
 * The mark of the tab of a chat. `seen`: the tab is shown while the window is in front, so whatever comes in is seen,
 * also before the engine has stored that. An engine that does not keep what was seen shows no dots.
 */
export function tabMark(chat: ReadSide, colour: string, seen: boolean): TabMark {
  if (todoOf(chat)) return { kind: 'question' }
  if (chat.status === 'running' && !isUnreadChat(chat, seen)) return { kind: 'working', colour }
  if (seen || chat.lined || chat.status === 'paused') return null
  if (chat.readSeq === undefined || chat.lastSeq <= chat.readSeq) return null
  return { kind: chat.status === 'waiting' ? 'question' : 'answer' }
}

/**
 * The tabs after one is opened: right after `beside`, the tab shown, or else at the end. As many stay open as the user
 * likes, like in a browser, since the tabs scroll sideways, as the owner chose on 2026-12-09.
 */
export function withTab(tabs: string[], id: string, beside: string | null = null): string[] {
  if (tabs.includes(id)) return tabs
  const at = beside === null ? -1 : tabs.indexOf(beside)
  return at === -1 ? [...tabs, id] : [...tabs.slice(0, at + 1), id, ...tabs.slice(at + 1)]
}

/** The tabs after a new conversation is sent: its task takes the place of its tab. */
export const sentTab = (tabs: string[], draft: string, workspaceId: string) =>
  tabs.includes(workspaceId) ? tabs.filter((id) => id !== draft) : tabs.map((id) => (id === draft ? workspaceId : id))

/** The tabs of one project in their order: its open tasks and its new conversations. */
export function projectTabs(tabs: string[], projectId: string, tasks: Task[], drafts: DraftTab[]): string[] {
  return tabs.filter((id) =>
    isDraft(id)
      ? drafts.some((draft) => draft.id === id && draft.projectId === projectId)
      : tasks.some(({ workspace }) => workspace.id === id && workspace.projectId === projectId),
  )
}

/** All open tabs after those of one project were dragged into `order`: theirs take their places in it, the others stay. */
export function movedTabs(tabs: string[], order: string[]): string[] {
  const moving = new Set(order)
  const next = [...order]
  return tabs.map((id) => (moving.has(id) ? (next.shift() ?? id) : id))
}

/** The tabs after one is closed, and the tab next to it, to show instead of it. */
export function withoutTab(tabs: string[], workspaceId: string): { tabs: string[]; next: string | null } {
  const at = tabs.indexOf(workspaceId)
  const rest = tabs.filter((id) => id !== workspaceId)
  return { tabs: rest, next: rest[Math.min(Math.max(0, at), rest.length - 1)] ?? null }
}

/**
 * The tabs after several closed together, from the menu of the tab `at` or the list of all tabs, and the tab to show
 * when the one shown closed (see `shownAfter`). Only the tabs go: their tasks go on, so closing never stops one.
 */
export function withoutTabs(
  tabs: string[],
  gone: readonly string[],
  shown: string | null,
  at: string | null = null,
): { tabs: string[]; next: string | null } {
  const closed = new Set(gone)
  return { tabs: tabs.filter((id) => !closed.has(id)), next: shownAfter(tabs, closed, shown, at) }
}

/** The name of the folder of a clone: the last part of the address, without ".git". */
export const repositoryName = (url: string) =>
  url
    .trim()
    .replace(/\/+$/, '')
    .split(/[/\\:]/)
    .at(-1)
    ?.replace(/\.git$/, '') ?? ''

/** A repository of the user's GitHub account in the clone dialog. */
export interface GithubRow extends GithubRepo {
  /** Quiet, on the right, like "Private · 3d". */
  detail: string
}

/** At most this many repositories are shown at once. More words find the others. */
export const MOST_GITHUB_ROWS = 200

/** The repositories whose name or description has all the words, as they came: the last pushed to first. */
export function githubRows(repos: GithubRepo[], words: string, now = Date.now()): GithubRow[] {
  const wanted = searchWords(words.toLowerCase())
  return repos
    .filter((repo) => wanted.every((word) => `${repo.name} ${repo.description ?? ''}`.toLowerCase().includes(word)))
    .slice(0, MOST_GITHUB_ROWS)
    .map((repo) => ({ ...repo, detail: [...(repo.private ? ['Private'] : []), ago(repo.pushedAt, now)].join(' · ') }))
}
