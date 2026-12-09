import { type ReactNode, useState } from 'react'
import { type RestartWhen, releasePage, type UpdateStatus } from '../../shared/updates.ts'
import iconClose from '../assets/icon-close-12.svg'
import { bridge } from '../engine.ts'
import { Confirm } from '../parts/Confirm.tsx'
import { Icon } from '../parts/parts.tsx'
import { useUpdates } from '../state/updates.ts'
import styles from './UpdateCard.module.css'
import { restartQuestion, updateCard } from './update-plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * Restarting into a new version, or moving the app to Applications: at once when no task runs, else after a question,
 * whose answer can also be to wait until they are done.
 */
export function useUpdateRestart(goOnAfterRestart: boolean): {
  status: UpdateStatus | null
  restart: (when: RestartWhen) => void
  /** The question, while it is asked. */
  dialog: ReactNode
  problem: string | null
} {
  const status = useUpdates()
  const [asking, setAsking] = useState<number | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const restart = (when: RestartWhen) => {
    setProblem(null)
    bridge?.updates.restart(when).then(
      (running) => {
        if (when === 'ask' && running > 0) setAsking(running)
      },
      (error: unknown) => setProblem(messageOf(error)),
    )
  }
  const question =
    asking === null ? null : restartQuestion(asking, { move: status?.state.kind === 'elsewhere', goOnAfterRestart })
  const dialog = question && (
    <Confirm
      title={question.title}
      action={question.now}
      look="primary"
      other={{ label: question.later, onClick: () => restart('idle') }}
      onConfirm={() => bridge?.updates.restart('now') ?? Promise.resolve()}
      onClose={() => setAsking(null)}
    >
      <p>{question.text}</p>
    </Confirm>
  )
  return { status, restart, dialog, problem }
}

/** "What's new": the page of the release on GitHub, in the browser. */
export function WhatsNew({ version, children }: { version: string; children: ReactNode }) {
  return (
    <button type="button" className={styles.link} onClick={() => void bridge?.open(releasePage(version))}>
      {children}
    </button>
  )
}

/**
 * The card above Settings in the sidebar: a new version is ready, with Restart; the app cannot update itself where it is,
 * with Move; or the note after an update. Nothing while there is nothing to say.
 */
export function UpdateCard({ goOnAfterRestart }: { goOnAfterRestart: boolean }) {
  const { status, restart, dialog } = useUpdateRestart(goOnAfterRestart)
  const card = updateCard(status)
  if (!card || !status) return null
  const version = status.state.kind === 'ready' ? status.state.version : status.version
  return (
    <>
      <div className={styles.card} role="status">
        <span className={styles.text}>
          <span className={styles.title}>{card.title}</span>
          {card.whatsNew ? (
            <WhatsNew version={version}>{card.detail}</WhatsNew>
          ) : (
            <span className={styles.detail}>{card.detail}</span>
          )}
        </span>
        {card.button && (
          <button type="button" className={styles.action} onClick={() => restart(status.waitingFor ? 'now' : 'ask')}>
            {card.button}
          </button>
        )}
        {card.close && (
          <button type="button" className={styles.close} aria-label="Close" onClick={() => bridge?.updates.closeNote()}>
            <Icon src={iconClose} size={12} />
          </button>
        )}
      </div>
      {dialog}
    </>
  )
}
