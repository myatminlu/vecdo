import type { EngineClient } from '@vecdo/client'
import type { Family } from '@vecdo/protocol'
import { type KeyboardEvent, useEffect, useState } from 'react'
import iconClose from '../assets/icon-close-12.svg'
import { Button, Icon, StateMark } from '../parts/parts.tsx'
import { useMeant } from '../parts/useMeant.ts'
import styles from './SigningIn.module.css'
import { codeHelp, type EnterCode, type FailedSignIn, NEEDS, type SignIn, WAITING_HELP } from './sign-ins.ts'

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
  const code = signIn.answer && signIn.answer.by !== 'browser' ? signIn.answer : null
  return (
    <>
      <strong className={styles.strong}>
        {code?.by === 'device' ? (
          'Enter the code below in your browser.'
        ) : (
          <>
            Waiting for {code ? 'the code' : 'your browser'}, <Since at={signIn.since} />.
          </>
        )}
      </strong>{' '}
      {code ? codeHelp(code) : WAITING_HELP}
      {NEEDS[family] && ` ${NEEDS[family]}.`}
    </>
  )
}

/**
 * For an agent that can be signed in with a code too: the way there while its browser does not come back, and then the
 * field for the code of its page, which goes to the agent alone and which this forgets at once, or the code that the
 * agent gave, for that page. `agent`: its name, where the sign-ins of more than one can wait side by side.
 */
export function SignInCode({ client, signIn, agent }: { client: EngineClient; signIn: SignIn; agent?: string }) {
  const { answer, since } = signIn
  // Anew for each sign-in, as what was pasted for the one before is none for this one.
  if (!answer) return null
  if (answer.by === 'device') return <CodeToEnter key={since} client={client} answer={answer} agent={agent} />
  return <CodeOf key={since} client={client} answer={answer} agent={agent} />
}

/** How long something still counts, like "14:32". Not told to who hears the screen, as `Since`. */
export function Left({ until }: { until: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000)
    return () => clearInterval(timer)
  }, [])
  const seconds = Math.max(0, Math.ceil((until - now) / 1_000))
  return (
    <span className={styles.since} aria-hidden>
      Runs out in {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
    </span>
  )
}

/**
 * The code that the agent gave, which the user enters on the page of its maker. The page opens only with a press here,
 * because it covers Vecdo, where the code stands. Vecdo does not hear what the page says, like that the user has not
 * turned such codes on, so what helps then stands here all the time, with the way back to the browser.
 */
function CodeToEnter({
  client,
  answer: { accountId: id, enter },
  agent,
}: {
  client: EngineClient
  answer: NonNullable<SignIn['answer']>
  agent: string | undefined
}) {
  const [had, setHad] = useState(false)
  const [opened, setOpened] = useState(false)
  const [turning, setTurning] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const meant = useMeant(enter?.code ?? '')
  if (enter && !had) setHad(true)
  const failed = (error: unknown) => setProblem(error instanceof Error ? error.message : String(error))
  const openPage = async ({ code }: EnterCode) => {
    setProblem(null)
    try {
      await navigator.clipboard.writeText(code)
    } catch {
      // The user still has the code before them, so the page opens all the same.
      setProblem('Vecdo could not copy the code. Type it on the page as it stands here.')
    }
    await client.request('account.openDevicePage', { id }).then(() => setOpened(true), failed)
  }
  const toBrowser = () => {
    setProblem(null)
    setTurning(true)
    client.request('account.signInByBrowser', { id }).catch((error: unknown) => {
      setTurning(false)
      failed(error)
    })
  }
  return (
    <div ref={meant} className={styles.enter}>
      {enter && !turning ? (
        <>
          <p className={styles.enterLine}>
            <output className={styles.enterCode} aria-label={`Code${agent ? ` of ${agent}` : ''} to enter`}>
              {enter.code}
            </output>
            <Left until={enter.until} />
          </p>
          <p className={styles.enterPage}>{enter.page.replace(/^https:\/\//, '')}</p>
        </>
      ) : (
        <p className={styles.enterPage} role="status">
          {turning
            ? 'Going back to the browser…'
            : had
              ? 'This code has run out. Try again for a new one.'
              : 'Getting a code from OpenAI…'}
        </p>
      )}
      <p className={styles.enterNote}>Never share this code, and never enter one that somebody sent you.</p>
      <p className={styles.enterNote}>
        Does the page say that device codes are off? Turn them on in the security settings of ChatGPT, or ask the admin
        of your workspace, and then enter the code.
      </p>
      <span className={styles.enterButtons}>
        {enter && !turning && (
          <Button onClick={() => void openPage(enter)}>
            {opened ? 'Copy and open it again' : 'Copy code and open the page'}
          </Button>
        )}
        <Button look="secondary" disabled={turning} onClick={toBrowser}>
          Use the browser instead
        </Button>
      </span>
      {problem && (
        <p className={styles.codeProblem} role="alert">
          {problem}
        </p>
      )}
    </div>
  )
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
  const give = () => {
    ask(client.request('account.signInCode', { id, code }))
    setCode('')
  }
  // Enter presses the button, so that it counts as that does: not while it is off, and not in the moment it came.
  const onEnter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    event.preventDefault()
    event.currentTarget.parentElement?.querySelector('button')?.click()
  }
  return (
    <div ref={meant} className={styles.code}>
      {by === 'browser' ? (
        <>
          <p className={styles.text}>
            Does the browser show an error instead of coming back{agent ? ` to ${agent}` : ''}?
          </p>
          <Button look="secondary" disabled={sent} onClick={() => ask(client.request('account.signInByCode', { id }))}>
            {sent ? 'One moment…' : 'Use a code instead'}
          </Button>
        </>
      ) : (
        // No form: in the setup it stands in one, and Chromium tells nobody outside that a form in a form was sent.
        <div className={styles.codeForm}>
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
            onKeyDown={onEnter}
          />
          <Button disabled={sent || !code.trim()} onClick={give}>
            Continue
          </Button>
        </div>
      )}
      {problem && (
        <p className={styles.codeProblem} role="alert">
          {problem}
        </p>
      )}
    </div>
  )
}

/**
 * In the place of `SigningIn` once it did not work: why, and the way on. It stays until the user has read it, wherever in
 * this window they were when it happened.
 */
export function SignInFailed({
  failed,
  family,
  onAgain,
  onClose,
}: {
  failed: FailedSignIn
  family: Family
  onAgain: () => void
  onClose: () => void
}) {
  // A press on Cancel in that moment was meant for the sign-in that still waited.
  const meant = useMeant(String(failed.at))
  return (
    <div className={styles.signingIn}>
      <p className={styles.text} role="alert">
        <StateMark is="failed" label="The sign-in did not work" />
        {failed.why}
      </p>
      <span ref={meant} className={styles.buttons}>
        <Button look="secondary" title={failed.wasIn ? undefined : NEEDS[family]} onClick={onAgain}>
          Try again
        </Button>
        <button type="button" className={styles.close} aria-label="Close" onClick={onClose}>
          <Icon src={iconClose} size={12} />
        </button>
      </span>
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
