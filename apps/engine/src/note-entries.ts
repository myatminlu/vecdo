// How the notes of Vecdo Bot are made up, which are Markdown that a model writes: headings, entries below them, and steps
// with a box. It is read line by line, so that an entry can be found, changed and taken out while all else stays to its
// last letter. What a note says is no matter here.

// ---- How a note is made up ----

export const linesOf = (text: string): string[] => text.split('\n')

export const HEADING = /^\s*(#{1,6})\s+(\S.*)$/
/** How an entry of a list begins, and what stands before the words of a line: that, with the box of a step, or a heading. */
export const POINT = /^ ?(?:[-*+•]|\d{1,3}[.)])\s/
export const SIGN = /^\s*(?:#{1,6}\s+|(?:[-*+•]|\d{1,3}[.)])\s+(?:\[[xX ]\]\s+)?)/
const STEP = /^\s*[-*]\s*\[[xX ]\]\s/
const TICKED = /^\s*[-*]\s*\[[xX]\]\s/
/** A line that belongs to the entry above it, because it stands further in. */
export const FURTHER_IN = /^(?: {2}|\t)/
/** What is left of a line once all of its words are gone, without the spaces around it. */
const BARE = /^(?:#{1,6}|(?:[-*+•]|\d{1,3}[.)])(?:\s*\[[xX ]\])?)?$/
export const isBare = (line: string): boolean => BARE.test(line.trim())

/** The lines from one to before another. */
export interface Lines {
  from: number
  to: number
}

export interface Section {
  title: string
  /** How many signs its heading has, and in which line that stands. None: what stands before the first one. */
  depth: number
  head: number | null
  entries: Lines[]
}

/** The headings of a note with their entries: each point of a list with what belongs to it, and each other passage. */
export function sectionsOf(lines: readonly string[]): Section[] {
  let section: Section = { title: '', depth: 0, head: null, entries: [] }
  const sections = [section]
  let isApart = true
  for (const [at, line] of lines.entries()) {
    const [, signs, title = ''] = HEADING.exec(line) ?? []
    if (signs) {
      section = { title: title.trim(), depth: signs.length, head: at, entries: [] }
      sections.push(section)
      isApart = true
    } else if (!line.trim()) isApart = true
    else {
      const last = section.entries.at(-1)
      if (last && (FURTHER_IN.test(line) || (!isApart && !POINT.test(line)))) last.to = at + 1
      else section.entries.push({ from: at, to: at + 1 })
      isApart = false
    }
  }
  return sections
}

export const textOf = (lines: readonly string[], { from, to }: Lines): string =>
  lines.slice(from, to).join('\n').trimEnd()

export interface Entry {
  /** The heading that it stands under, empty for none. */
  under: string
  text: string
}

/** Every entry of a note, and each heading as one, so that what becomes of it is not forgotten either. */
export function entriesOf(text: string): Entry[] {
  const lines = linesOf(text)
  return sectionsOf(lines).flatMap(({ title, head, entries }) => [
    ...(head === null ? [] : [{ under: '', text: (lines[head] ?? '').trim() }]),
    ...entries.map((entry) => ({ under: title, text: textOf(lines, entry) })),
  ])
}

/** A step without the tick of its own box. The boxes of what belongs to it are words of it. */
export const unticked = (entry: string): string => entry.replace(TICKED, (sign) => sign.replace(/[xX]/, ' '))

/** An entry for who looks whether it is the same: a step stays that one when it is ticked. */
export const sameAs = (entry: string): string =>
  linesOf(entry)
    .map((line) => unticked(line).trim())
    .join('\n')

/** An entry by the heading that it stands under and by its words, because the same words may stand under two of them. */
export const keyOf = ({ under, text }: Entry): string => `${under}\n${sameAs(text)}`

/**
 * An entry as it was (`was`) before it got other words (`now`), but with its box as that is by now (`stands`) where somebody
 * ticked it since.
 */
export function asBefore(was: string, now: string, stands: string): string {
  const isTicked = TICKED.test(stands)
  if (!STEP.test(was) || !STEP.test(stands) || isTicked === TICKED.test(now)) return was
  return was.replace(/\[[xX ]\]/, isTicked ? '[x]' : '[ ]')
}

/** What somebody typed as a heading, in one line and without the signs of one. */
export const asTitle = (typed: string): string =>
  linesOf(typed.replace(/\r\n?/g, '\n'))
    .map((line) => line.replace(/^\s*#{1,6}\s+/, '').trim())
    .filter(Boolean)
    .join(' ')

/** Its letters and digits alone, so that other spaces and signs make no other one of it. All of it where it has none. */
export const plain = (text: string): string => {
  const own = text.normalize('NFC').toLowerCase().trim()
  return own.replace(/[^\p{L}\p{M}\p{N}]+/gu, '') || own
}

/** What may stand at the end of some words or not, and makes no others of them. */
const ENDS = new Set([' ', '.', '!', '…', '၊', '။'])
/**
 * Words for who asks whether the same stand there already. `plain` only finds an entry again. Here each sign counts, because C++
 * is not C and 1.5 % is not 15 %.
 */
export function wordsIn(text: string): string {
  const own = text.normalize('NFC').replace(/\s+/g, ' ').trim()
  let to = own.length
  while (to > 0 && ENDS.has(own[to - 1] ?? '')) to--
  return own.slice(0, to) || own
}
/** The same of an entry, whatever stands before its words in a list. The box of a step counts. */
export const entryWords = (entry: string): string => wordsIn(entry.replace(/^\s*(?:[-*+•]|\d{1,3}[.)])\s+/, ''))

// ---- What the engine writes among them ----

export const BEHIND = ' — ENGINE: '
export const ALONE = '(ENGINE: '

/** A note without what looks like a word of the engine in it, line for line. */
export const withoutEngine = (text: string): string =>
  linesOf(text)
    .map((line) => (line.trimStart().startsWith(ALONE) ? '' : (line.split(BEHIND)[0] ?? '')))
    .join('\n')

/** What the bot gives of a note: without the words that the engine had put there, which it copied along. */
export const given = (text: string): string =>
  withoutEngine(
    linesOf(text.replace(/\r\n?/g, '\n'))
      .filter((line) => !line.trimStart().startsWith(ALONE))
      .join('\n'),
  ).trim()

/** Whether an entry of the todo list is done, so that it comes after those that are not. */
export const isDone = (entry: string): boolean => {
  const steps = linesOf(entry).filter((line) => STEP.test(line))
  return steps.length > 0 && steps.every((line) => TICKED.test(line))
}

// ---- What is another one than before ----

/** What became of an entry: added (`was` is null), taken out (`now` is null), or changed. */
export interface NoteChange {
  /** The heading that it stands under, empty for none. */
  under: string
  was: string | null
  now: string | null
  /** In which line `was` began, where whoever changed it knows that: another entry may read the same. */
  line?: number
}

/** From here on an entry is the old one in other words, by the pairs of letters that both have. */
export const REWORDED = 0.5
/** More pairs of entries than this are not compared. */
const MOST_COMPARED = 5_000

export function pairsIn(text: string): Map<string, number> {
  const letters = [...plain(text)]
  const pairs = new Map<string, number>()
  for (let at = 1; at < letters.length; at++) {
    const pair = `${letters[at - 1]}${letters[at]}`
    pairs.set(pair, (pairs.get(pair) ?? 0) + 1)
  }
  return pairs
}

export function likeness(one: Map<string, number>, other: Map<string, number>): number {
  let [both, all] = [0, 0]
  for (const [pair, times] of one) {
    both += Math.min(times, other.get(pair) ?? 0)
    all += times
  }
  for (const times of other.values()) all += times
  return all === 0 ? 0 : (2 * both) / all
}

/** How much of the pairs of one the other has too, from 0 to 1. */
export function sharedBy(one: Map<string, number>, other: Map<string, number>): number {
  let [both, all] = [0, 0]
  for (const [pair, times] of one) {
    both += Math.min(times, other.get(pair) ?? 0)
    all += times
  }
  return all === 0 ? 0 : both / all
}

/** Those of two lists that the other one does not have, as often as they are there more. */
function onlyIn<T>(some: readonly T[], others: readonly T[], by: (one: T) => string): [T[], T[]] {
  const there = Map.groupBy(others, by)
  const alone = some.filter((one) => there.get(by(one))?.shift() === undefined)
  const left = new Set([...there.values()].flat())
  return [alone, others.filter((one) => left.has(one))]
}

/**
 * What became of the entries of a note. What only moved, or a step that was ticked, is no change. One that went and one
 * that came under the same heading are one entry in other words where they have enough in common.
 */
export function changesOf(was: string, now: string): NoteChange[] {
  const [before, after] = onlyIn(entriesOf(was), entriesOf(now), keyOf)
  const [gone, fresh] = onlyIn(before, after, ({ text }) => sameAs(text))
  const isMuch = gone.length * fresh.length > MOST_COMPARED
  const left = new Map(fresh.map((one) => [one, isMuch ? null : pairsIn(one.text)]))
  const changes = gone.map(({ under, text }): NoteChange => {
    const pairs = isMuch ? null : pairsIn(text)
    const [best] = [...left]
      .flatMap(([one, its]) => (pairs && its && one.under === under ? [{ one, like: likeness(pairs, its) }] : []))
      .toSorted((a, b) => b.like - a.like)
    if (!best || best.like < REWORDED) return { under, was: text, now: null }
    left.delete(best.one)
    return { under, was: text, now: best.one.text }
  })
  return [...changes, ...[...left.keys()].map(({ under, text }) => ({ under, was: null, now: text }))]
}

// ---- Where an entry is from ----

const HALF_A_DAY = 12 * 60 * 60_000

/** Whether a time that the bot wrote is the one at which the engine saw it write, as people say a time. */
export const isNear = (said: { at: number; isDay: boolean }, at: number): boolean =>
  said.isDay ? new Date(said.at).toDateString() === new Date(at).toDateString() : Math.abs(said.at - at) < HALF_A_DAY

/** Where an entry of a note is from, as far as the engine saw that itself. */
export interface Origin {
  /** When it was noted. `null`: before Vecdo kept that. */
  noted: number | null
  /** When it got other words the last time. */
  changed: number | null
  /** Who wrote it as it stands: the user, the bot in a turn in which they wrote to it (`said`), or the bot without that. */
  by: 'user' | 'said' | 'bot' | null
  /** The message of the user that the bot had before it then, by its place in its chat. */
  said: { chatId: string; seq: number } | null
  /** When the user last wrote it, changed it or brought it back themselves. */
  theirs: number | null
}

/** Of an entry that stood there before Vecdo kept any of that. */
export const UNKNOWN: Origin = { noted: null, changed: null, by: null, said: null, theirs: null }

/** One of some entries that read the same under one heading: which one it is, from the top, and how many there are. */
export interface Twin {
  nth: number
  of: number
}

/** What is kept with what became of an entry, so that it can be taken back to where and how it was. */
export interface NoteAbout {
  was: Origin | null
  now: Origin | null
  /** Of one that went: the one that stood above it, or the heading above a heading. Empty: it was the first. */
  above?: string
  /** Of one that others read like: which one it was. */
  twin?: Twin
  /** Of one under a heading that others are called like: under which of them it stood, from the top. */
  section?: number
  /** It is all of a plan. */
  whole?: true
  /** It only took back what was done before. */
  undo?: true
}

/** The lines of each entry that reads like one under its heading, or of each heading that does, from the top. */
export function placesOf(lines: readonly string[], { under, text }: Entry): Lines[] {
  const isHead = HEADING.test(text)
  return sectionsOf(lines).flatMap(({ title, head, entries }): Lines[] => {
    if (isHead) return head !== null && (lines[head] ?? '').trim() === text ? [{ from: head, to: head + 1 }] : []
    return title === under ? entries.filter((one) => sameAs(textOf(lines, one)) === sameAs(text)) : []
  })
}

/** The first of them. */
export const placeOf = (lines: readonly string[], entry: Entry): Lines | null => placesOf(lines, entry)[0] ?? null

/**
 * Where an entry stands in a note, so that it can come back there: what is above it under its heading, or above a heading the
 * one before, and which one it is where others read the same. `line`: where it begins, where that is known.
 */
export function whereOf(text: string, entry: Entry, line?: number): Pick<NoteAbout, 'above' | 'twin' | 'section'> {
  const lines = linesOf(text)
  const sections = sectionsOf(lines)
  const alike = placesOf(lines, entry)
  const nth = Math.max(
    0,
    alike.findIndex(({ from }) => from === line),
  )
  const place = alike[nth]
  if (!place) return { above: '' }
  const twin = alike.length > 1 ? { twin: { nth, of: alike.length } } : {}
  const heads = sections.flatMap(({ head }) => head ?? [])
  const at = heads.indexOf(place.from)
  if (at >= 0) return { above: (lines[heads[at - 1] ?? -1] ?? '').trim(), ...twin }
  const named = sections.filter(({ title }) => title === entry.under)
  const section = named.findIndex(({ entries }) => entries.some(({ from }) => from === place.from))
  const its = named[section]?.entries ?? []
  const above = its[its.findIndex(({ from }) => from === place.from) - 1]
  return { above: above ? textOf(lines, above) : '', ...twin, ...(named.length > 1 && { section }) }
}

/**
 * Which of some changes, the newest first, wrote each entry that stands in a note, by its key. What was taken out of there
 * again is none of them, as long as there is a better one. One that only moved below another heading has no change of its own:
 * that is the newest one that wrote the same words where they do not stand any more, though nobody took them out there.
 */
export function writersOf<Change extends NoteChange>(text: string, changes: Iterable<Change>): Map<string, Change> {
  const all = entriesOf(text)
  const stand = new Set(all.map(keyOf))
  const [wrote, moved, left] = [new Map<string, Change>(), new Map<string, Change>(), new Map<string, Change>()]
  const gone = new Map<string, number>()
  const first = (some: Map<string, Change>, key: string, one: Change) => {
    if (!some.has(key)) some.set(key, one)
  }
  for (const one of changes) {
    if (one.now !== null) {
      const key = keyOf({ under: one.under, text: one.now })
      const taken = gone.get(key) ?? 0
      if (taken > 0) {
        gone.set(key, taken - 1)
        first(left, key, one)
      } else if (stand.has(key)) first(wrote, key, one)
      else first(moved, sameAs(one.now), one)
    }
    if (one.was !== null) {
      const key = keyOf({ under: one.under, text: one.was })
      gone.set(key, (gone.get(key) ?? 0) + 1)
    }
  }
  return new Map(
    all.flatMap((entry) => {
      const key = keyOf(entry)
      const one = wrote.get(key) ?? moved.get(sameAs(entry.text)) ?? left.get(key)
      return one ? [[key, one] as const] : []
    }),
  )
}

/** Without room that nobody needs: what an entry leaves when it goes, or brings when it comes. */
export const tidied = (lines: readonly string[]): string =>
  lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

/** A passage is a part of what stands right above it, where that is neither its heading nor an empty line. */
const isPassage = (line: string): boolean => line.trim() !== '' && !POINT.test(line) && !HEADING.test(line)
const isFirst = (lines: readonly string[], at: number): boolean => at === 0 || HEADING.test(lines[at - 1] ?? '')

/**
 * The lines of a note with something more before one of them, which stays an entry of its own. What stands further in belongs to
 * whatever is above it, also behind an empty line, so it comes after that.
 */
export function withEntry(lines: readonly string[], at: number, entry: string): string[] {
  const next = lines[at] ?? ''
  const its = sectionsOf(lines).flatMap(({ entries }) => entries.filter(({ from }) => from === at))[0]
  if (its && FURTHER_IN.test(next)) return withEntry(lines, its.to, entry)
  const isPoint = POINT.test(entry)
  const [before, after] = [!isPoint && !isFirst(lines, at), !isPoint || isPassage(next)]
  return lines.toSpliced(at, 0, ...(before ? [''] : []), entry, ...(after ? [''] : []))
}

/** The lines without some of them, and without the empty one that only kept the passage below apart from these. */
export function withoutEntry(lines: readonly string[], { from, to }: Lines): string[] {
  const left = lines.toSpliced(from, to - from)
  const isLeft = isFirst(left, from) && !left[from]?.trim() && isPassage(left[from + 1] ?? '')
  return isLeft ? left.toSpliced(from, 1) : left
}
