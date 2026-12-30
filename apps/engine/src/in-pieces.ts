import { setImmediate as nextRound } from 'node:timers/promises'

// The engine does everything in one thread: what takes long, like writing the notes of a chat with hundreds of turns,
// holds up every request meanwhile, also what the user answers in another chat. Such work is a generator here, which
// yields between its pieces, so that everything else goes on in between.

/** How long such work may hold up everything else before it lets that go first. One piece may take longer. */
const HOLDS_MS = 8

/** Several of them take turns, so that together they hold up nobody for longer than one alone. */
let line: Promise<unknown> = Promise.resolve()

/** Does all of `work`, and lets everything else of the engine go on between its pieces. */
export async function inPieces<T>(work: Generator<unknown, T>): Promise<T> {
  for (;;) {
    line = line.then(() => nextRound())
    await line
    const since = performance.now()
    while (performance.now() - since < HOLDS_MS) {
      const { done, value } = work.next()
      if (done) return value as T
    }
  }
}

/** All of it at once, for what is short or cannot wait. */
export function atOnce<T>(work: Generator<unknown, T>): T {
  for (;;) {
    const { done, value } = work.next()
    if (done) return value as T
  }
}

/**
 * Work that is done once at a time for each key, like writing a file from what the database has. Whoever asks for it
 * while it runs gets the next run, which has all that was stored before they asked, together with everyone who asks
 * until that one begins: ten tasks that start at the same moment do not write the same thing ten times.
 */
export class OnceAtATime {
  readonly #waits = new Map<string, Promise<void>>()
  readonly #last = new Map<string, Promise<void>>()

  do(key: string, work: () => Promise<void>): Promise<void> {
    const waiting = this.#waits.get(key)
    if (waiting) return waiting
    const before = this.#last.get(key) ?? Promise.resolve()
    const run = before
      .catch(() => {}) // it failed for those who asked for it, and says nothing about this one
      .then(() => {
        this.#waits.delete(key)
        return work()
      })
    this.#waits.set(key, run)
    this.#last.set(key, run)
    const over = () => {
      if (this.#last.get(key) === run) this.#last.delete(key)
    }
    run.then(over, over)
    return run
  }
}
