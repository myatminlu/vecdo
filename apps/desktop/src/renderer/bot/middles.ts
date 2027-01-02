import type { BotCard, CardWords } from '@vecdo/protocol'
import type { ComponentType } from 'react'
import { CleanUpMiddle } from './CleanUpMiddle.tsx'
import { cleanUpButton, firstTicked } from './clean-up-card.ts'

// The middle of a prepared card that its kind draws itself, like a list to choose from, below the lines that every card
// has. The frame, the buttons, the signature and how the card ended are those of every card (`PreparedCard.tsx`).

export interface MiddleProps {
  /** What the engine wrote. `words.view` is what its kind says for this middle. */
  words: CardWords
  /** How the card stands, with the `result` that its kind wrote down so far. `null`: not known. */
  card: BotCard | null
  /** What is chosen now, as `first` or `onChoose` gave it. */
  choice: unknown
  /** `null`: nothing can be chosen any more. */
  onChoose: ((choice: unknown) => void) | null
}

export interface CardMiddle {
  Middle: ComponentType<MiddleProps>
  /** What is chosen when the card appears. Without it nothing is chosen, and the press sends no choice. */
  first?: (words: CardWords) => unknown
  /** What the button says for what is chosen, and why it cannot be pressed so. Without it, the words of the card. */
  button?: (words: CardWords, choice: unknown) => { label?: string; blocked?: string }
  /** It shows what the lines of the card say itself, so they do not stand above it once more. */
  hasRows?: true
  /** Its kind does one thing after the other, and Stop ends it between two of them (`stops` of the engine). */
  stops?: true
}

/** A line for each kind that draws its middle itself, by its name in `apps/engine/src/cards/kinds.ts`. */
export const MIDDLES: ReadonlyMap<string, CardMiddle> = new Map<string, CardMiddle>([
  ['clean-up', { Middle: CleanUpMiddle, first: firstTicked, button: cleanUpButton, hasRows: true, stops: true }],
])
