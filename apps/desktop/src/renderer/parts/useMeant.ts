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
  // Something can cover only a part of it. Where nothing is drawn, nothing covers it.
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
 * so wherever the pointer was meanwhile, which a window is not always told. A button that only shows something, like the
 * task of a row, says so with `data-shows`: whoever scrolls to it need not wait. Gives the ref for that part. `key`: what
 * its buttons are about, where that can change while they stay in their place.
 */
export function useMeant(key: string): RefCallback<HTMLElement> {
  const changed = useRef(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key is what says that something changed
  useLayoutEffect(() => {
    changed.current = performance.now()
  }, [key])
  return useCallback<RefCallback<HTMLElement>>((box) => {
    if (!box) return
    /** Nobody has seen any of it yet. */
    const comes = () => {
      changed.current = performance.now()
    }
    comes()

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
    // Where nothing is drawn, like in most tests, nothing moves by itself, and it only looks at a press.
    const looks = 'elementFromPoint' in document ? setInterval(look, LOOK_MS) : undefined

    // One from before a change can come late, when the window was busy.
    const timeOf = (event: Event) => Math.min(performance.now(), event.timeStamp)
    /** The button that the pointer went down on, wherever in the window, and the one of the press before that. */
    let pressed: Element | null = null
    let before: Element | null = null
    /** When it went down, and since when that button stood there: the click is of that moment, however late it comes. */
    let at = 0
    let stood = 0
    /** The click before this one reached nothing. */
    let held = false
    const down = (event: PointerEvent) => {
      before = pressed
      pressed = buttonOf(event.target)
      at = timeOf(event)
      look()
      stood = (pressed && places.get(pressed)?.since) ?? 0
    }
    const click = (event: MouseEvent) => {
      const button = buttonOf(event.target)
      // The keys press the button that has the focus, wherever it stands.
      const keys = event.detail === 0
      const [began, since] = keys ? [timeOf(event), changed.current] : [at, Math.max(changed.current, stood)]
      const early = began < since + MEANT_MS && !button?.hasAttribute('data-shows')
      // The second half of a double click is of the first one, so it means no more than that did: that one came too early,
      // or was for something else, like a menu that closed with it, of which only the system may know.
      const half = event.detail > 1 && (held || before !== button)
      held = early || half || (!keys && pressed !== button)
      if (!held) return
      event.preventDefault()
      event.stopPropagation()
    }
    // On the window, before any part of the page takes a press for itself.
    window.addEventListener('pointerdown', down, true)
    box.addEventListener('click', click, true)
    // A window that was hidden comes back all at once, like from under something that covered all of it.
    document.addEventListener('visibilitychange', comes)
    return () => {
      clearInterval(looks)
      window.removeEventListener('pointerdown', down, true)
      box.removeEventListener('click', click, true)
      document.removeEventListener('visibilitychange', comes)
    }
  }, [])
}
