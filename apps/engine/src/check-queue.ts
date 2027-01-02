import { availableParallelism, cpus, loadavg } from 'node:os'
import { computerSays } from '@vecdo/protocol'
import { type Computer, hasMemoryFor } from './computer.ts'

// The checks that the engine runs itself wait for their turn, as the owner decided on 2026-12-23: when many tasks end
// together, their tests and builds slowed each other down so much that they ran into their time limits, each failure
// gave its agent more to do, and that ran the checks once more.
//
// The tests and builds that agents run themselves (heavy-commands.ts) wait in the same queue, as the owner asked on
// 2027-01-01, because users said that their computers stood at 100 %. Measured the day after: what makes a computer slow
// is not how many agents there are, but how many of these run at once. So there are places for as many as this computer
// has room for (`placesOn`), for checks and commands together. Anything else that runs on the computer has no place here:
// because of that, nothing is added to what runs already while it is very busy, hot or short of memory (`besideIn`).
//
// Nothing waits here for good, and nothing is ever stopped. What cannot be measured holds nothing back, one starts every
// few minutes whatever else runs, and no place is kept for longer than such a command takes. None of them waits for
// another one while it holds a place, but an agent that runs two at once, whose first one ends by itself.
//
// It only lives in the memory of the engine. A turn that the end of the engine cut off waits for nothing any more, and
// asks for a place again when it goes on. No agent has a tool for it, and a place is held only by the engine itself.

/** So many run at once where nobody says what the computer has: with two, one that takes long does not hold up others. */
const PLACES = 2
/** The checks of so many tasks run at once at most, also where there are more places. */
const CHECKS = 2
/**
 * What one of them takes, as it was measured on 2027-01-02: a task whose tests ran kept 3.7 to 4.5 cores busy and took
 * 2.1 to 3 GB. Beside it work the agents, the apps of the user and what the tests start, so there is one place for each
 * 8 GB: one on a computer with 8 GB, two with 16 GB, and four with 18 cores and 48 GB. In two days of 99 agents, 95 % of
 * 6,500 such commands would have begun at once with four places, and with two agents on two places 91 %.
 */
const CORES_OF_ONE = 4
const MEMORY_OF_ONE = 8 * 2 ** 30
const MOST_PLACES = 6
/**
 * When nothing has started for this long, the first that waits starts, whatever else runs. So the queue always moves,
 * also beside checks that take long and on a computer that stays busy, but never all that wait start at once. Of the
 * commands of agents 97 % are done by then, and two of three within half a minute.
 */
const PATIENCE_MS = 5 * 60_000
/** How often it looks whether the computer is less busy. */
const LOOK_MS = 5_000
/** Measuring takes a second: for so long they wait for that at most, without a word, and so soon it is looked at again. */
const KNOWN_MS = 10_000
const SOON_MS = 500
/** What began this recently has not taken all of its memory yet. */
const GROWS_MS = 30_000
/**
 * The load of a very busy computer, for each core. The tests of this repository failed on 18 cores at loads of 80 and
 * more, by their time limits alone, and passed at up to 60. Agents that work bring a load of two or three by themselves.
 */
const LOAD_OF_A_CORE = 4
/** Windows has no load: there, how much of the time all cores were busy, over the last looks. */
const ALL_BUSY = 0.95
const SAMPLE_MS = 15_000
const SAMPLES = 5

/** What a check waits for: for others to end, or for a computer that is less busy. */
export type WaitsFor = 'turn' | 'computer'

/** Whether the computer is too busy for another one now, while `running` run already. */
export type Crowded = (running: number) => boolean

/**
 * Whether the computer has room for one more beside those that run already, of which `begun` began just now. `unknown`: it
 * is being measured, and says it in a moment.
 */
export type Beside = (begun: number) => 'free' | 'full' | 'unknown'

/** Who wants a place. */
export interface Enters {
  /** Whose it is: who has no place yet goes before who has one. */
  chatId?: string | undefined
  /** A command of its agent, and not the checks of the engine. */
  isCommand?: boolean
}

interface Waiting {
  by: Enters
  since: number
  /** `null`: nothing was said yet, because the computer is only being measured. */
  waitsFor: WaitsFor | null
  /** Hears what it waits for, at once and when that changes, and how many checks run then. */
  told: (waitsFor: WaitsFor, running: number) => void
  start: () => void
}

interface Held {
  by: Enters
  at: number
}

export interface QueueTimes {
  patienceMs?: number | undefined
  lookMs?: number | undefined
}

