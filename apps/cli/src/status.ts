import type { StatusKind, StatusSection } from '@vecdo/protocol'

/** One mark each, so that a kind is told without its colour too, like on a terminal without colours. */
export const STATUS_MARKS: Record<StatusKind, string> = {
  done: '✓',
  running: '◐',
  left: '○',
  decide: '!',
  know: 'i',
  other: '•',
}

/** The colours of the kinds, the same as in the app. */
export const STATUS_COLOURS: Record<StatusKind, string> = {
  done: '#4CC38A',
  running: '#E8C547',
  left: '#8E8E98',
  decide: '#F97316',
  know: '#7FA7F8',
  other: '#E879C6',
}

/**
 * Where the task stands, as lines for the terminal: each kind with its mark and title in its colour, and its points
 * under it with the mark.
 */
export function statusText(status: StatusSection[], paint: (kind: StatusKind, text: string) => string): string {
  return status
    .map(({ kind, title, items }) =>
      [
        paint(kind, `${STATUS_MARKS[kind]} ${title}`),
        ...items.map((item) => `  ${paint(kind, STATUS_MARKS[kind])} ${item}`),
      ].join('\n'),
    )
    .join('\n\n')
}

/** A colour of the screen, when the terminal shows colours. */
export function trueColour(hex: string, text: string, enabled: boolean): string {
  if (!enabled) return text
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16))
  return `\x1b[38;2;${r};${g};${b}m${text}\x1b[39m`
}
