import { randomUUID } from 'node:crypto'
import { type Account, CONTINUE, FAMILY_NAMES, isPaused, leftNow, percentLeft, type Turn } from '@vecdo/protocol'
import type { Pauses } from './pauses.ts'
import type { Runner } from './runner.ts'
import type { Store } from './store.ts'
import { closedAtStart, goesOnWith, maySwitch, ofBot } from './vecdo-bot-rules.ts'

// What happens when the time comes at which the user pauses an account, as the owner decided on 2026-12-19: like shortly
// before its week starts again, so that the rest of this week is used and nothing of the next. Its agents stop at a safe
// point, and each task goes on with another login of the same family and the same model, by the rule of going on at a
// limit (`nextAccounts`) and only while that is on in Settings. Else it stays paused, says why in its chat, and goes on
// when the user presses Continue. Never with another family or another model, nor with an API key in the place of a login.

/**
 * How often it looks whether a time has come. It compares the clock, because a timer stands still while the computer
 * sleeps: after a sleep or a restart that went past the time, it is done at once.
 */
const TICK_MS = 5_000

export class AccountPauses {
  readonly #store: Store
  readonly #runner: Runner
  readonly #pauses: Pauses
  /** Whether a task waits for a limit now to go on with its account when that resets (`GoingOn.goesOn`). */
  readonly #waits: (chatId: string) => boolean
  readonly #tickMs: number
  #timer: NodeJS.Timeout | null = null
  /** The turns whose tasks are being moved now, so that none is moved twice. */
  readonly #moving = new Set<string>()
  #closed = false

  constructor(parts: {
    store: Store
    runner: Runner
    pauses: Pauses
    waits: (chatId: string) => boolean
    tickMs?: number | undefined
  }) {
    this.#store = parts.store
    this.#runner = parts.runner
    this.#pauses = parts.pauses
    this.#waits = parts.waits
    this.#tickMs = parts.tickMs ?? TICK_MS
  }

