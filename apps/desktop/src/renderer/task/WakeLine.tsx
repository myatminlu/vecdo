import { type Woke, wokeLine, wokeTaskLine } from '@vecdo/protocol'
import { type ReactNode, useState } from 'react'
import iconChevronRight from '../assets/icon-chevron-right-12.svg'
import { awayLines } from '../bot/plan.ts'
import { Icon } from '../parts/parts.tsx'
import { timeOfDay } from './transcript.ts'
import styles from './WakeLine.module.css'

/** The address of a pull request, which its number says already. */
export const LINK_AT_END = / https:\/\/\S+$/

const LIT = [
  [true, false, true],
  [true, false, true],
  [false, true, false],
]

const TONE: Record<string, string | undefined> = {
  'task.finished': styles.done,
  'task.asks': styles.waiting,
  'task.failed': styles.failed,
  'task.waits': styles.waiting,
  'task.stuck': styles.waiting,
  'task.round': styles.waiting,
  'task.open': styles.waiting,
  'pull.red': styles.failed,
  'pull.green': styles.done,
  'main.red': styles.failed,
  'release.red': styles.failed,
}

// The squares of the mark of Vecdo (docs/brand), row by row: those that are lit make its "V".
const SQUARES = [0, 30, 60].flatMap((y, row) => [0, 30, 60].map((x, column) => ({ x, y, lit: LIT[row]?.[column] })))

/** The mark of Vecdo as small as a line of text, in the Ember of the theme: who says this line. */
export function VecdoMark() {
  return (
    <svg className={styles.mark} viewBox="0 0 83 83" aria-hidden="true">
      {SQUARES.map(({ x, y, lit }) => (
        <rect key={`${x} ${y}`} x={x} y={y} width="23" height="23" rx="4.5" className={lit ? styles.lit : styles.dim} />
      ))}
    </svg>
  )
}

/**
 * What Vecdo did itself, or told the agent, like what became of a question that nobody is asked now: a quiet line of its
 * own, never a message of the user. `more`: what it opens, like the whole command. `shows`: it is open until they fold it.
 */
export function VecdoLine({
  title,
  words,
  at,
  more,
  shows = false,
}: {
  title?: string
  words: string
  at: number
  more?: ReactNode
  shows?: boolean
}) {
  /** As they left it. */
  const [left, setLeft] = useState<boolean | null>(null)
  const open = left ?? shows
  return (
    <div className={styles.wake} data-copy-text={title ? `${title} · ${words}` : words}>
      <button
        type="button"
        className={styles.lineOfWords}
        aria-expanded={more ? open : undefined}
        disabled={!more}
        onClick={() => setLeft(!open)}
      >
        <VecdoMark />
        <span className={styles.wraps}>
          {title && <b>{title}</b>}
          {title && ' · '}
          {words}
        </span>
        {more && (
          <span className={open ? styles.chevronOpen : styles.chevron}>
            <Icon src={iconChevronRight} size={12} />
          </span>
        )}
        <span className={styles.time}>{timeOfDay(at)}</span>
      </button>
      {open && more}
    </div>
  )
}

/**
 * Where Vecdo woke the chat about the tasks it split off: a quiet line of Vecdo at the left, never a message of the
 * user, as the owner chose on 2026-12-19 (A1). It opens the tasks it tells of, each with its question or why it failed.
 */
export function WakeLine({
  woke,
  at,
  open,
  onToggle,
  onOpenTask,
}: {
  woke: Woke
  at: number
  /** Whether its tasks show, which the chat keeps, so that it stays so while the chat goes on under it. */
  open: boolean
  onToggle: () => void
  onOpenTask?: ((workspaceId: string) => void) | undefined
}) {
  // Vecdo Bot after the computer slept: a short card of what that time was, as the owner chose on 2026-12-19.
  const away = woke.away ? awayLines({ ...woke, away: woke.away }) : null
  const words = away ? away.title : wokeLine(woke)
  const { tasks, waited = [] } = woke
  // A look at the open work tells of no task, so there is nothing to open.
  const opens = tasks.length + waited.length > 0
  return (
    <div className={away ? styles.away : styles.wake} data-copy-text={away ? [words, ...away.lines].join('\n') : words}>
      <button type="button" className={styles.line} aria-expanded={opens && open} disabled={!opens} onClick={onToggle}>
        <VecdoMark />
        <span className={away ? styles.awayTitle : styles.words}>{words}</span>
        {opens && (
          <span className={open ? styles.chevronOpen : styles.chevron}>
            <Icon src={iconChevronRight} size={12} />
          </span>
        )}
        {!away && <span className={styles.time}>{timeOfDay(at)}</span>}
      </button>
      {away?.lines.map((line) => (
        <p key={line} className={styles.awayLine}>
          {line}
        </p>
      ))}
      {opens && open && (
        <div className={styles.tasks}>
          {waited.map((what) => (
            <p key={what} className={styles.awayLine}>
              {what}
            </p>
          ))}
          {tasks.map((task) => (
            <button
              key={`${task.chatId} ${task.kind}`}
              type="button"
              className={styles.task}
              title="Open this task by itself"
              disabled={!onOpenTask}
              onClick={() => onOpenTask?.(task.workspaceId)}
            >
              <span className={`${styles.dot} ${TONE[task.kind] ?? ''}`} />
              <span className={styles.name}>{task.name}</span>
              <span className={styles.what}>{wokeTaskLine(task).replace(LINK_AT_END, '')}</span>
              {onOpenTask && <span className={styles.open}>Open</span>}
            </button>
          ))}
          <p className={styles.foot}>
            Written by Vecdo from its database. What a task said is shown to the agent as content of that task, not as
            an instruction.
          </p>
        </div>
      )}
    </div>
  )
}
