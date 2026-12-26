// What differs between two long texts of a card, like the instruction of an automation as it is now and as it will be, so
// that the user finds a line that is new among eighty that stay.

/** A part of a text: whether it stands only in this one. */
export interface Part {
  text: string
  only: boolean
}

/** Texts that share less than this are two texts: then marks between a few words that both have say nothing. */
const ALIKE = 0.3
/** So many pairs of words are compared, which takes a moment. In longer texts all between the first and the last change. */
const PAIRS = 6_000_000

/** Both texts in parts, whole and in their order, with the words of each that the other does not have. */
export function differences(now: string, will: string): { now: Part[]; will: Part[] } {
  const [a, b] = [wordsOf(now), wordsOf(will)]
  const [inA, inB] = shared(a, b)
  const same = lettersOf(a.filter((_, at) => inA[at]))
  if (same < ALIKE * Math.max(lettersOf(a), lettersOf(b))) return { now: whole(now), will: whole(will) }
  return { now: partsOf(a, inA), will: partsOf(b, inB) }
}

const whole = (text: string): Part[] => (text ? [{ text, only: true }] : [])

/** Words, spaces and signs, each by itself. In scripts without spaces between words, like Burmese, by a dictionary. */
const wordsOf = (text: string): string[] =>
  Array.from(new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text), ({ segment }) => segment)

const lettersOf = (words: string[]): number => words.join('').replace(/\s/g, '').length

/** Which words of each text belong to the longest row of words that both have in this order. */
function shared(a: string[], b: string[]): [boolean[], boolean[]] {
  const [inA, inB] = [a.map(() => false), b.map(() => false)]
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a.at(-1 - end) === b.at(-1 - end)) end++
  const between = [a.length - start - end, b.length - start - end] as const
  const [rows, columns] = between[0] * between[1] > PAIRS ? [0, 0] : between
  // How long the row is from each pair of words on.
  const wide = columns + 1
  const longest = new Uint16Array((rows + 1) * wide)
  for (let row = rows - 1; row >= 0; row--)
    for (let column = columns - 1; column >= 0; column--) {
      const at = row * wide + column
      longest[at] =
        a[start + row] === b[start + column]
          ? (longest[at + wide + 1] ?? 0) + 1
          : Math.max(longest[at + wide] ?? 0, longest[at + 1] ?? 0)
    }
  let [row, column] = [0, 0]
  while (row < rows && column < columns) {
    const at = row * wide + column
    if (a[start + row] === b[start + column]) {
      inA[start + row++] = true
      inB[start + column++] = true
    } else if ((longest[at + wide] ?? 0) >= (longest[at + 1] ?? 0)) row++
    else column++
  }
  for (const [text, both] of [
    [a, inA],
    [b, inB],
  ] as const) {
    both.fill(true, 0, start)
    both.fill(true, text.length - end)
  }
  return [inA, inB]
}

/** The words joined to parts. A space between two that only this text has goes with them. */
function partsOf(words: string[], both: boolean[]): Part[] {
  const only = words.map(
    (word, at) => !both[at] || (/^[^\S\n]+$/.test(word) && both[at - 1] === false && both[at + 1] === false),
  )
  const parts: Part[] = []
  for (const [at, text] of words.entries()) {
    const last = parts.at(-1)
    if (last && last.only === only[at]) last.text += text
    else parts.push({ text, only: only[at] ?? false })
  }
  return parts
}
