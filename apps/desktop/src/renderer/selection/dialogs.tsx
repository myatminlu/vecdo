import type { EngineClient } from '@vecdo/client'
import { namesText, type TaskLosses } from '@vecdo/protocol'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { Confirm } from '../parts/Confirm.tsx'
import { ArchivedMark } from '../parts/parts.tsx'
import { TaskMark } from '../parts/TaskMark.tsx'
import { markOf, standsWords } from '../parts/task-marks.ts'
import { FileNames, LosingFiles } from '../shell/archiving.tsx'
import { isHidden } from '../shell/hiding.ts'
import type { Task } from '../shell/plan.ts'
import styles from './dialogs.module.css'
import { type Going, goingOf, type Looks } from './loss-plan.ts'
import { tasksWords } from './plan.ts'

// What the user is asked before something is done to many tasks: before they are archived with something open in them,
// before files go for good with them, and before they are deleted. Each names every task that it is about.

/** A task by its mark and its name, with what is said of it under that. */
export function TaskLine({ task: { chat, workspace }, children }: { task: Task; children?: ReactNode }) {
  return (
    <li className={styles.task}>
      <span className={styles.mark}>
        {workspace.archivedAt === null ? (
          <TaskMark is={markOf(chat)} colour="var(--status-running)" done="var(--status-done)" />
        ) : (
          <ArchivedMark />
        )}
      </span>
      <div className={styles.words}>
        <div className={styles.name}>{chat.title}</div>
        {children}
      </div>
    </li>
  )
}

/** The way that keeps their folders, beside archiving them. `null`: they are hidden already, so that nothing is done. */
const hideInstead = (tasks: readonly Task[], onHide: () => void) =>
  tasks.every(isHidden)
    ? { action: 'Keep them hidden', onConfirm: async () => {} }
    : { action: 'Hide instead', onConfirm: async () => onHide() }

/** Before tasks are archived of which some are not done: which ones, with what is open in each. */
export function OpenTasks({
  tasks,
  open,
  onArchive,
  onHide,
  onClose,
}: {
  tasks: readonly Task[]
  open: readonly Task[]
  onArchive: (tasks: readonly Task[]) => void
  onHide: () => void
  onClose: () => void
}) {
  const done = tasks.filter((task) => !open.includes(task))
  const those = `Archive the ${done.length === 1 ? 'one that is' : `${done.length} that are`}`
  return (
    <Confirm
      title={
        done.length > 0
          ? `${open.length} of these ${tasks.length} tasks ${open.length === 1 ? 'is' : 'are'} not done`
          : `None of these ${tasks.length} tasks is done`
      }
      look="primary"
      {...(done.length > 0 ? { action: those, onConfirm: async () => onArchive(done) } : hideInstead(tasks, onHide))}
      other={{ label: `Archive all ${tasks.length}`, onClick: () => onArchive(tasks) }}
      onClose={onClose}
    >
      <p>
        The folder of an archived task goes, and nothing goes on in it. What it did stays, and Restore brings it back.
        Open now:
      </p>
      <ul className={styles.tasks}>
        {open.map((task) => (
          <TaskLine key={task.workspace.id} task={task}>
            <div className={styles.about}>{standsWords(task.chat)}</div>
          </TaskLine>
        ))}
      </ul>
    </Confirm>
  )
}

/** A task with what would go for good if it was archived. */
export interface Losing {
  task: Task
  losses: TaskLosses
}

/** So many names of files stand in the dialog, of all tasks together, and of each at least a few. */
const NAMED = 60

/** Before files go for good with these tasks. For one it is the same dialog as in the menu of its row. */
export function LosingTasks({
  each,
  onArchive,
  onHide,
  onClose,
}: {
  each: readonly Losing[]
  onArchive: () => void
  onHide: () => void
  onClose: () => void
}) {
  const tasks = each.map(({ task }) => task)
  const [one] = each
  if (one && each.length === 1) {
    const { workspace, chat } = one.task
    const task = { id: workspace.id, title: chat.title, hidden: isHidden(one.task) }
    return <LosingFiles {...{ task, losses: one.losses, onArchive, onHide, onClose }} />
  }
  const most = Math.max(4, Math.floor(NAMED / each.length))
  return (
    <Confirm
      title={`Archive ${tasksWords(each.length)} without their files?`}
      look="primary"
      {...hideInstead(tasks, onHide)}
      other={{ label: 'Archive anyway', onClick: onArchive }}
      onClose={onClose}
    >
      <p>Vecdo keeps no copy of these files. The folders of the tasks go, and these go for good with them:</p>
      <ul className={styles.tasks}>
        {each.map(({ task, losses: { names, known } }) => (
          <TaskLine key={task.workspace.id} task={task}>
            {!known && (
              <div className={styles.gone}>Vecdo cannot read its folder, so it cannot say what would go for good.</div>
            )}
            <FileNames names={names} most={most} />
          </TaskLine>
        ))}
      </ul>
      <p>Hidden tasks are out of the lists too, and keep their folders with everything in them.</p>
    </Confirm>
  )
}

/** So many tasks are looked at with one request, so that what is found stands there soon. */
const LOOKED = 12

