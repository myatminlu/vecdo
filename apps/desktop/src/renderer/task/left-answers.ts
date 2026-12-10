import { useSyncExternalStore } from 'react'
import type { Answers } from './left.ts'

// The answers given in a card of what is left to the user, kept on this computer like a draft, until they go to the
// agent in one message, and after that for the card to show them.

export interface Kept {
  answers: Answers
  /** The id of the message that takes them to the agent: the same when it is sent again, so it goes once. */
  message: string | null
  /** The message has gone. */
  sent: boolean
  at: number
}

const KEY = 'vecdo.left-answers'
/** The newest cards whose answers are kept. */
const MOST = 200
const listeners = new Set<() => void>()
let kept: Record<string, Kept> = read()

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
  const all = { ...kept, [id]: { ...before, ...change, at: Date.now() } }
  kept = Object.fromEntries(
    Object.entries(all)
      .sort(([, a], [, b]) => b.at - a.at)
      .slice(0, MOST),
  )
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
