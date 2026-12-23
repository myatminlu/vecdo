import { availableParallelism, cpus, loadavg } from 'node:os'

// The checks that the engine runs itself wait for their turn, as the owner decided on 2026-12-23: when many tasks end
// together, their tests and builds slowed each other down so much that they ran into their time limits, each failure
// gave its agent more to do, and that ran the checks once more. What agents run themselves is not in this queue, nor is
// anything else on the computer: for that, a check waits while the computer is very busy.
//
// It only lives in the memory of the engine. A turn that the end of the engine cut off waits for nothing any more, and
// asks for a place again when it goes on. No agent has a tool for it, and a place is held only by the engine itself.

/** The checks of so many tasks run at once: with two, one that takes long does not hold up all others. */
const PLACES = 2
/**
 * When no check has started for this long, the first that waits starts, whatever else runs. So the queue always moves,
 * also beside checks that take long and on a computer that stays busy, but never all that wait start at once.
 */
const PATIENCE_MS = 5 * 60_000
/** How often it looks whether the computer is less busy. */
const LOOK_MS = 5_000
/**
 * The load of a very busy computer, for each core. The tests of this repository failed on 18 cores at loads of 80 and
 * more, by their time limits alone, and passed at up to 60. Agents that work bring a load of two or three by themselves.
 */
const LOAD_OF_A_CORE = 4
/** Windows has no load: there, how much of the time all cores were busy, over the last looks. */
const ALL_BUSY = 0.95
const SAMPLE_MS = 15_000
const SAMPLES = 5

/** What a check waits for: for the checks of other tasks to end, or for a computer that is less busy. */
export type WaitsFor = 'turn' | 'computer'

/** Whether the computer is too busy for another check now, while the checks of `running` tasks run already. */
export type Crowded = (running: number) => boolean

interface Waiting {
  since: number
  waitsFor: WaitsFor
  /** Hears what it waits for, at once and when that changes, and how many run then. */
  told: (waitsFor: WaitsFor, running: number) => void
  start: () => void
}

export class CheckQueue {
  readonly #crowded: Crowded
  readonly #patienceMs: number
  readonly #lookMs: number
  /** Those that wait, in the order they came. */
  readonly #waiting: Waiting[] = []
  #running = 0
  #startedAt = Number.NEGATIVE_INFINITY
  #timer: NodeJS.Timeout | null = null

  constructor({
    crowded = () => false,
    patienceMs = PATIENCE_MS,
    lookMs = LOOK_MS,
  }: { crowded?: Crowded | undefined; patienceMs?: number | undefined; lookMs?: number | undefined } = {}) {
    this.#crowded = crowded
    this.#patienceMs = patienceMs
    this.#lookMs = lookMs
  }

  /**
   * A place for the checks of a task, when it is their turn. Gives what gives the place back, which has to be called
   * whatever becomes of the checks, or `null` when `signal` aborted first: then it holds nothing and no longer waits.
   * `told` hears what it waits for, only when it has to wait.
   */
  async enter(signal: AbortSignal, told: Waiting['told']): Promise<(() => void) | null> {
    if (signal.aborted) return null
    if (this.#waiting.length === 0 && this.#hasRoom()) return this.#take()
    const waitsFor = this.#why()
    told(waitsFor, this.#running) // before it waits, so that nothing is left behind when this fails
    return new Promise((resolve) => {
      const leave = () => {
        this.#waiting.splice(this.#waiting.indexOf(waiting), 1)
        resolve(null)
        this.#look() // who is the first now may have waited long enough
      }
      const start = () => {
        signal.removeEventListener('abort', leave)
        resolve(this.#take())
      }
      const waiting: Waiting = { since: performance.now(), waitsFor, told, start }
      this.#waiting.push(waiting)
      signal.addEventListener('abort', leave, { once: true })
      this.#plan()
    })
  }

  #take(): () => void {
    this.#running++
    this.#startedAt = performance.now()
    let held = true
    return () => {
      if (!held) return
      held = false
      this.#running--
      this.#look()
    }
  }

  #hasRoom(): boolean {
    return this.#running < PLACES && !this.#crowded(this.#running)
  }

  #why(): WaitsFor {
    return this.#running >= PLACES ? 'turn' : 'computer'
  }

  /** Starts those whose turn it is, and tells the others when what they wait for has changed. */
  #look(): void {
    for (let first = this.#waiting[0]; first; first = this.#waiting[0]) {
      const quiet = performance.now() - Math.max(this.#startedAt, first.since)
      if (!this.#hasRoom() && quiet < this.#patienceMs) break
      this.#waiting.shift()
      first.start()
    }
    const waitsFor = this.#why()
    for (const waiting of this.#waiting) {
      if (waiting.waitsFor === waitsFor) continue
      waiting.waitsFor = waitsFor
      try {
        waiting.told(waitsFor, this.#running)
      } catch (error) {
        console.error('The chat could not hear what its checks wait for', error) // the queue goes on for all others
      }
    }
    this.#plan()
  }

  /** Looks again in a while, as long as something waits: the load and the time change without telling anyone. */
  #plan(): void {
    if (this.#waiting.length === 0) {
      if (this.#timer) clearTimeout(this.#timer)
      this.#timer = null
      return
    }
    this.#timer ??= setTimeout(() => {
      this.#timer = null
      this.#look()
    }, this.#lookMs).unref()
  }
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
