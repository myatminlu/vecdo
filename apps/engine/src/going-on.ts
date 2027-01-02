import { randomUUID } from 'node:crypto'
import {
  type Account,
  AFTER_RESET_MS,
  type ChatEvent,
  CONTINUE,
  chosenWhilePaused,
  isPaused,
  type Params,
  RequestError,
  type Turn,
  type WorksWith,
} from '@vecdo/protocol'
import type { Crowded } from './check-queue.ts'
import { leavesKey } from './key-budget.ts'
import { LimitWait, type Wait } from './limit-wait.ts'
import { systemProgram, windowsPowerShell } from './platform.ts'
import { type ChildProcess, spawn } from './processes.ts'
import { type LineTimes, StartLine } from './start-line.ts'
import type { Store } from './store.ts'
import { closedAtStart, closedKeyIn, mayTakeOver } from './vecdo-bot-rules.ts'
import { windowsHelper } from './windows-helper.ts'

export { resetOf } from './limit-wait.ts'

// While the user is away, work goes on: a task that a limit stopped goes on with the same login when the limit resets,
// one that a shutdown cut off goes on when the engine runs again, and the computer stays awake meanwhile. Each only while
// the user has it on in Settings, and never after the user has written in the chat. With an API key only after a shutdown,
// or where the user chose it for a chat that waits, and as far as its budget: what the budget ended never goes on with that
// key by itself, also not in the next month. Nothing goes on by itself in a task that the user paused, nor anywhere after
// "Pause all", until they resume (`Store.held`).
//
// Many tasks that go on at the same time do so one after the other (`start-line.ts`), so that they do not slow the
// computer down together.
//
// Each chat that a limit stopped says in one line for which login it waits and when it goes on, or why it does not and
// what to press: always one of the two, so that nobody waits for what never comes. What it waits for is in
// `limit-wait.ts`. It is looked at again and again by the clock, because a timer knows nothing of a computer that slept, of
// a clock that was put right, or of what the user changed meanwhile: signed in again, kept less for themselves, resumed.

/** Without a time from the CLI, when it checks again whether a limit has reset. */
const RETRY_MS = 30 * 60_000
/** How often it looks at what waits. */
const TICK_MS = 30_000
/** So long after its last answer the CLI of a login that a chat waits for is asked again, in case its limit reset earlier. */
const LOOK_MS = 60 * 60_000
/** The waits while a login cannot be asked, like without the internet, as parts of `RETRY_MS`: 1 minute, 2, 4 … 30. */
const UNANSWERED = [1 / 30, 1 / 15, 2 / 15, 4 / 15, 8 / 15, 1]
/** Two times of a reset that are closer than this are the same one, which a CLI says a little otherwise each time. */
const SAME_MS = 60_000
/** How far apart tasks go on that got another login together, because each start keeps the computer busy for a while. */
export const APART_MS = 5_000
/** Whether two of these work with the same login, model and effort. */
export const isSameWork = (one: WorksWith, other: WorksWith): boolean =>
  one.accountId === other.accountId && one.model === other.model && (one.effort ?? null) === (other.effort ?? null)
/** A turn that a shutdown cut off longer ago than this is the user's to go on with, and nothing new is said of older ones. */
const RECENT_MS = 12 * 60 * 60_000
const isRecent = ({ endedAt, createdAt }: Turn) => Date.now() - (endedAt ?? createdAt) <= RECENT_MS
/** How often in a row a task goes on after a shutdown before it waits for the user, in case it brings the engine down. */
const RESTARTS = 2

/** Keeps the computer from going to sleep by itself while anything holds it. */
export interface Awake {
  hold(key: string): void
  release(key: string): void
  /** The setting may have changed. */
  refresh(): void
  close(): void
}

/** A chat that a limit stopped, and that goes on by itself. */
interface Waiting {
  limit: LimitWait
  /** What it waits for now, and what the chat has said of it last. */
  wait: Wait
  told: Wait
  /** When its login is asked again, by the clock, and the timer for exactly then. */
  asksAt: number
  timer: NodeJS.Timeout | null
  /** How often in a row that login could not be asked, and until when nobody asks it again. */
  unanswered: number
  quietUntil: number
  isAsking: boolean
}

export class GoingOn {
  readonly #store: Store
  readonly #check: (accountId: string) => Promise<Account>
  readonly #start: (params: Params<'turn.start'>, byHand: boolean) => void
  readonly #instead: (turn: Turn) => Promise<string | null>
  readonly #pause: (turn: Turn) => void
  readonly #awake: Awake
  readonly #retryMs: number
  readonly #ticking: NodeJS.Timeout
  /** Those that a limit stopped and that go on by themselves, by chat, until something begins there again. */
  readonly #waiting = new Map<string, Waiting>()
  /** Those whose time has come, one after the other. */
  readonly #line: StartLine
  /** The chats that a limit stopped a moment ago, while it finds out whether and when it goes on with them. */
  readonly #finding = new Set<string>()
  /** The engine is about to end: what waits says and starts nothing more, and waits again after that. */
  #resting = false
  #closed = false

