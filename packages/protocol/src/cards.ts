import { z } from 'zod'

// Cards that Vecdo Bot prepares and the user presses, as the owner decided on 2026-12-23: for what the bot may not change
// itself, like a setting, it proposes a change of a known kind (`apps/engine/src/cards/kinds.ts`). The engine writes every
// word of the card from what is so now, keeps the change that it stands for, and does exactly that when the user presses
// its button in their app. The app sends back the words that it showed (`bot.pressCard`), so its signature says what the
// user saw. Nothing else presses a card: it is no question, so neither the bot nor the Decider answers it, also not
// while the user handed over everything.

const Id = z.uuid()

/**
 * One line of a card. With only `now` it goes away, with only `will` it is new, and with both it changes. With both the
 * same it stays as it is, and clients show it without a change.
 */
export const CardRow = z.object({
  label: z.string().min(1).max(200),
  /** How it is now. */
  now: z.string().max(20_000).optional(),
  /** How it is after the press. */
  will: z.string().max(20_000).optional(),
  /** A text of several lines, like what an agent is told each time: clients show all of it as it is, never as Markdown. */
  long: z.boolean().optional(),
  /** Vecdo Bot wrote these words, not the engine, and the card says so. */
  byBot: z.boolean().optional(),
  /**
   * It changes by itself, like what a login has left or when something runs next. Every other line has to say the same
   * at the press as on the card, or nothing is done.
   */
  moves: z.boolean().optional(),
})
export type CardRow = z.infer<typeof CardRow>

/** All that a card says, written by the engine. */
export const CardWords = z.object({
  /** What it does, as a question or a sentence. */
  title: z.string().min(1).max(300),
  /**
   * That Vecdo Bot had text from outside before it when it prepared the card, which may want something of the user. No
   * kind writes it, and clients show it above all else.
   */
  warning: z.string().max(1_000).optional(),
  rows: z.array(CardRow).max(100),
  /** What else the user should know before they press, a sentence each. */
  notes: z.array(z.string().min(1).max(1_000)).max(12),
  /** How to go back afterwards, or that there is no way back. */
  back: z.string().min(1).max(1_000),
  /** The words of its button, which say what it does. */
  button: z.string().min(1).max(60),
  /**
   * The settings that it changes, each with its whole new value, which the press then grants (`covers`). Only those of
   * `CARD_SETTINGS`.
   */
  settings: z.record(z.string(), z.unknown()).optional(),
  /** What a card with a middle of its own draws there, like a list to choose from, as its kind says it. */
  view: z.unknown().optional(),
})
export type CardWords = z.infer<typeof CardWords>

/**
 * How a card stands. `open`: it waits for the user. `doing`: they pressed it, and Vecdo looks at everything again and does
 * it. `done`: all of it, or as much as `said` says. `left`: "Not now". `changed`: what it was about is not the same any
 * more, so nothing was done. `failed`: it began and did not end well, see `said`. `over`: its time is over, a newer card
 * took its place or Vecdo Bot was turned off. Only an open card can be pressed, and none opens again.
 */
export const CardState = z.enum(['open', 'doing', 'done', 'left', 'changed', 'failed', 'over'])
export type CardState = z.infer<typeof CardState>

/** A card as it stands now. What it says is in the event `card.asked` of its chat, which stays. */
export const BotCard = z.object({
  id: Id,
  /** The name of its kind, for clients that draw its middle themselves. */
  kind: z.string(),
  title: z.string(),
  state: CardState,
  /** What was done, or why not, in words for the user. `null` while it waits. */
  said: z.string().nullable(),
  /** What its kind wrote down while it did it, like how each task of a list went. Also while it still works. */
  result: z.unknown().optional(),
  at: z.int(),
  /** Until when it can be pressed. */
  until: z.int(),
  endedAt: z.int().nullable(),
})
export type BotCard = z.infer<typeof BotCard>
