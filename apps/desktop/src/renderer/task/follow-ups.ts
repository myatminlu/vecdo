import type { FollowUp, Params } from '@vecdo/protocol'
import { createContext } from 'react'

// What agents look at again later, for their cards in the chat and on the page Automations.

/** The follow-ups as they stand now, and how to change one. `null` where nobody can, like in a preview. */
export const FollowUps = createContext<{
  list: FollowUp[]
  change: (params: Params<'followup.change'>) => Promise<unknown>
  start: (id: string) => Promise<unknown>
} | null>(null)

const YEAR = 366 * 24 * 60 * 60_000

/** Like "Wed, Dec 23 at 9:00 am", with the year when it is far away. */
export function dueWords(at: number, now = Date.now()): string {
  const year = Math.abs(at - now) > YEAR / 2 ? ({ year: 'numeric' } as const) : {}
  const day = new Date(at).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...year })
  const time = new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase()
  return `${day} at ${time}`
}

/** What a card says about how its follow-up stands. */
export function followUpState({ status, dueAt, reason }: Pick<FollowUp, 'status' | 'dueAt' | 'reason'>): {
  words: string
  tone: 'quiet' | 'good' | 'bad'
  /** Whether it can still be changed, started or cancelled. */
  open: boolean
} {
  switch (status) {
    case 'waiting':
      return { words: reason ?? dueWords(dueAt), tone: 'quiet', open: true }
    case 'failed':
      return { words: `Could not start: ${reason ?? 'unknown'}`, tone: 'bad', open: true }
    case 'started':
      return { words: 'Started, see below', tone: 'good', open: false }
    case 'cancelled':
      return { words: 'Cancelled', tone: 'quiet', open: false }
  }
}

/** The value of a field for a day and a time, in the time of this computer: "2026-12-23T09:00". */
export function fieldOf(at: number): string {
  const local = new Date(at - new Date(at).getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 16)
}

export function timeOfField(value: string): number | null {
  const at = new Date(value).getTime()
  return value && !Number.isNaN(at) ? at : null
}