export class CheckQueue {
  readonly #crowded: Crowded
  readonly #beside: Beside
  readonly #places: number
  readonly #patienceMs: number
  readonly #lookMs: number
  /** Those that wait, in the order they came. */
  readonly #waiting: Waiting[] = []
  readonly #held = new Set<Held>()
  /** When something started last, and when checks did. */
  #startedAt = Number.NEGATIVE_INFINITY
  #checkedAt = Number.NEGATIVE_INFINITY
  /** Since when nobody knows whether there is room for more, because the computer is only being measured. */
  #unknownSince: number | null = null
  #timer: NodeJS.Timeout | null = null

  constructor({
    crowded = () => false,
    beside = () => 'free',
    places = PLACES,
    patienceMs = PATIENCE_MS,
    lookMs = LOOK_MS,
  }: QueueTimes & { crowded?: Crowded | undefined; beside?: Beside | undefined; places?: number | undefined } = {}) {
    this.#crowded = crowded
    this.#beside = beside
    this.#places = Math.max(1, places)
    this.#patienceMs = patienceMs
    this.#lookMs = lookMs
  }

  /**
   * A place, when it is their turn. Gives what gives the place back, which has to be called whatever becomes of what runs
   * on it, or `null` when `signal` aborted first: then it holds nothing and no longer waits. `told` hears what it waits
   * for, only when it has to wait.
   */
  async enter(signal: AbortSignal, told: Waiting['told'], by: Enters = {}): Promise<(() => void) | null> {
    if (signal.aborted) return null
    // Whoever can go on now goes first, so those that still wait have no use for the place that this one may get.
    this.#look()
    const inWay = this.#inWay(by)
    if (inWay === null) return this.#begin(by)
    const waiting: Waiting = { by, since: performance.now(), waitsFor: null, told, start: () => {} }
    if (inWay !== 'unknown') this.#tell(waiting, inWay) // before it waits, so that nothing is left behind when this fails
    return new Promise((resolve) => {
      const leave = () => {
        this.#waiting.splice(this.#waiting.indexOf(waiting), 1)
        resolve(null)
        this.#look() // who is the first now may have waited long enough
      }
      waiting.start = () => {
        signal.removeEventListener('abort', leave)
        resolve(this.#begin(by))
      }
      this.#waiting.push(waiting)
      signal.addEventListener('abort', leave, { once: true })
      this.#plan()
    })
  }

  /**
   * A place at once, whatever else runs, like for a command that somebody has just allowed. Gives what gives it back. It
   * is no turn of the queue, so that many of these never make those that wait here wait longer for theirs.
   */
  take(by: Enters = {}): () => void {
    const held: Held = { by, at: performance.now() }
    this.#held.add(held)
    return () => {
      if (this.#held.delete(held)) this.#look()
    }
  }

  #begin(by: Enters): () => void {
    this.#startedAt = performance.now()
    if (!by.isCommand) this.#checkedAt = this.#startedAt
    return this.take(by)
  }

  /** What is in the way of one, `null` for nothing. `full`: what is in the way of all. */
  #inWay({ isCommand }: Enters, full = this.#full()): WaitsFor | 'unknown' | null {
    return !isCommand && this.#checks >= CHECKS ? 'turn' : full
  }

