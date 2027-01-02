import { type Account, AGENT_NAMES, type McpLogin, type McpServer } from '@vecdo/protocol'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import iconReload from '../assets/icon-reload.svg'
import { Button, Dot, Icon, Tile } from '../parts/parts.tsx'
import type { EngineState } from '../state/engine-state.ts'
import styles from './DirectLogins.module.css'
import { missingLogins, signInProblem, signInText } from './plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** The name of a server at the start of a sentence, like "Figma". */
const capital = (name: string) => name.charAt(0).toUpperCase() + name.slice(1)

/**
 * A server that lets only certain apps sign in, like Figma: Claude Code and Codex connect to it themselves, so each login
 * signs in to it by itself. Each login with what its CLI says of its sign-in, a sign-in for one, and one for all that are
 * missing, one after the other. Asks the CLIs when it opens and nobody has asked them yet.
 */
export function DirectLogins({
  state,
  server,
  accounts,
  onProblem,
  children,
}: {
  state: EngineState
  server: McpServer
  accounts: Account[]
  onProblem: (problem: string | null) => void
  /** At the end of its buttons, like removing the server. */
  children?: ReactNode
}) {
  const { client } = state
  const [checking, setChecking] = useState(false)
  /** The logins that the dialog signs in, as they were missing when it opened. */
  const [signing, setSigning] = useState<string[] | null>(null)
  const check = () => {
    setChecking(true)
    client
      .request('mcp.check', { id: server.id })
      .catch((error: unknown) => onProblem(messageOf(error)))
      .finally(() => setChecking(false))
  }
  // Once, when the row opens and some logins were not asked yet, like after a restart of the engine.
  const asked = useRef(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when it opens
  useEffect(() => {
    if (asked.current || !server.logins.some(({ state }) => state === 'unknown')) return
    asked.current = true
    check()
  }, [])

  const missing = missingLogins(server.logins)
  const signIn = (accountId?: string) =>
    client
      .request('mcp.login', { id: server.id, ...(accountId ? { accountId } : {}) })
      .catch((error: unknown) => onProblem(messageOf(error)))
  const busy = signing !== null || server.logins.some(({ state }) => state === 'signingIn')
  return (
    <>
      <p className={styles.explain}>
        {capital(server.name)} lets only certain apps sign in, so Claude Code and Codex connect to it themselves, and
        each account signs in to it by itself. Vecdo never sees those sign-ins. Its tools that may change a file ask you
        first, but not where full permission is on.
      </p>
      {server.logins.map((login) => (
        <LoginRow
          key={login.accountId}
          login={login}
          account={accounts.find(({ id }) => id === login.accountId)}
          server={server.name}
          disabled={busy}
          onSignIn={() => void signIn(login.accountId)}
          onSkip={() => void client.request('mcp.stopLogin', { id: server.id, all: false })}
        />
      ))}
      <div className={styles.buttons}>
        {missing.length > 0 && (
          <Button disabled={busy} onClick={() => setSigning(missing.map(({ accountId }) => accountId))}>
            {missing.length === 1 ? 'Sign in the missing one' : `Sign in the ${missing.length} missing`}
          </Button>
        )}
        <Button look="ghost" disabled={checking || busy} onClick={check}>
          <span className={styles.withIcon}>
            <Icon src={iconReload} size={14} />
            {checking ? 'Checking…' : 'Check again'}
          </span>
        </Button>
        <span className={styles.space} />
        {children}
      </div>
      {signing && (
        <SignInDialog
          state={state}
          server={server}
          accounts={accounts}
          logins={signing}
          onClose={() => setSigning(null)}
        />
      )}
    </>
  )
}

/** One login, as its CLI says, and its own sign-in. */
function LoginRow({
  login,
  account,
  server,
  disabled,
  onSignIn,
  onSkip,
}: {
  login: McpLogin
  account: Account | undefined
  server: string
  disabled: boolean
  onSignIn: () => void
  onSkip: () => void
}) {
  if (!account) return null
  const tone =
    login.state === 'signedIn'
      ? 'var(--status-done)'
      : login.state === 'signedOut'
        ? 'var(--status-waiting)'
        : login.state === 'signingIn'
          ? 'var(--status-running)'
          : null
  const problem = signInProblem(login, AGENT_NAMES[account.family])
  return (
    <div className={styles.login}>
      <span className={styles.who}>
        <Tile name={account.label} family={account.family} />
        <span className={styles.name}>{account.label}</span>
        <span className={styles.cli}>{AGENT_NAMES[account.family]}</span>
      </span>
      <span className={login.state === 'unsupported' ? styles.stateQuiet : styles.state}>
        {tone ? <Dot colour={tone} size={7} /> : <span className={styles.ring} />}
        {signInText(login, server)}
      </span>
      <span className={styles.action}>
        {login.state === 'signingIn' ? (
          <Button look="ghost" onClick={onSkip}>
            Skip
          </Button>
        ) : login.state === 'signedOut' || login.state === 'unknown' ? (
          <Button look="secondary" disabled={disabled} onClick={onSignIn}>
            Sign in
          </Button>
        ) : null}
      </span>
      {problem && <p className={styles.loginProblem}>{problem}</p>}
    </div>
  )
}

/**
 * Signs in the logins that are missing, one after the other, and says for which one the browser shows the server now.
 * Each CLI opens the page itself; when one is done, the next one starts by itself.
 */
function SignInDialog({
  state,
  server,
  accounts,
  logins,
  onClose,
}: {
  state: EngineState
  server: McpServer
  accounts: Account[]
  /** The logins to sign in, in this order. */
  logins: string[]
  onClose: () => void
}) {
  const { client } = state
  const [done, setDone] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  // Once, also when React runs the effects of a new dialog twice while developing.
  const started = useRef(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when it opens
  useEffect(() => {
    if (started.current) return
    started.current = true
    client
      .request('mcp.login', { id: server.id })
      .catch((error: unknown) => setProblem(messageOf(error)))
      .finally(() => setDone(true))
  }, [])
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && done) onClose()
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [done, onClose])

  const steps = logins.flatMap((id) => {
    const account = accounts.find((each) => each.id === id)
    const login = server.logins.find(({ accountId }) => accountId === id)
    return account && login ? [{ account, login }] : []
  })
  const now = steps.findIndex(({ login }) => login.state === 'signingIn')
  const signedIn = steps.filter(({ login }) => login.state === 'signedIn').length
  return createPortal(
    <div className={styles.dim} data-dim>
      <div className={styles.dialog} role="dialog" aria-modal aria-label={`Sign in to ${server.name}`}>
        <div className={styles.head}>
          <h2 className={styles.title}>Sign in to {capital(server.name)}</h2>
          <span className={styles.count}>
            {done ? `${signedIn} of ${steps.length} signed in` : `${Math.max(now, 0) + 1} of ${steps.length}`}
          </span>
        </div>
        <p className={styles.text}>
          Each account signs in to {capital(server.name)} by itself, so it asks once for each. Your browser opens it for
          one account after the other: choose Allow access there. The next one starts by itself. In{' '}
          {capital(server.name)}, use the account that has your files.
        </p>
        <div className={styles.steps}>
          {steps.map(({ account, login }, index) => {
            const current = login.state === 'signingIn'
            const after = !done && now !== -1 && index > now
            return (
              <div key={account.id} className={current ? styles.stepNow : styles.step}>
                <span
                  className={
                    login.state === 'signedIn' ? styles.markDone : current ? styles.markNow : styles.markWaiting
                  }
                />
                <Tile name={account.label} family={account.family} />
                <span className={styles.stepText}>
                  <span className={styles.name}>
                    {account.label} <span className={styles.cli}>· {AGENT_NAMES[account.family]}</span>
                  </span>
                  <span className={styles.stepDetail}>
                    {current
                      ? `Your browser shows ${capital(server.name)}: choose Allow access`
                      : login.state === 'signedIn'
                        ? 'Signed in'
                        : after
                          ? 'Next'
                          : (signInProblem(login, AGENT_NAMES[account.family]) ??
                            (done || login.checkedAt !== null ? 'Not signed in' : 'Waiting'))}
                  </span>
                </span>
                {current && (
                  <Button
                    look="secondary"
                    onClick={() => void client.request('mcp.stopLogin', { id: server.id, all: false })}
                  >
                    Skip
                  </Button>
                )}
              </div>
            )
          })}
        </div>
        {problem && <p className={styles.problem}>{problem}</p>}
        <div className={styles.foot}>
          <span className={styles.note}>
            Vecdo only waits for each CLI. The sign-in stays in Claude Code and Codex.
          </span>
          {done ? (
            <Button onClick={onClose} autoFocus>
              Done
            </Button>
          ) : (
            <Button look="secondary" onClick={() => void client.request('mcp.stopLogin', { id: server.id, all: true })}>
              Stop
            </Button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
