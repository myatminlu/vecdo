import { type CSSProperties, type RefObject, useLayoutEffect, useState } from 'react'

// Where a menu or a card opens next to the button that opened it. One rule for all of them: below the button when it
// fits there, else above it when there is more room there, never out of the window. Before this, each one had its own,
// and the menus under the composer always opened below, also at the bottom of the window, where they were cut off.

/** How far from its button a popup opens. */
export const GAP = 6
/** How close to the edges of the window it may reach. */
export const MARGIN = 16

export interface Box {
  top: number
  bottom: number
  left: number
  right: number
}

export interface Placement {
  above: boolean
  /** Its top when it is below the button, so that it grows down, away from the button. */
  top?: number
  /** From the bottom of the window when it is above the button, so that it grows up, away from the button. */
  bottom?: number
  left: number
  /** The room it has. More rows than fit scroll. */
  maxHeight: number
}

/** Where a popup of `size` goes next to `button` in a window of `view`, lined up with the left or right edge of it. */
export function placementOf(
  button: Box,
  size: { width: number; height: number },
  view: { width: number; height: number },
  align: 'left' | 'right' = 'left',
): Placement {
  const below = view.height - button.bottom - GAP - MARGIN
  const above = button.top - GAP - MARGIN
  const up = size.height > below && above > below
  const wanted = align === 'right' ? button.right - size.width : button.left
  const left = Math.max(MARGIN, Math.min(wanted, view.width - MARGIN - size.width))
  return up
    ? { above: true, bottom: view.height - button.top + GAP, left, maxHeight: Math.max(0, above) }
    : { above: false, top: button.bottom + GAP, left, maxHeight: Math.max(0, below) }
}

/**
 * Places a popup next to its button by `placementOf`, again when the window changes and when `content` changes, like
 * when its rows have come. Until it is placed it is there but not seen, so that a search field in it gets the keys at
 * once: a field that is not visible cannot have the focus. `data-popup` makes it appear like every other popup.
 */
export function usePlacement(
  anchor: RefObject<HTMLElement | null>,
  popup: RefObject<HTMLElement | null>,
  { align = 'left', content = '' }: { align?: 'left' | 'right'; content?: string | number } = {},
): { style: CSSProperties; 'data-popup'?: 'above' | 'below' } {
  const [place, setPlace] = useState<Placement | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: new content is measured again
  useLayoutEffect(() => {
    const measure = () => {
      const button = anchor.current?.getBoundingClientRect()
      const box = popup.current
      if (!button || !box) return
      // Its whole height, without the room it had before.
      const before = box.style.maxHeight
      box.style.maxHeight = 'none'
      const size = { width: box.offsetWidth, height: box.offsetHeight }
      box.style.maxHeight = before
      setPlace(placementOf(button, size, { width: window.innerWidth, height: window.innerHeight }, align))
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [anchor, popup, align, content])
  if (!place) return { style: { opacity: 0, pointerEvents: 'none' } }
  return {
    style: { top: place.top, bottom: place.bottom, left: place.left, maxHeight: place.maxHeight },
    'data-popup': place.above ? 'above' : 'below',
  }
}
