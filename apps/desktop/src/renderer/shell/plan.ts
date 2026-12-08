import { ago, type Chat, type GithubRepo, type Project, searchWords, type Workspace } from '@vecdo/protocol'

// What the sidebar shows, from the data of the engine. No React here, so that tests can check it.

/** What the user calls a task: a workspace with its newest chat. */
export interface Task {
  workspace: Workspace
  chat: Chat
}

/** Where the main part of the window is. */
import type { SettingsPage } from '../settings/plan.ts'

export type Route =
  | { kind: 'new'; projectId: string | null }
  | { kind: 'task'; workspaceId: string }
  /** `adding`: with Add an account open. */
  | { kind: 'accounts'; adding: boolean }
  /** What was decided, and what is always allowed. What waits is in the sidebar. */
  | { kind: 'decisions' }
  /** A page of Settings, which has a sidebar of its own. */
  | { kind: 'settings'; page: SettingsPage }
  /** A new conversation in a tab beside the open tasks of its project. */
  | { kind: 'draft'; id: string }
  /** The page of a project: its tasks by day. */
  | { kind: 'project'; projectId: string }

/** A new conversation in a tab, not sent yet, so only the app knows it. Its id stands among the ids of the tasks. */
export interface DraftTab {
  id: string
  projectId: string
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

/** The projects that were used last first, then the newest. Like "Recent" in the menu of folders. */
export function recentProjects(projects: Project[]): Project[] {
  return projects.toSorted((a, b) => (b.usedAt ?? 0) - (a.usedAt ?? 0) || b.createdAt - a.createdAt)
}

/** A task that waits for the user leaves its project for the Decision Box, until it is answered. Newest first. */
export function decisionBox(tasks: Task[]): Task[] {
  return tasks.filter(({ chat }) => chat.status === 'waiting').toSorted((a, b) => b.chat.updatedAt - a.chat.updatedAt)
}

export interface SidebarProject {
  project: Project
  /** Its tasks that do not wait for the user, the one that did something last first. */
  tasks: Task[]
  /** All its tasks, also those in the Decision Box. */
  count: number
}

/** How the sidebar orders the projects: the one used last first, by name, or as the user dragged them. */
export type ProjectSort = 'recent' | 'name' | 'manual'

export interface ProjectOrder {
  sort: ProjectSort
  /** The ids in the order the user dragged them. New projects come first, like in Recent. */
  manual: string[]
}

export const RECENT_FIRST: ProjectOrder = { sort: 'recent', manual: [] }

/** The projects in the order the user chose for the sidebar. */
export function orderedProjects(projects: Project[], order: ProjectOrder): Project[] {
  if (order.sort === 'name') return projects.toSorted((a, b) => a.name.localeCompare(b.name))
  const recent = recentProjects(projects)
  if (order.sort === 'recent') return recent
  const place = (id: string) => order.manual.indexOf(id)
  const fresh = recent.filter(({ id }) => place(id) === -1)
  const placed = projects.filter(({ id }) => place(id) !== -1).toSorted((a, b) => place(a.id) - place(b.id))
  return [...fresh, ...placed]
}

export function sidebarProjects(
  projects: Project[],
  tasks: Task[],
  order: ProjectOrder = RECENT_FIRST,
): SidebarProject[] {
  return orderedProjects(projects, order).map((project) => {
    const own = tasks.filter(({ workspace }) => workspace.projectId === project.id)
    return {
      project,
      tasks: own
        .filter(({ chat }) => chat.status !== 'waiting')
        .toSorted((a, b) => b.chat.updatedAt - a.chat.updatedAt),
      count: own.length,
    }
  })
}

/** Whether a task shows its time as running: its agent works, or it waits for the engine to go on. */
export const isRunning = (chat: Chat) => chat.status === 'running'

/** At most this many tasks are open as tabs above a chat. Opening another one closes the one furthest left. */
export const MOST_TABS = 6

/**
 * The tabs after one is opened: right after `beside`, the tab shown, or else at the end. When there are too many, the
 * one furthest left closes, but never the one shown.
 */
export function withTab(tabs: string[], id: string, beside: string | null = null): string[] {
  if (tabs.includes(id)) return tabs
  const at = beside === null ? -1 : tabs.indexOf(beside)
  const next = at === -1 ? [...tabs, id] : [...tabs.slice(0, at + 1), id, ...tabs.slice(at + 1)]
  while (next.length > MOST_TABS)
    next.splice(
      next.findIndex((other) => other !== id && other !== beside),
      1,
    )
  return next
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

/** The name of the folder of a clone: the last part of the address, without ".git". */
export const repositoryName = (url: string) =>
  url
    .trim()
    .replace(/\/+$/, '')
    .split(/[/:]/)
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
