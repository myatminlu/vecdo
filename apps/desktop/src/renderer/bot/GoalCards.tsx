import { type BotGoal, type StandsOpens, standsInOrder } from '@vecdo/protocol'
import { useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useEveryMinute } from '../state/same.ts'
import { showOpened } from '../task/at-end.ts'
import { useGoalsOpen } from './aside-fold.ts'
import { Chevron, GoalLine } from './GoalLine.tsx'
import { PutOff, StandsChips, StandsLine, StandsMark } from './GoalStands.tsx'
import styles from './Goals.module.css'
import { firstSteps, pieces, pullOfStep, standsOf, standsOfStep, stepIs, stepSays } from './goal-stands.ts'
import { goalCount, goalOver, type KnownBotGoal, ONE_BY_ONE, STEP_WORDS } from './goals.ts'

/** Stand among the goals that are open for the list of all of them, and for that of those that were put off. */
const ALL = 'all'
const OFF = 'off'
/** So many steps show at once when their goal is opened. Of more, what happens now and next until the user asks for all. */
const FEW_STEPS = 6

/**
 * The goals that Vecdo Bot works at, at the end of its chat, as the owner asked on 2026-12-26: each changes in its place
 * and adds nothing to the chat. What it says the engine knows itself, so it is as true while the bot sleeps, and costs
 * nothing. The text of a goal and its steps is the bot's: plain words, whatever stands in them.
 *
 * Each is a line until the user opens it, and many are one line together, as they asked on 2026-12-30: the cards took the
 * room of what they and the bot say to each other. What is open stays so, also when more goals come. Below its name a goal
 * says what it waits for, for whom, and what goes on meanwhile, as they asked on 2026-12-31. What needs them stands first,
 * and what they put off is behind one line at the end.
 */
export function GoalCards({
  goals,
  onSize,
  onOpenTask,
  onOpenLink,
  onOpens,
}: {
  goals: readonly KnownBotGoal[]
  /** They are higher or lower than before, by what happened or by what the user opened. */
  onSize: () => void
  onOpenTask: (workspaceId: string) => void
  onOpenLink: (url: string) => void
  /** Opens the place where the user does what a goal needs of them. */
  onOpens: (opens: StandsOpens) => void
}) {
  const [opened, setOpened] = useGoalsOpen()
  /** Those of which all steps show. */
  const [listed, setListed] = useState<ReadonlySet<string>>(new Set())
  const end = useRef<HTMLElement>(null)
  const none = goals.length === 0
  // biome-ignore lint/correctness/useExhaustiveDependencies: with the first goal they are there to look at
  useLayoutEffect(() => {
    if (!end.current) return
    const watching = new ResizeObserver(onSize)
    watching.observe(end.current)
    return () => watching.disconnect()
  }, [onSize, none])
  // What the keys are on can go under the line for all of them, by a press or when more goals come. They go with it, and
  // nothing that the user reads moves for that.
  const keysOn = end.current?.contains(document.activeElement) ? document.activeElement : null
  useLayoutEffect(() => {
    if (keysOn && !keysOn.isConnected) end.current?.querySelector('button')?.focus({ preventScroll: true })
  })
  useEveryMinute()
  if (none) return null
  const now = Date.now()
  const inOrder = standsInOrder(
    goals.map((goal) => ({ goal, stands: standsOf(goal) })),
    ({ stands }) => stands.is,
  )
  const going = inOrder.filter(({ stands }) => stands.is !== 'off')
  const off = inOrder.filter(({ stands }) => stands.is === 'off')
  const many = going.length > ONE_BY_ONE
  const all = opened.has(ALL)
  const open = (id: string, is: boolean) => setOpened(changed(opened, id, is))
  const line = ({ goal, stands }: (typeof inOrder)[number]) => {
    const { id } = goal.now
    return (
      <GoalLine
        key={id}
        mark={<StandsMark is={stands.is} />}
        title={goal.title}
        words={goalOver(goal)}
        says={goalCount(goal)}
        below={(id) => <StandsLine {...{ id, stands, now, onOpens }} />}
        label={goal.title}
        open={opened.has(id)}
        onOpen={(is) => open(id, is)}
        onOpened={(opened) => showOpened(opened, end.current ?? opened)}
      >
        <GoalCard
          goal={goal}
          now={now}
          listed={listed.has(id)}
          onList={() => setListed(changed(listed, id, !listed.has(id)))}
          onOpenTask={onOpenTask}
          onOpenLink={onOpenLink}
        />
      </GoalLine>
    )
  }
  const showAll = () => end.current && showOpened(end.current)
  return (
    <section ref={end} className={styles.end} aria-label={goals.length === 1 ? 'Goal' : 'Goals'}>
      {many && (
        <button
          type="button"
          className={styles.all}
          aria-expanded={all}
          data-shows
          onClick={() => {
            // To fold them folds each of them too, so that one line is left.
            flushSync(() => setOpened(all ? new Set() : changed(opened, ALL, true)))
            if (!all) showAll()
          }}
        >
          <span>Goals · {goals.length}</span>
          <StandsChips goals={inOrder.map(({ stands }) => stands)} />
          <Chevron />
        </button>
      )}
      {(many && !all ? inOrder.filter(({ goal }) => opened.has(goal.now.id)) : going).map(line)}
      {off.length > 0 && (!many || all) && (
        <PutOff
          count={off.length}
          open={opened.has(OFF)}
          onOpen={(is) => {
            flushSync(() => open(OFF, is))
            if (is) showAll()
          }}
        >
          {off.map(line)}
        </PutOff>
      )}
    </section>
  )
}

const changed = (ids: ReadonlySet<string>, id: string, is: boolean): ReadonlySet<string> =>
  is ? new Set(ids).add(id) : new Set([...ids].filter((one) => one !== id))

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
  onOpenLink,
}: {
  goal: KnownBotGoal
  now: number
  /** All of its steps show, also when they are many. */
  listed: boolean
  onList: () => void
  onOpenTask: (workspaceId: string) => void
  onOpenLink: (url: string) => void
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
                    data-shows
                    onClick={() => onOpenTask(task.workspaceId)}
                  >
                    {words}
                  </button>
                ) : (
                  <div className={styles.open}>{words}</div>
                )}
                {pull && (
                  <button
                    type="button"
                    className={styles.pull}
                    title="Open its pull request on GitHub"
                    data-copy="skip"
                    onClick={() => onOpenLink(pull.url)}
                  >
                    #{pull.number}
                  </button>
                )}
              </li>
            )
          })}
        </ol>
      )}
      {many && (
        <button
          type="button"
          className={styles.more}
          aria-expanded={listed}
          data-copy="skip"
          data-shows
          onClick={onList}
        >
          {listed ? 'Hide the steps' : `Show all ${steps.length} steps`}
        </button>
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
