import { type GoalReport, isStepOver, lasted } from '@vecdo/protocol'
import { type ReactNode, useState } from 'react'
import { showOpened } from '../task/at-end.ts'
import { GoalLine, GoalSign } from './GoalLine.tsx'
import { StandsMark } from './GoalStands.tsx'
import styles from './Goals.module.css'
import { webPull } from './goal-stands.ts'
import { backWords, endedAs, type GoalSaid, MADE, notDone, STEP_WORDS, toldAs, toldWords, WHO } from './goals.ts'
import { untilWord } from './plan.ts'

type Picture = GoalReport['pictures'][number]

/** So many lines of each part of a report show at first. */
const FIRST = 5

/**
 * What the chat of Vecdo Bot says of a goal, in the words of the engine: nothing goes on there any more, with what it waits
 * for or why it needs a look, or it is over. Its report opens only when the user presses the line, however new it is,
 * because one that was open filled the chat.
 */
export function GoalSaidLine({
  did,
  needs,
  title,
  text,
  report,
  picture,
  onOpenTask,
  onOpenLink,
}: Pick<GoalSaid, 'did' | 'needs' | 'title' | 'text' | 'report'> & {
  /** Draws a picture that a task showed. */
  picture: (shown: Picture) => ReactNode
  onOpenTask?: ((workspaceId: string) => void) | undefined
  onOpenLink: (url: string) => void
}) {
  const [open, setOpen] = useState(false)
  const { is, words } = endedAs({ did, report })
  if (!report)
    return (
      <div className={styles.said}>
        <span className={styles.sign}>
          {did === 'stuck' ? <StandsMark is={toldAs({ needs })} /> : <GoalSign is={is} />}
        </span>
        <p className={styles.words}>
          <b>{title}</b> · {text}
        </p>
      </div>
    )
  return (
    <GoalLine
      mark={<GoalSign is={is} />}
      title={title}
      words={words}
      opens="Report"
      label={`Report: ${title}`}
      open={open}
      onOpen={setOpen}
      onOpened={showOpened}
    >
      <p className={styles.plain}>{text}</p>
      <Report report={report} picture={picture} onOpenTask={onOpenTask} onOpenLink={onOpenLink} />
    </GoalLine>
  )
}

/** Many goals in which nothing goes on any more, told at once: how many, and below that which ones and why. */
export function StuckGoals({ goals }: { goals: readonly Pick<GoalSaid, 'goalId' | 'needs' | 'title' | 'text'>[] }) {
  const [open, setOpen] = useState(false)
  const { is, words } = toldWords(goals)
  return (
    <GoalLine
      mark={<StandsMark is={is} says="" />}
      title={words}
      opens="Why"
      label={`Why ${words}`}
      open={open}
      onOpen={setOpen}
      onOpened={showOpened}
    >
      {goals.map(({ goalId, title, text }) => (
        <p key={goalId} className={styles.words}>
          <b>{title}</b> · {text}
        </p>
      ))}
    </GoalLine>
  )
}

