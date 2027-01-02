import type { ChatEvent, TurnEvent } from './index.ts'

// A long chat is read in parts (`chat.part`), its newest first, so that opening it costs the same however long it is.
// Where a part begins and what it needs of what came before is decided here, for the engine and for every client.

/**
 * How much of a chat a client wants: at least so many of its messages, and as much more as it takes to have the event
 * `seq`, like a message that is quoted. `lines`: only what a main chat shows of one of its tasks (`onlyLines`), and so
 * many of that.
 */
export interface Wanted {
  messages: number
  seq?: number | undefined
  lines?: boolean | undefined
}

/** How many events a part may have before it ends at the next message, also with fewer messages than were wanted. */
export const PART_EVENTS = 3_000

/** After these the words of an agent are a message of their own. Of any other event it is not said, so none ends there. */
const ENDS_WORDS = new Set<TurnEvent['type']>([
  ...(['turn.started', 'message.added', 'tool.started', 'thinking', 'decision.answered'] as const),
  ...(['check.started', 'review.started', 'notice', 'artifact', 'file.shown', 'answer.begins'] as const),
  ...(['turn.failed', 'turn.stopped', 'turn.paused'] as const),
])

/**
 * Nor is it said of a note about the Docker that work waits for: one line has all of them and changes in its place, so
 * that the words of an agent may go on after one.
 */
const endsWords = ({ event }: ChatEvent): boolean =>
  ENDS_WORDS.has(event.type) && !(event.type === 'notice' && event.service)

/** Each of these is a line of a task in its main chat, or ends the answer that is one. */
const LINES = new Set<TurnEvent['type']>([
  ...(['turn.started', 'message.added', 'decision.asked', 'decision.answered', 'artifact', 'file.shown'] as const),
  ...(['turn.finished', 'turn.failed', 'turn.stopped', 'turn.paused'] as const),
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
    const isBegun = type === 'turn.started' || type === 'message.added'
    if (this.#wanted.lines) {
      // The answer that a turn ends with is all that the agent said since its last step, so no part begins in a turn but
      // with a message of the user.
      if (LINES.has(type)) this.#messages++
      return isBegun && this.#isEnough(event) ? event.seq : null
    }
    if (type === 'text.delta') {
      // Joined they are two, see `withTextsJoined`.
      if (!this.#words) this.#events += 2
      this.#words = event
      return null
    }
    this.#events++
    if (!endsWords(event)) return null
    const words = this.#words
    this.#words = null
    if (words) {
      this.#messages++
      // Whom an answer is for stands right before it, and belongs to it.
      if (this.#isEnough(words)) return type === 'answer.begins' ? event.seq : words.seq
    }
    if (!isBegun) return null
    this.#messages++
    return this.#isEnough(event) ? event.seq : null
  }

  #isEnough({ seq }: ChatEvent): boolean {
    const { messages, seq: first } = this.#wanted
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

/** What ends an answer, so that the words since the last step are what the main chat shows of it. */
const ANSWERED = new Set<TurnEvent['type']>([
  ...(['turn.finished', 'delivered', 'check.waiting', 'check.started', 'review.started'] as const),
])

/**
 * What a main chat needs of the events of one of its tasks: the messages, the questions, the pages and files, how each
 * turn ended, and of the words of the agent only its answers. Not its steps and thoughts and what it said between them,
 * which are nearly all of a task that works for hours. The words of a turn that still runs stay, they may be its answer.
 */
export function onlyLines(events: readonly ChatEvent[]): ChatEvent[] {
  const kept: ChatEvent[] = []
  let words: ChatEvent[] = []
  for (const event of events) {
    const { type } = event.event
    if (type === 'text.delta') words.push(event)
    // What the agent wrote before it did something is no answer.
    else if (type === 'tool.started' || type === 'skill.used' || type === 'turn.started') words = []
    if (ANSWERED.has(type)) {
      if (words.length > 0 || type === 'turn.finished' || type === 'delivered') kept.push(...words, event)
      words = []
    } else if (LINES.has(type)) kept.push(event)
  }
  // In order also where a question or a page came while the agent wrote its answer.
  return [...kept, ...words].sort((one, other) => one.seq - other.seq)
}

/**
 * Whether a main chat shows something new with this event of one of its tasks. What a task writes and does besides, which
 * is hundreds of events a minute, is nothing to it until an answer comes of it.
 */
export const isLine = ({ event: { type } }: ChatEvent): boolean => LINES.has(type) || type === 'delivered'

/**
 * The newest part of what a client has read of a chat, like for one that stays open for days and shows its end. `before`
 * is that of what it has read, whose first event begins with a message.
 */
export function newestPart(
  { events, before }: { events: readonly ChatEvent[]; before: readonly ChatEvent[] },
  wanted: Wanted,
): { start: number; events: ChatEvent[]; before: ChatEvent[] } | null {
  const from = new PartStart(wanted)
  let first: number | null = null
  for (let n = events.length - 1; n > 0 && first === null; n--) first = from.add(events[n] as ChatEvent)
  if (first === null) return null
  const at = events.findIndex(({ seq }) => seq === first)
  const { turnId } = events[at] as ChatEvent
  const needed = ({ turnId: of, event }: ChatEvent) => of === turnId && !ONLY_THERE.includes(event.type)
  return {
    start: first - 1,
    events: withTextsJoined(events.slice(at)),
    before: [...before, ...events.slice(0, at)].filter(needed),
  }
}
