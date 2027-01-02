import {
  type Account,
  type ChatEvent,
  carefulLeft,
  isPaused,
  type LimitWindow,
  leftNow,
  percentLeft,
  type Turn,
  tightestLimit,
} from '@vecdo/protocol'
import type { Store } from './store.ts'
import { isFull, keptFrom, mayTakeOver, staysOnKey } from './vecdo-bot-rules.ts'
import { isOfAgent } from './wakes.ts'

// What a chat waits for that a limit stopped, and with which login it goes on first. It only reads what the CLIs said of
// the logins and what the user set: `GoingOn` asks the CLIs, tells the chat and starts it.
//
// What could go wrong with that, and what stands against it here:
// - Its CLI says that a login has something left, while the provider has just refused it. So a refusal counts until that
//   limit resets, or until its CLI was asked again after a while, whatever it says of what is left.
// - The limit resets earlier than it said. A login that has clearly more left than when it refused goes on at once.
// - A reset that is always a moment away, or lies in the past. Each start that is refused at once waits longer before the
//   next one, and so does each reset that did not come when it was said. After more than a week of that nothing goes on by
//   itself any more, and the chat says so.
// - One login that is waited for in vain holds up another one, whose limit resets meanwhile. So each waits by itself.
// - Of several logins that may go on, the one is waited for that worked last, although another one resets first.
// - The user pauses a login while a chat waits for it. It never goes on by itself with that one, so it waits for another.
// - The budget of an API key ended it. What that may spend more is the user's, also in the next month or with a larger
//   budget, so it waits for a login that may take its place, and never for the key. Only a key that they chose for the chat
//   since goes on there, as far as its budget.

const MINUTE_MS = 60_000
const DAY_MS = 24 * 60 * MINUTE_MS
/** So many percent more than when it refused say that the limit of a login has reset, earlier than its CLI had said. */
const MORE_LEFT = 20
/** With less than this another login is not begun on: it would be at its limit at once. */
const WORTH_IT = 5
/** From so much used on, the limit of a login that refused is the one that is full, also when its CLI rounds it down. */
const NEARLY_ALL = 99
/** No limit lasts longer than a month, so what is said to reset later than this is a mistake. */
const FARTHEST_MS = 35 * DAY_MS
/**
 * How long a login waits after so many times in a row that it refused at once, or that its reset did not come when it was
 * said, as parts of the time after which a CLI is asked again: 5 minutes, 15, 30, an hour, 2, 4, and from then on 6 hours.
 */
const IN_VAIN = [1 / 6, 1 / 2, 1, 2, 4, 8, 12]
/** After so many of these, and so long, it is no limit that resets. */
const HOPELESS = { times: 8, afterMs: 8 * DAY_MS }

/** What a chat waits for, as `turn.waits` says it. */
export type Wait = Omit<Extract<ChatEvent['event'], { type: 'turn.waits' }>, 'type'>

export interface WaitTimes {
  /** Without a time from the CLI, when it is asked again. */
  retryMs: number
  /** After the time of a reset, so that the provider has reset it too. */
  afterMs: number
}

/** A login that refused a turn, or of which its CLI has said since that nothing is left. */
interface Refusal {
  /** How many percent it had left then, as its CLI said. */
  left: number
  /** When the limit resets that it met, `null` when nobody knows. */
  until: number | null
  /** From when it may be tried again. */
  over: number
}

/** How often in a row a chat waited for a login in vain, since when, and when the last time was (`at`). */
interface InVain {
  times: number
  since: number
  at: number
}

/** What a limit means for one chat, from the moment at which it stopped the last turn there. */
export class LimitWait {
  readonly #store: Store
  readonly #times: WaitTimes
  readonly #failed: Turn
  readonly #refused = new Map<string, Refusal>()
  /** Before this it goes on with no login. For one that it waited for in vain, `#notBeforeOf` is later. */
  #notBefore: number
  /** The user chose with what it goes on after it had stopped. */
  #isChosen = false
  /** How often in a row it waited in vain, for a start that was refused at once or a reset that did not come, since when. */
  readonly #inVain: Map<string, InVain> // by login

