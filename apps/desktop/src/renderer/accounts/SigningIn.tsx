import type { Family } from '@vecdo/protocol'
import { useEffect, useState } from 'react'
import { Button } from '../parts/parts.tsx'
import { useMeant } from '../parts/useMeant.ts'
import styles from './SigningIn.module.css'
import { NEEDS, type SignIn, WAITING_HELP } from './sign-ins.ts'

/** Since when something runs, like "0:42", which shows that it is alive. Not told to who hears the screen: it never ends. */
export function Since({ at }: { at: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000)
    return () => clearInterval(timer)
  }, [])
  const seconds = Math.max(0, Math.floor((now - at) / 1_000))
  return (
    <span className={styles.since} aria-hidden>
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
    </span>
  )
}

/**
 * "Sign in", and in its place while it waits for the browser a new page, or no more waiting. A press only counts for what
 * stood there when it began: the second one of a double click neither cancels what the first began nor begins it again.
 */
export function SignInButtons({
  signIn,
  onSignIn,
  onCancel,
}: {
  signIn: SignIn | undefined
  onSignIn: () => void
  onCancel: () => void
}) {
  const meant = useMeant(String(signIn?.since ?? ''))
  return (
    <span ref={meant} className={styles.buttons}>
      <Button key={signIn ? 'again' : 'first'} look="secondary" onClick={onSignIn}>
        {signIn ? 'Try again' : 'Sign in'}
      </Button>
      {signIn && (
        <Button look="secondary" onClick={onCancel}>
          Cancel
        </Button>
      )}
    </span>
  )
}

/** That Vecdo waits, what to do when the browser says no, and what the account has to be. */
export function WaitingText({ signIn, family }: { signIn: SignIn; family: Family }) {
  return (
    <>
      <strong className={styles.strong}>
        Waiting for your browser, <Since at={signIn.since} />.
      </strong>{' '}
      {WAITING_HELP}
      {NEEDS[family] && ` ${NEEDS[family]}.`}
    </>
  )
}

/** Below an account that signs in: that Vecdo waits, what to do when the browser says no, and the way out. */
export function SigningIn({
  signIn,
  family,
  onAgain,
  onCancel,
}: {
  signIn: SignIn
  family: Family
  onAgain: () => void
  onCancel: () => void
}) {
  return (
    <div className={styles.signingIn}>
      <p className={styles.text}>
        <WaitingText signIn={signIn} family={family} />
      </p>
      <SignInButtons signIn={signIn} onSignIn={onAgain} onCancel={onCancel} />
    </div>
  )
}
