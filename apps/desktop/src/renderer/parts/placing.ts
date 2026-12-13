// Where a popup goes, as numbers: no DOM here, so that tests can check it. `placement.ts` puts it on the screen.

// Where a menu or a card opens next to the button that opened it. One rule for all of them: below the button when it
// fits there, else above it when there is more room there, never out of the window. Before this, each one had its own,
// and the menus under the composer always opened below, also at the bottom of the window, where they were cut off.

/** How far from its button a popup opens. */
export const GAP = 6
/** How close to the edges of the window it may reach. */
export const MARGIN = 16

export interface Box {
  top: number
  bottom: number
  left: number
  right: number
}

export interface Placement {
  above: boolean
  /** Its top when it is below the button, so that it grows down, away from the button. */
  top?: number
  /** From the bottom of the window when it is above the button, so that it grows up, away from the button. */
  bottom?: number
  left: number
  /** The room it has. More rows than fit scroll. */
  maxHeight: number
  /** It is beside what opened it, see `besidePlacementOf`, and not above or below it. */
  beside?: true
}

/** Where a popup of `size` goes next to `button` in a window of `view`, lined up with the left or right edge of it. */
export function placementOf(
  button: Box,
  size: { width: number; height: number },
  view: { width: number; height: number },
  align: 'left' | 'right' = 'left',
): Placement {
  const below = view.height - button.bottom - GAP - MARGIN
  const above = button.top - GAP - MARGIN
  const up = size.height > below && above > below
  const wanted = align === 'right' ? button.right - size.width : button.left
  const left = Math.max(MARGIN, Math.min(wanted, view.width - MARGIN - size.width))
  return up
    ? { above: true, bottom: view.height - button.top + GAP, left, maxHeight: Math.max(0, above) }
    : { above: false, top: button.bottom + GAP, left, maxHeight: Math.max(0, below) }
}

/**
 * How far above its line a card beside it starts: the pointer that goes from the line onto the card may drift up a
 * little on its way, and still comes onto it.
 */
export const RISE = 6

/**
 * Where a card goes that must not cover what is under its line, like what came to main, whose line has the changed files
 * under it: left of the line, with its top `RISE` above the line's, and moved up further only as far as the window asks.
 * `edge`: the left edge of what the line is in, like its panel, when the card stays clear of all of that. `from`: the
 * left edge of what the card may lie over, like the chat beside the panel, so that it is never over what is before
 * that, like the sidebar. `null` when it has no room there, like in a panel as wide as the window, or beside a chat
 * that is narrower than the card: then it opens like every popup, by `placementOf`.
 */
export function besidePlacementOf(
  line: Box,
  size: { width: number; height: number },
  view: { width: number; height: number },
  edge = line.left,
  from = 0,
): Placement | null {
  const left = edge - GAP - size.width
  if (left < Math.max(MARGIN, from)) return null
  // It ends at the margin of the window, or with a line that ends lower, in the last pixels of the window: the pointer
  // that goes left from such a line still comes onto it.
  const end = Math.max(view.height - MARGIN, Math.min(line.bottom, view.height))
  const top = Math.max(MARGIN, Math.min(line.top - RISE, end - size.height))
  return { above: false, beside: true, top, left, maxHeight: Math.max(0, view.height - 2 * MARGIN) }
}

/** How far the rows of a menu are from its edge: its padding and its border. */
export const MENU_INSET = 9

/**
 * Where a menu beside another goes, like Sort by of the sidebar or Model of the models: right of it when it fits there,
 * else left of it. Its first row is level with the row that opened it (`level: 'first'`), or its last row
 * (`level: 'last'`, for rows at the bottom of a menu), and it never leaves the window.
 */
export function sidePlacementOf(
  menu: Box,
  row: Box,
  size: { width: number; height: number },
  view: { width: number; height: number },
  level: 'first' | 'last' = 'first',
): { top: number; left: number } {
  const right = menu.right + GAP
  const left = right + size.width + MARGIN > view.width ? Math.max(MARGIN, menu.left - GAP - size.width) : right
  const wanted = level === 'first' ? row.top - MENU_INSET : row.bottom + MENU_INSET - size.height
  const top = Math.max(MARGIN, Math.min(wanted, view.height - MARGIN - size.height))
  return { top, left }
}
