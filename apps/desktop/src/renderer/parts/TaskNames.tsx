import { useContext, useState } from 'react'
import { Names, saysOf, tasksAt, tipOf } from '../state/named-tasks.ts'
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
  const [all, setAll] = useState(false)
  const shown = all || tasks.length <= MOST + 1 ? tasks : tasks.slice(0, MOST)
  const more = tasks.slice(shown.length)
  return (
    <span className={styles.names} data-copy="skip">
      {shown.map((task) => (
        <TaskName key={task.workspaceId} {...task} />
      ))}
      {more.length > 0 && (
        <button
          type="button"
          className={styles.more}
          aria-label={`Show ${more.length} more tasks`}
          title={more.map(({ name }) => name).join('\n')}
          data-shows
          onClick={() => setAll(true)}
        >
          +{more.length}
        </button>
      )}
    </span>
  )
}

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

/**
 * Above a passage of an answer: the tasks that made the pull requests to which it links (passages.ts), where these are
 * others than those above it. `above`: the tasks that stand above the whole answer.
 */
export function PassageNames({ pulls, before, above }: { pulls: string; before: string; above: readonly string[] }) {
  const here = useContext(Names)
  if (!here) return null
  const tasks = tasksAt(here, addressesOf(pulls))
  const last = before ? tasksAt(here, addressesOf(before)) : above
  if (tasks.length === 0 || tasks.length > PASSAGE || tasks.join() === last.join()) return null
  return (
    <div className={styles.passage}>
      <TaskNames tasks={tasks.map((workspaceId) => ({ workspaceId, name: here.tasks[workspaceId]?.title ?? '' }))} />
    </div>
  )
}
