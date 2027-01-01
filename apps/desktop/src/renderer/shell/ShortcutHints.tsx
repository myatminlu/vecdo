import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { isInFront } from '../parts/pane.ts'
import styles from './ShortcutHints.module.css'
import { keysOf } from './shortcuts.ts'

/** How long ⌘, or Ctrl outside a Mac, is held alone before the keys show. A shortcut is quicker than that. */
const HOLD_MS = 450

interface Hint {
  key: string
  text: string
  top: number
  left: number
  /** On the middle of a small button, like "+", so that it covers nothing next to it. */
  centred: boolean
}

/** Narrower than this, a button has its key on its middle. */
const SMALL_PX = 56

/**
 * The keys of what is on the screen now: every visible element with `data-shortcut`, like "⌘N", as this computer writes it.
 * Of two chats only those of the one that they are for.
 */
export function hintsOnScreen(mac: boolean): Hint[] {
  return [...document.querySelectorAll<HTMLElement>('[data-shortcut]')].flatMap((element, index) => {
    const box = element.getBoundingClientRect()
    const seen =
      box.width > 0 &&
      box.height > 0 &&
      box.bottom > 0 &&
      box.right > 0 &&
      box.top < window.innerHeight &&
      box.left < window.innerWidth &&
      getComputedStyle(element).visibility !== 'hidden' &&
      !element.closest('[aria-hidden="true"], [inert]') &&
      isInFront(element)
    const keys = element.dataset.shortcut
    if (!seen || !keys) return []
    const centred = box.width < SMALL_PX
    return [
      {
        key: `${index}:${keys}`,
        text: keysOf(keys, mac),
        top: box.top + box.height / 2,
        left: centred ? box.left + box.width / 2 : box.right,
        centred,
      },
    ]
  })
}

/**
 * Holding ⌘ on a Mac, or Ctrl elsewhere, shows the keys of the buttons on the screen, next to them, and how to see them
 * all. They go away when the key is let go, another key is pressed, or the pointer clicks.
 */
export function ShortcutHints({ mac }: { mac: boolean }) {
  const [hints, setHints] = useState<Hint[] | null>(null)
  useEffect(() => {
    const modifier = mac ? 'Meta' : 'Control'
    let timer: ReturnType<typeof setTimeout> | undefined
    const hide = () => {
      clearTimeout(timer)
      setHints(null)
    }
    const down = (event: KeyboardEvent) => {
      if (event.key === modifier && !event.repeat && !event.shiftKey && !event.altKey) {
        clearTimeout(timer)
        timer = setTimeout(() => setHints(hintsOnScreen(mac)), HOLD_MS)
      } else if (event.key !== modifier) hide() // a shortcut, not a look
    }
    const up = (event: KeyboardEvent) => {
      if (event.key === modifier) hide()
    }
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up, true)
    window.addEventListener('blur', hide)
    window.addEventListener('mousedown', hide, true)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('keydown', down, true)
      window.removeEventListener('keyup', up, true)
      window.removeEventListener('blur', hide)
      window.removeEventListener('mousedown', hide, true)
    }
  }, [mac])
  if (!hints) return null
  return createPortal(
    <div className={styles.layer} aria-hidden>
      {hints.map(({ key, text, top, left, centred }) => (
        <span key={key} className={centred ? styles.centred : styles.hint} style={{ top, left }}>
          {text}
        </span>
      ))}
      <div className={styles.all}>
        <span className={styles.allKeys}>{keysOf('⌘/', mac)}</span>
        All keyboard shortcuts
      </div>
    </div>,
    document.body,
  )
}
