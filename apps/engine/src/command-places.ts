import type { Held } from '@vecdo/protocol'
import type { CheckQueue } from './check-queue.ts'
import { TurnEnded } from './decisions.ts'
import { type Heavy, type HeavyPlace, heavyIn } from './heavy-commands.ts'

// The heavy commands of one run of an agent (heavy-commands.ts), and the places that they have beside the checks of the
// engine (check-queue.ts). The CLI asks before each command and waits for the answer as long as it takes, so a command
// waits there for its turn: it has not begun, its own time limit has not either, and a stop or a pause ends the wait.
//
// A place ends with its command. One that the agent left in the background, or that its CLI moved there because it took
// long, ends with that job. Nobody says the end of everything, like of what a CLI forgets, so a place also ends after a
// while, and all of them with the run. That only lets others begin: nothing here stops a command.

/** Of 6,500 tests, type checks, linters and builds that agents ran in two days, 99 % were done within 15 minutes. */
const MOST_MS = 20 * 60_000
/** What builds first and then stays, like `pnpm build && pnpm start`: nearly nine of ten builds took no longer. */
const BUILDS_MS = 3 * 60_000
/** After so long a wait, what was found of a command before it may be otherwise. */
const WHILE_MS = 1_000

/** The place of one command that is about to run. */
export interface Place {
  /**
   * Waits for its turn, unless it has a place already, and says whether that took a while. Fails when the run ends first,
   * like `permit`.
   */
  comes: () => Promise<boolean>
  /** Somebody is asked about it now, which may take hours: others begin meanwhile. */
  goes: () => void
}

interface Command {
  heavy: Heavy
  /** Gives its place back. `null`: it has none. */
  leave: (() => void) | null
  timer: NodeJS.Timeout | null
  /** The job that it is in the background, by the id of its CLI. */
  job: string | null
  /** Aborted once it has ended or does not run at all, so that it waits for nothing any more. */
  over: AbortController
}

/**
 * What is heavy in a line, nothing where looking at it fails: this is asked right before the command runs, and a mistake
 * here must not keep it from that.
 */
function lookedAt(line: string, where: HeavyPlace): Heavy | null {
  try {
    return heavyIn(line, where)
  } catch (error) {
    console.error('Whether a command is a heavy one could not be told', error)
    return null
  }
}

export class CommandPlaces {
  readonly #queue: CheckQueue
  readonly #chatId: string
  readonly #told: (held: Held | null) => void
  readonly #changed: () => void
  /** By the ids of their steps. */
  readonly #commands = new Map<string, Command>()
  /** Those that want a place and have none yet, also while the computer is only being measured for that. */
  readonly #coming = new Set<Command>()
  /** Those of them of which the chat knows that they wait, the one that waits the longest first. */
  readonly #waiting = new Map<Command, Held>()
  readonly #over = new AbortController()
  #isHurried = false

  constructor({
    queue,
    chatId,
    told = () => {},
    changed = () => {},
  }: {
    queue: CheckQueue
    chatId: string
    /** Hears what of it waits for its turn whenever that changes, and `null` when nothing does any more. */
    told?: (held: Held | null) => void
    /** One has had its place for as long as it may, so that `isBusy` may be otherwise without a word of its CLI. */
    changed?: () => void
  }) {
    this.#queue = queue
    this.#chatId = chatId
    this.#told = told
    this.#changed = changed
  }

  /** Aborted once the run is over, or was told to end. */
  get over(): AbortSignal {
    return this.#over.signal
  }

  /** How many of them want to run and have no place yet. */
  get coming(): number {
    return this.#coming.size
  }

  /** Whether one of them waits for its turn. */
  get isWaiting(): boolean {
    return this.#waiting.size > 0
  }

