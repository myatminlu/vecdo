import { AGENT_NAMES, type Family } from '@vecdo/protocol'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import choiceAntigravity from '../assets/choice-antigravity.svg'
import choiceClaude from '../assets/choice-claude.svg'
import choiceCodex from '../assets/choice-codex.svg'
import choiceKey from '../assets/choice-key.svg'
import { Button, Icon, logoColour, Tile } from '../parts/parts.tsx'
import type { EngineState } from '../state/engine-state.ts'
import styles from './AddAccount.module.css'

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

/**
 * Screen "5 Add account": the agent, the name, and the sign-in page of the CLI in the browser. Vecdo never sees the
 * password. An API key goes to the engine, which keeps it in the keychain of this computer, never in a file.
 */
export function AddAccount({
  state,
  start = 'claude',
  onClose,
}: {
  state: EngineState
  /** What is chosen at first, like the tab of Settings it was opened from. */
  start?: Kind
  onClose: () => void
}) {
  const { client } = state
  const [kind, setKind] = useState<Kind>(start)
  const [name, setName] = useState('')
  const [secret, setSecret] = useState('')
  const [budget, setBudget] = useState('20')
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  // Made once, so that pressing again after a failed sign-in adds nothing twice.
  const id = useRef(crypto.randomUUID())
  const label = name.trim()

  useEffect(() => {
    const onEscape = (event: KeyboardEvent) => event.key === 'Escape' && !busy && onClose()
    document.addEventListener('keydown', onEscape)
    return () => document.removeEventListener('keydown', onEscape)
  }, [busy, onClose])

  const pick = (next: Kind) => {
    if (busy) return
    setKind(next)
    setProblem(null)
    id.current = crypto.randomUUID()
  }

  const add = async () => {
    if (!label) return setProblem('Give the account a name, like Work or Personal.')
    setProblem(null)
    try {
      if (kind === 'key') {
        const usd = Number(budget)
        if (!secret.trim()) return setProblem('Paste the key.')
        if (!(usd > 0)) return setProblem('Say how much it may spend in a month, in US dollars.')
        setBusy('Adding the key…')
        await client.request('account.add', {
          ...{ id: id.current, family: 'claude', label },
          key: { secret: secret.trim(), budget: usd },
        })
      } else {
        setBusy('Waiting for the sign-in in your browser…')
        const account = await client.request('account.add', { id: id.current, family: familyOf(kind), label })
        if (!account.info?.signedIn) await client.request('account.login', { id: account.id })
      }
      onClose()
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setBusy(null)
    }
  }

  const agent = AGENT_NAMES[familyOf(kind)]
  return createPortal(
    <div className={styles.dim} data-dim>
      <div className={styles.dialog} data-dialog role="dialog" aria-modal aria-label="Add an account">
        <h2 className={styles.title}>Add an account</h2>
        <div className={styles.choices}>
          {CHOICES.map((choice) => (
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
        <label className={styles.field}>
          <span className={styles.label}>Name</span>
          <span className={styles.input}>
            <Tile name={label || '?'} family={kind === 'key' ? 'echo' : familyOf(kind)} />
            <input
              className={styles.value}
              value={name}
              placeholder={kind === 'key' ? 'Main' : 'Work'}
              // biome-ignore lint/a11y/noAutofocus: the name is what the dialog asks first
              autoFocus
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => event.key === 'Enter' && kind !== 'key' && void add()}
            />
          </span>
        </label>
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
            ? 'The key goes into the keychain of this computer. Every message with a key costs money, so Vecdo only uses it for a task when you choose it, and asks before it spends.'
            : kind === 'antigravity'
              ? `${agent} has one login for this computer, the one of its own app. Vecdo never sees your password.`
              : `${agent} opens its own sign-in page in your browser. Vecdo never sees your password, and your other accounts stay signed in.`}
        </p>
        {problem && <p className={styles.problem}>{problem}</p>}
        <div className={styles.buttons}>
          <p className={styles.note}>{busy ?? 'Set the model and more later in Agents.'}</p>
          <Button look="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy !== null} onClick={() => void add()}>
            {kind === 'key' ? 'Add key' : 'Open sign-in page'}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
