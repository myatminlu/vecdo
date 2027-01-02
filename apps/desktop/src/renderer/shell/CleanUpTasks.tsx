import type { EngineClient } from '@vecdo/client'
import type { FinishedTask } from '@vecdo/protocol'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import iconDown from '../assets/icon-chevron-down-14.svg'
import confirm from '../parts/Confirm.module.css'
import { Menu } from '../parts/Menu.tsx'
import { Button, CheckBox, Icon, Toggle } from '../parts/parts.tsx'
import { TaskMark } from '../parts/TaskMark.tsx'
import { markOf } from '../parts/task-marks.ts'
import { formatBytes } from '../settings/storage.ts'
import type { EngineData } from '../state/engine-state.ts'
import { archiveParams } from './archiving.tsx'
import styles from './CleanUpTasks.module.css'
import {
  cleanUpScope,
  finishedText,
  goesForGood,
  isKept,
  mayBeMerged,
  reasonOf,
  sizeText,
  tasksText,
  workingText,
} from './clean-up-plan.ts'
import {
  type CleanUpSort,
  inOrder,
  isBySize,
  keepSort,
  readSort,
  SORT_GROUPS,
  SORT_WORDS,
  type SortedRow,
  sortedIds,
} from './clean-up-sort.ts'
import { type Task, tasksOf } from './plan.ts'
import { agoText } from './update-plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

type Step =
  | { at: 'choosing' }
  | { at: 'cleaning'; done: number; of: number; stopping: boolean }
  | { at: 'cleaned'; gone: FinishedTask[]; stayed: { title: string; why: string }[]; back: boolean }

/**
 * What is known of a task so far. `asking`: only its commits keep it from being finished, and the server of its project
 * is asked whether they are merged, so it is not known yet where it belongs.
 */
interface Looked {
  task: FinishedTask
  asking: boolean
}

/** How many folders are measured at once: measuring keeps the disk busy. */
const MEASURING = 3

/**
 * Cleaning up finished tasks, as the owner chose on 2026-12-17 (C1): Vecdo looks itself, in git and in the folders, which
 * tasks are done and have nothing that would be missed, and ticks only those. The others are below with how they stand
 * and what is left in them, and are ticked only by the user. Cleaning up archives: the folders go, which is what takes the
 * space, and the chats, the branches and what was not committed stay, so that all of it can be brought back, also right
 * here.
 *
 * The list is there at once, as the owner chose on 2026-12-19 (D1), from the tasks that the app knows, and fills in as
 * it is found: each project by itself what git says here, then what its server says for the tasks that only it can
 * settle, and the sizes last. What is settled can be cleaned up without waiting for the rest. A task of which nothing is
 * known yet can not be ticked: it is never offered as safe before Vecdo has looked.
 *
 * The user sorts it, as the owner chose on 2026-12-23, inside each group only: ticks and what goes belong to the id of
 * a task, never to its place. No row moves by a sort while the pointer or the keys are in the list or while it cleans up,
 * and sizes that are still measured move nothing until all of them are known. Picking a sort sorts at once.
 *
 * One that the user hid is never ticked by itself, however finished it is: they keep it. What is ticked can be hidden
 * instead, for whoever wants it out of the way and not off the disk.
 */
