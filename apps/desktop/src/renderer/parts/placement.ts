import { type CSSProperties, type RefObject, useLayoutEffect, useState } from 'react'
import { besidePlacementOf, type Placement, placementOf, sidePlacementOf } from './placing.ts'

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
 * `beside`: left of its anchor while it has room there, by `besidePlacementOf`, for a card that must not cover what is
 * under its line; or left of what it gives for the anchor, like the panel the anchor is in.
 */
export function usePlacement(
  anchor: RefObject<HTMLElement | null>,
  popup: RefObject<HTMLElement | null>,
  {
    align = 'left',
    content = '',
    beside = false,
  }: {
    align?: 'left' | 'right'
    content?: string | number
    beside?: boolean | ((anchor: HTMLElement) => Element | null)
  } = {},
): { style: CSSProperties; 'data-popup'?: 'above' | 'below' | 'left' } {
  const [place, setPlace] = useState<Placement | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: new content is measured again
  useLayoutEffect(() => {
    const measure = () => {
      const opener = anchor.current
      const box = popup.current
      if (!opener || !box) return
      const button = opener.getBoundingClientRect()
      // Its whole height, without the room it had before.
      const before = box.style.maxHeight
      box.style.maxHeight = 'none'
      const size = { width: box.offsetWidth, height: box.offsetHeight }
      box.style.maxHeight = before
      const view = { width: window.innerWidth, height: window.innerHeight }
      const clear = beside ? ((typeof beside === 'function' ? beside(opener) : null) ?? opener) : null
      const left = clear && besidePlacementOf(button, size, view, clear.getBoundingClientRect().left)
      setPlace(left || placementOf(button, size, view, align))
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [anchor, popup, align, content, beside])
  if (!place) return { style: { opacity: 0, pointerEvents: 'none' } }
  return {
    style: { top: place.top, bottom: place.bottom, left: place.left, maxHeight: place.maxHeight },
    'data-popup': place.beside ? 'left' : place.above ? 'above' : 'below',
  }
}
