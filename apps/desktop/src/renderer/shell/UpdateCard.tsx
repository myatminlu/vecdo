import type { EngineClient } from '@vecdo/client'
import { type ReactNode, useState } from 'react'
import { type RestartWhen, releasePage, type UpdateStatus } from '../../shared/updates.ts'
import { signInsNow } from '../accounts/sign-ins.ts'
import iconClose from '../assets/icon-close-12.svg'
import { bridge } from '../engine.ts'
import { Confirm } from '../parts/Confirm.tsx'
import { Icon } from '../parts/parts.tsx'
import { useUpdates } from '../state/updates.ts'
import styles from './UpdateCard.module.css'
import { cutsOff, pageVersion, restartQuestion, updateCard } from './update-plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * What a restart would cut off now besides the tasks: the sign-ins of this window, and what the engine installs or
 * updates. The engine is asked for that, because an update can also begin in another window, by itself, or later than
 * its button was pressed. One that does not answer does nothing that a restart could cut off.
 */
async function cutsNow(client: EngineClient): Promise<ReturnType<typeof cutsOff>> {
  const installing = await client.request('engine.status', {}).then(
    (now) => now.installing ?? [],
    () => [],
  )
  return cutsOff({ signIns: signInsNow(client).length, installing })
}

/**
 * Restarting into a new version, or moving the app to Applications: at once when no task runs, else after a question,
 * whose answer can also be to wait until they are done. What else it would cut off (`cutsNow`) is asked first.
 */
export function useUpdateRestart(
  goOnAfterRestart: boolean,
  client: EngineClient,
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
  const [cutting, setCutting] = useState<(NonNullable<ReturnType<typeof cutsOff>> & { when: RestartWhen }) | null>(null)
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
  const restart = (when: RestartWhen) =>
    void cutsNow(client).then((cuts) => (cuts ? setCutting({ ...cuts, when }) : go(when)))
  const question =
    asking === null ? null : restartQuestion(asking, { move: status?.state.kind === 'elsewhere', goOnAfterRestart })
  const dialog = cutting ? (
    <Confirm
      title={status?.state.kind === 'elsewhere' ? 'Move Vecdo now?' : 'Restart Vecdo now?'}
      action={status?.state.kind === 'elsewhere' ? 'Move now' : 'Restart now'}
      look="primary"
      cancel="Not now"
      {...(cutting.later !== null && { other: { label: cutting.later, onClick: () => go('idle') } })}
      onConfirm={async () => go(cutting.when)}
      onClose={() => setCutting(null)}
    >
      <p>{cutting.text}</p>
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
export function UpdateCard({ goOnAfterRestart, client }: { goOnAfterRestart: boolean; client: EngineClient }) {
  const { status, restart, dialog } = useUpdateRestart(goOnAfterRestart, client)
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
            onClick={() => (card.again ? bridge?.updates.check() : restart(status.waitingFor === null ? 'ask' : 'now'))}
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