/** What would be lost with each task, as Vecdo finds it. `problem`: it could not look. */
function useLooks(client: Pick<EngineClient, 'request'>, tasks: readonly Task[]) {
  const [looks, setLooks] = useState<Looks>(new Map())
  const [problem, setProblem] = useState<string | null>(null)
  const [round, setRound] = useState(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: another round looks at all of them once more
  useEffect(() => {
    let current = true
    const look = async () => {
      setLooks(new Map())
      setProblem(null)
      for (let at = 0; at < tasks.length && current; at += LOOKED) {
        const part = tasks.slice(at, at + LOOKED).map(({ workspace }) => workspace.id)
        const found = await client.request('workspace.look', { workspaceIds: part })
        if (!current) return
        const each = part.map((id) => [id, found.find(({ workspaceId }) => workspaceId === id) ?? null] as const)
        setLooks((before) => new Map([...before, ...each]))
      }
    }
    look().catch((error: unknown) => current && setProblem(error instanceof Error ? error.message : String(error)))
    return () => {
      current = false
    }
  }, [client, tasks, round])
  return { looks, problem, again: () => setRound((now) => now + 1) }
}

/**
 * Before tasks are deleted, which nothing brings back: which they are, what would be lost with each, as git and the disk
 * say it, and what becomes of their branches. It can be pressed once all of them were looked at, and what goes is only
 * what stood here (`mark`). The keys start on the way out, and archiving, which keeps the work, is beside it.
 */
export function DeleteTasks({
  client,
  tasks,
  stays,
  own,
  onDelete,
  onArchive,
  onClose,
}: {
  client: Pick<EngineClient, 'request'>
  tasks: readonly Task[]
  /** Those that were chosen too and cannot go, because their agents work or wait. */
  stays: readonly Task[]
  /** The tasks of these main chats that do not go with them. */
  own: readonly Task[]
  /** `marks`: how each was looked at, by its workspace. Without those that are gone already. */
  onDelete: (tasks: readonly Task[], marks: ReadonlyMap<string, string>) => void
  /** Archives those that are not archived yet instead. */
  onArchive: (tasks: readonly Task[]) => void
  onClose: () => void
}) {
  const { looks, problem, again } = useLooks(client, tasks)
  const { ready, losing, others } = useMemo(() => goingOf(tasks, looks), [tasks, looks])
  const going = [...losing, ...others].map(({ task }) => task)
  const [first] = tasks
  const one = tasks.length === 1 && first ? first : null
  const live = going.filter(({ workspace }) => workspace.archivedAt === null)
  const marks = () => new Map([...looks].flatMap(([id, look]) => (look ? [[id, look.mark] as const] : [])))
  const line = ({ task, loss }: Going) => (
    <TaskLine key={task.workspace.id} task={task}>
      {loss === null ? (
        <div className={styles.about}>
          {problem === null ? 'Looking in its folder and its branch…' : 'Not looked at'}
        </div>
      ) : (
        <>
          {loss.gone.length > 0 && <div className={styles.gone}>Goes for good: {loss.gone.join('; ')}.</div>}
          {loss.branches.length > 0 && <div className={styles.about}>{loss.branches.join(' ')}</div>}
        </>
      )}
    </TaskLine>
  )
  return (
    <Confirm
      title={one ? `Delete “${one.chat.title}”?` : `Delete ${tasksWords(going.length)}?`}
      action={one ? 'Delete' : `Delete ${tasksWords(going.length)}`}
      enter="cancel"
      wide
      ready={ready && going.length > 0}
      says={ready ? `${losing.length} of ${going.length}` : ''}
      onConfirm={async () => onDelete(going, marks())}
      other={
        live.length > 0
          ? {
              label: live.length === going.length ? 'Archive instead' : `Archive ${live.length} instead`,
              onClick: () => onArchive(live),
            }
          : undefined
      }
      onClose={onClose}
    >
      <p>
        {one ? 'Its chat, its folder and its copies for Undo go' : 'Their chats, folders and copies for Undo go'}, and
        nothing brings {one ? 'it' : 'them'} back.
        {live.length > 0 && ` Archive frees the disk too, and ${one ? 'it' : 'they'} can be restored.`}
      </p>
      {problem === null ? (
        !ready && (
          <p role="status">
            Looking what would be lost: {looks.size} of {tasks.length}.
          </p>
        )
      ) : (
        <p role="alert">
          Vecdo could not look what would be lost, so nothing can be deleted: {problem}{' '}
          <button type="button" className={styles.again} onClick={again}>
            Look again
          </button>
        </p>
      )}
      {losing.length > 0 && (
        <>
          {!one && <p className={styles.heading}>{tasksWords(losing.length)} with work that nothing else has</p>}
          <ul className={styles.tasks}>{losing.map(line)}</ul>
        </>
      )}
      {others.length > 0 && (
        <>
          {!one && ready && (
            <p className={styles.heading}>
              {tasksWords(others.length)} without anything to lose but{' '}
              {others.length === 1 ? 'its chat' : 'their chats'}
            </p>
          )}
          <ul className={styles.tasks}>{others.map(line)}</ul>
        </>
      )}
      {ready && going.length === 0 && <p>{one ? 'It is' : 'They are'} gone already.</p>}
      {own.length > 0 && (
        <p title={titles(own).join('\n')}>
          {tasksWords(own.length)} that {one ? 'it' : 'they'} split off {own.length === 1 ? 'stays' : 'stay'}.
        </p>
      )}
      {stays.length > 0 && (
        <p title={titles(stays).join('\n')}>
          {namesText(titles(stays))} {stays.length === 1 ? 'stays: it works or waits' : 'stay: they work or wait'} for
          you now.
        </p>
      )}
    </Confirm>
  )
}

const titles = (tasks: readonly Task[]) => tasks.map(({ chat }) => `“${chat.title}”`)
