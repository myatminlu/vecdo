import type { EngineClient } from '@vecdo/client'
import type { BotCard, CardRow, CardState, CardWords } from '@vecdo/protocol'
import { createContext } from 'react'

// The cards that Vecdo Bot prepares and only the user presses (`cards.ts` of the protocol). What a card says stays in the
// chat as the engine wrote it, and how it stands now is told apart from that.

/** How the cards stand, and what the user does with one. `null`: not in the chat of the bot. */
export const PreparedCards = createContext<{
  /** `undefined`: not known yet. `null`: so old that the engine no longer lists it, and none of these waits. */
  find: (id: string) => BotCard | null | undefined
  /** Sends back the very words that the card shows, which the app signs with what was chosen on it. */
  press: (id: string, words: CardWords, choice?: unknown) => Promise<unknown>
  leave: (id: string) => Promise<unknown>
} | null>(null)

export const preparedCards = (cards: BotCard[] | null, client: Pick<EngineClient, 'request'>) => ({
  find: (id: string) => (cards ? (cards.find((card) => card.id === id) ?? null) : undefined),
  press: (id: string, words: CardWords, choice?: unknown) =>
    client.request('bot.pressCard', { id, words, ...(choice === undefined ? {} : { choice }) }),
  leave: (id: string) => client.request('bot.leaveCard', { id }),
})

/**
 * What the user has chosen on each card that waits, for as long as the window is open: the chat takes a card away and
 * draws it anew, like when they look at another task and come back.
 */
export const CHOSEN = new Map<string, unknown>()

/** Of a card so old that the engine no longer lists it, the app does not know how it ended, and claims nothing. */
export const GONE = 'It is over. How it ended is too long ago to be shown here.'

/** What a line of a card does: it stays, changes, comes or goes. */
export type RowDoes = 'stays' | 'changes' | 'comes' | 'goes'
export const rowDoes = ({ now, will }: CardRow): RowDoes =>
  now === will ? 'stays' : now === undefined ? 'comes' : will === undefined ? 'goes' : 'changes'

/** A card of something new says "new" of no line: all of it is. */
export const saysNew = (rows: readonly CardRow[]) => rows.some(({ now }) => now !== undefined)

/** How a card ended, in a word before its title, and what the user can do when it did nothing. */
export const ENDED: Partial<Record<CardState, { word: string; look: 'good' | 'bad' | 'quiet'; again?: true }>> = {
  done: { word: 'done', look: 'good' },
  left: { word: 'not now', look: 'quiet' },
  changed: { word: 'nothing done', look: 'quiet', again: true },
  failed: { word: 'did not work', look: 'bad' },
  over: { word: 'ended', look: 'quiet', again: true },
}
