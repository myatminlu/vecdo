import type { Decision } from '@vecdo/protocol'
import { useState } from 'react'
import iconCheck from '../assets/icon-check.svg'
import iconChevronRight from '../assets/icon-chevron-right-12.svg'
import { allows, inOwnWords, resultOf } from '../decisions/plan.ts'
import { Icon } from '../parts/parts.tsx'
import { commandOf } from './decisions.ts'
import styles from './Permission.module.css'

/**
 * What the user answered to a permission: whether they allowed it, what it does in the words of its agent, and its
 * command in one line, which a click opens, as the owner chose on 2026-12-23. Before, the chat said only "Allow".
 */
export function PermissionAnswer({ decision, folder }: { decision: Decision; folder: string | null }) {
  const [open, setOpen] = useState(false)
  const command = decision.detail ? commandOf(decision.detail, folder).text.trim() : ''
  const also = decision.also.map(({ title }) => title)
  // Nothing more than the line says already, like a permission without a command.
  const more = command !== '' || also.length > 0
  const allowed = allows(decision)
  const line = (
    <>
      <span className={styles.top}>
        <span className={allowed ? styles.allowed : styles.refused}>
          {allowed && <Icon src={iconCheck} size={12} colour="var(--status-done)" />}
          {inOwnWords(decision) ? REFUSED : resultOf(decision)}
        </span>
        <span className={styles.what}>{decision.about ?? decision.title}</span>
        {more && (
          <span className={open ? styles.chevronOpen : styles.chevron}>
            <Icon src={iconChevronRight} size={12} />
          </span>
        )}
      </span>
      {command && !open && <span className={styles.line}>{command.replace(/\s*\\?\n\s*/g, ' ')}</span>}
    </>
  )
  return (
    <div className={styles.answer} data-copy-text={copyOfPermission(decision, folder)}>
      {more ? (
        <button
          type="button"
          className={styles.toggle}
          aria-expanded={open}
          title={open ? undefined : 'Show the whole command'}
          onClick={() => setOpen(!open)}
        >
          {line}
        </button>
      ) : (
        <div className={styles.toggle}>{line}</div>
      )}
      {open && (
        <div className={styles.whole}>
          {[...(decision.about ? [decision.title] : []), ...also].map((title) => (
            <p key={title} className={styles.title}>
              {title}
            </p>
          ))}
          {command && <pre className={styles.command}>{command}</pre>}
        </div>
      )}
    </div>
  )
}

/** What an answer in the user's own words means for a permission. Their words stand under the card, whole. */
const REFUSED = 'Not allowed'

/** The words that a copy takes: what was asked, the command, and the answer, also all of it in the user's own words. */
export const copyOfPermission = (decision: Decision, folder: string | null): string =>
  [
    decision.about ?? decision.title,
    decision.detail ? commandOf(decision.detail, folder).text.trim() : '',
    inOwnWords(decision) ? `${REFUSED}: ${decision.answer}` : resultOf(decision),
  ]
    .filter(Boolean)
    .join('\n')
