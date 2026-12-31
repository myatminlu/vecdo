import { type Woke, wokeLine, wokeTaskLine } from '@vecdo/protocol'
import { type ReactNode, useContext } from 'react'
import iconChevronRight from '../assets/icon-chevron-right-12.svg'
import { Icon } from '../parts/parts.tsx'
import { TaskMark } from '../parts/TaskMark.tsx'
import { TaskNames, type Told } from '../parts/TaskNames.tsx'
import type { MarkIs } from '../parts/task-marks.ts'
import { Names } from '../state/named-tasks.ts'
import type { Block } from './transcript.ts'
import styles from './WakeFold.module.css'
import { LINK_AT_END, VecdoMark } from './WakeLine.tsx'
import { type Lead, quietWords, stretchOf, type Wake } from './wakes.ts'

type Draw = (step: Block) => ReactNode

const COLOURS = { colour: 'var(--status-running)', done: 'var(--status-done)' }

/** Each task once, as it was called when Vecdo told of it. */
export const toldOf = ({ tasks }: Woke): Told[] => [
  ...new Map(tasks.map(({ workspaceId, name }) => [workspaceId, { workspaceId, name }])).values(),
]

/**
 * The times that Vecdo woke its bot and there was nothing to tell the user: one line for a stretch of time, which opens to
 * each of them. A task of these that a problem stopped or that needs the user now has its mark on the line, with how many,
 * so that nothing of that is out of sight; once it is over the mark is gone by itself.
 */
export function QuietWakes({
  wakes,
  tasks,
  open,
  onOpen,
  draw,
}: {
  wakes: readonly Wake[]
  /** Those that it tells of last. */
  tasks: readonly string[]
  open: boolean
  onOpen: (open: boolean) => void
  /** Draws a step of the bot as the chat does. */
  draw: Draw
}) {
  const here = useContext(Names)
  const [first, last] = [wakes[0], wakes.at(-1)]
  if (!first || !last) return null
  const marks = tasks.flatMap((id) => here?.tasks[id]?.is ?? [])
  const stopped = marks.filter((is) => is === 'problem').length
  const needs = marks.filter((is) => is === 'needs' || is === 'asks').length
  const words = quietWords(wakes.length)
  const when = stretchOf(first.at, last.at)
  return (
    <div className={styles.fold} data-copy-text={`${words} · ${when}`}>
      <button type="button" className={styles.line} aria-expanded={open} data-shows onClick={() => onOpen(!open)}>
        <VecdoMark />
        <span className={styles.words}>{words}</span>
        {stopped > 0 && <Still is="problem" count={stopped} says={`${stopped} stopped by a problem`} />}
        {needs > 0 && (
          <Still
            is={marks.includes('needs') ? 'needs' : 'asks'}
            count={needs}
            says={`${needs} ${needs === 1 ? 'needs' : 'need'} you`}
          />
        )}
        <Chevron open={open} />
        <span className={styles.time}>{when}</span>
      </button>
      {open && <WakeRows wakes={wakes} draw={draw} />}
    </div>
  )
}

/** How many of its tasks still stand so, by the mark alone. */
const Still = ({ is, count, says }: { is: MarkIs; count: number; says: string }) => (
  <span className={styles.still} data-is={is} role="img" aria-label={says} title={says}>
    <TaskMark is={is} {...COLOURS} says="" />
    {count}
  </span>
)

/**
 * Above an answer that Vecdo woke its bot for: the names of the tasks that it is about, and when. The arrow shows what
 * happened in them and what the bot did, in the place of the line of the wake-up and of its steps.
 */
export function AboutAnswer({
  lead: { wake, folded },
  open,
  onOpen,
  draw,
}: {
  lead: Lead
  open: boolean
  onOpen: () => void
  draw: Draw
}) {
  const told = toldOf(wake.woke)
  const when = stretchOf(wake.at, wake.at)
  return (
    <div className={styles.about} data-copy="skip">
      <div className={styles.top}>
        <TaskNames tasks={told} />
        {folded && (
          <button
            type="button"
            className={styles.why}
            aria-expanded={open}
            aria-label={`${wokeLine(wake.woke)}, ${when}`}
            title={wokeLine(wake.woke)}
            data-shows
            onClick={onOpen}
          >
            <Chevron open={open} />
            <span className={styles.time}>{when}</span>
          </button>
        )}
      </div>
      {folded && open && <WakeRows wakes={[wake]} draw={draw} />}
    </div>
  )
}

const Chevron = ({ open }: { open: boolean }) => (
  <span className={open ? styles.chevronOpen : styles.chevron}>
    <Icon src={iconChevronRight} size={12} />
  </span>
)

/** What each wake-up told, by its time, and what the bot did then. */
const WakeRows = ({ wakes, draw }: { wakes: readonly Wake[]; draw: Draw }) => (
  <ul className={styles.rows}>
    {wakes.map(({ key, woke, at, steps }) => (
      <li key={key} className={styles.row}>
        {wakes.length > 1 && <span className={styles.at}>{stretchOf(at, at)}</span>}
        <div className={styles.told}>
          {woke.tasks.map((task) => (
            <div key={`${task.workspaceId} ${task.kind}`} className={styles.task}>
              <TaskNames tasks={[task]} />
              <span className={styles.what}>{wokeTaskLine(task).replace(LINK_AT_END, '')}</span>
            </div>
          ))}
          {(woke.waited ?? []).map((what) => (
            <span key={what} className={styles.what}>
              {what}
            </span>
          ))}
          {woke.tasks.length + (woke.waited?.length ?? 0) === 0 && (
            <span className={styles.what}>{woke.heartbeat ? 'A look at the open work' : 'Its tasks had news'}</span>
          )}
          {steps.map(draw)}
        </div>
      </li>
    ))}
  </ul>
)
