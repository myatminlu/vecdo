import { useState } from 'react'

// The words in a composer that are not sent yet, kept for each chat on this computer, so that going to another chat,
// closing its tab or quitting the app loses nothing. Sending takes them away.

const KEY = 'vecdo.drafts'
/** At most this many are kept, the oldest go first. */
const MOST = 100
/** A draft longer than this is not kept whole. */
const LONGEST = 100_000

type Kept = Record<string, { text: string; at: number }>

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

export function saveDraft(key: string, text: string, now = Date.now()): void {
  const kept = readAll()
  if (text.trim()) kept[key] = { text: text.slice(0, LONGEST), at: now }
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
  const update = (next: string) => {
    setState({ key, text: next })
    saveDraft(key, next)
  }
  return [text, update]
}