  get turnId(): string {
    return this.#failed.id
  }

  /** `failed`: the turn that the limit stopped, a moment ago or before the engine was started again. */
  constructor(store: Store, failed: Turn, times: WaitTimes) {
    this.#store = store
    this.#times = times
    this.#failed = failed
    const stoppedAt = failed.endedAt ?? Date.now()
    this.#inVain = refusedInARow(store, failed)
    this.#notBefore = stoppedAt + times.afterMs
    const events = store.readTurn(failed.id)
    // When a limit resets, as it was said of each login: with the refusal itself, and by the chat since.
    const said = new Map<string, number>()
    for (const event of events) {
      if (event.type === 'turn.failed' && event.resetsAt) said.set(failed.accountId, event.resetsAt)
      if (event.type === 'turn.waits' && event.until !== null && !event.waitsFor) said.set(event.accountId, event.until)
    }
    // With less than is kept for the user its agent did not begin, so that login refused nothing.
    const kept = events.some((event) => event.type === 'turn.failed' && event.kept === true)
    for (const id of triedIn(events)) {
      if (kept && id === failed.accountId) continue
      const account = store.getAccount(id)
      const at = account.info?.limitsAt ?? account.checkedAt ?? stoppedAt
      const until = resetAfterRefusal(account, failed.model, at, saneReset(said.get(id) ?? null, stoppedAt))
      const over = until === null ? stoppedAt + times.retryMs : until + times.afterMs
      this.#refused.set(id, { left: percentLeft(account.info?.limits ?? [], failed.model, at), until, over })
    }
  }

  /** Whether it waited in vain for its own login so often and for so long that it is no limit that resets. */
  isHopeless(now = Date.now()): boolean {
    const { times = 0, since = now } = this.#inVain.get(this.#store.goesOnAs(this.#failed).accountId) ?? {}
    return times >= HOPELESS.times && now - since >= HOPELESS.afterMs
  }

