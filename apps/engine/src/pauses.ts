import { createHash } from 'node:crypto'
import {
  type Account,
  CONTINUE,
  chosenWhilePaused,
  isPaused,
  type Params,
  type PauseLook,
  type PauseState,
  type Resumed,
  type Turn,
} from '@vecdo/protocol'
import { inPlaceOf, stoppedWithAccount } from './account-pauses.ts'
import type { Online } from './online.ts'
import type { Adapters, Runner } from './runner.ts'
import type { Store } from './store.ts'
import { maySwitch } from './vecdo-bot-rules.ts'

// Pause all, Pause selected and Resume all, as the owner decided on 2026-12-18: by hand only, never by itself when the
// internet is lost. A paused task ends its running step first (`Runner.pause`), keeps what it waited for and the messages
// its agent has not read, and gets the status `paused`, which nothing wakes: not its follow-ups, a limit that resets or a
// restart of the engine. After "Pause all" nothing else starts by itself either, like the runs of automations, until
// "Resume all" (`Store.held`). Resuming goes on with each task on the account, model and effort it had. Only "Resume
// all" does not go on with an account that was paused since: nobody chose it for this, so another login goes on.
//
// Vecdo Bot has its own button (vecdo-bot.ts): what its stop paused is left out of "Resume all" and goes on when the
// bot does. Its own chat is never resumed, because each of its turns begins anew.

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
    return this.#working(chatIds, true).map(({ id: chatId, workspaceId, title, lastTurn, lined }) => {
      const events = lastTurn && !lined ? this.#store.readTurn(lastTurn.id) : []
      const jobs = events.findLast((event) => event.type === 'jobs')
      return { chatId, workspaceId, title, jobs: jobs?.type === 'jobs' ? jobs.jobs.map((job) => job.title) : [] }
    })
  }

  /**
   * The chats whose turn runs now, also while it waits for the user. `soon`: with those that wait for their turn to go on
   * by themselves, which do not when the user pauses them.
   */
  #working(chatIds: string[] | null, soon = false) {
    const { chatId: botId } = this.#store.getBot()
    // The chat of Vecdo Bot is paused only with everything: by itself it is stopped, with its own button.
    const meant = (id: string) => !chatIds || (chatIds.includes(id) && id !== botId)
    return this.#store.listChats().filter(({ id, status, lined }) => {
      return (status === 'running' || status === 'waiting' || (soon && lined !== undefined)) && meant(id)
    })
  }

  /** Pauses tasks. The answer does not wait for their agents to end their steps: `pausing` says which still do. */
  start({ id, chatIds, except = [] }: Params<'pause.start'>): PauseState {
    // The same request again: nothing is paused again, also when tasks were resumed meanwhile.
    if (this.#store.findPauseRequest(id)) return this.state()
    const now = Date.now()
    // A task that stopped with its account, and that the user pauses before it has gone on, is theirs now. Its chat says
    // so, and that is what keeps it paused, also after a restart of the engine.
    for (const chatId of chatIds ?? []) {
      const turn = this.#store.findChat(chatId)?.lastTurn
      if (!turn || except.includes(chatId) || !stoppedWithAccount(this.#store, turn)) continue
      const text = 'You paused this task, so it does not go on with another account by itself. Press Continue to go on.'
      this.#store.append(turn, { type: 'notice', text, stays: true })
    }
    const turns = this.#working(chatIds, true).flatMap(({ id: chatId, lastTurn }) =>
      lastTurn && !except.includes(chatId) ? [lastTurn] : [],
    )
    this.#store.addPauseRequest(id, 'pause', { chatIds: turns.map(({ chatId }) => chatId) })
    this.#begin(turns, 'user', chatIds === null ? now : null)
    return this.state()
  }

  /**
   * Pauses every task that an account works on, each at a safe point, and gives their turns when all have ended as
   * `paused`: for an account that is paused at a time. Its tasks then go on with another account (`AccountPauses`), by a
   * turn that gets what the paused one waited for. `before`: only turns that began before this time. `ended` hears of
   * each that has ended. A task that the user is pausing already stays theirs.
   */
  pauseAccount(
    accountId: string,
    { before = Number.POSITIVE_INFINITY, ended = () => {} }: { before?: number; ended?: (turn: Turn) => void } = {},
  ): Promise<Turn[]> {
    const { pausing } = this.#store.getPause()
    const turns = this.#working(null).flatMap(({ id, lastTurn }) =>
      lastTurn && !(id in pausing) && lastTurn.createdAt < before && this.#runner.worksOn(lastTurn) === accountId
        ? [lastTurn]
        : [],
    )
    return Promise.all(
      this.#begin(turns, 'account', null).map(async (pausing) => {
        const turn = await pausing
        ended(turn)
        return turn
      }),
    )
  }

  /**
   * Notes which chats are pausing before anything stops, so that a turn that an end of the engine cuts off meanwhile is
   * paused and not interrupted, and lets each agent end its step. `all`: since when everything is held, with "Pause all".
   */
  #begin(turns: Turn[], by: 'user' | 'account', all: number | null): Promise<Turn>[] {
    const paused = this.#store.getPause()
    const pausing = { ...paused.pausing }
    // Those that wait for their turn to go on, looked up before anything is held: what is held leaves that line at once,
    // also when only the first of them is paused, and would look like one that nothing goes on with.
    const soon = new Set(turns.filter((turn) => this.#store.goesOnSoon(turn)).map(({ id }) => id))
    for (const { chatId } of turns) pausing[chatId] = { by, at: Date.now() }
    this.#store.setPause({ all: paused.all ?? all, pausing })
    const pause = async (turn: Turn) =>
      soon.has(turn.id) ? this.#runner.pauseAtRest(turn, by) : this.#runner.pause(turn.id, by)
    return turns.map((turn) =>
      pause(turn)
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
   * go on, which cost money: until the request says both, nothing happens. `chosen`: the user named the tasks one by one,
   * so each goes on with the account that it had, also when that one was paused since.
   */
  resume(
    params: Params<'pause.resume'>,
    { chosen = params.chatIds !== null }: { chosen?: boolean } = {},
  ): Promise<Resumed> {
    const same = this.#resuming.get(params.id)
    if (same) return same
    const resuming = this.#resume(params, chosen).finally(() => this.#resuming.delete(params.id))
    this.#resuming.set(params.id, resuming)
    return resuming
  }

  async #resume({ id, chatIds, keys, offline }: Params<'pause.resume'>, byName: boolean): Promise<Resumed> {
    const done = this.#store.findPauseRequest(id)
    if (done?.kind === 'resume') return { ...(done.result as Omit<Resumed, 'pause'>), pause: this.state() }
    const { chatId: botId } = this.#store.getBot()
    const chosen = (chatId: string) =>
      chatId !== botId && (chatIds ? chatIds.includes(chatId) : !this.#store.heldWithBot(chatId))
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
    // "Resume all" chooses no account, so it never goes on with one that was paused since: another login does, like at
    // that pause. What the user began by hand on a paused account goes on there, and so does what they resume by name.
    const moves = ({ turn, account }: { turn: Turn; account: Account }) =>
      !byName && isPaused(account) && !chosenWhilePaused(account, turn)
    const from = paused().filter((task) => moves(task) && maySwitch(this.#store, task.chat.id))
    await Promise.all(
      [...new Map(from.map(({ account }) => [account.id, account])).values()].map((a) => this.#runner.checkOthers(a)),
    )
    const tasks = paused()
    const { all, pausing } = this.#store.getPause()
    const worksOn = new Set(kept.map(({ chat }) => chat.id))
    const stay = Object.fromEntries(Object.entries(pausing).filter(([chatId]) => !worksOn.has(chatId)))
    const resumed: string[] = []
    const failed: Resumed['failed'] = []
    for (const { chat, turn, account } of tasks) {
      if (!goesOn(account)) continue
      const { model, effort } = turn
      const other = moves({ turn, account })
      const switches = maySwitch(this.#store, chat.id)
      const accountId = other ? switches && inPlaceOf(this.#store, chat.id, account, model)[0]?.id : turn.accountId
      try {
        if (!accountId) {
          const why = switches ? 'no other account can go on with it now' : 'going on with another account is off'
          throw new Error(`${account.label} is paused, and ${why}. Continue in its chat goes on with it all the same.`)
        }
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
