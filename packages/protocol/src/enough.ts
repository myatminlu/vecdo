import { z } from 'zod'
import type { Params } from './index.ts'

const Id = z.uuid()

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
  /** How many of its files were in no commit, which `left` says too: to count them where many tasks were ended at once. */
  files: z.int().positive().optional().catch(undefined),
  /** Only for now, as they wrote about work that had ended already: nothing goes on there until they go on with it. */
  now: z.literal(true).optional().catch(undefined),
  /**
   * They marked it as done a moment ago, and the chat does not say so yet: its line comes once all that stays as it is was
   * looked at. A client shows `MARKED_LINE` in its place, so that they can take it back at once.
   */
  untold: z.literal(true).optional().catch(undefined),
})
export type Enough = z.infer<typeof Enough>

/** With what the line of the chat begins when they marked it as done. */
export const MARKED_LINE = 'You marked this as done.'

/**
 * The same in the history of the chat. `on`: false where the user took it back, and it goes on as before. `left` has then
 * the names of its tasks of which its agent was told nothing meanwhile. `pressed`: they marked it as done, or took back
 * that.
 */
export const EnoughNote = Enough.pick({ left: true, now: true }).extend({
  on: z.boolean(),
  pressed: z.literal(true).optional().catch(undefined),
})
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

// ---- "Done", which the user says themselves (`chat.done`) ----

/** What that is called wherever they do it, and how a task stands that they marked so with a press. */
export const MARK_DONE = 'Mark as done'
export const MARKED_DONE = 'You marked it as done'

/**
 * What the user is told of a task before it is marked as done, because no Undo brings it back or they may not have meant
 * it: what ends there now, or that it is open below a main chat that they marked, and goes on unless they mark it too.
 */
export const DoneAsk = z.object({
  /** The chat of the task. */
  id: Id,
  /** What ends there, each in a few words of Vecdo, like "Its checks". Empty: nothing runs in it. */
  ends: z.array(z.string()),
  /** The turn that ends with it, by which they say yes to just that one (`ends` of `chat.done`). */
  turnId: Id.nullable(),
  /** The main chat in the request to which it belongs, where they did not choose this one themselves. */
  below: Id.optional(),
})
export type DoneAsk = z.infer<typeof DoneAsk>

/** What `chat.done` did. Where it `asks`, it did nothing at all, and says what the user has to be told first. */
export const MarkedDone = z.object({
  /** Those that it ended, with when: an Undo takes back exactly this (`chat.notDone`). Not those that were ended before. */
  done: z.array(z.object({ id: Id, at: z.int() })),
  /** Those that stay as they are, each with why, as a sentence without the name of the task. */
  left: z.array(z.object({ id: Id, why: z.string() })),
  asks: z.array(DoneAsk),
})
export type MarkedDone = z.infer<typeof MarkedDone>

/** What `chat.notDone` took back, and what stays as it is, with why. */
export const TakenBackDone = MarkedDone.pick({ left: true }).extend({ done: z.array(Id) })
export type TakenBackDone = z.infer<typeof TakenBackDone>

/** So many chats go with one `chat.done`, and with one `chat.notDone`. */
export const MOST_DONE = 1_000
export const doneParts = <One>(all: readonly One[]): One[][] =>
  Array.from({ length: Math.ceil(all.length / MOST_DONE) }, (_, n) => all.slice(n * MOST_DONE, (n + 1) * MOST_DONE))

/** What a client asks the user before anything is marked: what it had asked the engine for, and what they have to know. */
export interface DoneAsking {
  /** With all that they had said yes to before. */
  request: Params<'chat.done'>
  /** Only of tasks that they are shown, because to another one they say no yes. */
  asks: readonly DoneAsk[]
}

const turnsOf = (asks: readonly DoneAsk[]): string[] => asks.flatMap(({ turnId }) => turnId ?? [])

/**
 * What is asked for once they said yes to all of it: what was split off is done too, and the turns end of which they were
 * told. That is another request where it is too much for one, and it goes first, so that nobody is asked about it once more.
 */
export function doneWithAll({ request, asks }: DoneAsking): Params<'chat.done'>[] {
  const chosen = new Set(request.chatIds)
  const below = asks.flatMap(({ id }) => (chosen.has(id) ? [] : [id]))
  const all = { ...request, ends: [...(request.ends ?? []), ...turnsOf(asks)] }
  return chosen.size + below.length > MOST_DONE
    ? [...doneParts(below), [...chosen]].map((chatIds) => ({ ...all, chatIds }))
    : [{ ...all, chatIds: [...chosen, ...below] }]
}

/**
 * The other answer: only what they chose, where something below that is open, which then goes on. Else only those in which
 * nothing runs. `null`: that is none, and there is no other answer.
 */
export function doneWithLess({ request, asks }: DoneAsking): Params<'chat.done'> | null {
  const below = asks.filter((ask) => ask.below !== undefined)
  if (below.length > 0)
    return {
      ...request,
      ends: [...(request.ends ?? []), ...turnsOf(asks.filter((ask) => ask.below === undefined))],
      goOnChatIds: [...(request.goOnChatIds ?? []), ...below.map(({ id }) => id)],
    }
  const run = new Set(asks.map(({ id }) => id))
  const chatIds = request.chatIds.filter((id) => !run.has(id))
  return chatIds.length > 0 ? { ...request, chatIds } : null
}
