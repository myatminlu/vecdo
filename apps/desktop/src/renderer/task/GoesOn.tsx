import { type WaitsWhy, type WentOn, waitsWhyWords, wentOnTitle, wentOnWords } from '@vecdo/protocol'
import { useEffect, useRef, useState } from 'react'
import iconClock from '../assets/icon-clock-12.svg'
import iconYou from '../assets/icon-you.svg'
import { Icon } from '../parts/parts.tsx'
import { useMeant } from '../parts/useMeant.ts'
import styles from './GoesOn.module.css'
import { type Goes, goesOnWords } from './goes-on.ts'
import { VecdoLine } from './WakeLine.tsx'

// That a task does not stand still when nobody answers what it asks at the end of its answer, as the owner asked on
// 2026-12-31: when it goes on is seen before it does, and with what it went on after it did.

/** A mark in a row of words: a clock at what the task goes on with, a person at what waits for the user. */
export function GoesOnMark({ is, says }: { is: 'goes' | 'waits'; says: string }) {
  return (
    <span className={styles.mark} role="img" aria-label={says} title={says}>
      <Icon src={is === 'goes' ? iconClock : iconYou} size={12} colour="var(--status-waiting)" />
    </span>
  )
}

/** What a card says of its task while nobody answers it. */
export type WhatNext =
  /** When it goes on, and with what. */
  | ({ is: 'goes' } & Goes)
  /** That it waits for the user, and why, of the thing that is shown. */
  | { is: 'waits'; why: WaitsWhy | null }

/**
 * Under the things of a card: when its task goes on with what its agent recommends, with "Wait for me" and "Go on now", or
 * why it waits for the user.
 */
export function GoesOnLine({
  next,
  onWait,
  onGoOn,
}: {
  next: WhatNext
  onWait: () => Promise<void>
  onGoOn: () => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  // Nobody can take back what goes on then, and where several cards stand, this one moves up when one before it goes. To
  // hold it is no harm.
  const meant = useMeant('go on')
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const does = (what: () => Promise<void>) => () => {
    if (busy) return
    setBusy(true)
    setProblem(null)
    what().then(
      () => alive.current && setBusy(false),
      (error: unknown) => {
        if (!alive.current) return
        setBusy(false)
        setProblem(error instanceof Error ? error.message : String(error))
      },
    )
  }
  return (
    <div className={styles.line} data-copy="skip">
      {/* It is there before it says something else, so that who hears the screen hears that it waits now. */}
      <span className={styles.says} role="status">
        <Icon src={next.is === 'goes' ? iconClock : iconYou} size={12} colour="var(--status-waiting)" />
        <span className={styles.words}>{next.is === 'goes' ? goesOnWords(next) : waitsWhyWords(next.why)}</span>
      </span>
      {next.is === 'goes' && (
        <span className={styles.buttons}>
          <button
            type="button"
            className={styles.button}
            title="Nothing goes on here until you answer"
            disabled={busy}
            onClick={does(onWait)}
          >
            Wait for me
          </button>
          <span ref={meant} className={styles.now}>
            <button
              type="button"
              className={styles.button}
              title="It does not wait for that time. What waits for you keeps waiting."
              disabled={busy}
              onClick={does(onGoOn)}
            >
              Go on now
            </button>
          </span>
        </span>
      )}
      {problem && (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      )}
    </div>
  )
}

/**
 * With what a task went on because nobody had answered: a line of Vecdo, never a message of the user, that opens to each
 * question with the choice. Each can still be changed, and what waits for the user be answered, in the composer.
 */
export function WentOnLine({
  went,
  at,
  shows = false,
  onReply,
}: {
  went: WentOn
  at: number
  /** What it left to the user is asked nowhere else, so it is open. */
  shows?: boolean
  /** Starts an answer to a question in the composer. */
  onReply?: ((question: string) => void) | undefined
}) {
  const act = (words: string, question: string) =>
    onReply && (
      <button type="button" className={styles.act} data-copy="skip" onClick={() => onReply(question)}>
        {words}
      </button>
    )
  const more = (
    <ul className={styles.went}>
      {went.asks.map(({ text, answer }) => (
        <li key={text} className={styles.one}>
          <span className={styles.asked}>{text}</span>
          <span className={styles.answer}>→ {answer}</span>
          {act('Change', text)}
        </li>
      ))}
      {went.stays.map((text) => (
        <li key={text} className={styles.one}>
          <GoesOnMark is="waits" says="Left to you" />
          <span className={styles.asked}>{text}</span>
          {act('Answer', text)}
        </li>
      ))}
    </ul>
  )
  return <VecdoLine title={wentOnTitle(went)} words={wentOnWords(went)} at={at} more={more} shows={shows} />
}
