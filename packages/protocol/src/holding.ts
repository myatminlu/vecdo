import { z } from 'zod'

// What of the user holds the work, and the button that ends it: one place for the engine, which names the button where it
// refuses something, and for the apps, which show it. There are two holds, and the button of one does not end the other:
// "Pause all" holds everything until "Resume all", and "Stop the bot" holds Vecdo Bot with the tasks that it leads until
// "Resume the bot".

export const PAUSE_ALL = 'Pause all'
export const RESUME_ALL = 'Resume all'
export const STOP_BOT = 'Stop the bot'
export const RESUME_BOT = 'Resume the bot'

/** Why "Resume all" leaves a task that the user paused or stopped by itself. */
export const PAUSED_BY_ITSELF = 'You paused or stopped it by itself, so it goes on when you let that one go on.'

/** Since when the user holds everything, and since when Vecdo Bot with its tasks. `null`: that does not hold. */
export interface Holding {
  all: number | null
  bot: number | null
}

/** What holds Vecdo Bot and its tasks now, from what the engine says of both. */
export const holdingOf = (
  pause: { all: number | null },
  bot: { stopped: { at: number } | null } | null = null,
): Holding => ({ all: pause.all, bot: bot?.stopped?.at ?? null })

export const isHeld = ({ all, bot }: Holding): boolean => all !== null || bot !== null

/** The buttons that let Vecdo Bot and its tasks go on, by their names, the one for everything first. */
export const buttonsOf = ({ all, bot }: Holding): string[] => [
  ...(all === null ? [] : [RESUME_ALL]),
  ...(bot === null ? [] : [RESUME_BOT]),
]

/**
 * Why a task does not work after it was resumed, for clients that say it or offer what helps. `login`: its login is
 * paused or gone, and no other one goes on. `limit`: its login is at its limit. `card`: it waits for an answer of the
 * user. `hangs`: its last agent did not end when it was told to, and may still change files. `bot`: the user stopped
 * Vecdo Bot, which leads it. `all`: everything is paused. `again`: the user paused it meanwhile, and the newer press
 * counts. `own`: they paused or stopped it by itself, which "Resume all" leaves so. `key`: it works with an API key,
 * which costs money. `turn`: others go on first, so that the computer is not too busy. `other`: as its words say.
 */
export const NotYet = z.enum(['login', 'limit', 'card', 'hangs', 'bot', 'all', 'again', 'own', 'key', 'turn', 'other'])
export type NotYet = z.infer<typeof NotYet>
