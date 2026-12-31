import { createHash } from 'node:crypto'
import {
  type Account,
  CONTINUE,
  chosenWhilePaused,
  isPaused,
  leftNow,
  PAUSED_BY_ITSELF,
  type Params,
  type PauseLook,
  type PauseState,
  RESUME_BOT,
  type Resumed,
  type Turn,
} from '@vecdo/protocol'
import { inPlaceOf, stoppedWithAccount } from './account-pauses.ts'
import type { SaidEnough } from './enough.ts'
import { resetOf } from './going-on.ts'
import { isOwnQuestion, STILL_THERE } from './instructions.ts'
import { leavesKey } from './key-budget.ts'
import type { Online } from './online.ts'
import type { Adapters, Runner } from './runner.ts'
import type { Store } from './store.ts'
import { closedKeyIn, goesOnWith, loginFirst, maySwitch } from './vecdo-bot-rules.ts'

// Pause all, Pause selected and Resume all, as the owner decided on 2026-12-18: by hand only, never by itself when the
// internet is lost. A paused task ends its running step first (`Runner.pause`), keeps what it waited for and the messages
// its agent has not read, and gets the status `paused`, which nothing wakes: not its follow-ups, a limit that resets or a
// restart of the engine. After "Pause all" nothing else starts by itself either, like the runs of automations, until
// "Resume all" (`Store.held`). Resuming goes on with each task on the account, model and effort it had. Only "Resume
// all" does not go on with an account that was paused since: nobody chose it for this, so another login goes on.
//
// What the user paused or stopped by itself goes on only by its name, as they asked on 2026-12-31 (enough.ts): "Resume
// all" ends "Pause all" and leaves those, and says which.
//
// Vecdo Bot has its own button (vecdo-bot.ts): what its stop paused is left out of "Resume all" and goes on when the
// bot does. Its own chat is never resumed, because each of its turns begins anew.
//
// The newer press counts: what the user pauses while a resume is at work stays paused, and a new "Pause all" is not ended
// by it. And one task holds up no other: each goes on as soon as it can, so an agent that does not end keeps only its own.

