import type { Quote } from '@vecdo/protocol'
import { useEffect, useState } from 'react'
import type { Picked } from './choice.ts'

// The words in a composer that are not sent yet, kept for each chat on this computer, so that going to another chat,
// closing its tab or quitting the app loses nothing. Sending takes them away.

const KEY = 'vecdo.drafts'
/** At most this many are kept, the oldest go first. */
const MOST = 100
/** A draft longer than this is not kept whole. */
const LONGEST = 100_000

/** Typed words are written this long after the last key, */
export const PAUSE_MS = 250
/** and while the keys never pause, this long after the first one that is not written yet. */
export const LONGEST_WAIT_MS = 1_000

type Kept = Record<string, { text: string; picked?: Picked | null; reply?: Quote | null; at: number }>

// One copy of all drafts is kept here, read from the storage once. A key in a composer only changes this copy, and the
// storage is written after a short pause, when the window loses the keys or is hidden, and before it closes: writing all
// drafts on every key, parsed and made into words again, took 14 ms a key with 3 MB of them, as measured on 2026-12-19.

let kept: Kept = {}
/** What the storage held when the copy last agreed with it. `undefined`: nothing was read yet. */
let stored: string | null | undefined
/** The keys that changed here since the storage was written. */
const unsaved = new Set<string>()
let timer: ReturnType<typeof setTimeout> | null = null
/** When the oldest change that is not written yet was made. */
let unsavedSince = 0
let listening = false
/** Whether another window has written the drafts since they were read, which the browser says. */
let outside = false

function parsed(words: string | null): Kept {
  try {
    const all: unknown = JSON.parse(words ?? '{}')
    return typeof all === 'object' && all !== null ? (all as Kept) : {}
  } catch {
    return {}
  }
}

/** Hears what the window is told, from the first time the drafts are read. */
function listen(): void {
  if (listening || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return
  listening = true
  // Another window wrote the drafts: the next key and the next write here take that over first.
  window.addEventListener('storage', (event) => {
    if (event.key === KEY || event.key === null) outside = true
  })
  // Nothing typed is lost when the window loses the keys, is hidden or closes, or the app ends.
  window.addEventListener('blur', flushDrafts)
  window.addEventListener('pagehide', flushDrafts)
  window.addEventListener('beforeunload', flushDrafts)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushDrafts()
  })
}

/**
 * All drafts, as the storage has them now. What something else wrote to it meanwhile, like another window, is taken
 * over, but for the drafts that changed here and are not written yet. Not for every key: reading 3 MB of drafts from
 * the storage to compare them took 4 ms, as measured on 2026-12-19.
 */
function readAll(): Kept {
  listen()
  let now: string | null
  try {
    now = localStorage.getItem(KEY)
  } catch {
    now = null
  }
  outside = false
  if (now === stored) return kept
  const theirs = parsed(now)
  for (const key of unsaved) {
    const own = kept[key]
    if (own) theirs[key] = own
    else delete theirs[key]
  }
  kept = theirs
  stored = now
  return kept
}

/** Writes what was typed to the storage now, like before the window closes. Nothing when all is written. */
export function flushDrafts(): void {
  if (timer !== null) clearTimeout(timer)
  timer = null
  if (unsaved.size === 0) return
  const newest = Object.entries(outside ? readAll() : kept)
    .sort(([, a], [, b]) => b.at - a.at)
    .slice(0, MOST)
  kept = Object.fromEntries(newest)
  const words = JSON.stringify(kept)
  try {
    localStorage.setItem(KEY, words)
    stored = words
    unsaved.clear()
  } catch {
    // A full storage keeps what it had. The copy here still has the words, and the next change tries again.
  }
}

/** Writes soon: after a pause of the keys, and at the latest a moment after the first one. */
function flushSoon(now: number): void {
  if (timer === null) unsavedSince = now
  else clearTimeout(timer)
  timer = setTimeout(flushDrafts, Math.max(0, Math.min(PAUSE_MS, unsavedSince + LONGEST_WAIT_MS - now)))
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
  write(readAll(), key, { text }, now)
  flushDrafts()
  tell(key)
}

/**
 * What a composer writes itself as it is typed: it shows these words already, and every composer that opens reads them
 * from the copy here, so the storage is written a moment later.
 */
export function keepTyped(key: string, text: string, now = Date.now()): void {
  // The copy here, without asking the storage: every composer read its draft from it when it opened.
  const all = stored === undefined || outside ? readAll() : kept
  write(all, key, { text }, now)
  flushSoon(now)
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
  write(readAll(), key, { picked }, Date.now())
  flushDrafts()
}

const samePick = (a: Picked | null, b: Picked | null) => JSON.stringify(a) === JSON.stringify(b)

/** Changes a part of a draft in the copy here. One without words, a choice and a message to reply to is none. */
function write(all: Kept, key: string, changed: Partial<Omit<Kept[string], 'at'>>, now: number): void {
  const before = all[key]
  const text = changed.text ?? (typeof before?.text === 'string' ? before.text : '')
  const picked = changed.picked === undefined ? (before?.picked ?? null) : changed.picked
  const reply = changed.reply === undefined ? (before?.reply ?? null) : changed.reply
  if (text.trim() || picked || reply)
    all[key] = { text: text.slice(0, LONGEST), picked, ...(reply ? { reply } : {}), at: now }
  else delete all[key]
  unsaved.add(key)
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
    keepTyped(key, next)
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

/** The message that the draft of `key` replies to. */
export function readReply(key: string): Quote | null {
  const reply = readAll()[key]?.reply
  return reply && typeof reply.chatId === 'string' && typeof reply.seq === 'number' && typeof reply.text === 'string'
    ? reply
    : null
}

/** What the next message replies to, kept with its words until it is sent. */
export function useDraftReply(key: string): [Quote | null, (reply: Quote | null) => void] {
  const [state, setState] = useState(() => ({ key, reply: readReply(key) }))
  if (state.key !== key) setState({ key, reply: readReply(key) })
  return [
    state.key === key ? state.reply : readReply(key),
    (reply) => {
      setState({ key, reply })
      write(readAll(), key, { reply }, Date.now())
      flushDrafts()
    },
  ]
}
