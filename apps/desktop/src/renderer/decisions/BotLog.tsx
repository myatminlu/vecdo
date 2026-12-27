import type { Backup, BotAction, Decision } from '@vecdo/protocol'
import { useContext, useEffect, useState } from 'react'
import { spanWords } from '../bot/away.ts'
import { TakeBack } from '../bot/LearnedLine.tsx'
import { LearnedRules } from '../bot/learned.ts'
import { actionName, daySummary, logDetail } from '../bot/plan.ts'
import { Button } from '../parts/parts.tsx'
import { canUndo, KeptBackups } from '../settings/kept.ts'
import { UndoBackup } from '../settings/UndoBackup.tsx'
import type { EngineData, EngineState } from '../state/engine-state.ts'
import { timeOfDay } from '../task/transcript.ts'
import styles from './DecisionsPage.module.css'
import { dayLabel, LOG_PARTS, type LogPart } from './plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** How many of the newest it shows. */
const MOST = 300

/**
 * Decision Box / By the bot: what Vecdo Bot did by itself, the newest first, by day, as the engine wrote it down. It
 * asks before none of it, so it is all told here: what it answered with why, and with Undo where Vecdo kept something.
 */
export function BotLog({
  state,
  data,
  decisions,
  part = null,
  onAll,
  onOpen,
}: {
  state: EngineState
  data: EngineData
  /** All decisions, for what the bot said of those that it answered or left to the user. */
  decisions: Decision[]
  /** Only this of it, as the card "While you were away" shows it, until the user wants all (`onAll`). */
  part?: LogPart | null
  onAll?: () => void
  onOpen: (workspaceId: string) => void
}) {
  const { client } = state
  const here = useContext(KeptBackups)
  const rules = useContext(LearnedRules)?.rules
  const [undoing, setUndoing] = useState<Backup | null>(null)
  const [actions, setActions] = useState<BotAction[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  // It did something: the engine says the bot anew, at most once in a moment.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the bot as it is now is what makes it read again
  useEffect(() => {
    let gone = false
    const some = part && { kinds: LOG_PARTS[part.what].kinds, from: part.from, to: part.to ?? undefined }
    client.request('bot.log', { limit: MOST, ...some }).then(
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
  }, [client, data.bot, part])

  if (problem) return <p className={styles.problem}>{problem}</p>
  if (actions?.length === 0 && !part)
    return <p className={styles.empty}>Vecdo Bot has not done anything yet. What it does by itself comes here.</p>
  const days = new Map<string, BotAction[]>()
  for (const action of actions ?? []) {
    const day = dayLabel(action.at)
    days.set(day, [...(days.get(day) ?? []), action])
  }
  return (
    <>
      {part && (
        <div className={styles.part} role="status">
          <span className={styles.partName}>{LOG_PARTS[part.what].name}</span>
          <span className={styles.partTime}>{spanWords(part.from, part.to, Date.now())}</span>
          <Button look="ghost" onClick={onAll}>
            Show all
          </Button>
        </div>
      )}
      {part && actions?.length === 0 && <p className={styles.empty}>Nothing of that time is in the log.</p>}
      {[...days].map(([day, list]) => (
        <section key={day} className={styles.group} aria-label={day}>
          <div className={styles.heading}>
            <span className={styles.headingTitle}>{day}</span>
            <span className={styles.headingNote}>{daySummary(list)}</span>
          </div>
          <div className={styles.gap} />
          {list.map((action) => {
            const workspaceId = data.chats.find(({ id }) => id === action.chatId)?.workspaceId
            const decision = decisions.find(({ id }) => id === action.decisionId) ?? null
            const backup = data.backups?.find(({ id }) => id === decision?.bot?.backup) ?? null
            const detail = logDetail(decision, backup)
            const rule = rules?.find(({ id, status }) => id === decision?.bot?.learned && status === 'active')
            return (
              <div key={action.id} className={styles.botRow}>
                <button
                  type="button"
                  className={detail ? styles.rowOfTwo : styles.row}
                  disabled={!workspaceId}
                  title={[action.text, detail].filter(Boolean).join('\n')}
                  onClick={() => workspaceId && onOpen(workspaceId)}
                >
                  <span className={styles.did}>{actionName(action.kind)}</span>
                  <span className={styles.twoLines}>
                    <span className={styles.what}>{action.text}</span>
                    {detail && <span className={styles.whatMore}>{detail}</span>}
                  </span>
                  <span className={styles.time}>{timeOfDay(action.at)}</span>
                </button>
                {here && backup && canUndo(backup, Date.now()) && (
                  <Button look="ghost" onClick={() => setUndoing(backup)}>
                    Undo
                  </Button>
                )}
                {rule && <TakeBack rule={rule} />}
              </div>
            )
          })}
        </section>
      ))}
      {undoing && <UndoBackup backup={undoing} onClose={() => setUndoing(null)} />}
      {actions?.length === MOST && <p className={styles.empty}>The newest {MOST} show here.</p>}
    </>
  )
}
