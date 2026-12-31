import type { Outside, OutsideByBot } from './schema.ts'

// How a chat is marked whose agent read text from outside (`Store.markOutside`), and how long that holds. What it read
// itself, or got from another task that did, it has before it from then on, so that mark stays. What came only with words
// of Vecdo Bot is another thing: the bot reads of every task that it leads, so a message of it that only names one was a
// mark for ever on the next one, and in the end on all of them, as the owner found on 2026-12-28. Such a mark holds
// while the agent works on that message. Nothing rests on a mark alone, as outside-text.ts says.

/** In `Outside.from`: what the agent of a chat read itself. */
export const OWN = ''
/** How the engine says that something came with words of Vecdo Bot (`Authority.spreads`). */
export const BY_BOT = 'through Vecdo Bot'

/** A mark as it counts now. `passes`: only for a while, because all of it came with words of Vecdo Bot. */
export interface OutsideNow extends Outside {
  passes?: true
}

/** What was read, for whoever reads why something is not done, with how long that counts. */
export const outsideTold = (mark: OutsideNow | null): string | null =>
  mark && (mark.passes ? `${mark.what}, for as long as it works on that message` : mark.what)

/** What a chat keeps: what stays, and what came only through Vecdo Bot, also when that holds no more. */
export interface Marks {
  own: Outside | null
  byBot: OutsideByBot | null
}

/** Who read it from outside, each with when that was last. What an older version marked counts as read by itself. */
export const readersOf = (mark: Outside | null): Record<string, number> =>
  mark ? (mark.from ?? { [OWN]: mark.last ?? mark.at }) : {}

/** The same of several, each with the last time. */
export function newestOf(...all: Record<string, number>[]): Record<string, number> {
  const newest: Record<string, number> = {}
  for (const [id, at] of all.flatMap((one) => Object.entries(one))) newest[id] = Math.max(at, newest[id] ?? 0)
  return newest
}

/** Whether these readers bring something that the others did not have yet. */
export const isNews = (brought: Record<string, number>, had: Record<string, number>): boolean =>
  Object.entries(brought).some(([id, at]) => at > (had[id] ?? 0))

/** An older version kept what came through the bot as if it stayed. `after`: it did not say after which event that was. */
export const wasByBot = (mark: Outside): boolean =>
  mark.from !== undefined &&
  mark.from[OWN] === undefined &&
  mark.what.startsWith(BY_BOT) &&
  (mark.lastWhat ?? mark.what).startsWith(BY_BOT)

/** A mark with something new, at this time. */
export function markedAt(before: Outside | null, at: number, what: string, from: Record<string, number>): Outside {
  const readers = newestOf(readersOf(before), from)
  return before ? { ...before, last: at, lastWhat: what, from: readers } : { at, what, from: readers }
}

/** Both as one: the first time of either, and the last. */
export function together(one: Outside | null, other: Outside | null): Outside | null {
  if (!one || !other) return one ?? other
  const [first, second] = one.at <= other.at ? [one, other] : [other, one]
  const lastOf = (mark: Outside) => mark.last ?? mark.at
  const newer = lastOf(second) >= lastOf(first) ? second : first
  return {
    ...{ at: first.at, what: first.what, last: lastOf(newer), lastWhat: newer.lastWhat ?? newer.what },
    from: newestOf(readersOf(one), readersOf(other)),
  }
}