/** What came out of a goal, as it stood then. All words of tasks in it are text: nothing in them can be pressed. */
function Report({
  report,
  picture,
  onOpenTask,
  onOpenLink,
}: {
  report: GoalReport
  picture: (shown: Picture) => ReactNode
  onOpenTask?: ((workspaceId: string) => void) | undefined
  onOpenLink: (url: string) => void
}) {
  const { from, to, steps, pictures, made, decided, decidedOf } = report
  const over = steps.filter(({ is }) => isStepOver(is))
  const left = notDone(report)
  const more = decidedOf - decided.length
  return (
    <>
      <p className={styles.count}>
        {untilWord(from, to)} to {untilWord(to, to)} · {lasted(to - from)}
      </p>
      {over.length > 0 && (
        <Part
          name="What was done"
          of={over.map(({ text, is, what, pull, workspaceId }) => {
            const known = webPull(pull)
            const link = known && { text: `#${known.number}`, url: known.url }
            return { mark: is, text, what: is === 'untested' ? what : `${STEP_WORDS[is]} · ${what}`, link, workspaceId }
          })}
          {...{ onOpenTask, onOpenLink }}
        />
      )}
      {left.length > 0 && (
        <Part
          name="Not done"
          of={left.map(({ text, why, workspaceId }) => ({ mark: 'look', text, what: why, workspaceId }))}
          {...{ onOpenTask, onOpenLink }}
        />
      )}
      {pictures.length > 0 && (
        <div className={styles.part}>
          <h4 className={styles.partName}>Pictures</h4>
          <div className={styles.pictures}>
            {pictures.map((shown) => (
              <div key={shown.file.id}>{picture(shown)}</div>
            ))}
          </div>
        </div>
      )}
      {made.length > 0 && (
        <Part
          name="What it made"
          of={made.map(({ kind, title, workspaceId }) => ({
            ...{ text: title, workspaceId },
            what: workspaceId ? `${MADE[kind]}, in the chat of its task` : MADE[kind],
          }))}
          {...{ onOpenTask, onOpenLink }}
        />
      )}
      {decided.length > 0 && (
        <Part
          name="Decided for you"
          of={decided.map(({ by, title, answer, why, back, undo, workspaceId }) => ({
            text: `${title} — ${answer}`,
            what: [
              WHO[by],
              why && `Why: ${why}`,
              back && `To go back: ${back}`,
              undo && 'Undo stands in the chat of its task',
            ]
              .filter(Boolean)
              .join(' · '),
            workspaceId,
          }))}
          note={more > 0 ? `and ${more} earlier, which stand in the chats of its tasks` : null}
          {...{ onOpenTask, onOpenLink }}
        />
      )}
      <div className={styles.part}>
        <h4 className={styles.partName}>How to go back</h4>
        {backWords(report).map((words) => (
          <p key={words} className={styles.plain}>
            {words}
          </p>
        ))}
      </div>
    </>
  )
}

interface Line {
  mark?: keyof typeof STEP_WORDS
  text: string
  what: string
  /** An address that the engine has from GitHub. */
  link?: { text: string; url: string } | null
  workspaceId: string | null
}

/** A part of the report, whose lines open the task that they are about. */
function Part({
  name,
  of,
  note = null,
  onOpenTask,
  onOpenLink,
}: {
  name: string
  of: Line[]
  note?: string | null
  onOpenTask: ((workspaceId: string) => void) | undefined
  onOpenLink: (url: string) => void
}) {
  const [all, setAll] = useState(false)
  const shown = all ? of : of.slice(0, FIRST)
  return (
    <div className={styles.part}>
      <h4 className={styles.partName}>{name}</h4>
      <ul className={styles.list}>
        {shown.map(({ mark, text, what, link, workspaceId }, index) => {
          const words = (
            <>
              {mark && <span className={styles.mark} data-is={mark} role="img" aria-label={STEP_WORDS[mark]} />}
              <span className={styles.about}>
                <span>{text}</span>
                <span className={styles.what}>{what}</span>
              </span>
            </>
          )
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: a report never changes, and its lines can be the same
            <li key={index} className={styles.item}>
              {workspaceId && onOpenTask ? (
                <button
                  type="button"
                  className={styles.open}
                  title="Open its task"
                  data-shows
                  onClick={() => onOpenTask(workspaceId)}
                >
                  {words}
                </button>
              ) : (
                <div className={styles.open}>{words}</div>
              )}
              {link && (
                <button
                  type="button"
                  className={styles.pull}
                  title="Open its pull request on GitHub"
                  data-copy="skip"
                  onClick={() => onOpenLink(link.url)}
                >
                  {link.text}
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {shown.length < of.length && (
        <button type="button" className={styles.more} data-copy="skip" data-shows onClick={() => setAll(true)}>
          Show all {of.length}
        </button>
      )}
      {note && <p className={styles.count}>{note}</p>}
    </div>
  )
}
