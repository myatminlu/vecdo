import { type ChatStatus, GOES_ON_SOON } from '@vecdo/protocol'
import iconDone from '../assets/icon-done-12.svg'
import iconProblem from '../assets/icon-problem-12.svg'
import { PixelV } from './PixelV.tsx'
import { Icon } from './parts.tsx'
import styles from './TaskMark.module.css'

/** What each status is called, for the pointer resting on its mark. */
const NAMES: Partial<Record<ChatStatus, string>> = {
  running: 'Working',
  waiting: 'Waits for you',
  finished: 'Done',
  stopped: 'Stopped',
  interrupted: 'Stopped',
  paused: 'Paused',
  failed: 'Stopped by a problem',
}

/**
 * How a task is, in front of it in the lists of tasks, as the user chose from designs: Pixel V in the colour of its
 * agent while it works, and still marks for the rest — a dot while it waits for the user, a check when it is done, a
 * square when it was stopped, a ring with a stroke when a problem stopped it, and an empty ring while it is paused.
 * The check of a task has the colour of the account that worked on it last too, as the owner asked on 2026-12-23;
 * `done` is another colour for it, where no account stands behind it. `next`: it waits for its turn to go on by itself
 * (`Chat.lined`), a ring in the colour of what works.
 */
export function TaskMark({
  status,
  colour,
  done = colour,
  next = false,
}: {
  status: ChatStatus
  colour: string
  done?: string
  next?: boolean
}) {
  return (
    <span className={styles.mark} title={next ? GOES_ON_SOON : NAMES[status]}>
      {next ? (
        <span className={styles.next} />
      ) : status === 'running' ? (
        <PixelV colour={colour} size={12} />
      ) : status === 'waiting' ? (
        <span className={styles.waits} />
      ) : status === 'finished' ? (
        <Icon src={iconDone} size={12} colour={done} />
      ) : status === 'failed' ? (
        <Icon src={iconProblem} size={12} colour="var(--status-danger)" />
      ) : status === 'stopped' || status === 'interrupted' ? (
        <span className={styles.stopped} />
      ) : status === 'paused' ? (
        <span className={styles.paused} />
      ) : null}
    </span>
  )
}
