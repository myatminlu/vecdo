import { type Account, AGENT_NAMES, type Family, type McpServer } from '@vecdo/protocol'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import choiceAntigravity from '../assets/choice-antigravity.svg'
import choiceClaude from '../assets/choice-claude.svg'
import choiceCodex from '../assets/choice-codex.svg'
import choiceKey from '../assets/choice-key.svg'
import iconDone from '../assets/icon-done-12.svg'
import { Button, Dot, Icon, logoColour, Tile } from '../parts/parts.tsx'
import type { EngineState } from '../state/engine-state.ts'
import styles from './AddAccount.module.css'
import { connectLogin } from './connect.ts'
import { signInsToOffer } from './plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export type Kind = 'claude' | 'codex' | 'antigravity' | 'key'

const CHOICES: { kind: Kind; name: string; logo: string; size: number }[] = [
  { kind: 'claude', name: AGENT_NAMES.claude, logo: choiceClaude, size: 28 },
  { kind: 'codex', name: AGENT_NAMES.codex, logo: choiceCodex, size: 28 },
  { kind: 'antigravity', name: AGENT_NAMES.antigravity, logo: choiceAntigravity, size: 28 },
  { kind: 'key', name: 'API key', logo: choiceKey, size: 22.4 },
]

/** Only Claude takes API keys. */
const familyOf = (kind: Kind): Family => (kind === 'key' ? 'claude' : kind)

/** The name of a server at the start of a sentence, like "Figma". */
const capital = (name: string) => name.charAt(0).toUpperCase() + name.slice(1)

/**
 * Screen "5 Add account": the agent, the name, and the sign-in page of the CLI in the browser. Vecdo never sees the
 * password. An API key goes to the engine, which keeps it in the keychain of this computer, never in a file. A new login
 * is offered the sign-in to servers like Figma as well, which each login does by itself.
 */
