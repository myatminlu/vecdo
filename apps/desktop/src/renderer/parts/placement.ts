import { type CSSProperties, type RefObject, useLayoutEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { besidePlacementOf, MARGIN, type Placement, placementOf, sidePlacementOf } from './placing.ts'

export { GAP, MARGIN, MENU_INSET } from './placing.ts'

/**
 * What a popup beside its anchor has to do with: `clear`, which it stays left of with all of it, like the panel the
 * anchor is in, and `within`, which it never leaves on the left, like the part of the window beside the sidebar.
 */
export interface Beside {
  clear: Element
  within?: Element | null
}

/**
 * For a card about a line in a panel (useHoverCard.ts), as the owner chose on 2026-12-11: beside the panel, so that it covers
 * nothing that stands under the line there. It stays clear of all of the panel, also of its edge, which the pointer drags to
 * make the panel wider, like to read the line on one line. And it stays over the chat beside the panel, never over the
 * sidebar nor over the chat of another task beside it, also when the chat is narrower than the card.
 */
export const besidePanel = (line: HTMLElement): Beside | null => {
  const panel = line.closest('aside')
  return panel && { clear: panel, within: line.closest('[data-view]') ?? line.closest('main') }
}

const isSamePlace = (one: Placement, other: Placement) =>
  one.above === other.above &&
  one.beside === other.beside &&
  one.top === other.top &&
  one.bottom === other.bottom &&
  one.left === other.left &&
  one.maxHeight === other.maxHeight

/** A menu beside another is at most as tall as the window: more rows than fit scroll, like the projects of a filter. */
const SIDE_HEIGHT = `calc(100vh - ${2 * MARGIN}px)`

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
  if (!place) return { style: { opacity: 0, pointerEvents: 'none', maxHeight: SIDE_HEIGHT } }
  return { style: { top: place.top, left: place.left, maxHeight: SIDE_HEIGHT }, 'data-popup': 'side' }
}

/**
 * Places a popup next to its button by `placementOf`, again when the window changes and when `content` changes, like
 * when its rows have come. Until it is placed it is there but not seen, so that a search field in it gets the keys at
 * once: a field that is not visible cannot have the focus. `data-popup` makes it appear like every other popup.
 * `beside`: left of its anchor while it has room there, by `besidePlacementOf`, for a card that must not cover what is
 * under its line; or left of what it gives for the anchor, see `Beside`. Those are measured again when their size, or
 * the size of what `clear` is in, changes without the window, like a panel that gets wider when a page opens in it, on
 * every step of its way, or when the sidebar opens.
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
    beside?: boolean | ((anchor: HTMLElement) => Beside | null)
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
      const around = typeof beside === 'function' ? beside(opener) : null
      const left =
        beside &&
        besidePlacementOf(
          button,
          size,
          view,
          (around?.clear ?? opener).getBoundingClientRect().left,
          around?.within?.getBoundingClientRect().left,
        )
      const next = left || placementOf(button, size, view, align)
      setPlace((now) => (now && isSamePlace(now, next) ? now : next))
    }
    measure()
    window.addEventListener('resize', measure)
    const around = anchor.current && typeof beside === 'function' ? beside(anchor.current) : null
    // In the frame that brings the new size, before it is drawn: a popup that follows a frame later lies over the panel
    // on its way, by as much as the panel went in that frame.
    const follow = () => flushSync(measure)
    const sizes = around && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(follow) : null
    if (around && sizes) {
      // Also what `clear` is in, up to `within`: a panel in a slide has its new width at once, and only then glides to
      // its new place while the slide around it grows, so its own size says nothing about where it is on the way.
      const last = around.within ?? document.body
      for (let part: Element | null = around.clear; part && part !== last; part = part.parentElement)
        sizes.observe(part)
      if (around.within) sizes.observe(around.within)
    }
    return () => {
      window.removeEventListener('resize', measure)
      sizes?.disconnect()
    }
  }, [anchor, popup, align, content, beside])
  if (!place) return { style: { opacity: 0, pointerEvents: 'none' } }
  return {
    style: { top: place.top, bottom: place.bottom, left: place.left, maxHeight: place.maxHeight },
    'data-popup': place.beside ? 'left' : place.above ? 'above' : 'below',
  }
}
