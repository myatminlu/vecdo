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
  const shared = sharedLogins(accounts)
  const [busy, setBusy] = useState<string | null>(null)
  const [done, setDone] = useState<string[]>([])
  const [problem, setProblem] = useState<string | null>(null)
  const left = shared.filter(({ id }) => !done.includes(id))

  const keep = async () => {
    setProblem(null)
    for (const account of left) {
      setBusy(account.id)
      try {
        await client.request('account.separate', { id: account.id })
        setDone((now) => [...now, account.id])
      } catch (error) {
        setProblem(`${account.label}: ${messageOf(error)}`)
        setBusy(null)
        return
      }
    }
    setBusy(null)
    onClose()
  }

  return createPortal(
    <div className={dialog.dim} data-dim>
      <div className={dialog.dialog} data-dialog role="dialog" aria-modal aria-label="Keep your accounts as they are">
        <h2 className={dialog.title}>Keep your accounts as they are</h2>
        <p className={styles.text}>
          These accounts use the login of the{' '}
          {[...new Set(shared.map(({ family }) => AGENT_NAMES[family]))].join(' and ')} in your terminal, so they change
          whenever you sign in with another account there. Vecdo gives each a folder of its own, and then nothing in the
          terminal changes them.
        </p>
        <ul className={styles.list}>
          {shared.map((account) => (
            <li key={account.id} className={styles.row}>
              <Tile name={account.label} family={account.family} />
              <span className={styles.name}>{account.label}</span>
              <span className={styles.email}>{account.email ?? account.info?.email ?? ''}</span>
              <span className={styles.state}>
                {done.includes(account.id) ? 'Done' : busy === account.id ? 'Sign in in the browser…' : ''}
              </span>
            </li>
          ))}
        </ul>
        <p className={styles.note}>
          Your browser opens once for each. Sign in there as the same account; Vecdo never sees your password.
        </p>
        {problem && <p className={dialog.problem}>{problem}</p>}
        <div className={dialog.buttons}>
          <span className={dialog.note} />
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
          <Button disabled={busy !== null || left.length === 0} onClick={() => void keep()}>
            {busy ? 'Signing in…' : problem ? 'Try again' : 'Keep them'}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
