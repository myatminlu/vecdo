import { type Chat, stateOf } from '@vecdo/protocol'
import { useSyncExternalStore } from 'react'
import type { Answers } from './left.ts'

// The answers given in a card of what is left to the user, kept on this computer like a draft, until they go to the
// agent in one message, and after that for the card to show them.

export interface Kept {
  answers: Answers
  /** The id of the message that takes them to the agent: the same when it is sent again, so it goes once. */
  message: string | null
  /** The words that `message` was made for: other words get another id. */
  words?: string | null
  /** The message has gone. */
  sent: boolean
  /** Sending it failed, as the app heard: it goes again only with a click, never by itself. */
  failed?: boolean
  /** What the user started to write for each thing, by its place, kept like a draft. Nothing where they wrote none. */
  drafts?: (string | undefined)[]
  at: number
}

const KEY = 'vecdo.left-answers'
/** The newest cards whose answers are kept. */
const MOST = 200
const listeners = new Set<() => void>()
let kept: Record<string, Kept> = read()
/** The same for who reads all of them, like the window: not a new one for each letter that is typed in a card. */
let all = kept

function read(): Record<string, Kept> {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return typeof data === 'object' && data !== null && !Array.isArray(data) ? (data as Record<string, Kept>) : {}
  } catch {
    return {}
  }
}

/** Keeps a change of the answers of a card, and tells the cards. */
export function keep(id: string, change: Partial<Omit<Kept, 'at'>>): void {
  const before = kept[id] ?? { answers: [], message: null, sent: false, at: 0 }
  kept = Object.fromEntries(
    Object.entries({ ...kept, [id]: { ...before, ...change, at: Date.now() } })
      .sort(([, a], [, b]) => b.at - a.at)
      .slice(0, MOST),
  )
  if (Object.keys(change).some((what) => what !== 'drafts')) all = kept
  try {
    localStorage.setItem(KEY, JSON.stringify(kept))
  } catch {
    // Without room, they are kept while the app runs.
  }
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** What a card keeps, `null` before its first answer; drawn again when it changes. */
export const useKept = (id: string): Kept | null => useSyncExternalStore(subscribe, () => kept[id] ?? null)

/** What a card keeps now, also before it is drawn again, like for two clicks in the same moment. */
export const keptOf = (id: string): Kept | null => kept[id] ?? null

/** Every card that something was kept for, the same object until an answer changes: words that are still written do not. */
export const useAllKept = (): Readonly<Record<string, Kept>> => useSyncExternalStore(subscribe, () => all)

/**
 * Whether the user dealt with what the last answer of a chat left to them: its answers went, or every thing was skipped,
 * after the answer ended. The ids of cards begin with the one of their chat.
 */
export const answeredSince = (all: Readonly<Record<string, Kept>>, chatId: string, endedAt: number): boolean =>
  Object.entries(all).some(([id, { sent, at }]) => sent && at >= endedAt && id.startsWith(`${chatId}:`))

/** What the last answer of a chat asks and the user skipped in its card, up to when that turn ended (`bot.dropLeft`). */
export interface SkippedHere {
  chatId: string
  turnId: string
  at: number
}

/**
 * The chats whose last answer the engine still takes as waiting for the user, although they skipped all that it asks in
 * its card, or took it out of the Decision Box before the engine heard of that: it has to be told, so that it waits
 * nowhere any more. Not of answers that went as a message, which the engine sees itself.
 */
export function skippedHere(all: Readonly<Record<string, Kept>>, chats: readonly Chat[]): SkippedHere[] {
  // The ids of cards begin with the one of their chat.
  const skipped = new Map<string, number>()
  for (const [id, { sent, message, at }] of Object.entries(all)) {
    const chatId = id.split(':')[0] ?? ''
    if (sent && message === null) skipped.set(chatId, Math.max(at, skipped.get(chatId) ?? 0))
  }
  return chats.flatMap((chat) => {
    const { id: chatId, status, lastTurn } = chat
    const at = lastTurn?.endedAt
    if (status !== 'finished' || !at || (skipped.get(chatId) ?? 0) < at || !stateOf(chat).asks) return []
    return [{ chatId, turnId: lastTurn.id, at }]
  })
}

/** The cards whose answers are on their way now: one message at a time for each. */
const sending = new Set<string>()

/** Whether a card may send its answers now, which it then does until `sent` says it is done. */
export function startSending(id: string): boolean {
  if (sending.has(id)) return false
  sending.add(id)
  return true
}

export function sent(id: string): void {
  sending.delete(id)
}
