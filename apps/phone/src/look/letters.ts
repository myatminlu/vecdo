import { isValidElement } from 'react'

/** Burmese stacks its letters over and under each other, and is cut off in lines that are high enough for English. */
const TALL = /[\u1000-\u109f\ua9e0-\ua9ff\uaa60-\uaa7f]/

/**
 * How high a line is for its letters. It goes by the words themselves and not by the language of the app: the name of a
 * task may be Burmese in an app that speaks English.
 */
export const lineOf = (size: number, words: string): number => Math.ceil(size * (TALL.test(words) ? 1.65 : 1.32))

/**
 * How large letters are for who chose other ones in their phone. The small ones grow by all of it and the large ones by
 * less, as those of both systems do: a big number that grew as much would have no room.
 */
export const grown = (size: number, scale: number): number =>
  scale <= 1 ? size * scale : size * (1 + (scale - 1) * Math.min(1, Math.max(0, (36 - size) / 22)))

/** All words that a text shows, also those in the texts in it. */
export function wordsIn(children: unknown): string {
  if (typeof children === 'string') return children
  if (typeof children === 'number') return String(children)
  if (isValidElement<{ children?: unknown }>(children)) return wordsIn(children.props.children)
  return Array.isArray(children) ? children.map(wordsIn).join('') : ''
}
