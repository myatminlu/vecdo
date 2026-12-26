import { addProject } from './add-project.ts'
import { automation } from './automation.ts'
import { cleanUp } from './clean-up.ts'
import { defaultModel } from './default-model.ts'
import { hideProject } from './hide-project.ts'
import type { AnyCardKind } from './kind.ts'
import { renameProject } from './rename-project.ts'

/**
 * The kinds of cards that Vecdo Bot can prepare, a line for each. Never one that changes the brakes of the bot, what is
 * asked, the Decider, the devices or Full access: those the user changes themselves in Settings.
 */
export const CARD_KINDS: readonly AnyCardKind[] = [
  // In the order of their names.
  addProject,
  automation,
  cleanUp,
  defaultModel,
  hideProject,
  renameProject,
]
