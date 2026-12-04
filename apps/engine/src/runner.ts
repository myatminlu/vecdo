import { type Params, RequestError, type Turn, type TurnEvent } from '@vecdo/protocol'
import type { AgentAdapter, AgentRun } from './adapter.ts'
import type { Store } from './store.ts'

type Running = { run: AgentRun; stoppedBy: 'user' | 'engine' | null; done: Promise<void> }

/** Runs turns and writes what the agents report to the store. */
export class Runner {
  readonly #store: Store
  readonly #accounts: ReadonlyMap<string, AgentAdapter>
  readonly #running = new Map<string, Running>()
  #closing = false

  constructor(store: Store, accounts: ReadonlyMap<string, AgentAdapter>) {
    this.#store = store
    this.#accounts = accounts
  }

  start(params: Params<'turn.start'>): Turn {
    const existing = this.#store.findTurn(params.id)
    if (existing) return existing
    if (this.#closing) throw new RequestError('busy', 'The engine is shutting down')
    const adapter = this.#accounts.get(params.accountId)
    if (!adapter) throw new RequestError('not_found', `No account ${params.accountId}`)
    const turn = this.#store.startTurn(params)
    const run = adapter.run({ model: params.model, text: params.text })
    const running: Running = { run, stoppedBy: null, done: Promise.resolve() }
    this.#running.set(turn.id, running)
    running.done = this.#follow(turn, running)
      .catch((error) => console.error(`Turn ${turn.id} could not be recorded`, error))
      .finally(() => this.#running.delete(turn.id))
    return turn
  }

  async stop(turnId: string, by: 'user' | 'engine'): Promise<Turn> {
    const running = this.#running.get(turnId)
    if (running) {
      running.stoppedBy ??= by
      running.run.stop()
      await running.done
    }
    const turn = this.#store.findTurn(turnId)
    if (!turn) throw new RequestError('not_found', `No turn ${turnId}`)
    return turn
  }

  async close(): Promise<void> {
    this.#closing = true
    await Promise.all([...this.#running.keys()].map((id) => this.stop(id, 'engine')))
  }

  /** Every turn gets exactly one end event, whatever the agent does. */
  async #follow(turn: Turn, running: Running): Promise<void> {
    let end: TurnEvent = { type: 'turn.failed', reason: 'crashed', message: 'The agent ended without a result' }
    try {
      for await (const event of running.run.events) {
        if (event.type === 'turn.finished' || event.type === 'turn.failed') {
          end = event
          break
        }
        this.#store.append(turn, event)
      }
    } catch (error) {
      end = { type: 'turn.failed', reason: 'crashed', message: error instanceof Error ? error.message : String(error) }
    }
    // A stopped agent often reports a failure. The stop is the real reason.
    if (running.stoppedBy && end.type !== 'turn.finished') end = { type: 'turn.stopped', by: running.stoppedBy }
    this.#store.append(turn, end)
  }
}
