import iconClock from '../assets/icon-clock-12.svg'
import iconDone from '../assets/icon-done-12.svg'
import iconMarked from '../assets/icon-marked-12.svg'
import iconNext from '../assets/icon-next-12.svg'
import iconPause from '../assets/icon-pause-12.svg'
import iconProblem from '../assets/icon-problem-12.svg'
import iconWatching from '../assets/icon-watching-12.svg'
import { PixelV, StillV } from './PixelV.tsx'
import { Icon } from './parts.tsx'
import styles from './TaskMark.module.css'
import { type MarkIs, NAME_OF_MARK } from './task-marks.ts'

/**
 * How a task is, in front of it in the lists of tasks, by the mark and its colour alone, as the owner chose on 2026-12-30:
 * Pixel V in the colour of its agent while it works, the same standing still while its agent waits for what Vecdo Bot says,
 * a triangle when it goes on soon, a dot while it holds an agent up
 * until the user answers and an empty ring when it only asks them something, a clock when it goes on by itself with all
 * that it asks where nobody answers, an eye while it waits for something that needs nobody, a ring with a stroke when a
 * problem stopped it, two bars while it is paused, a square when it was stopped, and a check when it is done. Each has a
 * shape of its own, so that no two differ by their colour alone.
 *
 * The check has the colour of the account that worked on the task last too, as the owner asked on 2026-12-23; `done` is
 * another colour for it, where no account stands behind it. One that the user marked as done themselves has the check in a
 * disc and no colour of an agent, because it is their word and not the work of an agent that says so. `says`: what it says
 * in words, where that is more than its name, or nothing where the words stand beside it.
 */
export function TaskMark({
  is,
  colour,
  done = colour,
  says = NAME_OF_MARK[is],
}: {
  is: MarkIs
  colour: string
  done?: string
  says?: string
}) {
  return (
    <span
      className={styles.mark}
      {...(says ? { role: 'img', 'aria-label': says, title: says } : { 'aria-hidden': true })}
    >
      {is === 'works' && <PixelV colour={colour} size={12} />}
      {is === 'looks' && <StillV size={12} />}
      {is === 'next' && <Icon src={iconNext} size={12} colour="var(--status-running)" />}
      {is === 'needs' && <span className={styles.needs} />}
      {is === 'asks' && <span className={styles.asks} />}
      {is === 'later' && <Icon src={iconClock} size={12} colour="var(--status-waiting)" />}
      {is === 'watches' && <Icon src={iconWatching} size={12} colour="var(--status-running)" />}
      {is === 'problem' && <Icon src={iconProblem} size={12} colour="var(--status-danger)" />}
      {is === 'paused' && <Icon src={iconPause} size={12} colour="var(--text-quiet)" />}
      {is === 'stopped' && <span className={styles.stopped} />}
      {is === 'done' && <Icon src={iconDone} size={12} colour={done} />}
      {is === 'marked' && <Icon src={iconMarked} size={12} colour="var(--text-soft)" />}
    </span>
  )
}
