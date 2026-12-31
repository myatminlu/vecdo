import { type ReactNode, useState } from 'react'
import iconDisclosure from '../assets/icon-disclosure.svg'
import { Icon } from '../parts/parts.tsx'
import { openInPlace } from '../task/at-end.ts'
import styles from './Folded.module.css'

/** What stands behind one line at the end of a column, and opens in its place. */
export function Folded({
  needs = false,
  words,
  title,
  children,
}: {
  /** It needs the user, so its line has that colour. */
  needs?: boolean
  words: string
  title: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className={styles.folded}>
      <button
        type="button"
        className={styles.line}
        data-needs={needs ? '' : undefined}
        aria-expanded={open}
        title={title}
        onClick={({ currentTarget }) => openInPlace(currentTarget.parentElement, !open, setOpen)}
      >
        <span className={styles.arrow}>
          <Icon src={iconDisclosure} size={12} colour="currentColor" />
        </span>
        {words}
      </button>
      {open && children}
    </div>
  )
}

/** The cards of a column in which nothing has happened for a week. Nothing where there are none. */
export const Older = ({ count, children }: { count: number; children: ReactNode }) =>
  count === 0 ? null : (
    <Folded words={`${count} older than a week`} title="Nothing has happened in these for more than a week">
      {children}
    </Folded>
  )
