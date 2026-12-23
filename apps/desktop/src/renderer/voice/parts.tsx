import { useEffect, useRef, useState } from 'react'
import iconClose from '../assets/icon-close-12.svg'
import iconMicOff from '../assets/icon-mic-off.svg'
import { Icon } from '../parts/parts.tsx'
import type { Voice } from './context.ts'
import type { VoiceControl } from './control.ts'
import { clockOf, heightOf, type Problem } from './plan.ts'
import styles from './Voice.module.css'

// What Dictate and Talk both show of the microphone.

/** The bars of the sound, which move without drawing anything again. */
export function Bars({ control }: { control: VoiceControl }) {
  const bars = useRef<HTMLSpanElement>(null)
  useEffect(
    () => control.onLevel((loud) => bars.current?.style.setProperty('--level', heightOf(loud).toFixed(2))),
    [control],
  )
  return (
    <span ref={bars} className={styles.bars} aria-hidden>
      <span />
      <span />
      <span />
      <span />
      <span />
    </span>
  )
}

/** How long the microphone is open. */
export function Clock({ since }: { since: number | null }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (since === null) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1_000)
    return () => clearInterval(timer)
  }, [since])
  return <span className={styles.time}>{clockOf(since === null ? 0 : now - since)}</span>
}

/** What went wrong, with what helps. */
export function Trouble({
  voice,
  problem,
  onAgain,
  onClose,
}: {
  voice: Voice
  problem: Problem
  onAgain: () => void
  onClose: () => void
}) {
  const { text, help } = problem
  const helps = () => {
    if (help?.do === 'again') return onAgain()
    onClose()
    if (help?.do === 'settings') voice.onSettings()
    else voice.onSystemSettings()
  }
  return (
    // The cursor stays in the words of the message.
    <div className={styles.problem} role="status" onMouseDown={(event) => event.preventDefault()}>
      <Icon src={iconMicOff} colour="currentColor" />
      <span className={styles.problemText}>{text}</span>
      {help && (
        <button type="button" className={styles.act} onClick={helps}>
          {help.label}
        </button>
      )}
      <button type="button" className={styles.close} aria-label="Close" onClick={onClose}>
        <Icon src={iconClose} size={12} />
      </button>
    </div>
  )
}
