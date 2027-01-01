// How Vecdo looks at a text where it decides something by it: letter by letter, by sets of the letters that are known, and
// word by word. A pattern for a whole line says nothing at all of one that nobody thought of when it was written, and nobody
// sees that. What these find is a part of the text, or its place, and what it means who asks compares as a whole.

export type Letters = ReadonlySet<string>

const SMALL = 'abcdefghijklmnopqrstuvwxyz'
const LATIN = SMALL + SMALL.toUpperCase()
const TEN = '0123456789'

export const lettersOf = (letters: string): Letters => new Set(letters)

export const DIGITS = lettersOf(TEN)
export const ABC = lettersOf(LATIN)
/** Letters and digits, the same with the _ of a name in code, with - too, and with a dot, as in the name of a file or a host. */
export const PLAIN = lettersOf(LATIN + TEN)
export const NAME = lettersOf(`${LATIN}${TEN}_`)
export const DASHED = lettersOf(`${LATIN}${TEN}_-`)
export const DOTTED = lettersOf(`${LATIN}${TEN}_-.`)
/** All that `trim` takes away. */
export const BLANKS = lettersOf(
  '\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff',
)

/** Whether a text has only such letters, and one at least. */
export const isOf = (text: string, letters: Letters): boolean => text !== '' && endOf(text, letters) === text.length

/** Whether one of these letters stands in a text. */
export const hasOne = (text: string, letters: Letters): boolean => nextOf(text, letters) < text.length

/** Where the letters of this kind end that begin at a place, which is that place itself where there is none. */
export function endOf(text: string, letters: Letters, from = 0): number {
  let at = from
  while (at < text.length && letters.has(text[at] ?? '')) at++
  return at
}

/** Where the next letter of this kind stands, or the end of the text. */
export function nextOf(text: string, letters: Letters, from = 0): number {
  let at = from
  while (at < text.length && !letters.has(text[at] ?? '')) at++
  return at
}

/** Every part of a text with only such letters, as long as each goes. */
export function partsWith(text: string, letters: Letters): string[] {
  const parts: string[] = []
  for (let at = nextOf(text, letters); at < text.length; at = nextOf(text, letters, at)) {
    const from = at
    at = endOf(text, letters, at)
    parts.push(text.slice(from, at))
  }
  return parts
}

/** The parts of a text between such letters, without empty ones. */
export function partsBetween(text: string, letters: Letters): string[] {
  const parts: string[] = []
  for (let at = endOf(text, letters); at < text.length; at = endOf(text, letters, at)) {
    const from = at
    at = nextOf(text, letters, at)
    parts.push(text.slice(from, at))
  }
  return parts
}

export const wordsIn = (text: string): string[] => partsBetween(text, BLANKS)

/** A text with one space for every gap in it, and none around it. */
export const inOneLine = (text: string): string => wordsIn(text).join(' ')

export const without = (text: string, letters: Letters): string => partsBetween(text, letters).join('')

/** A text without such letters at its end. */
export function cutEnd(text: string, letters: Letters): string {
  let end = text.length
  while (end > 0 && letters.has(text[end - 1] ?? '')) end--
  return text.slice(0, end)
}

/** What stands before and after the first of some letters. `after`: nothing where none of them is there. */
export function cutAt(text: string, letters: Letters): { before: string; after?: string } {
  const at = nextOf(text, letters)
  return at < text.length ? { before: text.slice(0, at), after: text.slice(at + 1) } : { before: text }
}

/** A text in which large and small letters are the same, each at the place where it was. */
export function folded(text: string): string {
  const all = text.toUpperCase().toLowerCase()
  if (all.length === text.length) return all
  let each = ''
  for (let at = 0; at < text.length; at++) {
    const letter = text[at] ?? ''
    const one = letter.toUpperCase().toLowerCase()
    each += one.length === 1 ? one : letter
  }
  return each
}

const TEN_IN_BURMESE = '၀၁၂၃၄၅၆၇၈၉'

/** A text with the digits of Burmese as the others, each at the place where it was. */
export function withDigits(text: string): string {
  let said = ''
  for (const sign of text) {
    const digit = TEN_IN_BURMESE.indexOf(sign)
    said += digit < 0 ? sign : String(digit)
  }
  return said
}

/**
 * A text with its letters in the one order that Unicode has for them, for who compares two. A keyboard for Burmese writes
 * the two marks of "့်" the other way round than dictation and an agent do, and everybody reads the same word.
 */
export const inOneForm = (text: string): string => text.normalize('NFC')

/** Letters and digits alone, so that a quote is found also with other spaces, quotation marks or capitals. */
export const plainly = (text: string): string => inOneForm(text.toLowerCase().replaceAll(/[^\p{L}\p{M}\p{N}]+/gu, ''))

/** What is the same of two texts that differ only in their spaces and capitals. */
export const same = (text: string): string => inOneForm(text.replace(/\s+/g, ' ').trim().toLowerCase())

/** Every place where a text has another one. */
export function* placesWith(text: string, what: string): Generator<number> {
  if (what === '') return
  for (let at = text.indexOf(what); at >= 0; at = text.indexOf(what, at + 1)) yield at
}

/** Whether a text has another one somewhere, between what may stand before it and after it, by the places where it begins and ends. */
export const standsBetween = (
  text: string,
  what: string,
  isStart: (at: number) => boolean,
  isEnd: (at: number) => boolean,
): boolean => {
  for (const at of placesWith(text, what)) if (isStart(at) && isEnd(at + what.length)) return true
  return false
}

const words = (text: string): ReadonlySet<string> => new Set(wordsIn(text))

export { words as setOf }
