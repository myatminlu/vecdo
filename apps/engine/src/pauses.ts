import { createHash } from 'node:crypto'
import {
  type Account,
  CONTINUE,
  type Params,
  type PauseLook,
  type PauseState,
  type Resumed,
  type Turn,
} from '@vecdo/protocol'
import type { Online } from './network.ts'
import type { Adapters, Runner } from './runner.ts'
import type { Store } from './store.ts'

// Pause all, Pause selected and Resume all, as the owner decided on 2026-12-18: by hand only, never by itself when the
// internet is lost. A paused task ends its running step first (`Runner.pause`), keeps what it waited for and the messages
// its agent has not read, and gets the status `paused`, which nothing wakes: not its follow-ups, a limit that resets or a
// restart of the engine. After "Pause all" nothing else starts by itself either, like the runs of automations, until
// "Resume all" (`Store.held`). Resuming goes on with each task on the account, model and effort it had.

/** The id of the turn that a request to resume starts in a chat: the same request starts the same turn, so only once. */
function turnOf(requestId: string, chatId: string): string {
  const hex = createHash('sha256').update(`${requestId}:${chatId}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

export class Pauses {
  readonly #store: Store
  readonly #runner: Runner
  readonly #adapters: Adapters
  readonly #online: Online
  /** The requests to resume that are at work, so that the same one again waits for the first. */
  readonly #resuming = new Map<string, Promise<Resumed>>()
  /** Nothing is held any more: what waited for it may start now. */
  #released: () => void = () => {}

  constructor(parts: { store: Store; runner: Runner; adapters: Adapters; online: Online }) {
    this.#store = parts.store
    this.#runner = parts.runner
    this.#adapters = parts.adapters
    this.#online = parts.online
  }

  /** What starts tasks by itself hears when the hold of "Pause all" has ended. */
  onReleased(released: () => void): void {
    this.#released = released
  }

  state(): PauseState {
    return this.#store.pauseState()
  }

  /**
   * The tasks that work now and would pause, with the commands their agents run in the background: those end with the
   * CLI, so the user hears of them before, and can leave such a task out.
   */
  look(chatIds: string[] | null): PauseLook[] {
    return this.#working(chatIds).map(({ id: chatId, workspaceId, title, lastTurn }) => {
      const jobs = lastTurn && this.#store.readTurn(lastTurn.id).findLast((event) => event.type === 'jobs')
      return { chatId, workspaceId, title, jobs: jobs?.type === 'jobs' ? jobs.jobs.map((job) => job.title) : [] }
    })
  }

  /** The chats whose turn runs now, also while it waits for the user. */
  #working(chatIds: string[] | null) {
    return this.#store
      .listChats()
      .filter(({ id, status }) => (status === 'running' || status === 'waiting') && (!chatIds || chatIds.includes(id)))
  }

  /** Pauses tasks. The answer does not wait for their agents to end their steps: `pausing` says which still do. */
  start({ id, chatIds, except = [] }: Params<'pause.start'>): PauseState {
    // The same request again: nothing is paused again, also when tasks were resumed meanwhile.
    if (this.#store.findPauseRequest(id)) return this.state()
    const now = Date.now()
    const turns = this.#working(chatIds).flatMap(({ id: chatId, lastTurn }) =>
      lastTurn && !except.includes(chatId) ? [lastTurn] : [],
    )
    this.#store.addPauseRequest(id, 'pause', { chatIds: turns.map(({ chatId }) => chatId) })
    this.#begin(turns, 'user', chatIds === null ? now : null)
    return this.state()
  }

  /**
   * Pauses every task that an account works on, each at a safe point, and gives their turns when all have ended as
   * `paused`: for an account that is paused at a time. Its tasks can then go on with another account, by a turn with
   * that account and "resume" (`Runner.start`), which gets what the paused turn waited for.
   */
  pauseAccount(accountId: string): Promise<Turn[]> {
    const turns = this.#working(null).flatMap(({ lastTurn }) => (lastTurn?.accountId === accountId ? [lastTurn] : []))
    return Promise.all(this.#begin(turns, 'account', null))
  }

  /**
   * Notes which chats are pausing before anything stops, so that a turn that an end of the engine cuts off meanwhile is
   * paused and not interrupted, and lets each agent end its step. `all`: since when everything is held, with "Pause all".
   */
  #begin(turns: Turn[], by: 'user' | 'account', all: number | null): Promise<Turn>[] {
    const paused = this.#store.getPause()
    const pausing = { ...paused.pausing }
    for (const { chatId } of turns) pausing[chatId] = { by, at: Date.now() }
    this.#store.setPause({ all: paused.all ?? all, pausing })
    return turns.map((turn) =>
      this.#runner
        .pause(turn.id, by)
        .catch((error) => {
          console.error(`Turn ${turn.id} could not be paused`, error)
          return turn
        })
        .finally(() => this.#ended(turn.chatId)),
    )
  }

  /** The agent of a chat has stopped, or its turn ended in another way meanwhile: it is not pausing any more. */
  #ended(chatId: string): void {
    const { all, pausing } = this.#store.getPause()
    if (!(chatId in pausing)) return
    const { [chatId]: _, ...others } = pausing
    this.#store.setPause({ all, pausing: others })
    // A turn that ended by itself before its agent could be paused: what was to follow it is not held any more.
    this.#runner.released()
  }

  /**
   * Goes on with paused tasks. It looks first whether the internet is there, and asks once before tasks with an API key
   * go on, which cost money: until the request says both, nothing happens.
   */
  resume(params: Params<'pause.resume'>): Promise<Resumed> {
    const same = this.#resuming.get(params.id)
    if (same) return same
    const resuming = this.#resume(params).finally(() => this.#resuming.delete(params.id))
    this.#resuming.set(params.id, resuming)
    return resuming
  }

  async #resume({ id, chatIds, keys, offline }: Params<'pause.resume'>): Promise<Resumed> {
    const done = this.#store.findPauseRequest(id)
    if (done?.kind === 'resume') return { ...(done.result as Omit<Resumed, 'pause'>), pause: this.state() }
    const chosen = (chatId: string) => !chatIds || chatIds.includes(chatId)
    const paused = () =>
      this.#store.listChats().flatMap((chat) => {
        const turn = chat.lastTurn
        if (chat.status !== 'paused' || !turn || !chosen(chat.id)) return []
        return [{ chat, turn, account: this.#store.getAccount(turn.accountId) }]
      })
    const nothing = { resumed: [], offline: false, keys: [], failed: [] }
    // Also those whose agents still end a step: they are asked about like the paused ones, since they go on as well.
    const pausingNow = () =>
      Object.keys(this.#store.getPause().pausing)
        .filter(chosen)
        .flatMap((chatId) => {
          const chat = this.#store.findChat(chatId)
          const turn = chat?.lastTurn
          if (!chat || turn?.status !== 'running') return []
          return [{ chat, turn, account: this.#store.getAccount(turn.accountId) }]
        })
    const before = [...paused(), ...pausingNow()]
    if (!offline && before.length > 0) {
      const hosts = [...new Set(before.map(({ account }) => this.#adapters[account.family].reaches ?? null))]
      const reached = await Promise.all(hosts.map((host) => this.#online(host).catch(() => true)))
      if (reached.includes(false)) return { ...nothing, offline: true, pause: this.state() }
    }
    const withKey = before.filter(({ account }) => account.kind === 'key')
    if (withKey.length > 0 && keys === undefined) {
      const asked = withKey.map(({ chat, account }) => ({ chatId: chat.id, title: chat.title, account: account.label }))
      return { ...nothing, keys: asked, pause: this.state() }
    }
    // Only what the user said yes to costs money.
    const goesOn = (account: Account) => account.kind !== 'key' || keys === true
    // Those that still end a step are not paused after all: they work on. One whose agent is stopped already is
    // paused first, and goes on like the others. One with a key that the user said no to pauses as it was asked to.
    const kept = pausingNow().filter(({ account }) => goesOn(account))
    await Promise.all(kept.map(({ chat }) => this.#runner.keepOn(chat.id)))
    const tasks = paused()
    const { all, pausing } = this.#store.getPause()
    const worksOn = new Set(kept.map(({ chat }) => chat.id))
    const stay = Object.fromEntries(Object.entries(pausing).filter(([chatId]) => !worksOn.has(chatId)))
    const resumed: string[] = []
    const failed: Resumed['failed'] = []
    for (const { chat, turn, account } of tasks) {
      if (!goesOn(account)) continue
      const { accountId, model, effort } = turn
      try {
        this.#runner.start(
          { id: turnOf(id, chat.id), chatId: chat.id, accountId, model, effort, text: CONTINUE },
          'resume',
        )
        resumed.push(chat.id)
      } catch (error) {
        failed.push({ chatId: chat.id, title: chat.title, why: error instanceof Error ? error.message : String(error) })
      }
    }
    // Only "Resume all" ends the hold of "Pause all", as the owner decided: not the last task that goes on by itself,
    // from its chat or its menu. Until then nothing else starts, and the banner says so.
    const released = chatIds === null
    this.#store.setPause({ all: released ? null : all, pausing: stay })
    const result = { resumed, offline: false, keys: [], failed }
    this.#store.addPauseRequest(id, 'resume', result)
    // What waited for the hold goes on: what Vecdo or the Decider would have done after a turn, then all the rest.
    this.#runner.released()
    if (released && all !== null) this.#released()
    return { ...result, pause: this.state() }
  }
}
