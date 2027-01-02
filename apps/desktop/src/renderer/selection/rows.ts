// The rows of tasks as they stand on the page. A row is the button that opens its task, with `data-select` and the id of
// the task, and beside it, in the same line, stands its box. In which order tasks stand and which of them the screen shows
// is read from the page itself, so that it is so for every layout: a column that is folded or that a narrow window leaves
// out is there and shows nothing, and neither does what lies under a chat or another page.

const ROW = '[data-select]'
const BOX = '[data-select-box]'
/** What a range stays in: a column of the Board, else the whole place. */
const LIST = '[data-column]'

const shows = (element: Element): boolean =>
  element.closest('[inert]') === null && (element.checkVisibility?.() ?? true)

const idOf = (row: HTMLElement): string => row.dataset.select ?? ''

/** The rows in it that the screen shows, also those that are scrolled away. */
const rowsIn = (within: ParentNode): HTMLElement[] => [...within.querySelectorAll<HTMLElement>(ROW)].filter(shows)

/** The tasks of these rows, each once: one that needs the user twice has two cards. */
export const tasksIn = (within: ParentNode): string[] => [...new Set(rowsIn(within).map(idOf))]

/** A row of a place, and the list in which a range from it goes. */
export interface Row {
  id: string
  element: HTMLElement
  list: Element
}

/** The row that a press was for. `box`: it was on the box beside it. `null`: on something else, like its ···. */
export function rowAt(target: EventTarget | null, place: Element): (Row & { box: boolean }) | null {
  const hit = target instanceof Element ? target.closest<HTMLElement>(`${ROW}, ${BOX}`) : null
  // A menu that a row opened is drawn elsewhere on the page, and its presses are none of the row.
  if (!hit || !place.contains(hit)) return null
  const box = !hit.matches(ROW)
  const element = box ? hit.parentElement?.querySelector<HTMLElement>(ROW) : hit
  if (!element) return null
  const list = element.closest(LIST)
  return { id: idOf(element), element, box, list: list && place.contains(list) ? list : place }
}

/** The row below or above it in its list. */
export function rowBeside({ element, list }: Row, step: 1 | -1): Row | null {
  const rows = rowsIn(list)
  const next = rows[rows.indexOf(element) + step]
  return next && rows.includes(element) ? { id: idOf(next), element: next, list } : null
}
