import { findStatus, type TurnEvent } from '@vecdo/protocol'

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

export type OwnersEvent = Extract<TurnEvent, { type: 'turn.started' | 'message.added' }>

/** Whether these are words that the user wrote now, not Vecdo, a task, an automation or a follow-up. */
export function isOwners(event: TurnEvent): event is OwnersEvent {
  if (event.type === 'message.added') return !event.byTask && !event.byBot && !event.byCorrection
  if (event.type !== 'turn.started') return false
  const { byVecdo, byDecider, byTask, byBot, byCorrection, resumed, automationId, followUp, woke } = event
  return !(byVecdo || byDecider || byTask || byBot || byCorrection || resumed || automationId || followUp || woke)
}

/** What somebody wrote in a chat between two of its messages, and where that began. */
export interface Wrote {
  seq: number
  by: 'user' | 'agent'
  text: string
}

/** Between a point of an agent and the answer to it, as the app writes both in one line. */
const BETWEEN = ' — '
/** So many letters in a row are not the same by chance, and of the point before an answer fewer are enough. */
const COPIED = 40
const POINT = 12
/** Every copy has a part of so many letters that begins at a multiple of them, so only these are looked for in all. */
const PART = COPIED / 2
/** So many lines are looked for in all that agents wrote, as a paste may have thousands. */
const MOST_LINES = 200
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

/** The letters of a text and the points of its answers, once for each: a chat may have written much. */
const READ = new WeakMap<Wrote, { plain: string; points: string[] }>()
function readOf(one: Wrote): { plain: string; points: string[] } {
  const known = READ.get(one)
  if (known) return known
  // An agent that went on after an answer wrote more than one of them.
  const answers = one.by === 'agent' ? one.text.split(/(?=```vecdo-status)/) : []
  const points = answers.flatMap((answer) => (findStatus(answer)?.status ?? []).flatMap(({ items }) => items))
  const read = { plain: plainly(one.text), points }
  READ.set(one, read)
  return read
}

/** What an agent wrote, in one line and without the signs that would end the place where it stands. */
export const quoted = (text: string): string =>
  text
    .replace(/\s+/g, ' ')
    .replace(/["“”[\]]/g, "'")
    .trim()
    .slice(0, SHOWN)

/**
 * Tells the words of agents in a message of the user apart. `before`: what was written in that chat before it, the oldest
 * first. What the user wrote there first stays theirs, also when an agent said it after them. `other`: does something
 * with the rest, like cutting out what the user quoted.
 */
export function whoseWords(
  text: string,
  before: readonly Wrote[],
  other: (words: string) => string = (words) => words,
): Whose {
  const agents = before.filter(({ by }) => by === 'agent').map(readOf)
  const points = [...new Set(agents.flatMap((one) => one.points))]
  const exactly = new Set(points.map(plainly))
  let looks = 0
  const isWritten = (point: string) =>
    exactly.has(point) ||
    (point.length >= POINT && looks++ < MOST_LINES && agents.some(({ plain }) => plain.includes(point)))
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
        if (point && isWritten(point)) return `${answered(line.slice(0, at))}${line.slice(at + BETWEEN.length)}`
      }
      return line
    })
    .join('\n')
  const runs = runsIn(rest, before)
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

/** Where a text has long runs of letters that an agent wrote before, and the user not before that. */
function runsIn(text: string, before: readonly Wrote[]): { from: number; to: number }[] {
  const { plain, at } = lettersOf(text)
  if (plain.length < COPIED || before.length === 0) return []
  const windows = new Map<string, number[]>()
  const parts = new Set<string>()
  for (let n = 0; n + PART <= plain.length; n++) {
    parts.add(plain.slice(n, n + PART))
    if (n + COPIED > plain.length) continue
    const window = plain.slice(n, n + COPIED)
    const starts = windows.get(window)
    if (starts) starts.push(n)
    else windows.set(window, [n])
  }
  // Of each letter whose it is.
  const letters: (Wrote['by'] | null)[] = Array.from({ length: plain.length }, () => null)
  for (const one of before) {
    const wrote = readOf(one).plain
    for (let part = 0; part + PART <= wrote.length; part += PART) {
      if (!parts.has(wrote.slice(part, part + PART))) continue
      for (let n = Math.max(0, part - PART); n <= part; n++) {
        const window = wrote.slice(n, n + COPIED)
        const starts = windows.get(window)
        if (!starts) continue
        // Whoever wrote it first. A letter beside words of the user is the same by chance.
        windows.delete(window)
        for (const start of starts) for (let at = start; at < start + COPIED; at++) letters[at] ??= one.by
      }
    }
  }
  const runs: { from: number; to: number }[] = []
  for (let from = 0; from < letters.length; from++) {
    if (letters[from] !== 'agent') continue
    let to = from
    while (letters[to] === 'agent') to++
    if (to - from >= POINT) runs.push({ from, to })
    from = to
  }
  return runs.map(({ from, to }) => ({
    from: at[from] ?? 0,
    to: (at[to - 1] ?? 0) + (String.fromCodePoint(text.codePointAt(at[to - 1] ?? 0) ?? 32).length || 1),
  }))
}
