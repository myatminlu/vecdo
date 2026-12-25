import { useState } from 'react'

// What the user chose on a prepared card and has not pressed yet, kept on this computer like a draft. Else a task that
// they took out of a card would be ticked again when they come back from looking at it, and go with the next press.

const KEY = 'vecdo.card-choices'
/** The newest cards whose choice is kept: more than can wait for the user at once. */
const MOST = 50

type Kept = Record<string, { choice: unknown; at: number }>

function read(): Kept {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return typeof data === 'object' && data !== null && !Array.isArray(data) ? (data as Kept) : {}
  } catch {
    return {}
  }
}

/** Those of this window, which count also when the storage has no room for them. */
const here = new Map<string, unknown>()

function keep(id: string, choice: unknown): void {
  here.set(id, choice)
  const all = Object.entries({ ...read(), [id]: { choice, at: Date.now() } })
  try {
    localStorage.setItem(
      KEY,
      JSON.stringify(Object.fromEntries(all.sort(([, a], [, b]) => b.at - a.at).slice(0, MOST))),
    )
  } catch {
    // Without room, they are kept while the app runs.
  }
}

/** What is chosen on a card: as the user left it, else `first`. A card never changes, so neither does what can be chosen. */
export function useChoice(id: string, first: () => unknown): [unknown, (choice: unknown) => void] {
  const [choice, setChoice] = useState(() => (here.has(id) ? here.get(id) : (read()[id]?.choice ?? first())))
  const choose = (next: unknown) => {
    keep(id, next)
    setChoice(next)
  }
  return [choice, choose]
}
