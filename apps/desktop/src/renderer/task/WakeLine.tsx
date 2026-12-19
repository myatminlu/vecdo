import { type Woke, wokeLine, wokeTaskLine } from '@vecdo/protocol'
import iconChevronRight from '../assets/icon-chevron-right-12.svg'
import { Icon } from '../parts/parts.tsx'
import { timeOfDay } from './transcript.ts'
import styles from './WakeLine.module.css'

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
}

// The squares of the mark of Vecdo (docs/brand), row by row: those that are lit make its "V".
const SQUARES = [0, 30, 60].flatMap((y, row) => [0, 30, 60].map((x, column) => ({ x, y, lit: LIT[row]?.[column] })))

/** The mark of Vecdo as small as a line of text, in the Ember of the theme: who says this line. */
function VecdoMark() {
  return (
    <svg className={styles.mark} viewBox="0 0 83 83" aria-hidden="true">
      {SQUARES.map(({ x, y, lit }) => (
        <rect key={`${x} ${y}`} x={x} y={y} width="23" height="23" rx="4.5" className={lit ? styles.lit : styles.dim} />
      ))}
    </svg>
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
  return (
    <div className={styles.wake} data-copy-text={wokeLine(woke)}>
      <button type="button" className={styles.line} aria-expanded={open} onClick={onToggle}>
        <VecdoMark />
        <span className={styles.words}>{wokeLine(woke)}</span>
        <span className={open ? styles.chevronOpen : styles.chevron}>
          <Icon src={iconChevronRight} size={12} />
        </span>
        <span className={styles.time}>{timeOfDay(at)}</span>
      </button>
      {open && (
        <div className={styles.tasks}>
          {woke.tasks.map((task) => (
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
              <span className={styles.what}>{wokeTaskLine(task)}</span>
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
