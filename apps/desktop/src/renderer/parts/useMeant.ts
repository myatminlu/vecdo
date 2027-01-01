import { type RefCallback, useCallback, useLayoutEffect, useRef } from 'react'
import { beganAt, MEANT_MS } from '../voice/presses.ts'

/** So often it looks where the buttons stand. It does once more at every press, and when their part is made anew. */
const LOOK_MS = 100
/** A button that moved by less stands where it stood. */
const SAME_PX = 2

/** Where nothing is drawn, like in most tests, what is there is seen at once, and nothing moves by itself. */
const draws = () => 'elementFromPoint' in document

/**
 * The second half of a double click: the first half took a row away, and the one that came into its place is not meant. That
 * is the least to look at where a press takes a row away. `useMeant` looks at more.
 */
export const isSecondHalf = (event: { detail: number }): boolean => event.detail > 1

/** Where a button stands, what of it is in sight, and since when the user sees it so. */
interface Place {
  sides: number[]
  seen: string
  since: number
}

const buttonOf = (target: EventTarget | null): Element | null =>
  target instanceof Element ? target.closest('button') : null

function placeOf(button: Element): Omit<Place, 'since'> {
  // One that shows only while the pointer is on its row comes with the pointer. What the user saw there before is the row.
  const stands = button.closest('[data-stands]') ?? button
  const { left, top, width, height } = stands.getBoundingClientRect()
  // Something can cover only a part of it, and a part can be outside the window, where nothing is.
  const seen = [0.25, 0.75].flatMap((across) =>
    [0.25, 0.75].map((down) => {
      const point = [left + width * across, top + height * down] as const
      return !draws() || stands.contains(document.elementFromPoint(...point)) ? '+' : '-'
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
 * task of a row, says so with `data-shows`: whoever scrolls to it need not wait. A row whose buttons show only while the
 * pointer is on it says so with `data-stands`: then it is the row that has to stand still. Gives the ref for that part.
 * `key`: what its buttons are about, where that can change while they stay in their place.
 */
export function useMeant(key: string): RefCallback<HTMLElement> {
  /** Since when the user sees what the buttons are about. */
  const changed = useRef(0)
  /** Looks where the buttons stand now, while the part is there. */
  const looksNow = useRef<(() => void) | null>(null)
  /** Nobody has seen what is there now before the window drew it, which a busy one does late. */
  const comes = useCallback(() => {
    const drawn = () => {
      changed.current = performance.now()
    }
    if (!draws()) return drawn()
    changed.current = Number.POSITIVE_INFINITY
    requestAnimationFrame(drawn)
  }, [])
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key is what says that something changed
  useLayoutEffect(comes, [key])
  // What goes away and comes back while the window is busy did not stand there all the time. Only once all of the page is
  // as it will be drawn, because a chat that follows its end is moved after its parts.
  useLayoutEffect(() => queueMicrotask(() => looksNow.current?.()))
  return useCallback<RefCallback<HTMLElement>>(
    (box) => {
      if (!box) return
      comes()

      const places = new WeakMap<Element, Place>()
      /** A place counts from when the window draws it (`drawn`), and until then nobody has seen it. */
      const look = (drawn: boolean) => {
        for (const button of box.querySelectorAll('button')) {
          const now = placeOf(button)
          const last = places.get(button)
          const stays =
            last?.seen === now.seen && last.sides.every((side, n) => Math.abs(side - (now.sides[n] ?? 0)) <= SAME_PX)
          const place = stays ? last : { ...now, since: Number.POSITIVE_INFINITY }
          if (drawn) place.since = Math.min(place.since, performance.now())
          places.set(button, place)
        }
      }
      const lookNow = () => look(!draws())
      looksNow.current = lookNow
      let timer: ReturnType<typeof setTimeout> | undefined
      let frame = 0
      /** Again and again as the window draws. One that is hidden draws nothing. */
      const looks = () => {
        look(true)
        timer = setTimeout(() => {
          frame = requestAnimationFrame(looks)
        }, LOOK_MS)
      }
      if (draws()) frame = requestAnimationFrame(looks)

      /** The button that the pointer went down on, wherever in the window. */
      let pressed: Element | null = null
      /** When that was, and since when that button stood there: the click is of that moment, however late it comes. */
      let at = 0
      let stood = 0
      /** The button that this press reached, and the one that the press before it did. One that is off hears no click. */
      let reached: Element | null = null
      let before: Element | null = null
      const down = (event: PointerEvent) => {
        before = reached
        reached = null
        pressed = buttonOf(event.target)
        at = beganAt(event)
        lookNow()
        stood = (pressed && places.get(pressed)?.since) ?? 0
      }
      const click = (event: MouseEvent) => {
        const button = buttonOf(event.target)
        // The keys press the button that has the focus, wherever it stands.
        const keys = event.detail === 0
        const [began, since] = keys ? [beganAt(event), changed.current] : [at, Math.max(changed.current, stood)]
        const early = began < since + MEANT_MS && !button?.hasAttribute('data-shows')
        // The second half of a double click is of the first one, so it means no more than that did: that one came too
        // early, or was for something else, like a menu that closed with it, of which only the system may know.
        const half = event.detail > 1 && before !== button
        if (early || half || (!keys && pressed !== button)) {
          event.preventDefault()
          event.stopPropagation()
        } else reached = button
      }
      // On the window, before any part of the page takes a press for itself.
      window.addEventListener('pointerdown', down, true)
      box.addEventListener('click', click, true)
      // A window that was hidden comes back all at once, like from under something that covered all of it.
      document.addEventListener('visibilitychange', comes)
      return () => {
        looksNow.current = null
        clearTimeout(timer)
        cancelAnimationFrame(frame)
        window.removeEventListener('pointerdown', down, true)
        box.removeEventListener('click', click, true)
        document.removeEventListener('visibilitychange', comes)
      }
    },
    [comes],
  )
}