  /**
   * Whether the agent works by what it runs, also while it does nothing else: a heavy command runs or waits for its turn,
   * or goes on in the background, also once it has had its place for as long as it may. Not one that builds first and then
   * stays, after that: nobody says when it only stays.
   */
  get isBusy(): boolean {
    const works = ({ leave, job, heavy }: Command) => leave !== null || (job !== null && heavy.ends)
    return this.isWaiting || [...this.#commands.values()].some(works)
  }

  /** The place of a command that wants to run, by the id of its step, `undefined` for one that needs none. */
  of(tool: string, line: string, where: HeavyPlace): Place | undefined {
    this.#forget(tool) // where its CLI asks once more, it begins anew
    const heavy = lookedAt(line, where)
    if (!heavy || this.#over.signal.aborted) return undefined
    const command: Command = { heavy, leave: null, timer: null, job: null, over: new AbortController() }
    this.#commands.set(tool, command)
    return {
      comes: async () => {
        if (command.leave) return false
        if (this.#isHurried) {
          this.#hold(command, this.#queue.take(this.#by))
          return false
        }
        const from = performance.now()
        const since = Date.now()
        const waits = (waitsFor: Held['waitsFor']) => this.#tell(command, { what: heavy.name, since, waitsFor })
        const over = AbortSignal.any([this.#over.signal, command.over.signal])
        this.#coming.add(command)
        const leave = await this.#queue.enter(over, waits, this.#by).finally(() => {
          this.#coming.delete(command)
          this.#tell(command, null)
        })
        if (!leave || over.aborted) {
          leave?.()
          throw new TurnEnded()
        }
        this.#hold(command, leave)
        return performance.now() - from >= WHILE_MS
      },
      goes: () => this.#leave(command),
    }
  }

  /** It may run now. One that somebody allowed gets its place at once: what they allowed may be another thing later. */
  begins(tool: string): void {
    const command = this.#commands.get(tool)
    if (command && !command.leave) this.#hold(command, this.#queue.take(this.#by))
  }

  /**
   * It has ended, or does not run at all. Claude says so too of one that still waits, when the agent that it had started
   * itself for that was stopped (2.1.358): then it waits no more.
   */
  ended(tool: string): void {
    if (this.#commands.get(tool)?.job === null) this.#forget(tool)
  }

  /** It goes on in the background, as the job `job` of its CLI: its step has an end then, and it has not. */
  goesOn(tool: string, job: string): void {
    const command = this.#commands.get(tool)
    if (command) command.job = job
  }

  /** What its CLI has in the background now, by the ids of its jobs. */
  jobs(running: readonly string[]): void {
    for (const [tool, { job }] of this.#commands) if (job !== null && !running.includes(job)) this.#forget(tool)
  }

  /**
   * Its agent only has a moment left, in which it ends what is half done. What waits for its turn does not run any more,
   * and what it still wants to run has its place at once.
   */
  hurries(): void {
    this.#isHurried = true
    for (const command of [...this.#coming]) command.over.abort()
  }

  /** The run was told to end: nothing of it waits any more. What runs has its place until it is over. */
  stops(): void {
    this.#over.abort()
  }

  /** The run is over, so all of its places are free. */
  close(): void {
    this.stops()
    for (const tool of this.#commands.keys()) this.#forget(tool)
  }

  get #by() {
    return { chatId: this.#chatId, isCommand: true }
  }

  #hold(command: Command, leave: () => void): void {
    command.leave = leave
    const timeIsOver = () => {
      this.#leave(command)
      this.#changed()
    }
    command.timer = setTimeout(timeIsOver, command.heavy.ends ? MOST_MS : BUILDS_MS).unref()
  }

  #forget(tool: string): void {
    const command = this.#commands.get(tool)
    if (!command) return
    this.#commands.delete(tool)
    command.over.abort()
    this.#leave(command)
  }

  #leave(command: Command): void {
    if (command.timer) clearTimeout(command.timer)
    command.timer = null
    command.leave?.()
    command.leave = null
  }

  #tell(command: Command, held: Held | null): void {
    if (held) this.#waiting.set(command, held)
    else if (!this.#waiting.delete(command)) return
    this.#told([...this.#waiting.values()][0] ?? null)
  }
}
