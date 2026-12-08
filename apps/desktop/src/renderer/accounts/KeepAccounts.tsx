import type { EngineClient } from '@vecdo/client'
import { type Account, AGENT_NAMES } from '@vecdo/protocol'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Button, Tile } from '../parts/parts.tsx'
import dialog from './AddAccount.module.css'
import styles from './KeepAccounts.module.css'
import { sharedLogins } from './plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Where "Later" is kept: the dialog comes again after a while. */
const LATER_KEY = 'vecdo.keepAccounts.later'
const LATER_MS = 3 * 24 * 60 * 60_000

/** Whether the dialog may show now, after the user said "Later". */
export const keepAccountsDue = (now = Date.now()) => now - Number(localStorage.getItem(LATER_KEY) ?? 0) > LATER_MS

/**
 * Accounts of Vecdo that share the folder of the terminal's CLI change whenever the terminal signs in with another
 * login. Vecdo gives each a folder of its own, one after the other, so that they stay as they are whatever the terminal
 * does. The CLI signs in there in the browser, which Vecdo cannot do for the user: it never sees a password or token.
 */
export function KeepAccounts({
  client,
  accounts,
  onClose,
}: {
  client: EngineClient
  accounts: Account[]
  onClose: () => void
}) {
  // The ones that were shared when it opened, also after they got their own folder, to say so.
  const [shown] = useState(() => sharedLogins(accounts))
  const [busy, setBusy] = useState<string | null>(null)
  /** Who each one is after its own sign-in, by id. */
  const [done, setDone] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const left = shown.filter(({ id }) => !(id in done))

  /** One account: its own folder, and a sign-in there. `false` when it did not work. */
  const keepOne = async (account: Account): Promise<boolean> => {
    setProblem(null)
    setBusy(account.id)
    try {
      const kept = await client.request('account.separate', { id: account.id })
      setDone((now) => ({ ...now, [account.id]: kept.info?.email ?? '' }))
      return true
    } catch (error) {
      setProblem(`${account.label}: ${messageOf(error)}`)
      return false
    } finally {
      setBusy(null)
    }
  }

  const keepAll = async () => {
    for (const account of left) if (!(await keepOne(account))) return
    onClose()
  }

  return createPortal(
    <div className={dialog.dim} data-dim>
      <div className={dialog.dialog} data-dialog role="dialog" aria-modal aria-label="Keep your accounts as they are">
        <h2 className={dialog.title}>Keep your accounts as they are</h2>
        <p className={styles.text}>
          These accounts use the login of {[...new Set(shown.map(({ family }) => AGENT_NAMES[family]))].join(' and ')}{' '}
          in your terminal, so they change whenever you sign in with another account there. Keep each with a folder of
          its own, one at a time or all at once, and then nothing in the terminal changes them.
        </p>
        <ul className={styles.list}>
          {shown.map((account) => {
            const kept = done[account.id]
            return (
              <li key={account.id} className={styles.row}>
                <Tile name={account.label} family={account.family} />
                <span className={styles.name}>{account.label}</span>
                <span className={styles.email}>
                  {kept !== undefined
                    ? kept
                    : account.info?.email
                      ? `The terminal is ${account.info.email} now`
                      : 'The terminal is not signed in'}
                </span>
                {kept !== undefined ? (
                  <span className={styles.state}>Kept</span>
                ) : busy === account.id ? (
                  <span className={styles.state}>Sign in in the browser…</span>
                ) : (
                  <Button look="secondary" disabled={busy !== null} onClick={() => void keepOne(account)}>
                    Keep
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
        <p className={styles.note}>
          Your browser opens once for each. Sign in there as the account it should be; Vecdo never sees your password.
        </p>
        {problem && <p className={dialog.problem}>{problem}</p>}
        <div className={dialog.buttons}>
          <span className={dialog.note} />
          {left.length > 0 && (
            <Button
              look="secondary"
              disabled={busy !== null}
              onClick={() => {
                localStorage.setItem(LATER_KEY, String(Date.now()))
                onClose()
              }}
            >
              Later
            </Button>
          )}
          {left.length === 0 ? (
            <Button onClick={onClose}>Done</Button>
          ) : (
            <Button disabled={busy !== null} onClick={() => void keepAll()}>
              {left.length === shown.length ? 'Keep all' : `Keep the other ${left.length}`}
            </Button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
