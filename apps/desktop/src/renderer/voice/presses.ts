// Talk can put another task on the screen, also one that asks for a permission, while the user is about to press something.

/** So long what the user presses was still meant for what was on the screen before. */
export const MEANT_MS = 500
const PRESSES = ['pointerdown', 'mousedown', 'click', 'auxclick', 'dblclick', 'keydown'] as const

/**
 * When a press began, by the clock of the window: one of before a change can come late, when the window was busy. A
 * program that presses for the user may give none, which the window tells as 0. That one is of now.
 */
export const beganAt = (event: Event): number =>
  Math.min(performance.now(), event.timeStamp || Number.POSITIVE_INFINITY)

let until = 0
/** When the pointer went down last: what comes of it, like its click, is of the same press, however long that is. */
let down = 0
let listens = false

function swallow(event: Event): void {
  if (event instanceof KeyboardEvent && event.key !== 'Enter' && event.key !== ' ') return
  if (event.type === 'pointerdown') down = beganAt(event)
  // A click that comes of the keys counts none, and is of no press of the pointer.
  const began = event instanceof MouseEvent && event.detail > 0 ? down : beganAt(event)
  if (began >= until) return
  event.preventDefault()
  event.stopImmediatePropagation()
}

/** The screen changes by itself now: what the user presses in this moment reaches nothing. */
export function ignorePresses(ms = MEANT_MS): void {
  until = performance.now() + ms
  if (listens) return
  listens = true
  for (const press of PRESSES) window.addEventListener(press, swallow, true)
}
