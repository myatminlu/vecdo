import type { EngineClient } from '@vecdo/client'
import { type Account, pauseBeforeReset } from '@vecdo/protocol'
import { type ReactNode, useEffect, useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { moment } from '../composer/limits.ts'
import { Button, Toggle } from '../parts/parts.tsx'
import dialog from './AddAccount.module.css'
import styles from './PauseAt.module.css'
import { type PauseDraft, pauseDraft, pauseOfDraft, resetWords, stopsAgents, tasksWords } from './plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * "Pause Saya", as the owner chose on 2026-12-19: 15 minutes before its week starts again, so that the rest of this week
 * is used and nothing of the next, now, or at a date and time, and whether the agents that work on it stop then.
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
  /** Whether its tasks go on with another account by themselves (`goOnWithout`). */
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
  const { pause, passed } = pauseOfDraft(draft, account, now)
  const stops = stopsAgents(draft)

  const save = () => {
    // The time now is the one of the click, not of when it was drawn.
    const asked = pauseOfDraft(draft, account).pause
    if (!asked) return setProblem('That time has passed. Choose a later one.')
    setBusy(true)
    setProblem(null)
    client.request('account.pause', { id: account.id, pause: asked }).then(onClose, (error: unknown) => {
      setBusy(false)
      setProblem(messageOf(error))
    })
  }

  const option = (
    when: PauseDraft['when'],
    name: string,
    { words, at, disabled = false, more }: { words?: string; at?: string; disabled?: boolean; more?: ReactNode } = {},
  ) => (
    <div className={styles.option}>
      <label className={styles.choice} data-disabled={disabled || undefined}>
        <input
          type="radio"
          name={`${id}-when`}
          checked={draft.when === when}
          disabled={disabled}
          // biome-ignore lint/a11y/noAutofocus: the dialog opened on purpose, and the arrow keys choose at once
          autoFocus={draft.when === when}
          onChange={() => change({ when, stop: null })}
        />
        <span className={styles.words}>
          <span className={styles.what}>{name}</span>
          {words && <span className={styles.detail}>{words}</span>}
        </span>
        {at && <span className={styles.at}>{at}</span>}
      </label>
      {more}
    </div>
  )
  const fields = draft.when === 'other' && (
    <div className={styles.more}>
      <div className={styles.fields}>
        <input
          type="date"
          className={styles.field}
          aria-label="The date from which it is paused"
          aria-invalid={passed || undefined}
          aria-describedby={passed ? `${id}-passed` : undefined}
          value={draft.day}
          onChange={(event) => change({ day: event.target.value })}
        />
        <input
          type="time"
          className={styles.field}
          aria-label="The time from which it is paused"
          aria-invalid={passed || undefined}
          aria-describedby={passed ? `${id}-passed` : undefined}
          value={draft.time}
          onChange={(event) => change({ time: event.target.value })}
        />
      </div>
      {passed && (
        <p id={`${id}-passed`} className={styles.passed} role="alert">
          This time has passed. Choose a later one.
        </p>
      )}
    </div>
  )
  return createPortal(
    <div className={dialog.dim} data-dim>
      <form
        className={`${dialog.dialog} ${styles.dialog}`}
        role="dialog"
        aria-modal
        aria-labelledby={`${id}-title`}
        onSubmit={(event) => {
          event.preventDefault()
          if (pause && !busy) save()
        }}
      >
        <h2 id={`${id}-title`} className={`${dialog.title} ${styles.title}`}>{`Pause ${account.label}`}</h2>
        <div className={styles.box} role="radiogroup" aria-label="When">
          {account.kind === 'login' &&
            option('reset', 'Before this week resets', {
              words: resetWords(account, now),
              disabled: before === null,
              ...(before ? { at: moment(before.from, now) } : {}),
            })}
          {option('now', 'Now')}
          {option('other', 'At a date and time', { more: fields })}
        </div>
        <div className={`${styles.box} ${styles.stop}`}>
          <div className={styles.words}>
            <span className={styles.what}>Stop its agents</span>
            <span className={styles.detail} aria-live="polite">
              {tasksWords(working, stops, moves)}
            </span>
          </div>
          <Toggle on={stops} label="Stop its agents" onChange={(stop) => change({ stop })} />
        </div>
        {problem && (
          <p className={styles.problem} role="alert">
            {problem}
          </p>
        )}
        <div className={styles.foot}>
          <p className={styles.means}>
            While it is paused,
            <br />
            only you can choose it.
          </p>
          <Button look="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || !pause}>
            {busy
              ? 'Pausing…'
              : !pause
                ? 'Pause'
                : draft.when === 'now'
                  ? 'Pause now'
                  : `Pause ${moment(pause.from, now)}`}
          </Button>
        </div>
      </form>
    </div>,
    document.body,
  )
}
