import type { Chat, Project, Workspace } from '@vecdo/protocol'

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

export function sidebarProjects(projects: Project[], tasks: Task[]): SidebarProject[] {
  return recentProjects(projects).map((project) => {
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

/** At most this many tasks are open as tabs above a chat. Opening another one closes the one opened first. */
export const MOST_TABS = 6

/** The tabs after a task is opened. */
export function withTab(tabs: string[], workspaceId: string): string[] {
  if (tabs.includes(workspaceId)) return tabs
  return [...tabs, workspaceId].slice(-MOST_TABS)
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
