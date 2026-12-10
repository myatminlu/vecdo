import { LEFT_TITLE, type LeftItem, type LeftToYou, leaningText, OLD_LEFT } from '@vecdo/protocol'
import { memo } from 'react'
import iconDecider from '../assets/icon-decider.svg'
import { Icon } from '../parts/parts.tsx'
import styles from './LeftCard.module.css'
import { Linked } from './Markdown.tsx'
import { DecideMark } from './StatusCard.tsx'

/** A space that keeps a badge on the line of the word before it, so that it never starts a line alone. */
const KEEP = '\u00a0'

/** Words that begin a sentence of their own, like why after a label: with a capital, when their script has one. */
const sentence = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1)

/**
 * What only the user can decide or do, in the chat: open at once with everything they need to decide, never folded, and
 * in the colour of what waits for them, as the owner asked on 2026-12-10. What the Decider leaves to them shows each thing
 * with why it is theirs, its own answer and reasons, the options with what each means, and what happens next; a note
 * that asks them to act shows its words. Once they wrote after it, or answered its question, it is quiet like the rest.
 */
export const LeftCard = memo(function LeftCard({
  left,
  text,
  open,
  onReply,
}: {
  left: LeftToYou | null
  text: string
  open: boolean
  /** Starts an answer to a point of the agent's status in the composer, like Reply there. */
  onReply?: ((point: string) => void) | undefined
}) {
  const old = left === null && text.startsWith(OLD_LEFT)
  const many = left !== null && left.items.length > 1
  return (
    <section className={open ? styles.open : styles.card} aria-label={LEFT_TITLE}>
      <div className={styles.head}>
        <span className={styles.mark}>
          <DecideMark />
        </span>
        <span className={styles.title}>{LEFT_TITLE}</span>
        {(left !== null || old) && (
          <span className={styles.from}>
            <Icon src={iconDecider} size={12} />
            The Decider
          </span>
        )}
      </div>
      {left ? (
        <>
          <ol className={styles.items}>
            {left.items.map((item, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the things of a note never move
              <Item key={index} item={item} number={many ? index + 1 : null} onReply={onReply} />
            ))}
          </ol>
          <p className={styles.next}>
            <span className={styles.label}>Next</span>
            <span className={styles.nextText}>{left.next}</span>
          </p>
        </>
      ) : (
        <p className={styles.words}>
          <Linked text={old ? text.slice(OLD_LEFT.length) : text} />
        </p>
      )}
    </section>
  )
})

/** One thing that is left: what, then why it is theirs, the Decider's answer and the options. */
function Item({
  item,
  number,
  onReply,
}: {
  item: LeftItem
  number: number | null
  onReply?: ((point: string) => void) | undefined
}) {
  const { point } = item
  return (
    <li className={styles.item}>
      <div className={styles.what}>
        {number !== null && <span className={styles.number}>{number}</span>}
        <span className={styles.whatText}>{item.what}</span>
        {point !== null && onReply && (
          <button type="button" className={styles.reply} onClick={() => onReply(point)}>
            Reply
          </button>
        )}
      </div>
      <dl className={styles.facts}>
        <dt className={styles.label}>Why it is yours</dt>
        <dd className={styles.value}>
          <Linked text={sentence(item.why)} />
        </dd>
        {item.leaning !== null && (
          <>
            <dt className={styles.label}>It would answer</dt>
            <dd className={styles.value}>
              <span className={styles.answer}>{leaningText({ leaning: item.leaning, sure: null })}</span>
              {item.sure !== null && (
                <>
                  {KEEP}
                  <span className={styles.sure}>{item.sure}% sure</span>
                </>
              )}
              {item.reason && (
                <span className={styles.reason}>
                  <Linked text={item.reason} />
                </span>
              )}
            </dd>
          </>
        )}
        {item.options.length > 0 && (
          <>
            <dt className={styles.label}>Options</dt>
            <dd className={styles.value}>
              <ul className={styles.options}>
                {item.options.map((option) => (
                  <li key={option.label} className={styles.option}>
                    <span className={styles.optionLabel}>{option.label}</span>
                    {option.means && <span className={styles.means}>{option.means}</span>}
                    {option.leaning && (
                      <>
                        {KEEP}
                        <span className={styles.badge}>Its answer</span>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </dd>
          </>
        )}
      </dl>
    </li>
  )
}
