import { type CSSProperties, type RefObject, useLayoutEffect, useState } from 'react'
import { type Placement, placementOf, sidePlacementOf } from './placing.ts'

export { GAP, MARGIN, MENU_INSET } from './placing.ts'

/**
 * Places a menu beside another by `sidePlacementOf`, measured once when it opens, so that a search in it keeps its place.
 * Until then it is there but not seen, like every popup, and then slides out of the other one.
 */
export function useSidePlacement(
  beside: RefObject<HTMLElement | null>,
  row: RefObject<HTMLElement | null> | HTMLElement | null,
  side: RefObject<HTMLElement | null>,
  level: 'first' | 'last' = 'first',
): { style: CSSProperties; 'data-popup'?: 'side' } {
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null)
  const opener = row && 'current' in row ? row.current : row
  useLayoutEffect(() => {
    const menu = beside.current?.getBoundingClientRect()
    const box = side.current
    if (!menu || !opener || !box) return
    const size = { width: box.offsetWidth, height: box.offsetHeight }
    const view = { width: window.innerWidth, height: window.innerHeight }
    setPlace(sidePlacementOf(menu, opener.getBoundingClientRect(), size, view, level))
  }, [beside, opener, side, level])
  if (!place) return { style: { opacity: 0, pointerEvents: 'none' } }
  return { style: { top: place.top, left: place.left }, 'data-popup': 'side' }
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
