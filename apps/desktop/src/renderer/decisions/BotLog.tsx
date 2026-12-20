import type { BotAction } from '@vecdo/protocol'
import { useEffect, useState } from 'react'
import { actionName, daySummary } from '../bot/plan.ts'
import type { EngineData, EngineState } from '../state/engine-state.ts'
import { timeOfDay } from '../task/transcript.ts'
import styles from './DecisionsPage.module.css'
import { dayLabel } from './plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** How many of the newest it shows. */
const MOST = 300

/**
 * Decision Box / By the bot: what Vecdo Bot did by itself, the newest first, by day, as the engine wrote it down. It
 * asks before none of it, so it is all told here.
 */
export function BotLog({
  state,
  data,
  onOpen,
}: {
  state: EngineState
  data: EngineData
  onOpen: (workspaceId: string) => void
}) {
  const { client } = state
  const [actions, setActions] = useState<BotAction[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  // It did something: the engine says the bot anew, at most once in a moment.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the bot as it is now is what makes it read again
  useEffect(() => {
    let gone = false
    client.request('bot.log', { limit: MOST }).then(
      (log) => {
        if (gone) return
        setActions(log)
        setProblem(null)
      },
      (error: unknown) => !gone && setProblem(messageOf(error)),
    )
    return () => {
      gone = true
    }
  }, [client, data.bot])

  if (problem) return <p className={styles.problem}>{problem}</p>
  if (actions?.length === 0)
    return <p className={styles.empty}>Vecdo Bot has not done anything yet. What it does by itself comes here.</p>
  const days = new Map<string, BotAction[]>()
  for (const action of actions ?? []) {
    const day = dayLabel(action.at)
    days.set(day, [...(days.get(day) ?? []), action])
  }
  return (
    <>
      {[...days].map(([day, list]) => (
        <section key={day} className={styles.group} aria-label={day}>
          <div className={styles.heading}>
            <span className={styles.headingTitle}>{day}</span>
            <span className={styles.headingNote}>{daySummary(list)}</span>
          </div>
          <div className={styles.gap} />
          {list.map((action) => {
            const workspaceId = data.chats.find(({ id }) => id === action.chatId)?.workspaceId
            return (
              <button
                key={action.id}
                type="button"
                className={styles.row}
                disabled={!workspaceId}
                title={action.text}
                onClick={() => workspaceId && onOpen(workspaceId)}
              >
                <span className={styles.did}>{actionName(action.kind)}</span>
                <span className={styles.what}>{action.text}</span>
                <span className={styles.time}>{timeOfDay(action.at)}</span>
              </button>
            )
          })}
        </section>
      ))}
      {actions?.length === MOST && <p className={styles.empty}>The newest {MOST} show here.</p>}
    </>
  )
}
