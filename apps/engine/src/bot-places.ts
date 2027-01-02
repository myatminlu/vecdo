import type { Turn } from '@vecdo/protocol'
import { TurnEnded } from './decisions.ts'
import type { Store } from './store.ts'
import { botSettings } from './vecdo-bot-rules.ts'

// How many agents of Vecdo Bot work at once, where the user chose a number (`BotSettings.agents`). Since 2027-01-01 only
// those count that really work, as the owner asked: eight of fifteen agents only waited for a command in the background
// that day, each with a processor at rest and 100 MB, and nothing new could begin because of them.
//
// So an agent that only waits gives its place to others, and when it has something to do again it needs one like any
// other: until there is one, its next command waits. So never more of them run commands at once than the user allowed.
// What it thinks and writes meanwhile nobody can hold, and it costs this computer nothing. The same holds for an agent
// that Vecdo lets begin by itself, like all those that go on after a restart: none of them has a place because it had one
// before. Only a command that somebody lets run after it had waited for the user, like Vecdo Bot by their words, does not
// wait here once more: what it does may be another thing by then.
//
// What the user starts, writes or answers themselves never waits here, as it never did, and nobody who works loses a
// place, also when the user allows fewer. Without a number, as Vecdo begins, nobody waits here at all.
//
// The one that wants a place the longest gets the next. Two never wait for each other: a command that waits here is in
// line whatever else its agent seems to do, and an agent that waits for anything that another one may hold, like for what
// is left of the budget of a key, has no place meanwhile (`Runner.asleep`). Nor does one that has not begun, because this
// computer has no room for it yet (start-line.ts), keep a place from one that works: it counts, so that no more begin than
// the user allowed, but its place is only one that is left over. It lives in the memory of the engine, like the turns
// themselves: nothing of it is left after a restart.

/** So long an agent may only wait before its place is free, so that a short wait costs it nothing. */
const GIVES_UP_MS = 10_000
/** How often it looks again while somebody wants a place: the number, and whom the bot leads, change without a word. */
const LOOK_MS = 5_000

/** The agent of a turn. */
interface Agent {
  chatId: string
  hasPlace: boolean
  /** It has not begun, because this computer has no room for it yet. */
  isLined: boolean
  /** Since when it wants a place, by the time of the program. */
  since: number
  /** It only waits now, by all that is known of it. `timer`: until that costs it its place. */
  waits: boolean
  timer: NodeJS.Timeout | null
  /** It does not count, because it only waits. */
  isIdle: boolean
  /** Its commands that wait for a place, and what lets them go on. */
  coming: Promise<void> | null
  go: (() => void) | null
}

/** Whether it wants a place: it counts as one that works, or a command of it waits for one, which proves that. */
const isLacking = ({ hasPlace, isIdle, go }: Agent): boolean => !hasPlace && (!isIdle || go !== null)
/** Who gets a place first: who works, then who seems only to wait since a moment ago, then who has not begun. */
const rankOf = ({ isLined, waits, go }: Agent): number => (isLined ? 2 : waits && go === null ? 1 : 0)

export interface PlaceTimes {
  givesUpMs?: number | undefined
  lookMs?: number | undefined
}

export class BotPlaces {
  readonly #store: Store
  readonly #givesUpMs: number
  readonly #lookMs: number
  /** By the ids of their turns. */
  readonly #agents = new Map<string, Agent>()
  /** Places for agents that are about to begin. */
  #reserved = 0
  #timer: NodeJS.Timeout | null = null

  constructor(store: Store, { givesUpMs = GIVES_UP_MS, lookMs = LOOK_MS }: PlaceTimes = {}) {
    this.#store = store
    this.#givesUpMs = givesUpMs
    this.#lookMs = lookMs
  }

  /** How many places are kept for agents that are about to begin. */
  get reserved(): number {
    return this.#reserved
  }

  /** Keeps places for agents that are about to begin, until what it gives is called. */
  reserve(agents: number): () => void {
    this.#reserved += agents
    let isOpen = true
    return () => {
      if (!isOpen) return
      isOpen = false
      this.#reserved -= agents
      this.#look()
    }
  }

