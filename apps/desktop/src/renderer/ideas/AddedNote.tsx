import { useEffect, useState } from 'react'
import { leavesKeys } from '../composer/cursor.ts'
import { bridge } from '../engine.ts'
import { useSteady } from '../parts/steady.ts'
import { keysOf } from '../shell/shortcuts.ts'
import styles from './Ideas.module.css'
import { type AddedTo, undoAdded } from './keeping.ts'
import { type IdeaClient, ideaName } from './plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const mac = (bridge?.platform ?? 'darwin') === 'darwin'

/** So long it is said, */
const SAID_MS = 10_000
/** and in the window over the other apps, where the user goes back to one of them. */
const ALONE_MS = 2_500
const HELD = ['Meta', 'Control', 'Shift', 'Alt', 'Tab']

/** The keys of Undo, as this computer writes them. */
export const UNDO_KEYS = keysOf('⌘Z', mac)

/** ⌘Z, or Ctrl+Z outside a Mac, also on a keyboard that writes another script. */
export const isUndo = (event: KeyboardEvent): boolean =>
  (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) &&
  !event.shiftKey &&
  !event.altKey &&
  (event.key.toLowerCase() === 'z' || event.code === 'KeyZ')

/**
 * Says for a while into which older idea the words went, longer while the pointer moves on it. Undo brings them back
 * into the box.
 */
export function AddedNote({
  client,
  added,
  draftKey,
  alone = false,
  onUndone,
  onDone,
}: {
  client: IdeaClient
  added: AddedTo
  /** Where the words of the box stay, to which they come back. */
  draftKey: string
  /** All that its window shows, which has the keys meanwhile: the next one lets it go, but ⌘Z is Undo. */
  alone?: boolean
  onUndone: () => void
  onDone: () => void
}) {
  const [held, setHeld] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const done = useSteady(onDone)
  const undo = useSteady(async () => {
    if (busy || problem) return
    setBusy(true)
    try {
      await undoAdded(client, draftKey, added)
      onUndone()
    } catch (error) {
      setProblem(messageOf(error))
      setBusy(false)
    }
  })
  const stays = held || busy || problem !== null
  useEffect(() => {
    if (stays) return
    const timer = setTimeout(done, alone ? ALONE_MS : SAID_MS)
    return () => clearTimeout(timer)
  }, [stays, alone, done])
  useEffect(() => {
    if (!alone) return
    const key = (event: KeyboardEvent) => {
      // Return, by which it was added, says nothing of this, also when it is still held down.
      if (event.defaultPrevented || event.repeat) return
      if (HELD.includes(event.key) || event.target instanceof HTMLButtonElement) return
      event.preventDefault()
      if (isUndo(event)) void undo()
      else done()
    }
    document.addEventListener('keydown', key)
    window.addEventListener('blur', done)
    return () => {
      document.removeEventListener('keydown', key)
      window.removeEventListener('blur', done)
    }
  }, [alone, done, undo])
  return (
    <div
      className={alone ? styles.said : styles.note}
      role="status"
      {...leavesKeys}
      onMouseMove={({ movementX, movementY }) => (movementX || movementY) && setHeld(true)}
      onMouseLeave={() => setHeld(false)}
    >
      <span className={styles.noteWords}>{problem ?? `Added to “${ideaName(added.idea)}”`}</span>
      {!problem && (
        <button
          type="button"
          className={styles.noteButton}
          disabled={busy}
          title="Takes it out of there and puts it back into the box"
          onClick={() => void undo()}
        >
          {alone ? `Undo (${UNDO_KEYS})` : 'Undo'}
        </button>
      )}
      {!alone && (
        <button type="button" className={styles.noteButton} onClick={done}>
          OK
        </button>
      )}
    </div>
  )
}
