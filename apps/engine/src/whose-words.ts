import { findStatus } from '@vecdo/protocol'

// What a message of the user has of an agent's words. Their app signs all that they send, but not all of it is theirs: an
// answer in a card, or with Reply, has the point of the agent before it, like "Merge #12? — not yet", and what they copy
// from an answer into the box looks like their own. An agent may have written it because a page wanted it, so it asks for
// nothing by itself. What they answered to it does, for what it plainly asked them.

/** A message, with the words of agents in it told apart. */
export interface Whose {
  /** All of it for who has to tell what they asked for, with what an agent wrote marked as that. */
  shown: string
  /** Only what they may have asked for: without what they answer. */
  own: string
  /** The same without what they copied from an agent beside words of their own. */
  typed: string
  /** What an agent wrote and they answer. */
  about: string[]
}

/** Between a point of an agent and the answer to it, as the app writes both in one line. */
const BETWEEN = ' — '
/** So many letters in a row are not the same by chance, and of the point before an answer fewer are enough. */
const COPIED = 40
const POINT = 12
/** How much of what an agent wrote is shown again. */
const SHOWN = 600
/** Signs that nobody writes, which hold the places: not those of vecdo-bot-owner.ts, which stand in the same text. */
const FIRST = 0xf8000
const SIGNS = /[\u{f8000}-\u{ffffd}]/gu

/** Letters and digits alone, small, with where each stands in the text. A place that is held is one of them. */
function lettersOf(text: string): { plain: string; at: number[] } {
  const at: number[] = []
  let plain = ''
  for (const found of text.matchAll(/[\p{L}\p{M}\p{N}\u{f8000}-\u{ffffd}]/gu)) {
    const small = found[0].toLowerCase()
    plain += small
    for (let n = 0; n < small.length; n++) at.push(found.index)
  }
  return { plain, at }
}
const plainly = (text: string) => lettersOf(text.replace(SIGNS, ' ')).plain

/** What an agent wrote, in one line and without the signs that would end the place where it stands. */
export const quoted = (text: string): string =>
  text
    .replace(/\s+/g, ' ')
    .replace(/["“”[\]]/g, "'")
    .trim()
    .slice(0, SHOWN)

/**
 * Tells the words of agents in a message of the user apart. `said`: what they wrote in that chat before it. `other`: does
 * something with the rest, like cutting out what the user quoted.
 */
export function whoseWords(
  text: string,
  said: readonly string[],
  other: (words: string) => string = (words) => words,
): Whose {
  const points = said.flatMap((one) => (findStatus(one)?.status ?? []).flatMap(({ items }) => items))
  const written = [...said, ...points].map(plainly)
  const exactly = new Set(points.map(plainly))
  const about: string[] = []
  const copies: string[] = []
  const place = () => String.fromCodePoint(FIRST + about.length + copies.length)
  const held = new Map<string, { shown: string; own: string; typed: string }>()
  const answered = (point: string) => {
    const sign = place()
    about.push(point.trim())
    held.set(sign, { shown: `[to this, which an agent wrote: “${quoted(point)}”] `, own: ' ', typed: ' ' })
    return sign
  }

  let rest = text.replace(SIGNS, '  ')
  // A point of more than one line first, as it stands.
  for (const point of points.toSorted((a, b) => b.length - a.length))
    if (point.includes('\n') && rest.includes(`${point}${BETWEEN}`))
      rest = rest.replace(`${point}${BETWEEN}`, () => answered(point))
  rest = rest
    .split('\n')
    .map((line) => {
      for (let at = line.lastIndexOf(BETWEEN); at > 0; at = line.lastIndexOf(BETWEEN, at - 1)) {
        const point = plainly(line.slice(0, at))
        const isTheirs = exactly.has(point) || (point.length >= POINT && written.some((one) => one.includes(point)))
        if (point && isTheirs) return `${answered(line.slice(0, at))}${line.slice(at + BETWEEN.length)}`
      }
      return line
    })
    .join('\n')
  const runs = runsIn(rest, written)
  const isAll = runs.length === 1 && plainly(rest.slice(0, runs[0]?.from) + rest.slice(runs[0]?.to)) === ''
  for (const { from, to } of runs.toReversed()) {
    const copy = rest.slice(from, to)
    const sign = place()
    copies.push(copy)
    held.set(sign, {
      shown: `[copied from what an agent wrote: “${quoted(copy)}”]`,
      own: copy,
      typed: isAll ? copy : ' ',
    })
    rest = `${rest.slice(0, from)}${sign}${rest.slice(to)}`
  }
  const kept = other(rest)
  const filled = (which: 'shown' | 'own' | 'typed') =>
    kept.replace(SIGNS, (sign) => held.get(sign)?.[which] ?? ' ').trim()
  return { shown: filled('shown'), own: filled('own'), typed: filled('typed'), about }
}

/** Where a text has long runs of letters that stand in one of these too. */
function runsIn(text: string, written: readonly string[]): { from: number; to: number }[] {
  const { plain, at } = lettersOf(text)
  if (plain.length < COPIED || written.length === 0) return []
  const windows = new Map<string, number[]>()
  for (let n = 0; n + COPIED <= plain.length; n++) {
    const window = plain.slice(n, n + COPIED)
    windows.set(window, [...(windows.get(window) ?? []), n])
  }
  const found = new Set<number>()
  for (const one of written)
    for (let n = 0; n + COPIED <= one.length; n++)
      for (const start of windows.get(one.slice(n, n + COPIED)) ?? []) found.add(start)
  const runs: { from: number; to: number }[] = []
  let last: { from: number; to: number } | null = null
  for (const start of [...found].toSorted((a, b) => a - b)) {
    if (last && start <= last.to) last.to = start + COPIED
    else {
      last = { from: start, to: start + COPIED }
      runs.push(last)
    }
  }
  return runs.map(({ from, to }) => ({
    from: at[from] ?? 0,
    to: (at[to - 1] ?? 0) + (String.fromCodePoint(text.codePointAt(at[to - 1] ?? 0) ?? 32).length || 1),
  }))
}
