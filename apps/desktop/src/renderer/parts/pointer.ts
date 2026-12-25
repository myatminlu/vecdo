// Which button the pointer is on, and whether the user moved it there or the button came under it by itself, like when an
// answer that is being written moves a list. One for the whole window, and from its beginning: a part of the screen that
// comes later has to know where the pointer rested before. A finger is none of this, because it is nowhere before it
// touches something.

/** Where the pointer is. `null`: it did nothing in this window yet, so nobody knows what it was on. */
let at: { x: number; y: number } | null = null
/** The button that it is on, as far as anybody looked. */
let on: Element | null = null
/** When that one came under it by itself. `0`: the user moved the pointer to it. */
let since = 0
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

function moved({ clientX: x, clientY: y, target, pointerType }: PointerEvent): void {
  if (pointerType === 'touch') return
  // What came under it since the last frame came before the user moved it.
  if (wanted > 0) lookUnderPointer()
  const button = target instanceof Element ? buttonOf(target) : null
  // One can come also when only the page moved, and the hand that presses moves it a little on the same button.
  if ((at?.x !== x || at.y !== y) && button !== on) {
    on = button
    since = at ? 0 : performance.now()
  }
  at = { x, y }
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
