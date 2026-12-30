import type { EngineClient } from '@vecdo/client'
import { type Account, AGENT_NAMES } from '@vecdo/protocol'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Button, Tile } from '../parts/parts.tsx'
import dialog from './AddAccount.module.css'
import styles from './KeepAccounts.module.css'
import { isShared, sharedLogins } from './plan.ts'
import { SignInButtons, SignInCode, WaitingText } from './SigningIn.tsx'
import { cancelSignIn, signInTo, useSignIns } from './sign-ins.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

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
  /** The one that signs in now. Its browser may never come back, so the user can cancel it, or close the dialog. */
  const signIn = useSignIns(client).find(
    ({ id, method }) => method === 'account.separate' && shown.some((account) => account.id === id),
  )
  const signingIn = shown.find(({ id }) => id === signIn?.id)
  const [problem, setProblem] = useState<string | null>(null)
  /** Who each one is after its own sign-in, by id, also after one that began on another page. */
  const [kept, setKept] = useState<Record<string, string>>({})
  const own = accounts.filter((account) => shown.some(({ id }) => id === account.id) && !isShared(account))
  const done = { ...Object.fromEntries(own.map(({ id, info }) => [id, info?.email ?? ''])), ...kept }
  const left = shown.filter(({ id }) => !(id in done))

  /** One account: its own folder, and a sign-in there. `false` when it did not work, or was cancelled. */
  const keepOne = async (account: Account): Promise<boolean> => {
    setProblem(null)
    try {
      const signedIn = await signInTo(client, account.id, 'account.separate')
      if (!signedIn) return false
      setKept((now) => ({ ...now, [account.id]: signedIn.info?.email ?? '' }))
      return true
    } catch (error) {
      setProblem(`${account.label}: ${messageOf(error)}`)
      return false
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
          These accounts use the sign-in of {[...new Set(shown.map(({ family }) => AGENT_NAMES[family]))].join(' and ')}{' '}
          in your terminal, so they change whenever you sign in with another account there. Keep each with a folder of
          its own, one at a time or all at once, and then nothing in the terminal changes them.
        </p>
        <ul className={styles.list}>
          {shown.map((account) => {
            const email = done[account.id]
            return (
              <li key={account.id} className={styles.row}>
                <Tile name={account.label} family={account.family} />
                <span className={styles.name}>{account.label}</span>
                <span className={styles.email}>
                  {email !== undefined
                    ? email
                    : account.info?.email
                      ? `Now ${account.info.email}`
                      : 'Not signed in now'}
                </span>
                {email !== undefined ? (
                  <span className={styles.state}>Kept</span>
                ) : signIn?.id === account.id ? (
                  <SignInButtons
                    signIn={signIn}
                    onSignIn={() => void keepOne(account)}
                    onCancel={() => cancelSignIn(client, account.id)}
                  />
                ) : (
                  <Button look="secondary" disabled={signIn !== undefined} onClick={() => void keepOne(account)}>
                    Keep
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
        <p className={styles.note}>
          {signIn && signingIn ? (
            <WaitingText signIn={signIn} family={signingIn.family} />
          ) : (
            'Your browser opens once for each. Sign in there as the account it should be; Vecdo never sees your password.'
          )}
        </p>
        {signIn && signingIn && <SignInCode client={client} signIn={signIn} />}
        {problem && <p className={dialog.problem}>{problem}</p>}
        <div className={dialog.buttons}>
          <span className={dialog.note} />
          {left.length > 0 && (
            <Button
              look="secondary"
              onClick={() => {
                if (signIn) cancelSignIn(client, signIn.id)
                onClose()
              }}
            >
              Cancel
            </Button>
          )}
          {left.length === 0 ? (
            <Button onClick={onClose}>Done</Button>
          ) : (
            <Button disabled={signIn !== undefined} onClick={() => void keepAll()}>
              {left.length === shown.length ? 'Keep all' : `Keep the other ${left.length}`}
            </Button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
