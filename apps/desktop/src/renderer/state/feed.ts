import type { EngineClient } from '@vecdo/client'
import { type ChatEvent, isLine, newestPart, onlyLines, PART_EVENTS, type Wanted } from '@vecdo/protocol'

/** Events that come close together are drawn together, so that a long chat is not copied for each of them. */
const DRAW_EVERY_MS = 16
/**
 * A chat that nothing shows any more is followed this much longer, so that going to another tab and back, or the moment
 * between reading a chat early and showing it, does not stop and start it.
 */
export const REST_AFTER_MS = 3_000
/** With how many messages a chat opens, and how many come each time that the user scrolls up: some screens of them. */
export const MESSAGES = 60
/**
 * With how many lines each of `tasks` opens in their main chat, which shows them all together: about as much as a chat
 * by itself, and not so much for each of them.
 */
export const linesOfEach = (tasks: number): number =>
  Math.min(MESSAGES, Math.max(10, Math.ceil((2 * MESSAGES) / tasks)))
/**
 * A chat that stays open for days and shows its end keeps only its newest part once it has so many events, or twice as
 * many as fill the window with its end (`View.needs`).
 */
export const MOST_EVENTS = 2 * PART_EVENTS

/** What of a chat is shown: all of it, or only its `lines`, as a task in its main chat (`onlyLines`). */
export type Shows = 'all' | 'lines'

/** What this window has read of a chat, another object each time that something of it changes. */
export interface Read {
  /** All after the event `start`, the oldest first. For `lines` it may leave out what is none. */
  events: ChatEvent[]
  /** 0: from the beginning of the chat. */
  start: number
  /** What came before that in the turn in which it begins, but for the bulk (`ChatPart`). */
  before: ChatEvent[]
  /** Whether its first part has come. */
  opened: boolean
  /** Why the chat could not be read, `null` while nothing went wrong. */
  problem: string | null
  /** What is before `start` is being read now, or why it could not be. */
  earlier: { reading: boolean; problem: string | null }
}

/** How much more of a chat to read: so many messages instead of `MESSAGES`, and all from the event `seq` on. */
export type More = Pick<Partial<Wanted>, 'messages' | 'seq'>