  /** Before this it does not go on with a login that it waited for in vain, whatever its CLI says: longer each time. */
  #notBeforeOf(id: string): number {
    const { retryMs, afterMs } = this.#times
    const { times, at } = this.#inVain.get(id) ?? { times: 0, at: 0 }
    return times === 0 ? 0 : at + Math.max(afterMs, (IN_VAIN[Math.min(times, IN_VAIN.length) - 1] ?? 0) * retryMs)
  }

  /**
   * With which login the chat goes on, its own or one that Vecdo may take in its place, and what it waits for until then:
   * for the one that can go on first. `wait` is `null` once it may go on, by what is known of that login. One that the
   * user has paused by then only comes where there is no other. `nobody`: it worked with an API key, with which it does not
   * go on, and nobody knows of a login that will.
   */
  stands(now = Date.now()): { turn: Turn; wait: Wait | null; nobody?: boolean } {
    this.#putRight(now)
    const turn = this.#store.goesOnAs(this.#failed)
    const own = this.#store.getAccount(turn.accountId)
    const others = mayTakeOver(this.#store, turn.chatId, own, turn.model)
    const each = [
      ...(this.#mayStay(own) ? [{ account: own, wait: this.#waitFor(own, turn, now) }] : []),
      ...others.flatMap((account) => {
        const wait = this.#waitForOther(account, turn, now)
        return wait === undefined ? [] : [{ account, wait }]
      }),
    ].map(({ account, wait }) => ({ account, wait: this.#afterVain(account, wait, now) }))
    const time = ({ wait }: (typeof each)[number]) =>
      wait === null ? Number.NEGATIVE_INFINITY : (wait.until ?? Number.POSITIVE_INFINITY)
    const free = each.filter(({ account, wait }) => !isPaused(account, wait?.until ?? now))
    const [first] = (free.length > 0 ? free : each).toSorted((a, b) => (time(a) === time(b) ? 0 : time(a) - time(b)))
    if (!first) return { turn, wait: { accountId: own.id, until: null }, nobody: own.kind === 'key' }
    const { account, wait } = first
    const goesOn = { ...turn, accountId: account.id }
    // As many agents of Vecdo Bot work as the user allows: its tasks wait for each other.
    if (wait === null && isFull(this.#store, turn.chatId))
      return { turn: goesOn, wait: { accountId: account.id, until: null, waitsFor: 'agents' } }
    return { turn: goesOn, wait }
  }

  /** Whether it goes on with its own account at all: with an API key only when the user chose it after it had ended here. */
  #mayStay(own: Account): boolean {
    if (own.kind === 'login') return own.removedAt === null
    const { chatId, accountId, endedAt } = this.#failed
    const chosen = this.#store.chosenFor(chatId)
    const isSince = chosen?.accountId === own.id && (own.id !== accountId || chosen.at > (endedAt ?? 0))
    return isSince && staysOnKey(this.#store, chatId, own)
  }

  /** A clock that was ahead when the limit stopped the chat, and is right again, makes it wait no longer than it would. */
  #putRight(now: number): void {
    this.#notBefore = Math.min(this.#notBefore, now + this.#times.afterMs)
    for (const inVain of this.#inVain.values()) inVain.at = Math.min(inVain.at, now)
    for (const refusal of this.#refused.values()) {
      if (refusal.until === null) refusal.over = Math.min(refusal.over, now + this.#times.retryMs)
    }
  }

  /** The CLI of a login has just said how it stands, which counts more than what was known when it refused. */
  asked(account: Account, now = Date.now()): void {
    const { id } = account
    const until = resetOf(account, this.#store.goesOnAs(this.#failed).model, now)
    if (until === null) return
    const refusal = this.#refused.get(id)
    // It was to go on by now.
    if (refusal && now >= Math.max(refusal.over, this.#notBefore, this.#notBeforeOf(id))) {
      const { times, since } = this.#inVain.get(id) ?? { times: 0, since: this.#failed.createdAt }
      this.#inVain.set(id, { times: times + 1, since, at: now })
    }
    this.#refused.set(id, { left: 0, until, over: until + this.#times.afterMs })
  }

  /** The user chose with what it goes on: what refused it before does not count for that, and it goes on in a moment. */
  chosen(now = Date.now()): void {
    this.#isChosen = true
    this.#refused.clear()
    this.#notBefore = now + this.#times.afterMs
    for (const inVain of this.#inVain.values()) inVain.at = 0
  }

  /** What is in the way of its own login now. */
  #waitFor(account: Account, turn: Turn, now: number): Wait | null {
    const accountId = account.id
    // A reset that comes before it may be tried again is no time at which it goes on.
    const first = this.#notBefore - this.#times.afterMs
    // A key has no limit that resets, nor a sign-in.
    if (account.kind === 'key') return now < this.#notBefore ? { accountId, until: first, waitsFor: 'soon' } : null
    if (account.info && !account.info.signedIn) return { accountId, until: null, waitsFor: 'signIn' }
    const then = (until: number | null) => (until === null ? null : Math.max(until, first))
    const used = this.#usedUp(account, turn, now)
    if (used) return { accountId, ...used, until: then(used.until) }
    const refusal = this.#refused.get(accountId)
    if (refusal && !this.#isOver(refusal, account, turn, now)) return { accountId, until: then(refusal.until) }
    if (now >= this.#notBefore) return null
    return { accountId, until: first, ...(this.#isChosen ? { waitsFor: 'soon' as const } : {}) }
  }

  /** The same of another login. `undefined`: nobody knows when it can go on, so nothing waits for it. */
  #waitForOther(account: Account, turn: Turn, now: number): Wait | null | undefined {
    if (leftNow(account, turn.model, now).left === null) return undefined
    const wait = this.#waitFor(account, turn, now)
    if (wait) return wait.until === null ? undefined : wait
    const { limits = [] } = account.info ?? {}
    const at = now - this.#times.afterMs
    if (percentLeft(limits, turn.model, at) >= WORTH_IT) return null
    const until = tightestLimit(limits, turn.model, at)?.resetsAt ?? null
    return until === null ? undefined : { accountId: account.id, until }
  }

  /** The same, and longer for a login that it waited for in vain, which holds up no other one. */
  #afterVain({ id }: Account, wait: Wait | null, now: number): Wait | null {
    const notBefore = this.#notBeforeOf(id)
    if (now >= notBefore || wait?.until === null) return wait
    return { ...wait, accountId: id, until: Math.max(wait?.until ?? 0, notBefore - this.#times.afterMs) }
  }

  /**
   * Until when a login has nothing left, or in a chat of Vecdo Bot only what the user keeps for themselves. A window
   * counts as reset only a moment after its time, when the provider has reset it too.
   */
  #usedUp(account: Account, { chatId, model }: Turn, now: number): Pick<Wait, 'until' | 'waitsFor'> | null {
    const limits = account.info?.limits ?? []
    const at = now - this.#times.afterMs
    // A window that has reset since its CLI told of it counts as unused: that is asked again before anything begins.
    const left = percentLeft(limits, model, at)
    if (left === 0) return { until: resetOf(account, model, at) }
    // Of a figure that is old some may be gone that is kept for the user.
    const careful = Math.min(left, carefulLeft(account.info, model, at))
    if (keptFrom(this.#store, chatId, account, model, careful) === null) return null
    return { until: tightestLimit(limits, model, at)?.resetsAt ?? null, waitsFor: 'kept' }
  }

  #isOver({ left, over }: Refusal, account: Account, { model }: Turn, now: number): boolean {
    return now >= over || percentLeft(account.info?.limits ?? [], model, now - this.#times.afterMs) >= left + MORE_LEFT
  }
}

/** When the limits of an account that are used up for a model reset, the last of them. `null` when the CLI did not say. */
export function resetOf(account: Account, model: string, now = Date.now()): number | null {
  const times = (account.info?.limits ?? [])
    .filter((w) => w.model === null || model.toLowerCase().includes(w.model.toLowerCase()))
    .filter((w) => w.usedPercent >= 100 && isAhead(w, now))
    .map(({ resetsAt }) => resetsAt as number)
  return times.length > 0 ? Math.max(...times) : null
}

const isAhead = ({ resetsAt }: LimitWindow, now: number) =>
  resetsAt !== null && resetsAt > now && resetsAt - now < FARTHEST_MS

/**
 * When the limit resets with which a login refused a turn: the full ones that its CLI told of, and what it said with the
 * refusal itself. Without either, the one that is as good as full. `null`: nobody knows, and a guess could be days off.
 */
function resetAfterRefusal(account: Account, model: string, at: number, said: number | null): number | null {
  const full = resetOf(account, model, at)
  if (full !== null || said !== null) return Math.max(full ?? 0, said ?? 0)
  const tight = tightestLimit(account.info?.limits ?? [], model, at)
  return tight && tight.usedPercent >= NEARLY_ALL && isAhead(tight, at) ? tight.resetsAt : null
}

const saneReset = (said: number | null, now: number) => (said !== null && said - now < FARTHEST_MS ? said : null)

/** The logins that a turn tried. */
const triedIn = (events: ChatEvent['event'][]): Set<string> =>
  new Set(
    events.flatMap((event) =>
      event.type === 'turn.started' ? [event.accountId] : event.type === 'account.switched' ? [event.to] : [],
    ),
  )

/**
 * How often in a row Vecdo went on in a chat only to be refused by a limit before its agent did anything, up to the turn
 * that a limit stopped now, for each login that refused.
 */
function refusedInARow(store: Store, last: Turn): Map<string, InVain> {
  const { workspaceId } = store.getChat(last.chatId)
  const turns = store.listTurns(workspaceId).filter(({ chatId }) => chatId === last.chatId)
  const inVain = new Map<string, InVain>()
  for (const turn of turns.toReversed()) {
    if (turn.status !== 'failed' || turn.failure?.reason !== 'limit') break
    const events = store.readTurn(turn.id)
    const [started] = events
    if (started?.type !== 'turn.started' || !started.byVecdo || events.some(isOfAgent)) break
    for (const id of triedIn(events)) {
      const { times, at } = inVain.get(id) ?? { times: 0, at: turn.endedAt ?? turn.createdAt }
      inVain.set(id, { times: times + 1, since: turn.createdAt, at })
    }
  }
  return inVain
}
