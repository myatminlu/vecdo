import type { BotMemory } from '@vecdo/protocol'
import { besidesOf, foundIn, foundRows, LATELY, PLANS, type Row } from './memory.ts'

// Where the user is in what Vecdo Bot remembers, one step after the other, and what they were doing there: no React here, so
// that tests can check it. What they typed and did not save is not gone with a step away from it: the line at the foot brings
// it back, until they go on to something else.

/** What shows. */
export type Place =
  | { is: 'kinds' }
  /** The entries of a kind, the goals or the plans. */
  | { is: 'list'; kind: string }
  /** One entry, as the user saw it last. `found`: opened from what they looked for, to which the way back leads. */
  | { is: 'one'; row: Row; found?: boolean }
  | { is: 'plan'; name: string; found?: boolean }
  /** A new one that has no words yet. */
  | { is: 'new'; kind: string }
  | { is: 'lately' }

/** What they write for what shows, and the words with which they began. */
export interface Writes {
  typed: string
  was: string
}

/** The line at the foot: what was done, with the way to take it back, or what was typed and not saved. */
export type Bar =
  | { is: 'done'; words: string; ids: string[]; to: Place; row: string | null }
  | { is: 'typed'; writes: Writes; to: Place }

export interface View {
  place: Place
  /** What they look for. It shows in the first view alone. */
  find: string
  /** The goals, by the keys of their rows, whose steps that are over show too. */
  unfolded: string[]
  /** `null`: they only read. */
  writes: Writes | null
  problem: string | null
  bar: Bar | null
}

/** Where the keys go then: to a row by its key, to a part by its name, or to all of it. */
export type Keys = { row: string } | 'bar' | 'edit' | 'words' | 'find' | 'all'

export interface Step {
  view: View
  /** `null`: they stay where they are. */
  keys: Keys | null
}

export const START: View = { place: { is: 'kinds' }, find: '', unfolded: [], writes: null, problem: null, bar: null }

/** The row that begins a new entry, for the keys. */
export const ADD = '+'

/** The name of what shows, the same as long as the user stays there. */
export const placeKey = (place: Place): string =>
  place.is === 'one'
    ? `one ${place.row.kind} ${place.row.key}`
    : place.is === 'plan'
      ? `plan ${place.name}`
      : place.is === 'list' || place.is === 'new'
        ? `${place.is} ${place.kind}`
        : place.is

/**
 * The ones before and after that which shows, in the list from which it was opened, and after the last one the first. `null`:
 * it stands alone there, or not any more, or they write.
 */
export function besides(
  memory: BotMemory,
  { place, find, writes }: View,
): { at: number; of: number; before: Place; next: Place } | null {
  const all = (): Place[] => {
    if (place.is === 'plan')
      return (place.found ? foundIn(memory, find).plans : memory.plans).map(({ name }) => ({ ...place, name }))
    if (place.is !== 'one') return []
    const rows = place.found ? foundRows(memory, find, place.row.kind) : besidesOf(memory, place.row)
    return rows.map((row) => ({ ...place, row }))
  }
  const places = writes ? [] : all()
  const at = places.findIndex((one) => placeKey(one) === placeKey(place))
  const [before, next] = [places.at(at - 1), places[(at + 1) % places.length]]
  return at < 0 || places.length < 2 || !before || !next ? null : { at, of: places.length, before, next }
}

/** Goes on to something that the user pressed. What the line at the foot said was about where they were. */
export const opens = (view: View, place: Place): Step => ({
  view: { ...view, place, writes: place.is === 'new' ? { typed: '', was: '' } : null, problem: null, bar: null },
  keys: place.is === 'new' ? 'words' : 'all',
})

/** To the one beside it. The button that they pressed stays in its place, and so do the keys on it. */
export const turns = (view: View, place: Place): Step => ({ view: opens(view, place).view, keys: null })

/** They look for something, while they type it. */
export const looksFor = (view: View, find: string): Step => ({
  view: { ...view, find, problem: null, bar: null },
  keys: null,
})

/** The steps of a goal that are over show with the others, or do not any more. */
export const unfolds = (view: View, goal: string, open: boolean): Step => {
  const others = view.unfolded.filter((key) => key !== goal)
  return { view: { ...view, unfolded: open ? [...others, goal] : others }, keys: null }
}

/** They begin to write other words for what shows. */
export const edits = (view: View, was: string): Step => ({
  view: { ...view, writes: { typed: was, was }, problem: null, bar: null },
  keys: 'words',
})

/** What they have in the field now. */
export const types = (view: View, typed: string): Step => ({
  view: { ...view, writes: view.writes && { ...view.writes, typed } },
  keys: null,
})

/** The line that brings back what they wrote and did not save. */
function unsaved({ place, writes }: View): Bar | null {
  const typed = writes?.typed.trim()
  return writes && typed && typed !== writes.was.trim() ? { is: 'typed', writes, to: place } : null
}

const listOf = (place: Place): { place: Place; row: string } => {
  if (place.is === 'new') return { place: { is: 'list', kind: place.kind }, row: ADD }
  if (place.is === 'plan')
    return { place: place.found ? { is: 'kinds' } : { is: 'list', kind: PLANS }, row: place.name }
  if (place.is === 'one')
    return { place: place.found ? { is: 'kinds' } : { is: 'list', kind: place.row.kind }, row: place.row.key }
  return { place: { is: 'kinds' }, row: place.is === 'list' ? place.kind : LATELY }
}

