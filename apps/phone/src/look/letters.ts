import { isValidElement } from 'react'

const BURMESE = '\\u1000-\\u109f\\ua9e0-\\ua9ff\\uaa60-\\uaa7f'
const TALL = new RegExp(`[${BURMESE}]`)
/** Burmese stacks its letters over and under each other, and is cut off in lines that are high enough for English. */
export const isTall = (words: string): boolean => TALL.test(words)

/**
 * How high a line is for its letters. It goes by the words themselves and not by the language of the app: the name of a
 * task may be Burmese in an app that speaks English.
 */
export const lineOf = (size: number, words: string): number => Math.ceil(size * (isTall(words) ? 1.65 : 1.32))

/**
 * How large letters are for who chose other ones in their phone. The small ones grow by all of it and the large ones by
 * less, as those of both systems do: a big number that grew as much would have no room.
 */
export const grown = (size: number, scale: number): number =>
  scale <= 1 ? size * scale : size * (1 + (scale - 1) * Math.min(1, Math.max(0, (36 - size) / 22)))

/** Letters, numbers and signs of other scripts, one after the other. */
const OTHERS = new RegExp(`([^\\s${BURMESE}]+)`)
const BEFORE_BREAK = new RegExp(`([^\\s${BURMESE}])(?=\\n)`, 'g')
const AT_END = new RegExp(`[^\\s${BURMESE}]$`)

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
