import {
  type Account,
  budgetLeft,
  budgetWords,
  dollars,
  isPaidFor,
  leftOfBudget,
  NOTHING_USD,
  wholeCents,
} from '@vecdo/protocol'
import type { Store } from './store.ts'

// The budget of an API key for a month is the permission to spend it, as the owner decided on 2026-12-28: they set it when
// they add the key, so nobody is asked for each $5 any more, and agents use the key as far as that. This is the one place
// that says how far that is, for every way in which a task starts or goes on: the runner asks it before each run of an
// agent and after each step of it. A key without a budget still asks, for each task and each $5 (`TASK_CAP_USD`).
//
// What a step costs is known only when it has ended, and by then the CLI has begun the next one. Who only looked at what
// is spent would pass the budget by a step, and by one for each agent when many work with the same key. So for each agent
// that works as much is held back as its next step may cost, by what its last ones did, and none begins or goes on where
// all of that together would pass the budget. Once for all of them the dearest of their last steps is held back too: a
// conversation that the provider has forgotten meanwhile, like during a long test, costs its whole length once more.
//
// What is held for one is less once its next steps are known, and nothing when its run ends. So while others work, who has
// no room waits for them (`held`), and only when nobody holds anything is the budget used up (`used`).

/** So many of its last steps say what the next one of a run may cost. */
const LAST = 3
/** So many of the last steps of a task with the key say what a dear one of it may cost, like the first of a run. */
const OF_TASK = 20
/** The first steps of so many tasks say what that of a new one may cost. */
const OF_NEW = 10
/** So much more than that is held back: a conversation grows, and of a step that is stopped a part is paid too. */
const GROWS = 1.5
/** What the first step of a new conversation costs at most, which nobody knows yet: it is short. */
const NEW_USD = 1.5
/**
 * What a token of a conversation costs at most, with the dearest model, when the provider reads it anew and keeps it. The
 * first step of a run may pay that for all of it: in a chat that comes from a login or from another model, and where the
 * provider has forgotten the conversation since its last step.
 */
const READ_USD = 20 / 1_000_000
/** The CLI takes no limit of nothing. */
const LEAST_USD = 0.01

/**
 * Why an agent may not spend more with a key now. `used`: its budget has no room for one more step. `held`: what is left
 * is held for others that work with it now. `asks`: it has no budget, so the user is asked how much the task may spend.
 * `unticked`: whatever its budget has, only the user lets a task work with it there (`untickedKey` in vecdo-bot-rules.ts).
 */
export interface Over {
  is: 'used' | 'held' | 'asks' | 'unticked'
  why: string
  /** Only this conversation is too long for what is left. Others still go on with the key, so it is not used up. */
  onlyHere?: true
}

/** Who wants to spend: the chat, its key, and the model, because a step of one costs many times that of another. */
export interface Wants {
  chatId: string
  accountId: string
  model: string
  /** How long the conversation is that it takes along, in tokens. Nothing where a new one begins. */
  tokens?: number
}

type Kept = Pick<Store, 'getAccount' | 'lastCosts' | 'firstCosts' | 'taskSpending'>

export class KeyBudget {
  readonly #store: Kept
  /** The runs that work with each key now. */
  readonly #working = new Map<string, Set<Spender>>()
  /** Who waits until something of a key is free, by the id of that key. */
  readonly #waiting = new Map<string, Set<() => void>>()

  constructor(store: Kept) {
    this.#store = store
  }

