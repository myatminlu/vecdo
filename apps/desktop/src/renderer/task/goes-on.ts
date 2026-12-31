import { atTime, type GoesOn, type WaitsWhy, type WaitsYours } from '@vecdo/protocol'
import { type CardItem, type CardSource, type Carried, matchThings } from './left.ts'

// What the card of what an answer asks says of the time at which its task goes on without the user (`TaskState.goesOn`),
// and of why the rest waits for them (`TaskState.stays`). Only the engine decides that. No React here, so that tests can
// check it.

/** What becomes of each thing of a card when nobody answers it, by the place of the thing. */
export interface Unanswered {
  /** With which answer the task goes on. */
  goes: ReadonlyMap<number, string>
  /** Why it waits for the user. */
  stays: ReadonlyMap<number, WaitsWhy>
}

/**
 * The same, from what the engine says of the questions by their numbers. The Decider has the points of the agent in words
 * of its own, so on its card they are found through the card of the agent that it took on: the task goes on with what its
 * agent recommended, also where the Decider thought otherwise.
 */
export function unanswered(
  { goesOn, stays }: { goesOn: Pick<GoesOn, 'asks'> | null; stays: Pick<WaitsYours, 'asks'> | null },
  items: CardItem[],
  source: CardSource,
  carry: readonly Carried[],
): Unanswered {
  const goes = new Map<number, string>()
  const waits = new Map<number, WaitsWhy>()
  const own = source === 'agent' ? items : carry.findLast((card) => card.source === 'agent')?.left.items
  if (!own) return { goes, stays: waits }
  const places = own === items ? items.map((_, n) => n) : matchThings(items, own)
  for (const [n, at] of places.entries()) {
    if (at === null) continue
    const answer = goesOn?.asks.includes(at + 1) ? own[at]?.leaning : null
    const why = stays?.asks.find(({ ask }) => ask === at + 1)?.why
    if (answer) goes.set(n, answer)
    else if (why) waits.set(n, why)
  }
  return { goes, stays: waits }
}

/** When it goes on, like "at 3:45 pm", and "in a moment" once that time has come, like while the computer is busy. */
export const goesOnWhen = (at: number, now = Date.now()): string => (at <= now ? 'in a moment' : atTime(at, now))

/** What the line under the things of a card says of a task that goes on. */
export interface Goes {
  at: number
  /** With how many of `all` it goes on, 0 where that is not known. */
  went: number
  all: number
  /**
   * With what, of the thing that is shown, where none of its options says it: what the Decider would take stands there as
   * recommended, while the task goes on with what its agent recommends.
   */
  named: string | null
}

export function goesOnWords({ at, went, all, named }: Goes, now = Date.now()): string {
  const which = went === 0 || went >= all ? 'Goes on' : `${went} of ${all} ${went === 1 ? 'goes' : 'go'} on`
  return `${which} ${goesOnWhen(at, now)} with what the agent recommends${named === null ? '' : `: ${named}`}`
}
