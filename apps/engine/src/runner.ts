import { createWriteStream } from 'node:fs'
import { join } from 'node:path'
import {
  type Account,
  type Family,
  type Params,
  percentLeft,
  RequestError,
  type Turn,
  type TurnEvent,
} from '@vecdo/protocol'
import type { AgentAdapter, AgentRun, Question, TurnInput } from './adapter.ts'
import type { Decisions } from './decisions.ts'
import type { Store } from './store.ts'
import { gitCommonDir, type Workspaces } from './workspaces.ts'

export type Adapters = Record<Family, AgentAdapter>

type Running = { run: AgentRun | null; stoppedBy: 'user' | 'engine' | null; done: Promise<void> }

type Failure = Extract<TurnEvent, { type: 'turn.failed' }>

/** Failures that another account may not have. */
const UNUSABLE = new Set<Failure['reason']>(['limit', 'auth', 'model_unavailable'])

const UNDONE = '(The user has undone your last changes. The files are as they were before, so look at them again.)\n\n'

const GO_ON =
  'You were cut off because the usage limit of the account was reached, and now continue with another account. ' +
  'Go on exactly where you stopped. If a command was running, first check whether it finished.'

/** Runs turns and writes what the agents report to the store. */
export class Runner {
  readonly #store: Store
  readonly #workspaces: Workspaces
  readonly #decisions: Decisions
  readonly #adapters: Adapters
  readonly #logDir: string
  readonly #running = new Map<string, Running>()
  #closing = false

  constructor(store: Store, workspaces: Workspaces, decisions: Decisions, adapters: Adapters, logDir: string) {
    this.#store = store
    this.#workspaces = workspaces
    this.#decisions = decisions
    this.#adapters = adapters
    this.#logDir = logDir
  }

  /** Asks the CLI about the account and keeps the answer. */
  async check(id: string): Promise<Account> {
    const account = this.#store.getAccount(id)
    try {
      return this.#store.saveAccountInfo(id, await this.#adapters[account.family].check(account))
    } catch (error) {
      if (error instanceof RequestError) throw error
      throw new RequestError('internal', `${account.label} could not be checked: ${(error as Error).message}`)
    }
  }

  async login(id: string): Promise<Account> {
    const account = this.#store.getAccount(id)
    await this.#adapters[account.family].login(account)
    const checked = await this.check(id)
    if (!checked.info?.signedIn) throw new RequestError('unauthorized', `${account.label} is still not signed in`)
    return checked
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
    const text = (this.#store.wasUndone(params.chatId) ? UNDONE : '') + params.text

    const turn = this.#store.startTurn(params)
    const log = createWriteStream(join(this.#logDir, `${turn.id}.jsonl`), { mode: 0o600 })
    log.on('error', (error) => console.error(`The log of turn ${turn.id} is incomplete`, error))
    const input = {
      ...{ model: params.model, cwd, writable },
      log: (line: string) => void log.write(`${line}\n`),
      ask: (question: Question) => this.#decisions.ask(turn, question),
      permit: (command: string, folder?: string) => this.#decisions.permit(turn, command, cwd, folder),
    }
    const running: Running = { run: null, stoppedBy: null, done: Promise.resolve() }
    this.#running.set(turn.id, running)
    running.done = this.#work(turn, running, { ...input, account, session, text })
      .catch((error) => console.error(`Turn ${turn.id} could not be recorded`, error))
      .finally(() => {
        this.#running.delete(turn.id)
        this.#decisions.cancel(turn.id) // the agent ended without waiting for the answer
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
      this.#decisions.cancel(turnId)
      running.run?.stop()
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

  /** Puts the files back to what they were before the turn. */
  async undo(turnId: string): Promise<Turn> {
    const turn = this.#store.findTurn(turnId)
    if (!turn) throw new RequestError('not_found', `No turn ${turnId}`)
    const chat = this.#store.getChat(turn.chatId)
    if (chat.lastTurn?.status === 'running') throw new RequestError('busy', 'Stop the task first')
    await this.#workspaces.undo(chat.workspaceId, turnId)
    this.#store.append(turn, { type: 'turn.undone' })
    return turn
  }

  /** Every turn gets exactly one end event, whatever the agents do. */
  async #work(turn: Turn, running: Running, input: TurnInput): Promise<void> {
    const { workspaceId } = this.#store.getChat(turn.chatId)
    await this.#workspaces.save(workspaceId, turn.id).catch((error) => {
      this.#store.append(turn, { type: 'notice', text: `This turn cannot be undone: ${(error as Error).message}` })
    })
    if (running.stoppedBy) return this.#store.append(turn, { type: 'turn.stopped', by: running.stoppedBy })
    const tried = new Set<string>()
    let worked = false
    let limit: Failure | undefined
    for (;;) {
      const { account } = input
      tried.add(account.id)
      const attempt = await this.#attempt(turn, running, input)
      const { end } = attempt
      worked ||= attempt.worked
      const unusable = end.type === 'turn.failed' && UNUSABLE.has(end.reason)
      if (end.type === 'turn.failed' && end.reason === 'limit') limit ??= end

      const next = limit && unusable && !running.stoppedBy ? await this.#nextAccount(input, tried) : null
      if (!next || running.stoppedBy) {
        // A stopped agent often reports a failure. The stop is the real reason.
        if (running.stoppedBy && end.type !== 'turn.finished') {
          this.#store.append(turn, { type: 'turn.stopped', by: running.stoppedBy })
        } else this.#store.append(turn, unusable && limit ? limit : end)
        return
      }
      const session = this.#store.findSession(turn.chatId) ?? null
      this.#store.append(turn, { type: 'account.switched', from: account.id, to: next.id })
      // When nothing was done yet, the agent may not even have kept the message.
      input = { ...input, account: next, session, text: worked ? GO_ON : input.text }
    }
  }

  /** One account works on the turn until it ends in one way or another. */
  async #attempt(turn: Turn, running: Running, input: TurnInput) {
    let end: TurnEvent = { type: 'turn.failed', reason: 'crashed', message: 'The agent ended without a result' }
    let worked = false
    try {
      running.run = this.#adapters[input.account.family].run(input)
      for await (const event of running.run.events) {
        if (event.type === 'turn.finished' || event.type === 'turn.failed') {
          end = event
          break
        }
        if (event.type !== 'session.started' && event.type !== 'notice') worked = true
        this.#store.append(turn, event)
      }
    } catch (error) {
      end = { type: 'turn.failed', reason: 'crashed', message: error instanceof Error ? error.message : String(error) }
    }
    running.run = null
    return { end, worked }
  }

  /** The account of the same family with the most left for the model, or nothing. */
  async #nextAccount({ account, model }: TurnInput, tried: Set<string>): Promise<Account | null> {
    if (!this.#store.getSettings().autoSwitch) return null
    const others = this.#store.listAccounts().filter((a) => a.family === account.family && !tried.has(a.id))
    const checked = await Promise.all(others.map(({ id }) => this.check(id).catch(() => null)))
    // A model that the first account does not list either is one the CLI knows under another name.
    const own = this.#store.getAccount(account.id).info ?? (await this.check(account.id).catch(() => null))?.info
    const listed = own?.models.some((m) => m.id === model) ?? false
    return (
      checked
        .flatMap((a) => (a?.info?.signedIn ? [{ account: a, info: a.info }] : []))
        .filter(({ info }) => !listed || info.models.some((m) => m.id === model))
        .map(({ account, info }) => ({ account, left: percentLeft(info.limits, model) }))
        .filter(({ left }) => left > 0)
        .sort((a, b) => b.left - a.left)[0]?.account ?? null
    )
  }
}
