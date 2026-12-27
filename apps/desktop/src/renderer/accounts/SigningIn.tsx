import type { EngineClient } from '@vecdo/client'
import type { Family } from '@vecdo/protocol'
import { type FormEvent, useEffect, useState } from 'react'
import { Button } from '../parts/parts.tsx'
import { useMeant } from '../parts/useMeant.ts'
import styles from './SigningIn.module.css'
import { codeHelp, NEEDS, type SignIn, WAITING_HELP } from './sign-ins.ts'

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
  const code = signIn.answer?.by === 'code' && signIn.answer
  return (
    <>
      <strong className={styles.strong}>
        Waiting for {code ? 'the code' : 'your browser'}, <Since at={signIn.since} />.
      </strong>{' '}
      {code ? codeHelp(code) : WAITING_HELP}
      {NEEDS[family] && ` ${NEEDS[family]}.`}
    </>
  )
}

/**
 * For an agent that takes a code of its sign-in page too: the way there while its browser does not come back, and then the
 * field for the code. It goes to the agent alone, and this forgets it at once. `agent`: its name, where the sign-ins of
 * more than one can wait side by side.
 */
export function SignInCode({ client, signIn, agent }: { client: EngineClient; signIn: SignIn; agent?: string }) {
  const { answer, since } = signIn
  // Anew for each sign-in, as what was pasted for the one before is none for this one.
  return answer ? <CodeOf key={since} client={client} answer={answer} agent={agent} /> : null
}

function CodeOf({
  client,
  answer,
  agent,
}: {
  client: EngineClient
  answer: NonNullable<SignIn['answer']>
  agent: string | undefined
}) {
  const { accountId: id, by } = answer
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const meant = useMeant(by)
  const ask = (request: Promise<unknown>) => {
    setProblem(null)
    setSent(true)
    request
      .catch((error: unknown) => {
        setProblem(error instanceof Error ? error.message : String(error))
        setSent(false)
      })
      .finally(() => by === 'browser' && setSent(false))
  }
  const give = (event: FormEvent) => {
    event.preventDefault()
    if (sent || !code.trim()) return
    ask(client.request('account.signInCode', { id, code }))
    setCode('')
  }
  return (
    <div ref={meant} className={styles.code}>
      {by === 'browser' ? (
        <>
          <p className={styles.text}>
            Does the browser show an error instead of coming back{agent ? ` to ${agent}` : ''}?
          </p>
          <Button look="secondary" disabled={sent} onClick={() => ask(client.request('account.signInByCode', { id }))}>
            Use a code instead
          </Button>
        </>
      ) : (
        <form className={styles.codeForm} onSubmit={give}>
          <input
            className={styles.codeInput}
            value={code}
            maxLength={4096}
            placeholder={sent ? 'Checking the code…' : 'Paste the code'}
            aria-label={`Code of the sign-in page${agent ? ` of ${agent}` : ''}`}
            autoComplete="off"
            spellCheck={false}
            disabled={sent}
            onChange={(event) => setCode(event.target.value)}
          />
          <Button type="submit" disabled={sent || !code.trim()}>
            Continue
          </Button>
        </form>
      )}
      {problem && (
        <p className={styles.codeProblem} role="alert">
          {problem}
        </p>
      )}
    </div>
  )
}

/** Below an account that signs in: that Vecdo waits, what to do when the browser says no, and the way out. */
export function SigningIn({
  client,
  signIn,
  family,
  onAgain,
  onCancel,
}: {
  client: EngineClient
  signIn: SignIn
  family: Family
  onAgain: () => void
  onCancel: () => void
}) {
  return (
    <>
      <div className={styles.signingIn}>
        <p className={styles.text}>
          <WaitingText signIn={signIn} family={family} />
        </p>
        <SignInButtons signIn={signIn} onSignIn={onAgain} onCancel={onCancel} />
      </div>
      <SignInCode client={client} signIn={signIn} />
    </>
  )
}
