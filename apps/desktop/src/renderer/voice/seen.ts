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
 * Says whether the user can see all of `element`, whenever that changes: nothing covers it, like a menu or a dialog, and
 * the window is not put away or behind others. It begins with "no", which it does not say. Gives what ends it, which
 * says "no" once more when it was seen.
 */
export function watchSeen(element: Element, tell: (seen: boolean) => void): () => void {
  let clear = false
  let said = false
  const look = () => {
    const seen = clear && document.visibilityState === 'visible'
    if (seen === said) return
    said = seen
    tell(seen)
  }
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
    document.removeEventListener('visibilitychange', look)
    clear = false
    look()
  }
}
