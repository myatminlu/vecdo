import { ago, type FoundMessage, type Project, searchWords } from '@vecdo/protocol'
import type { Task } from '../shell/plan.ts'

// What Search finds, without React, so that tests can check it.

/** A row of Search: a task, a project, or a message in a task. */
export interface SearchRow {
  key: string
  kind: 'task' | 'project' | 'message'
  /** The task it opens, or the project a new task starts in. */
  workspaceId: string | null
  projectId: string | null
  name: string
  /** Quiet, on the right, like the project and how long ago. */
  detail: string
  /** The words of a message, under its task. */
  line: string | null
  decided: boolean
}

export interface SearchSection {
  key: string
  heading: string
  rows: SearchRow[]
}

const RECENT = 8
const MOST = 6

export { searchWords }

const hasAll = (text: string, words: string[]) => words.every((word) => text.toLowerCase().includes(word.toLowerCase()))

const taskRow = ({ workspace, chat }: Task, projects: Project[]): SearchRow => ({
  key: `task-${workspace.id}`,
  kind: 'task',
  workspaceId: workspace.id,
  projectId: workspace.projectId,
  name: chat.title,
  detail: [projects.find((project) => project.id === workspace.projectId)?.name, ago(chat.updatedAt)]
    .filter(Boolean)
    .join(' · '),
  line: null,
  decided: false,
})

const WHAT: Record<FoundMessage['what'], string> = { asked: 'You asked', answered: 'Answered', decided: 'Decided' }

/**
 * The sections of Search. Without words the recent tasks; with words the tasks and projects whose names have all of
 * them, and what was said or decided with them, which the engine finds.
 */
export function searchSections(
  query: string,
  tasks: Task[],
  projects: Project[],
  found: FoundMessage[] | null,
): SearchSection[] {
  const words = searchWords(query)
  const newest = tasks.toSorted((a, b) => b.chat.updatedAt - a.chat.updatedAt)
  if (words.length === 0) {
    return [{ key: 'recent', heading: 'Recent', rows: newest.slice(0, RECENT).map((task) => taskRow(task, projects)) }]
  }
  const sections: SearchSection[] = [
    {
      key: 'tasks',
      heading: 'Tasks',
      rows: newest
        .filter(({ chat }) => hasAll(chat.title, words))
        .slice(0, MOST)
        .map((task) => taskRow(task, projects)),
    },
    {
      key: 'projects',
      heading: 'Projects',
      rows: projects
        .filter((project) => hasAll(project.name, words))
        .slice(0, MOST)
        .map((project) => {
          const count = tasks.filter(({ workspace }) => workspace.projectId === project.id).length
          return {
            key: `project-${project.id}`,
            kind: 'project' as const,
            workspaceId: null,
            projectId: project.id,
            name: project.name,
            detail: count === 1 ? '1 task' : `${count} tasks`,
            line: null,
            decided: false,
          }
        }),
    },
    {
      key: 'messages',
      heading: 'Messages',
      rows: (found ?? []).flatMap((message, index) => {
        const task = tasks.find(({ chat }) => chat.id === message.chatId)
        if (!task) return [] // a task that is gone
        return [
          {
            key: `message-${index}-${message.chatId}-${message.at}`,
            kind: 'message' as const,
            workspaceId: task.workspace.id,
            projectId: task.workspace.projectId,
            name: task.chat.title,
            detail: `${WHAT[message.what]} · ${ago(message.at)}`,
            line: message.text,
            decided: message.what === 'decided',
          },
        ]
      }),
    },
  ]
  return sections.filter((section) => section.rows.length > 0)
}

/** The parts of a line, with the words of the search marked, for showing them brighter. */
export function marked(line: string, words: string[]): { text: string; hit: boolean }[] {
  const wanted = words.filter(Boolean).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (wanted.length === 0) return [{ text: line, hit: false }]
  const pattern = new RegExp(`(${wanted.join('|')})`, 'gi')
  return line
    .split(pattern)
    .filter((part) => part !== '')
    .map((part) => ({ text: part, hit: wanted.some((word) => new RegExp(`^${word}$`, 'i').test(part)) }))
}
