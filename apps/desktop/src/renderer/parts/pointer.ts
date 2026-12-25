// Which button the pointer is on, and whether the user moved it there or the button came under it by itself, like when an
// answer that is being written moves a list. One for the whole window, and from its beginning: a part of the screen that
// comes later has to know where the pointer rested before. A finger is none of this, because it is nowhere before it
// touches something.

/** So much a hand that presses moves the pointer without wanting to. */
const SHAKE = 6
/**
 * After so long without a word the pointer rested, or it went where a page is not told of it, like over a menu of the
 * system, over a page inside this one or over another app.
 */
const REST_MS = 100

/** Where the pointer is. `null`: it did nothing in this window yet, so nobody knows what it was on. */
let at: { x: number; y: number } | null = null
/** The button that it is on, as far as anybody looked. */
let on: Element | null = null
/** When that one came under it by itself. `0`: the user moved the pointer to it. */
let since = 0
/** Where the movement began that it is in, and when it last moved. */
let from = { x: 0, y: 0 }
let told = Number.NEGATIVE_INFINITY
/** How many parts of the screen want to know it now. */
let wanted = 0
let follows = false

export const buttonOf = (element: Element | null): Element | null => element?.closest('button') ?? null

/** Looks what stands under the pointer now. Another button than before came there by itself. */
export function lookUnderPointer(): void {
  if (!at) return
  // Not there without a window that draws, like in tests.
  const now = buttonOf(document.elementFromPoint?.(at.x, at.y) ?? null)
  if (now === on) return
  on = now
  since = performance.now()
}

/** When this button came under the pointer by itself. `0`: the user moved the pointer to it, or it is not on it. */
export const cameUnderPointer = (button: Element | null): number => (button && button === on ? since : 0)

function moved(event: PointerEvent): void {
  if (event.pointerType === 'touch') return
  // What came under it since the last frame came before the user moved it.
  if (wanted > 0) lookUnderPointer()
  const { clientX: x, clientY: y, target } = event
  // One can come also when only the page moved.
  if (at?.x === x && at.y === y) return
  at = { x, y }
  // A window that was busy is told of a whole movement at once, with its steps.
  const steps = event.getCoalescedEvents?.() ?? []
  for (const step of steps.length > 0 ? steps : [event]) {
    if (step.timeStamp - told > REST_MS) from = { x: step.clientX, y: step.clientY }
    told = step.timeStamp
  }
  const button = target instanceof Element ? buttonOf(target) : null
  if (button === on) return
  on = button
  // Only a movement brings the user to a button: neither the shake of the hand that presses, when a button came to stand
  // beside the pointer, nor a press where nobody saw the pointer go.
  since = Math.hypot(x - from.x, y - from.y) > SHAKE ? 0 : performance.now()
}

/** Knows the pointer from now on. The app begins with it, and whoever needs it makes sure of it. */
export function followPointer(): void {
  if (follows) return
  follows = true
  // Before every part of the page, so that these ask about what it says already.
  window.addEventListener('pointermove', moved, true)
  window.addEventListener('pointerdown', moved, true)
}

/** While a part of the screen needs it: also what came under the pointer just before it moves. Gives what ends it. */
export function watchPointer(): () => void {
  followPointer()
  wanted++
  return () => {
    wanted--
  }
}
