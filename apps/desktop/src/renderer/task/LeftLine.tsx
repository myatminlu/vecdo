import { type LeftProgram, startAgain } from '@vecdo/protocol'
import { useRef, useState } from 'react'
import { StillV } from '../parts/PixelV.tsx'
import press from '../parts/StopLeft.module.css'
import { StopLeft, type StopsLeft, stoppable } from '../parts/StopLeft.tsx'
import styles from './LeftLine.module.css'
import type { SendsYes } from './steps-card.ts'
import type { LeftRunningNote } from './transcript.ts'

/**
 * What became of something that this task had left running, like a server, in a quiet line with what the user can do about
 * it, as the owner chose on 2027-01-02: "Start again" writes that to its agent for them, and "Stop" ends it. Once the chat
 * went on after that there is no button any more, because its agent has heard of it then.
 */
export function LeftLine({
  note: { text, programs, seq, over, stopped },
  onYes,
  onStop,
}: {
  note: LeftRunningNote
  /** Without these, like in a task that is archived, there is no button. */
  onYes?: SendsYes | undefined
  onStop?: StopsLeft | undefined
}) {
  const ended = programs.filter((one) => one.ended)
  const there = stoppable(programs).filter(({ id = '' }) => !stopped.includes(id))
  return (
    <div className={styles.line}>
      <span className={styles.icon}>
        <StillV />
      </span>
      <span className={styles.words}>{text}</span>
      <span className={styles.presses} data-copy="skip">
        {ended.length > 0 && !over && onYes && <StartAgain programs={ended} text={text} seq={seq} onYes={onYes} />}
        {there.length > 0 && !over && onStop && <StopLeft programs={there} onStop={onStop} />}
      </span>
      <span className={styles.rule} />
    </div>
  )
}

function StartAgain({
  programs,
  text,
  seq,
  onYes,
}: {
  programs: readonly LeftProgram[]
  text: string
  seq: number
  onYes: SendsYes
}) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  /** The same message when it is pressed again after it did not go, so that it goes once. */
  const id = useRef<string | null>(null)
  const words = startAgain(programs)
  const say = () => {
    setBusy(true)
    setProblem(null)
    id.current ??= crypto.randomUUID()
    onYes({ words, to: { seq, words: text } }, id.current).catch((error: unknown) => {
      setBusy(false)
      setProblem(error instanceof Error ? error.message : String(error))
    })
  }
  return (
    <>
      <button type="button" className={press.press} disabled={busy} title={`Writes “${words}” here`} onClick={say}>
        {problem ? 'Try again' : 'Start again'}
      </button>
      {problem && (
        <span role="alert" className={press.problem}>
          {problem}
        </span>
      )}
    </>
  )
}
