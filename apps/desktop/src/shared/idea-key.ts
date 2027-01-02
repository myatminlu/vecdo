// The key that keeps an idea from any app of the computer, as the owner chose on 2026-12-23: over a video or a page, a
// box comes, the user writes, and goes on where they were. The window keeps the choice, and the app registers it with
// the system. No Electron here, so that tests can check it.

/** A key as Electron writes it, like "Control+Alt+I". `null`: none. */
export type IdeaKey = string | null

/** The keys that go with the letter, in the order they are written on a Mac, with their signs there and names elsewhere. */
const MODIFIERS = [
  { name: 'Control', sign: '⌃', word: 'Ctrl' },
  { name: 'Alt', sign: '⌥', word: 'Alt' },
  { name: 'Shift', sign: '⇧', word: 'Shift' },
  { name: 'Super', sign: '⌘', word: 'Win' },
] as const

/** What the key is until the user chooses one. Off a Mac there is none: Ctrl+Alt writes letters on many keyboards. */
export const firstIdeaKey = (platform: string): IdeaKey => (platform === 'darwin' ? 'Control+Alt+I' : null)

const LETTER = /^(?:[A-Z0-9]|F(?:[1-9]|1\d|2[0-4])|Space)$/
const FUNCTION_KEY = /^F\d+$/

/**
 * Whether a key may be taken from every app of the computer: at least two of ⌃ ⌥ ⇧ ⌘ with a letter, a digit or the
 * space bar, one of them not ⇧, or a function key. One alone is a key that apps live from, like ⌘C.
 */
export function isIdeaKey(key: unknown): key is string {
  if (typeof key !== 'string') return false
  const parts = key.split('+')
  const letter = parts.pop() ?? ''
  if (!LETTER.test(letter) || new Set(parts).size !== parts.length) return false
  if (!parts.every((part) => MODIFIERS.some(({ name }) => name === part))) return false
  return parts.length >= 2 || FUNCTION_KEY.test(letter)
}

/** A key press as the page hears it. */
export interface Press {
  code: string
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  metaKey: boolean
}

/**
 * The key of a press, by its place, so that it is the same with a keyboard that writes Burmese. `null` while only ⌃ ⌥ ⇧
 * ⌘ are held, or for a key that cannot be one. What it gives may still be too little: see `isIdeaKey`.
 */
export function ideaKeyOf({ code, ctrlKey, altKey, shiftKey, metaKey }: Press): IdeaKey {
  const letter = /^(?:Key([A-Z])|Digit(\d)|(F\d{1,2})|(Space))$/.exec(code)
  const named = letter?.slice(1).find((part) => part !== undefined)
  if (!named || !LETTER.test(named)) return null
  const held = { Control: ctrlKey, Alt: altKey, Shift: shiftKey, Super: metaKey }
  return [...MODIFIERS.filter(({ name }) => held[name]).map(({ name }) => name), named].join('+')
}

/** The key as this computer writes it: ⌃⌥I on a Mac, Ctrl+Alt+I elsewhere. */
export function ideaKeyName(key: string, mac: boolean): string {
  const parts = key.split('+')
  const letter = parts.pop() ?? ''
  const held = MODIFIERS.filter(({ name }) => parts.includes(name))
  return mac ? `${held.map(({ sign }) => sign).join('')}${letter}` : [...held.map(({ word }) => word), letter].join('+')
}

/** The size of the box over the other apps, and how far down it is, as a part of the height of the screen. */
const BOX = { width: 720, height: 420, down: 0.18 }

/** Where the box comes on the screen of the pointer: in the middle, a bit above it, and never past its edges. */
export function ideaBoxOn({ x, y, width, height }: { x: number; y: number; width: number; height: number }) {
  const box = { width: Math.min(BOX.width, width), height: Math.min(BOX.height, height) }
  const down = Math.min(Math.round(height * BOX.down), height - box.height)
  return { ...box, x: x + Math.round((width - box.width) / 2), y: y + down }
}
