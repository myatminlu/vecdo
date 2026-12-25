import { type RefCallback, useCallback, useLayoutEffect, useRef } from 'react'
import { MEANT_MS } from '../voice/presses.ts'

/** So often it looks where the buttons stand. Every press looks once more. */
const LOOK_MS = 100
/** A button that moved by less stands where it stood. */
const SAME_PX = 2

/** Where a button stands, what of it is in sight, and since when. */
interface Place {
  sides: number[]
  seen: string
  since: number
}

const buttonOf = (target: EventTarget | null): Element | null =>
  target instanceof Element ? target.closest('button') : null

function placeOf(button: Element): Omit<Place, 'since'> {
  const { left, top, width, height } = button.getBoundingClientRect()
  // Something can cover only a part of it. What is not there without a window that draws, like in tests, covers nothing.
  const seen = [0.25, 0.75].flatMap((across) =>
    [0.25, 0.75].map((down) => {
      const there = document.elementFromPoint?.(left + width * across, top + height * down)
      return there && buttonOf(there) !== button ? '-' : '+'
    }),
  )
  return { sides: [left, top, left + width, top + height], seen: seen.join('') }
}

/**
 * For a part of the screen in which one press lets something happen that nobody can take back, like the list of what is
 * set aside for the user. A button there hears a press only when it stood in its place for a moment, with nothing over
 * it: an earlier one was meant for what the user saw there before. That is so however it came there: because the list
 * changed, because something over the list grew or went, or because a card or a page that covered it is gone. And it is
 * so wherever the pointer was meanwhile, which a window is not always told. Gives the ref for that part. `key`: what its
 * buttons are about, where that can change while they stay in their place.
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

    const places = new WeakMap<Element, Place>()
    const look = () => {
      const since = performance.now()
      for (const button of box.querySelectorAll('button')) {
        const now = placeOf(button)
        const last = places.get(button)
        const stays =
          last?.seen === now.seen && last.sides.every((side, n) => Math.abs(side - (now.sides[n] ?? 0)) <= SAME_PX)
        if (!stays) places.set(button, { ...now, since })
      }
    }
    look()
    const looks = setInterval(look, LOOK_MS)

    // A press from before a change can come late, when the window was busy.
    const early = (event: Event, since: number) => Math.min(performance.now(), event.timeStamp) < since + MEANT_MS
    /** The button that the pointer went down on, wherever in the window, and the one of the press before that. */
    let pressed: Element | null = null
    let before: Element | null = null
    /** It went down too early: its click is of the same press, however late it comes. */
    let held = false
    const down = (event: PointerEvent) => {
      before = pressed
      pressed = buttonOf(event.target)
      look()
      held = pressed !== null && early(event, places.get(pressed)?.since ?? 0)
    }
    const click = (event: MouseEvent) => {
      // The keys press the button that has the focus, wherever it stands.
      const pointed = event.detail > 0
      // The second half of a double click is of the first one, also when that closed a menu that only the system knows.
      const half = event.detail > 1 && before !== buttonOf(event.target)
      if (!early(event, changed.current) && !(pointed && (held || half))) return
      event.preventDefault()
      event.stopPropagation()
    }
    // On the window, before any part of the page takes a press for itself.
    window.addEventListener('pointerdown', down, true)
    box.addEventListener('click', click, true)
    return () => {
      clearInterval(looks)
      window.removeEventListener('pointerdown', down, true)
      box.removeEventListener('click', click, true)
    }
  }, [])
}
