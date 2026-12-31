import { type Quote, quotedWho, quoteLine } from '@vecdo/protocol'
import type { ReactNode } from 'react'
import iconRemove from '../assets/icon-close-12.svg'
import { sentAt } from '../task/transcript.ts'
import { Icon } from './parts.tsx'
import styles from './QuoteLine.module.css'

/**
 * The message that another one replies to, as the owner chose on 2026-12-23 (A1): who said it and when, with its first
 * words. In the composer × takes it away, and in the sent message a click shows where it was said.
 */
export function QuoteLine({
  quote,
  agent,
  mark,
  who = quotedWho(quote, agent),
  onOpen,
  onRemove,
}: {
  quote: Quote
  /** What the agent of this chat is called, like Vecdo Bot in its own chat. */
  agent?: string | undefined
  /** An icon before who said it, where the quote is more than that. */
  mark?: ReactNode
  /** Who said it, where that needs more words, like to whom. */
  who?: string
  onOpen?: (() => void) | undefined
  onRemove?: () => void
}) {
  const words = (
    <span className={styles.words}>
      <span className={styles.who}>
        {mark}
        {who} · {sentAt(quote.at)}
      </span>
      <span className={styles.text}>{quoteLine(quote.text)}</span>
    </span>
  )
  if (onOpen)
    return (
      <button
        type="button"
        className={`${styles.quote} ${styles.opens}`}
        title="Show where it was said"
        data-copy="skip"
        onClick={onOpen}
      >
        {words}
      </button>
    )
  return (
    <div className={styles.quote} data-copy="skip">
      {words}
      {onRemove && (
        <button type="button" className={styles.remove} aria-label="Do not reply to it" onClick={onRemove}>
          <Icon src={iconRemove} size={12} />
        </button>
      )}
    </div>
  )
}