  /**
   * A turn has begun. `isTheirs`: the user let it begin themselves, so it has its place. `isLined`: its agent begins only
   * once this computer has room for it, see `starts`.
   */
  begins({ id, chatId }: Pick<Turn, 'id' | 'chatId'>, { isTheirs = false, isLined = false } = {}): void {
    this.#agents.set(id, {
      ...{ chatId, hasPlace: isTheirs, isLined: isLined && !isTheirs, since: performance.now() },
      ...{ waits: false, timer: null, isIdle: false, coming: null, go: null },
    })
    this.#look()
  }

  /** An agent for which this computer had no room begins: from now on it wants a place like any other that works. */
  starts(turnId: string): void {
    const agent = this.#agents.get(turnId)
    if (!agent?.isLined) return
    agent.isLined = false
    agent.since = performance.now()
    this.#look()
  }

  /** The user wrote to the agent of a turn, or answered it: what it does now is what they want, so it has its place. */
  theirs(turnId: string): void {
    const agent = this.#agents.get(turnId)
    if (!agent) return
    // Their word may still be on its way to it, so it does not lose that place again before it has gone on.
    if (agent.waits) this.#setIdle(turnId, agent, true)
    agent.isLined = false
    agent.hasPlace = true
    agent.go?.()
  }

  /** Whether the agent of a turn only waits now. */
  waits(turnId: string, waits: boolean): void {
    const agent = this.#agents.get(turnId)
    if (!agent || agent.waits === waits) return
    agent.waits = waits
    if (waits) {
      this.#restsSoon(turnId, agent)
      return
    }
    this.#setIdle(turnId, agent, false)
    if (!agent.hasPlace && !agent.go) agent.since = performance.now()
    this.#look()
  }

  /**
   * The agent of a turn says something. Where it seems only to wait, like beside a question that it asked, it works all the
   * same: it counts, and the time after which that costs it its place begins anew.
   */
  says(turnId: string): void {
    const agent = this.#agents.get(turnId)
    if (!agent?.waits) return
    const wasIdle = agent.isIdle
    this.#setIdle(turnId, agent, false)
    this.#restsSoon(turnId, agent)
    if (!wasIdle) return
    if (!agent.hasPlace && !agent.go) agent.since = performance.now()
    this.#look()
  }

  /** Whether it has something to do and no place for that. */
  lacks(turnId: string): boolean {
    const agent = this.#agents.get(turnId)
    return agent !== undefined && isLacking(agent)
  }

  /** Whether its commands may run now: it has a place, or needs none. */
  mayRun(turnId: string): boolean {
    return this.#agents.get(turnId)?.hasPlace !== false
  }

  /** Before a command of an agent runs: waits until it has a place. Fails when its run is `over` before that. */
  async comes(turnId: string, over: AbortSignal): Promise<void> {
    const agent = this.#agents.get(turnId)
    if (!agent || agent.hasPlace) return
    agent.coming ??= this.#untilPlace(agent, over).finally(() => {
      agent.coming = null
    })
    await agent.coming
  }

  /** A turn is over. */
  ends(turnId: string): void {
    const agent = this.#agents.get(turnId)
    if (!agent) return
    if (agent.timer) clearTimeout(agent.timer)
    this.#agents.delete(turnId)
    this.#store.setIdle(turnId, false)
    this.#look()
  }

  /** Whether it counts from now on, or not, because it only waits. */
  #setIdle(turnId: string, agent: Agent, isIdle: boolean): void {
    if (agent.timer) clearTimeout(agent.timer)
    agent.timer = null
    agent.isIdle = isIdle
    this.#store.setIdle(turnId, isIdle)
  }

  /** It only waits from now on, which costs it its place when that lasts for a while. */
  #restsSoon(turnId: string, agent: Agent): void {
    agent.timer = setTimeout(() => {
      this.#setIdle(turnId, agent, true)
      agent.hasPlace = false
      this.#look()
    }, this.#givesUpMs).unref()
  }

  async #untilPlace(agent: Agent, over: AbortSignal): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>()
    const go = () => resolve()
    if (agent.waits) agent.since = performance.now()
    agent.go = go
    this.#look()
    if (!agent.hasPlace && !over.aborted) {
      over.addEventListener('abort', go, { once: true })
      this.#store.setHeld(agent.chatId, { what: null, since: Date.now(), waitsFor: 'agents' })
      await promise
      over.removeEventListener('abort', go)
      this.#store.setHeld(agent.chatId, null)
    }
    agent.go = null
    if (!agent.hasPlace) throw new TurnEnded()
  }

  /** Gives the places that are free to those that want one, and looks again in a while when that was not enough. */
  #look(): void {
    for (const agent of this.#agents.values()) if (agent.isLined) agent.hasPlace = false
    const lack = [...this.#agents].filter(([, agent]) => isLacking(agent))
    if (lack.length > 0) {
      const most = botSettings(this.#store.getSettings()).agents ?? Number.POSITIVE_INFINITY
      const counts = ({ chatId }: Agent) => most < Number.POSITIVE_INFINITY && this.#store.ledByBot(chatId)
      const works = [...this.#agents.values()].filter((agent) => agent.hasPlace && !agent.isIdle && counts(agent))
      let free = most - this.#reserved - works.length
      for (const [turnId, agent] of lack.toSorted(([, a], [, b]) => rankOf(a) - rankOf(b) || a.since - b.since)) {
        const isCounted = counts(agent)
        if (isCounted && free <= 0) continue
        if (isCounted) free--
        agent.hasPlace = true
        // By all else it only waits, so that it gives this place away in a while like any other.
        if (agent.isIdle) {
          this.#setIdle(turnId, agent, false)
          this.#restsSoon(turnId, agent)
        }
        agent.go?.()
      }
    }
    if (this.#timer) clearTimeout(this.#timer)
    const isShort = lack.some(([, { hasPlace }]) => !hasPlace)
    this.#timer = isShort ? setTimeout(() => this.#look(), this.#lookMs).unref() : null
  }
}
