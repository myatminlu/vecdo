import { useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useEveryMinute } from '../state/same.ts'
import { showOpened } from '../task/at-end.ts'
import { useGoalsOpen } from './aside-fold.ts'
import { Chevron, GoalLine } from './GoalLine.tsx'
import styles from './Goals.module.css'
import {
  goalCount,
  goalRows,
  goalTone,
  type KnownBotGoal,
  ONE_BY_ONE,
  pieces,
  STEP_WORDS,
  stepWhen,
  toLookAt,
  webPull,
} from './goals.ts'

/** Stands among the goals that are open for the list of all of them. */
const ALL = 'all'
/** So many steps show at once when their goal is opened. Of more, only what happens now until the user asks for all. */
const FEW_STEPS = 6

/**
 * The goals that Vecdo Bot works at, at the end of its chat, as the owner asked on 2026-12-26: each changes in its place
 * and adds nothing to the chat. What it says the engine knows itself, so it is as true while the bot sleeps, and costs
 * nothing. The text of a goal and its steps is the bot's: plain words, whatever stands in them.
 *
 * Each is a line until the user opens it, and many are one line together, as they asked on 2026-12-30: the cards took the
 * room of what they and the bot say to each other. What is open stays so, also when more goals come.
 */
export function GoalCards({
  goals,
  onSize,
  onOpenTask,
  onOpenLink,
}: {
  goals: readonly KnownBotGoal[]
  /** They are higher or lower than before, by what happened or by what the user opened. */
  onSize: () => void
  onOpenTask: (workspaceId: string) => void
  onOpenLink: (url: string) => void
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
  const many = goals.length > ONE_BY_ONE
  const all = opened.has(ALL)
  const shown = many && !all ? goals.filter((goal) => opened.has(goal.now.id)) : goals
  const open = (id: string, is: boolean) => setOpened(changed(opened, id, is))
  return (
    <section ref={end} className={styles.end} aria-label={goals.length === 1 ? 'Goal' : 'Goals'}>
      {many && (
        <AllGoals
          goals={goals}
          open={all}
          onOpen={(is) => {
            // To fold them folds each of them too, so that one line is left.
            setOpened(is ? changed(opened, ALL, true) : new Set())
          }}
          onOpened={() => end.current && showOpened(end.current)}
        />
      )}
      {shown.map((goal) => {
        const { id } = goal.now
        return (
          <GoalLine
            key={id}
            is={goalTone(goal)}
            title={goal.title}
            words={goalCount(goal)}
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
      })}
    </section>
  )
}

const changed = (ids: ReadonlySet<string>, id: string, is: boolean): ReadonlySet<string> =>
  is ? new Set(ids).add(id) : new Set([...ids].filter((one) => one !== id))

/** Many goals as one line: how many there are, and how many of them the user should look at. */
function AllGoals({
  goals,
  open,
  onOpen,
  onOpened,
}: {
  goals: readonly KnownBotGoal[]
  open: boolean
  onOpen: (open: boolean) => void
  onOpened: () => void
}) {
  return (
    <button
      type="button"
      className={styles.all}
      aria-expanded={open}
      data-shows
      onClick={() => {
        flushSync(() => onOpen(!open))
        if (!open) onOpened()
      }}
    >
      <span>
        Goals · {goals.length}
        {toLookAt(goals).map(({ is, text }) => (
          <span key={is}>
            {' · '}
            <b data-is={is}>{text}</b>
          </span>
        ))}
      </span>
      <Chevron />
    </button>
  )
}

/**
 * What stands under the line of a goal once it is opened: how far it is, what holds it up, and its steps, or of many what
 * happens now and what comes next.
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
  const lists = listed || !many
  // What stands in the list of the steps is not said a second time above it.
  const rows = goalRows(goal, now).filter(({ name }) => !lists || name === 'Why' || name === 'Stuck')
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
      {rows.length > 0 && (
        <dl className={styles.rows}>
          {rows.map(({ name, text, rest }) => (
            <div key={name} className={styles.row} data-is={name === 'Stuck' ? 'stuck' : undefined}>
              <dt className={styles.name}>{name}</dt>
              <dd className={styles.text}>
                <b>{text}</b>
                {rest && <span className={styles.quiet}>{` · ${rest}`}</span>}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {lists && steps.length > 0 && (
        <ol className={styles.list}>
          {steps.map(({ text, task, now: step }, index) => {
            const is = step?.is ?? 'open'
            const pull = webPull(step?.pull)
            const when = step ? stepWhen(step, now) : null
            const words = (
              <>
                <span className={styles.mark} data-is={is} role="img" aria-label={STEP_WORDS[is]} />
                <span className={styles.about}>
                  <span>{text}</span>
                  <span className={styles.what}>{[step?.what, when].filter(Boolean).join(' · ')}</span>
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
