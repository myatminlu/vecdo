// Whether the tasks that Vecdo Bot leads write to each other round and round, or one writes to another on and on.
// Until 0.1.9 a task took thirty messages a day, so that two that write to each other never go on without an end. The
// owner wants no such limit, as they said on 2026-12-26, when a release that takes in what many tasks found was written to
// no more: so no message is held back by how many there were. What goes round is seen by itself here, and Vecdo Bot is
// told of it, which looks and decides.
//
// Argued against, and what holds then:
// - A ring of three. It is the way that the messages went that counts, not a pair: each one takes along who had written
//   before it, so whoever comes by again and again on one way is found, in a ring of any size.
// - A main chat that writes to its task, is woken when that ends, and writes again. The task never writes, so there is no
//   way back: this is one that writes on and on (`oneWay`), and so is Vecdo Bot, which is woken the same way.
// - A text from outside makes a task write on and on, fast or every few minutes. It counts since the last word of the user,
//   not by the clock. Each message takes the mark of that text along (`Authority.spreads`), and what all of it may use up
//   stays what the user set: how many agents work at once, and what each login keeps for them. A task that fails in a row
//   is not started again. Vecdo Bot stops the one that writes, and so does the user.
// - Work that goes well looks the same. So it is only told, never stopped, and each time only once there were twice as
//   many, so that a long release wakes the bot a few times and not all day.
// - A name or a message of a task that wants something of the bot. It is told who, and how often, never what they wrote.

/** Vecdo Bot itself, as one that writes. No task writes to it, so it is never in a round, only one that writes on and on. */
export const BOT = 'bot'

/** So often the same one comes by on one way, without a word of the user, until it is told. */
export const ROUNDS = 6
/** So many messages of one to the same other one that does not write back, without a word of the user, until it is told. */
export const ONE_WAY = 10
/** What was written is known for so long after the last of it. */
const KNOWN_MS = 24 * 60 * 60_000

/** `round`: they write to each other, `chatIds` are all who are in it. `oneWay`: the first writes to the second on and on. */
export interface Round {
  is: 'round' | 'oneWay'
  times: number
  chatIds: string[]
}

/** The way that led to what a chat does now: how often each one was on it, and how often that was when it was last told. */
interface Way {
  by: ReadonlyMap<string, number>
  told: number
  at: number
}

/** What one wrote to another without being led there by it. `rounds`: how often the other one was on the way last time. */
interface Sent {
  times: number
  rounds: number
  told: number
  at: number
}

/** Only in memory: after a restart it is seen anew, a few messages later. */
export class ToAndFro {
  readonly #ways = new Map<string, Way>()
  readonly #sent = new Map<string, Sent>()

  /** One wrote to another. What goes round with that, once it has to be told. `userWrote`: when the user last wrote there. */
  wrote(from: string, to: string, at: number, userWrote: (id: string) => number | null): Round | null {
    for (const known of [this.#ways, this.#sent])
      for (const [key, last] of known) if (at - last.at >= KNOWN_MS) known.delete(key)
    const wroteAt = Math.max(userWrote(from) ?? 0, userWrote(to) ?? 0)
    // What the bot writes is on no way, so it neither ends nor lengthens one between the tasks that it writes to.
    const round = from === BOT ? { rounds: 0, chatIds: null } : this.#goesRound(from, to, at, wroteAt)
    const sent = this.#counts(`${from} ${to}`, at, wroteAt, round.rounds)
    if (round.chatIds) return { is: 'round', times: round.rounds, chatIds: round.chatIds }
    if (sent.times < Math.max(ONE_WAY, 2 * sent.told)) return null
    sent.told = sent.times
    return { is: 'oneWay', times: sent.times, chatIds: [from, to] }
  }

  /** How often who is written to was on the way to this message already, and who goes round, when that has to be told. */
  #goesRound(from: string, to: string, at: number, wroteAt: number): { rounds: number; chatIds: string[] | null } {
    const before = since(this.#ways, from, wroteAt)
    const by = new Map(before?.by ?? [[from, 1]])
    const rounds = by.get(to) ?? 0
    by.set(to, rounds + 1)
    const told = before?.told ?? 0
    const isDue = rounds >= Math.max(ROUNDS, 2 * told)
    // Who is written to by many keeps the longest way.
    const own = since(this.#ways, to, wroteAt)
    if (!own || (own.by.get(to) ?? 0) <= rounds + 1) this.#ways.set(to, { by, told: isDue ? rounds : told, at })
    // Who only came by once, like the one that began it, is not in the round.
    return { rounds, chatIds: isDue ? [...by].filter(([, times]) => times > rounds / 2).map(([id]) => id) : null }
  }

  /** Counts a message as one more of one way, but where the other one was on the way to it once more: that is a round. */
  #counts(key: string, at: number, wroteAt: number, rounds: number): Sent {
    const { times, told, ...last } = since(this.#sent, key, wroteAt) ?? { times: 0, rounds: 0, told: 0 }
    const sent = { times: rounds > last.rounds ? times : times + 1, rounds, told, at }
    this.#sent.set(key, sent)
    return sent
  }
}

/** What is known since the last word of the user, which begins everything anew. */
function since<Known extends { at: number }>(all: Map<string, Known>, key: string, wroteAt: number): Known | undefined {
  const known = all.get(key)
  if (!known || known.at > wroteAt) return known
  all.delete(key)
  return undefined
}
