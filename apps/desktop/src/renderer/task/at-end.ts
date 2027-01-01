import { type RefCallback, type RefObject, useCallback, useRef } from 'react'
import { flushSync } from 'react-dom'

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

/** Whether the user has words in there selected. */
function hasSelected(box: HTMLElement): boolean {
  const selection = document.getSelection()
  return selection !== null && !selection.isCollapsed && box.contains(selection.anchorNode)
}

/**
 * Shows the end of a chat that follows what comes in, and says whether it does. Where the user has words of it selected
 * it stays where they read, as if they had scrolled up: these words, and "Reply to this" over them, would else go from
 * under the mouse with each line that an agent writes. What came in meanwhile the button to the latest message tells.
 */
export function showEnd(box: HTMLElement | null, following: RefObject<boolean>): boolean {
  if (!box || !following.current) return following.current
  if (hasSelected(box)) box.dispatchEvent(new Event('scroll'))
  else box.scrollTop = box.scrollHeight
  return following.current
}

/** So far from the edges of a box, where it fades out, what was opened in it comes to rest. */
const EDGE_PX = 40

/**
 * Opens or folds what stands behind a line, and shows what was opened: at the end of its box it would be under the edge of
 * that, as if the press had done nothing. `whole`: the line with what it opens. All of that comes into sight where there is
 * room for it, and else its beginning, and what the user sees moves no further than that needs. A chat is told where it is
 * now also when nothing moved: it may have shown its end, and would go on to the end of what was opened.
 */
export function openInPlace(whole: HTMLElement | null, open: boolean, change: (open: boolean) => void): void {
  flushSync(() => change(open))
  let box = open ? (whole?.parentElement ?? null) : null
  while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement
  if (!box || !whole) return
  const view = box.getBoundingClientRect()
  const { top, bottom, height } = whole.getBoundingClientRect()
  const above = top - (view.top + EDGE_PX)
  const below = bottom - (view.bottom - EDGE_PX)
  if (height > view.height - 2 * EDGE_PX || above < 0) box.scrollTop += above
  else if (below > 0) box.scrollTop += below
  box.dispatchEvent(new Event('scroll'))
}
