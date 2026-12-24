// Talk can put another task on the screen, also one that asks for a permission, while the user is about to press something.

/** So long what the user presses was still meant for what was on the screen before. */
export const MEANT_MS = 500
const PRESSES = ['pointerdown', 'mousedown', 'click', 'auxclick', 'dblclick', 'keydown'] as const

let until = 0
/** The pointer went down in that time: what comes of it, like its click, is of the same press. */
let held = false
let listens = false

function swallow(event: Event): void {
  if (event instanceof KeyboardEvent && event.key !== 'Enter' && event.key !== ' ') return
  // One of before can come late, when the window was busy with showing the other task.
  const early = performance.now() < until || event.timeStamp < until
  if (event.type === 'pointerdown') held = early
  if (!early && !(held && event instanceof MouseEvent)) return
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
