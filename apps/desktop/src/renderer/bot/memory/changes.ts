import type { BotMemory, Params } from '@vecdo/protocol'
import { noteOf, rowAt, TODO, withLinksOf, wordsOf } from './memory.ts'
import type { Place } from './steps.ts'

// What the engine is asked for when the user writes, changes or forgets something, and what they read then. No React here,
// so that tests can check it.

/** What can be done with an entry. Each answers with all of it as it is then, and with what takes it back. */
type Change = 'bot.changeNote' | 'bot.order' | 'bot.undoNote'
export type Asks<M extends Change = Change> = { [K in M]: { method: K; params: Params<K> } }[M]

/** What shows, as all of it stands there now. `null`: it is not there any more as the user saw it, or is new. */
export function textAt(memory: BotMemory, place: Place): string | null {
  if (place.is === 'plan') return memory.plans.find(({ name }) => name === place.name)?.text ?? null
  return place.is === 'one' ? (rowAt(memory, place.row)?.entry.text ?? null) : null
}

/** The words with which they begin to change what shows. */
export const wordsAt = (memory: BotMemory, place: Place): string =>
  place.is === 'one' ? wordsOf(place.row.entry) : (textAt(memory, place) ?? '')

/**
 * What shows is not there any more as they saw it. `was`: the words with which they began to write, where they write. Of a
 * plan those say it, because it is called the same whatever stands in it.
 */
export function isAnother(memory: BotMemory, place: Place, was: string | null): boolean {
  if (place.is !== 'one' && place.is !== 'plan') return false
  const now = textAt(memory, place)
  return now === null || (place.is === 'plan' && was !== null && now !== was)
}

/** What to ask for with the words that they typed for what shows, or with `null` to have it forgotten. */
export function asksFor(memory: BotMemory, place: Place, typed: string | null): Asks | null {
  if (place.is === 'plan') {
    const params = { note: place.name, under: '', was: textAt(memory, place), now: typed }
    return { method: 'bot.changeNote', params }
  }
  if (place.is !== 'one' && place.is !== 'new') return null
  const [seen, kind] = place.is === 'one' ? [place.row, place.row.kind] : [null, place.kind]
  const stands = seen && rowAt(memory, seen)
  // What is there no more goes below the heading that its kind has by now. A goal has none that could be made anew, so what
  // they saw of the todo list is asked for, which the engine refuses.
  const entry = (stands ?? (kind === TODO ? seen : null))?.entry
  const words = (stands ?? seen)?.entry.words
  const asked = {
    was: entry?.text ?? null,
    now: typed !== null && words !== undefined ? withLinksOf(words, typed) : typed,
    ...(entry?.twin && { twin: entry.twin }),
  }
  if (kind === 'orders') return { method: 'bot.order', params: asked }
  const last = place.is === 'new' ? place.under : place.row.entry.under
  const under = entry?.under ?? memory.kinds.find(({ id }) => id === kind)?.under ?? last
  return { method: 'bot.changeNote', params: { note: noteOf(kind), under, ...asked } }
}

/** Above what they read or write, once it is not there any more as they saw it (`isAnother`). */
export function anotherWords(memory: BotMemory, place: Place, isWriting: boolean): string {
  if (place.is === 'plan') {
    if (!isWriting) return 'This plan was taken out since you saw it.'
    return textAt(memory, place) === null
      ? 'This plan was taken out meanwhile. Save puts yours there again.'
      : 'This plan was written anew meanwhile. Save puts yours in its place.'
  }
  const what = 'This was taken out or worded anew'
  if (!isWriting) return `${what} since you saw it.`
  return place.is === 'one' && place.row.kind === TODO
    ? `${what} meanwhile, so it cannot be saved here. Copy what you need of yours.`
    : `${what} meanwhile. Save puts yours beside what stands there now.`
}

const kindAt = (place: Place): string | null =>
  place.is === 'one' ? place.row.kind : place.is === 'new' || place.is === 'list' ? place.kind : null

export function savedWords(place: Place): string {
  if (place.is === 'plan') return 'Saved.'
  return kindAt(place) === 'orders'
    ? 'Saved. Vecdo Bot goes by it from its next answer on.'
    : 'Saved. Vecdo Bot reads it in its next answer.'
}

/** Only what is so: what the chat says of it, the bot can still read there. */
export function forgotWords(place: Place): string {
  if (place.is !== 'one') return 'Forgotten.'
  const { kind, steps } = place.row
  if (kind === 'orders') return 'Forgotten. Vecdo Bot does not go by it any more from its next answer on.'
  if (kind !== TODO) return 'Forgotten. It is not in its notes any more.'
  const more = steps ? `, with its ${steps === 1 ? 'step' : `${steps} steps`}` : ''
  return `Forgotten${more}. Its tasks go on as they are.`
}

export const UNDONE = 'It is as it was before.'
