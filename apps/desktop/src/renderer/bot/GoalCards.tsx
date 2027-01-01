import type { BotGoal } from '@vecdo/protocol'
import { useState } from 'react'
import { Folded } from '../board/Folded.tsx'
import { SideHead } from '../board/SideHead.tsx'
import { useSideView } from '../board/side-view.ts'
import { PullChip } from '../parts/Pull.tsx'
import { useEveryMinute } from '../state/same.ts'
import { GoalLine, GoalSign } from './GoalLine.tsx'
import styles from './Goals.module.css'
import {
  goalCount,
  goalRows,
  goalsTone,
  goalTone,
  isGoalOver,
  pieces,
  STEP_WORDS,
  stepIs,
  stepWhen,
  toLookAt,
  webPull,
} from './goals.ts'
import { openGoal, useGoalsOpen } from './goals-open.ts'

/** So many steps show at once when their goal is opened. Of more, only what happens now until the user asks for all. */
const FEW_STEPS = 6

/**
 * The goals that Vecdo Bot works at, as the owner asked on 2026-12-26, in a part of their own beside its chat: since
 * 2026-12-30 nothing of them stands in the chat, where they took the room of what the user and the bot say to each other.
 * Folded it says how many go on and which of them to look at. Each is a line that changes in its place, opens to its steps
 * and stays open. What it says the engine knows itself, so it is as true while the bot sleeps, and costs nothing. The text
 * of a goal and its steps is the bot's: plain words, whatever stands in them.
 */
export function GoalCards({
  goals,
  onOpenTask,
  onBoard,
  boardHas = [],
}: {
  goals: readonly BotGoal[]
  onOpenTask: (workspaceId: string) => void
  /** Shows only the tasks of a goal on the Board. It names a goal by its title. */
  onBoard?: ((title: string) => void) | undefined
  /** The goals that have tasks there (`goalsOf`). */
  boardHas?: readonly string[]
}) {
  const open = useSideView().open.includes('goals')
  const opened = useGoalsOpen()
  /** Those of which all steps show. */
  const [listed, setListed] = useState<ReadonlySet<string>>(new Set())
  useEveryMinute()
  if (goals.length === 0) return null
  const now = Date.now()
  // An older engine gives a goal no id, and the bot can write the same words twice.
  const all = goals.map((goal, place) => ({ goal, id: goal.now?.id ?? `${place} ${goal.title}` }))
  const going = all.filter(({ goal }) => !isGoalOver(goal))
  const over = all.filter(({ goal }) => isGoalOver(goal))
  const look = toLookAt(goals)
  const line = ({ goal, id }: (typeof all)[number]) => (
    <GoalLine
      key={id}
      is={goalTone(goal)}
      title={goal.title}
      words={goalCount(goal)}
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
  return (
    <section data-part="goals" aria-label="Goals">
      <SideHead part="goals" mark={<GoalSign is={look.length > 0 ? null : goalsTone(goals)} />} name="Goals">
        {going.length > 0 && <span className={styles.number}>{going.length}</span>}
        {/* Each with its mark, so that the one in front is only that of the goals. */}
        {look.map(({ is, count, text }) => (
          <span key={is} className={styles.toLookAt} data-is={is} role="img" aria-label={text} title={text}>
            <GoalSign is={is} />
            {count}
          </span>
        ))}
      </SideHead>
      {open && (
        <div className={styles.goals}>
          {going.map(line)}
          {over.length > 0 && going.length > 0 ? (
            <Folded words={`${over.length} done`} title="What came of these stands in their reports, in the chat">
              {over.map(line)}
            </Folded>
          ) : (
            over.map(line)
          )}
        </div>
      )}
    </section>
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
          {steps.map(({ text, task, now: step, done }, index) => {
            const is = stepIs({ now: step, done })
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
