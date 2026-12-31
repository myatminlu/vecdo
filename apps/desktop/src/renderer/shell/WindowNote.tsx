import { useEffect, useState } from 'react'
import { useStable } from '../state/same.ts'
import styles from './Shell.module.css'

/** Something to know after what the user did, that is no problem, like a branch that stays after a delete. */
export interface WindowNote {
  words: string
  /** What can be done about it right here, like Undo. */
  action?: { name: string; onPick: () => void }
  /** It only says that something worked, so it goes by itself after so long. */
  goesAfter?: number
}

/** How long one stays that offers something: long enough to read it and to reach for the button. */
const OFFERED_MS = 12_000

/** The line at the top of the window that says it, until the user has read it. */
export function NoteLine({ note, onClose }: { note: WindowNote; onClose: () => void }) {
  const { words, action, goesAfter = action && OFFERED_MS } = note
  /** The pointer or the keys are on it: it does not go from under them. */
  const [held, setHeld] = useState(false)
  const close = useStable(onClose)
  // biome-ignore lint/correctness/useExhaustiveDependencies: another note stays as long as this one, also with the same words
  useEffect(() => {
    if (goesAfter === undefined || held) return
    const timer = setTimeout(close, goesAfter)
    return () => clearTimeout(timer)
  }, [note, goesAfter, held, close])
  return (
    <p
      className={styles.note}
      role="status"
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      {words}{' '}
      {action && (
        <button
          type="button"
          className={styles.noteClose}
          onClick={() => {
            close()
            action.onPick()
          }}
        >
          {action.name}
        </button>
      )}
      <button type="button" className={styles.noteClose} onClick={close}>
        OK
      </button>
    </p>
  )
}
