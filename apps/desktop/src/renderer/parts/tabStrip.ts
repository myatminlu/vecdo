import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { lessMotion } from '../appearance/prefs.ts'

/** How far the tab shown stays from the soft edges when it is scrolled into view. */
const EDGE_PX = 28

/**
 * A row of tabs that scrolls sideways, like the tabs of the chat and those of the panel, as the owner chose on
 * 2026-12-09 and 2026-12-10: a wheel that turns up or down moves it sideways too, and the tab shown comes into view away
 * from the soft edges, at once the first time and smoothly after that. Gives whether its tabs do not all fit, for the
 * button of the list of all tabs. The tab shown has `aria-selected`, itself or in the element with `data-tab` around
 * it; the row is the place of its tabs (`position: relative`). `shown` and `count` are what move it.
 */
export function useTabStrip(strip: RefObject<HTMLElement | null>, shown: string | null, count: number): boolean {
  const [overflows, setOverflows] = useState(false)

  // A trackpad scrolls sideways by itself. A wheel that turns up or down moves the tabs sideways too, also with Shift.
  useEffect(() => {
    const box = strip.current
    if (!box) return
    const wheel = (event: WheelEvent) => {
      if (box.scrollWidth <= box.clientWidth || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
      event.preventDefault()
      box.scrollLeft += event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY
    }
    box.addEventListener('wheel', wheel, { passive: false })
    return () => box.removeEventListener('wheel', wheel)
  }, [strip])

  /** Brings the tab shown into view, away from the soft edges. */
  const place = (smooth: boolean) => {
    const box = strip.current
    const selected = box?.querySelector<HTMLElement>('[aria-selected="true"]')
    const tab = selected?.closest<HTMLElement>('[data-tab]') ?? selected
    if (!box || !tab) return
    const from = tab.offsetLeft - EDGE_PX
    const to = tab.offsetLeft + tab.offsetWidth + EDGE_PX - box.clientWidth
    // A tab wider than the room shows its start.
    const left = box.scrollLeft > from ? from : box.scrollLeft < to ? Math.min(to, from) : null
    if (left !== null) box.scrollTo({ left: Math.max(0, left), behavior: smooth ? 'smooth' : 'auto' })
  }
  const placed = useRef(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: another tab shown, or tabs that come or go, move it
  useLayoutEffect(() => {
    place(placed.current && !lessMotion())
    placed.current = true
  }, [shown, count])

  // Whether they all fit: after every change of the tabs, and when the room changes, like a window made smaller or the
  // panel back from the whole window, which also keeps the tab shown in view.
  const measure = () => {
    const box = strip.current
    if (box) setOverflows(box.scrollWidth > box.clientWidth + 1)
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: tabs that come or go, and another tab shown, whose title is bolder, change it
  useLayoutEffect(measure, [shown, count])
  // biome-ignore lint/correctness/useExhaustiveDependencies: `measure` and `place` read the row itself
  useEffect(() => {
    const box = strip.current
    if (!box) return
    let width = box.clientWidth
    const watching = new ResizeObserver(() => {
      measure()
      if (box.clientWidth === width) return
      width = box.clientWidth
      place(false)
    })
    watching.observe(box)
    // A title that changes changes how wide its tab is, and so do the letters once their font has loaded.
    const words = new MutationObserver(measure)
    words.observe(box, { childList: true, subtree: true, characterData: true })
    document.fonts?.addEventListener('loadingdone', measure)
    return () => {
      watching.disconnect()
      words.disconnect()
      document.fonts?.removeEventListener('loadingdone', measure)
    }
  }, [strip])
  return overflows
}
