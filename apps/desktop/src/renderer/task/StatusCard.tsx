import type { StatusKind, StatusSection } from '@vecdo/protocol'
import styles from './StatusCard.module.css'

/** One icon each, so that a kind is never told by its colour alone. */
const ICONS: Record<StatusKind, React.ReactNode> = {
  done: (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="7" fill="currentColor" opacity=".18" />
      <path
        d="M4.8 8.2l2.1 2.1 4.3-4.6"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  ),
  running: (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="6.2" stroke="currentColor" strokeWidth="1.6" opacity=".3" />
      <path d="M8 1.8a6.2 6.2 0 0 1 6.2 6.2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  ),
  left: (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="6.2" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2.4 2.2" />
    </svg>
  ),
  decide: (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="7" fill="currentColor" opacity=".2" />
      <path d="M8 4.4v4.4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="8" cy="11.4" r="1.05" fill="currentColor" />
    </svg>
  ),
  know: (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="7" fill="currentColor" opacity=".18" />
      <circle cx="8" cy="4.9" r="1.05" fill="currentColor" />
      <path d="M8 7.3v4.3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  ),
  other: (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="2.6" fill="currentColor" />
    </svg>
  ),
}

/** The mark of what only the user decides, "!" in the colour of what waits for them, also on what is left to them. */
export const DecideMark = () => ICONS.decide

/**
 * Where the task stands, at the end of an answer, as a checklist: a section for each kind that has points, in their
 * order, each point with the icon and the colour of its kind. What only the user decides has Reply, which starts an
 * answer to it in the composer. Once the user ended the work, what was left is there to read, and nothing of it asks
 * (`over`).
 */
export function StatusCard({
  status,
  onReply,
  words = (point) => point,
  over = [],
  foot,
  children,
}: {
  status: StatusSection[]
  /** Starts an answer to a point in the composer. */
  onReply?: (point: string) => void
  /** Draws the words of a point, with what can be opened in them, like the address of a pull request. */
  words?: (point: string) => React.ReactNode
  /** The kinds of points for which nobody waits and with which nothing goes on, because the user ended the work after it. */
  over?: readonly StatusKind[] | undefined
  /** What can be done with all of it, at the end of the card. */
  foot?: React.ReactNode
  /** The last group of the card, which has no points: what the agent handed over with the answer. */
  children?: React.ReactNode
}) {
  const isOver = (kind: StatusKind) => over.includes(kind)
  return (
    <section
      className={styles.card}
      aria-label={isOver('decide') ? 'Where the task stood when you ended it' : 'Where the task stands'}
    >
      {status.map(({ kind, title, items }) => (
        <div key={kind} className={styles.section} data-kind={kind} data-over={isOver(kind) || undefined}>
          <p className={styles.head}>
            <span className={styles.icon}>{ICONS[kind]}</span>
            <span className={styles.title}>{title}</span>
            <span className={styles.count} data-copy="skip">
              {items.length}
            </span>
          </p>
          <ul className={styles.items}>
            {items.map((item, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the points of a status never move
              <li key={index} className={styles.item}>
                <span className={styles.icon}>{ICONS[kind]}</span>
                <span className={styles.text}>{words(item)}</span>
                {kind === 'decide' && onReply && !isOver(kind) && (
                  <button type="button" className={styles.reply} data-copy="skip" onClick={() => onReply(item)}>
                    Reply
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {children && <div className={styles.after}>{children}</div>}
      {foot && (
        <div className={styles.foot} data-copy="skip">
          {foot}
        </div>
      )}
    </section>
  )
}

/** While the agent still writes its status, instead of half of it. */
export function StatusComing() {
  return <p className={styles.coming}>Writing where the task stands…</p>
}
