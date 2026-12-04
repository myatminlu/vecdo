import { createWriteStream } from 'node:fs'
import { join } from 'node:path'
import {
  type Account,
  type AccountStatus,
  type Family,
  type Params,
  RequestError,
  type Turn,
  type TurnEvent,
} from '@vecdo/protocol'
import type { AgentAdapter, AgentRun } from './adapter.ts'
import type { Store } from './store.ts'
import { gitCommonDir } from './workspaces.ts'

export type Adapters = Record<Family, AgentAdapter>

type Running = { run: AgentRun; stoppedBy: 'user' | 'engine' | null; done: Promise<void> }

/** Runs turns and writes what the agents report to the store. */
export class Runner {
  readonly #store: Store
  readonly #adapters: Adapters
  readonly #logDir: string
  readonly #running = new Map<string, Running>()
  #closing = false

  constructor(store: Store, adapters: Adapters, logDir: string) {
    this.#store = store
    this.#adapters = adapters
    this.#logDir = logDir
  }

  accountStatus(id: string): Promise<AccountStatus> {
    const account = this.#store.getAccount(id)
    return this.#adapters[account.family].status(account)
  }

  start(params: Params<'turn.start'>): Turn {
    const existing = this.#store.findTurn(params.id)
    if (existing) return existing
    if (this.#closing) throw new RequestError('busy', 'The engine is shutting down')
    const account = this.#store.getAccount(params.accountId)
    const { workspaceId } = this.#store.getChat(params.chatId)
    const { path: cwd } = this.#store.getWorkspace(workspaceId)
    const writable = [gitCommonDir(cwd)]
    const session = this.#findSession(params.chatId, account)

    const turn = this.#store.startTurn(params)
    const log = createWriteStream(join(this.#logDir, `${turn.id}.jsonl`), { mode: 0o600 })
    log.on('error', (error) => console.error(`The log of turn ${turn.id} is incomplete`, error))
    const { model, text } = params
    const run = this.#adapters[account.family].run({
      ...{ account, model, text, cwd, writable, session },
      log: (line) => log.write(`${line}\n`),
    })
    const running: Running = { run, stoppedBy: null, done: Promise.resolve() }
    this.#running.set(turn.id, running)
    running.done = this.#follow(turn, running)
      .catch((error) => console.error(`Turn ${turn.id} could not be recorded`, error))
      .finally(() => {
        this.#running.delete(turn.id)
        log.end()
      })
    return turn
  }

  #findSession(chatId: string, account: Account) {
    const session = this.#store.findSession(chatId)
    if (!session) return null
    if (session.account.family !== account.family) {
      throw new RequestError('invalid', 'A chat cannot move to another kind of agent yet, it would lose its context')
    }
    return session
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
