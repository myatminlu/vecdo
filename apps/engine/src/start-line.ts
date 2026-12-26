import { computerSays, type Lined } from '@vecdo/protocol'
import type { Crowded } from './check-queue.ts'
import type { Computer } from './computer.ts'

// Tasks that go on by themselves start one after the other. On 2026-12-26 a Mac was started again, and all of its 20
// tasks went on in the same second: their tools and tests brought its load to 98 on 18 cores, and it got hot. The same
// happens when the limit of a login resets that many tasks wait for.
//
// So each waits for its turn: a while after the one before, and while the computer is very busy a longer while, by the
// same measure as the checks (`check-queue.ts`). Something starts after that longer while whatever the computer does, so
// nobody waits forever. It holds only what Vecdo starts by itself. What the user starts, with a message or with
// Continue, never waits here: it starts at once, and the task leaves the line.
//
// The agents that Vecdo Bot and other agents start wait in the same line, as the owner asked on 2026-12-26: no number
// says how many may work at once, only how the computer is. They ask for more room than what goes on (`roomIn`), and
// longer, because they add to what works already. What goes on is not held up by one that waits for room.
//
// It lives in the memory of the engine. A task that waits here when the engine ends was cut off before that, and is in
// the line again when the engine starts: it has begun nothing, so that counts as no try to go on.

/** How long after one the next starts. The load of a computer tells of a start only after most of a minute. */
const GAP_MS = 15_000
/** On a very busy computer the next one starts after this long all the same. */
const PATIENCE_MS = 2 * 60_000
/** How often it looks whether the computer is less busy, and whether each still wants to go on. */
const LOOK_MS = 5_000

/** On a computer that stays busy one of the new ones starts after this long all the same, so that none waits for good. */
const ROOM_MS = 10 * 60_000
/** How old what was seen of the computer may be to say whether there is room. */
const SEEN_MS = 30_000
/** Measuring takes a second. For so long something new waits for that at most, and so soon the line looks again. */
const KNOWN_MS = 10_000
const SOON_MS = 500

interface Waiting {
  chatId: string
  /** By the clock, for the clients, and by the time of the program, which no change of the clock moves. */
  since: number
  entered: number
  wanted: () => boolean
  start: () => boolean
  /** What it asks instead of whether the computer is very busy, and how long it waits for that at most. */
  room?: Room | undefined
  /** Since when its room is not known, because the computer is only measured now. */
  unknownSince?: number | undefined
  told: Lined | null
}

/** What something new waits for. `unknown`: the computer is being measured, and says it in a moment. */
export interface Room {
  look: () => 'free' | 'full' | 'unknown'
  patienceMs: number
}

/**
 * Whether this computer has room for one more agent, by all that Vecdo measures of it: how busy the processors are, how
 * many programs wait for one, whether the memory is short and whether it is so hot that the system slows it down. The
 * same words tell the user that it is very busy (`computerSays`). Nothing begins before it was measured a moment ago, but
 * what it does not say, or cannot be measured in a while, holds nothing back.
 */
export function roomIn(
  computer: Pick<Computer, 'looks' | 'now' | 'recent'>,
  crowded: Crowded = () => false,
  patienceMs = ROOM_MS,
): Room {
  const look = () => {
    const seen = computer.recent(SEEN_MS)
    // Measuring takes a second, so this look asks for the next one, only while something waits.
    if (computer.looks) computer.now().catch((error) => console.error('The computer could not be looked at', error))
    if (crowded(0)) return 'full'
    if (seen === null) return computer.looks ? 'unknown' : 'free'
    return computerSays(seen).level === 'over' ? 'full' : 'free'
  }
  return { look, patienceMs }
}

export interface LineTimes {
  gapMs?: number | undefined
  patienceMs?: number | undefined
  lookMs?: number | undefined
}

export class StartLine {
  readonly #crowded: Crowded
  readonly #gapMs: number
  readonly #patienceMs: number
  readonly #lookMs: number
  readonly #changed: (chatId: string, lined: Lined | null) => void
  /** In the order in which they start. */
  #waiting: Waiting[] = []
  /** Those that keep their place and do not start meanwhile, nor hold up the ones after them. */
  readonly #held = new Set<string>()
  #startedAt = Number.NEGATIVE_INFINITY
  #timer: NodeJS.Timeout | null = null
  /** Whether it looks now: what a start changes looks no second time meanwhile. */
  #looking = false
  #closed = false

