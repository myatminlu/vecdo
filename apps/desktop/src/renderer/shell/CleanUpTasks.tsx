import type { EngineClient } from '@vecdo/client'
import type { FinishedTask } from '@vecdo/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import confirm from '../parts/Confirm.module.css'
import { Button, CheckBox, Toggle } from '../parts/parts.tsx'
import { formatBytes } from '../settings/storage.ts'
import type { EngineData } from '../state/engine-state.ts'
import styles from './CleanUpTasks.module.css'
import { finishedText, goesForGood, reasonOf, tasksText, workingText } from './clean-up-plan.ts'
import { tasksOf } from './plan.ts'
import { agoText } from './update-plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

type Step =
  | { at: 'looking' }
  | { at: 'choosing' }
  | { at: 'cleaning'; done: number; of: number; stopping: boolean }
  | { at: 'cleaned'; gone: FinishedTask[]; stayed: { title: string; why: string }[]; back: boolean }

/**
 * Cleaning up finished tasks, as the owner chose on 2026-12-17 (C1): Vecdo looks itself, in git and in the folders, which
 * tasks have nothing that would be missed, and ticks only those. The others are below with what is left in them, and are
 * ticked only by the user. Cleaning up archives: the folders go, which is what takes the space, and the chats, the
 * branches and what was not committed stay, so that all of it can be brought back, also right here.
 */
