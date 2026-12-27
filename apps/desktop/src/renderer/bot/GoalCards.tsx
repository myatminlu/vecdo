import { useLayoutEffect, useRef, useState } from 'react'
import iconChevronDown from '../assets/icon-chevron-down-14.svg'
import iconChevronUp from '../assets/icon-chevron-up-14.svg'
import { Icon } from '../parts/parts.tsx'
import { useEveryMinute } from '../state/same.ts'
import styles from './Goals.module.css'
import {
  goalCount,
  goalRows,
  goalTone,
  type KnownBotGoal,
  OPEN_GOALS,
  pieces,
  STEP_WORDS,
  stepWhen,
  webPull,
} from './goals.ts'

/**
 * The goals that Vecdo Bot works at, at the end of its chat, as the owner asked on 2026-12-26: a card for each, which
 * changes in its place and adds nothing to the chat. What it says the engine knows itself, so it is as true while the bot
 * sleeps, and costs nothing. The text of a goal and its steps is the bot's: plain words, whatever stands in them.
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
  /** What the user folded or opened themselves, which counts whatever comes in. */
  const [folded, setFolded] = useState<ReadonlyMap<string, boolean>>(new Map())
  const [listed, setListed] = useState<ReadonlySet<string>>(new Set())
  const cards = useRef<HTMLElement>(null)
  const none = goals.length === 0
  // biome-ignore lint/correctness/useExhaustiveDependencies: with the first goal they are there to look at
  useLayoutEffect(() => {
    if (!cards.current) return
    const watching = new ResizeObserver(onSize)
    watching.observe(cards.current)
    return () => watching.disconnect()
  }, [onSize, none])
  useEveryMinute()
  if (none) return null
  const now = Date.now()
  const fold = (id: string, is: boolean) => setFolded((all) => new Map(all).set(id, is))
  const list = (id: string) =>
    setListed((all) => (all.has(id) ? new Set([...all].filter((one) => one !== id)) : new Set(all).add(id)))
  return (
    <section ref={cards} className={styles.end} aria-label={goals.length === 1 ? 'Goal' : 'Goals'}>
      {goals.map((goal) => {
        const { id } = goal.now
        return (folded.get(id) ?? goals.length > OPEN_GOALS) ? (
          <GoalLine key={id} goal={goal} onOpen={() => fold(id, false)} />
        ) : (
          <GoalCard
            key={id}
            goal={goal}
            now={now}
            listed={listed.has(id)}
            onList={() => list(id)}
            onFold={() => fold(id, true)}
            onOpenTask={onOpenTask}
            onOpenLink={onOpenLink}
          />
        )
      })}
    </section>
  )
}

/** One of several goals, folded to its name and how far it is. One that is stuck says so here too. */
function GoalLine({ goal, onOpen }: { goal: KnownBotGoal; onOpen: () => void }) {
  const tone = goalTone(goal)
  return (
    <button type="button" className={styles.line} aria-expanded={false} title={goal.title} data-shows onClick={onOpen}>
      <span className={styles.lineTitle}>{goal.title}</span>
      {tone && (
        <span className={styles.lineTone} data-is={tone}>
          {STEP_WORDS[tone]}
        </span>
      )}
      <span className={styles.lineCount}>{goalCount(goal)}</span>
      <Icon src={iconChevronDown} size={14} colour="currentColor" />
    </button>
  )
}

function GoalCard({
  goal,
  now,
  listed,
  onList,
  onFold,
  onOpenTask,
  onOpenLink,
}: {
  goal: KnownBotGoal
  now: number
  /** All of its steps show. */
  listed: boolean
  onList: () => void
  onFold: () => void
  onOpenTask: (workspaceId: string) => void
  onOpenLink: (url: string) => void
}) {
  const { title, steps } = goal
  const rows = goalRows(goal, now)
  return (
    <article className={styles.card} aria-label={title} data-goal={goal.now.id}>
      <div className={styles.head}>
        <div className={styles.titles}>
          <p className={styles.title} title={title}>
            {title}
          </p>
          <p className={styles.count}>{goalCount(goal)}</p>
        </div>
        <button
          type="button"
          className={styles.fold}
          aria-label="Fold to a line"
          title="Fold to a line"
          aria-expanded
          data-copy="skip"
          data-shows
          onClick={onFold}
        >
          <Icon src={iconChevronUp} size={14} colour="currentColor" />
        </button>
      </div>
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
      {listed && (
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
      {steps.length > 0 && (
        <button
          type="button"
          className={styles.more}
          aria-expanded={listed}
          data-copy="skip"
          data-shows
          onClick={onList}
        >
          {listed ? 'Hide the steps' : steps.length === 1 ? 'Show its step' : `Show all ${steps.length} steps`}
        </button>
      )}
    </article>
  )
}
