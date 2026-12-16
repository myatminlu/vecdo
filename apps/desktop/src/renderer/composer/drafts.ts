import { useEffect, useState } from 'react'
import type { Picked } from './choice.ts'

// The words in a composer that are not sent yet, kept for each chat on this computer, so that going to another chat,
// closing its tab or quitting the app loses nothing. Sending takes them away.

const KEY = 'vecdo.drafts'
/** At most this many are kept, the oldest go first. */
const MOST = 100
/** A draft longer than this is not kept whole. */
const LONGEST = 100_000

type Kept = Record<string, { text: string; picked?: Picked | null; at: number }>

function readAll(): Kept {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return typeof kept === 'object' && kept !== null ? (kept as Kept) : {}
  } catch {
    return {}
  }
}

/** The words not sent yet in the composer of `key`, like `chat:<id>`. */
export const readDraft = (key: string): string => {
  const text = readAll()[key]?.text
  return typeof text === 'string' ? text : ''
}

/**
 * The composers that show a key now. Words written there by something else, like those of a task that never started put
 * back, show at once in the composer instead of being written over by its next letter.
 */
const watchers = new Map<string, Set<() => void>>()

function watchDraft(key: string, watch: () => void): () => void {
  const all = watchers.get(key) ?? new Set()
  all.add(watch)
  watchers.set(key, all)
  return () => {
    all.delete(watch)
    if (all.size === 0) watchers.delete(key)
  }
}

const tell = (key: string) => {
  for (const watch of [...(watchers.get(key) ?? [])]) watch()
}

/** Writes the draft of `key` from outside its composer, which shows it at once if it is open. */
export function saveDraft(key: string, text: string, now = Date.now()): void {
  keepText(key, text, now)
  tell(key)
}

/** What a composer writes itself as it is typed: it shows these words already. */
function keepText(key: string, text: string, now = Date.now()): void {
  const kept = readAll()
  writeDraft(kept, key, text, kept[key]?.picked ?? null, now)
}

export function readPick(key: string): Picked | null {
  const picked = readAll()[key]?.picked
  return picked && typeof picked.accountId === 'string' && typeof picked.model === 'string' ? picked : null
}

/** Writes the choice of `key` from outside its composer, which shows it at once if it is open. */
export function savePick(key: string, picked: Picked | null): void {
  keepPick(key, picked)
  tell(key)
}

function keepPick(key: string, picked: Picked | null): void {
  const kept = readAll()
  const text = kept[key]?.text
  writeDraft(kept, key, typeof text === 'string' ? text : '', picked, Date.now())
}

const samePick = (a: Picked | null, b: Picked | null) => JSON.stringify(a) === JSON.stringify(b)

function writeDraft(kept: Kept, key: string, text: string, picked: Picked | null, now: number): void {
  if (text.trim() || picked) kept[key] = { text: text.slice(0, LONGEST), picked, at: now }
  else delete kept[key]
  const newest = Object.entries(kept)
    .sort(([, a], [, b]) => b.at - a.at)
    .slice(0, MOST)
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(newest)))
  } catch {
    // A full storage keeps what it had.
  }
}

/** The words of the composer of `key`, kept as they are typed. Another key brings its own words. */
export function useDraft(key: string): [string, (text: string) => void] {
  const [state, setState] = useState(() => ({ key, text: readDraft(key) }))
  if (state.key !== key) setState({ key, text: readDraft(key) })
  const text = state.key === key ? state.text : readDraft(key)
  useEffect(
    () =>
      watchDraft(key, () => {
        const now = readDraft(key)
        setState((shown) => (shown.key === key && shown.text === now ? shown : { key, text: now }))
      }),
    [key],
  )
  const update = (next: string) => {
    setState({ key, text: next })
    keepText(key, next)
  }
  return [text, update]
}

/** A choice belongs to the draft even before its first word. */
export function useDraftPick(key: string): [Picked | null, (picked: Picked | null) => void] {
  const [state, setState] = useState(() => ({ key, picked: readPick(key) }))
  if (state.key !== key) setState({ key, picked: readPick(key) })
  useEffect(
    () =>
      watchDraft(key, () => {
        const now = readPick(key)
        setState((shown) => (shown.key === key && samePick(shown.picked, now) ? shown : { key, picked: now }))
      }),
    [key],
  )
  return [
    state.key === key ? state.picked : readPick(key),
    (picked) => {
      setState({ key, picked })
      keepPick(key, picked)
    },
  ]
}
