import { type Account, type Chat, percentLeft, type Settings } from '@vecdo/protocol'
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Tile } from '../parts/parts.tsx'
import styles from './LimitsMenu.module.css'
import { budgetRow, contextRow, limitRow, otherLogins, planOf, type Row, thenOf } from './limits.ts'

const GAP = 6
const MARGIN = 16
const WIDTH = 330

/**
 * Menu / Limits: what is left of the conversation's context and of the account in use, and where the task goes when the
 * account is used up. `usedUp` is the look that opens by itself when Send was pressed at 0%: then it offers the other
 * logins of the same agent to send the message with, the one with the most left first. Never an API key.
 */
export function LimitsMenu({
  anchor,
  account,
  model,
  context,
  accounts,
  settings,
  usedUp,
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
  onSendWith: (account: Account) => void
  onClose: () => void
}) {
  const menu = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null)
  const others = usedUp ? otherLogins(accounts, account, model) : []
  const [highlighted, setHighlighted] = useState(0)

  useLayoutEffect(() => {
    const measure = () => {
      const button = anchor.current?.getBoundingClientRect()
      const height = menu.current?.offsetHeight ?? 0
      if (!button) return
      const up = button.top - GAP - height >= MARGIN
      setPlace({
        left: Math.max(MARGIN, Math.min(button.right - WIDTH, window.innerWidth - MARGIN - WIDTH)),
        top: up ? button.top - GAP - height : Math.min(button.bottom + GAP, window.innerHeight - MARGIN - height),
      })
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [anchor])

  useEffect(() => {
    const outside = (event: MouseEvent) => {
      const target = event.target as Node
      if (!menu.current?.contains(target) && !anchor.current?.contains(target)) onClose()
    }
    // Enter sends with the account that is suggested, Escape closes.
    const keys = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
      else if (event.key === 'Enter' && usedUp && others[highlighted]) {
        event.preventDefault()
        const other = others[highlighted]
        if (other) onSendWith(other)
      } else if (usedUp && others.length > 0 && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        event.preventDefault()
        setHighlighted((highlighted + (event.key === 'ArrowDown' ? 1 : -1) + others.length) % others.length)
      }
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
          .map((window) => limitRow(window))
  const then = usedUp ? null : thenOf(accounts, account, model, settings)

  return createPortal(
    <div
      ref={menu}
      className={styles.menu}
      style={place ? { top: place.top, left: place.left } : { visibility: 'hidden' }}
      role="dialog"
      aria-label="What is left"
    >
      {conversation && (
        <>
          <p className={styles.quiet}>This conversation</p>
          <LimitRow row={conversation} />
          <Divider />
        </>
      )}
      <div className={styles.heading}>
        <span className={styles.name}>
          <Tile name={account.label} family={account.kind === 'key' ? 'echo' : account.family} />
          <span className={styles.accountName}>
            {account.kind === 'key' ? `API key ${account.label}` : account.label}
          </span>
        </span>
        <span className={styles.quiet}>{planOf(account)}</span>
      </div>
      {rows.map((row) => (
        <LimitRow key={row.name} row={row} />
      ))}
      {rows.length === 0 && <p className={styles.quiet}>The agent has not said its limits yet.</p>}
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
              <span className={styles.soft}>{Math.round(percentLeft(other.info?.limits ?? [], model))}%</span>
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
          <span className={styles.soft}>{Math.round(percentLeft(then.info?.limits ?? [], model))}%</span>
        </div>
      ) : (
        <p className={styles.quietUi}>Then Vecdo asks you</p>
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
          <span className={styles.quiet}>left</span>
        </span>
      </div>
      <div className={styles.meter} aria-hidden>
        {row.ticks.map((tick, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the ticks of a meter are its places
          <span key={index} className={styles[tick]} />
        ))}
      </div>
      <div className={styles.bottom}>
        <span className={row.low ? styles.lowHappens : styles.happens}>{row.happens}</span>
        <span className={styles.quiet}>{row.when}</span>
      </div>
    </div>
  )
}
