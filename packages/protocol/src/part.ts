import type { ChatEvent, TurnEvent } from './index.ts'

// A long chat is read in parts, its newest first, so that opening it costs the same however long it is. Where a part
// begins and what it needs of what came before is decided here, for the engine and for every client.

/**
 * How much of a chat a client wants: at least so many of its messages, and as much more as it takes to have all `since`
 * a time, like of a task beside its main chat, and the event `seq`, like a message that is quoted.
 */
export interface Wanted {
  messages: number
  since?: number | undefined
  seq?: number | undefined
}

/** How many events a part may have before it ends at the next message, also with fewer messages than were wanted. */
export const PART_EVENTS = 3_000

/** After these the words of an agent are a message of their own. Of any other event it is not said, so none ends there. */
const ENDS_WORDS = new Set<TurnEvent['type']>([
  ...(['turn.started', 'message.added', 'tool.started', 'thinking', 'decision.answered'] as const),
  ...(['check.started', 'review.started', 'notice', 'artifact', 'file.shown'] as const),
  ...(['turn.failed', 'turn.stopped', 'turn.paused'] as const),
])

/** Finds where a part begins, from the events of a chat from its newest on: always with a message, never in one. */
export class PartStart {
  readonly #wanted: Wanted
  #messages = 0
  #events = 0
  /** The first piece so far of the words that were met last. */
  #words: ChatEvent | null = null

  constructor(wanted: Wanted) {
    this.#wanted = wanted
  }

  /** Takes the event before the last one, and gives the `seq` that the part begins with, once it is known. */
  add(event: ChatEvent): number | null {
    const { type } = event.event
    if (type === 'text.delta') {
      // Joined they are two, see `withTextsJoined`.
      if (!this.#words) this.#events += 2
      this.#words = event
      return null
    }
    this.#events++
    if (!ENDS_WORDS.has(type)) return null
    const words = this.#words
    this.#words = null
    if (words && this.#isEnough(words)) return words.seq
    return (type === 'turn.started' || type === 'message.added') && this.#isEnough(event) ? event.seq : null
  }

  #isEnough({ seq, at }: ChatEvent): boolean {
    this.#messages++
    const { messages, since, seq: first } = this.#wanted
    if (since !== undefined && at > since) return false
    if (first !== undefined && seq > first) return false
    return this.#messages >= messages || this.#events >= PART_EVENTS
  }
}

/**
 * The events of a turn that say nothing about what comes after them, and are the most of it. A part that begins later in
 * the turn needs all others: who began it and when, what it asked, which messages its agent has not read, what it did
 * without a question, its checks and reviews. With these a client says the same of the turn as with all of its events.
 */
export const ONLY_THERE: readonly TurnEvent['type'][] = [
  ...(['text.delta', 'thinking', 'tool.started', 'tool.finished'] as const),
  ...(['context.updated', 'session.started', 'usage', 'cost'] as const),
]

/**
 * The events with the pieces of each text in one, which a CLI streams in hundreds. The last piece keeps its place, so
 * that a client knows how far it has read the chat and when the words ended; the first one has the words before it.
 */
export function withTextsJoined(events: readonly ChatEvent[]): ChatEvent[] {
  const joined: ChatEvent[] = []
  for (let from = 0; from < events.length; ) {
    const first = events[from] as ChatEvent
    let end = from + 1
    if (first.event.type === 'text.delta')
      while (events[end]?.event.type === 'text.delta' && events[end]?.turnId === first.turnId) end++
    if (end - from < 3) joined.push(...events.slice(from, end))
    else {
      const text = events.slice(from, end - 1).reduce((all, { event }) => all + (event as { text: string }).text, '')
      joined.push({ ...first, event: { type: 'text.delta', text } }, events[end - 1] as ChatEvent)
    }
    from = end
  }
  return joined
}