  #full(): WaitsFor | 'unknown' | null {
    const now = performance.now()
    const unknownSince = this.#unknownSince
    this.#unknownSince = null
    const running = this.#held.size
    if (running >= this.#places) return 'turn'
    if (this.#crowded(running)) return 'computer'
    // One alone always may: on a computer that is full without it, something has to go on all the same.
    if (running === 0) return null
    const room = this.#beside([...this.#held].filter(({ at }) => now - at < GROWS_MS).length)
    if (room !== 'unknown') return room === 'full' ? 'computer' : null
    this.#unknownSince = unknownSince ?? now
    return now - this.#unknownSince < KNOWN_MS ? 'unknown' : null
  }

  get #checks(): number {
    return [...this.#held].filter(({ by }) => !by.isCommand).length
  }

  /** Whose turn it is now, if it is somebody's. */
  #next(): Waiting | undefined {
    const now = performance.now()
    const holds = new Set([...this.#held].map(({ by }) => by.chatId))
    /** Who has waited for long, then whose task has no place yet, then the others: each in the order they came. */
    const rank = ({ by, since }: Waiting) =>
      now - since >= this.#patienceMs ? 0 : by.chatId === undefined || !holds.has(by.chatId) ? 1 : 2
    const inOrder = this.#waiting.toSorted((a, b) => rank(a) - rank(b) || a.since - b.since)
    const isDue = ({ by, since }: Waiting) =>
      now - Math.max(by.isCommand ? this.#startedAt : this.#checkedAt, since) >= this.#patienceMs
    const full = this.#full()
    return inOrder.find(({ by }) => this.#inWay(by, full) === null) ?? inOrder.find(isDue)
  }

  /** Starts those whose turn it is, and tells the others when what they wait for has changed. */
  #look(): void {
    for (let next = this.#next(); next; next = this.#next()) {
      this.#waiting.splice(this.#waiting.indexOf(next), 1)
      next.start()
    }
    const full = this.#waiting.length > 0 ? this.#full() : null
    for (const waiting of this.#waiting) {
      const inWay = this.#inWay(waiting.by, full)
      if (inWay === 'unknown') continue
      try {
        this.#tell(waiting, inWay ?? 'turn')
      } catch (error) {
        console.error('The chat could not hear what its checks wait for', error) // the queue goes on for all others
      }
    }
    this.#plan()
  }

  #tell(waiting: Waiting, inWay: WaitsFor): void {
    // Checks say how many others are being checked. Where only commands of agents have the places, the computer is busy.
    const waitsFor = !waiting.by.isCommand && this.#checks === 0 ? 'computer' : inWay
    if (waiting.waitsFor === waitsFor) return
    waiting.waitsFor = waitsFor
    waiting.told(waitsFor, this.#checks)
  }

  /** Looks again in a while, as long as something waits: the load and the time change without telling anyone. */
  #plan(): void {
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = null
    if (this.#waiting.length === 0) return
    const inMs = this.#unknownSince === null ? this.#lookMs : Math.min(SOON_MS, this.#lookMs)
    this.#timer = setTimeout(() => this.#look(), inMs).unref()
  }
}

/** So much memory one of them takes at once, and so old what was seen of the computer may be to say whether it is there. */
const TAKES = 2.5 * 2 ** 30
const SEEN_MS = 10_000

/**
 * Whether there is room for one more beside others, by what the engine measures itself: where the processors, the heat or
 * the memory say that the computer is very busy (`computerSays`), one more would only make all of them slower.
 */
export function besideIn(computer: Pick<Computer, 'looks' | 'now' | 'recent'>): Beside {
  return (begun) => {
    const seen = computer.recent(SEEN_MS)
    // Measuring takes a second, so this asks for the next one, only while something wants in.
    if (computer.looks) computer.now().catch((error) => console.error('The computer could not be looked at', error))
    if (seen === null) return computer.looks ? 'unknown' : 'free'
    if (computerSays(seen).level === 'over') return 'full'
    return hasMemoryFor(TAKES * (begun + 1), seen.memory) ? 'free' : 'full'
  }
}

/** How many checks and heavy commands this computer has room for at once. */
export function placesOn({ cores, memory }: { cores: number; memory: number }): number {
  // A computer with 16 GB says a bit less, because the system keeps some of it for itself.
  const room = Math.min(Math.floor(cores / CORES_OF_ONE), Math.round(memory / MEMORY_OF_ONE))
  return Math.min(MOST_PLACES, Math.max(1, room))
}

/** What is read of the computer. Pretended in tests, which never make it busy. */
export interface Eyes {
  windows: boolean
  load: () => number
  /** The time of all cores so far, and how much of it they had nothing to do. */
  cores: () => { count: number; all: number; idle: number }
}

const EYES: Eyes = {
  windows: process.platform === 'win32',
  load: () => loadavg()[0] ?? 0,
  cores: () => {
    const cores = cpus()
    let [all, idle] = [0, 0]
    for (const { times } of cores) {
      all += times.user + times.nice + times.sys + times.idle + times.irq
      idle += times.idle
    }
    return { count: cores.length || availableParallelism(), all, idle }
  },
}

/**
 * Tells whether the computer is very busy, by its load on macOS and Linux. Windows has none (`os.loadavg()` is always
 * 0), only how busy its cores were in the last minute, which one check alone fills. So there it counts only while no
 * check of Vecdo runs: then something else uses all of the computer.
 */
export function computerIsCrowded(eyes: Eyes = EYES, sampleMs = SAMPLE_MS): Crowded {
  if (!eyes.windows) return () => eyes.load() > LOAD_OF_A_CORE * eyes.cores().count
  const samples = [eyes.cores()]
  setInterval(() => {
    samples.push(eyes.cores())
    if (samples.length > SAMPLES) samples.shift()
  }, sampleMs).unref()
  return (running) => {
    const [first, last] = [samples[0], samples.at(-1)]
    if (running > 0 || !first || !last || last.all <= first.all) return false
    return 1 - (last.idle - first.idle) / (last.all - first.all) >= ALL_BUSY
  }
}
