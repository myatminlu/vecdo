import type { EngineClient } from '@vecdo/client'
import { type Account, pauseBeforeReset } from '@vecdo/protocol'
import { useEffect, useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { moment } from '../composer/limits.ts'
import { Button, CheckBox } from '../parts/parts.tsx'
import dialog from './AddAccount.module.css'
import styles from './PauseAt.module.css'
import { fieldsOf, type PauseDraft, pauseDraft, pauseOfDraft, resetNote } from './plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * "Pause Saya at a date and time", as the owner decided on 2026-12-19: by default 15 minutes before its week starts
 * again, so that the rest of this week is used and nothing of the next, with what happens to the agents that work on it.
 */
export function PauseAt({
  client,
  account,
  working,
  moves,
  now,
  onClose,
}: {
  client: EngineClient
  account: Account
  /** How many tasks the account works on now. */
  working: number
  /** Whether tasks go on with another account by themselves (`Settings.autoSwitch`). */
  moves: boolean
  now: number
  onClose: () => void
}) {
  const [draft, setDraft] = useState(() => pauseDraft(account, now))
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const id = useId()
  useEffect(() => {
    const key = (event: KeyboardEvent) => event.key === 'Escape' && !busy && onClose()
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [busy, onClose])

  const change = (next: Partial<PauseDraft>) => {
    setProblem(null)
    setDraft({ ...draft, ...next })
  }
  const before = pauseBeforeReset(account, now)
  // The fields say the time of the choice, also when the reset moves while the dialog is open.
  const at = draft.when === 'now' ? now : draft.when === 'reset' ? before?.from : undefined
  const fields = at === undefined ? draft : fieldsOf(at)
  const chosen = pauseOfDraft(draft, account, now)
  const wrong = 'problem' in chosen ? chosen.problem : ''
  const stop = draft.stop ?? draft.when !== 'now'
  const reset = resetNote(draft, account, now)
  const title = `Pause ${account.label} at a date and time`

  const pause = () => {
    // The time now is the one of the click, not of when it was drawn.
    const asked = pauseOfDraft(draft, account)
    if ('problem' in asked) return setProblem(asked.problem)
    setBusy(true)
    setProblem(null)
    client.request('account.pause', { id: account.id, pause: asked.pause }).then(onClose, (error: unknown) => {
      setBusy(false)
      setProblem(messageOf(error))
    })
  }

  const choice = (when: PauseDraft['when'], words: string, disabled = false) => (
    <label
      className={styles.choice}
      title={disabled ? 'Its CLI has not said when its week starts again, or that is too soon' : undefined}
    >
      <input
        type="radio"
        name={`${id}-when`}
        checked={draft.when === when}
        disabled={disabled}
        onChange={() => change({ when, ...fields })}
      />
      {words}
    </label>
  )
  return createPortal(
    <div className={dialog.dim} data-dim>
      <form
        className={`${dialog.dialog} ${styles.dialog}`}
        role="dialog"
        aria-modal
        aria-label={title}
        onSubmit={(event) => {
          event.preventDefault()
          pause()
        }}
      >
        <h2 className={`${dialog.title} ${styles.title}`}>{title}</h2>
        <div className={styles.choices} role="radiogroup" aria-label="When">
          {account.kind === 'login' &&
            choice(
              'reset',
              `15 min before this week resets${before ? ` · ${moment(before.from, now)}` : ''}`,
              before === null,
            )}
          {choice('now', 'Now')}
          {choice('other', 'Another time…')}
        </div>
        <div className={styles.times}>
          <input
            type="date"
            className={styles.field}
            aria-label="The day from which it is paused"
            value={fields.day}
            onChange={(event) => change({ when: 'other', ...fields, day: event.target.value })}
          />
          <input
            type="time"
            className={styles.field}
            aria-label="The time from which it is paused"
            value={fields.time}
            onChange={(event) => change({ when: 'other', ...fields, time: event.target.value })}
          />
          {reset && <span className={reset.late ? styles.late : styles.reset}>{reset.text}</span>}
        </div>
        <label className={styles.stop} htmlFor={id}>
          <CheckBox id={id} checked={stop} onChange={(checked) => change({ stop: checked })} />
          <span>
            {`Stop the agents that work on it ${draft.when === 'now' ? 'now' : 'then'} (${working} now). `}
            {!stop
              ? 'They finish what they work on.'
              : moves
                ? 'They stop at a safe point, and their tasks go on with another account that has something left.'
                : 'They stop at a safe point, and their tasks wait for Continue, because going on with another account is off.'}
          </span>
        </label>
        <p className={styles.means}>
          Paused: Vecdo does not choose it by itself, with no automatic switch, follow-up or automation. You can still
          choose it yourself for a task.
        </p>
        {(problem || wrong) && (
          <p className={styles.problem} role="alert">
            {problem || wrong}
          </p>
        )}
        <div className={styles.buttons}>
          <Button look="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || 'problem' in chosen} autoFocus>
            {busy ? 'Pausing…' : draft.when === 'now' ? 'Pause now' : 'Pause then'}
          </Button>
        </div>
      </form>
    </div>,
    document.body,
  )
}