  /** When the engine has started: what came due meanwhile is done now, and what an end of the engine cut off goes on. */
  begin(): void {
    // A pause that the user planned before Vecdo could stop agents stops them too when it comes.
    for (const { id, pause } of this.#store.listAccounts()) {
      if (pause && pause.stop === undefined && pause.from > Date.now()) this.#store.setPauseStop(id, true)
    }
    this.#store.onChange((change) => {
      // Also at once when the user pauses it from now on, or when its week starts again earlier than it said.
      if (change.kind === 'account' && this.#isDue(change.account)) setImmediate(() => this.tick())
    })
    this.#timer = setInterval(() => this.tick(), this.#tickMs)
    this.#timer.unref()
    this.tick()
    this.move()
  }

  close(): void {
    this.#closed = true
    if (this.#timer) clearInterval(this.#timer)
  }

  #isDue(account: Account): boolean {
    return account.pause?.stop === true && account.removedAt === null && account.pause.from <= Date.now()
  }

  /** Stops the agents of the accounts whose time has come, once for each pause. */
  tick(): void {
    if (this.#closed) return
    for (const account of this.#store.listAccounts().filter((account) => this.#isDue(account))) {
      const from = account.pause?.from ?? 0
      // Over before anybody looked, like after a long sleep: nothing is stopped for it any more.
      if (isPaused(account)) {
        const waiting = this.#waitingFor(account)
        // Only what began before: what the user starts by hand on the account afterwards is their own choice. Its tasks
        // are noted as pausing before this goes on, so an end of the engine in the middle loses none of them.
        void this.#pauses.pauseAccount(account.id, { before: from, ended: () => this.move() })
        // A task that waits for a limit of the account works on nothing, but would go on with it at the reset.
        for (const turn of waiting) void this.instead(turn)
      }
      this.#store.setPauseStop(account.id, false)
    }
  }

  /** The last turns of the tasks that a limit of the account stopped, and that would go on with it when it resets. */
  #waitingFor({ id }: Account): Turn[] {
    return this.#store
      .listChats()
      .flatMap(({ id: chatId, lastTurn }) =>
        lastTurn?.status === 'failed' && this.#store.goesOnAs(lastTurn).accountId === id && this.#waits(chatId)
          ? [lastTurn]
          : [],
      )
  }

  /**
   * Goes on with the tasks that stopped because their account was paused. Not while the user holds everything, after
   * "Pause all": then "Resume all" goes on with them.
   */
  move(): void {
    if (this.#closed || this.#store.getPause().all !== null) return
    for (const { lastTurn } of this.#store.listChats()) {
      if (!lastTurn || this.#moving.has(lastTurn.id) || !this.#isOpen(lastTurn)) continue
      this.#moving.add(lastTurn.id)
      void this.#move(lastTurn)
        .catch((error) => console.error(`The task of turn ${lastTurn.id} could not go on`, error))
        .finally(() => this.#moving.delete(lastTurn.id))
    }
  }

  /**
   * Whether the task of a turn is to go on with another account: it stopped with its own, and is not archived. Never
   * Vecdo Bot, which is woken anew with a login that it may use, nor its tasks while the user has stopped it with them,
   * nor one in which they ended the work.
   */
  #isOpen(turn: Turn): boolean {
    if (this.#store.getBot().chatId === turn.chatId || this.#store.heldWithBot(turn.chatId)) return false
    if (this.#store.isAtRest(turn.chatId)) return false
    if (!stoppedWithAccount(this.#store, turn)) return false
    const { workspaceId } = this.#store.getChat(turn.chatId)
    return this.#store.getWorkspace(workspaceId).archivedAt === null
  }

  async #move(stopped: Turn): Promise<void> {
    const turn = this.#store.goesOnAs(stopped)
    const account = this.#store.getAccount(turn.accountId)
    const why = isPaused(account) ? await this.instead(turn) : this.#again(turn, account)
    if (why) this.#store.append(turn, { type: 'notice', text: why, needsYou: true, stays: true })
  }

  /** The user took the pause back before its task went on: it goes on with its own account. Gives why it did not. */
  #again(turn: Turn, account: Account): string | null {
    const { chatId, model, effort } = turn
    const closed = closedAtStart(this.#store, chatId, account)
    if (closed)
      return `${account.label} is not paused any more, but the task does not go on with it by itself, because ${closed.why}. ${closed.helps} or choose another account, then press Continue.`
    try {
      this.#runner.start({ id: randomUUID(), chatId, accountId: account.id, model, effort, text: CONTINUE }, 'moved')
      return null
    } catch (error) {
      return `Vecdo could not go on by itself: ${(error as Error).message}`
    }
  }

  /**
   * Goes on with another login in the place of the account of a turn, which the user paused: after its agent stopped for
   * the pause, or when a task would go on by itself after a restart or a reset (`GoingOn`). Gives why it did not, in the
   * words for the chat, and `null` when it did, or when something else happened there meanwhile.
   */
  async instead(stopped: Turn): Promise<string | null> {
    const turn = this.#store.goesOnAs(stopped)
    const paused = this.#store.getAccount(turn.accountId)
    const stays = `Continue goes on with ${paused.label} all the same, or choose another account.`
    if (!maySwitch(this.#store, turn.chatId))
      return `${paused.label} is paused, and Vecdo goes on with another account only when you turn that on in Settings. ${stays}`
    await this.#runner.checkOthers(paused)
    if (this.#closed || this.#store.held() || this.#store.heldWithBot(turn.chatId)) return null
    const last = this.#store.findChat(turn.chatId)?.lastTurn
    if (last?.id !== turn.id || last.status === 'running') return null
    // The user paused the task themselves meanwhile: it stays paused.
    if (last.status === 'paused' && !stoppedWithAccount(this.#store, last)) return null
    // The user chose another login for it meanwhile, which goes on in its place.
    const chosen = this.#store.goesOnAs(last)
    const account = this.#store.getAccount(chosen.accountId)
    if (account.id !== paused.id) return isPaused(account) ? this.instead(last) : this.#again(chosen, account)
    const { chatId, model, effort } = turn
    const which = ofBot(this.#store, chatId) ? ' that you ticked for Vecdo Bot' : ''
    let why = `${paused.label} is paused, and no other account of ${FAMILY_NAMES[paused.family]}${which} can go on with this model now.`
    for (const { id: accountId } of inPlaceOf(this.#store, chatId, paused, model)) {
      try {
        this.#runner.start({ id: randomUUID(), chatId, accountId, model, effort, text: CONTINUE }, 'moved')
        return null
      } catch (error) {
        why = `${paused.label} is paused, and Vecdo could not go on with another account: ${(error as Error).message}`
      }
    }
    return `${why} ${stays}`
  }
}

/**
 * Whether a turn stopped because its account was paused, and nothing in its chat says since that its task stays paused:
 * why it could not go on, or that the user paused it themselves.
 */
export function stoppedWithAccount(store: Store, { id, status }: Turn): boolean {
  if (status !== 'paused') return false
  const last = store
    .readTurn(id)
    // Not another note at the end of the turn, like of what Vecdo could not put back in git (turn-git.ts).
    .findLast((event) => event.type === 'turn.paused' || (event.type === 'notice' && event.stays === true))
  return last?.type === 'turn.paused' && last.by === 'account'
}

/**
 * The logins that can go on in a chat in the place of a paused account, the best one first: the one with the most left, divided
 * among the tasks that moved to it from that account and still work, so that many tasks do not all go to one. Those of
 * which nobody knows what is left come last.
 */
export function inPlaceOf(store: Store, chatId: string, paused: Account, model: string): Account[] {
  const moved = new Map<string, number>()
  for (const { lastTurn } of store.listChats()) {
    if (lastTurn?.status !== 'running') continue
    const [started] = store.readTurn(lastTurn.id)
    if (started?.type !== 'turn.started' || started.movedFrom !== paused.id) continue
    moved.set(lastTurn.accountId, (moved.get(lastTurn.accountId) ?? 0) + 1)
  }
  return goesOnWith(store, chatId, paused, model)
    .map((account) => ({
      account,
      known: leftNow(account, model).sure,
      share: percentLeft(account.info?.limits ?? [], model) / ((moved.get(account.id) ?? 0) + 1),
    }))
    .toSorted((a, b) => Number(b.known) - Number(a.known) || b.share - a.share)
    .map(({ account }) => account)
}
