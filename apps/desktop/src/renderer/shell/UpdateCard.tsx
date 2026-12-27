import { type ReactNode, useState } from 'react'
import { type RestartWhen, releasePage, type UpdateStatus } from '../../shared/updates.ts'
import iconClose from '../assets/icon-close-12.svg'
import { bridge } from '../engine.ts'
import { Confirm } from '../parts/Confirm.tsx'
import { Icon } from '../parts/parts.tsx'
import { useUpdates } from '../state/updates.ts'
import styles from './UpdateCard.module.css'
import { pageVersion, restartQuestion, updateCard } from './update-plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * Restarting into a new version, or moving the app to Applications: at once when no task runs, else after a question,
 * whose answer can also be to wait until they are done. `cuts`: what else it would cut off (`cutsOff`), asked first.
 */
export function useUpdateRestart(
  goOnAfterRestart: boolean,
  cuts: string | null = null,
): {
  status: UpdateStatus | null
  restart: (when: RestartWhen) => void
  /** The question, while it is asked. */
  dialog: ReactNode
  problem: string | null
} {
  const status = useUpdates()
  const [asking, setAsking] = useState<number | null>(null)
  /** What the restart would cut off besides, as it was when the user pressed it. */
  const [cutting, setCutting] = useState<{ what: string; when: RestartWhen } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const go = (when: RestartWhen) => {
    setProblem(null)
    bridge?.updates.restart(when).then(
      (running) => {
        if (when === 'ask' && running > 0) setAsking(running)
      },
      (error: unknown) => setProblem(messageOf(error)),
    )
  }
  const restart = (when: RestartWhen) => (cuts === null ? go(when) : setCutting({ what: cuts, when }))
  const question =
    asking === null ? null : restartQuestion(asking, { move: status?.state.kind === 'elsewhere', goOnAfterRestart })
  const dialog = cutting ? (
    <Confirm
      title={status?.state.kind === 'elsewhere' ? 'Move Vecdo now?' : 'Restart Vecdo now?'}
      action={status?.state.kind === 'elsewhere' ? 'Move now' : 'Restart now'}
      look="primary"
      cancel="Not now"
      onConfirm={async () => go(cutting.when)}
      onClose={() => setCutting(null)}
    >
      <p>{cutting.what}</p>
    </Confirm>
  ) : question ? (
    <Confirm
      title={question.title}
      action={question.now}
      look="primary"
      other={{ label: question.later, onClick: () => go('idle') }}
      onConfirm={() => bridge?.updates.restart('now') ?? Promise.resolve()}
      onClose={() => setAsking(null)}
    >
      <p>{question.text}</p>
    </Confirm>
  ) : null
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
 * The card above Settings in the sidebar, and in the setup: a new version is ready, with Restart; the app cannot update itself where it is,
 * with Move; or the note after an update, also one that did not work. Nothing while there is nothing to say.
 */
export function UpdateCard({ goOnAfterRestart, cuts = null }: { goOnAfterRestart: boolean; cuts?: string | null }) {
  const { status, restart, dialog } = useUpdateRestart(goOnAfterRestart, cuts)
  const card = updateCard(status)
  if (!card || !status) return null
  return (
    <>
      <div className={styles.card} role="status">
        <span className={styles.text}>
          <span className={styles.title}>{card.title}</span>
          {card.whatsNew ? (
            <WhatsNew version={pageVersion(status)}>{card.detail}</WhatsNew>
          ) : (
            <span className={styles.detail}>{card.detail}</span>
          )}
        </span>
        {card.button && (
          <button
            type="button"
            className={styles.action}
            onClick={() => (card.again ? bridge?.updates.check() : restart(status.waitingFor ? 'now' : 'ask'))}
          >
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
