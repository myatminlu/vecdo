import { useSyncExternalStore } from 'react'

// The card of a decision folded while the user reads, as the owner chose on 2026-12-10: in its place a bar of one line
// with the question, which opens it again. Folding never answers or skips a decision, and what the user picked or typed
// in the card stays. It opens on a click, with ⌘L, or when a new decision comes, never because the chat moved. While the
// user writes in the message box a new one comes folded, so that the box stays under it (box-stays.ts).

/** By chat: the decisions that waited when the user folded its card. */
export type Folds = ReadonlyMap<string, readonly string[]>

/** Whether the card of a chat is folded: only while every decision that waits now already waited when it was folded. */
export function isFolded(folds: Folds, chatId: string, waiting: readonly string[]): boolean {
  const ids = folds.get(chatId)
  return ids !== undefined && waiting.length > 0 && waiting.every((id) => ids.includes(id))
}

/** Folds the card of a chat over the decisions that wait now, or opens it. */
export function withFold(folds: Folds, chatId: string, waiting: readonly string[], folded: boolean): Folds {
  const next = new Map(folds)
  if (folded) next.set(chatId, [...waiting])
  else next.delete(chatId)
  return next
}

/**
 * Forgets the fold of a chat once it no longer holds: a new decision came, which opened the card, or none waits any more.
 * So the card stays open after that, until the user folds it again. The same folds when nothing changes.
 */
export function settled(folds: Folds, chatId: string, waiting: readonly string[]): Folds {
  return folds.has(chatId) && !isFolded(folds, chatId, waiting) ? withFold(folds, chatId, waiting, false) : folds
}

/** A key press, as far as folding is concerned. */
export interface Press {
  key: string
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  /** Something before the card used it, like a menu that closed. */
  defaultPrevented: boolean
  /** Part of writing with an input method, where Escape only drops the word that is being written. */
  composing: boolean
}

/**
 * Whether a key folds the card it was pressed in: Escape alone, which nothing else used. The card only hears the keys of
 * what has the focus inside it, so Escape anywhere else, like in a panel or a dialog, stays theirs. ⌘. stops the agent.
 */
export const escapeFolds = (press: Press): boolean =>
  press.key === 'Escape' &&
  !press.altKey &&
  !press.ctrlKey &&
  !press.metaKey &&
  !press.shiftKey &&
  !press.defaultPrevented &&
  !press.composing

/** What the folded line says stays in the card, like "1 picked · draft kept", or null when nothing does. */
export function keptNote(picked: number, draft: string, what = 'picked'): string | null {
  const parts = [...(picked > 0 ? [`${picked} ${what}`] : []), ...(draft.trim() ? ['draft kept'] : [])]
  return parts.length > 0 ? parts.join(' · ') : null
}

/**
 * Where the keys go when the card folds or opens: on Show after the user folded it, back to the end of a draft or on the
 * arrow after the user opened it. Opened by a new decision, it takes no focus from elsewhere; only the keys that were
 * on its line, whose Show is gone then, go on to the arrow.
 */
export function focusAfter(change: {
  byUser: boolean
  folded: boolean
  /** The keys were in the card, like on Show. */
  hadKeys: boolean
  /** Nothing has the keys now. */
  lost: boolean
  draft: boolean
}): 'show' | 'field' | 'fold' | null {
  if (change.folded) return change.byUser ? 'show' : null
  if (change.byUser) return change.draft ? 'field' : 'fold'
  return change.hadKeys && change.lost ? 'fold' : null
}

/** What the user picked and typed in the card of a decision before answering. */
export interface CardDraft {
  /** The options picked, or the items of a move to the Trash that stay. */
  picked: readonly string[]
  words: string
  /** How long a permission lasts, when the user chose other than it started with. */
  scope?: string
}

const NOTHING: CardDraft = { picked: [], words: '' }
const DRAFTS_KEY = 'vecdo.cardDrafts'
/** At most this many are kept, the oldest go first. */
const MOST_DRAFTS = 100
/** Words longer than this are not kept whole, like in the composer. */
const LONGEST = 100_000

type KeptDrafts = Record<string, CardDraft & { at: number }>

function readDrafts(): KeptDrafts {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(DRAFTS_KEY) ?? '{}')
    if (typeof kept !== 'object' || kept === null) return {}
    // What a broken storage left, which is not a draft, goes.
    return Object.fromEntries(
      Object.entries(kept).filter(([, draft]) => typeof draft === 'object' && draft !== null && !Array.isArray(draft)),
    ) as KeptDrafts
  } catch {
    return {}
  }
}

/**
 * What was picked and typed in the card of a decision, kept on this computer like the drafts of the composer, so that
 * another task or screen, the pager, or quitting the app loses nothing while the decision waits. Answering forgets it.
 */
export function cardDraft(decisionId: string): CardDraft {
  const kept = readDrafts()[decisionId]
  if (!kept || typeof kept !== 'object') return NOTHING
  const picked = Array.isArray(kept.picked) ? kept.picked.filter((one) => typeof one === 'string') : []
  const words = typeof kept.words === 'string' ? kept.words : ''
  return typeof kept.scope === 'string' ? { picked, words, scope: kept.scope } : { picked, words }
}

export function keepCardDraft(decisionId: string, draft: CardDraft, now = Date.now()): void {
  const kept = readDrafts()
  if (draft.picked.length === 0 && !draft.words && draft.scope === undefined) delete kept[decisionId]
  else kept[decisionId] = { ...draft, picked: [...draft.picked], words: draft.words.slice(0, LONGEST), at: now }
  const newest = Object.entries(kept)
    .sort(([, a], [, b]) => (Number(b.at) || 0) - (Number(a.at) || 0))
    .slice(0, MOST_DRAFTS)
  try {
    localStorage.setItem(DRAFTS_KEY, JSON.stringify(Object.fromEntries(newest)))
  } catch {
    // A full storage keeps what it had.
  }
}

export const forgetCardDraft = (decisionId: string): void => keepCardDraft(decisionId, NOTHING)

// The folds of this window, also while another screen, like Settings or the Decision Box, is shown. A new window or a
// start of the app shows every card open.
let current: Folds = new Map()
const listeners = new Set<() => void>()

export const foldsNow = (): Folds => current

export function setFolds(folds: Folds): void {
  if (folds === current) return
  current = folds
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const useFolds = (): Folds => useSyncExternalStore(subscribe, foldsNow, foldsNow)
