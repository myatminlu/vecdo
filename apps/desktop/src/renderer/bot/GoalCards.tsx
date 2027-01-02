import { type BotGoal, type StandsOpens, standsInOrder } from '@vecdo/protocol'
import { type ReactNode, useState } from 'react'
import { Folded } from '../board/Folded.tsx'
import { MeaningLine } from '../board/Meaning.tsx'
import { meaningOfGoals, withMarks } from '../board/meanings.ts'
import { SideHead } from '../board/SideHead.tsx'
import { useSideView } from '../board/side-view.ts'
import { PullChip } from '../parts/Pull.tsx'
import { useEveryMinute } from '../state/same.ts'
import { GoalLine, GoalSign } from './GoalLine.tsx'
import { StandsChips, StandsLine, StandsMark } from './GoalStands.tsx'
import styles from './Goals.module.css'
import { firstSteps, pieces, pullOfStep, standsOf, standsOfStep, stepIs, stepSays } from './goal-stands.ts'
import { goalCount, goalOver, isGoalOver, overAs, STEP_WORDS } from './goals.ts'
import { openGoal, useGoalsOpen } from './goals-open.ts'

/** So many steps show at once when their goal is opened. Of more, what happens now and next until the user asks for all. */
const FEW_STEPS = 6

/**
 * The goals that Vecdo Bot works at, as the owner asked on 2026-12-26, in a part of their own beside its chat: since
 * 2026-12-30 nothing of them stands in the chat, where they took the room of what the user and the bot say to each other.
 * Folded it says how many go on and how these stand. Each is a line that changes in its place, opens to its steps and stays
 * open. What it says the engine knows itself, so it is as true while the bot sleeps, and costs nothing. The text of a goal
 * and its steps is the bot's: plain words, whatever stands in them.
 *
 * Below its name a goal says what it waits for, for whom, and what goes on meanwhile, as they asked on 2026-12-31. What
 * needs them stands first, and what they put off is behind one line, as is what is over.
 */
export function GoalCards({
  goals,
  onOpenTask,
  onOpens,
  onBoard,
  boardHas = [],
}: {
  goals: readonly BotGoal[]
  onOpenTask: (workspaceId: string) => void
  /** Opens the place where the user does what a goal needs of them. */
  onOpens: (opens: StandsOpens) => void
  /** Shows only the tasks of a goal on the Board. It names a goal by its title. */
  onBoard?: ((title: string) => void) | undefined
  /** The goals that have tasks there (`goalsOf`). */
  boardHas?: readonly string[]
}) {
  const shows = useSideView().open.includes('goals')
  const opened = useGoalsOpen()
  /** Those of which all steps show. */
  const [listed, setListed] = useState<ReadonlySet<string>>(new Set())
  useEveryMinute()
  if (goals.length === 0) return null
  const now = Date.now()
  // An older engine gives a goal no id, and the bot can write the same words twice.
  const all = goals.map((goal, place) => ({
    goal,
    id: goal.now?.id ?? `${place} ${goal.title}`,
    stands: standsOf(goal),
  }))
  const over = all.filter(({ goal }) => isGoalOver(goal))
  const open = standsInOrder(
    all.filter(({ goal }) => !isGoalOver(goal)),
    ({ stands }) => stands.is,
  )
  const going = open.filter(({ stands }) => stands.is !== 'off')
  const off = open.filter(({ stands }) => stands.is === 'off')
  const line = ({ goal, id, stands }: (typeof all)[number]) => (
    <GoalLine
      key={id}
      mark={isGoalOver(goal) ? <GoalSign is={overAs(goal)} /> : <StandsMark is={stands.is} />}
      title={goal.title}
      words={goalOver(goal)}
      says={goalCount(goal)}
      below={isGoalOver(goal) ? undefined : (id) => <StandsLine {...{ id, stands, now, onOpens }} />}
      label={goal.title}
      open={opened.includes(id)}
      onOpen={(is) => openGoal(id, is)}
    >
      <GoalCard
        goal={goal}
        now={now}
        listed={listed.has(id)}
        onList={() => setListed(new Set(listed.has(id) ? [...listed].filter((one) => one !== id) : [...listed, id]))}
        onOpenTask={onOpenTask}
        onBoard={onBoard && boardHas.includes(goal.title) ? () => onBoard(goal.title) : null}
      />
    </GoalLine>
  )
  const untested = over.some(({ goal }) => overAs(goal) === 'untested')
  const means = meaningOfGoals(open.map(({ stands }) => stands))
  const meaning = withMarks(means, (is) => <StandsMark is={is} says="" />)
  return (
    <section data-part="goals" aria-label="Goals">
      <SideHead
        part="goals"
        mark={<GoalSign is={open.length > 0 ? null : untested ? 'untested' : 'done'} />}
        name="Goals"
        meaning={meaning}
      >
        {open.length > 0 && <span className={styles.number}>{open.length}</span>}
        {/* Each with its mark, so that the one in front is only that of the goals. */}
        <span className={styles.chips}>
          <StandsChips goals={open.map(({ stands }) => stands)} />
        </span>
      </SideHead>
      {shows && <MeaningLine meaning={meaning} marked />}
      {shows && (
        <div className={styles.goals}>
          {going.map(line)}
          <Behind of={off.length} words="put off" title="You put these off, as Vecdo Bot wrote">
            {off.map(line)}
          </Behind>
          {going.length > 0 ? (
            <Behind of={over.length} words="done" title="What came of these stands in their reports, in the chat">
              {over.map(line)}
            </Behind>
          ) : (
            over.map(line)
          )}
        </div>
      )}
    </section>
  )
}

