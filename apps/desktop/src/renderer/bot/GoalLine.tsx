import type { ReactNode } from 'react'
import iconChevronRight from '../assets/icon-chevron-right-12.svg'
import iconClock from '../assets/icon-clock-12.svg'
import iconClose from '../assets/icon-close-12.svg'
import iconDone from '../assets/icon-done-12.svg'
import iconLook from '../assets/icon-look-12.svg'
import iconProblem from '../assets/icon-problem-12.svg'
import { Icon } from '../parts/parts.tsx'
import { openInPlace } from '../task/at-end.ts'
import styles from './Goals.module.css'
import { type GoalIs, STEP_WORDS } from './goals.ts'

const SHAPES: Record<NonNullable<GoalIs>, string> = {
  ...{ done: iconDone, untested: iconDone, dropped: iconClose },
  ...{ look: iconLook, stuck: iconProblem, waits: iconClock },
}

/**
 * How a goal stands, by a shape and a colour of its own alone, as the owner asked on 2026-12-30: such words take much room.
 * `says`: its name, for the pointer that rests on it and for who hears the screen, where no words beside it say the same.
 */
export const GoalSign = ({ is, says }: { is: GoalIs; says?: string | undefined }) => (
  <span
    className={styles.sign}
    data-is={is ?? 'open'}
    {...(says ? { role: 'img', 'aria-label': says, title: says } : { 'aria-hidden': true })}
  >
    {is ? <Icon src={SHAPES[is]} size={12} colour="var(--is)" /> : <span className={styles.ring} />}
  </span>
)

const Chevron = () => (
  <span className={styles.chevron}>
    <Icon src={iconChevronRight} size={12} />
  </span>
)

/**
 * A goal of Vecdo Bot, or what its chat said of one, as the owner asked on 2026-12-30: one line, so that what they and the bot
 * say to each other stays in sight, and all of it only when they open it. It opens below the line that they pressed, on
 * which the keys stay.
 */
export function GoalLine({
  is,
  title,
  words = null,
  opens = null,
  label,
  open,
  onOpen,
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
  children: ReactNode
}) {
  const holds = !opens && (is === 'stuck' || is === 'look' || is === 'waits') ? STEP_WORDS[is] : undefined
  return (
    <section className={opens ? styles.over : styles.goal} aria-label={open ? label : undefined}>
      <button
        type="button"
        className={styles.line}
        aria-expanded={open}
        data-copy-text={[title, holds, words].filter(Boolean).join(' · ')}
        data-shows
        onClick={({ currentTarget }) => openInPlace(currentTarget.closest('section'), !open, onOpen)}
      >
        <GoalSign is={is} says={holds} />
        <span className={styles.title} title={open ? undefined : title}>
          {title}
        </span>
        {words && <span className={styles.stands}>{words}</span>}
        <span className={styles.opens}>
          {opens}
          <Chevron />
        </span>
      </button>
      {open && <div className={styles.card}>{children}</div>}
    </section>
  )
}
