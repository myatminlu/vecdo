import { type RefCallback, useCallback, useLayoutEffect, useRef } from 'react'
import { MEANT_MS } from '../voice/presses.ts'

/**
 * For a part of the screen that changes under the pointer, and in which one press lets something happen that nobody can
 * take back, like the list of what is set aside for the user: what they press in the moment after it changed, or began
 * to press in that moment, was meant for what stood there before, like the second half of a double click, and reaches
 * nothing. Gives the ref for that part. `key`: what stands in it and over it. A change of its size counts by itself.
 */
export function useMeant(key: string): RefCallback<HTMLElement> {
  const changed = useRef(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key is what says that something changed
  useLayoutEffect(() => {
    changed.current = performance.now()
  }, [key])
  return useCallback<RefCallback<HTMLElement>>((box) => {
    if (!box) return
    changed.current = performance.now()
    /** The pointer went down in that moment: its click is of the same press, however late it comes. */
    let held = false
    // One from before the change can come late, when the window was busy.
    const early = (event: Event) => Math.min(performance.now(), event.timeStamp) < changed.current + MEANT_MS
    const down = (event: PointerEvent) => {
      held = early(event)
    }
    const click = (event: MouseEvent) => {
      // A click with the keys has no pointer that went down before it.
      const before = held && event.detail > 0
      held = false
      // The second of a double click is of the first, also when that was on something over it, which folded then: that
      // moves this part, and nothing of its own changes.
      const second = event.detail > 1
      if (!before && !second && !early(event)) return
      event.preventDefault()
      event.stopPropagation()
    }
    const watching =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            changed.current = performance.now()
          })
    box.addEventListener('pointerdown', down, true)
    box.addEventListener('click', click, true)
    watching?.observe(box)
    return () => {
      box.removeEventListener('pointerdown', down, true)
      box.removeEventListener('click', click, true)
      watching?.disconnect()
    }
  }, [])
}
