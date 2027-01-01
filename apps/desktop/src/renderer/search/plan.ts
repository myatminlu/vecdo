import { ago, type FoundMessage, type Project, searchWords } from '@vecdo/protocol'
import { putAwayOf, putAwayWords } from '../archive/plan.ts'
import { hiddenWords, isAway } from '../shell/hiding.ts'
import type { Task } from '../shell/plan.ts'

// What Search finds, without React, so that tests can check it.

/** A row of Search: a task, a project, a message in a task, or the page of all that is hidden and archived. */
export interface SearchRow {
  key: string
  kind: 'task' | 'project' | 'message' | 'putAway'
  /** The task it opens, or the project a new task starts in. */
  workspaceId: string | null
  projectId: string | null
  name: string
  /** Quiet, on the right, like the project and how long ago. */
  detail: string
  /** The words of a message, under its task. */
  line: string | null
  decided: boolean
  /** Its task is in no list: what the mark of a hidden one says, or that it is archived. */
  away?: { hidden: string } | 'archived'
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

const awayOf = (task: Task): Pick<SearchRow, 'away'> => {
  if (task.workspace.archivedAt !== null) return { away: 'archived' }
  const hidden = hiddenWords(task)
  return hidden ? { away: { hidden } } : {}
}

/** What someone types who looks for what they put away, and what may stand beside that, like in "archived tasks". */
const PUT_AWAY = ['hidden', 'hide', 'archived', 'archive', 'restore']
const BESIDE = ['and', 'tasks']

/** Whether that is meant: every word begins one of these, and one of the first is long enough to begin little else. */
const meansPutAway = (words: string[]): boolean => {
  const begins = (all: string[], word: string) => all.some((one) => one.startsWith(word.toLowerCase()))
  const said = words.filter((word) => word.length > 2 && begins(PUT_AWAY, word))
  return said.length > 0 && words.every((word) => said.includes(word) || begins(BESIDE, word))
}

const taskRow = (task: Task, projects: Project[]): SearchRow => {
  const { workspace, chat } = task
  return {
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
    ...awayOf(task),
  }
}

const WHAT: Record<FoundMessage['what'], string> = { asked: 'You asked', answered: 'Answered', decided: 'Decided' }

/**
 * The tasks with all of these words in their names, and after them those that were called so when they were made, which
 * say that: who read the name of then somewhere looks for that one.
 */
function namedTasks(tasks: Task[], projects: Project[], words: string[]): SearchRow[] {
  const now = tasks.filter(({ chat }) => hasAll(chat.title, words))
  const then = tasks.filter((task) => hasAll(task.workspace.formerName ?? '', words) && !now.includes(task))
  const was = ({ workspace }: Task) => `It was called “${workspace.formerName}”`
  return [
    ...now.map((task) => taskRow(task, projects)),
    ...then.map((task) => ({ ...taskRow(task, projects), line: was(task) })),
  ]
}

/**
 * The sections of Search. Without words the recent tasks, but for those that the user hid; with words the tasks and
 * projects whose names have all of them, and what was said or decided with them, which the engine finds. One that is
 * hidden or archived is found like any other, with a mark, and words like "archived" find the page of all of these.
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
    const recent = newest.filter((task) => !isAway(task)).slice(0, RECENT)
    return [{ key: 'recent', heading: 'Recent', rows: recent.map((task) => taskRow(task, projects)) }]
  }
  const sections: SearchSection[] = [
    {
      key: 'tasks',
      heading: 'Tasks',
      rows: namedTasks(newest, projects, words).slice(0, MOST),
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
      key: 'pages',
      heading: 'Pages',
      rows: meansPutAway(words)
        ? [
            {
              ...{ key: 'put-away', kind: 'putAway' as const, workspaceId: null, projectId: null },
              ...{ name: 'Hidden and archived', detail: putAwayWords(putAwayOf(tasks)), line: null, decided: false },
            },
          ]
        : [],
    },
    {
      key: 'messages',
      heading: 'Messages',
      rows: (found ?? []).flatMap((message, index) => {
        const task = tasks.find(({ chat }) => chat.id === message.chatId)
        if (!task) return [] // a task that is gone
        return [
          {
            ...awayOf(task),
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
