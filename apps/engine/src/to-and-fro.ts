// Whether the tasks that Vecdo Bot leads write to each other round and round, or one of them writes to another on and on.
// Until 0.1.9 a task took thirty messages a day, so that two that write to each other never go on without an end. The
// owner wants no such limit, as they said on 2026-12-26, when a release that takes in what many tasks found was written to
// no more: so no message is held back by how many there were. What goes round is seen by itself here, and Vecdo Bot is
// told of it, which looks and decides.
//
// Argued against, and what holds then:
// - A ring of three. It is the way that the messages went that counts, not a pair: each one takes along who had written
//   before it, so whoever comes by again and again on one way is found, in a ring of any size.
// - A text from outside makes a task write on and on. Nobody has to answer for that, so it is seen by itself (`flood`).
//   Each message takes the mark of that text along (`Authority.spreads`), and what all of it may use up stays what the
//   user set: how many agents work at once, and what each login keeps for them. A task that fails in a row is not started
//   again. Vecdo Bot stops the one that writes, and so does the user.
// - Work that goes well looks the same. So it is only told, never stopped, and each time only once it went on for twice as
//   long, so that a long release wakes the bot a few times and not all day.
// - A name or a message of a task that wants something of the bot. It is told who, and how often, never what they wrote.

/** Vecdo Bot itself, as one that writes. */
export const BOT = 'bot'

/** So often the same one comes by on one way, without a word of the user, until it is told. */
export const ROUNDS = 6
/** So many messages of one to the same other one, in this time. */
export const FLOOD = 10
export const FLOOD_MS = 10 * 60_000
/** What a message follows from is known for so long. */
const KNOWN_MS = 24 * 60 * 60_000

/** `round`: they write to each other, `chatIds` are all who are in it. `flood`: the first writes to the second on and on. */
export interface Round {
  is: 'round' | 'flood'
  times: number
  chatIds: string[]
}

/** The way that led to what a chat does now: how often each one was on it, and how often that was when it was last told. */
interface Way {
  by: ReadonlyMap<string, number>
  told: number
  at: number
}

/** Only in memory: after a restart it is seen anew, a few messages later. */
export class ToAndFro {
  readonly #ways = new Map<string, Way>()
  readonly #sent = new Map<string, { at: number[]; told: number }>()

  /** One wrote to another. What goes round with that, once it has to be told. `userWrote`: when the user last wrote there. */
  wrote(from: string, to: string, at: number, userWrote: (id: string) => number | null): Round | null {
    const wroteAt = Math.max(userWrote(from) ?? 0, userWrote(to) ?? 0)
    // Vecdo Bot answers what the other one did, so it goes on with the way of that one.
    const before = this.#wayOf(from === BOT ? to : from, at, wroteAt)
    const by = new Map(before?.by)
    if (from === BOT || !before) by.set(from, (by.get(from) ?? 0) + 1)
    by.set(to, (by.get(to) ?? 0) + 1)
    const rounds = (by.get(to) ?? 1) - 1
    const isRound = rounds >= Math.max(ROUNDS, 2 * (before?.told ?? 0))
    const way: Way = { by, told: isRound ? rounds : (before?.told ?? 0), at }
    // Who is written to by many keeps the longest way.
    const own = this.#wayOf(to, at, wroteAt)
    if (!own || (own.by.get(to) ?? 0) <= rounds + 1) this.#ways.set(to, way)
    // Each message of the bot itself is on its way already.
    const flood = from === BOT ? null : this.#floods(from, to, at)
    if (isRound) {
      // Who only came by once, like the one that began it, is not in the round.
      const chatIds = [...by].filter(([, times]) => times > rounds / 2).map(([id]) => id)
      return { is: 'round', times: rounds, chatIds }
    }
    return flood === null ? null : { is: 'flood', times: flood, chatIds: [from, to] }
  }

  #wayOf(id: string, at: number, wroteAt: number): Way | undefined {
    const way = this.#ways.get(id)
    if (!way || (way.at > wroteAt && at - way.at < KNOWN_MS)) return way
    this.#ways.delete(id)
    return undefined
  }

  /** How many messages of one another one got lately, when that has to be told. */
  #floods(from: string, to: string, at: number): number | null {
    const key = `${from} ${to}`
    const known = this.#sent.get(key)
    const lately = [...(known?.at.filter((time) => at - time < FLOOD_MS) ?? []), at]
    const told = lately.length > 1 ? (known?.told ?? 0) : 0
    const isFlood = lately.length >= Math.max(FLOOD, 2 * told)
    this.#sent.set(key, { at: lately, told: isFlood ? lately.length : told })
    // The others are forgotten once nothing was written there lately.
    for (const [other, { at: times }] of this.#sent) if (at - (times.at(-1) ?? 0) >= FLOOD_MS) this.#sent.delete(other)
    return isFlood ? lately.length : null
  }
}
