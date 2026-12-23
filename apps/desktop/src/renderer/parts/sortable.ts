import { type CSSProperties, type PointerEvent, useEffect, useRef, useState } from 'react'
import { landingOf, type Place, placeOf, shiftsOf } from './sorting.ts'

// Moving things in a list by dragging them: the one that is dragged follows the pointer, the others glide out of its way,
// and when it is let go it glides into its place. Without the drag of the browser, which shows a picture of the row and
// lets the others jump.

/** How far the pointer moves before a press is a drag, so that a click stays a click. */
export const START_PX = 4
/** How long the others take to make room, and the dragged one to land. */
export const GLIDE_MS = 180
const GLIDE = `transform ${GLIDE_MS}ms cubic-bezier(0.2, 0, 0, 1)`
/** How long a new order waits to be saved by the owner of the list. */
const SAVE_MS = 5_000

interface Drag {
  from: number
  to: number
  moved: number
  places: Place[]
  /** It is let go and glides into its place. */
  landing: boolean
}

/** The click at the end of a drag is no click on what was dragged. */
export function swallowClick(): void {
  const swallow = (click: MouseEvent) => {
    click.stopPropagation()
    click.preventDefault()
  }
  window.addEventListener('click', swallow, { capture: true, once: true })
  setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0)
}

/**
 * The parts of a list that can be put in another order by dragging. `keys` are the items in the order they have now;
 * `onMove` gets the new order, and until `keys` have it the list is shown in it, so that nothing jumps back meanwhile.
 */
export function useSortable({
  axis,
  keys,
  onMove,
}: {
  axis: 'x' | 'y'
  keys: string[]
  onMove: (order: string[], from: number, to: number) => void
}) {
  const items = useRef(new Map<string, HTMLElement>())
  const [drag, setDrag] = useState<Drag | null>(null)
  /** The order after a drop, while the owner of the list saves it. */
  const [waiting, setWaiting] = useState<string[] | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  const order = waiting
    ? [...waiting.filter((key) => keys.includes(key)), ...keys.filter((key) => !waiting.includes(key))]
    : keys
  const joined = keys.join('\n')
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new order of the owner ends the waiting
  useEffect(() => setWaiting(null), [joined])

  const along = (event: { clientX: number; clientY: number }) => (axis === 'x' ? event.clientX : event.clientY)

  const press = (key: string) => (event: PointerEvent) => {
    if (event.button !== 0 || drag) return
    const from = order.indexOf(key)
    if (from === -1) return
    const at = along(event)
    let current: Drag | null = null
    const move = (moving: globalThis.PointerEvent) => {
      const moved = along(moving) - at
      if (!current && Math.abs(moved) < START_PX) return
      if (!current) {
        const places = order.map((each) => {
          const box = items.current.get(each)?.getBoundingClientRect()
          return box
            ? { start: axis === 'x' ? box.left : box.top, size: axis === 'x' ? box.width : box.height }
            : { start: 0, size: 0 }
        })
        current = { from, to: from, moved: 0, places, landing: false }
        document.body.dataset.dragging = ''
      }
      moving.preventDefault()
      current = { ...current, moved, to: placeOf(current.places, from, moved) }
      setDrag(current)
    }
    const end = (ended: globalThis.PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      if (!current) return
      delete document.body.dataset.dragging
      swallowClick()
      const { from: start, to } = ended.type === 'pointercancel' ? { ...current, to: current.from } : current
      setDrag({ ...current, to, landing: true })
      clearTimeout(timer.current)
      timer.current = setTimeout(() => {
        setDrag(null)
        if (to === start) return
        const next = [...order]
        const [key] = next.splice(start, 1)
        if (key !== undefined) next.splice(to, 0, key)
        setWaiting(next)
        onMove(next, start, to)
        // When the owner could not save it, the list shows its own order again.
        timer.current = setTimeout(() => setWaiting(null), SAVE_MS)
      }, GLIDE_MS)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
  }

  const shifts = drag ? shiftsOf(drag.places, drag.from, drag.to) : []
  const translate = (by: number) => (axis === 'x' ? `translateX(${by}px)` : `translateY(${by}px)`)

  return {
    /** The keys in the order to show them. */
    order,
    /** Whether this one is dragged now. */
    isDragged: (key: string) => drag !== null && order[drag.from] === key,
    dragging: drag !== null,
    /** For the element of each item: where it is, and how it is moved while another is dragged. */
    item: (key: string) => {
      const index = order.indexOf(key)
      let style: CSSProperties | undefined
      if (drag && index === drag.from) {
        const by = drag.landing ? landingOf(drag.places, drag.from, drag.to) : drag.moved
        style = { transform: translate(by), transition: drag.landing ? GLIDE : 'none', zIndex: 2, position: 'relative' }
      } else if (drag) {
        style = { transform: translate(shifts[index] ?? 0), transition: GLIDE }
      }
      return {
        ref: (element: HTMLElement | null) => {
          if (element) items.current.set(key, element)
          else items.current.delete(key)
        },
        style,
      }
    },
    /** For what is pressed to drag it: the handle, or the whole item. */
    handle: (key: string) => ({ onPointerDown: press(key) }),
  }
}
