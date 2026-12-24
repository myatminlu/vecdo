import { automation } from './automation.ts'
import { defaultModel } from './default-model.ts'
import type { AnyCardKind } from './kind.ts'

/**
 * The kinds of cards that Vecdo Bot can prepare, a line for each. Never one that changes the brakes of the bot, what is
 * asked, the Decider, the devices or Full access: those the user changes themselves in Settings.
 */
export const CARD_KINDS: readonly AnyCardKind[] = [
  // In the order of their names.
  automation,
  defaultModel,
]