/** The id of the turn that a request to resume starts in a chat: the same request starts the same turn, so only once. */
function turnOf(requestId: string, chatId: string): string {
  const hex = createHash('sha256').update(`${requestId}:${chatId}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/** A press of the user on Pause: the how manieth since the engine began, and when. */
interface Press {
  n: number
  at: number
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
  /** The user paused these chats by themselves, also where nothing works now. */
  #paused: (chatIds: readonly string[]) => void = () => {}
  /** Keeps what they paused by itself, until they let that one go on. */
  #enough: Pick<SaidEnough, 'paused' | 'resumed'> | null = null
  #presses = 0
  /** The last "Pause all", without the chats that the user left out, and the last press for each chat by itself. */
  #pressedAll: (Press & { except: readonly string[] }) | null = null
  readonly #pressed = new Map<string, Press>()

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

  /** The same hears of each chat that the user pauses by itself, because one that waits for a limit works on nothing. */
  onPaused(paused: (chatIds: readonly string[]) => void): void {
    this.#paused = paused
  }

  useEnough(enough: Pick<SaidEnough, 'paused' | 'resumed'>): void {
    this.#enough = enough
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

  /**
   * Pauses tasks. The answer does not wait for their agents to end their steps: `pausing` says which still do. `withBot`:
   * the user stopped Vecdo Bot, which leads them, and named none of them.
   */
  start({ id, chatIds, except = [] }: Params<'pause.start'>, withBot = false): PauseState {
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
    const press = { n: ++this.#presses, at: now }
    if (chatIds === null) this.#pressedAll = { ...press, except }
    // Also one that does not work now: a resume that is about to start it leaves it.
    const meant = (chatIds ?? []).filter((chatId) => !except.includes(chatId))
    for (const chatId of meant) this.#pressed.set(chatId, press)
    // Before anything ends, so that the chat says how it is from its first event on.
    if (!withBot) this.#enough?.paused(meant)
    this.#begin(turns, 'user', chatIds === null ? now : null)
    this.#paused(meant)
    return this.state()
  }

  /** The last press of the user that paused this chat, by itself or with everything, since the engine began. */
  #pressOf(chatId: string): Press | null {
    const all = this.#pressedAll?.except.includes(chatId) ? null : this.#pressedAll
    const own = this.#pressed.get(chatId)
    return !own || (all && all.n > own.n) ? all : own
  }

  /** When the user paused this chat, or everything with `null`, as far as Vecdo knows it. */
  pausedAt(chatId: string | null): number | null {
    if (chatId === null) return Math.max(this.#store.getPause().all ?? 0, this.#pressedAll?.at ?? 0) || null
    const turn = this.#store.findChat(chatId)?.lastTurn
    return this.#pressOf(chatId)?.at ?? (turn?.status === 'paused' ? turn.endedAt : null)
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
    if (!(chatId in this.#store.getPause().pausing)) return
    this.#notPausing(chatId)
    // A turn that ended by itself before its agent could be paused: what was to follow it is not held any more.
    this.#runner.released()
  }

  /**
   * Goes on with paused tasks. It looks first whether the internet is there, and asks once before tasks go on with an API
   * key that has no budget for a month, which cost money: until the request says both, nothing happens. `chosen`: the
   * user named the tasks one by one, so each goes on with the account that it had, also when that one was paused since.
   * `byHand`: and pressed it themselves, not Vecdo Bot in their place, so also with an API key that they did not tick.
   */
  resume(
    params: Params<'pause.resume'>,
    { chosen = params.chatIds !== null, byHand = chosen }: { chosen?: boolean; byHand?: boolean } = {},
  ): Promise<Resumed> {
    const same = this.#resuming.get(params.id)
    if (same) return same
    const resuming = this.#resume(params, chosen, byHand).finally(() => this.#resuming.delete(params.id))
    this.#resuming.set(params.id, resuming)
    return resuming
  }

  async #resume(
    { id, chatIds, keys, offline }: Params<'pause.resume'>,
    byName: boolean,
    byHand: boolean,
  ): Promise<Resumed> {
    const done = this.#store.findPauseRequest(id)
    if (done?.kind === 'resume') return { ...(done.result as Omit<Resumed, 'pause'>), pause: this.state() }
    const began = this.#presses
    const { chatId: botId } = this.#store.getBot()
    // What they paused or stopped by itself goes on only by its name, too, and so not with Vecdo Bot.
    const isOwn = (chatId: string) => !byName && this.#store.isStopped(chatId)
    const isLeft = (chatId: string) => this.#store.heldWithBot(chatId)
    const chosen = (chatId: string) =>
      chatId !== botId && !isOwn(chatId) && (chatIds ? chatIds.includes(chatId) : !isLeft(chatId))
    const paused = () =>
      this.#store.listChats().flatMap((chat) => {
        const turn = chat.lastTurn && this.#store.goesOnAs(chat.lastTurn)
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
          const turn = chat?.lastTurn && this.#store.goesOnAs(chat.lastTurn)
          if (!chat || turn?.status !== 'running') return []
          return [{ chat, turn, account: this.#store.getAccount(turn.accountId) }]
        })
    const before = [...paused(), ...pausingNow()]
    if (!offline && before.length > 0) {
      const hosts = [...new Set(before.map(({ account }) => this.#adapters[account.family].reaches ?? null))]
      const reached = await Promise.all(hosts.map((host) => this.#online(host).catch(() => true)))
      if (reached.includes(false)) return { ...nothing, offline: true, pause: this.state() }
    }
    const asksForMoney = ({ kind, budget }: Account) => kind === 'key' && budget === null
    const withKey = before.filter(({ account }) => asksForMoney(account))
    if (withKey.length > 0 && keys === undefined) {
      const asked = withKey.map(({ chat, account }) => ({ chatId: chat.id, title: chat.title, account: account.label }))
      return { ...nothing, keys: asked, pause: this.state() }
    }
    const result = { resumed: [], workOn: [], waits: [], offline: false, keys: [], failed: [] } satisfies Omit<
      Resumed,
      'pause'
    >
    const each: Each = { id, began, all: chatIds === null, byName, byHand, result, looked: new Map() }
    // Only what the user said yes to costs money.
    const tasks = [...paused(), ...pausingNow()].filter(({ account }) => !asksForMoney(account) || keys === true)
    // Each up to where it has to wait for something: whatever waits for nothing has gone on when this has them all.
    const going = tasks.map(({ chat }) => this.#goOn(chat.id, each))
    if (chatIds === null) this.#leaveToBot(result.failed)
    if (!byName) this.#leaveToThem(chatIds, result.failed)
    // Only "Resume all" ends the hold of "Pause all", as the owner decided: not the last task that goes on by itself,
    // from its chat or its menu. Until then nothing else starts, and the banner says so. It does not wait for a task
    // that cannot go on yet, and does not end a "Pause all" that came after it.
    const { all, pausing } = this.#store.getPause()
    const released = chatIds === null && all !== null && (this.#pressedAll?.n ?? 0) <= began
    if (released) this.#store.setPause({ all: null, pausing })
    // What waited for the hold goes on: what Vecdo or the Decider would have done after a turn, then all the rest.
    this.#runner.released()
    if (released) this.#released()
    await Promise.all(going)
    this.#store.addPauseRequest(id, 'resume', result)
    return { ...result, pause: this.state() }
  }

  /**
   * Goes on with one task, and notes what became of it. It waits only for its own agent, when that was stopped already
   * and ends, and for what its other logins have left. Between its last look at the task and its start nothing waits.
   */
  async #goOn(chatId: string, { id, began, all, byName, byHand, result, looked }: Each): Promise<void> {
    const title = this.#store.findChat(chatId)?.title ?? ''
    const stays = (reason: Failed['reason'], why: string, until: number | null = null) =>
      void result.failed.push({ chatId, title, reason, why, ...(until === null ? {} : { until }) })
    // The newer press counts, also for a task that still ends its step. So this comes before any pause is taken back, and
    // once more after what is waited for here.
    const isPausedSince = () => (this.#pressOf(chatId)?.n ?? 0) > began
    if (isPausedSince()) return stays('again', PAUSED_SINCE)
    if (byName) this.#enough?.resumed(chatId)
    // One that still ends a step is not paused after all: it works on. One whose agent is stopped already is paused
    // first, and goes on like the others.
    if (chatId in this.#store.getPause().pausing) {
      if (await this.#runner.keepOn(chatId)) {
        this.#notPausing(chatId)
        result.workOn.push(chatId)
        return
      }
      this.#notPausing(chatId)
    }
    // "Resume all" chooses no account, so it never goes on with one that was paused since: another login does, like at
    // that pause. What the user began by hand on a paused account goes on there, and so does what they resume by name.
    // The same holds for an API key that is not ticked for its task, or whose budget is used up: by name a small step may
    // still fit. Of those without a budget they were asked.
    const closedIn = (account: Account, turn: Turn): { why: string; helps: string } | null => {
      if (!byName && isPaused(account) && !chosenWhilePaused(account, turn))
        return { why: `${account.label} is paused`, helps: 'Continue in its chat goes on with it all the same.' }
      const closed = byHand || account.budget === null ? null : closedKeyIn(this.#store, chatId, account)
      return closed && { why: firstUpper(closed.why), helps: `${closed.helps}, or choose another account.` }
    }
    // With what was chosen for it since, which counts more than what worked there last.
    const goesOnAs = (turn: Turn | null | undefined) => turn && this.#store.goesOnAs(turn)
    // And an API key that nobody chose for it is left for a login that has something again, as at every start.
    const loginFor = (account: Account, { model }: Turn) =>
      byHand ? undefined : loginFirst(this.#store, chatId, account, model)
    const first = goesOnAs(this.#store.findChat(chatId)?.lastTurn)
    const account = first && this.#store.getAccount(first.accountId)
    if (account && (closedIn(account, first) || loginFor(account, first)) && maySwitch(this.#store, chatId)) {
      const looking = looked.get(account.id) ?? this.#runner.checkOthers(account)
      looked.set(account.id, looking)
      await looking
    }
    const chat = this.#store.findChat(chatId)
    const turn = goesOnAs(chat?.lastTurn)
    // Something else happened there meanwhile, like a message of the user.
    if (!chat || !turn || chat.status !== 'paused') return
    if (isPausedSince()) return stays('again', PAUSED_SINCE)
    if (all && this.#store.heldWithBot(chatId)) return stays('bot', WITH_BOT)
    if (this.#runner.hangs(chatId)) return stays('hangs', STILL_THERE)
    const own = this.#store.getAccount(turn.accountId)
    const { model, effort } = turn
    const login = loginFor(own, turn)
    let next = login ?? own
    const closed = closedIn(own, turn)
    if (closed && !login) {
      const switches = maySwitch(this.#store, chatId)
      const other = switches ? inPlaceOf(this.#store, chatId, own, model)[0] : undefined
      if (!other) {
        const why = switches ? 'no other account can go on with it now' : 'going on with another account is off'
        return stays('login', `${closed.why}, and ${why}. ${closed.helps}`, own.pause?.until ?? null)
      }
      next = other
    }
    const waits = this.#waitsFor(chatId, next.id, model)
    const params = { id: turnOf(id, chatId), chatId, accountId: next.id, model, effort, text: CONTINUE }
    try {
      // What nobody pressed for this task asks before each run whether its key is ticked, also when that changes meanwhile.
      this.#runner.start(params, 'resume', '', [], null, true, null, [], byHand)
    } catch (error) {
      stays(own.removedAt ? 'login' : 'other', error instanceof Error ? error.message : String(error))
      return
    }
    result.resumed.push(chatId)
    if (waits) result.waits.push({ chatId, title, ...waits })
    // Of a paused account the turn says so itself.
    if (next.id !== own.id && own.kind === 'key' && !isPaused(own))
      this.#runner.notice(params.id, login ? leavesKey(own, next) : `${closed?.why}, so ${next.label} goes on.`)
  }

  /**
   * What a task that goes on waits for before it works, as far as Vecdo knows it: for the reset of the limit of its
   * login, when no other one takes it over, or for the user, whom it asks again what it had asked before the pause.
   */
  #waitsFor(chatId: string, accountId: string, model: string): Pick<Waits, 'reason' | 'why' | 'until'> | null {
    const account = this.#store.getAccount(accountId)
    const { left, sure } = leftNow(account, model)
    if (account.kind === 'login' && sure && left === 0 && !goesOnWith(this.#store, chatId, account, model)[0]) {
      return { reason: 'limit', why: `${account.label} is at its limit`, until: resetOf(account, model) }
    }
    const asked = this.#store.heldDecisions(chatId).some(({ title }) => !isOwnQuestion(title))
    return asked && !this.#store.withoutAsking(chatId) ? { reason: 'card', why: 'It waits for your answer' } : null
  }

  /** Names the paused tasks that "Resume all" leaves to Vecdo Bot, which the user stopped with them. */
  #leaveToBot(failed: Failed[]): void {
    const { chatId: botId } = this.#store.getBot()
    for (const { id: chatId, title, status } of this.#store.listChats()) {
      if (chatId === botId || status !== 'paused' || !this.#store.heldWithBot(chatId)) continue
      failed.push({ chatId, title, reason: 'bot', why: WITH_BOT })
    }
  }

  /**
   * Names those that the user paused or stopped by themselves, which only their names let go on (enough.ts), also while
   * the agent of one still ends its step. After "Resume all" nothing is said of what they are done with for good since.
   */
  #leaveToThem(chatIds: readonly string[] | null, failed: Failed[]): void {
    const { chatId: botId } = this.#store.getBot()
    const { pausing } = this.#store.getPause()
    for (const { id: chatId, title, status } of this.#store.listChats()) {
      const rests = status === 'paused' || chatId in pausing
      if (chatId === botId || !rests || (chatIds ? !chatIds.includes(chatId) : this.#store.isAtRest(chatId))) continue
      // Of what waits for Vecdo Bot too, that is said.
      if (this.#store.isStopped(chatId) && !failed.some((one) => one.chatId === chatId))
        failed.push({ chatId, title, reason: 'own', why: PAUSED_BY_ITSELF })
    }
  }

  /** A chat is not pausing any more, whatever its turn does now. */
  #notPausing(chatId: string): void {
    const { all, pausing } = this.#store.getPause()
    if (!(chatId in pausing)) return
    const { [chatId]: _, ...others } = pausing
    this.#store.setPause({ all, pausing: others })
  }
}

type Failed = Resumed['failed'][number]
type Waits = NonNullable<Resumed['waits']>[number]

/** One request to resume, for each of its tasks. */
interface Each {
  id: string
  /** The last press on Pause when it came: what the user pauses after it stays paused. */
  began: number
  /** It is "Resume all". */
  all: boolean
  /** The user named the tasks one by one, so each goes on with the account that it had. `byHand`: and did it themselves. */
  byName: boolean
  byHand: boolean
  result: { resumed: string[]; workOn: string[]; waits: Waits[]; failed: Failed[] }
  /** The accounts whose other logins were asked for what they have left, each once. */
  looked: Map<string, Promise<void>>
}

const firstUpper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** Why a task stays that the user paused after they asked for this, whether it was paused before or worked. */
const PAUSED_SINCE = 'You paused it meanwhile.'
/** Why "Resume all" leaves a task to Vecdo Bot. */
const WITH_BOT = `You stopped Vecdo Bot, which leads it. It goes on with "${RESUME_BOT}".`
