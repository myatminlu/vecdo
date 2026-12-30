import { type ReactNode, useContext } from 'react'
import { BUT, Everything, FULL_STILL, mergesNow, neverList } from './everything.ts'
import styles from './HandOver.module.css'

/**
 * What it means to hand something to Vecdo Bot, before the user does it: in the dialog of a project and on the card in
 * the chat of the bot the same rows, so that both say the same.
 */
export function HandRows({
  children,
  one = false,
  picked,
  answering,
  full,
}: {
  /** The rows of what comes under it. */
  children: ReactNode
  /** It is one task and nothing else. */
  one?: boolean
  /** How long, with the choices. */
  picked: ReactNode
  /** Whether the bot answers the questions of its tasks. */
  answering: boolean
  /** Whether it has Full access, or which of several projects have it, in words like "Web has it". */
  full: boolean | string
}) {
  const everything = useContext(Everything)
  const merges = mergesNow(everything)
  const words = one
    ? {
        does: 'It watches the task, writes to it and answers what can be undone.',
        doesLess: 'It watches the task and writes to it. What it asks stays yours.',
        guard:
          'While the bot leads it, its agent keeps a guard. Docker and simulators are closed to it, and what needs those is left to you.',
      }
    : {
        does: 'It watches them, writes to them and answers what can be undone.',
        doesLess: 'It watches them and writes to them. What they ask stays yours.',
        guard:
          'While the bot leads them, their agents keep a guard. Docker and simulators are closed to them, and what needs those is left to you.',
      }
  return (
    <dl className={styles.rows}>
      {children}
      <HandRow name="How long" wide>
        {picked}
      </HandRow>
      <HandRow name="From now on">{answering ? words.does : words.doesLess}</HandRow>
      <HandRow name="Stays yours">
        {neverList(merges)}, {BUT}. {everything?.stays}
      </HandRow>
      {full && (
        <HandRow name="Full access">
          {typeof full === 'string' ? `${full}. ` : ''}
          {words.guard} {FULL_STILL}
        </HandRow>
      )}
    </dl>
  )
}

/** `wide`: its name stands over it, for what needs the whole width. */
export function HandRow({ name, wide = false, children }: { name: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={wide ? styles.wideRow : styles.row}>
      <dt className={styles.name}>{name}</dt>
      <dd className={styles.text}>{children}</dd>
    </div>
  )
}