/** Goals of which nobody has to know anything now, behind one line. Nothing where there are none. */
const Behind = ({ of, words, title, children }: { of: number; words: string; title: string; children: ReactNode }) =>
  of === 0 ? null : (
    <Folded words={`${of} ${words}`} title={title}>
      {children}
    </Folded>
  )

/**
 * What stands under the line of a goal once it is opened: how far it is, and its steps, each with what it waits for, or of
 * many those that something happens with now and the next one.
 */
function GoalCard({
  goal,
  now,
  listed,
  onList,
  onOpenTask,
  onBoard,
}: {
  goal: BotGoal
  now: number
  /** All of its steps show, also when they are many. */
  listed: boolean
  onList: () => void
  onOpenTask: (workspaceId: string) => void
  /** Shows its tasks on the Board. `null`: it has none there. */
  onBoard: (() => void) | null
}) {
  const { steps } = goal
  const many = steps.length > FEW_STEPS
  const first = many && !listed ? firstSteps(steps, FEW_STEPS) : null
  return (
    <>
      {steps.length > 0 && (
        // The same as the count above it, for the eye.
        <div className={styles.bar} aria-hidden>
          {pieces(steps).map(({ key, is, of }) => (
            <span key={key} className={styles.piece} data-is={is} style={{ flexGrow: of }} />
          ))}
        </div>
      )}
      {(first?.size ?? steps.length) > 0 && (
        <ol className={styles.list}>
          {steps.map((step, index) => {
            if (first && !first.has(index)) return null
            const { text, task } = step
            const pull = pullOfStep(step)
            const words = (
              <>
                <StepMark step={step} />
                <span className={styles.about}>
                  <span>{text}</span>
                  <span className={styles.what}>{stepSays(step, now)}</span>
                </span>
              </>
            )
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: a step has no name of its own, and its place is what it is
              <li key={index} className={styles.item}>
                {task ? (
                  <button
                    type="button"
                    className={styles.open}
                    title={`Open its task: ${task.project} · ${task.name}`}
                    onClick={() => onOpenTask(task.workspaceId)}
                  >
                    {words}
                  </button>
                ) : (
                  <div className={styles.open}>{words}</div>
                )}
                {pull && (
                  <span className={styles.pull}>
                    <PullChip url={pull.url} number={pull.number} />
                  </span>
                )}
              </li>
            )
          })}
        </ol>
      )}
      {(many || onBoard) && (
        <div className={styles.ways}>
          {many && (
            <button type="button" className={styles.more} aria-expanded={listed} onClick={onList}>
              {listed ? 'Hide the steps' : `Show all ${steps.length} steps`}
            </button>
          )}
          {onBoard && (
            <button type="button" className={styles.more} onClick={onBoard}>
              See its tasks on the Board
            </button>
          )}
        </div>
      )}
    </>
  )
}

/** How a step stands, before its name: as a goal does, or that it is over. One that nobody has begun is an empty ring. */
function StepMark({ step }: { step: BotGoal['steps'][number] }) {
  const stands = standsOfStep(step)
  if (stands && stands.is !== 'next')
    return (
      <span className={styles.sign}>
        <StandsMark is={stands.is} />
      </span>
    )
  const is = stands ? 'open' : stepIs(step)
  const says = STEP_WORDS[is]
  return <span className={styles.mark} data-is={is} role="img" aria-label={says} title={says} />
}