  /** An agent is about to work with a key: as whom it spends, until `end`, or why it may not begin. */
  begin(wants: Wants): Spender | Over {
    const { chatId, accountId } = wants
    const working = this.#working.get(accountId) ?? new Set()
    const spender = this.#spenderFor(wants, working)
    const over = this.#overOf(wants, spender, true)
    if (over) return over
    const { budget, spent } = this.#store.getAccount(accountId)
    spender.left = Math.max(LEAST_USD, budget === null ? this.#allowanceOf(chatId, accountId) : budget - spent)
    this.#working.set(accountId, working.add(spender))
    return spender
  }

  /** Whether an agent that waits for others still has to. */
  waits(wants: Wants): boolean {
    return this.#overOf(wants, this.#spenderFor(wants, new Set()), true)?.is === 'held'
  }

  /** Tells after each step and at the end of each run with this key, when some of it may be free, until what this gives. */
  whenFree(accountId: string, tell: () => void): () => void {
    const waiting = this.#waiting.get(accountId) ?? new Set()
    this.#waiting.set(accountId, waiting.add(tell))
    return () => void waiting.delete(tell)
  }

  #spenderFor(wants: Wants, working: Set<Spender>): Spender {
    const spender: Spender = new Spender({
      dear: this.#dearOf(wants),
      over: () => this.#overOf(wants, spender),
      tell: () => {
        for (const tell of [...(this.#waiting.get(wants.accountId) ?? [])]) tell()
      },
      leave: () => working.delete(spender),
    })
    return spender
  }

  /** `begins`: while others work it leaves room for one more step of each, or they would stop each other in a moment. */
  #overOf({ chatId, accountId }: Wants, spender: Spender, begins = false): Over | null {
    const account = this.#store.getAccount(accountId)
    const { label, budget, spent } = account
    if (budget === null) {
      if (this.#allowanceOf(chatId, accountId) > 0) return null
      return { is: 'asks', why: `"${label}" has no budget for a month, so it spends only what you allow for each task` }
    }
    if (spent + held([spender]) > budget) {
      if (spent + spender.short > budget) return { is: 'used', why: usedUp(account) }
      return { is: 'used', why: tooLong(account, spender.dear), onlyHere: true }
    }
    const others = [...(this.#working.get(accountId) ?? [])].filter((other) => other !== spender)
    if (others.length === 0) return null
    const all = [spender, ...others]
    if (spent + held(all) + (begins ? nextOf(all) : 0) <= budget) return null
    const left = budgetWords(budget - spent, budget)
    const who = others.length === 1 ? 'the other agent that works' : `the ${others.length} other agents that work`
    return {
      is: 'held',
      why: `What is left of the budget of "${label}" for this month, ${left}, is held for ${who} with it now`,
    }
  }

  /** What a task may still spend with a key that has no budget, of what the user allowed it. */
  #allowanceOf(chatId: string, accountId: string): number {
    const { allowed, spent } = this.#store.taskSpending(chatId, accountId)
    return allowed - spent < NOTHING_USD ? 0 : allowed - spent
  }

  /** What a dear step of a chat may cost. Never more than the whole budget, so that a month always begins with one. */
  #dearOf({ chatId, accountId, model, tokens = 0 }: Wants): Dear {
    const { budget } = this.#store.getAccount(accountId)
    if (budget === null) return { usd: 0, short: 0, known: 0 }
    const known = Math.min(budget, Math.max(0, ...this.#store.lastCosts(accountId, model, chatId, OF_TASK)) * GROWS)
    const firsts = this.#store.firstCosts(accountId, model, OF_NEW)
    const guess = firsts.length > 0 ? Math.max(...firsts) * GROWS : NEW_USD
    const short = known || Math.min(budget, NEW_USD, guess)
    return { usd: Math.min(budget, Math.max(short, tokens * READ_USD)), short, known }
  }
}

/**
 * What a dear step may cost. `known`: by the last ones of the chat with the key, 0 while it has made none. `short`: by
 * these, or by the first ones of others. `usd`: also by how long the conversation is, until the first step of a run says
 * what that has cost.
 */
interface Dear {
  usd: number
  short: number
  known: number
}

interface Parts {
  dear: Dear
  over: () => Over | null
  /** Who waits looks whether there is room now. */
  tell: () => void
  leave: () => boolean
}

/** One run of an agent with a key. */
export class Spender {
  /**
   * What its CLI may spend by itself at most: all that is left. A second net, for a step that costs far more than those
   * before it. The engine ends the agent earlier, and once no command of it runs, for which the CLI does not wait: it ends
   * after an answer although the command of that one has begun already (measured with 2.1.358).
   */
  left = 0
  /** Why it has to end, by its last step. `null`: it goes on. */
  over: Over | null = null
  readonly #parts: Parts
  readonly #steps: number[] = []

  constructor(parts: Parts) {
    this.#parts = parts
  }

  /** A step has cost this much, which the store has by now. */
  spent(usd: number): void {
    const { dear } = this.#parts
    dear.known = Math.max(dear.known, usd * GROWS)
    dear.short = dear.known
    dear.usd = dear.known
    this.#steps.push(usd)
    this.over = this.#parts.over()
    this.#parts.tell()
  }

  /** Whether its CLI has spent all that it was given, so that it has ended by itself. */
  get usedAll(): boolean {
    return this.#steps.reduce((all, usd) => all + usd, 0) >= this.left - NOTHING_USD
  }

  /** What a dear step of it may cost. */
  get dear(): number {
    return this.#parts.dear.usd
  }

  /** The same if its conversation was short. */
  get short(): number {
    return this.#parts.dear.short
  }

  /**
   * What its next step may cost: before the first one a dear one, because that reads the whole conversation. So the first
   * one says little of those after it, as soon as there is another.
   */
  get next(): number {
    const [first = 0, ...later] = this.#steps
    if (this.#steps.length === 0) return this.dear
    return (later.length === 0 ? first : Math.max(...later.slice(-LAST))) * GROWS
  }

  /** The run has ended: nothing is held for it any more. */
  end(): void {
    if (this.#parts.leave()) this.#parts.tell()
  }
}

/** What the next step of each of these may cost, all together. */
const nextOf = (spenders: Spender[]): number => spenders.reduce((all, { next }) => all + next, 0)

/** How much is held back for these: the next step of each, and once the dearest that one of them may make. */
const held = (spenders: Spender[]): number =>
  nextOf(spenders) + Math.max(0, ...spenders.map(({ dear, next }) => dear - next))

/**
 * Why nothing goes on by itself with a key now, after "because", for the user and for agents. `null`: it does, or it is a
 * login.
 */
export const notPaidFor = (account: Account): string | null =>
  isPaidFor(account)
    ? null
    : account.budget === null
      ? `"${account.label}" is an API key without a budget for a month`
      : `the budget of "${account.label}" for this month is used up`

/** What a chat says that goes on with a login in the place of its API key. */
export const leavesKey = ({ label: key }: Account, { label }: Account): string =>
  `${label} has something left again, so this chat goes on with it and spends nothing more with "${key}".`

/** What it means that a task works with a key, for whoever checks whether the user asked for that. */
export const costsNote = (account: Pick<Account, 'budget' | 'spent'>): string =>
  `It costs money, at most what is left of the budget that they set for the key: ${leftOfBudget(account) ?? 'nothing'} for this month.`

/** What a turn says that a budget has ended. */
export const usedUp = ({ label, spent, budget }: Pick<Account, 'label' | 'spent' | 'budget'>): string =>
  budgetLeft({ spent, budget }) === 0
    ? `The budget of "${label}" for this month is used up (${dollars(budget ?? 0)})`
    : `The budget of "${label}" for this month is used up: ${dollars(wholeCents(spent))} of ${dollars(budget ?? 0)} is spent, and one more step could cost more than the rest`

/** The same where only the conversation of the chat is too long for what is left. */
const tooLong = ({ label, spent, budget }: Pick<Account, 'label' | 'spent' | 'budget'>, usd: number): string =>
  `This conversation is so long that its next step with "${label}" may cost ${dollars(wholeCents(usd))}, and only ${budgetWords((budget ?? 0) - spent, budget ?? 0)} is left of its budget for this month`
