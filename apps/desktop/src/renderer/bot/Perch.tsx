import { type CSSProperties, type PointerEvent, type ReactNode, useState } from 'react'
import { lessMotion } from '../appearance/prefs.ts'
import { START_PX, swallowClick } from '../parts/sortable.ts'
import styles from './Perch.module.css'

const KEY = 'vecdo.botPlace'

/** How far it leans back for every pixel that it was pulled, and at most, in degrees. */
const LEANS = 1.2
const LEANS_MOST = 16

/** So far to both sides of the middle of the edge there is no room for it beside a button that stands there. */
const MIDDLE = 0.25

const within = (value: number, least: number, most: number) => Math.min(most, Math.max(least, value))

/** Where the user put it on this computer: 0 is the left end of the box, 1 the right one, where it sits at first. */
function keptPlace(): number {
  const kept = Number(localStorage.getItem(KEY) ?? 1)
  return kept >= 0 && kept <= 1 ? kept : 1
}

/**
 * The edge of the message box, on which the character of Vecdo Bot sits once its chat has something to read, as the
 * owner chose on 2026-12-23. The user drags it to one side or the other, and there it stays. While they read higher up
 * it `hides` behind the box, so that it sits over no words. It gives way too where a button stands in the `middle`.
 */
export function Perch({ hides, middle, children }: { hides: boolean; middle: boolean; children: ReactNode }) {
  const [place, setPlace] = useState(keptPlace)
  const [held, setHeld] = useState(false)
  const isInWay = middle && !held && Math.abs(place - 0.5) < MIDDLE

  const press = (event: PointerEvent<HTMLDivElement>) => {
    const seat = event.currentTarget
    if (event.button !== 0 || !seat.parentElement) return
    const free = seat.parentElement.clientWidth - seat.offsetWidth
    const from = event.clientX
    let last = from
    let next: number | null = null
    const move = ({ clientX }: globalThis.PointerEvent) => {
      if (next === null) {
        // Until then it is a click, at which it laughs.
        if (Math.abs(clientX - from) < START_PX) return
        document.body.dataset.dragging = ''
        setHeld(true)
      }
      next = free > 0 ? within(place + (clientX - from) / free, 0, 1) : place
      setPlace(next)
      const leans = lessMotion() ? 0 : within((last - clientX) * LEANS, -LEANS_MOST, LEANS_MOST)
      seat.style.setProperty('--leans', `${leans}deg`)
      last = clientX
    }
    const end = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      if (next === null) return
      delete document.body.dataset.dragging
      swallowClick()
      seat.style.removeProperty('--leans')
      setHeld(false)
      localStorage.setItem(KEY, next.toFixed(3))
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
  }

  return (
    <div className={styles.edge}>
      <div
        className={styles.seat}
        style={{ '--place': place } as CSSProperties}
        data-held={held || undefined}
        data-hides={hides || isInWay || undefined}
        onPointerDown={press}
      >
        {children}
      </div>
    </div>
  )
}