export function CleanUpTasks({
  client,
  data,
  projectId,
  onHide,
  onTaskGone,
  onClose,
}: {
  client: EngineClient
  data: EngineData
  /** Only the tasks of this project. `null`: of all. */
  projectId: string | null
  /** Only takes tasks out of the lists, with everything of them. */
  onHide: (tasks: Task[]) => void
  /** A task left the sidebar. Its tab closes. */
  onTaskGone: (workspaceId: string) => void
  onClose: () => void
}) {
  const [step, setStep] = useState<Step>({ at: 'choosing' })
  /** By task, in the order in which they were found, which is by project. */
  const [looked, setLooked] = useState<ReadonlyMap<string, Looked>>(new Map())
  /** The tasks that the app knows and of which the engine has said nothing yet. */
  const [waiting, setWaiting] = useState<readonly string[]>([])
  /** What the folders of each take. `null`: it could not be measured. */
  const [sizes, setSizes] = useState<ReadonlyMap<string, number | null>>(new Map())
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [problem, setProblem] = useState<string | null>(null)
  const [restoring, setRestoring] = useState(false)
  const [sort, setSort] = useState(readSort)
  /** The rows as they were last sorted, by id. It stays while `held`, whatever is found meanwhile. */
  const [order, setOrder] = useState<readonly string[]>([])
  const [sorting, setSorting] = useState(false)
  const sortButton = useRef<HTMLButtonElement>(null)
  /** Whether the pointer rests on the list, and whether the keys are in it: a row must not move away under them. */
  const [pointed, setPointed] = useState(false)
  const [keyed, setKeyed] = useState(false)
  const stop = useRef(false)
  const dialog = useRef<HTMLDivElement>(null)
  const cleaning = step.at === 'cleaning' || restoring
  /** What the app knows now, for a look that begins later, like Look again. */
  const now = useRef(data)
  now.current = data
  /** Each look has a number, so that what an earlier one finds late changes nothing. */
  const looks = useRef(0)
  const measuring = useRef(new Set<string>())

  const look = useCallback(() => {
    const mine = ++looks.current
    const current = () => looks.current === mine
    const { projects, workspaces, chats } = now.current
    const { resting } = cleanUpScope(projects, workspaces, chats, projectId)
    setStep({ at: 'choosing' })
    setProblem(null)
    setLooked(new Map())
    setSizes(new Map())
    setChosen(new Set())
    setWaiting(resting.map(({ id }) => id))
    measuring.current = new Set()
    /** What the engine says about some tasks. Those that are finished are ticked, once, when they are settled. */
    const found = (tasks: FinishedTask[], asking: (task: FinishedTask) => boolean) => {
      setLooked((before) => {
        const next = new Map(before)
        for (const task of tasks) next.set(task.workspaceId, { task, asking: asking(task) })
        return next
      })
      const ticked = tasks
        .filter((task) => task.finished && !asking(task) && !isKept(now.current.workspaces, task.workspaceId))
        .map(({ workspaceId }) => workspaceId)
      if (ticked.length > 0) setChosen((before) => new Set([...before, ...ticked]))
    }
    const heard = (ids: readonly string[]) => setWaiting((before) => before.filter((id) => !ids.includes(id)))
    // Each project by itself, so that its tasks are there as soon as git has said what is left in them.
    const asked = [...new Set(resting.map((workspace) => workspace.projectId))]
    for (const id of asked.length > 0 ? asked : [projectId]) {
      const own = resting.filter((workspace) => workspace.projectId === id).map((workspace) => workspace.id)
      client.request('storage.finished', { ...(id ? { projectId: id } : {}), quick: true }).then(
        ({ tasks }) => {
          if (!current()) return
          found(tasks, mayBeMerged)
          heard([...own, ...tasks.map(({ workspaceId }) => workspaceId)])
          const open = tasks.filter(mayBeMerged)
          // Also the tasks that have more left than commits: what is said of their commits should be true.
          const withCommits = tasks.filter(({ commits }) => commits > 0).map(({ workspaceId }) => workspaceId)
          if (withCommits.length === 0) return
          client.request('storage.finished', { workspaceIds: withCommits, sizes: false }).then(
            (server) => {
              if (!current()) return
              const answered = new Set(server.tasks.map(({ workspaceId }) => workspaceId))
              // An engine of before answers with every task: only what was asked counts.
              found(
                server.tasks.filter(({ workspaceId }) => withCommits.includes(workspaceId)),
                () => false,
              )
              // One that began to work meanwhile is not in the answer, and stays as it was found here.
              found(
                open.filter(({ workspaceId }) => !answered.has(workspaceId)),
                () => false,
              )
            },
            // The server could not be asked: they count as they are known here.
            () => current() && found(open, () => false),
          )
        },
        (error: unknown) => {
          if (!current()) return
          setProblem(messageOf(error))
          heard(own)
        },
      )
    }
  }, [client, projectId])
  useEffect(() => {
    look()
    return () => void looks.current++
  }, [look])
  useEffect(() => dialog.current?.focus(), [])
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !cleaning) onClose()
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [cleaning, onClose])

  const known = new Map(tasksOf(data.workspaces, data.chats).map((task) => [task.workspace.id, task]))
  const workspaceOf = (id: string) => data.workspaces.find((workspace) => workspace.id === id)
  const titleOf = (id: string) => known.get(id)?.chat.title ?? workspaceOf(id)?.name ?? 'A task'
  const projectOf = (id: string) => data.projects.find((project) => project.id === workspaceOf(id)?.projectId)?.name
  const scope = cleanUpScope(data.projects, data.workspaces, data.chats, projectId)
  const all = [...looked.values()]
  const listed = [...waiting, ...looked.keys()]
  const manyProjects = new Set(listed.map((id) => workspaceOf(id)?.projectId)).size > 1

  const rows: SortedRow[] = [
    ...all.map(({ task }) => ({
      id: task.workspaceId,
      title: titleOf(task.workspaceId),
      usedAt: task.usedAt > 0 ? task.usedAt : null,
      bytes: sizes.get(task.workspaceId) ?? null,
    })),
    ...waiting.map((id) => ({ id, title: titleOf(id), usedAt: null, bytes: null })),
  ]
  const sorted = sortedIds(rows, sort)
  const stale = sorted.join() !== order.join()
  const allMeasured = waiting.length === 0 && all.every(({ task }) => sizes.has(task.workspaceId))
  const held = pointed || keyed || step.at !== 'choosing'
  const sortsNow = stale && !held && (allMeasured || !isBySize(sort))
  // Before it is drawn, so that no other order is seen in between.
  useLayoutEffect(() => {
    if (sortsNow) setOrder(sorted)
  })
  const pickSort = (next: CleanUpSort) => {
    setSort(next)
    keepSort(next)
    setOrder(sortedIds(rows, next))
  }
  const closeSorting = useCallback(() => {
    setSorting(false)
    sortButton.current?.focus()
  }, [])
  /** Why the rows are not quite as the button says. */
  const sortNote =
    sort === 'found' || step.at !== 'choosing'
      ? ''
      : isBySize(sort) && !allMeasured
        ? 'sorted again once all sizes are known'
        : stale && held
          ? 'sorted again when you leave the list'
          : ''
  /** The rows of a group as they are shown. What goes, and in which order, is never taken from it. */
  const shown = (tasks: readonly FinishedTask[]) =>
    sort === 'found' ? tasks : inOrder(tasks, ({ workspaceId }) => workspaceId, order)

  const mayGo = ({ finished, workspaceId }: FinishedTask) => finished && !isKept(data.workspaces, workspaceId)
  const finished = all.filter(({ task, asking }) => mayGo(task) && !asking).map(({ task }) => task)
  const others = all.filter(({ task, asking }) => !mayGo(task) && !asking).map(({ task }) => task)
  const asking = all.filter((row) => row.asking).map(({ task }) => task)
  const settled = [...finished, ...others]
  const going = settled.filter(({ workspaceId }) => chosen.has(workspaceId))
  /** Those of them that can be hidden instead. */
  const toHide = going
    .filter(({ workspaceId }) => !isKept(data.workspaces, workspaceId))
    .flatMap(({ workspaceId }) => known.get(workspaceId) ?? [])
  const sizeOf = (id: string) => sizes.get(id) ?? null
  const sizesOf = (tasks: readonly FinishedTask[]) => {
    const measured = tasks.map(({ workspaceId }) => sizeOf(workspaceId)).filter((size) => size !== null)
    return sizeText(
      measured.reduce((sum, size) => sum + size, 0),
      measured.length,
      tasks.length,
      formatBytes,
    )
  }
  const losing = going.filter(({ onlyHere }) => onlyHere.length > 0).length
  const checking = waiting.length + asking.length

  // The sizes last, when git has said what is left in every task, a few at a time and those that would go first.
  const wanted = useMemo(() => {
    if (waiting.length > 0) return []
    const rank = ({ task, asking: open }: Looked) => (open ? 2 : task.finished ? 0 : 1)
    return [...looked.values()].toSorted((a, b) => rank(a) - rank(b)).map(({ task }) => task.workspaceId)
  }, [waiting, looked])
  useEffect(() => {
    const mine = looks.current
    for (const id of wanted) {
      if (measuring.current.size >= MEASURING) break
      if (sizes.has(id) || measuring.current.has(id)) continue
      measuring.current.add(id)
      const measured = (bytes: number | null) => {
        if (looks.current !== mine) return
        measuring.current.delete(id)
        setSizes((before) => new Map(before).set(id, bytes))
      }
      client.request('storage.sizes', { workspaceIds: [id] }).then(
        (result) => measured(result.sizes[0]?.bytes ?? null),
        () => measured(null),
      )
    }
  }, [client, wanted, sizes])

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
        // What goes for good with it stood in its row, so only that may.
        await client.request('workspace.archive', archiveParams(task.workspaceId, task.unknown ? null : task.onlyHere))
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
    const open = looked.get(task.workspaceId)?.asking ?? false
    const about = open
      ? `Asking its server whether its ${task.commits === 1 ? 'commit is' : `${task.commits} commits are`} merged…`
      : task.finished
        ? finishedText(task, copy)
        : reasonOf(task, copy)
    const project = manyProjects ? projectOf(task.workspaceId) : undefined
    const forGood = goesForGood(task)
    const size = sizeOf(task.workspaceId)
    const chat = known.get(task.workspaceId)?.chat
    const hidden = isKept(data.workspaces, task.workspaceId)
    return (
      <label key={task.workspaceId} htmlFor={id} className={styles.task}>
        <CheckBox
          id={id}
          checked={!open && chosen.has(task.workspaceId)}
          disabled={open}
          onChange={(on) => choose([task.workspaceId], on)}
        />
        {chat && <TaskMark is={markOf(chat)} colour="var(--status-running)" done="var(--status-done)" />}
        <span className={styles.words}>
          <span className={styles.name}>{titleOf(task.workspaceId)}</span>
          <span className={styles.detail}>
            {[project, hidden && 'You hid it', about, `used ${agoText(task.usedAt, Date.now())}`]
              .filter(Boolean)
              .join(' · ')}
          </span>
          {forGood && (
            <span className={styles.forGood} title={task.onlyHere.join('\n')}>
              {forGood}
            </span>
          )}
        </span>
        {size !== null ? (
          <span className={styles.size}>{formatBytes(size)}</span>
        ) : (
          !sizes.has(task.workspaceId) && <span className={styles.measuring}>measuring…</span>
        )}
      </label>
    )
  }

  /** A task that the app knows and of which the engine has said nothing yet: it can not be ticked. */
  const unknown = (workspaceId: string) => {
    const id = `clean-up-${workspaceId}`
    const project = manyProjects ? projectOf(workspaceId) : undefined
    return (
      <label key={workspaceId} htmlFor={id} className={styles.task}>
        <CheckBox id={id} checked={false} disabled />
        <span className={styles.words}>
          <span className={styles.name}>{titleOf(workspaceId)}</span>
          <span className={styles.detail}>{[project, 'Looking in git…'].filter(Boolean).join(' · ')}</span>
        </span>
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
        {shown(tasks).map(row)}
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
          ? sizesOf(step.gone)
            ? `${sizesOf(step.gone).replace(/^o/, 'O')} cleaned up`
            : `${tasksText(step.gone.length)} cleaned up`
          : 'Nothing was cleaned up'
      : 'Clean up finished tasks'

  return createPortal(
    <div className={confirm.dim} data-dim>
      <div ref={dialog} tabIndex={-1} className={styles.dialog} role="dialog" aria-modal aria-label={title}>
        <h2 className={confirm.title}>{title}</h2>
        {(step.at === 'choosing' || step.at === 'cleaning') && (
          <>
            <p className={styles.about}>
              Only their folders go. Chats, branches and changes that are not committed stay, and Restore brings a task
              back any time. Packages and builds are then made again.
            </p>
            {listed.length > 0 && (
              <div className={styles.sort}>
                <span className={styles.sortNote} role="status">
                  {[tasksText(listed.length), sortNote].filter(Boolean).join(' · ')}
                </span>
                <button
                  ref={sortButton}
                  type="button"
                  className={styles.sortButton}
                  aria-label={`Sort: ${SORT_WORDS[sort]}`}
                  aria-haspopup="menu"
                  aria-expanded={sorting}
                  disabled={step.at === 'cleaning'}
                  onClick={() => setSorting(!sorting)}
                >
                  <span className={styles.sortWord}>Sort</span>
                  {SORT_WORDS[sort]}
                  <Icon src={iconDown} size={14} />
                </button>
              </div>
            )}
            {sorting && step.at === 'choosing' && (
              <Menu
                anchor={sortButton}
                align="right"
                width={200}
                overDialog
                sections={SORT_GROUPS.map(({ key, heading, sorts }) => ({
                  key,
                  ...(heading ? { heading } : {}),
                  searched: false,
                  rows: sorts.map((next) => ({
                    key: next,
                    name: SORT_WORDS[next],
                    selected: next === sort,
                    onPick: () => pickSort(next),
                  })),
                }))}
                onClose={closeSorting}
              />
            )}
            {/* biome-ignore lint/a11y/noStaticElementInteractions: it only sees whether the pointer or the keys are in it */}
            <div
              className={styles.list}
              inert={step.at === 'cleaning'}
              onPointerEnter={() => setPointed(true)}
              onPointerLeave={() => setPointed(false)}
              // A click on a check box leaves the focus there: only the keys keep the rows where they are.
              onFocus={(event) => event.target.matches(':focus-visible') && setKeyed(true)}
              onKeyDown={() => setKeyed(true)}
              onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && setKeyed(false)}
            >
              {group('Finished', 'Nothing is missed when they go', finished)}
              {group('Look first', 'Not ticked by itself', others)}
              {checking > 0 && (
                <section className={styles.group} aria-label="Still looking">
                  <div className={styles.heading}>
                    <span className={styles.headingName}>Still looking</span>
                    <span className={styles.headingNote} role="status">
                      {tasksText(checking)} · can be ticked once Vecdo knows what is left in{' '}
                      {checking === 1 ? 'it' : 'them'}
                    </span>
                  </div>
                  {shown(asking).map(row)}
                  {(sort === 'found' ? waiting : inOrder(waiting, (id) => id, order)).map(unknown)}
                </section>
              )}
              {listed.length === 0 && !problem && <p className={styles.empty}>No task has a folder to clean up.</p>}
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
                and changes stay. You find them under “Hidden and archived”, below the tasks of the sidebar.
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
                : workingText(scope.working))}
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
              {toHide.length > 0 && (
                <Button
                  look="ghost"
                  title="Only out of the lists. Their folders stay, and with them everything in them."
                  onClick={() => {
                    onClose()
                    onHide(toHide)
                  }}
                >
                  Hide instead
                </Button>
              )}
              {problem && listed.length === 0 ? (
                <Button onClick={look}>Look again</Button>
              ) : (
                <Button disabled={going.length === 0} onClick={() => void clean()}>
                  {going.length === 0
                    ? checking > 0 && settled.length === 0
                      ? 'Looking…'
                      : 'Clean up'
                    : ['Clean up', tasksText(going.length), sizesOf(going)]
                        .filter(Boolean)
                        .join(' ')
                        .replace(/(tasks?) (?=\S)/, '$1 · ')}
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
