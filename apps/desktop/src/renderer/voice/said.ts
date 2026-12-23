import { rangeOf } from '../composer/editor.ts'

// How words that were said come into a composer: never by taking the keys from where the user writes, and for a moment
// in the colour of the voice, so that they see what to read before they send it.

/** What has the keys for itself, like the terminal, a page in the chat, or a question that lies over it. */
const KEYS = 'textarea, input, select, iframe, webview'
const OVER = '[role="dialog"], [role="alertdialog"], [role="menu"]'

/** Whether the keys belong to something outside this part of the screen, which would lose them to it. */
export function writesElsewhere(part: HTMLElement | null): boolean {
  const field = document.activeElement
  if (!(field instanceof HTMLElement) || part?.contains(field)) return false
  return field.matches(KEYS) || field.isContentEditable || field.closest(OVER) !== null
}

const NAME = 'vecdo-said'
const SHOWN_MS = 1_600

/** Shows which words of a box just came in, without changing them (Voice.module.css). */
export function showSaid(box: HTMLElement | null, from: number, to: number): void {
  if (!box || typeof Highlight === 'undefined') return
  const said = new Highlight(rangeOf(box, from, to))
  CSS.highlights.set(NAME, said)
  setTimeout(() => {
    if (CSS.highlights.get(NAME) === said) CSS.highlights.delete(NAME)
  }, SHOWN_MS)
}
