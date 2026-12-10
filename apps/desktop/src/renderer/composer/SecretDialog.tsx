import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import dialog from '../accounts/AddAccount.module.css'
import iconHide from '../assets/icon-hide.svg'
import iconShow from '../assets/icon-show.svg'
import { Button, Icon } from '../parts/parts.tsx'
import styles from './SecretDialog.module.css'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * Gives the task a password, a key or a token, as the owner decided on 2026-12-10: from "Add a secret…" in +, from ⌥⌘V
 * with what was copied, or from a paste that looks like one. The value goes to the engine only, into a file of the task
 * that its agent reads; the message gets a chip with its name.
 */
export function SecretDialog({
  name: named,
  value: given,
  onAdd,
  onClose,
}: {
  name: string
  value: string
  onAdd: (name: string, value: string) => Promise<void>
  onClose: () => void
}) {
  const [name, setName] = useState(named)
  const [value, setValue] = useState(given)
  const [shown, setShown] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      onClose()
    }
    document.addEventListener('keydown', onEscape)
    return () => document.removeEventListener('keydown', onEscape)
  }, [onClose])

  const add = async () => {
    if (!name.trim() || !value || busy) return
    setBusy(true)
    setProblem(null)
    try {
      await onAdd(name.trim(), value)
    } catch (error) {
      setProblem(messageOf(error))
      setBusy(false)
    }
  }
  const enter = (event: { key: string }) => event.key === 'Enter' && void add()

  return createPortal(
    <div className={dialog.dim} data-dim>
      <div className={dialog.dialog} data-dialog role="dialog" aria-modal aria-label="Add a secret">
        <h2 className={dialog.title}>Add a secret</h2>
        <label className={dialog.field}>
          <span className={dialog.label}>Name</span>
          <span className={dialog.input}>
            <input
              className={dialog.value}
              value={name}
              placeholder="stripe-test-key"
              // biome-ignore lint/a11y/noAutofocus: the name is what the dialog asks first, unless it is given
              autoFocus={!named}
              spellCheck={false}
              autoComplete="off"
              onChange={(event) => setName(event.target.value)}
              onKeyDown={enter}
            />
          </span>
        </label>
        <label className={dialog.field}>
          <span className={dialog.label}>Value</span>
          <span className={dialog.input}>
            <input
              className={`${dialog.value} ${styles.value}`}
              type={shown ? 'text' : 'password'}
              value={value}
              // biome-ignore lint/a11y/noAutofocus: with a name given, the value is what is left
              autoFocus={Boolean(named)}
              spellCheck={false}
              autoComplete="off"
              onChange={(event) => setValue(event.target.value)}
              onKeyDown={enter}
            />
            <button
              type="button"
              className={styles.eye}
              aria-label={shown ? 'Hide the value' : 'Show the value'}
              aria-pressed={shown}
              onClick={() => setShown(!shown)}
            >
              <Icon src={shown ? iconHide : iconShow} size={14} />
            </button>
          </span>
        </label>
        <p className={styles.help}>
          Only the agent of this task reads it, from a file of the task. It never goes into the chat, the database or
          git, and it goes away with the task.
        </p>
        {problem && (
          <p className={dialog.problem} role="alert">
            {problem}
          </p>
        )}
        <div className={dialog.buttons}>
          <span className={dialog.note} />
          <Button look="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!name.trim() || !value || busy} onClick={() => void add()}>
            {busy ? 'Adding…' : 'Add secret'}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
