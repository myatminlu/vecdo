import {
  type GoalStands,
  goalStandsLine,
  opensWords,
  STANDS_NAMES,
  type StandsIs,
  type StandsOpens,
  standsCounts,
} from '@vecdo/protocol'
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

/**
 * Many goals in one line: how many stand in each way, what needs the user first. What each mark means the card of the name
 * beside them says, or the line below it once it is open (board/Meaning.tsx), so they have no tip of their own over that.
 */
export const StandsChips = ({ goals }: { goals: readonly GoalStands[] }) =>
  standsCounts(goals).map(({ is, of }) => (
    <span key={is} className={styles.chip} role="img" aria-label={`${STANDS_NAMES[is]}: ${of}`}>
      <StandsMark is={is} says="" />
      {of}
    </span>
  ))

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