export function CleanUpTasks({
  client,
  data,
  projectId,
  onTaskGone,
  onClose,
}: {
  client: EngineClient
  data: EngineData
  /** Only the tasks of this project. `null`: of all. */
  projectId: string | null
  /** A task left the sidebar. Its tab closes. */
  onTaskGone: (workspaceId: string) => void
  onClose: () => void
}) {
  const [step, setStep] = useState<Step>({ at: 'looking' })
  const [found, setFound] = useState<{ tasks: FinishedTask[]; working: number }>({ tasks: [], working: 0 })
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [problem, setProblem] = useState<string | null>(null)
  const [restoring, setRestoring] = useState(false)
  const stop = useRef(false)
  const dialog = useRef<HTMLDivElement>(null)
  const cleaning = step.at === 'cleaning' || restoring

  const look = useCallback(() => {
    setStep({ at: 'looking' })
    setProblem(null)
    client.request('storage.finished', projectId ? { projectId } : {}).then(
      (result) => {
        setFound(result)
        setChosen(new Set(result.tasks.filter(({ finished }) => finished).map(({ workspaceId }) => workspaceId)))
        setStep({ at: 'choosing' })
      },
      (error: unknown) => {
        setProblem(messageOf(error))
        setStep({ at: 'choosing' })
      },
    )
  }, [client, projectId])
  useEffect(look, [look])
  useEffect(() => dialog.current?.focus(), [])
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !cleaning) onClose()
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [cleaning, onClose])

  const known = tasksOf(data.workspaces, data.chats)
  const workspaceOf = (id: string) => data.workspaces.find((workspace) => workspace.id === id)
  const titleOf = (id: string) =>
    known.find(({ workspace }) => workspace.id === id)?.chat.title ?? workspaceOf(id)?.name ?? 'A task'
  const projectOf = (id: string) => data.projects.find((project) => project.id === workspaceOf(id)?.projectId)?.name
  const manyProjects = new Set(found.tasks.map(({ workspaceId }) => workspaceOf(workspaceId)?.projectId)).size > 1

  const finished = found.tasks.filter((task) => task.finished)
  const others = found.tasks.filter((task) => !task.finished)
  const going = found.tasks.filter(({ workspaceId }) => chosen.has(workspaceId))
  const bytes = going.reduce((sum, task) => sum + task.bytes, 0)
  const losing = going.filter(({ onlyHere }) => onlyHere.length > 0).length

  const choose = (ids: string[], on: boolean) => {
    const next = new Set(chosen)
    for (const id of ids) on ? next.add(id) : next.delete(id)
    setChosen(next)
  }

  /** One after the other, so that the user sees how far it is and can stop in between. One that cannot go stays. */
  const clean = async () => {
    stop.current = false
    const gone: FinishedTask[] = []
    const stayed: { title: string; why: string }[] = []
    for (const [index, task] of going.entries()) {
      if (stop.current) break
      setStep({ at: 'cleaning', done: index, of: going.length, stopping: false })
      try {
        await client.request('workspace.archive', { id: task.workspaceId })
        gone.push(task)
        onTaskGone(task.workspaceId)
      } catch (error) {
        stayed.push({ title: titleOf(task.workspaceId), why: messageOf(error) })
      }
    }
    setStep({ at: 'cleaned', gone, stayed, back: false })
  }

  const bringBack = async (gone: FinishedTask[]) => {
    setRestoring(true)
    const stayed: { title: string; why: string }[] = []
    for (const { workspaceId } of gone) {
      await client
        .request('workspace.restore', { id: workspaceId })
        .catch((error: unknown) => stayed.push({ title: titleOf(workspaceId), why: messageOf(error) }))
    }
    setRestoring(false)
    setStep({ at: 'cleaned', gone, stayed, back: true })
  }

  const row = (task: FinishedTask) => {
    const id = `clean-up-${task.workspaceId}`
    const copy = workspaceOf(task.workspaceId)?.copy ?? false
    const about = task.finished ? finishedText(task, copy) : reasonOf(task, copy)
    const project = manyProjects ? projectOf(task.workspaceId) : undefined
    const forGood = goesForGood(task)
    return (
      <label key={task.workspaceId} htmlFor={id} className={styles.task}>
        <CheckBox id={id} checked={chosen.has(task.workspaceId)} onChange={(on) => choose([task.workspaceId], on)} />
        <span className={styles.words}>
          <span className={styles.name}>{titleOf(task.workspaceId)}</span>
          <span className={styles.detail}>
            {[project, about, `used ${agoText(task.usedAt, Date.now())}`].filter(Boolean).join(' · ')}
          </span>
          {forGood && (
            <span className={styles.forGood} title={task.onlyHere.join('\n')}>
              {forGood}
            </span>
          )}
        </span>
        <span className={styles.size}>{formatBytes(task.bytes)}</span>
      </label>
    )
  }

  const group = (title: string, note: string, tasks: FinishedTask[]) => {
    if (tasks.length === 0) return null
    const ids = tasks.map(({ workspaceId }) => workspaceId)
    const on = ids.filter((id) => chosen.has(id)).length
    return (
      <section className={styles.group} aria-label={title}>
        <div className={styles.heading}>
          <CheckBox
            label={`All of: ${title}`}
            checked={on === ids.length}
            mixed={on > 0 && on < ids.length}
            onChange={(all) => choose(ids, all)}
          />
          <span className={styles.headingName}>{title}</span>
          <span className={styles.headingNote}>{note}</span>
        </div>
        {tasks.map(row)}
      </section>
    )
  }

  const setAutomatic = (on: boolean) =>
    void client.request('settings.set', { cleanUpFinished: on }).catch((error: unknown) => setProblem(messageOf(error)))

  const title =
    step.at === 'cleaned'
      ? step.back
        ? `${tasksText(step.gone.length - step.stayed.length)} brought back`
        : step.gone.length > 0
          ? `${formatBytes(step.gone.reduce((sum, task) => sum + task.bytes, 0))} freed`
          : 'Nothing was cleaned up'
      : 'Clean up finished tasks'

  return createPortal(
    <div className={confirm.dim} data-dim>
      <div ref={dialog} tabIndex={-1} className={styles.dialog} role="dialog" aria-modal aria-label={title}>
        <h2 className={confirm.title}>{title}</h2>
        {step.at === 'looking' && (
          <p className={styles.looking} role="status">
            Looking in git and in the folders for what is finished. With many tasks this takes a moment.
          </p>
        )}
        {(step.at === 'choosing' || step.at === 'cleaning') && (
          <>
            <p className={styles.about}>
              Only their folders go. Chats, branches and changes that are not committed stay, and Restore brings a task
              back any time. Packages and builds are then made again.
            </p>
            <div className={styles.list} inert={step.at === 'cleaning'}>
              {group('Finished', 'Nothing is missed when they go', finished)}
              {group('Look first', 'Not ticked by itself', others)}
              {found.tasks.length === 0 && !problem && (
                <p className={styles.empty}>No task has a folder to clean up.</p>
              )}
            </div>
            <div className={styles.automatic}>
              <span className={styles.words}>
                <span className={styles.name}>Clean up by itself</span>
                <span className={styles.detail}>
                  Only finished tasks that nobody used for 3 days. Never one under Look first.
                </span>
              </span>
              <Toggle label="Clean up by itself" on={data.settings?.cleanUpFinished ?? false} onChange={setAutomatic} />
            </div>
          </>
        )}
        {step.at === 'cleaned' && (
          <div className={confirm.text}>
            {!step.back && step.gone.length > 0 && (
              <p>
                {tasksText(step.gone.length)} {step.gone.length === 1 ? 'is' : 'are'} archived. Their chats, branches
                and changes stay. You find them on the page of their project, under Archived.
              </p>
            )}
            {step.back && (
              <p>Their folders are there again, on their branches. Install their packages when you need them.</p>
            )}
            {step.stayed.length > 0 && (
              <ul className={styles.stayed}>
                {step.stayed.map(({ title: name, why }) => (
                  <li key={name}>
                    <b>{name}</b> {step.back ? 'is still archived' : 'stayed'}: {why}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {problem && <p className={confirm.problem}>{problem}</p>}
        <div className={styles.foot}>
          <span className={losing > 0 && step.at === 'choosing' ? styles.warning : styles.note} role="status">
            {step.at === 'choosing' &&
              (losing > 0
                ? `${tasksText(losing)} ${losing === 1 ? 'has' : 'have'} files that go for good`
                : workingText(found.working))}
            {step.at === 'cleaning' && `Cleaning up ${step.done + 1} of ${step.of}`}
          </span>
          {step.at === 'cleaning' ? (
            <Button
              look="secondary"
              disabled={step.stopping}
              onClick={() => {
                stop.current = true
                setStep({ ...step, stopping: true })
              }}
            >
              {step.stopping ? 'Stopping…' : 'Stop'}
            </Button>
          ) : step.at === 'cleaned' ? (
            <>
              {!step.back && step.gone.length > 0 && (
                <Button look="ghost" disabled={restoring} onClick={() => void bringBack(step.gone)}>
                  {restoring ? 'Restoring…' : 'Restore'}
                </Button>
              )}
              <Button disabled={restoring} onClick={onClose}>
                Done
              </Button>
            </>
          ) : (
            <>
              <Button look="ghost" onClick={onClose}>
                Cancel
              </Button>
              {problem && found.tasks.length === 0 ? (
                <Button onClick={look}>Look again</Button>
              ) : (
                <Button disabled={step.at === 'looking' || going.length === 0} onClick={() => void clean()}>
                  {step.at === 'looking'
                    ? 'Looking…'
                    : going.length === 0
                      ? 'Clean up'
                      : `Clean up ${tasksText(going.length)} · ${formatBytes(bytes)}`}
                </Button>
              )}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
