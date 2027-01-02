import type { BotGoal, BotMemory } from '@vecdo/protocol'
import type { ReactNode } from 'react'
import { Folded } from '../../board/Folded.tsx'
import { isSecondHalf } from '../../parts/useMeant.ts'
import { GoalSign } from '../GoalLine.tsx'
import { StandsMark } from '../GoalStands.tsx'
import { standsOf, standsOfStep, stepIs, stepSays } from '../goal-stands.ts'
import { isGoalOver, overAs, STEP_WORDS } from '../goals.ts'
import styles from './Memory.module.css'
import { type GoalOfList, listOf, type Row, wordsOf } from './memory.ts'

type Step = GoalOfList['steps'][number]

/** How a goal stands, as in the list of the goals beside the chat. Of one that was just written the engine says nothing yet. */
const goalMark = (goal: BotGoal | undefined): ReactNode =>
  goal === undefined ? (
    <GoalSign is={null} />
  ) : isGoalOver(goal) ? (
    <GoalSign is={overAs(goal)} />
  ) : (
    <StandsMark is={standsOf(goal).is} />
  )

/**
 * The todo list of Vecdo Bot: its goals with their steps, and beside each what Vecdo knows of it. What the bot ticked is
 * behind one line. A press opens what stands there, to be changed or forgotten.
 */
export function MemoryTodo({
  memory,
  goals,
  now,
  unfolded,
  onUnfold,
  onOpen,
}: {
  memory: BotMemory
  /** The same goals as the engine has them (`BotBoard.goals`). */
  goals: readonly BotGoal[]
  now: number
  /** The goals of which the steps that are over show too. */
  unfolded: readonly string[]
  onUnfold: (goal: string, open: boolean) => void
  onOpen: (row: Row) => void
}) {
  const list = listOf(memory, goals)
  if (list.length === 0) return <p className={styles.none}>Nothing yet.</p>
  return list.map(({ row, goal, steps }) => {
    const key = row?.key ?? ''
    const over = steps.filter((step) => step.row.ticked === true)
    const open = steps.filter((step) => step.row.ticked !== true)
    const lineOf = (step: Step) => <StepLine key={step.row.key} {...step} now={now} onOpen={onOpen} />
    return (
      <section key={key} className={styles.goal} aria-label={row ? wordsOf(row.entry) : 'Of no goal'}>
        {row && (
          <button
            type="button"
            className={styles.goalLine}
            data-row={row.key}
            onClick={(event) => !isSecondHalf(event) && onOpen(row)}
          >
            <span className={styles.mark}>{goalMark(goal)}</span>
            <span className={styles.goalName}>{wordsOf(row.entry)}</span>
          </button>
        )}
        {open.length > 0 && <div className={styles.steps}>{open.map(lineOf)}</div>}
        {over.length > 0 && (
          <div className={styles.over}>
            <Folded
              words={`${over.length} done`}
              title="Vecdo Bot ticked these"
              kept={{ open: unfolded.includes(key), onOpen: (is) => onUnfold(key, is) }}
            >
              <div className={styles.steps}>{over.map(lineOf)}</div>
            </Folded>
          </div>
        )}
      </section>
    )
  })
}

/** A step: whether it is over, and of an open one what it waits for. */
function StepLine({ row, step, now, onOpen }: Step & { now: number; onOpen: (row: Row) => void }) {
  const stands = step && standsOfStep(step)
  // That it comes next says nothing in a list in which all that is open does.
  const says = step && stands && stands.is !== 'next' ? stepSays(step, now) : null
  return (
    <button
      type="button"
      className={styles.stepLine}
      data-row={row.key}
      data-over={row.ticked || undefined}
      onClick={(event) => !isSecondHalf(event) && onOpen(row)}
    >
      <span className={styles.mark}>
        {row.ticked ? (
          <TickMark step={step} />
        ) : stands && stands.is !== 'next' ? (
          <StandsMark is={stands.is} />
        ) : (
          <span className={styles.box} role="img" aria-label="Not done yet" title="Not done yet" />
        )}
      </span>
      <span className={styles.stepWords}>
        {wordsOf(row.entry)}
        {says && (
          <span className={styles.why} data-is={stands?.is}>
            {says}
          </span>
        )}
      </span>
    </button>
  )
}

/** The bot ticked it. It is done only where the engine says the same, and else its mark says what is missing. */
function TickMark({ step }: Pick<Step, 'step'>) {
  const is = step ? stepIs(step) : 'untested'
  const words = step ? STEP_WORDS[is] : 'Vecdo Bot ticked it'
  return (
    <span className={styles.icon} role="img" aria-label={words} title={words}>
      <GoalSign is={is === 'done' ? 'done' : is === 'untested' ? 'untested' : 'look'} />
    </span>
  )
}
