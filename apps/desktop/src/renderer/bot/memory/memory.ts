import {
  type BotGoal,
  type BotMemory,
  type NoteEntry,
  type NoteKind,
  type NoteLately,
  taskLink,
  taskParts,
  withoutTaskLinks,
} from '@vecdo/protocol'
import { rowTime, timeInWords } from '../../parts/row-time.ts'
import { standsOf } from '../goal-stands.ts'
import { isGoalOver } from '../goals.ts'

// What Vecdo Bot remembers, as the user reads it: in kinds, a list, and one at a time, as the owner chose on 2027-01-02. No
// React here, so that tests can check it. What an entry says is the bot's, and a page may have had it write that down: here it
// is only text. Whose words stand behind it the engine says (`NoteEntry.by` and `said`), and nothing here guesses that.

/** What the user opens there besides the kinds of its memory: the list of what it works at, and its plans. */
export const TODO = 'todo'
export const PLANS = 'plans'
/** What changed in the last 30 days, which is no kind of its own. */
export const LATELY = 'lately'

/** An entry as a list has it. */
export interface Row {
  /** The same as long as it stands there as it is. A step stays that one when it is ticked. */
  key: string
  /** The id of its kind, or `todo`. */
  kind: string
  entry: NoteEntry
  /** Of a goal or a step: the place of its goal in the todo list. */
  at?: number
  /** Of a goal: how many steps it has. */
  steps?: number
  /** Of a step: whether the bot ticked it. `null`: it has no box. */
  ticked?: boolean | null
}

/** Words of the user stand behind it, or they wrote it themselves. */
export const isTheirs = ({ by, said }: Pick<NoteEntry, 'by' | 'said'>): boolean => by === 'user' || said !== null

/** A step without the tick of its own box. */
const unticked = (text: string): string => text.replace(/^(\s*[-*]\s*)\[[xX]\]/, '$1[ ]')

/** All entries of a kind, as they stand below each other. In "You decided" those come first that go back to the user. */
export function rowsOf(memory: BotMemory, kind: string): Row[] {
  const alike = new Map<string, number>()
  const row = (entry: NoteEntry, more: Partial<Row> = {}): Row => {
    const its = [kind, entry.under, kind === TODO ? unticked(entry.text) : entry.text].join('\n')
    const before = alike.get(its) ?? 0
    alike.set(its, before + 1)
    return { key: before > 0 ? `${its}\n#${before}` : its, kind, entry, ...more }
  }
  if (kind === TODO)
    return memory.todo.flatMap(({ goal, steps }, at) => [
      ...(goal ? [row(goal, { at, steps: steps.length })] : []),
      ...steps.map((step) => row(step, { at, ticked: step.ticked })),
    ])
  const rows = (memory.kinds.find(({ id }) => id === kind)?.entries ?? []).map((entry) => row(entry))
  if (kind !== 'decided') return rows
  return [...rows.filter(({ entry }) => isTheirs(entry)), ...rows.filter(({ entry }) => !isTheirs(entry))]
}

/** An entry as it stands now. `null`: it was taken out, or has other words. */
export const rowAt = (memory: BotMemory, { kind, key }: Pick<Row, 'kind' | 'key'>): Row | null =>
  rowsOf(memory, kind).find((row) => row.key === key) ?? null

/** Among which "4 of 8" counts: of a goal the goals, of a step those of its goal, and else all of its kind. */
export function besidesOf(memory: BotMemory, { kind, key, steps }: Row): Row[] {
  const rows = rowsOf(memory, kind)
  if (kind !== TODO) return rows
  // Another goal may have gone or come above its own since it was opened.
  const at = rows.find((row) => row.key === key)?.at
  return rows.filter((row) =>
    steps === undefined ? row.at === at && row.steps === undefined : row.steps !== undefined,
  )
}

/** How the goal of a step is called. */
export const goalOf = (memory: BotMemory, step: Row): string =>
  withoutTaskLinks(memory.todo[rowAt(memory, step)?.at ?? -1]?.goal?.words ?? step.entry.under)

/** The note of an entry, as the engine calls it. */
export const noteOf = (kind: string): 'memory' | 'todo' | 'orders' =>
  kind === TODO || kind === 'orders' ? kind : 'memory'

/**
 * What the user has just written, in the list as it is now: by its words, or else what is there as theirs and was not before,
 * the nearest to where it was or where a new one comes. `null`: nobody can tell which one it is.
 */
