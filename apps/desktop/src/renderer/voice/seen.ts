import { bridge } from '../engine.ts'

// What the user can see. Something that Talk is about to do counts its seconds only while all of it is in front of them.

/** Whether something is on the screen, and not under a panel that lies over the whole window. */
export const onScreen = ({ element }: { element(): HTMLElement | null }): boolean =>
  element()?.checkVisibility?.({ visibilityProperty: true }) !== false

/** So much of it has to be on the screen: the rest is a rounding of its edges. */
const MOST = 0.95

/** What Chrome adds to an entry when it was asked to look whether anything lies over it. */
interface Entry extends IntersectionObserverEntry {
  isVisible?: boolean
}

/**
 * Whether the window is in front, now and whenever that changes: the app says so, also while a page of its browser has
 * the keys, and in a browser the page itself. Gives what ends it.
 */
export function watchFront(tell: (front: boolean) => void): () => void {
  if (bridge) return bridge.onFront(tell)
  const look = () => tell(document.hasFocus())
  window.addEventListener('focus', look)
  window.addEventListener('blur', look)
  look()
  return () => {
    window.removeEventListener('focus', look)
    window.removeEventListener('blur', look)
  }
}

/** `part`: all of it is in front of the user, but the words go on under its edge. */
export type Seen = 'seen' | 'part' | 'hidden'

/**
 * Says what the user can see of `element`, whenever that changes: nothing covers it, like a menu or a dialog, and the
 * window is the one that they work in. `words`: what they have to read in it. It begins with `hidden`, which it does not
 * say. Gives what ends it, which says `hidden` once more when it was seen.
 */
export function watchSeen(element: Element, words: Element | null, tell: (seen: Seen) => void): () => void {
  let clear = false
  let front = false
  let over = false
  let said: Seen = 'hidden'
  const look = () => {
    const there = clear && front && !over && document.visibilityState === 'visible'
    const fits = !words || words.scrollHeight <= words.clientHeight + 1
    const seen = !there ? 'hidden' : fits ? 'seen' : 'part'
    if (seen === said) return
    said = seen
    tell(seen)
  }
  const stopFront = watchFront((now) => {
    front = now
    look()
  })
  // A window that is made smaller breaks the words into more lines.
  const sizes = new ResizeObserver(look)
  if (words) sizes.observe(words)
  const watcher = new IntersectionObserver(
    (entries: Entry[]) => {
      const now = entries.at(-1)
      clear = now !== undefined && now.intersectionRatio >= MOST && now.isVisible !== false
      look()
    },
    // Chrome looks for what lies over it only when it is asked, and then not more often than this.
    { threshold: [0, MOST, 1], trackVisibility: true, delay: 100 } as IntersectionObserverInit,
  )
  watcher.observe(element)
  document.addEventListener('visibilitychange', look)
  return () => {
    watcher.disconnect()
    sizes.disconnect()
    stopFront()
    document.removeEventListener('visibilitychange', look)
    over = true
    look()
  }
}
