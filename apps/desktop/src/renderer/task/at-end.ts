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
