import { type ReactNode, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import styles from './Confirm.module.css'
import { Button } from './parts.tsx'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * Asks before something that cannot be undone, like deleting a task: what happens, and a button that says it. The
 * dialog stays while it is done, and says what went wrong. Esc or Cancel closes it.
 */
export function Confirm({
  title,
  children,
  action,
  onConfirm,
  onClose,
  look = 'danger',
  cancel = 'Cancel',
  ready = true,
  other,
}: {
  title: string
  /** What happens, in a few sentences. */
  children: ReactNode
  /** The words of the button, like "Delete". */
  action: string
  /** Done when it resolves; an error is shown in the dialog. */
  onConfirm: () => Promise<unknown>
  onClose: () => void
  /** Red for what deletes, the main look for what only asks, like a message to the agent. */
  look?: 'danger' | 'primary'
  /** The words of the button that closes it, like "Not now" where the user can do it later as well. */
  cancel?: string
  /** `false` while there is nothing to do yet, like before a choice was made in it. */
  ready?: boolean
  /** Another answer next to it, like "When they are done", which closes the dialog. */
  other?: { label: string; onClick: () => void }
}) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose()
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [busy, onClose])

  const confirm = () => {
    setBusy(true)
    setProblem(null)
    onConfirm().then(onClose, (error: unknown) => {
      setBusy(false)
      setProblem(messageOf(error))
    })
  }
  return createPortal(
    <div className={styles.dim} data-dim>
      <div className={styles.dialog} role="alertdialog" aria-modal aria-label={title}>
        <h2 className={styles.title}>{title}</h2>
        <div className={styles.text}>{children}</div>
        {problem && <p className={styles.problem}>{problem}</p>}
        <div className={styles.buttons}>
          <Button look="ghost" disabled={busy} onClick={onClose}>
            {cancel}
          </Button>
          {other && (
            <Button
              look="secondary"
              disabled={busy}
              onClick={() => {
                other.onClick()
                onClose()
              }}
            >
              {other.label}
            </Button>
          )}
          {/* The dialog asks one thing, and Enter answers it. */}
          <Button look={look} disabled={busy || !ready} onClick={confirm} autoFocus>
            {busy ? `${action}…` : action}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