export function writtenAt(
  memory: BotMemory,
  kind: string,
  typed: string,
  was: Row | null,
  before: BotMemory,
): Row | null {
  const rows = rowsOf(memory, kind)
  const old = rowsOf(before, kind).map(({ key }) => key)
  const place = was ? old.indexOf(was.key) : -1
  const near = (row: Row) => Math.abs(rows.indexOf(row) - Math.max(0, place))
  const same = rows.filter(({ entry }) => wordsOf(entry) === typed.trim() || entry.words === typed.trim())
  const isNew = ({ key, entry }: Row) => entry.by === 'user' && !old.includes(key)
  const [first] = (same.length > 0 ? same : rows.filter(isNew)).toSorted((a, b) => near(a) - near(b))
  return first ?? null
}

// ---- Words ----

/** What the user reads of an entry: a name of a task in it is only its name. */
export const wordsOf = ({ words }: Pick<NoteEntry, 'words'>): string => withoutTaskLinks(words)

/** Words that the user typed over others, with the links to tasks that those had where the same name still stands. */
export function withLinksOf(was: string, typed: string): string {
  let [done, rest] = ['', typed]
  for (const { text, task } of taskParts(was)) {
    const at = task && text ? rest.indexOf(text) : -1
    if (!task || at < 0) continue
    done += rest.slice(0, at) + taskLink(text, task)
    rest = rest.slice(at + text.length)
  }
  return done + rest
}

