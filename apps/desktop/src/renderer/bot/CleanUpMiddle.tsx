import type { CleanUpOutcome, CleanUpTask } from '@vecdo/protocol'
import { type ReactNode, useId } from 'react'
import { CheckBox } from '../parts/parts.tsx'
import { formatBytes } from '../settings/storage.ts'
import { agoText } from '../shell/update-plan.ts'
import styles from './CleanUpMiddle.module.css'
import { hintOf, resultOf, tickAll, tickedOf, tickedText, viewOf } from './clean-up-card.ts'
import type { MiddleProps } from './middles.ts'

/**
 * The tasks on the card that cleans up, each with a tick that the user takes out for what they want to keep. Once they
 * pressed, the same list says of each whether it is gone, or why it stays, while Vecdo does it and for good.
 */
export function CleanUpMiddle({ words, card, choice, onChoose }: MiddleProps) {
  const id = useId()
  const view = viewOf(words)
  if (!view) return <p className={styles.unknown}>This Vecdo cannot show which tasks these are. Update it first.</p>
  const { tasks } = view
  const result = resultOf(card?.result)
  if (result) {
    const outcomes = result.tasks.flatMap((one) => {
      const task = tasks.find(({ workspaceId }) => workspaceId === one.workspaceId)
      return task ? [{ task, one }] : []
    })
    return (
      <ul className={styles.list} aria-label="How it went">
        {outcomes.map(({ task, one }) => (
          <li key={task.workspaceId} className={styles.task}>
            <Task task={task} detail={one.why ? '' : task.because} note={one.why ?? ''}>
              <Outcome state={one.state} />
            </Task>
          </li>
        ))}
      </ul>
    )
  }

  const ticked = tickedOf(choice)
  const ends = card?.state !== 'open' && card?.state !== 'doing'
  const choose = (ids: string[], on: boolean) => {
    const next = new Set(on ? [...ticked, ...ids] : ticked.filter((one) => !ids.includes(one)))
    // In the order of the list, so that the same ticks are always the same choice.
    onChoose?.({ workspaceIds: tasks.map(({ workspaceId }) => workspaceId).filter((one) => next.has(one)) })
  }
  const { many, frees } = tickedText(tasks, ticked)
  const all = tickAll(tasks, ticked)
  const now = Date.now()
  return (
    <section className={styles.list} aria-label="Tasks to clean up">
      {!ends && (
        // The words beside the box say how many are ticked, so they are no label of it: only the box itself changes all.
        <div className={styles.all}>
          <CheckBox
            label={ticked.length > 0 ? 'Take out all tasks' : 'Tick all tasks'}
            checked={ticked.length === tasks.length}
            mixed={ticked.length > 0 && ticked.length < tasks.length}
            disabled={!onChoose || (ticked.length === 0 && all.length === 0)}
            onChange={() => onChoose?.({ workspaceIds: all })}
          />
          <span className={styles.many}>{many}</span>
          <span className={styles.frees} role="status">
            {frees}
          </span>
        </div>
      )}
      {tasks.map((task) => (
        <label key={task.workspaceId} htmlFor={`${id}-${task.workspaceId}`} className={styles.task}>
          {!ends && (
            <CheckBox
              id={`${id}-${task.workspaceId}`}
              checked={ticked.includes(task.workspaceId)}
              disabled={!onChoose}
              onChange={(on) => choose([task.workspaceId], on)}
            />
          )}
          <Task task={task} detail={`${task.because} · used ${agoText(task.usedAt, now)}`} hint={hintOf(task)}>
            <Sizes task={task} />
          </Task>
        </label>
      ))}
    </section>
  )
}

function Task({
  task: { name, project },
  detail,
  note = '',
  hint = '',
  children,
}: {
  task: CleanUpTask
  detail: string
  /** Why it stays, or what else there is to say after it went. */
  note?: string
  hint?: string
  children: ReactNode
}) {
  return (
    <>
      <span className={styles.words}>
        <span className={styles.name}>{name}</span>
        <span className={styles.detail}>{[project, detail].filter(Boolean).join(' · ')}</span>
        {note && <span className={styles.note}>{note}</span>}
        {hint && <span className={styles.hint}>{hint}</span>}
      </span>
      {children}
    </>
  )
}

/** What gets free, which counts, over what its folder takes. What is not known says so, and is never 0. */
function Sizes({ task: { takes, frees } }: { task: CleanUpTask }) {
  const takesText = takes === null ? 'size not known' : `takes ${formatBytes(takes)}`
  if (frees === null) return <span className={styles.sizes}>{takesText}</span>
  return (
    <span className={styles.sizes}>
      <span className={styles.size}>frees {formatBytes(frees)}</span>
      <span>{takesText}</span>
    </span>
  )
}

const OUTCOMES: Record<CleanUpOutcome['state'], { word: string; look?: string | undefined }> = {
  waits: { word: 'waits' },
  goes: { word: 'cleaning up…', look: styles.goes },
  gone: { word: 'cleaned up', look: styles.gone },
  stays: { word: 'stays', look: styles.stays },
}

function Outcome({ state }: { state: CleanUpOutcome['state'] }) {
  const { word, look } = OUTCOMES[state]
  return <span className={look ? `${styles.outcome} ${look}` : styles.outcome}>{word}</span>
}
