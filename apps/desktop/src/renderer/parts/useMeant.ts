import { type RefCallback, useCallback, useLayoutEffect, useRef } from 'react'
import { MEANT_MS } from '../voice/presses.ts'
import { buttonOf, cameUnderPointer, lookUnderPointer, watchPointer } from './pointer.ts'

/**
 * For a part of the screen that changes under the pointer, and in which one press lets something happen that nobody can
 * take back, like the list of what is set aside for the user: what they press in the moment after it changed, or began
 * to press in that moment, was meant for what stood there before, like the second half of a double click, and reaches
 * nothing. Gives the ref for that part. `key`: what stands in it and over it. A change of its size counts by itself, and
 * so does a button of it that comes under a pointer that stands still, like while an answer over it is written or when
 * a card over it goes.
 */
export function useMeant(key: string): RefCallback<HTMLElement> {
  const changed = useRef(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key is what says that something changed
  useLayoutEffect(() => {
    changed.current = performance.now()
  }, [key])
  return useCallback<RefCallback<HTMLElement>>((box) => {
    if (!box) return
    const change = () => {
      changed.current = performance.now()
    }
    change()

    // While the pointer is over this part in every frame, so that it is known since when another button is there, and
    // once more when it goes down, because a window that is busy or was covered draws no frames.
    const ends = watchPointer()
    let frame = 0
    const look = () => {
      lookUnderPointer()
      frame = requestAnimationFrame(look)
    }
    const enter = () => {
      if (!frame) look()
    }
    const leave = () => {
      cancelAnimationFrame(frame)
      frame = 0
    }
    // It leaves this part also when something covers it or moves it away, and the same button can come back.
    const out = () => {
      lookUnderPointer()
      leave()
    }

    /** The pointer went down in that moment: its click is of the same press, however late it comes. */
    let held = false
    const early = (event: MouseEvent) => {
      const button = event.target instanceof Element ? buttonOf(event.target) : null
      // Where the pointer rests says nothing of a press with the keys, whose click has no count, or with a finger.
      const elsewhere =
        (event.type === 'click' && event.detail === 0) || ('pointerType' in event && event.pointerType === 'touch')
      const last = Math.max(changed.current, elsewhere ? 0 : cameUnderPointer(button))
      // One from before the change can come late, when the window was busy.
      return Math.min(performance.now(), event.timeStamp) < last + MEANT_MS
    }
    const down = (event: PointerEvent) => {
      lookUnderPointer()
      held = early(event)
    }
    const click = (event: MouseEvent) => {
      // A click with the keys has no pointer that went down before it.
      const before = held && event.detail > 0
      held = false
      if (!before && !early(event)) return
      event.preventDefault()
      event.stopPropagation()
    }

    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(change)
    sizes?.observe(box)
    box.addEventListener('pointerenter', enter)
    box.addEventListener('pointerleave', out)
    box.addEventListener('pointerdown', down, true)
    box.addEventListener('click', click, true)
    return () => {
      sizes?.disconnect()
      ends()
      leave()
      box.removeEventListener('pointerenter', enter)
      box.removeEventListener('pointerleave', out)
      box.removeEventListener('pointerdown', down, true)
      box.removeEventListener('click', click, true)
    }
  }, [])
}
