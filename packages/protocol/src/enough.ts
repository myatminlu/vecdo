import { z } from 'zod'

// "Good, I like it, stop here", as the owner asked on 2026-12-31: the user ended the work in a chat, because they are
// satisfied or want nothing more of it. Its checks, its review and its fixes end, nobody is woken for what is left, and
// code, branch and pull request stay as they are. It goes on only when they ask for work there again. The engine keeps it
// (apps/engine/src/enough.ts), and only the user begins it: with a press, or with words of theirs that a check reads.

/** That the user ended the work in a chat, while it holds. */
export const Enough = z.object({
  /** When they said it. */
  at: z.int(),
  /** What stayed as it was then, each in a few words, like "The review was cut off". Empty when nothing was open. */
  left: z.array(z.string()),
})
export type Enough = z.infer<typeof Enough>

/** The same in the history of the chat. `on`: false where the user took it back, and it goes on as before. */
export const EnoughNote = Enough.pick({ left: true }).extend({ on: z.boolean() })
export type EnoughNote = z.infer<typeof EnoughNote>

/** How a task stands that the user ended, the same everywhere. */
export const ENDED_HERE = 'You ended it here'
