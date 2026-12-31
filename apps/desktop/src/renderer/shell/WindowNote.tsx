import { useEffect, useState } from 'react'
import { leavesKeys } from '../composer/cursor.ts'
import { useStable } from '../state/same.ts'
import styles from './Shell.module.css'

/** What can be done about something right where it is said, like Undo. */
export interface NoteAction {
  name: string
  onPick: () => void
}

/** Tasks to which something was not done, for one reason, which stands behind their names. */
export interface NotDone {
  titles: readonly string[]
  why: string
  action?: NoteAction | undefined
}

/** Something to know after what the user did, that is no problem, like a branch that stays after a delete. */
export interface WindowNote {
  words: string
  /** What can be done about it right here, like Undo. */
  action?: NoteAction | undefined
  /** It only says that something worked, so it goes by itself after so long. */
  goesAfter?: number | undefined
  /** After something was done to many tasks: those that stayed as they were. Then it stays until the user has read it. */
  notDone?: readonly NotDone[] | undefined
}

/** How long one stays that offers something: long enough to read it and to reach for the button. */
const OFFERED_MS = 12_000

/** The line at the top of the window that says it, until the user has read it. */
export function NoteLine({ note, onClose }: { note: WindowNote; onClose: () => void }) {
  const { words, action, notDone = [], goesAfter = action && notDone.length === 0 ? OFFERED_MS : undefined } = note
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
    <div
      className={styles.note}
      role="status"
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
      {...leavesKeys}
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
      {notDone.length > 0 && (
        <ul className={styles.notDone}>
          {notDone.map(({ titles, why, action: about }) => (
            // The same reason can stand there twice, after something more was done to some of them.
            <li key={[why, ...titles].join('\n')}>
              <span className={styles.notDoneTo}>{titles.map((title) => `“${title}”`).join(', ')}:</span> {why}{' '}
              {/* What was done to the others can still be taken back meanwhile, so the note stays. */}
              {about && (
                <button type="button" className={styles.noteClose} onClick={about.onPick}>
                  {about.name}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
