import type { About, Quote } from '@vecdo/protocol'
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import type { Picked } from './choice.ts'

// The words in a composer that are not sent yet, kept for each chat on this computer, so that going to another chat,
// closing its tab or quitting the app loses nothing. Sending takes them out of the composer, and they stay here until the
// engine has them (`sending.ts`).

const KEY = 'vecdo.drafts'
/** At most this many are kept, the oldest go first. */
const MOST = 100
/** Of a draft longer than this the storage keeps only the beginning. This window has all of it. */
const LONGEST = 100_000

/** Typed words are written this long after the last key, */
export const PAUSE_MS = 250
/** and while the keys never pause, this long after the first one that is not written yet. */
export const LONGEST_WAIT_MS = 1_000

/** A message that has left its composer, and that the engine is not known to have yet. */
export interface Sending {
  /** Which message it is, for the engine, which never takes one twice. */
  id: string
  /** Its words as the composer had them, with the chips in them. */
  text: string
  reply: Quote | null
  about: About | null
  /** The chat of the task that it goes to, from the composer of its main chat. */
  to: string | null
  at: number
}

/** A message that did not go, and why. Its words are in the composer again. */
export type Returned = Sending & { why: string }

/** Which idea the words of a draft are of, when they are not a new one, and as what they are kept. */
export interface DraftIdea {
  /** The older one to whose end they go, by its id. */
  into?: string
  /** Which version they are of, by its `changedAt`: of the kept one that they change, or of a new one that is there. */
  since?: number
  /** Theirs since somebody tried to keep them (`idOfWords`), */
  id?: string
  /** and what went with it last, as the box had it then. */
  sent?: string
}

interface Draft {
  text: string
  picked?: Picked | null
  reply?: Quote | null
  /** The lines of a file that it is about. */
  about?: About | null
  /** The messages before it that are on their way, in their order. */
  sending?: Sending[]
  /** Those that came back, with whose words it begins, in their order. */
  returned?: Returned[]
  idea?: DraftIdea
  at: number
}

type Kept = Record<string, Draft>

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

const forStorage = (draft: Draft): Draft =>
  String(draft.text).length > LONGEST ? { ...draft, text: draft.text.slice(0, LONGEST) } : draft

/** Writes what was typed to the storage now, like before the window closes. Nothing when all is written. */
export function flushDrafts(): void {
  if (timer !== null) clearTimeout(timer)
  timer = null
  if (unsaved.size === 0) return
  const newest = Object.entries(outside ? readAll() : kept)
    .sort(([, a], [, b]) => b.at - a.at)
    .slice(0, MOST)
  kept = Object.fromEntries(newest)
  const words = JSON.stringify(Object.fromEntries(newest.map(([key, draft]) => [key, forStorage(draft)])))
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

/** Whether a composer shows the words of `key` now. */
export const isShown = (key: string): boolean => watchers.has(key)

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
  // Without asking the storage: every composer read its draft from the copy here when it opened.
  write(copy(), key, { text }, now)
  flushSoon(now)
}

export const readPick = (key: string): Picked | null => picksNow()(key)

