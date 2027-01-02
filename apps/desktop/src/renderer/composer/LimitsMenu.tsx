import {
  type Account,
  type Chat,
  dollars,
  limitsProblemWords,
  type Settings,
  saidAt,
  wholeCents,
} from '@vecdo/protocol'
import { type RefObject, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AccountTile, KeyMark, Tile } from '../parts/parts.tsx'
import { usePlacement } from '../parts/placement.ts'
import { beganAt, MEANT_MS } from '../voice/presses.ts'
import { leftLabel } from './choice.ts'
import styles from './LimitsMenu.module.css'
import { budgetRow, contextRow, endsWith, limitRow, NOT_SURE, otherLogins, planOf, type Row, thenOf } from './limits.ts'
import { composing } from './MessageEditor.tsx'

/**
 * Menu / Limits: what is left of the conversation's context and of the account in use, what the task has spent with a
 * key, and where it goes when the account is used up. `usedUp` is the look that opens by itself when Send was pressed at
 * 0%: then it offers the other logins of the same agent to send the message with, the one with the most left first.
 * Never an API key.
 */
export function LimitsMenu({
  anchor,
  account,
  model,
  context,
  accounts,
  settings,
  usedUp,
  spent,
  onSendWith,
  onClose,
}: {
  anchor: RefObject<HTMLElement | null>
  account: Account
  model: string
  context: Chat['context']
  accounts: Account[]
  settings: Pick<Settings, 'autoSwitch'>
  usedUp: boolean
  /** What the task has spent with keys in this month, which is asked once the menu is there. `null`: nobody knows. */
  spent?: (() => Promise<number | null>) | undefined
  onSendWith: (account: Account) => void
  onClose: () => void
}) {
  const menu = useRef<HTMLDivElement>(null)
  const others = usedUp ? otherLogins(accounts, account, model) : []
  const [highlighted, setHighlighted] = useState(0)
  const [byTask, setByTask] = useState<number | null>(null)

  const placement = usePlacement(anchor, menu, {
    align: 'right',
    content: `${usedUp ? 'used up' : ''}${byTask === null ? '' : ' with the task'}`,
  })

  // Again when more of the key is spent while the menu is open.
  // biome-ignore lint/correctness/useExhaustiveDependencies: what asks for it is another one each time the task is drawn
  useEffect(() => {
    if (account.kind !== 'key' || !spent) return
    let gone = false
    void spent().then((usd) => !gone && setByTask(usd))
    return () => {
      gone = true
    }
  }, [account.id, account.kind, account.spent])

  /** Since when it offers what it does now. */
  const since = useRef(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: what it offers is what counts
  useEffect(() => {
    since.current = performance.now()
  }, [usedUp])

  useEffect(() => {
    const outside = (event: MouseEvent) => {
      const target = event.target as Node
      if (!menu.current?.contains(target) && !anchor.current?.contains(target)) onClose()
    }
    /** The message box around its button has the keys, or nothing. Search or the Terminal keep theirs. */
    const isHere = ({ target }: KeyboardEvent) =>
      target === document.body ||
      [menu.current, anchor.current?.closest('section')].some((part) => part?.contains(target as Node))
    // Enter sends with the account that is suggested, Escape closes. The message box hears none of these: Escape would
    // take away what the message replies to as well.
    const keys = (event: KeyboardEvent) => {
      if (composing(event) || !isHere(event)) return
      const other = usedUp ? others[highlighted] : undefined
      if (event.key === 'Escape') onClose()
      else if (event.key === 'Enter' && other) {
        // Held down since it was pressed to send, or pressed once more before anybody saw this, it was for the box.
        if (!event.repeat && beganAt(event) - since.current >= MEANT_MS) onSendWith(other)
      } else if (other && (event.key === 'ArrowDown' || event.key === 'ArrowUp'))
        setHighlighted((highlighted + (event.key === 'ArrowDown' ? 1 : -1) + others.length) % others.length)
      else return
      event.preventDefault()
      event.stopPropagation()
    }
    document.addEventListener('mousedown', outside)
    document.addEventListener('keydown', keys, true)
    return () => {
      document.removeEventListener('mousedown', outside)
      document.removeEventListener('keydown', keys, true)
    }
  }, [anchor, onClose, usedUp, others, highlighted, onSendWith])

  const conversation = contextRow(context)
  const rows: Row[] =
    account.kind === 'key'
      ? [budgetRow(account)]
      : (account.info?.limits ?? [])
          .filter((window) => window.model === null || model.toLowerCase().includes(window.model.toLowerCase()))
          .map((window) => limitRow(window, Date.now(), saidAt(window, account.info?.limitsAt)))
  // Only where it matters: an agent that works may have heard how full they are since.
  const problem = rows.length === 0 || rows.some(({ left }) => left === NOT_SURE) ? limitsProblemWords(account) : null
  const then = usedUp ? null : thenOf(accounts, account, model, settings)

  return createPortal(
    <div ref={menu} className={styles.menu} {...placement} role="dialog" aria-label="What is left">
      {conversation && (
        <>
          <p className={styles.quiet}>This conversation</p>
          <LimitRow row={conversation} />
          <Divider />
        </>
      )}
      <div className={styles.heading}>
        <span className={styles.name}>
          <AccountTile account={account} />
          <span className={styles.accountName}>{account.label}</span>
          {account.kind === 'key' && <KeyMark />}
        </span>
        <span className={styles.quiet}>{planOf(account)}</span>
      </div>
      {rows.map((row) => (
        <LimitRow key={row.name} row={row} />
      ))}
      {problem && <p className={styles.reason}>{problem}</p>}
      {rows.length === 0 && !problem && <p className={styles.quiet}>The agent could not say its limits yet.</p>}
      {byTask !== null && (
        <div className={styles.top}>
          <span className={styles.rowName}>This task, this month</span>
          <span className={styles.number}>
            <span className={styles.value}>{dollars(wholeCents(byTask))}</span>
            <span className={styles.quiet}>spent</span>
          </span>
        </div>
      )}
      <Divider />
      {usedUp ? (
        <>
          <p className={styles.quiet}>
            {others.length > 0 ? 'Send it with another account' : 'No other account of this agent has anything left.'}
          </p>
          {others.map((other, index) => (
            <button
              key={other.id}
              type="button"
              className={`${styles.other} ${index === highlighted ? styles.suggested : ''}`}
              onMouseEnter={() => setHighlighted(index)}
              onClick={() => onSendWith(other)}
            >
              <Tile name={other.label} family={other.family} />
              <span className={styles.accountName}>{other.label}</span>
              <span className={styles.space} />
              <span className={styles.soft}>{leftLabel(other, model).text}</span>
            </button>
          ))}
        </>
      ) : then ? (
        <div className={styles.next}>
          <span className={styles.name}>
            <span className={styles.quietUi}>Then</span>
            <Tile name={then.label} family={then.family} />
            <span className={styles.nextName}>{then.label}</span>
          </span>
          <span className={styles.soft}>{leftLabel(then, model).text}</span>
        </div>
      ) : (
        <p className={styles.quietUi}>{endsWith(account)}</p>
      )}
    </div>,
    document.body,
  )
}

function Divider() {
  return (
    <div className={styles.divider}>
      <div className={styles.line} />
    </div>
  )
}

/** Limit / Row with its Limit / Meter. */
function LimitRow({ row }: { row: Row }) {
  return (
    <div className={styles.row}>
      <div className={styles.top}>
        <span className={styles.rowName}>{row.name}</span>
        <span className={styles.number}>
          <span className={row.low ? styles.lowValue : styles.value}>{row.left}</span>
          <span className={styles.quiet}>{row.word ?? 'left'}</span>
        </span>
      </div>
      {row.ticks.length > 0 && (
        <div className={styles.meter} aria-hidden>
          {row.ticks.map((tick, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the ticks of a meter are its places
            <span key={index} className={styles[tick]} />
          ))}
        </div>
      )}
      <div className={styles.bottom}>
        <span className={row.low ? styles.lowHappens : styles.happens}>{row.happens}</span>
        <span className={styles.quiet}>{row.when}</span>
      </div>
    </div>
  )
}
