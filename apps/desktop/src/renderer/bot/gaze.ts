// Where the character of Vecdo Bot looks (Character.tsx): at the pointer, and at the last letter while the user writes.
// It only knows where that is, never what is written there, and tells nobody.

/** A point of the window. */
export interface Point {
  x: number
  y: number
}

/** How far its eyes go at most, on its drawing of 100 × 100. */
const RIGHT = 6
const DOWN = 5

/**
 * Where its eyes go for a point so many pixels to the right of its face and below it. Close to it a little way turns
 * them already, and from afar only the direction counts. In small steps, so that not every pixel draws it again.
 */
export function gazeTo(right: number, down: number): Point {
  const far = Math.hypot(right, down) + 60
  const step = (share: number) => Math.round(share * 5) / 5
  return { x: step((right / far) * RIGHT), y: step((down / far) * DOWN) }
}

/** Where the cursor stands in what the user writes. `null`: they write nothing. */
export function cursorPoint(): Point | null {
  const selection = document.getSelection()
  const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null
  const node = range?.endContainer
  if (!range || !node || !document.activeElement?.contains(node)) return null
  // jsdom, in which the tests draw whole pages, has none of a range.
  const at = [...(range.getClientRects?.() ?? [])].at(-1)
  if (at) return { x: at.right, y: (at.top + at.bottom) / 2 }
  // An empty line has no letters to stand beside.
  const line = (node instanceof Element ? node : node.parentElement)?.getBoundingClientRect()
  return line ? { x: line.left, y: line.bottom } : null
}
