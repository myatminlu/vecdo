import type { KeyPress } from './tools.ts'

// Outside a Mac, Ctrl is the key of the app and that of the shell. Without React, so that tests can check it.

/** Where the keys write no Latin letters, like Burmese, the place of the key says which one it is, and nowhere else. */
const isLetter = (event: KeyPress, letter: string) =>
  /^[a-z]$/i.test(event.key) ? event.key.toLowerCase() === letter : event.code === `Key${letter.toUpperCase()}`

/**
 * Whether a key belongs to the shell of the terminal that has the keys, before the app: outside a Mac Ctrl with a letter
 * alone, like Ctrl+L, which clears the terminal, and Ctrl+U, which empties the line. But Ctrl+J, which hides the terminal
 * as it showed it.
 */
export function isOfShell(event: KeyPress & { target: EventTarget | null }, mac: boolean): boolean {
  if (mac || !event.ctrlKey || event.shiftKey || event.altKey || event.metaKey || isLetter(event, 'j')) return false
  if (!/^Key[A-Z]$/.test(event.code) && !/^[a-z]$/i.test(event.key)) return false
  return event.target instanceof Element && event.target.closest('.xterm') !== null
}

/**
 * What the keys to copy and paste do in the terminal, as in the terminal of Windows: Ctrl+C copies what is selected and
 * stops the program when nothing is, and Ctrl+V pastes. With Shift too, as terminals elsewhere have it. `null`: the key
 * goes to the shell. On a Mac ⌘C and ⌘V do it by themselves.
 */
export function clipboardKey(event: KeyPress, selected: boolean, platform: string): 'copy' | 'paste' | null {
  if (platform === 'darwin' || !event.ctrlKey || event.altKey || event.metaKey) return null
  const alone = platform === 'win32'
  if (isLetter(event, 'c')) return event.shiftKey || (alone && selected) ? 'copy' : null
  if (isLetter(event, 'v')) return event.shiftKey || alone ? 'paste' : null
  return null
}