  constructor(parts: {
    store: Store
    /** Asks the CLI what is left of an account, which uses nothing of its plan. */
    check: (accountId: string) => Promise<Account>
    /** Starts a turn in the place of the user. `byHand`: with an account that the user chose although it is paused. */
    start: (params: Params<'turn.start'>, byHand: boolean) => void
    /** Goes on with another login in the place of a paused account, or gives why not (`AccountPauses.instead`). */
    instead: (turn: Turn) => Promise<string | null>
    /** Pauses a turn of which nothing works now, as the user pauses one (`paused`). */
    pause?: ((turn: Turn) => void) | undefined
    awake: Awake
    retryMs?: number | undefined
    tickMs?: number | undefined
    /** Whether the computer is very busy, as the checks ask it, and how long tasks wait for each other. */
    line?: (LineTimes & { crowded?: Crowded | undefined }) | undefined
  }) {
    this.#store = parts.store
    this.#check = parts.check
    this.#start = parts.start
    this.#instead = parts.instead
    this.#pause = parts.pause ?? (() => {})
    this.#awake = parts.awake
    this.#retryMs = parts.retryMs ?? RETRY_MS
    this.#line = new StartLine({
      ...parts.line,
      changed: (chatId, lined) => {
        this.#store.setLined(chatId, lined)
        this.#staysAwake(chatId, lined !== null)
      },
    })
    this.#ticking = setInterval(() => this.look(), parts.tickMs ?? TICK_MS)
    this.#ticking.unref()
  }

  /**
   * When the engine has started, and again when the user resumes after "Pause all": what waited for a limit waits again,
   * and what a shutdown cut off goes on, one after the other: first where the user wrote last, however often it was cut
   * off since, and then what began last.
   */
  begin(): void {
    if (this.#closed || this.#store.held()) return
    const { goOnAtReset, goOnAfterRestart } = this.#store.getSettings()
    const cutOff: Turn[] = []
    for (const { id, lastTurn } of this.#store.listChats()) {
      // Vecdo Bot is woken anew, and what the user stopped does not go on by itself.
      if (this.#isBot(id) || this.#store.isStopped(id)) continue
      // Where that was turned off meanwhile, what a limit stopped a while ago says so.
      if (lastTurn?.status === 'failed' && (goOnAtReset || isRecent(lastTurn))) this.#waitsAgain(lastTurn)
      // Its tasks go on with it after the user has stopped it.
      if (this.#store.heldWithBot(id)) continue
      if (lastTurn?.status === 'interrupted' && goOnAfterRestart && this.#maySoon(id, lastTurn)) cutOff.push(lastTurn)
    }
    const wrote = new Map(cutOff.map(({ chatId }) => [chatId, this.#store.userWroteTo(chatId) ?? 0]))
    const inOrder = cutOff.toSorted(
      (a, b) => (wrote.get(b.chatId) ?? 0) - (wrote.get(a.chatId) ?? 0) || b.createdAt - a.createdAt,
    )
    for (const turn of inOrder) this.#lineUp(turn)
    this.look()
  }

  /**
   * What a limit stopped before this engine began, and that had not gone on yet, waits again. Not where the chat has
   * said since that it waits for the user. An engine that ended before it had found out when the limit resets finds that
   * out now, for a turn of the last hours. `byUndo`: the user took back that they had ended the work, which starts
   * nothing, so what could go on by now waits for them.
   */
  #waitsAgain(failed: Turn, byUndo = false): void {
    const { id, chatId } = failed
    if (this.#waiting.has(chatId) || this.#line.has(chatId) || this.#finding.has(chatId)) return
    const events = this.#store.readTurn(id)
    // A note may have come after it, like of what Vecdo put back in git (turn-git.ts).
    const last = events.findLast(
      (event) =>
        event.type === 'turn.waits' || event.type === 'turn.undone' || (event.type === 'notice' && event.stays),
    )
    if (last?.type === 'turn.waits') {
      const { type, ...told } = last
      const limit = new LimitWait(this.#store, failed, this.#times)
      if (byUndo && limit.stands().wait === null) this.#waitsForYou(failed, RESET_MEANWHILE, false)
      else this.#waits(failed, limit, told)
    } else if (last?.type !== 'notice' && failed.failure?.reason === 'limit' && isRecent(failed)) {
      // Nor where an older engine has said that it waits for the user.
      if (!events.some((event) => event.type === 'notice' && event.needsYou)) this.#stoppedAtLimit(failed, byUndo)
    }
  }

  /**
   * The turn of a task has come to go on by itself after a shutdown: it waits in the line for those before it. Until then
   * the user may do something else with it, and then it leaves the line: write there, pause or archive it, pause
   * everything, or turn that setting off.
   */
  #lineUp(stopped: Turn): void {
    const { id, chatId } = stopped
    this.#line.enter(chatId, {
      wanted: () => !this.#closed && this.#store.getSettings().goOnAfterRestart && this.#stillLast(stopped),
      start: () => {
        // With what the user chose for it, also while it waited here.
        this.#goOn(this.#store.goesOnAs(stopped), true)
        // Also while it still looks for another login, in the place of a paused one, with which it starts then.
        return this.#finding.has(chatId) || this.#store.findChat(chatId)?.lastTurn?.id !== id
      },
    })
  }

  /**
   * Starts something in a chat at its turn, after those that go on by themselves: for `Pauses`, which goes on with many
   * tasks at once after "Pause all", and for what Vecdo Bot and other agents start (`Runner.useLine`), see
   * `StartLine.enter`.
   */
  inTurn(chatId: string, parts: Parameters<StartLine['enter']>[1]): void {
    this.#line.enter(chatId, parts)
  }

  /** What waited for its turn does not any more, like because its turn was stopped. */
  outOfTurn(chatId: string): void {
    this.#line.leave(chatId)
  }

  /**
   * The folders of tasks are about to go, like when one is archived: meanwhile nothing goes on in them, or an agent would
   * start in a folder that is half gone. Gives what ends that: a task whose folders had to stay waits on in its place.
   */
  leaving(chatIds: string[]): () => void {
    for (const chatId of chatIds) this.#line.hold(chatId)
    return () => {
      for (const chatId of chatIds) this.#line.release(chatId)
    }
  }

  /** Whether nothing else happened in the chat of a turn since it ended, nor did the user stop the work there. */
  #isLast({ id, chatId, status }: Turn): boolean {
    const last = this.#store.findChat(chatId)?.lastTurn
    return last?.id === id && last.status === status && !this.#store.isStopped(chatId)
  }

  /** The same, and nothing holds or ended its task. */
  #stillLast(turn: Turn): boolean {
    if (!this.#isLast(turn) || this.#store.held(turn.chatId)) return false
    const { workspaceId } = this.#store.getChat(turn.chatId)
    return this.#store.findWorkspace(workspaceId)?.archivedAt === null
  }

  /** Every event the engine has stored. */
  heard({ chatId, turnId, event }: ChatEvent): void {
    if (event.type === 'turn.started') {
      // Something new happens in the chat, so nothing waits there any more.
      this.#cancel(chatId)
      this.#awake.hold(turnId)
    }
    const ended =
      event.type === 'turn.finished' ||
      event.type === 'turn.failed' ||
      event.type === 'turn.stopped' ||
      event.type === 'turn.paused'
    if (ended) this.#awake.release(turnId)
    // The user stopped or paused a task that waited for its turn: it does not go on.
    if (event.type === 'turn.stopped' || event.type === 'turn.paused') this.#cancel(chatId)
    // Nor does it do again what they have just taken back, also of an earlier turn. While it is found out until when it
    // waits, `#limited` looks at that.
    if (event.type === 'turn.undone' && this.#waiting.has(chatId)) {
      const last = this.#store.findChat(chatId)?.lastTurn
      if (last) this.#waitsForYou(last, TAKEN_BACK, false)
    }
    if (event.type === 'turn.failed' && event.reason === 'limit' && !this.#isBot(chatId)) {
      const turn = this.#store.findTurn(turnId)
      if (turn) this.#stoppedAtLimit(turn)
    }
  }

  /**
   * The user has paused these chats. Nothing works in one that waits for its limit, or of which it is found out until when
   * it does, so `Pauses` finds nothing to pause there: it is paused like any other, and goes on only when they resume it.
   */
  paused(chatIds: readonly string[]): void {
    for (const chatId of chatIds) {
      const turn = this.#store.findChat(chatId)?.lastTurn
      if (turn?.status !== 'failed' || !(this.#waiting.has(chatId) || this.#finding.has(chatId))) continue
      this.#cancel(chatId)
      this.#pause(turn)
    }
  }

  /**
   * The user ended the work in a chat (enough.ts), so it waits for nothing any more. When they take that back, it waits
   * for its limit as before, because its last line says so, but begins nothing by that.
   */
  ended(chatId: string, isEnded: boolean): void {
    if (isEnded) return void this.#cancel(chatId)
    const last = this.#store.findChat(chatId)?.lastTurn
    if (last?.status === 'failed' && !this.#closed) this.#waitsAgain(last, true)
  }

  /**
   * Whether it goes on with a chat by itself, for whoever would tell someone that the chat waits (`wakes.ts`): it has
   * planned to, also while the chat waits for its turn, it still finds out, or it does not.
   */
  goesOn(chatId: string): 'yes' | 'finding' | 'no' {
    if (this.#finding.has(chatId)) return 'finding'
    return this.#waiting.has(chatId) || this.#line.has(chatId) ? 'yes' : 'no'
  }

  /**
   * Whether the user can let a chat go on that waits, like with a new sign-in or with less kept for themselves. It goes on
   * by itself then, or when a limit resets that may be days away, so they are told of it all the same.
   */
  waitsForUser(chatId: string): boolean {
    const { waitsFor } = this.#waiting.get(chatId)?.wait ?? {}
    return waitsFor === 'signIn' || waitsFor === 'kept'
  }

  /** The chat of Vecdo Bot never goes on with an old turn: it is woken anew (vecdo-bot.ts). */
  #isBot(chatId: string): boolean {
    return this.#store.getBot().chatId === chatId
  }

  /** The settings have changed: what may not go on any more leaves the line, and the computer may sleep again. */
  refresh(): void {
    this.#line.look()
    this.#awake.refresh()
  }

  /** The engine is about to end: nothing that waits starts any more. It waits again after that. */
  rest(): void {
    this.#resting = true
    this.#line.close()
  }

  close(): void {
    this.#closed = true
    clearInterval(this.#ticking)
    this.#line.close()
    for (const chatId of [...this.#waiting.keys()]) this.#cancel(chatId)
    this.#awake.close()
  }

  get #times() {
    return { retryMs: this.#retryMs, afterMs: Math.min(AFTER_RESET_MS, this.#retryMs) }
  }

  /**
   * A limit has stopped the last turn of a chat: finds out whether and when it goes on, and the chat says so. `byUndo`: as
   * in `#waitsAgain`.
   */
  #stoppedAtLimit({ id, chatId }: Turn, byUndo = false): void {
    this.#finding.add(chatId)
    void this.#limited(id, byUndo)
      .catch((error) => console.error(`Turn ${id} cannot wait for its limit`, error))
      .finally(() => this.#finding.delete(chatId))
  }

  async #limited(turnId: string, byUndo = false): Promise<void> {
    const failed = this.#store.findTurn(turnId)
    if (!failed) return
    const first = this.#whyNot(failed)
    if (first) return this.#waitsForYou(failed, first)
    const { accountId } = this.#store.goesOnAs(failed)
    const account = await this.#check(accountId).catch(() => this.#store.getAccount(accountId))
    if (this.#closed || !this.#isLast(failed)) return
    if (this.#store.wasUndone(failed.chatId)) return this.#waitsForYou(failed, TAKEN_BACK, false)
    // Another login was chosen for it meanwhile.
    if (this.#store.goesOnAs(failed).accountId !== account.id) return this.#limited(turnId, byUndo)
    const limit = new LimitWait(this.#store, failed, this.#times)
    const why = this.#whyNot(failed, limit)
    if (why) return this.#waitsForYou(failed, why)
    const { turn: goesOn, wait } = limit.stands()
    if (byUndo && wait === null) return this.#waitsForYou(failed, RESET_MEANWHILE, false)
    // One that was chosen for it since, and has something left, need not wait for a limit.
    const told = wait ?? soonWith(goesOn.accountId)
    const paused = this.#pausedThen(told)
    if (paused) return this.#waitsForYou(failed, paused)
    this.#store.append(failed, { type: 'turn.waits', ...told })
    this.#waits(failed, limit, told)
  }

  /** Why a chat does not wait for this: the user has paused that login by then, and with one that is it never goes on. */
  #pausedThen({ accountId, until }: Wait): string | null {
    const account = this.#store.getAccount(accountId)
    if (!isPaused(account, until ?? Date.now())) return null
    return `${account.label} is paused when its limit resets, so this chat waits for you. Choose another account, or press Continue after that to go on with it all the same.`
  }

  /** Why a chat at a limit does not go on by itself at all, and what the user does then. `null`: it does. */
  #whyNot(failed: Turn, limit = new LimitWait(this.#store, failed, this.#times)): string | null {
    const { chatId, accountId, model } = this.#store.goesOnAs(failed)
    const account = this.#store.getAccount(accountId)
    const { label, kind, removedAt } = account
    const { goOnAtReset } = this.#store.getSettings()
    const others = () => mayTakeOver(this.#store, chatId, account, model).length
    const isKey = kind === 'key' && (!goOnAtReset || limit.stands().nobody === true)
    if (removedAt !== null && (isKey || (goOnAtReset && others() === 0)))
      return `${label} was removed, so this chat cannot go on with it. Choose another account, then press Continue.`
    // It costs money, and what it may spend next month is the user's to decide.
    if (isKey) {
      const closed = closedKeyIn(this.#store, chatId, account)
      return closed
        ? `This chat does not go on by itself, because ${closed.why}. ${closed.helps} or choose another account, then press Continue.`
        : `${label} is an API key, which costs money, so this chat does not go on with it by itself. Press Continue to go on with it, or choose another account.`
    }
    if (!goOnAtReset)
      return `Going on after a limit is turned off in Settings, so this chat waits for you. Press Continue when the limit of ${label} has reset, or choose another account now.`
    return limit.isHopeless() ? inVain(account) : null
  }

  /** A chat waits for `wait`, as it says, until it goes on or something else happens there. */
  #waits({ chatId }: Turn, limit: LimitWait, wait: Wait): void {
    this.#cancel(chatId)
    const waiting = { limit, wait, told: wait, asksAt: 0, timer: null, unanswered: 0, quietUntil: 0, isAsking: false }
    this.#waiting.set(chatId, waiting)
    this.#plan(chatId, waiting)
  }

  /** When its login is asked again: once it may go on, and now and then before that. */
  #plan(chatId: string, waiting: Waiting): void {
    const now = Date.now()
    const { until } = waiting.wait
    const goesOnAt = until === null ? now + this.#retryMs : until + this.#times.afterMs
    waiting.asksAt = Math.max(Math.min(goesOnAt, now + LOOK_MS), waiting.quietUntil)
    if (waiting.timer) clearTimeout(waiting.timer)
    waiting.timer = setTimeout(() => this.#look(chatId), Math.max(0, waiting.asksAt - now))
    this.#staysAwake(chatId)
  }

  #cancel(chatId: string): void {
    const timer = this.#waiting.get(chatId)?.timer
    if (timer) clearTimeout(timer)
    this.#waiting.delete(chatId)
    this.#line.leave(chatId)
    this.#staysAwake(chatId)
  }

  /** For what goes on by itself in a while the computer stays awake, not for what the user holds or has to do first. */
  #staysAwake(chatId: string, isLined = this.#line.has(chatId)): void {
    const waits = this.#waiting.get(chatId)?.wait
    const counts = isLined || (waits && waits.waitsFor !== 'signIn' && !this.#store.held(chatId))
    if (counts) this.#awake.hold(waitOf(chatId))
    else this.#awake.release(waitOf(chatId))
  }

  /**
   * Looks at all that waits for a limit, by the clock and by what is known now: whether it still is to go on, whether it
   * may already, and whether it is still so what its chat says.
   */
  look(): void {
    for (const chatId of [...this.#waiting.keys()]) {
      try {
        this.#look(chatId)
      } catch (error) {
        console.error(`The chat ${chatId}, which waits for a limit, could not be looked at`, error) // the others are
      }
    }
  }

  #look(chatId: string): void {
    const waiting = this.#waiting.get(chatId)
    if (!waiting || waiting.isAsking || this.#closed || this.#resting) return
    // In the line it is looked at once more when its turn has come.
    if (this.#finding.has(chatId) || this.#line.has(chatId)) return
    if (!this.#stillWaits(chatId, waiting)) return
    const now = Date.now()
    // None of these is farther ahead than when it was set, or the clock was put back since.
    waiting.quietUntil = Math.min(waiting.quietUntil, now + this.#retryMs)
    waiting.asksAt = Math.min(waiting.asksAt, now + LOOK_MS)
    const { wait } = waiting.limit.stands(now)
    if (wait && now < waiting.asksAt) {
      this.#says(chatId, waiting, wait)
      return
    }
    if (now < waiting.quietUntil) return
    waiting.isAsking = true
    void this.#ask(chatId, waiting)
      .catch((error) => console.error(`The chat ${chatId} could not go on after its limit`, error))
      .finally(() => {
        waiting.isAsking = false
      })
  }

  /**
   * Whether a chat that waits is still to go on by itself, and not held now. Where something else happened there it waits
   * no more, and where the user has ended that, the chat says so and what to press.
   */
  #stillWaits(chatId: string, { limit }: Waiting): boolean {
    const chat = this.#store.findChat(chatId)
    const turn = chat?.lastTurn
    const task = chat && this.#store.findWorkspace(chat.workspaceId)
    if (!task || turn?.id !== limit.turnId || turn.status !== 'failed') {
      this.#cancel(chatId)
      return false
    }
    if (task.archivedAt !== null) {
      this.#waitsForYou(turn, `This task was archived ${WHILE_IT_WAITED}`, false)
      return false
    }
    const why = this.#whyNot(turn, limit)
    if (why) {
      this.#waitsForYou(turn, why)
      return false
    }
    this.#staysAwake(chatId)
    return !this.#store.held(chatId)
  }

  /** The chat says what it waits for now, when that is something else than it said. Gives whether it does wait for it. */
  #says(chatId: string, waiting: Waiting, wait: Wait): boolean {
    const turn = this.#store.findTurn(waiting.limit.turnId)
    const paused = this.#pausedThen(wait)
    if (!turn || paused) {
      if (turn && paused) this.#waitsForYou(turn, paused)
      return false
    }
    waiting.wait = wait
    if (isSameWait(waiting.told, wait)) return true
    waiting.told = wait
    this.#store.append(turn, { type: 'turn.waits', ...wait })
    this.#plan(chatId, waiting)
    return true
  }

  /** Asks the login for which a chat waits what it has left now. Then the chat goes on at its turn, or waits on. */
  async #ask(chatId: string, waiting: Waiting): Promise<void> {
    const { limit } = waiting
    const asked = new Set<string>()
    for (;;) {
      const { accountId } = limit.stands().turn
      // Of a key the engine counts itself what it has spent.
      const isKnown = asked.has(accountId) || this.#store.getAccount(accountId).kind === 'key'
      const checked = isKnown ? undefined : await this.#check(accountId).catch(() => null)
      if (this.#closed || this.#resting || this.#waiting.get(chatId) !== waiting) return
      const now = Date.now()
      if (checked === null) {
        // Like without the internet, or while its CLI is updated: soon again, and then more seldom.
        const part = UNANSWERED[Math.min(waiting.unanswered++, UNANSWERED.length - 1)] ?? 1
        waiting.quietUntil = now + part * this.#retryMs
        return this.#plan(chatId, waiting)
      }
      if (checked) {
        asked.add(accountId)
        limit.asked(checked, now)
        continue // with what it said, another login may be the one that goes on first
      }
      waiting.unanswered = 0
      // Never faster than every few seconds, whatever a CLI says.
      waiting.quietUntil = now + this.#retryMs / 600
      if (!this.#stillWaits(chatId, waiting)) return
      const { wait } = limit.stands(now)
      if (wait) {
        if (this.#says(chatId, waiting, wait)) this.#plan(chatId, waiting)
        return
      }
      // The limit of a login resets for all that wait for it at once.
      return this.#afterLimit(chatId, waiting)
    }
  }

  /** The limit has reset: the chat goes on at its turn in the line. */
  #afterLimit(chatId: string, waiting: Waiting): void {
    const { limit } = waiting
    const failed = this.#store.findTurn(limit.turnId)
    if (!failed) return
    this.#line.enter(chatId, {
      wanted: () => !this.#closed && this.#store.getSettings().goOnAtReset && this.#stillLast(failed),
      start: () => {
        // It looks again whether it may: others that waited for the same went on before it, also with the same key.
        if (!this.#stillWaits(chatId, waiting)) return false
        const { turn, wait } = limit.stands()
        if (wait) {
          if (this.#says(chatId, waiting, wait)) this.#plan(chatId, waiting)
          return false
        }
        // One of them was refused a moment ago: what its login says now counts for this one too.
        if (this.#isFindingOut(turn.accountId)) {
          waiting.quietUntil = Date.now() + this.#retryMs / 600
          this.#plan(chatId, waiting)
          return false
        }
        this.#goOn(turn)
        // Also while it still looks for another login, in the place of a paused one, with which it starts then.
        return this.#finding.has(chatId) || !this.#isLast(failed)
      },
    })
  }

  /** Whether a limit has just stopped another chat with this login, whose CLI is asked now until when. */
  #isFindingOut(accountId: string): boolean {
    return [...this.#finding].some((chatId) => {
      const turn = this.#store.findChat(chatId)?.lastTurn
      return turn?.failure?.reason === 'limit' && turn.accountId === accountId
    })
  }

  /**
   * The user chose with what tasks go on that may wait for a limit (vecdo-bot-switch.ts). Those that do wait go on with
   * it soon, not when the login before it resets, each at its turn. Those in the line already take it when theirs comes.
   */
  chosen(chatIds: string[]): void {
    for (const chatId of chatIds) {
      const waiting = this.#waiting.get(chatId)
      if (!waiting || this.#line.has(chatId)) continue
      waiting.limit.chosen()
      if (!this.#stillWaits(chatId, waiting)) continue
      // Taken back to one that is still at its limit, it waits for that again.
      const { turn, wait } = waiting.limit.stands()
      if (this.#says(chatId, waiting, wait ?? soonWith(turn.accountId))) this.#plan(chatId, waiting)
    }
  }

  /**
   * Whether a turn that a shutdown cut off goes on: it was a moment ago, and that does not keep happening. Only turns
   * count, so a task that was still waiting for its turn when the engine ended again has not gone on, and loses no try.
   */
  #maySoon(chatId: string, stopped: Turn): boolean {
    const turn = this.#store.goesOnAs(stopped)
    if (!isRecent(turn)) return false
    const account = this.#store.listAccounts().find(({ id }) => id === turn.accountId)
    if (!account) return false
    const closed = closedAtStart(this.#store, chatId, account)
    if (closed) {
      const text = `The task was cut off, and it does not go on by itself, because ${closed.why}. ${closed.helps} or choose another account, then press Continue.`
      this.#waitsForYou(turn, text)
      return false
    }
    const { workspaceId } = this.#store.getChat(chatId)
    const turns = this.#store.listTurns(workspaceId).filter((other) => other.chatId === chatId)
    const cutOff =
      turns.length - 1 - turns.findLastIndex((other) => other.status !== 'interrupted' || !this.#byVecdo(other))
    if (cutOff >= RESTARTS) {
      const text = `The task was cut off ${cutOff} times in a row after it went on by itself, so it waits for you now.`
      this.#waitsForYou(turn, text)
      return false
    }
    return true
  }

  #byVecdo(turn: Turn): boolean {
    const [started] = this.#store.readTurn(turn.id)
    return started?.type === 'turn.started' && started.byVecdo === true
  }

  /**
   * With the login, model and effort of the turn, like the user's "Continue", or with another login when the user paused
   * that one meanwhile. When that cannot start, like with a login that is someone else now, the chat says why, so that
   * the user is not left waiting. `same`: it only goes on with what was cut off, so also with an account that the user
   * chose by hand although it is paused.
   */
  #goOn(turn: Turn, same = false): void {
    const { chatId, accountId, model, effort } = turn
    const account = this.#store.getAccount(accountId)
    const byHand = same && chosenWhilePaused(account, turn)
    if (isPaused(account) && !byHand) {
      this.#finding.add(chatId)
      void this.#instead(turn)
        .then((why) => why && !this.#closed && this.#waitsForYou(turn, why))
        .catch((error) => console.error(`Vecdo could not go on in ${chatId}`, error))
        .finally(() => this.#finding.delete(chatId))
      return
    }
    const before = this.#store.goesOnAs(this.#store.findTurn(turn.id) ?? turn).accountId
    const id = randomUUID()
    try {
      this.#start({ id, chatId, accountId, model, effort, text: CONTINUE }, byHand)
    } catch (error) {
      console.error(`Vecdo could not go on in ${chatId}`, error)
      // What passes by itself, like an update of its CLI: it waits on and tries again soon.
      const waiting = this.#waiting.get(chatId)
      if (waiting && error instanceof RequestError && error.code === 'busy') {
        waiting.quietUntil = Date.now() + this.#retryMs / 30
        this.#plan(chatId, waiting)
        return
      }
      const text = `Vecdo could not go on by itself: ${error instanceof Error ? error.message : String(error)}`
      this.#waitsForYou(turn, text)
      return
    }
    // The user let Vecdo go on with another account, and here one had something left before the one that worked last, or
    // that one is not to be used any more.
    if (before !== accountId) {
      const text = insteadOf(this.#store.getAccount(before), account)
      this.#store.append({ id, chatId, accountId }, { type: 'notice', text })
    }
  }

  /**
   * Says once that the task waits for the user, who has to go on with it, and why. After a limit nothing but the user
   * brings it back then (`stays`). `needsYou`: the chat shows it open, never folded, because it asks them to act, but not
   * where they have just ended the wait themselves.
   */
  #waitsForYou(turn: Turn, text: string, needsYou = true): void {
    this.#cancel(turn.chatId)
    const stays = turn.status === 'failed'
    const last = this.#store.readTurn(turn.id).at(-1)
    // Not a note that asks nothing of the user, like of what Vecdo put back in git after the turn (turn-git.ts).
    if (last?.type === 'notice' && last.needsYou && (last.stays || !stays)) return
    const event = { type: 'notice' as const, text, ...(needsYou ? { needsYou } : {}), ...(stays ? { stays } : {}) }
    this.#store.append(turn, event as Extract<ChatEvent['event'], { type: 'notice' }>)
  }
}

/** The end of why a chat waits for the user after something that they did while it waited for its limit. */
const WHILE_IT_WAITED = 'while it waited for its limit, so it does not go on by itself. Press Continue to go on.'
const TAKEN_BACK = `You took back what it changed ${WHILE_IT_WAITED}`
/** The same after an Undo of theirs, which starts nothing. */
const RESET_MEANWHILE =
  'Its limit reset while you had ended the work here, so this chat waits for you. Press Continue to go on.'

/** Why a chat waits for the user after a limit that does not reset. */
const inVain = ({ label }: Account) =>
  `${label} has been at its limit for more than a week, also when that should have reset, so this chat waits for you now. Choose another account, or press Continue to try again.`

/** Why a chat goes on with another account than the one that worked there last. */
function insteadOf(last: Account, account: Account): string {
  const { label } = account
  const gone = last.removedAt !== null ? 'was removed' : isPaused(last) ? 'is paused' : null
  if (gone) return `${last.label} ${gone}, so this chat goes on with ${label}.`
  return last.kind === 'key'
    ? leavesKey(last, account)
    : `${label} has something left before ${last.label}, so this chat goes on with it.`
}

/** A chat waits for no limit: the user chose an account for it that has something left. */
const soonWith = (accountId: string): Wait => ({ accountId, until: Date.now(), waitsFor: 'soon' })

const isSameWait = (one: Wait, other: Wait): boolean =>
  one.accountId === other.accountId &&
  one.waitsFor === other.waitsFor &&
  (one.until === null || other.until === null
    ? one.until === other.until
    : Math.abs(one.until - other.until) <= SAME_MS)

const waitOf = (chatId: string) => `wait:${chatId}`

/**
 * Whether a turn is only Vecdo going on with the turn `before`, like after a restart: the same work, right after it in the
 * chat. Not when it brings anything new, like news of other tasks or a step that the user let it do, nor when somebody
 * wrote in between.
 */
export function goesOnFrom(store: Store, turn: Turn, before: string): boolean {
  const [started] = store.readTurn(turn.id)
  if (started?.type !== 'turn.started' || !started.byVecdo || started.text !== CONTINUE) return false
  if (started.letDo || started.woke || started.news) return false
  const { workspaceId } = store.getChat(turn.chatId)
  const turns = store.listTurns(workspaceId).filter(({ chatId }) => chatId === turn.chatId)
  return turns[turns.findIndex(({ id }) => id === turn.id) - 1]?.id === before
}

/**
 * Keeps the computer awake with the program of its system while anything holds it and the user wants it: caffeinate on
 * macOS, which ends with the engine, systemd-inhibit on Linux, and PowerShell on Windows, which tells Windows that the
 * system is needed until the engine ends. Without such a program it does nothing.
 */
export function systemAwake(wanted: () => boolean): Awake {
  const holders = new Set<string>()
  let child: ChildProcess | null = null
  const command =
    process.platform === 'darwin'
      ? ['/usr/bin/caffeinate', '-i', '-s', '-w', String(process.pid)]
      : process.platform === 'linux'
        ? [
            systemProgram('systemd-inhibit'),
            '--what=idle:sleep',
            '--who=Vecdo',
            '--why=Agents work',
            systemProgram('tail'),
            `--pid=${process.pid}`,
            '-f',
            '/dev/null',
          ]
        : process.platform === 'win32'
          ? awakeOnWindows()
          : null
  const update = () => {
    const awake = holders.size > 0 && wanted()
    if (awake && !child && command) {
      const [program = '', ...args] = command
      const started = spawn(program, args, { stdio: 'ignore', windowsHide: true })
      started.on('error', () => {}) // not on this computer
      started.on('exit', () => {
        if (child === started) child = null
      })
      child = started
    }
    if (!awake && child) {
      child.kill()
      child = null
    }
  }
  return {
    hold(key) {
      holders.add(key)
      update()
    },
    release(key) {
      holders.delete(key)
      update()
    },
    refresh: update,
    close() {
      holders.clear()
      update()
    },
  }
}

/**
 * What keeps Windows awake until the engine ends it or ends itself: the helper, or else PowerShell, which says
 * ES_SYSTEM_REQUIRED with ES_CONTINUOUS again every half minute while the engine runs.
 */
function awakeOnWindows(): string[] {
  const helper = windowsHelper()
  if (helper) return [helper, 'awake']
  return [windowsPowerShell(), '-NoProfile', '-NonInteractive', '-EncodedCommand', awakePowerShell(process.pid)]
}

/** The PowerShell for `awakeOnWindows`, encoded, so that no quotes are in the way. */
function awakePowerShell(pid: number): string {
  const script = [
    '$power = Add-Type -Name Power -Namespace Vecdo -PassThru -MemberDefinition \'[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);\'',
    `$engine = Get-Process -Id ${pid} -ErrorAction SilentlyContinue`,
    'while ($engine -and -not $engine.HasExited) { [void]$power::SetThreadExecutionState([uint32]2147483649); Start-Sleep -Seconds 30 }',
  ].join('\n')
  return Buffer.from(script, 'utf16le').toString('base64')
}
