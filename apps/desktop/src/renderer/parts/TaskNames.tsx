import { type ReactNode, useContext, useState } from 'react'
import { isOpen, type NamedTasks, Names, openOf, saysOf, tasksAt, tipOf } from '../state/named-tasks.ts'
import { addressesOf } from '../task/passages.ts'
import { TaskMark } from './TaskMark.tsx'
import styles from './TaskNames.module.css'

/** So many names stand in a line at first. Of more it says how many, and a press shows them. */
const MOST = 3
/** A passage that links to the work of more tasks than these is about none of them. */
const PASSAGE = 2

/** A task by its workspace, and how it was called when it was told: for one that is gone. */
export interface Told {
  workspaceId: string
  name: string
}

/**
 * The names of the tasks that something is about, small and quiet above it, as the owner chose on 2026-12-30: the mark in
 * front says how each stands now, all else stands in the tip, and a press opens it. Not a part of the words below them.
 */
export function TaskNames({ tasks }: { tasks: readonly Told[] }) {
  const here = useContext(Names)
  const [all, setAll] = useState(false)
  const shown = all || tasks.length <= MOST + 1 ? tasks : tasks.slice(0, MOST)
  const more = tasks.slice(shown.length)
  const open = here ? openOf(here, idsOf(more)) : []
  return (
    <span className={styles.names} data-copy="skip">
      {shown.map((task) => (
        <TaskName key={task.workspaceId} {...task} />
      ))}
      {more.length > 0 && (
        <button
          type="button"
          className={styles.more}
          aria-label={[`Show ${more.length} more tasks`, ...open.map(({ says }) => says)].join(', ')}
          title={more.map(({ name }) => name).join('\n')}
          data-shows
          onClick={() => setAll(true)}
        >
          +{more.length}
          <OpenMarks open={open} />
        </button>
      )}
    </span>
  )
}

const idsOf = (tasks: readonly Told[]) => tasks.map(({ workspaceId }) => workspaceId)

/** How many tasks a problem stopped or need the user, by their marks alone (`openOf`). */
export const OpenMarks = ({ open }: { open: ReturnType<typeof openOf> }) =>
  open.map(({ is, count, says }) => (
    <span key={is} className={styles.open} data-is={is} role="img" aria-label={says} title={says}>
      <TaskMark is={is} colour="var(--status-running)" says="" />
      {count}
    </span>
  ))

function TaskName({ workspaceId, name }: Told) {
  const here = useContext(Names)
  const task = here?.tasks[workspaceId]
  // One that was deleted keeps the name that it had, and there is nothing to open.
  if (!here || !task)
    return (
      <span className={styles.gone} title={`${name}\nThis task was deleted`}>
        <s className={styles.title}>{name}</s>
      </span>
    )
  const { title, beside, is } = task
  return (
    <button
      type="button"
      className={styles.name}
      title={tipOf(task)}
      aria-label={saysOf(task)}
      data-shows
      onClick={() => here.open(workspaceId)}
    >
      <TaskMark is={is} colour="var(--status-running)" done="var(--status-done)" says="" />
      <span className={styles.title}>{title}</span>
      {beside && <span className={styles.beside}>{beside}</span>}
    </button>
  )
}

/** The tasks that made the pull requests to which a passage links (passages.ts). None where these are many. */
function toldAt(here: NamedTasks, pulls: string): Told[] {
  const tasks = tasksAt(here, addressesOf(pulls))
  if (tasks.length > PASSAGE) return []
  return tasks.map((workspaceId) => ({ workspaceId, name: here.tasks[workspaceId]?.title ?? '' }))
}

const areSame = (some: readonly Told[], others: readonly Told[]): boolean =>
  some.length === others.length && some.every(({ workspaceId }, n) => workspaceId === others[n]?.workspaceId)

/** What stands above an answer for which Vecdo woke the chat: the tasks that it was woken for, around whose names is more. */
export interface AnswerLead {
  tasks: readonly Told[]
  line: (names: ReactNode) => ReactNode
}

/**
 * At the top of an answer: the tasks of its first passage, else those that it was woken for. Of these, one that a problem
 * stopped or that needs the user stands there in any case, because the line that told of it is folded behind the names.
 */
export function AnswerNames({ pulls, lead }: { pulls: string; lead: AnswerLead | null }) {
  const here = useContext(Names)
  if (!here) return null
  const own = toldAt(here, pulls)
  const woken = lead?.tasks ?? []
  const others = woken.filter(({ workspaceId }) => isOpen(here.tasks[workspaceId]) && !idsOf(own).includes(workspaceId))
  const tasks = own.length > 0 ? [...own, ...others] : woken
  if (tasks.length === 0) return null
  const names = <TaskNames tasks={tasks} />
  return lead ? lead.line(names) : <div className={styles.passage}>{names}</div>
}

/** Above a further passage of an answer: its tasks, where these are others than those of the passage before it. */
export function PassageNames({ pulls, before, lead }: { pulls: string; before: string; lead: AnswerLead | null }) {
  const here = useContext(Names)
  if (!here) return null
  const tasks = toldAt(here, pulls)
  const last = toldAt(here, before)
  if (tasks.length === 0 || areSame(tasks, last.length > 0 ? last : (lead?.tasks ?? []))) return null
  return (
    <div className={styles.passage}>
      <TaskNames tasks={tasks} />
    </div>
  )
}
