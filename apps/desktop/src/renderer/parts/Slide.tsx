import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import styles from './Slide.module.css'

/** How long a panel takes to slide in or out, like `--motion` of the styles. */
export const SLIDE_MS = 220

/**
 * A panel at a side of the window that slides in and out, like the sidebar and the tool panel, instead of appearing at
 * once. The rest of the window makes room as it comes. It stays until it has gone, so that its content does not vanish
 * first. `width` is the room it takes when it is in, in pixels or as a length of CSS, like a variable that changes while
 * its edge is dragged; `still` while that happens, so that it follows the pointer without gliding. `whole`: what is in it
 * lies over the whole row it is in, like the tool panel over the chat, which stays where it is under it, and the panel
 * keeps its room in the row, so that nothing there moves. `keeps`: closed it only waits, because it comes back soon, and
 * then it is as it was.
 */
export function Slide({
  open,
  side,
  width,
  still = false,
  whole = false,
  keeps = false,
  children,
}: {
  open: boolean
  side: 'left' | 'right'
  width: number | string
  still?: boolean
  whole?: boolean
  keeps?: boolean
  children: ReactNode
}) {
  const [there, setThere] = useState(open)
  const [shown, setShown] = useState(open)
  const box = useRef<HTMLDivElement>(null)
  // On its way out it takes no keys: what is typed then would still go into it, like into a shell.
  useLayoutEffect(() => {
    const has = document.activeElement
    if (!open && has instanceof HTMLElement && box.current?.contains(has)) has.blur()
  }, [open])
  useEffect(() => {
    if (open) {
      setThere(true)
      // One frame without it first, so that it slides from its start.
      let second = 0
      const first = requestAnimationFrame(() => {
        second = requestAnimationFrame(() => setShown(true))
      })
      return () => {
        cancelAnimationFrame(first)
        cancelAnimationFrame(second)
      }
    }
    setShown(false)
    if (keeps) return
    const timer = setTimeout(() => setThere(false), SLIDE_MS)
    return () => clearTimeout(timer)
  }, [open, keeps])
  if (!there) return null
  return (
    <div
      ref={box}
      className={styles.slide}
      data-side={side}
      data-shown={shown || undefined}
      data-still={still || undefined}
      data-whole={whole || undefined}
      style={{ width: shown ? width : 0 }}
      aria-hidden={!open || undefined}
      inert={!open}
    >
      <div className={styles.inside} style={whole ? undefined : { width }}>
        {children}
      </div>
    </div>
  )
}