/** One step back in the order in which they came. `null`: they are at the beginning. */
export function back(view: View): Step | null {
  const { place, find } = view
  if (place.is === 'kinds')
    return find === '' ? null : { view: { ...view, find: '', problem: null, bar: null }, keys: 'find' }
  const { place: to, row } = listOf(place)
  // What was done to one of a list is still to be seen in that list, and no further.
  const bar = unsaved(view) ?? (place.is === 'one' || place.is === 'plan' ? view.bar : null)
  return { view: { ...view, place: to, writes: null, problem: null, bar }, keys: { row } }
}

/** They write no more. An entry shows again as it was, and one that has no words yet was nothing. */
export function stopsWriting(view: View): Step {
  if (view.place.is === 'new') return back(view) ?? { view, keys: 'all' }
  const bar = unsaved(view)
  return { view: { ...view, writes: null, problem: null, bar }, keys: bar ? 'bar' : 'edit' }
}

/** What they wrote and did not save is in the field again. */
export const bringsBack = (view: View, { writes, to }: Extract<Bar, { is: 'typed' }>): Step => ({
  view: { ...view, place: to, writes, problem: null, bar: null },
  keys: 'words',
})

const done = (words: string, ids: string[], to: Place, row: string | null): Bar | null =>
  ids.length > 0 ? { is: 'done', words, ids, to, row } : null

/** The engine has what they wrote. `row`: as it stands there now. No `ids`: it stood there so already. */
export function saved(view: View, ids: string[], row: Row | null, words: string): Step {
  const { place } = view
  const list: Place | null = place.is === 'new' ? { is: 'list', kind: place.kind } : null
  const to: Place = row
    ? { is: 'one', row, ...(place.is === 'one' && place.found ? { found: true } : {}) }
    : (list ?? place)
  return {
    view: { ...view, place: to, writes: null, problem: null, bar: done(words, ids, list ?? place, null) },
    keys: to.is === 'list' ? { row: ADD } : 'edit',
  }
}

/**
 * Something is out of the notes: its list shows, without it, and the way to take that back has the keys. `hasList`: one of
 * which nothing is left goes with the last of it, like that of a project.
 */
export function forgot(view: View, from: Place, ids: string[], words: string, hasList = true): Step {
  const { place: to, row } = listOf(from)
  const bar = done(words, ids, to, row)
  const place: Place = hasList ? to : { is: 'kinds' }
  return { view: { ...view, place, writes: null, problem: null, bar }, keys: bar ? 'bar' : 'all' }
}

/** Something of the last days is again as it was, while the list of these shows. */
export function restored(view: View, ids: string[], words: string): Step {
  const bar = done(words, ids, view.place, null)
  return { view: { ...view, problem: null, bar }, keys: bar ? 'bar' : 'all' }
}

/** It is as it was before, where it was. */
export const undid = (view: View, { to, row }: Extract<Bar, { is: 'done' }>): Step => ({
  view: { ...view, place: to, writes: null, problem: null, bar: null },
  keys: row === null ? (to.is === 'one' || to.is === 'plan' ? 'edit' : 'all') : { row },
})

/**
 * It was not done, and the engine says why. What they wrote stays in its field. What the line at the foot says of an earlier
 * change would read as if this one was done, so it goes, but not where it is this that was pressed (`pressed`).
 */
export function failed(view: View, problem: string, pressed: Bar | null = null): Step {
  return { view: { ...view, problem, bar: pressed ?? (view.bar?.is === 'typed' ? view.bar : null) }, keys: null }
}

/**
 * What became of a press is known a moment later than it. Who went on meanwhile, from the view in which they pressed
 * (`pressed`) to another one (`now`), stays there, and only reads what was done.
 */
export const landed = (now: View, pressed: View, step: Step): Step =>
  now === pressed ? step : { view: { ...now, problem: step.view.problem, bar: step.view.bar ?? now.bar }, keys: null }

// ---- Where they were ----

/** It stands beside the chat of the bot and in its settings. Each keeps where the user was in it, until Vecdo ends. */
export type Where = 'panel' | 'settings'

const kept = new Map<Where, View>()
/** How far each view was scrolled, by its place. */
const scrolled = new Map<Where, Map<string, number>>()
const fresh = new Set<Where>()

export const keptView = (where: Where): View => kept.get(where) ?? START
export const keepView = (where: Where, view: View): void => void kept.set(where, view)

export const scrolledTo = (where: Where, place: Place): number => scrolled.get(where)?.get(placeKey(place)) ?? 0
export function keepScrolled(where: Where, place: Place, top: number): void {
  const its = scrolled.get(where) ?? new Map<string, number>()
  scrolled.set(where, its.set(placeKey(place), top))
}

/** They open it from its line: at the beginning, unless they are still writing something there. The keys go into it. */
export function beginsAnew(where: Where): void {
  if (keptView(where).writes === null) {
    kept.delete(where)
    scrolled.delete(where)
  }
  fresh.add(where)
}

/** Whether it was opened that way just now. It says so once. */
export const takesKeys = (where: Where): boolean => fresh.delete(where)
