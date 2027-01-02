import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useKeysBack } from '../composer/cursor.ts'
import styles from './Confirm.module.css'
import { Button } from './parts.tsx'
import { useMeant } from './useMeant.ts'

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
  wide = false,
  enter = true,
  cancel = 'Cancel',
  onCancel,
  ready = true,
  says,
  other,
}: {
  title: string
  /** What happens, in a few sentences. A dialog with a field gets what its Enter does. */
  children: ReactNode | ((confirm: () => void) => ReactNode)
  /** The words of the button, like "Delete". */
  action: string
  /** Done when it resolves; an error is shown in the dialog. */
  onConfirm: () => Promise<unknown>
  onClose: () => void
  /** Red for what deletes, the main look for what only asks, like a message to the agent. */
  look?: 'danger' | 'primary'
  /** With room for a list of which each row says more than a name. */
  wide?: boolean
  /**
   * Whether the keys start on the button, so that Enter answers. Not in a dialog with a field, which has them. `cancel`:
   * they start on the one that closes it, where an Enter that was meant for something else must not answer.
   */
  enter?: boolean | 'cancel'
  /** The words of the button that closes it, like "Not now" where the user can do it later as well. */
  cancel?: string
  /**
   * What that button says besides closing it, where it is an answer of its own. Esc only closes. With a promise the dialog
   * stays until it is done, and says what went wrong, as with the other one.
   */
  onCancel?: () => unknown
  /** `false` while there is nothing to do yet, like before a choice was made in it. */
  ready?: boolean
  /**
   * For what is too much to begin with a press that was meant for something else: all that the user reads before it. The
   * button takes none that began in the moment after that came or changed, nor the second of a double click (`useMeant`).
   */
  says?: string
  /** Another answer next to it, like "When they are done", which closes the dialog. */
  other?: { label: string; onClick: () => void }
}) {
  useKeysBack()
  const text = useId()
  const dialog = useRef<HTMLDivElement>(null)
  /** What had the keys when it opened, like the box that somebody writes in while a dialog comes by itself. */
  const [before] = useState(() => document.activeElement)
  // Where nothing in it has the keys, the dialog has them itself, so that none of them reaches what lies behind it. They
  // go back when it closes, unless whoever closed it has given them to something else.
  useEffect(() => {
    if (!dialog.current?.contains(document.activeElement)) dialog.current?.focus()
    return () => {
      if (document.activeElement === document.body && before instanceof HTMLElement) before.focus()
    }
  }, [before])
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const meant = useMeant(says ?? '')
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose()
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [busy, onClose])

  const [doing, setDoing] = useState<'action' | 'cancel'>('action')
  const run = (which: 'action' | 'cancel', work: Promise<unknown>) => {
    setDoing(which)
    setBusy(true)
    setProblem(null)
    work.then(onClose, (error: unknown) => {
      setBusy(false)
      setProblem(messageOf(error))
    })
  }
  const confirm = () => {
    if (!busy) run('action', onConfirm())
  }
  return createPortal(
    <div className={styles.dim} data-dim>
      <div
        ref={dialog}
        className={`${styles.dialog} ${wide ? styles.wide : ''}`}
        role="alertdialog"
        aria-modal
        aria-label={title}
        aria-describedby={text}
        tabIndex={-1}
      >
        <h2 className={styles.title}>{title}</h2>
        <div className={styles.text} id={text}>
          {typeof children === 'function' ? children(confirm) : children}
        </div>
        {problem && <p className={styles.problem}>{problem}</p>}
        <div className={styles.buttons}>
          <Button
            look="ghost"
            disabled={busy}
            onClick={() => {
              const said = onCancel?.()
              if (said instanceof Promise) run('cancel', said)
              else onClose()
            }}
            autoFocus={enter === 'cancel'}
          >
            {busy && doing === 'cancel' ? `${cancel}…` : cancel}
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
          <span ref={says === undefined ? undefined : meant}>
            <Button look={look} disabled={busy || !ready} onClick={confirm} autoFocus={enter === true}>
              {busy && doing === 'action' ? `${action}…` : action}
            </Button>
          </span>
        </div>
      </div>
    </div>,
    document.body,
  )
}