/** How a plan is called: its note without where that is kept. */
export const planName = (note: string): string => note.replace(/^plans\//, '')

/** Where an entry comes from, for its mark and what stands below it. */
export type FromIs = 'user' | 'said' | 'bot' | 'unknown'

export const fromOf = ({ by, said }: Pick<NoteEntry, 'by' | 'said'>): FromIs =>
  by === 'user' ? 'user' : said !== null || by === 'said' ? 'said' : (by ?? 'unknown')

/** The same in words, for the pointer and for who hears the screen. */
export function fromWords(entry: Pick<NoteEntry, 'by' | 'said'>): string {
  const { by, said } = entry
  if (by === 'user') return 'You wrote it'
  if (by === 'said') return 'Noted right after your words'
  if (said !== null)
    return by === null ? 'You wrote to Vecdo Bot at that time' : 'After your words, and worded anew since'
  return by === 'bot' ? 'Vecdo Bot noted it itself' : 'Vecdo does not know any more where it is from'
}

/** What stands below an entry about where it is from. `head`: over the words of the user, where there are some. */
export function aboutOf(kind: string, entry: NoteEntry): { head: string | null; line: string | null } {
  const { by, said } = entry
  const head = said === null ? null : by === null ? 'You wrote at that time' : 'You wrote'
  if (kind === 'orders')
    return { head, line: 'Vecdo Bot goes by this in every answer. It cannot change it, and it gives no permission.' }
  if (by === 'user') return { head, line: said ? 'You changed what it noted of that.' : 'You wrote this yourself.' }
  if (said !== null) return { head, line: by === 'bot' ? 'Vecdo Bot has worded its note anew since, by itself.' : null }
  if (by === 'said') return { head, line: 'It noted this after words of yours that are not in its chat any more.' }
  if (by === 'bot') return { head, line: 'Vecdo Bot noted this itself. It is no order of yours.' }
  return { head, line: 'Vecdo does not know any more where this is from. It is no order of yours.' }
}

/** When it was last written, for a line of a list. What is from before Vecdo kept the times is only "Earlier". */
export function timeOf({ noted, changed }: Pick<NoteEntry, 'noted' | 'changed'>, now: number): string {
  if (changed !== null) return rowTime(changed, now)
  return noted ? rowTime(noted.at, now, noted.isDay) : 'Earlier'
}

/** When it was noted and last changed, in words. */
export function stampOf(kind: string, { noted, changed }: Pick<NoteEntry, 'noted' | 'changed'>, now: number): string {
  const did = kind === 'orders' ? 'Written' : 'Noted'
  const first = noted ? `${did} ${timeInWords(noted.at, now, noted.isDay)}` : `${did} before Vecdo kept the time`
  return [first, changed !== null && `Changed ${timeInWords(changed, now)}`].filter(Boolean).join(' · ')
}

// ---- The kinds ----

export type KindIcon = NoteKind['is'] | typeof TODO | typeof PLANS | typeof LATELY

/** A line of the first view. */
export interface KindRow {
  id: string
  is: KindIcon
  name: string
  about: string
  /** How much is in it. `null`: that stands in its words. */
  count: number | null
  /** What its line says is for the user to see to. */
  needs?: boolean
}

const count = (many: number, one: string, more = `${one}s`) => `${many} ${many === 1 ? one : more}`

const ABOUT: Record<NoteKind['is'], string> = {
  orders: 'Only you change these',
  decided: 'From your own words',
  facts: 'What it found out itself',
  project: 'Only for this project',
  other: 'Under its own heading',
}
/** What stands above the first heading of its memory has none. */
const NO_HEADING = 'heading:'

export const aboutKind = ({ id, is }: Pick<NoteKind, 'id' | 'is'>): string =>
  id === NO_HEADING ? 'Under no heading' : ABOUT[is]

/** What the goals need, in one line: the user first, then a look, as they stand now. */
export function aboutGoals(goals: readonly BotGoal[]): Required<Pick<KindRow, 'about' | 'needs'>> {
  const open = goals.filter((goal) => !isGoalOver(goal)).map((goal) => standsOf(goal).is)
  const [needs, look] = [open.filter((is) => is === 'needs').length, open.filter((is) => is === 'look').length]
  if (needs > 0) return { about: `${count(needs, 'goal needs', 'goals need')} you`, needs: true }
  if (look > 0) return { about: `${count(look, 'goal needs', 'goals need')} a look`, needs: true }
  return { about: 'Goals and their steps', needs: false }
}

/** The first view: what the user wrote, what the bot noted, what it works with, and what changed lately. */
export function groupsOf(memory: BotMemory, goals: readonly BotGoal[]): { name: string; rows: KindRow[] }[] {
  const row = (kind: NoteKind): KindRow => ({
    ...{ id: kind.id, is: kind.is, name: kind.name },
    ...{ about: aboutKind(kind), count: kind.entries.length },
  })
  const all = memory.kinds.map(row)
  return [
    { name: 'Yours', rows: all.filter(({ is }) => is === 'orders') },
    { name: 'What it noted', rows: all.filter(({ is }) => is !== 'orders') },
    {
      name: 'What it works with',
      rows: [
        { id: TODO, is: TODO, name: 'Todo list', ...aboutGoals(goals), count: memory.todo.length },
        { id: PLANS, is: PLANS, name: 'Plans', about: 'One for each large goal', count: memory.plans.length },
      ],
    },
    {
      name: '',
      rows: [{ id: LATELY, is: LATELY, name: 'Changed lately', about: latelyWords(memory.lately), count: null }],
    },
  ]
}

/** What could stand in a new one, for the empty field. */
export const EXAMPLES: Record<NoteKind['is'], string> = {
  orders: 'Like: say the result in two sentences first',
  decided: 'Like: releases only on weekdays',
  facts: 'Like: the test server starts anew every night at 3 AM',
  project: 'Like: its pages are in the folder web',
  other: 'One thing that it should remember',
}

/** Whether there is a list of a kind: that of a project or of a heading is there as long as something stands in it. */
export const hasKind = (memory: BotMemory, kind: string): boolean =>
  kind === TODO || kind === PLANS || memory.kinds.some(({ id }) => id === kind)

/** How a kind is called, over its list and on the way back to it. */
export const kindName = (memory: BotMemory, kind: string): string =>
  kind === TODO ? 'Todo list' : kind === PLANS ? 'Plans' : (memory.kinds.find(({ id }) => id === kind)?.name ?? 'Notes')

// ---- What changed lately ----

/** What became of an entry. Of a plan that the user changed the engine only says its name. */
export type DidIs = 'gone' | 'changed' | 'new'

export const didOf = ({ note, was, now }: NoteLately): DidIs =>
  now === null ? 'gone' : was !== null || note.startsWith('plans/') ? 'changed' : 'new'

export const DID: Record<DidIs, string> = { gone: 'Forgotten', changed: 'Changed', new: 'New' }

/** "1 forgotten, 1 changed, 1 new". */
export function latelyWords(lately: readonly NoteLately[]): string {
  const of = (is: DidIs) => lately.filter((one) => didOf(one) === is).length
  const words = (['gone', 'changed', 'new'] as const).flatMap((is) =>
    of(is) > 0 ? [`${of(is)} ${DID[is].toLowerCase()}`] : [],
  )
  return words.join(', ') || 'Nothing in the last 30 days'
}

/** Who did it, when and where, below what changed. */
export const latelyLine = ({ byUser, at, where, steps }: NoteLately, now: number): string =>
  [byUser ? 'You' : 'Vecdo Bot', rowTime(at, now), where, steps > 0 && `with ${count(steps, 'step')}`]
    .filter(Boolean)
    .join(' · ')

// ---- What is looked for ----

/** What the user looks for, word by word. */
export const findsIn = (typed: string): string[] => typed.normalize('NFC').toLowerCase().split(/\s+/).filter(Boolean)

/**
 * A text as it is looked through, letter for letter as it is shown. Of one whose small letters are not as many as its large
 * ones nobody can say where something stands, so nothing is marked there.
 */
function searched(text: string): { whole: string; low: string } {
  const whole = text.normalize('NFC')
  const low = whole.toLowerCase()
  return { whole, low: low.length === whole.length ? low : '' }
}

const has = (text: string, finds: readonly string[]): boolean => {
  const low = text.normalize('NFC').toLowerCase()
  return finds.every((find) => low.includes(find))
}

/** What belongs to the letter before it: a mark, and the rest of an emoji. */
const JOINED = /^(?:\p{M}|\p{Emoji_Modifier}|\u200d|[\udc00-\udfff])/u
/** What joins the next one to itself: in Burmese what puts a letter below another one, and what makes one emoji of two. */
const JOINS = new Set(['\u1039', '\u200d'])
/** Whether a letter belongs to the one before it, so that nothing may come between them. */
const clings = (text: string, at: number): boolean =>
  at > 0 && at < text.length && (JOINED.test(text.slice(at, at + 2)) || JOINS.has(text[at - 1] ?? ''))

/** A piece of a text, by where it begins there. `on`: it was looked for. */
export interface Part {
  at: number
  text: string
  on: boolean
}

/** A text in its parts, of which what was found is `on`: always whole syllables, because half of one is another letter. */
export function marked(text: string, finds: readonly string[]): Part[] {
  const { whole, low } = searched(text)
  const found: [number, number][] = []
  for (const find of low ? finds : []) {
    for (let at = low.indexOf(find), from = 0; at >= 0; at = low.indexOf(find, from)) {
      let [start, end] = [at, at + find.length]
      while (start > from && clings(whole, start)) start--
      while (clings(whole, end)) end++
      found.push([start, end])
      from = end
    }
  }
  const parts: Part[] = []
  let done = 0
  const upTo = (to: number, on: boolean) => {
    if (to > done) parts.push({ at: done, text: whole.slice(done, to), on })
    done = Math.max(done, to)
  }
  for (const [start, end] of found.toSorted((a, b) => a[0] - b[0])) {
    upTo(start, false)
    upTo(end, true)
  }
  upTo(whole.length, false)
  return parts
}

/** What stands further down than this is not in sight in a row of three lines. */
const IN_SIGHT = 110
/** So much stands before what was found. */
const BEFORE = 36

/** More than any row has room for, so that a long entry is not drawn whole behind three lines. */
const MOST_OF_ROW = 480

/** What a row shows of a text: its beginning, or the part in which something stands that is not in sight there. */
export function pieceAt(text: string, first: number, most = MOST_OF_ROW): string {
  let from = 0
  if (first >= IN_SIGHT) {
    const space = text.indexOf(' ', first - BEFORE)
    from = space >= 0 && space < first ? space + 1 : first - BEFORE
    while (clings(text, from)) from--
  }
  let to = Math.min(text.length, from + most)
  while (clings(text, to)) to--
  return `${from > 0 ? '…' : ''}${text.slice(from, to)}${to < text.length ? '…' : ''}`
}

/** The same with what they look for. */
export function pieceOf(text: string, finds: readonly string[] = [], most = MOST_OF_ROW): string {
  const { whole, low } = searched(text)
  const places = low ? finds.map((find) => low.indexOf(find)).filter((at) => at >= 0) : []
  return pieceAt(whole, places.length > 0 ? Math.min(...places) : 0, most)
}

/** Where two texts are not the same any more, and the beginning where they are. */
export function differAt(was: string, now: string): number {
  let at = 0
  while (at < was.length && was[at] === now[at]) at++
  return was === now ? 0 : at
}

/** Enough of an entry to tell it from the others, in the name of its button. */
export const shortOf = (entry: Pick<NoteEntry, 'words'>): string => pieceOf(wordsOf(entry).replace(/\s+/g, ' '), [], 40)

/** An entry that was found. `quote`: the part of the user's own words behind it, where it was found only there. */
export interface FoundRow {
  row: Row
  text: string
  quote: string | null
}
export interface FoundPlan {
  name: string
  changed: number | null
  /** The line of it in which it was found. `null`: its name has it already. */
  line: string | null
}
export interface Found {
  notes: FoundRow[]
  todo: FoundRow[]
  plans: FoundPlan[]
}

const NOTHING: Found = { notes: [], todo: [], plans: [] }

/** All that has every word that the user looks for. */
export function foundIn(memory: BotMemory, typed: string): Found {
  const finds = findsIn(typed)
  if (finds.length === 0) return NOTHING
  const look = (row: Row): FoundRow[] => {
    const words = wordsOf(row.entry)
    const quote = row.entry.said?.text ?? ''
    if (has(words, finds)) return [{ row, text: pieceOf(words, finds), quote: null }]
    return has(`${words}\n${quote}`, finds) ? [{ row, text: pieceOf(words, finds), quote: pieceOf(quote, finds) }] : []
  }
  return {
    notes: memory.kinds.flatMap(({ id }) => rowsOf(memory, id)).flatMap(look),
    todo: rowsOf(memory, TODO).flatMap(look),
    plans: memory.plans.flatMap(({ name, text, changed }) => {
      if (!has(`${planName(name)}\n${text}`, finds)) return []
      const isNamed = has(planName(name), finds)
      const line = isNamed ? undefined : text.split('\n').find((one) => finds.some((find) => has(one, [find])))
      return [{ name, changed, line: line ? pieceOf(withoutTaskLinks(line).replace(/^[\s#>*-]+/, ''), finds) : null }]
    }),
  }
}

/** Among which "2 of 5" counts for one that was opened from what was found. */
export const foundRows = (memory: BotMemory, typed: string, kind: string): Row[] => {
  const { notes, todo } = foundIn(memory, typed)
  return (kind === TODO ? todo : notes).map(({ row }) => row)
}

// ---- How the goals stand ----

/** Words as the engine and the bot both have them: each puts other signs around them. */
const plain = (text: string): string =>
  withoutTaskLinks(text)
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '')
    // The engine has the title of a long goal only so far.
    .slice(0, 120)

/** Of each of `mine` the one of `theirs` that says the same, else the one in its place where that is nobody else's. */
function paired<T>(mine: readonly string[], theirs: readonly T[], words: (one: T) => string): (T | undefined)[] {
  const left = theirs.map((one, at) => ({ one, at, says: plain(words(one)) }))
  const take = (is: (one: (typeof left)[number]) => boolean): T | undefined => {
    const found = left.findIndex(is)
    return found < 0 ? undefined : left.splice(found, 1)[0]?.one
  }
  const same = mine.map((text) => take(({ says }) => says === plain(text)))
  if (mine.length !== theirs.length) return same
  return same.map((one, at) => one ?? take((other) => other.at === at))
}

export interface GoalOfList {
  /** `null` for what stands above the first one. */
  row: Row | null
  /** How it stands by the engine. `undefined`: it does not say, like of one that was just written. */
  goal: BotGoal | undefined
  steps: { row: Row; step: BotGoal['steps'][number] | undefined }[]
}

/** The todo list, each goal and step with what the engine knows of it (`BotBoard.goals`). */
export function listOf(memory: BotMemory, goals: readonly BotGoal[]): GoalOfList[] {
  const rows = rowsOf(memory, TODO)
  const own = memory.todo.map((_, at) => rows.filter((row) => row.at === at))
  const titles = own.map((its) => its.find(({ steps }) => steps !== undefined)?.entry.words ?? 'Todo')
  const known = paired(titles, goals, ({ title }) => title)
  return own.map((its, at) => {
    const steps = its.filter(({ steps }) => steps === undefined)
    const goal = known[at]
    const stands = paired(
      steps.map(({ entry }) => entry.words),
      goal?.steps ?? [],
      ({ text }) => text,
    )
    return {
      row: its.find(({ steps }) => steps !== undefined) ?? null,
      goal,
      steps: steps.map((row, place) => ({ row, step: stands[place] })),
    }
  })
}
