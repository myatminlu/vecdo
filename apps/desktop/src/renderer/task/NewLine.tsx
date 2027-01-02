import type { RefObject } from 'react'
import styles from './NewLine.module.css'

/**
 * Above the first thing in a chat that the user has not read, as they asked on 2027-01-01. A mark of this visit and no part
 * of what is said: a copy leaves it out. One far up in a long chat has its own height there, and not a guess.
 */
export function NewLine({ line }: { line: RefObject<HTMLDivElement | null> }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a line of the browser has no word in it
    <div
      ref={line}
      className={styles.line}
      style={{ contentVisibility: 'visible' }}
      role="separator"
      aria-label="New"
      title="What came since you were here last"
      data-copy="skip"
      data-new
    >
      <span className={styles.word}>New</span>
    </div>
  )
}