  constructor({
    crowded = () => false,
    gapMs = GAP_MS,
    patienceMs = PATIENCE_MS,
    lookMs = LOOK_MS,
    changed,
  }: LineTimes & {
    crowded?: Crowded | undefined
    /** Hears where a chat is in the line whenever that changes, and `null` when it is not in it any more. */
    changed: (chatId: string, lined: Lined | null) => void
  }) {
    this.#crowded = crowded
    this.#gapMs = gapMs
    this.#patienceMs = patienceMs
    this.#lookMs = lookMs
    this.#changed = changed
  }

  /**
   * Puts a chat at the end of the line, or starts it at once when nothing is in its way. One that waits already keeps
   * its place. `wanted`: whether it still is to go on, which is asked again and again, so that one that the user paused
   * or put away leaves. `start`: its turn has come. It says whether something began: if not, the next one need not wait.
   */
  enter(chatId: string, { wanted, start, room }: Pick<Waiting, 'wanted' | 'start' | 'room'>): void {
    if (this.#closed || this.has(chatId)) return
    this.#waiting.push({ chatId, since: Date.now(), entered: performance.now(), wanted, start, room, told: null })
    this.look()
  }

  leave(chatId: string): void {
    if (!this.has(chatId)) return
    this.#remove(chatId)
    this.look()
  }

  /** Until `release` this one does not start, whether it waits here already or comes now. The others go on. */
  hold(chatId: string): void {
    this.#held.add(chatId)
  }

  release(chatId: string): void {
    if (this.#held.delete(chatId)) this.look()
  }

  has(chatId: string): boolean {
    return this.#waiting.some((waiting) => waiting.chatId === chatId)
  }

  /** Nothing starts any more, like while the engine ends. */
  close(): void {
    this.#closed = true
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = null
    for (const { chatId } of [...this.#waiting]) this.#remove(chatId)
  }

  /** Starts whose turn it is, and tells the others where they are now. */
  look(): void {
    if (this.#looking || this.#closed) return
    this.#looking = true
    try {
      for (const { chatId, wanted } of [...this.#waiting]) if (!wanted()) this.#remove(chatId)
      if (this.#waiting.length > 0) this.#move()
    } finally {
      this.#looking = false
      this.#plan()
    }
  }

  #move(): void {
    // Asked once for all that look now.
    const crowded = this.#crowded(0)
    const rooms = new Map(
      [...new Set(this.#waiting.flatMap(({ room }) => room ?? []))].map((room) => [room, room.look()]),
    )
    const isBusy = ({ room }: Waiting) => (room ? rooms.get(room) === 'full' : crowded)
    for (const one of this.#waiting) {
      const isKnown = !one.room || rooms.get(one.room) !== 'unknown'
      one.unknownSince = isKnown ? undefined : (one.unknownSince ?? performance.now())
    }
    const next = () => {
      const now = performance.now()
      if (now - this.#startedAt < this.#gapMs) return undefined
      return this.#waiting.find((one) => {
        if (this.#held.has(one.chatId)) return false
        if (one.unknownSince !== undefined && now - one.unknownSince < KNOWN_MS) return false
        const waited = now - Math.max(this.#startedAt, one.entered)
        return !isBusy(one) || waited >= (one.room?.patienceMs ?? this.#patienceMs)
      })
    }
    for (let first = next(); first; first = next()) {
      this.#remove(first.chatId)
      try {
        if (first.start()) this.#startedAt = performance.now()
      } catch (error) {
        console.error(`The chat ${first.chatId} could not go on at its turn`, error) // the line goes on for the others
      }
    }
    this.#tell((one) => (isBusy(one) ? 'computer' : 'turn'))
  }

  #remove(chatId: string): void {
    this.#waiting = this.#waiting.filter((waiting) => waiting.chatId !== chatId)
    this.#changed(chatId, null)
  }

  #tell(what: (waiting: Waiting) => Lined['waitsFor']): void {
    for (const [before, waiting] of this.#waiting.entries()) {
      const waitsFor = what(waiting)
      if (waiting.told?.before === before && waiting.told.waitsFor === waitsFor) continue
      waiting.told = { since: waiting.since, before, waitsFor }
      this.#changed(waiting.chatId, waiting.told)
    }
  }

  /** Looks again in a while, as long as something waits: the load and the time change without telling anyone. */
  #plan(): void {
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = null
    if (this.#waiting.length === 0) return
    const untilNext = this.#startedAt + this.#gapMs - performance.now()
    const soon = this.#waiting.some(({ unknownSince }) => unknownSince !== undefined) ? SOON_MS : this.#lookMs
    const lookMs = Math.min(soon, this.#lookMs)
    const inMs = untilNext > 0 ? Math.min(untilNext, lookMs) : lookMs
    this.#timer = setTimeout(() => this.look(), Math.ceil(inMs)).unref()
  }
}
