import { MOST_PREFERENCES, type Preference } from '@vecdo/protocol'
import { createContext } from 'react'

// How the user likes to work, for the page About you and for the line in the chat where an agent noticed it.

/** What is remembered now, and how to change it. `null` where nobody can, like in a preview. */
export const Preferences = createContext<{
  list: Preference[]
  save: (id: string, text: string) => Promise<unknown>
  remove: (id: string) => Promise<unknown>
  /** Opens the page where all of them are. */
  open: () => void
} | null>(null)

/** Those that count, that were noticed once and that the user took out, the newest first but the first. */
export function preferencesOf(list: Preference[]) {
  const newest = (status: Preference['status']) =>
    list.filter((one) => one.status === status).sort((a, b) => b.changedAt - a.changedAt)
  const active = list.filter(({ status }) => status === 'active').sort((a, b) => a.createdAt - b.createdAt)
  return { active, noticed: newest('noticed'), removed: newest('removed'), full: active.length >= MOST_PREFERENCES }
}

/** Where one comes from: the words of the user that showed it last, or that they wrote it so. */
export function sourceOf({ seen }: Pick<Preference, 'seen'>): string {
  const last = seen.at(-1)
  if (!last) return 'Written by you'
  const quote = last.quote.length > 140 ? `${last.quote.slice(0, 139).trimEnd()}…` : last.quote
  return `${seen.length > 1 ? `Seen in ${seen.length} tasks. ` : ''}You wrote: “${quote}”`
}
