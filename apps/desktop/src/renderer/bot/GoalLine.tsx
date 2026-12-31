import { type ReactNode, useId, useRef } from 'react'
import { flushSync } from 'react-dom'
import iconChevronRight from '../assets/icon-chevron-right-12.svg'
import iconClose from '../assets/icon-close-12.svg'
import iconDone from '../assets/icon-done-12.svg'
import iconProblem from '../assets/icon-problem-12.svg'
import { Icon } from '../parts/parts.tsx'
import styles from './Goals.module.css'
import type { GoalIs } from './goals.ts'

const SHAPES: Record<GoalIs, string> = { done: iconDone, untested: iconDone, dropped: iconClose, look: iconProblem }

/** How a goal ended, by its shape and its colour. The words beside it say the same, so nobody needs to see either. */
export const GoalSign = ({ is }: { is: GoalIs }) => (
  <span className={styles.sign} data-is={is} aria-hidden>
    <Icon src={SHAPES[is]} size={12} colour="var(--is)" />
  </span>
)

export const Chevron = () => (
  <span className={styles.chevron}>
    <Icon src={iconChevronRight} size={12} />
  </span>
)

/**
 * A goal of Vecdo Bot in the chat, as the owner asked on 2026-12-30: one line, so that what they and the bot say to each
 * other stays in sight, and all of it only when they open it. It opens below the line that they pressed, on which the keys
 * stay.
 */
export function GoalLine({
  mark,
  title,
  words = null,
  says = null,
  below,
  opens = null,
  label,
  open,
  onOpen,
  onOpened,
  children,
}: {
  /** How it stands or ended. */
  mark: ReactNode
  /** In the words of the bot, so it is only text. */
  title: string
  /** How far it is, in the words of Vecdo. */
  words?: string | null
  /** The same in more words, for the pointer that rests on it and for who hears the screen. */
  says?: string | null
  /** What shows below its name also while it is folded, with the id by which the button of the line is told with it. */
  below?: (id: string) => ReactNode
  /** What it opens to. Only what the chat said once names it, like a report: that is no more how the goal goes on. */
  opens?: string | null
  /** What the opened goal is called for who does not see it. */
  label: string
  open: boolean
  onOpen: (open: boolean) => void
  /** Shows what was opened, most of which is under the edge of a chat that shows its end. */
  onOpened: (goal: HTMLElement) => void
  children: ReactNode
}) {
  const goal = useRef<HTMLElement>(null)
  const id = useId()
  return (
    <section ref={goal} className={opens ? styles.over : styles.goal} aria-label={open ? label : undefined}>
      <button
        type="button"
        className={styles.line}
        aria-expanded={open}
        aria-describedby={below && id}
        data-copy-text={[title, words].filter(Boolean).join(' · ')}
        data-shows
        onClick={() => {
          flushSync(() => onOpen(!open))
          if (!open && goal.current) onOpened(goal.current)
        }}
      >
        <span className={styles.sign}>{mark}</span>
        <span className={styles.title} title={open ? undefined : title}>
          {title}
        </span>
        {words && (
          <span className={styles.stands} {...(says && { role: 'img', 'aria-label': says, title: says })}>
            {words}
          </span>
        )}
        <span className={styles.opens}>
          {opens}
          <Chevron />
        </span>
      </button>
      {below?.(id)}
      {open && <div className={styles.card}>{children}</div>}
    </section>
  )
}
