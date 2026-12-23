import type { BotLogin } from '@vecdo/protocol'
import { createContext } from 'react'

/** What the card for a login of Vecdo Bot needs, and how the user lends it. `null`: not in the chat of the bot. */
export const Lending = createContext<{
  /** `null`: the login is not ticked for the bot any more, or gone. */
  find: (accountId: string) => BotLogin | null
  /** Whether the bot is on, so that something can be lent at all. */
  on: boolean
  /** Percent of every login that is kept for the user. */
  keep: number
  /** Until when, or `null` to take it back. */
  lend: (accountId: string, until: number | null) => Promise<unknown>
} | null>(null)
