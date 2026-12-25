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
/** The pointer came to it by less than a hand shakes, so it may still be on its way there. */
let near = false
/** Where the movement began that it is in, and when it last moved. */
let from = { x: 0, y: 0 }
let told = Number.NEGATIVE_INFINITY
/** The parts of the screen that want to know it now, and how far down each was when that movement began. */
const parts = new Map<Element, number>()
let follows = false

const topOf = (part: Element): number => part.getBoundingClientRect().top
const buttonOf = (element: Element | null): Element | null => element?.closest('button') ?? null

// Not there without a window that draws, like in tests.
const buttonAt = (x: number, y: number): Element | null => buttonOf(document.elementFromPoint?.(x, y) ?? null)

/** Looks what stands under the pointer now. Another button than before came there by itself. */
export function lookUnderPointer(): void {
  if (!at) return
  const now = buttonAt(at.x, at.y)
  if (now === on) return
  on = now
  since = performance.now()
  near = false
}

/** When the button under the pointer came there by itself. `0`: the user moved the pointer to it. */
export const cameUnderPointer = (): number => since

/** Another button stood here when the user set out for it, because its part of the screen moved meanwhile. */
function stoodHere(button: Element | null, { x, y }: { x: number; y: number }): boolean {
  const [part, top] = [...parts].find(([one]) => one.contains(button)) ?? []
  if (!part || top === undefined) return false
  const before = buttonAt(x, y + topOf(part) - top)
  return before !== null && before !== button
}

function moved(event: PointerEvent): void {
  if (event.pointerType === 'touch') return
  // What came under it since the last frame came before the user moved it.
  if (parts.size > 0) lookUnderPointer()
  const { clientX: x, clientY: y, target } = event
  // One can come also when only the page moved.
  if (at?.x === x && at.y === y) return
  at = { x, y }
  // A window that was busy is told of a whole movement at once, with its steps.
  const steps = event.getCoalescedEvents?.() ?? []
  for (const step of steps.length > 0 ? steps : [event]) {
    if (step.timeStamp - told > REST_MS) {
      from = { x: step.clientX, y: step.clientY }
      for (const part of parts.keys()) parts.set(part, topOf(part))
    }
    told = step.timeStamp
  }
  const button = target instanceof Element ? buttonOf(target) : null
  // Only a movement brings the user to a button: neither the shake of the hand that presses, when a button came to stand
  // beside the pointer, nor a press where nobody saw the pointer go.
  const far = Math.hypot(x - from.x, y - from.y) > SHAKE
  if (button !== on) {
    on = button
    since = far && !stoodHere(button, at) ? 0 : performance.now()
    near = !far
  } else if (near && far) {
    since = 0
    near = false
  }
}

/** Knows the pointer from now on. The app begins with it, and whoever needs it makes sure of it. */
export function followPointer(): void {
  if (follows) return
  follows = true
  // Before every part of the page, so that these ask about what it says already.
  window.addEventListener('pointermove', moved, true)
  window.addEventListener('pointerdown', moved, true)
}

/** While this part of the screen needs it: also what came under the pointer just before it moves. Gives what ends it. */
export function watchPointer(part: Element): () => void {
  followPointer()
  parts.set(part, topOf(part))
  return () => void parts.delete(part)
}
