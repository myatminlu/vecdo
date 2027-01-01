import { z } from 'zod'

// Nobody goes on with what the user stopped but the user, as the owner asked on 2026-12-31. They stop the work in a chat
// with Stop, with Pause, or in words, there or to Vecdo Bot, and in one of two ways:
//
// - For good: "good, I like it, stop here", "not needed any more", or the button for it. Its checks, its review and its
//   fixes end, nobody is woken for what is left, and code, branch and pull request stay as they are.
// - For now: Stop, Pause, "hold on", "wait". The same rests, and goes on as before once they let it.
//
// It goes on only when they ask for work there again, or press that it does. The engine keeps it
// (apps/engine/src/enough.ts), and only the user begins it: with a press, or with words of theirs that a check reads.

/** That the user ended the work in a chat, or lets it rest where nothing worked, while it holds. */
export const Enough = z.object({
  /** When they said it. */
  at: z.int(),
  /** What stayed as it was then, each in a few words, like "The review was cut off". Empty when nothing was open. */
  left: z.array(z.string()),
  /** Only for now, as they wrote about work that had ended already: nothing goes on there until they go on with it. */
  now: z.literal(true).optional().catch(undefined),
})
export type Enough = z.infer<typeof Enough>

/** The same in the history of the chat. `on`: false where the user took it back, and it goes on as before. */
export const EnoughNote = Enough.pick({ left: true, now: true }).extend({ on: z.boolean() })
export type EnoughNote = z.infer<typeof EnoughNote>

/**
 * What the user is asked about a chat in which they stopped the work, once for each time that they stop it: something
 * happened for which it would have to go on, and nobody goes on before they say so. What "Go on" does there says
 * `goesOnBy`. "Leave it as it is" is `chat.enough` with the time of this question.
 */
export const GoOn = z.object({
  /** Why, in a sentence of Vecdo. */
  why: z.string(),
  at: z.int(),
  /** The follow-up whose time has come (`followup.start`). */
  followUp: z.string().optional().catch(undefined),
  /** Nothing has to begin for it: its work had ended, and it only is no more stopped. */
  opens: z.literal(true).optional().catch(undefined),
})
export type GoOn = z.infer<typeof GoOn>

/**
 * What "Go on" does for such a question, the same in every client: it starts the follow-up, resumes the paused task by its
 * name, only takes the stop back (`chat.enough` with `on: false`), or says `CONTINUE` there.
 */
export type GoesOnBy = 'followUp' | 'resume' | 'opens' | 'continue'
export const goesOnBy = ({ followUp, opens }: Pick<GoOn, 'followUp' | 'opens'>, isPaused: boolean): GoesOnBy =>
  followUp ? 'followUp' : isPaused ? 'resume' : opens ? 'opens' : 'continue'

/** How a task stands that the user ended, and one that only rests, the same everywhere. */
export const ENDED_HERE = 'You ended it here'
export const RESTS_HERE = 'You paused it, until you go on with it'

/** What the two answers to such a question are called (`GoOn`). */
export const GO_ON_ANSWERS = { goOn: 'Go on', leave: 'Leave it as it is' } as const
