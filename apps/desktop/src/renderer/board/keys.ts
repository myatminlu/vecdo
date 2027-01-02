import type { KeyboardEvent } from 'react'

// The keys on the Board: Tab goes from card to card as everywhere, and the arrows go straight to the one below, above or
// in the column beside, so that nobody has to pass a hundred of them. What a card is comes from its place on the page, so
// that this fits another layout too, like the list beside the chat of Vecdo Bot (SideList.tsx).

const CARD = '[data-card]'
const COLUMN = '[data-column]'

/**
 * Whether it shows: a column that is folded, that a narrow window leaves out or that lies under a chat is on the page all
 * the same.
 */
const shows = (element: Element): boolean =>
  (element.checkVisibility?.() ?? true) && element.closest('[inert]') === null

const cardsOf = (column: Element): HTMLElement[] => [...column.querySelectorAll<HTMLElement>(CARD)].filter(shows)

const middleOf = (element: Element): number => {
  const { top, height } = element.getBoundingClientRect()
  return top + height / 2
}

/** The card that an arrow goes to from this one. `null`: there is none that way. */
export function cardAt(key: string, from: HTMLElement): HTMLElement | null {
  const column = from.closest(COLUMN)
  if (!column) return null
  const cards = cardsOf(column)
  if (key === 'ArrowDown') return cards[cards.indexOf(from) + 1] ?? null
  if (key === 'ArrowUp') return cards[cards.indexOf(from) - 1] ?? null
  if (key !== 'ArrowRight' && key !== 'ArrowLeft') return null
  const columns = [...(column.parentElement?.querySelectorAll(COLUMN) ?? [])]
  const at = columns.indexOf(column)
  const that = key === 'ArrowRight' ? columns.slice(at + 1) : columns.slice(0, at).toReversed()
  // The one at the same height, in the next column that has any.
  const there = that.map(cardsOf).find(({ length }) => length > 0) ?? []
  const middle = middleOf(from)
  return there.toSorted((a, b) => Math.abs(middleOf(a) - middle) - Math.abs(middleOf(b) - middle))[0] ?? null
}

/** For what holds the columns: an arrow goes from the card that has the keyboard to another one. */
export function onCardKeys(event: KeyboardEvent<HTMLElement>): void {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const { target } = event
  const to = target instanceof HTMLElement && target.matches(CARD) ? cardAt(event.key, target) : null
  if (!to) return
  event.preventDefault()
  to.focus()
}

/** The next card of the same column, or the one before: where the keyboard goes when a card is taken away. */
export function cardBeside(from: HTMLElement): HTMLElement | null {
  const card = from.closest('li')?.querySelector<HTMLElement>(CARD)
  return card ? (cardAt('ArrowDown', card) ?? cardAt('ArrowUp', card)) : null
}
