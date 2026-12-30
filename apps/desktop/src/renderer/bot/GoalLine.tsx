import { type ReactNode, useRef } from 'react'
import { flushSync } from 'react-dom'
import iconChevronRight from '../assets/icon-chevron-right-12.svg'
import iconClock from '../assets/icon-clock-12.svg'
import iconClose from '../assets/icon-close-12.svg'
import iconDone from '../assets/icon-done-12.svg'
import iconProblem from '../assets/icon-problem-12.svg'
import { Icon } from '../parts/parts.tsx'
import styles from './Goals.module.css'
import { type GoalIs, STEP_WORDS } from './goals.ts'

const SHAPES: Record<NonNullable<GoalIs>, string> = {
  ...{ done: iconDone, untested: iconDone, dropped: iconClose },
  ...{ look: iconProblem, stuck: iconProblem, waits: iconClock },
}

/** How a goal stands, by its shape and its colour. The words beside it say the same, so nobody needs to see either. */
export const GoalSign = ({ is }: { is: GoalIs }) => (
  <span className={styles.sign} data-is={is ?? 'open'} aria-hidden>
    {is ? <Icon src={SHAPES[is]} size={12} colour="var(--is)" /> : <span className={styles.ring} />}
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
  is,
  title,
  words = null,
  opens = null,
  label,
  open,
  onOpen,
  onOpened,
  children,
}: {
  is: GoalIs
  /** In the words of the bot, so it is only text. */
  title: string
  /** How far it is, in the words of Vecdo. */
  words?: string | null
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
  const holds = !opens && (is === 'stuck' || is === 'look' || is === 'waits') ? STEP_WORDS[is] : null
  return (
    <section ref={goal} className={opens ? styles.over : styles.goal} aria-label={open ? label : undefined}>
      <button
        type="button"
        className={styles.line}
        aria-expanded={open}
        data-copy-text={[title, holds, words].filter(Boolean).join(' · ')}
        data-shows
        onClick={() => {
          flushSync(() => onOpen(!open))
          if (!open && goal.current) onOpened(goal.current)
        }}
      >
        <GoalSign is={is} />
        <span className={styles.title} title={open ? undefined : title}>
          {title}
        </span>
        {words && (
          <span className={styles.stands}>
            {holds && <b data-is={is}>{holds}</b>}
            {holds && ' · '}
            {words}
          </span>
        )}
        <span className={styles.opens}>
          {opens}
          <Chevron />
        </span>
      </button>
      {open && <div className={styles.card}>{children}</div>}
    </section>
  )
}
