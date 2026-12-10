import { useSyncExternalStore } from 'react'

// The card of a decision folded while the user reads, as the owner chose on 2026-12-10: in its place a bar of one line
// with the question, which opens it again. Folding never answers or skips a decision, and what the user picked or typed
// in the card stays. It opens on a click, with ⌘L, or when a new decision comes, never because the chat moved.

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

/** What the folded bar says stays in the card, like "1 picked · draft kept", or null when nothing does. */
export function keptNote(picked: number, draft: string): string | null {
  const parts = [...(picked > 0 ? [`${picked} picked`] : []), ...(draft.trim() ? ['draft kept'] : [])]
  return parts.length > 0 ? parts.join(' · ') : null
}

/** What the user picked and typed in the card of a decision before answering: options, or items to keep, and words. */
export interface CardDraft {
  picked: readonly string[]
  words: string
}

const EMPTY: CardDraft = { picked: [], words: '' }
/** As many cards as anyone answers at once, and more. The oldest go first. */
const CARD_DRAFTS = 100
const drafts = new Map<string, CardDraft>()

/**
 * What was picked and typed in the card of a decision, kept while the card is drawn again, like after another task or
 * screen was shown, or another decision of the card: so the folded line can say "draft kept" and mean it.
 */
export const cardDraft = (decisionId: string): CardDraft => drafts.get(decisionId) ?? EMPTY

export function keepCardDraft(decisionId: string, draft: CardDraft): void {
  drafts.delete(decisionId)
  if (draft.picked.length === 0 && !draft.words) return
  drafts.set(decisionId, draft)
  for (const oldest of drafts.keys()) {
    if (drafts.size <= CARD_DRAFTS) break
    drafts.delete(oldest)
  }
}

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
