import {
  type GoalStands,
  goalStandsLine,
  opensWords,
  STANDS_NAMES,
  type StandsIs,
  type StandsOpens,
  standsCounts,
} from '@vecdo/protocol'
import type { ReactNode } from 'react'
import iconChevronRight from '../assets/icon-chevron-right-12.svg'
import iconClock from '../assets/icon-clock-12.svg'
import iconDash from '../assets/icon-dash-12.svg'
import { Icon } from '../parts/parts.tsx'
import { TaskMark } from '../parts/TaskMark.tsx'
import type { MarkIs } from '../parts/task-marks.ts'
import styles from './GoalStands.module.css'
import { webPull } from './goal-stands.ts'

// How a goal of Vecdo Bot stands, as the owner asked on 2026-12-31: a mark, one sentence that says what is waited for and
// what goes on meanwhile, and where the user has to do something, one button that opens the place for it. A mark has no
// words but its name, for the pointer that rests on it and for who hears the screen.

/** A goal looks like a task that stands the same (TaskMark.tsx). Of what no task is, it has a mark of its own. */
const AS_TASK: Record<Exclude<StandsIs, 'later' | 'off'>, MarkIs> = {
  ...{ needs: 'needs', look: 'problem', works: 'works', next: 'next', waits: 'watches', paused: 'paused' },
}

export function StandsMark({ is, says = STANDS_NAMES[is] }: { is: StandsIs; says?: string }) {
  if (is !== 'later' && is !== 'off') return <TaskMark is={AS_TASK[is]} colour="var(--status-running)" {...{ says }} />
  return (
    <span className={styles.mark} role="img" aria-label={says} title={says}>
      {is === 'later' ? (
        <Icon src={iconClock} size={12} colour="var(--status-running)" />
      ) : (
        <Icon src={iconDash} size={12} />
      )}
    </span>
  )
}

/** Many goals in one line: how many stand in each way, what needs the user first. */
export const StandsChips = ({ goals }: { goals: readonly GoalStands[] }) =>
  standsCounts(goals).map(({ is, of }) => {
    const says = `${STANDS_NAMES[is]}: ${of}`
    return (
      <span key={is} className={styles.chip} role="img" aria-label={says} title={says}>
        <StandsMark is={is} says="" />
        {of}
      </span>
    )
  })

/**
 * The line of a goal. The names of steps and the questions of agents in it are only text, whatever stands in them: the
 * button goes by `opens`, which the engine made from what it knows. It opens what is there, and answers nothing.
 */
export function StandsLine({
  id,
  stands,
  now,
  onOpens,
}: {
  id: string
  stands: GoalStands
  now: number
  onOpens: (opens: StandsOpens) => void
}) {
  const { is, opens } = stands
  const { line, rest } = goalStandsLine(stands, now)
  // Of what works or waits by itself nobody has to do anything. Where it is, the steps say.
  const acts =
    (is === 'needs' || is === 'look' || is === 'paused') &&
    opens !== null &&
    (opens.kind !== 'pull' || webPull(opens) !== null)
  return (
    <div className={styles.line} data-is={is}>
      <p id={id} className={styles.words}>
        {line}
        {rest !== null && <span className={styles.rest}>. {rest}</span>}
      </p>
      {acts && (
        <button
          type="button"
          className={styles.opens}
          // Several goals can have a button of the same name.
          aria-describedby={id}
          data-copy="skip"
          data-shows
          onClick={() => onOpens(opens)}
        >
          {opensWords(opens)}
        </button>
      )}
    </div>
  )
}

/** The goals that were put off, behind one line: nothing of them needs anybody now. That the user did it, the bot says. */
export function PutOff({
  count,
  open,
  onOpen,
  children,
}: {
  count: number
  open: boolean
  onOpen: (open: boolean) => void
  children: ReactNode
}) {
  return (
    <>
      <button type="button" className={styles.off} aria-expanded={open} data-shows onClick={() => onOpen(!open)}>
        <StandsMark is="off" says="" />
        {count} put off
        <span className={styles.chevron}>
          <Icon src={iconChevronRight} size={12} />
        </span>
      </button>
      {open && children}
    </>
  )
}
