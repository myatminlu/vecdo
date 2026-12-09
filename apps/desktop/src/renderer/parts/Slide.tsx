import { type ReactNode, useEffect, useState } from 'react'
import styles from './Slide.module.css'

/** How long a panel takes to slide in or out, like `--motion` of the styles. */
export const SLIDE_MS = 220

/**
 * A panel at a side of the window that slides in and out, like the sidebar and the tool panel, instead of appearing at
 * once. The rest of the window makes room as it comes. It stays until it has gone, so that its content does not vanish
 * first. `width` is the room it takes when it is in, in pixels or as a length of CSS, like a variable that changes while
 * its edge is dragged; `still` while that happens, so that it follows the pointer without gliding.
 */
export function Slide({
  open,
  side,
  width,
  still = false,
  children,
}: {
  open: boolean
  side: 'left' | 'right'
  width: number | string
  still?: boolean
  children: ReactNode
}) {
  const [there, setThere] = useState(open)
  const [shown, setShown] = useState(open)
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
    const timer = setTimeout(() => setThere(false), SLIDE_MS)
    return () => clearTimeout(timer)
  }, [open])
  if (!there) return null
  return (
    <div
      className={styles.slide}
      data-side={side}
      data-shown={shown || undefined}
      data-still={still || undefined}
      style={{ width: shown ? width : 0 }}
      aria-hidden={!open || undefined}
    >
      <div className={styles.inside} style={{ width }}>
        {children}
      </div>
    </div>
  )
}
