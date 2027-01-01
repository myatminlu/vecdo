import { type Chat, GO_ON_ANSWERS, type GoOn } from '@vecdo/protocol'
import { useState } from 'react'
import iconEnough from '../assets/icon-enough.svg'
import iconPause from '../assets/icon-pause.svg'
import iconResume from '../assets/icon-resume.svg'
import { Button, Icon } from '../parts/parts.tsx'
import { useMeant } from '../parts/useMeant.ts'
import styles from './Enough.module.css'
import { END_HERE, END_HERE_MEANS, goesOnHow } from './enough.ts'
import line from './PreferenceLine.module.css'
import { DecideMark } from './StatusCard.tsx'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** In the composer: the user is satisfied, and nothing goes on here any more. Undo stands in the chat then. */
export function EnoughButton({ onEnd }: { onEnd: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  return (
    <button
      type="button"
      className={styles.end}
      aria-label={END_HERE}
      aria-busy={busy || undefined}
      title={END_HERE_MEANS}
      disabled={busy}
      onClick={() => {
        setBusy(true)
        void onEnd().finally(() => setBusy(false))
      }}
    >
      <Icon src={iconEnough} />
    </button>
  )
}

/**
 * In the chat: that the user ended the work here, or lets it rest, with what stays as it is, or that they took that back.
 * `onUndo`: takes it back, where this is the newest and still holds.
 */
export function EnoughLine({
  text,
  on,
  now = false,
  onUndo,
}: {
  text: string
  on: boolean
  now?: boolean
  onUndo: (() => Promise<void>) | null
}) {
  const [problem, setProblem] = useState<string | null>(null)
  return (
    <div className={line.line}>
      <span className={line.icon}>
        <Icon src={on ? (now ? iconPause : iconEnough) : iconResume} size={14} />
      </span>
      <span className={line.words}>{problem ?? text}</span>
      {onUndo && (
        <span className={line.buttons} data-copy="skip">
          <Button look="ghost" onClick={() => void onUndo().catch((error: unknown) => setProblem(messageOf(error)))}>
            Undo
          </Button>
        </span>
      )}
    </div>
  )
}

/**
 * Above the composer, once for each time that the user stopped the work: something happened for which it would have to go
 * on, and it stays as it is until they say so. Why, in one sentence, and the two answers.
 */
export function GoOnCard({
  goOn,
  chat,
  onGoOn,
  onLeave,
}: {
  goOn: GoOn
  chat: Pick<Chat, 'status'>
  onGoOn: () => Promise<void> | void
  onLeave: () => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  // It comes by itself, where a moment ago something else could be pressed.
  const box = useMeant(String(goOn.at))
  const does = (what: () => Promise<void> | void) => {
    setBusy(true)
    setProblem(null)
    Promise.resolve(what())
      .catch((error: unknown) => setProblem(messageOf(error)))
      .finally(() => setBusy(false))
  }
  return (
    <section ref={box} className={styles.card} aria-label="Does it go on?">
      <span className={styles.mark}>
        <DecideMark />
      </span>
      <p className={styles.why}>{goOn.why}</p>
      <div className={styles.answers} data-copy="skip">
        <Button look="secondary" disabled={busy} title="Nobody asks this again" onClick={() => does(onLeave)}>
          {GO_ON_ANSWERS.leave}
        </Button>
        <Button disabled={busy} title={goesOnHow(goOn, chat).means} onClick={() => does(onGoOn)}>
          {GO_ON_ANSWERS.goOn}
        </Button>
      </div>
      {problem && (
        <p role="alert" className={styles.problem}>
          {problem}
        </p>
      )}
    </section>
  )
}
