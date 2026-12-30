import { type RefCallback, type RefObject, useCallback, useRef } from 'react'

/**
 * Keeps a chat that shows its end there, also when its box gets lower or higher because of what stands under it, like a
 * message of many lines or the card of Talk. `scroller` is given the box, and `following` says whether the chat shows
 * its end. Gives the ref for the box, and what tells whether a scroll of it is one of the user: one that comes with
 * another height only shows the same place in another box.
 */
export function useStaysAtEnd(
  scroller: RefObject<HTMLDivElement | null>,
  following: RefObject<boolean>,
): { box: RefCallback<HTMLDivElement>; byUser: (box: HTMLElement) => boolean } {
  /** How high the box was when it was last looked at. `null` before that. */
  const height = useRef<number | null>(null)
  const box = useCallback<RefCallback<HTMLDivElement>>(
    (box) => {
      if (!box) return
      scroller.current = box
      const watching = new ResizeObserver(() => {
        height.current = box.clientHeight
        if (following.current) box.scrollTop = box.scrollHeight
      })
      watching.observe(box)
      return () => {
        watching.disconnect()
        scroller.current = null
        height.current = null
      }
    },
    [scroller, following],
  )
  const byUser = useCallback((box: HTMLElement) => height.current === null || height.current === box.clientHeight, [])
  return { box, byUser }
}

/** So far from the edges of a chat, where it fades out, what was opened in it comes to rest. */
const EDGE_PX = 40

/**
 * Shows what the user just opened in a chat: all that it stands `among` where there is room for that, and else it, from
 * its beginning. What they see moves no further than that needs. The chat is told where it is now also when nothing moved:
 * it may have shown its end, and would go on to the end of what was opened.
 */
export function showOpened(opened: HTMLElement, among: HTMLElement = opened): void {
  let box = opened.parentElement
  while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement
  if (!box) return
  const view = box.getBoundingClientRect()
  const room = view.height - 2 * EDGE_PX
  const all = among.getBoundingClientRect()
  const { top, bottom, height } = all.height <= room ? all : opened.getBoundingClientRect()
  const above = top - (view.top + EDGE_PX)
  const below = bottom - (view.bottom - EDGE_PX)
  if (height > room || above < 0) box.scrollTop += above
  else if (below > 0) box.scrollTop += below
  box.dispatchEvent(new Event('scroll'))
}
