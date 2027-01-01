import { isValidElement } from 'react'

const LETTERS = '\\u1000-\\u109f\\ua9e0-\\ua9ff\\uaa60-\\uaa7f'
const TALL = new RegExp(`[${LETTERS}]`)
/** Burmese stacks its letters over and under each other, and is cut off in lines that are high enough for English. */
export const isTall = (words: string): boolean => TALL.test(words)

/** The font that the app has for Burmese. Its files have no other letters, so all those stay as the phone draws them. */
export const BURMESE = 'VECTOR Myanmar Round'
/**
 * What a text needs for that. An iPhone needs more, which is in `parts/burmese.tsx`. `strong`: what stands a little heavier
 * than a text in the font of the phone. This one has only two weights, and would take the lighter one.
 */
export const fontOf = (words: string, strong = false) =>
  isTall(words) ? { fontFamily: BURMESE, ...(strong && { fontWeight: '600' as const }) } : undefined

/**
 * How high a line is for its letters. It goes by the words themselves and not by the language of the app: the name of a
 * task may be Burmese in an app that speaks English.
 */
export const lineOf = (size: number, words: string): number => Math.ceil(size * (isTall(words) ? 1.65 : 1.32))

/**
 * In a line that is lower than this font asks for, an iPhone has its letters begin right at the top. So much room above
 * it, for their size, stands them where Android does. It is given to a text and taken from what follows.
 */
export const OVER = 0.105
/** How high an iPhone makes a line by itself, for the size of its letters. */
const OWN = 1.193
/** An iPhone moves a long text only so far that its last line is just seen. This keeps that line off the edge of its box. */
const EDGE = 4

interface Room {
  minHeight: number
  maxHeight?: number
  paddingVertical: number
}

/**
 * How words stand in a field of the iPhone. By itself it makes lines of Burmese as low as those of English, where each one
 * covers a part of the next. So they get the font and the height that they have everywhere (`parts/burmese.tsx`), and the
 * first of them the room above it. `center`: one line stands in the middle, however large its letters are. The hint is a text
 * and not a field, and brings that room itself.
 */
export function inField(
  { fontSize, lineHeight }: { fontSize: number; lineHeight: number },
  isBurmese: boolean,
  from: 'top' | 'center',
  { minHeight, maxHeight, paddingVertical }: Room,
) {
  const over = isBurmese ? fontSize * OVER : 0
  const edge = from === 'center' ? EDGE : 0
  const high = minHeight - 2 * edge
  const free = from === 'center' ? high - (isBurmese ? lineHeight : fontSize * OWN) : 2 * paddingVertical
  // Large letters leave nothing free, and the field grows with them.
  const paddingTop = Math.max(over, Math.min(free, free / 2 + over))
  const paddingBottom = Math.max(0, free - paddingTop)
  return {
    edge,
    field: { minHeight: high, maxHeight: maxHeight && maxHeight - 2 * edge, paddingTop, paddingBottom },
    hint: { minHeight: high, paddingTop: paddingTop - over, paddingBottom: paddingBottom + over },
  }
}

/**
 * How large letters are for who chose other ones in their phone. The small ones grow by all of it and the large ones by
 * less, as those of both systems do: a big number that grew as much would have no room.
 */
export const grown = (size: number, scale: number): number =>
  scale <= 1 ? size * scale : size * (1 + (scale - 1) * Math.min(1, Math.max(0, (36 - size) / 22)))

/** Nobody sees it, and no line ends where it is. The font for Burmese has it too. */
const JOINER = '\u2060'
/** What makes a "no" of the word behind it, or asks with the one before it, and not the start of a syllable like "မင်း". */
const NO = /မ(?=[က-အ](?!့?[်္]))/g
/** What a sentence ends with. Alone it is no word. */
const END = new RegExp(`([${LETTERS}])(လဲ|လား|မယ်|တယ်|ဘူး|ပြီ|ပါ|မှ)(?![^\\s။၊])`, 'g')

/**
 * Words of Burmese with no line between what is read as one. Both systems break a line between any two syllables that are
 * words by themselves, also behind a "no", which then stands far from what it is about.
 */
export const whole = (words: string): string => words.replace(NO, `$&${JOINER}`).replace(END, `$1${JOINER}$2`)

/** Letters, numbers and signs of other scripts, one after the other. */
const OTHERS = new RegExp(`([^\\s${JOINER}${LETTERS}]+)`)
const BEFORE_BREAK = new RegExp(`([^\\s${JOINER}${LETTERS}])(?=\\n)`, 'g')
const AT_END = new RegExp(`[^\\s${JOINER}${LETTERS}]$`)

/**
 * A text in parts of which each is of one font: Burmese with the spaces around it, and all else (`other`). Each line has
 * to have some of the first, or it would stand at another height than those above and below it, so one that ends with the
 * second gets a space. `last`: whether nothing comes after this text.
 */
export function partsOf(words: string, last: boolean): { text: string; other: boolean }[] {
  const lines = words.replace(BEFORE_BREAK, '$1 ')
  return (last && AT_END.test(lines) ? `${lines} ` : lines)
    .split(OTHERS)
    .map((text, n) => ({ text, other: n % 2 === 1 }))
    .filter(({ text }) => text !== '')
}

/** How many letters of other scripts stand together at most, so that no line can be broken between them. */
export const longestIn = (words: string): number =>
  Math.max(0, ...words.split(OTHERS).map((text, n) => (n % 2 === 1 ? text.length : 0)))

/** All words that a text shows, also those in the texts in it. */
export function wordsIn(children: unknown): string {
  if (typeof children === 'string') return children
  if (typeof children === 'number') return String(children)
  if (isValidElement<{ children?: unknown }>(children)) return wordsIn(children.props.children)
  return Array.isArray(children) ? children.map(wordsIn).join('') : ''
}