export function AddAccount({
  state,
  start = 'claude',
  reserved,
  onAdded,
  onClose,
}: {
  state: Pick<EngineState, 'client'>
  /** What is chosen at first, like the tab of Settings it was opened from. */
  start?: Kind
  /** Families that already have a first local login staged on FirstLaunch (not yet persisted). */
  reserved?: ReadonlySet<Family>
  /** Called as soon as a login account connects, before optional MCP sign-ins. */
  onAdded?: (account: Account) => void
  onClose: () => void
}) {
  const { client } = state
  const [kind, setKind] = useState<Kind>(start)
  const [name, setName] = useState('')
  const [secret, setSecret] = useState('')
  const [budget, setBudget] = useState('20')
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  // One id per choice kind, kept while the dialog stays open so retrying after a failure adds nothing twice.
  const ids = useRef<Partial<Record<Kind, string>>>({})
  const idFor = (choice: Kind) => (ids.current[choice] ??= crypto.randomUUID())
  const label = name.trim()
  /** The new login, signed in, and the servers like Figma that it can sign in to now as well. */
  const [added, setAdded] = useState<{ account: Account; servers: McpServer[] } | null>(null)

  useEffect(() => {
    const onEscape = (event: KeyboardEvent) => event.key === 'Escape' && !busy && !added && onClose()
    document.addEventListener('keydown', onEscape)
    return () => document.removeEventListener('keydown', onEscape)
  }, [busy, added, onClose])

  const pick = (next: Kind) => {
    if (busy) return
    setKind(next)
    setProblem(null)
  }

  const isAdditional = kind !== 'key' && Boolean(reserved?.has(familyOf(kind)))

  const add = async () => {
    if (busy) return
    setProblem(null)
    try {
      if (kind === 'key') {
        const usd = Number(budget)
        if (!secret.trim()) return setProblem('Paste the key.')
        if (!(usd > 0)) return setProblem('Say how much it may spend in a month, in US dollars.')
        setBusy('Adding the key…')
        await client.request('account.add', {
          ...{ id: idFor('key'), family: 'claude', label: label || 'API key' },
          key: { secret: secret.trim(), budget: usd },
        })
      } else {
        setBusy('Connecting to the CLI…')
        const account = await connectLogin(
          client,
          idFor(kind),
          familyOf(kind),
          '',
          isAdditional ? 'additional' : 'auto',
        )
        onAdded?.(account)
        const servers = signInsToOffer(await client.request('mcp.list', {}).catch(() => []), account.id)
        if (servers.length > 0) return setAdded({ account, servers })
      }
      onClose()
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setBusy(null)
    }
  }

  const agent = AGENT_NAMES[familyOf(kind)]
  if (added)
    return createPortal(
      <div className={styles.dim} data-dim>
        <SignInsOffer state={state} account={added.account} servers={added.servers} onClose={onClose} />
      </div>,
      document.body,
    )
  return createPortal(
    <div className={styles.dim} data-dim>
      <div className={styles.dialog} data-dialog role="dialog" aria-modal aria-label="Add an account">
        <h2 className={styles.title}>Add an account</h2>
        <div className={styles.choices}>
          {CHOICES.filter((choice) => choice.kind !== 'antigravity' || !reserved?.has('antigravity')).map((choice) => (
            <button
              key={choice.kind}
              type="button"
              className={choice.kind === kind ? styles.selected : styles.choice}
              aria-pressed={choice.kind === kind}
              onClick={() => pick(choice.kind)}
            >
              <span className={styles.logo}>
                <Icon
                  src={choice.logo}
                  size={choice.size}
                  colour={choice.kind === 'key' ? undefined : logoColour(choice.kind)}
                />
              </span>
              <span className={styles.choiceName}>{choice.name}</span>
            </button>
          ))}
        </div>
        {kind === 'key' && (
          <label className={styles.field}>
            <span className={styles.label}>Name (optional)</span>
            <span className={styles.input}>
              <Tile name={label || 'API key'} family="echo" />
              <input
                className={styles.value}
                value={name}
                maxLength={200}
                placeholder="API key"
                onChange={(event) => setName(event.target.value)}
              />
            </span>
          </label>
        )}
        {kind === 'key' && (
          <div className={styles.keyFields}>
            <label className={`${styles.field} ${styles.grow}`}>
              <span className={styles.label}>Key</span>
              <span className={styles.input}>
                <input
                  className={styles.value}
                  type="password"
                  value={secret}
                  placeholder="sk-ant-…"
                  autoComplete="off"
                  onChange={(event) => setSecret(event.target.value)}
                />
              </span>
            </label>
            <label className={styles.field}>
              <span className={styles.label}>Up to, a month</span>
              <span className={`${styles.input} ${styles.budget}`}>
                <span className={styles.dollar}>$</span>
                <input
                  className={styles.value}
                  inputMode="decimal"
                  value={budget}
                  onChange={(event) => setBudget(event.target.value)}
                />
              </span>
            </label>
          </div>
        )}
        <p className={styles.how}>
          {kind === 'key'
            ? 'The key goes into the keychain of this computer. Every message with a key costs money, so Vecdo only uses it for a task when you choose it, and asks before it spends. With full permission it asks only when the monthly limit is used up.'
            : kind === 'antigravity'
              ? `${agent} has one login for this computer, the one of its own app. Vecdo never sees your password.`
              : isAdditional
                ? `${agent} will open your browser to sign in to a separate account.`
                : `Vecdo uses your current ${agent} login for the first account. If you need to sign in, the CLI opens your browser. Additional accounts stay separate.`}
        </p>
        {problem && <p className={styles.problem}>{problem}</p>}
        <div className={styles.buttons}>
          <p className={styles.note}>{busy ?? 'Rename the account anytime in Accounts.'}</p>
          <Button look="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy !== null} onClick={() => void add()}>
            {kind === 'key' ? 'Add key' : 'Connect account'}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

/**
 * After a new login signed in: the sign-in to servers like Figma, which let only certain apps sign in, so that each login
 * signs in to them by itself. One after the other, each in the browser by its CLI; Vecdo only waits for it.
 */
function SignInsOffer({
  state,
  account,
  servers,
  onClose,
}: {
  state: Pick<EngineState, 'client'>
  account: Account
  servers: McpServer[]
  onClose: () => void
}) {
  const { client } = state
  const [index, setIndex] = useState(0)
  const [signing, setSigning] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const server = servers[index]
  const agent = AGENT_NAMES[account.family]
  const next = () => {
    setProblem(null)
    if (index + 1 < servers.length) setIndex(index + 1)
    else onClose()
  }
  const stop = () => server && void client.request('mcp.stopLogin', { id: server.id, all: true })

  useEffect(() => {
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (signing) stop()
      else onClose()
    }
    document.addEventListener('keydown', onEscape)
    return () => document.removeEventListener('keydown', onEscape)
  })

  if (!server) return null
  const name = capital(server.name)
  const signIn = async () => {
    setSigning(true)
    setProblem(null)
    try {
      const after = await client.request('mcp.login', { id: server.id, accountId: account.id })
      const login = after.logins.find(({ accountId }) => accountId === account.id)
      if (login?.state === 'signedIn') return next()
      setProblem(`${account.label} did not sign in to ${name}. You can do it later in Settings › MCP and skills.`)
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setSigning(false)
    }
  }
  return (
    <div className={styles.dialog} data-dialog role="dialog" aria-modal aria-label={`Sign in to ${name}`}>
      <h2 className={styles.title}>Add an account</h2>
      <p className={styles.signedIn}>
        <Icon src={iconDone} size={12} />
        <Tile name={account.label} family={account.family} />
        <span>
          <strong className={styles.strong}>{account.label}</strong> is signed in to {agent}.
        </span>
      </p>
      <div className={styles.offer}>
        <span className={styles.offerName}>{server.name}</span>
        <p className={styles.how}>
          {name} lets each login sign in by itself, so {account.label} has not signed in to it yet. Sign in now, so that
          its tasks can use {name} without asking you later. Your browser opens {name}: choose Allow access.
        </p>
        {signing && (
          <p className={styles.waiting}>
            <Dot colour="var(--status-running)" size={7} />
            Your browser shows {name} for {account.label}
          </p>
        )}
      </div>
      {problem && <p className={styles.problem}>{problem}</p>}
      <div className={styles.buttons}>
        <p className={styles.note}>
          {signing
            ? `The sign-in stays in ${agent}. Vecdo only waits for it.`
            : 'Or later in Settings › MCP and skills.'}
        </p>
        {signing ? (
          <Button look="secondary" onClick={stop}>
            Stop
          </Button>
        ) : (
          <>
            <Button look="ghost" onClick={next}>
              Later
            </Button>
            <Button onClick={() => void signIn()}>Sign in to {name}</Button>
          </>
        )}
      </div>
    </div>
  )
}
