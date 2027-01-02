import { type Pane, paneOf } from '../parts/pane.ts'
import { beganAt, MEANT_MS } from '../voice/presses.ts'

// A chat comes in from the right under the pointer that opened it, and its "Allow" can stand just there. So no press counts
// there that was meant for what was on the screen before: not in the moment after the chat came, not the second half of a
// double click, which a slow one has later than that, and not a key that is still held down.

/** Until when nothing in a pane hears a press. */
const until = new Map<Pane, number>()

/** This pane shows something else since now, or somewhere else, which nobody has looked at yet. */
export const justCame = (pane: Pane): void => void until.set(pane, performance.now() + MEANT_MS)

const PRESSES = ['pointerdown', 'mousedown', 'click', 'auxclick', 'dblclick', 'keydown'] as const

const isField = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest('input, textarea, [contenteditable]') !== null

const swallow = (event: Event): void => {
  // The press of the mouse that comes of this one is what would take the keys, and it is swallowed by itself.
  if (event.type !== 'pointerdown') event.preventDefault()
  event.stopImmediatePropagation()
}

/** Looks at each press before anything else does. Gives what ends it. */
export function guardPresses(): () => void {
  /** Where the pointer went down last, when, and how often in a row it did so in that pane. */
  let down: { pane: Pane | null; at: number; times: number } = { pane: null, at: 0, times: 0 }
  /** What had the keys when the one that is held down now was pressed. */
  let held: EventTarget | null = null
  const key = (event: KeyboardEvent, pane: Pane | null) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    if (!event.repeat) held = event.target
    if (!pane) return
    // One that is held down is only for what it was pressed on, and not for what came in its place since.
    if (event.repeat && event.target !== held) return swallow(event)
    // A space that somebody writes is a letter and presses nothing.
    if (event.key === ' ' && isField(event.target)) return
    if (beganAt(event) < (until.get(pane) ?? 0)) swallow(event)
  }
  const press = (event: Event) => {
    const pane = event.target instanceof Element ? paneOf(event.target) : null
    if (event instanceof KeyboardEvent) return key(event, pane)
    if (event.type === 'pointerdown')
      down = { pane, at: beganAt(event), times: down.pane === pane ? down.times + 1 : 1 }
    /** The how manieth click in a row it is. What a program presses for the user counts none. */
    const count = event instanceof MouseEvent && event.type !== 'pointerdown' ? event.detail : 0
    if (count > 1 && count > down.times) return swallow(event)
    const began = count > 0 ? down.at : beganAt(event)
    if (pane && began < (until.get(pane) ?? 0)) swallow(event)
  }
  for (const what of PRESSES) window.addEventListener(what, press, true)
  return () => {
    for (const what of PRESSES) window.removeEventListener(what, press, true)
    until.clear()
  }
}

/**
 * For a button that brings something else under the pointer, like the way to another place of a chat: the clicks that follow
 * this one in a row, as of a double click, are not meant for what stands there then.
 */
export function onlyThisClick(): void {
  const row = new AbortController()
  const next = (event: MouseEvent) => (event.detail > 1 ? swallow(event) : row.abort())
  for (const what of ['mousedown', 'click', 'dblclick'] as const)
    window.addEventListener(what, next, { capture: true, signal: row.signal })
}