const RESTING: Read['earlier'] = { reading: false, problem: null }
export const NOT_READ: Read = {
  ...{ events: [], start: 0, before: [], opened: false, problem: null },
  earlier: RESTING,
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** One of the two ways to show a chat, with what is read of it for that. */
class View {
  readonly lines: boolean
  readonly listeners = new Set<() => void>()
  /** How many messages its newest part has. */
  newest = MESSAGES
  read = NOT_READ
  /** Its first part is on its way. */
  opening: Promise<void> | null = null
  /** What is before its part is on its way. */
  earlier: Promise<void> | null = null
  /** What came and is not drawn yet. */
  waiting: ChatEvent[] = []
  /** How many events filled the window with its end, `null` until that is known, also after each cut (`Feed.cut`). */
  needs: number | null = null

  constructor(lines: boolean) {
    this.lines = lines
  }

  set(change: Partial<Read>): void {
    this.read = { ...this.read, ...change }
    for (const listener of this.listeners) listener()
  }

  draw(): void {
    // What comes while the first part is read is drawn after it.
    if (this.waiting.length === 0 || !this.read.opened) return
    // A main chat is not drawn for each letter that its tasks write, which it only shows once they are an answer.
    if (this.lines && this.waiting.length < PART_EVENTS && !this.waiting.some(isLine)) return
    const events = [...this.read.events, ...this.waiting]
    this.waiting = []
    this.set({ events: this.lines ? onlyLines(events) : events })
  }

  wants(more: More = {}): Wanted {
    return { messages: MESSAGES, ...(this.lines ? { lines: true } : {}), ...more }
  }
}

/**
 * A chat that this window follows, or followed. It opens with its newest part, which costs the same however long the
 * chat is, and what is before that comes when the user scrolls up. The engine sends its new events once, however it is
 * shown.
 */
export class Feed {
  readonly #client: EngineClient
  readonly #chatId: string
  /** The newest event of the chat as the window knows it, 0 for a chat that it does not know yet. */
  readonly #lastSeq: () => number
  readonly #restAfterMs: number
  #views: Record<Shows, View> = { all: new View(false), lines: new View(true) }
  /** The last event that came. Until one has, the one that the first part ends with, `null` before that. */
  #newest: number | null = null
  /**
   * Since the engine sends its events. A chat that nothing shows rests: what was read of it is kept, the engine sends no
   * more, and showing it again goes on after the last event. Before, every chat that was opened once kept streaming every
   * letter of its agent into the window until the app closed.
   */
  #followed: Promise<void> | null = null
  /** The engine was told to stop. What was on its way until its answer has a gap after it, so that is not listened to. */
  #stopped: Promise<void> = Promise.resolve()
  #drawing: ReturnType<typeof setTimeout> | undefined
  #resting: ReturnType<typeof setTimeout> | undefined

  constructor(client: EngineClient, chatId: string, lastSeq: () => number, restAfterMs: number) {
    this.#client = client
    this.#chatId = chatId
    this.#lastSeq = lastSeq
    this.#restAfterMs = restAfterMs
  }

  read(shows: Shows): Read {
    return this.#views[shows].read
  }

  /** Follows the chat while `listener` is there, and a moment longer. `messages`: how many it opens with. */
  subscribe(shows: Shows, listener: () => void, messages = MESSAGES): () => void {
    this.#views[shows].newest = messages
    this.#views[shows].listeners.add(listener)
    void this.open(shows)
    return () => {
      this.#views[shows].listeners.delete(listener)
      this.#restLater()
    }
  }

  /** Reads the newest part of the chat, or what came since it was shown last, and follows it. Never rejects. */
  async open(shows: Shows): Promise<void> {
    clearTimeout(this.#resting)
    const view = this.#views[shows]
    if (view.read.problem !== null) view.set({ problem: null })
    view.opening ??= this.#open(view).finally(() => {
      view.opening = null
    })
    try {
      await view.opening
      this.#draw()
    } catch (error) {
      this.#views[shows].set({ problem: messageOf(error) })
    }
    // A chat that was only read early, and then never shown, rests too.
    this.#restLater()
  }

  async #open(view: View): Promise<void> {
    this.#followed ??= this.#follow(view).catch((error) => {
      this.#followed = null
      throw error
    })
    await this.#followed
    if (this.#isWhole() || view.read.opened || (await this.#readNewest(view))) return
    // The chat had no events yet when the window began to follow it. Now all of them come once more.
    await this.#client.unwatch(this.#chatId)
    this.#showWhole()
    await this.#client.watch(this.#chatId, 0, (event) => this.#take(event))
  }

  async #follow(view: View): Promise<void> {
    await this.#stopped
    const last = this.#lastSeq()
    // So much came while nothing showed it that its newest part is less to read. Until that is there, the one before stays.
    if (this.#newest === null || (last - this.#newest > PART_EVENTS && !this.#isWhole())) {
      this.#newest = last
      for (const one of this.#each()) one.read = { ...one.read, opened: false }
    }
    if (!view.read.opened && !(await this.#readNewest(view))) this.#showWhole()
    await this.#client.watch(this.#chatId, this.#newest, (event) => this.#take(event))
  }

  /**
   * Reads the part that ends with the last event that came. What comes meanwhile waits, and is drawn after it. `false`:
   * the engine is from before the parts.
   */
  async #readNewest(view: View): Promise<boolean> {
    view.waiting = []
    // A chat without events yet has no parts.
    const wanted = view.wants({ messages: view.newest })
    const part = this.#newest ? await this.#client.part(this.#chatId, this.#newest, wanted) : NOT_READ
    if (part) view.set({ ...part, opened: true, earlier: RESTING })
    return part !== null
  }

  /** An engine from before the parts gives a chat only with all of its events, which then both ways to show it have. */
  #showWhole(): void {
    const whole = new View(false)
    for (const { listeners } of this.#each()) for (const listener of listeners) whole.listeners.add(listener)
    this.#views = { all: whole, lines: whole }
    this.#newest = 0
    whole.set({ opened: true })
  }

  /** The engine is from before the parts, see above. */
  #isWhole(): boolean {
    return this.#views.all === this.#views.lines
  }

  /** Reads what is before the part that is shown. Never rejects: what went wrong is said in `Read.earlier`. */
  async earlier(shows: Shows, more: More = {}): Promise<void> {
    const view = this.#views[shows]
    const { seq } = more
    // The one that is on its way may bring it too.
    while (view.earlier) {
      await view.earlier
      if (seq === undefined) return
    }
    const { opened, start } = view.read
    if (!opened || start === 0 || (seq !== undefined && seq > start)) return
    view.earlier = this.#readEarlier(view, more).finally(() => {
      view.earlier = null
    })
    await view.earlier
  }

  async #readEarlier(view: View, more: More): Promise<void> {
    const { start } = view.read
    view.set({ earlier: { reading: true, problem: null } })
    try {
      const part = await this.#client.part(this.#chatId, start, view.wants(more))
      // The chat may have been opened anew meanwhile, and shows another part now.
      if (!part || view.read.start !== start) return view.set({ earlier: RESTING })
      view.set({ ...part, events: [...part.events, ...view.read.events], earlier: RESTING })
    } catch (error) {
      view.set({ earlier: { reading: false, problem: messageOf(error) } })
    }
  }

  /**
   * Keeps only the newest part of a chat that shows its end, once it has become long while it was shown. The window calls
   * this at each drawing there, after it has asked for more where the end does not fill it. An agent that does much and
   * says little fills it only with several parts: cut too early, they would be read again with each of its steps.
   */
  cut(shows: Shows): void {
    const view = this.#views[shows]
    // An engine from before the parts could not give what is cut off once more.
    if (view.earlier || this.#isWhole()) return
    const has = view.read.events.length
    view.needs ??= has
    if (has <= Math.max(MOST_EVENTS, 2 * view.needs)) return
    const part = newestPart(view.read, view.wants({ messages: view.newest }))
    if (!part) return
    view.needs = null
    view.set(part)
  }

  #each(): View[] {
    return [...new Set(Object.values(this.#views))]
  }

  #take(event: ChatEvent): void {
    // An event is never shown twice, also not one that was on its way when the chat was followed again.
    if (event.seq <= (this.#newest ?? 0)) return
    this.#newest = event.seq
    for (const view of this.#each()) if (view.read.opened || view.opening) view.waiting.push(event)
    this.#drawing ??= setTimeout(() => this.#draw(), DRAW_EVERY_MS)
  }

  /** Draws what came until now at once. */
  now(): void {
    if (this.#drawing !== undefined) this.#draw()
  }

  #draw(): void {
    clearTimeout(this.#drawing)
    this.#drawing = undefined
    for (const view of this.#each()) view.draw()
  }

  /**
   * Lets a chat that nothing shows rest after a moment: the engine stops sending its events, and those so far stay. Not
   * while it opens, which does this again at its end: who came back before a slow engine had answered would find a chat
   * that nobody follows any more, without what comes next and without the message that they send there.
   */
  #restLater(): void {
    const isShown = () => this.#each().some(({ listeners }) => listeners.size > 0)
    const opens = () => this.#each().some(({ opening }) => opening !== null)
    if (isShown() || !this.#followed) return
    clearTimeout(this.#resting)
    this.#resting = setTimeout(() => {
      if (isShown() || opens() || !this.#followed) return
      this.#followed = null
      this.#stopped = this.#client.unwatch(this.#chatId).catch(() => {})
    }, this.#restAfterMs)
  }

  stop(): void {
    clearTimeout(this.#resting)
  }
}
