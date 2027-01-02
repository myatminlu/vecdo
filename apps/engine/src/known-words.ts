import { inOneForm, PLAIN } from './letters.ts'

/** Nobody writes a plain order that is longer, so a longer text is none. */
const MOST = 400

/** Whether a word ends where it does, and is no part of a longer one. Burmese has no gaps between its words. */
const isApart = (text: string, from: number, to: number): boolean =>
  !(PLAIN.has(text[from] ?? '') && PLAIN.has(text[from - 1] ?? '')) &&
  !(PLAIN.has(text[to - 1] ?? '') && PLAIN.has(text[to] ?? ''))

/**
 * A short text as the words of a list, in their order, where from its first letter to its last it has nothing else.
 * `null`: something in it is none of them, so nobody can tell from these what it says. Gaps and signs are such words too.
 */
export function madeOf(written: string, known: ReadonlySet<string>): string[] | null {
  if (written.length > MOST) return null
  const text = inOneForm(written)
  const longest = Math.max(0, ...[...known].map(({ length }) => length))
  // From its end, so that each place is looked at once: the word there after which the rest is made of them too.
  const words = new Map<number, string>()
  const isMade = (at: number) => at === text.length || words.has(at)
  for (let at = text.length - 1; at >= 0; at--)
    for (let to = Math.min(text.length, at + longest); to > at; to--) {
      const word = text.slice(at, to)
      if (!isMade(to) || !known.has(word) || !isApart(text, at, to)) continue
      words.set(at, word)
      break
    }
  if (!isMade(0)) return null
  const found: string[] = []
  for (let at = 0; at < text.length; ) {
    const word = words.get(at) ?? ''
    found.push(word)
    at += word.length
  }
  return found
}
