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
// before.
//
// What the user starts, writes or answers themselves never waits here, as it never did, and nobody who works loses a
// place, also when the user allows fewer. Without a number, as Vecdo begins, nobody waits here at all.
//
// Whoever waits here holds nothing that others wait for, and the one that wants a place the longest gets the next. It
// lives in the memory of the engine, like the turns themselves: nothing of it is left after a restart.

/** So long an agent may only wait before its place is free, so that a short wait costs it nothing. */
const GIVES_UP_MS = 10_000
/** How often it looks again while somebody wants a place: the number, and whom the bot leads, change without a word. */
const LOOK_MS = 5_000

/** The agent of a turn. */
interface Agent {
  chatId: string
  hasPlace: boolean
  /** Since when it wants a place, by the time of the program. */
  since: number
  /** It only waits now. `timer`: until that costs it its place. */
  waits: boolean
  timer: NodeJS.Timeout | null
  /** It does not count, because it only waits. */
  isIdle: boolean
  /** Its commands that wait for a place, and what lets them go on. */
  coming: Promise<void> | null
  go: (() => void) | null
}

export interface PlaceTimes {
  givesUpMs?: number | undefined
  lookMs?: number | undefined
}

export class AgentPlaces {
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

  /** A turn has begun. `isTheirs`: the user let it begin themselves, so it has its place. */
  begins({ id, chatId }: Pick<Turn, 'id' | 'chatId'>, isTheirs: boolean): void {
    this.#agents.set(id, {
      ...{ chatId, hasPlace: isTheirs, since: performance.now() },
      ...{ waits: false, timer: null, isIdle: false, coming: null, go: null },
    })
    this.#look()
  }

  /** The user wrote to the agent of a turn, or answered it: what it does now is what they want, so it has its place. */
  theirs(turnId: string): void {
    const agent = this.#agents.get(turnId)
    if (!agent) return
    // Their word may still be on its way to it, so it does not lose that place again before it has gone on.
    if (agent.waits) this.#rests(turnId, agent)
    agent.hasPlace = true
    agent.go?.()
  }

  /** Whether the agent of a turn only waits now. */
  waits(turnId: string, waits: boolean): void {
    const agent = this.#agents.get(turnId)
    if (!agent || agent.waits === waits) return
    agent.waits = waits
    if (waits) {
      agent.timer = setTimeout(() => {
        this.#rests(turnId, agent)
        agent.hasPlace = false
        this.#look()
      }, this.#givesUpMs).unref()
      return
    }
    if (agent.timer) clearTimeout(agent.timer)
    agent.timer = null
    agent.isIdle = false
    this.#store.setIdle(turnId, false)
    if (!agent.hasPlace) agent.since = performance.now()
    this.#look()
  }

  /** Whether it has something to do and no place for that. */
  lacks(turnId: string): boolean {
    const agent = this.#agents.get(turnId)
    return agent !== undefined && !agent.hasPlace && !agent.waits
  }

  /** Before a command of an agent runs: waits until it has a place. Fails when its run is `over` before that. */
  async comes(turnId: string, over: AbortSignal): Promise<void> {
    const agent = this.#agents.get(turnId)
    if (!agent || agent.hasPlace) return
    this.#look()
    if (agent.hasPlace) return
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

  /** It does not count any more while it only waits. */
  #rests(turnId: string, agent: Agent): void {
    if (agent.timer) clearTimeout(agent.timer)
    agent.timer = null
    agent.isIdle = true
    this.#store.setIdle(turnId, true)
  }

  async #untilPlace(agent: Agent, over: AbortSignal): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>()
    const go = () => resolve()
    agent.go = go
    over.addEventListener('abort', go, { once: true })
    this.#store.setHeld(agent.chatId, { what: null, since: Date.now(), waitsFor: 'agents' })
    if (!over.aborted) await promise
    over.removeEventListener('abort', go)
    agent.go = null
    this.#store.setHeld(agent.chatId, null)
    if (!agent.hasPlace) throw new TurnEnded()
  }

  /** Gives the places that are free to those that want one, and looks again in a while when that was not enough. */
  #look(): void {
    const lack = [...this.#agents.values()].filter(({ hasPlace, waits }) => !hasPlace && !waits)
    if (lack.length > 0) {
      const most = botSettings(this.#store.getSettings()).agents ?? Number.POSITIVE_INFINITY
      const counts = ({ chatId }: Agent) => most < Number.POSITIVE_INFINITY && this.#store.ledByBot(chatId)
      const works = [...this.#agents.values()].filter((agent) => agent.hasPlace && !agent.isIdle && counts(agent))
      let free = most - this.#reserved - works.length
      for (const agent of lack.toSorted((a, b) => a.since - b.since)) {
        const isCounted = counts(agent)
        if (isCounted && free <= 0) continue
        if (isCounted) free--
        agent.hasPlace = true
        agent.go?.()
      }
    }
    if (this.#timer) clearTimeout(this.#timer)
    const isLacking = lack.some(({ hasPlace }) => !hasPlace)
    this.#timer = isLacking ? setTimeout(() => this.#look(), this.#lookMs).unref() : null
  }
}