/** The same for many keys, with one look at the storage for all of them. */
export function picksNow(): (key: string) => Picked | null {
  const all = readAll()
  return (key) => {
    const picked = all[key]?.picked
    return picked && typeof picked.accountId === 'string' && typeof picked.model === 'string' ? picked : null
  }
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

/** Changes a part of a draft in the copy here. One without anything that the user wrote or chose is none. */
function write(all: Kept, key: string, changed: Partial<Omit<Draft, 'at'>>, now: number): void {
  const draft = { ...all[key], ...changed }
  const { picked = null, reply, about, sending = [] } = draft
  const text = typeof draft.text === 'string' ? draft.text : ''
  // Without words nothing is left of the messages that came back, and the box is for a new idea again.
  const returned = text.trim() ? (draft.returned ?? []) : []
  const idea = text.trim() ? draft.idea : undefined
  if (text.trim() || picked || reply || about || sending.length > 0)
    all[key] = {
      ...{ text, picked, at: now },
      ...(reply ? { reply } : {}),
      ...(about ? { about } : {}),
      ...(sending.length > 0 ? { sending } : {}),
      ...(returned.length > 0 ? { returned } : {}),
      ...(idea?.into || idea?.since || idea?.id ? { idea } : {}),
    }
  else delete all[key]
  unsaved.add(key)
}

/** All drafts as this window has them, without asking the storage unless another window wrote it. */
const copy = (): Kept => (stored === undefined || outside ? readAll() : kept)

/** Changes a draft from outside its composer, which shows it at once if it is open. It is written a moment later. */
export function changeDraft(key: string, changed: Partial<Omit<Draft, 'at' | 'picked'>>): void {
  const at = Date.now()
  write(readAll(), key, changed, at)
  flushSoon(at)
  tell(key)
}

/** Which idea the words of `key` are of. */
export function readIdea(key: string): DraftIdea {
  const { into, since, id, sent } = readAll()[key]?.idea ?? {}
  return {
    ...(typeof into === 'string' ? { into } : {}),
    ...(typeof since === 'number' ? { since } : {}),
    ...(typeof id === 'string' ? { id } : {}),
    ...(typeof sent === 'string' ? { sent } : {}),
  }
}

/**
 * The id as which the words of `key` are kept. It stays with them until they are, so that they are kept once, also when
 * nobody heard that they were and they are sent again. `own`: the one with which this box sent them. In another box,
 * like after a restart, they have to go on from what was sent: those that do not are others, or lost a picture that a
 * draft does not keep, and what may be kept with that id already stays beside them.
 */
export function idOfWords(key: string, own: string | null): string {
  const { id, sent } = readIdea(key)
  const isTheirs = id === own || (sent !== undefined && readDraft(key).startsWith(sent.trimEnd()))
  return id && isTheirs ? id : crypto.randomUUID()
}

/**
 * Keeps with the words of `key` what is known of the idea that they go to, like before they go what that is. No composer
 * hears of it, because its words are the same: one that lies under the box where the user writes on would take those.
 */
export function noteIdea(key: string, known: DraftIdea): void {
  write(readAll(), key, { idea: { ...readIdea(key), ...known } }, Date.now())
  flushDrafts()
}

/** The older idea to whose end the words of `key` go, again when it changes. */
export function useInto(key: string): string | null {
  const subscribe = useCallback((listener: () => void) => watchDraft(key, listener), [key])
  return useSyncExternalStore(subscribe, () => copy()[key]?.idea?.into ?? null)
}

const NOTHING: never[] = []
/** The same list until it changes, also when there is none. */
const listOf = <T>(list: T[] | undefined): T[] => (Array.isArray(list) ? list : NOTHING)

/** The messages on their way from the composer of `key`. */
export const readSending = (key: string): Sending[] => listOf(copy()[key]?.sending)

/** Those that came back into it, while it has words. */
export const readReturned = (key: string): Returned[] => listOf(copy()[key]?.returned)

/** The same two for what draws them, again when they change. */
export function useSent(key: string): { sending: Sending[]; returned: Returned[] } {
  const subscribe = useCallback((listener: () => void) => watchDraft(key, listener), [key])
  return {
    sending: useSyncExternalStore(subscribe, () => readSending(key)),
    returned: useSyncExternalStore(subscribe, () => readReturned(key)),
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

/** The lines of a file that the draft of `key` is about. */
export function readAbout(key: string): About | null {
  const about = readAll()[key]?.about
  return about && typeof about.path === 'string' && typeof about.from === 'number' ? about : null
}

/** A part of the draft of `key`, kept with its words until it is sent, and shown when something else puts it there. */
function useDraftPart<T>(
  key: string,
  part: 'reply' | 'about',
  read: (key: string) => T | null,
): [T | null, (value: T | null) => void] {
  const [state, setState] = useState(() => ({ key, value: read(key) }))
  if (state.key !== key) setState({ key, value: read(key) })
  useEffect(
    () =>
      watchDraft(key, () => {
        const value = read(key)
        const isSame = (shown: T | null) => JSON.stringify(shown) === JSON.stringify(value)
        setState((shown) => (shown.key === key && isSame(shown.value) ? shown : { key, value }))
      }),
    [key, read],
  )
  return [
    state.key === key ? state.value : read(key),
    (value) => {
      setState({ key, value })
      write(readAll(), key, { [part]: value }, Date.now())
      flushDrafts()
    },
  ]
}

/** What the next message replies to. */
export const useDraftReply = (key: string) => useDraftPart(key, 'reply', readReply)
/** What it is about. */
export const useDraftAbout = (key: string) => useDraftPart(key, 'about', readAbout)
