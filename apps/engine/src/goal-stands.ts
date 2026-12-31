import {
  type Account,
  type Chat,
  type GoalStands,
  isPaused,
  isStepOver,
  NOT_BEGUN,
  type StandsIs,
  type StepNow,
  type StepStands,
  stateOf,
  type TaskState,
} from '@vecdo/protocol'
import type { GoalsKnown } from './bot-goals.ts'
import { LONGEST_MS, type Wait, type WaitFor } from './bot-waits.ts'
import type { KnownPull, KnownStep, Store } from './store.ts'
import { inLine, lowerFirst, upperFirst } from './vecdo-bot-lines.ts'
import { isOver, nameOf } from './vecdo-bot-pulls.ts'
import {
  botRules,
  closedFor,
  couldWork,
  isAtLimit,
  type LoginRules,
  mayTakeOver,
  ofBot,
  opensAgainAt,
  opusOf,
  PAUSED,
  taskModelOf,
  untickedKey,
} from './vecdo-bot-rules.ts'
import { WITH_ACCOUNT } from './while-away.ts'

// The line of each goal of Vecdo Bot, and who has to do something next in each of its steps, as the owner asked on
// 2026-12-31 (goal-stands.ts in the protocol). bot-goals.ts says what became of the work of a step, by its proofs, and
// this what is waited for: by the state of its task (task-states.ts), by what GitHub said, and where these say nothing, by
// what the bot wrote of the step (todo-marks.ts) or lets Vecdo wait for (bot-waits.ts).
//
// What could hide from the user that something is wrong, and what stands against it here:
// - The bot writes that a step waits, and its task failed. What the bot wrote is looked at only where the task has ended
//   well, or where there is none. What it says of the user or of a day is told as its word (`by`).
// - What it waited for has come, and it does not go on. Then the step comes next, and once nothing has gone on for a while
//   after that, it needs a look.
// - One step waits, and another one failed. The line says that one failed, and nothing that only waits keeps the goal from
//   being told as one that stands still (`isHeld`).
// - It waits for a pull request, or for a task that it split off, and that is what failed. Then this needs a look too, with
//   what is wrong there (`#after`), or its line says that something in it does. Two that wait for each other wait for the
//   user: the one that goes into the branch of the other goes in first.
// - It waits for an account that the user paused, or that nobody signs in to any more. Then it says that (`#closed`), and
//   nothing that only waits for its next word counts as work (`#unheard`).
// - The words of a step or of an agent look like a button or a link. A button opens only an id of the engine or an address
//   that GitHub gave, and these words are never read for it.

const AS_PLANNED = 'As planned'
const WAITS_FOR_THEM = 'Waits for you'
const TIME_HAS_COME = 'Its time has come'
const NO_ACCOUNT = 'Give Vecdo Bot an account to work on'
const BOT_SETTINGS = { kind: 'settings' as const }
const ACCOUNTS = { kind: 'accounts' as const }
const NOBODY_BEGAN = 'Not begun yet, and Vecdo Bot has not said why'
const NO_REASON = 'Nothing goes on here now, and Vecdo Bot has not said why'
/** Names and questions are cut where they stand in a sentence, which stays short. The list of the steps has all of them. */
const NAME = 60
const QUESTION = 120

/** Why nobody has to look at what does not go on now. */
const WAITS: readonly StandsIs[] = ['later', 'waits', 'paused']

/** How a step stands by what the bot wrote of it. `isOver`: what it waited for has come. */
interface Written {
  stands: StepStands
  isOver: boolean
}
const written = (stands: StepStands): Written => ({ stands, isOver: stands.is === 'next' })

/** How the task of a pull request stands with all below it, by the same rule as that of a step. `undefined`: it is gone. */
type StandsOfTask = (chat: Chat, pull: KnownPull) => StepStands | undefined

/** One look at the goals. What more than one step needs is read once. */
export class StandsLook {
  readonly #store: Store
  readonly #known: GoalsKnown
  readonly #now: number
  readonly #ofAnother: StandsOfTask
  /** How each pull request stands for which something else waits, by its address. `null`: it is being looked at. */
  readonly #waitedFor = new Map<string, StepStands | null>()
  #unasked: ReadonlySet<string> | null = null
  #logins: LoginRules | null = null
  #seen: readonly KnownPull[] | null = null
  #own: { stands: StepStands | null } | null = null

  constructor(store: Store, known: GoalsKnown, now: number, ofAnother: StandsOfTask) {
    this.#store = store
    this.#known = known
    this.#now = now
    this.#ofAnother = ofAnother
  }

  // ---- A task ----

  /**
   * How a task stands, with who has to do something next. `own`: what became of its work. It counts as one that waits also
   * where only its state knows for what, or where it called the user itself with what it asks. `parts`: all tasks below
   * it, which say themselves what they wait for and what went wrong in them. `isPart`: it is such a one, for which its main
   * chat still waits when its work is done, like until its pull request goes in.
   */
  ofTask(
    chat: Chat,
    own: StepNow,
    pull: KnownPull | undefined,
    parts: readonly StepNow[] = [],
    isPart = false,
  ): StepNow {
    const isDone = isStepOver(own.is)
    if (isDone && !isPart) return own
    const state = this.#known.stateOf?.(chat) ?? stateOf(chat)
    if (isDone && state.is === 'done') return own
    // That it still has to hear how its tasks went is work, or something that comes by itself, only where it can hear that.
    // What went wrong in it, or what it asks, it says itself.
    const isOfTasks = state.waitsFor === 'tasks'
    const isWoken = (own.is === 'works' || isOfTasks) && state.is !== 'problem' && state.is !== 'needs'
    const rests = chat.status === 'finished' && !chat.lined && !parts.some(isMoving)
    const lacks = isWoken && rests ? this.#unheard(chat) : null
    // What went wrong in itself counts more than that it cannot hear of its tasks yet, but not than what they have to do.
    const unheard = isWrong(own) && lacks?.is !== 'needs' ? null : lacks
    const found = unheard ?? this.#standsOf(chat, state, own, pull)
    const isWrongBelow = parts.some(({ stands }) => stands?.is === 'look')
    const isTheirs = isOfTasks && state.is === 'problem' && isWrongBelow && !isWrong(own)
    const stands: StepStands = isTheirs ? { ...found, is: 'waits', detail: null } : found
    const isBelow = isOfTasks && !unheard
    // That it waits for its tasks says nothing where none of them waits for anything itself, like one that is a draft.
    const isIdle =
      isBelow && stands.is === 'waits' && !parts.some((part) => part.stands && WAITS.includes(part.stands.is))
    if (isDone) return isIdle ? own : { ...own, stands }
    // While nobody asks the user, what it asks has called nobody.
    const isUncalled = stands.is === 'needs' && this.#isUnasked(chat.id)
    if ((own.is === 'checks' && stands.is !== 'look') || (own.is === 'waits' && !isUncalled)) return { ...own, stands }
    // A turn in which nothing moves counts as one that works for long, but nothing has gone on there since.
    if (stands.is === 'works') return isWrong(own) ? { ...own, stands } : { ...own, is: 'works', stands }
    if (stands.is === 'look') return { ...own, is: own.is === 'stuck' ? 'stuck' : 'look', what: stands.what, stands }
    if (isIdle) return isWrong(own) ? own : { ...own, is: 'open' }
    const waits = !isBelow && (stands.is === 'later' || stands.is === 'waits' || stands.is === 'paused')
    if (waits || this.#hasCalled(chat, state))
      return { ...own, is: 'waits', what: inWords(stands), until: stands.until, stands }
    // What failed stays so, also while it needs the user for something else.
    return isWrong(own) ? { ...own, stands } : { ...own, is: 'open', stands }
  }

  #standsOf(chat: Chat, state: TaskState, own: StepNow, pull: KnownPull | undefined): StepStands {
    const { is, waitsFor, what, detail } = state
    const as = (now: StandsIs, words: string, more: Partial<StepStands> = {}): StepStands => {
      return { ...{ is: now, what: words, detail: null, at: state.at, until: null, opens: opensTask(chat) }, ...more }
    }
    const wrong = isWrong(own)
    // What goes on at a time also without an answer holds nothing up.
    if (is === 'needs' && state.until === undefined) return as('needs', ...asksOf(state, wrong ? own.what : null))
    // One with conflicts does not go in, whatever its checks still come to.
    if (own.is === 'checks' && is !== 'problem')
      return as('waits', (waitsFor === 'checks' && what) || own.what, { at: own.at })
    if (is === 'works' || waitsFor === 'command' || (own.is === 'works' && is !== 'problem')) {
      const still = this.#stillSince(chat, state)
      return as('works', what ?? (wrong ? 'Works on it' : own.what), still === null ? {} : { at: still, still: true })
    }
    // At a limit it goes on by itself, also while nobody knows yet when that resets, and once the user lets it.
    const isLimit = waitsFor === 'limit' || (is === 'paused' && chat.lastTurn?.failure?.reason === 'limit')
    if (wrong && !isLimit) return as('look', own.what, { at: own.at, detail: is === 'problem' ? detail : null })
    if (is === 'stopped') return as('paused', own.what)
    if (is === 'paused') return as('paused', what ?? own.what)
    if (waitsFor === 'pull' && pull) return this.#goesIn(pull, !this.#isUnasked(chat.id))
    if (is === 'watches' || is === 'needs' || own.is === 'waits') {
      const until = state.until ?? own.until
      if (until === null || until <= this.#now) return as('waits', what ?? own.what)
      return as('later', waitsFor === 'time' ? AS_PLANNED : (what ?? own.what), { until })
    }
    if (is === 'problem') return as('look', what ?? 'Failed', { detail })
    return as('next', chat.lastTurn ? 'Its task ended' : NOT_BEGUN)
  }

  /**
   * Since when nothing moves in the turn of a chat that works or waits for a command of its own. `null`: something does, or
   * it has not begun again yet.
   */
  #stillSince({ lined, status, lastTurn }: Chat, { is, waitsFor }: TaskState): number | null {
    const isAtIt = is === 'works' || waitsFor === 'command'
    return isAtIt && status === 'running' && !lined && lastTurn ? this.#known.stands(lastTurn.id) : null
  }

  /**
   * Why a main chat for which news of its tasks waits does not hear them yet: Vecdo tells it with the account that worked
   * there last, and only once that can be used (wakes.ts). `null`: there is no news, or it hears it in a moment.
   */
  #unheard(chat: Chat): StepStands | null {
    const [wake] = this.#store.listWakes({ chatId: chat.id, status: ['waiting'] })
    const last = chat.lastTurn && this.#store.goesOnAs(chat.lastTurn)
    if (!wake || !last) return null
    const as = (is: StandsIs, what: string, opens: StepStands['opens']): StepStands => {
      return { is, what, detail: null, at: wake.createdAt, until: null, opens }
    }
    if (this.#store.held(chat.id))
      return as('paused', this.#known.held?.what ?? 'Paused by you, until you resume it', opensTask(chat))
    const account = this.#store.getAccount(last.accountId)
    const isHeld = isPaused(account, this.#now)
    const isTaken = this.#store.keyCame(chat.id, account.id) === 'itself' && !isHeld
    const others = isTaken ? this.#inPlaceOf(account, chat, last.model) : []
    const unticked = untickedKey(this.#store, chat.id, account)
    const keys = unticked ? [] : [account.id]
    // What is kept for the user holds back such a login, and not the account with which it hears of its own tasks.
    const isKept = others.length > 0 && ofBot(this.#store, chat.id)
    const rules = isKept
      ? { ...this.#rules(), keys }
      : { logins: [account, ...others].map((one) => one.id), keys, keep: 0 }
    const closed = this.#closed([account, ...others], () => last.model, rules)
    if (closed?.is !== 'needs' || !unticked) return closed && { ...closed, at: wake.createdAt }
    if (isHeld) return as('paused', `You paused ${labelOf(account)}`, ACCOUNTS)
    const why = unticked.why.replace(`"${account.label}"`, () => labelOf(account))
    return as('needs', upperFirst(inLine(why, QUESTION)), BOT_SETTINGS)
  }

  /**
   * The logins that go on in a chat in the place of a key that Vecdo took by itself, once the first of them has something
   * left again or the user has not paused it any more.
   */
  #inPlaceOf(key: Account, { id }: Chat, model: string): Account[] {
    const all = this.#store.listAccounts().map((account) => ({ ...account, pause: null }))
    return mayTakeOver(this.#store, id, key, model, all).map((account) => this.#store.getAccount(account.id))
  }

  /** Whether a task has called the user itself with what it asks. While nobody asks them, that has called nobody. */
  #hasCalled({ id }: Chat, { is, asks, waitsFor }: TaskState): boolean {
    return is === 'needs' && (asks !== undefined || waitsFor === 'answer') && !this.#isUnasked(id)
  }

  /** Whether nobody asks the user now about the task of a chat, because they handed it over. */
  #isUnasked(chatId: string): boolean {
    this.#unasked ??= this.#store.unaskedChats(this.#now)
    return this.#unasked.has(chatId) && !this.#store.held(chatId)
  }

  // ---- A pull request ----

  /**
   * What an open pull request still needs to go in. `isAsked`: the user is asked there, so its merge is theirs. Else the
   * bot has a while for it.
   */
  #goesIn(pull: KnownPull, isAsked: boolean): StepStands {
    const { state, conflicts, draft, since: at } = pull
    const name = nameOf(pull)
    const as = (is: StandsIs, what: string, since = at): StepStands => ({
      ...{ is, what, detail: null, at: since, until: null, opens: opensPull(pull) },
    })
    if (state === 'red') return as('look', `Checks failed on ${name}`)
    if (conflicts) return as('look', `${name} has conflicts`)
    if (state === 'running') return as('waits', `Checks run on ${name}`)
    if (draft) return as('next', `${name} is a draft`)
    const under = this.#under(pull)
    if (under && isOver(under)) {
      const since = Math.max(at, overAt(under))
      // GitHub may still change by itself where it goes, and what goes into that branch now nobody gets.
      const is = this.#now - since < this.#known.stuckMs ? 'next' : 'look'
      return as(is, `${name} still goes into the branch of ${nameOf(under)}, which was ${under.state}`, since)
    }
    // What a task adds to that of its main chat goes in first, and so does this one where the other one waits for it too.
    const isFirst = under && (this.#isBelow(pull, under) || this.#waitedFor.get(under.url) === null)
    if (under && !isFirst) return this.#after(under, `${name} goes in after ${nameOf(under)}`)
    const stood = this.#now - Math.max(at, this.#known.awakeSince)
    if (isAsked || stood >= this.#known.stuckMs)
      return as('needs', `Merge ${name}${under ? ` into ${nameOf(under)}` : ''}`)
    return as('next', state === 'green' ? `${name} is green, not merged yet` : `${name} is open, without checks`)
  }

  /**
   * The pull request into whose branch another one goes: the open one, else the last that ended. Only where that branch was
   * made for its task: into one that stays, like `develop`, others go whatever becomes of its own pull request.
   */
  #under({ repo, base }: KnownPull): KnownPull | undefined {
    const isMade = ({ workspaceId, branch = '' }: KnownPull) =>
      branch.startsWith('vecdo/') || this.#store.ownBranches(workspaceId).some((one) => one.branch === branch)
    const isIt = (one: KnownPull) => one.repo === repo && one.branch !== undefined && one.branch === base && isMade(one)
    const endedAt = ({ endedAt: at, since }: KnownPull) => at ?? since
    const all = this.#pulls().filter(isIt)
    return all.find((one) => !isOver(one)) ?? all.toSorted((a, b) => endedAt(b) - endedAt(a))[0]
  }

  /** Whether the task of a pull request was split off by that of another one, or by a task below that. */
  #isBelow({ workspaceId }: KnownPull, main: KnownPull): boolean {
    const seen = new Set<string>()
    let task = this.#store.findWorkspace(workspaceId)
    while (task?.leadChatId && !seen.has(task.id)) {
      seen.add(task.id)
      const above = this.#store.taskOf(task.leadChatId)
      if (above === main.workspaceId) return true
      task = above === undefined ? undefined : this.#store.findWorkspace(above)
    }
    return false
  }

  /**
   * How something stands that goes on only after a pull request, by how the task of that stands: whoever has to do
   * something there has it here too, and nothing just waits for what failed or does not go on. `words`: that it waits.
   */
  #after(pull: KnownPull, words: string): StepStands {
    const stands = this.#standsFor(pull)
    if (stands.is === 'needs') return stands
    if (stands.is === 'look' || stands.is === 'next') return { ...stands, what: `${words}: ${lowerFirst(stands.what)}` }
    return { is: 'waits', what: words, detail: null, at: pull.since, until: null, opens: opensPull(pull) }
  }

  /** How an open pull request stands with its task, looked at once for all that wait for it. */
  #standsFor(pull: KnownPull): StepStands {
    const known = this.#waitedFor.get(pull.url)
    if (known) return known
    this.#waitedFor.set(pull.url, null)
    const chat = this.#store.listChats(pull.workspaceId).at(-1)
    let stands = chat && this.#isStateOf(pull, chat) ? this.#ofAnother(chat, pull) : undefined
    if (!stands) stands = this.#goesIn(pull, !chat || !this.#isUnasked(chat.id))
    else if (stands.is === 'look') {
      // What is wrong with the pull request itself it says in fewer words.
      const { is, what } = this.#goesIn(pull, true)
      if (is === 'look') stands = { ...stands, what, detail: null }
    }
    this.#waitedFor.set(pull.url, stands)
    return stands
  }

  /**
   * Whether the state of a task says something of this one of its pull requests. It goes by the one that holds the task up
   * most, and where that is another one, what is wrong with that or runs there holds this one up in nothing.
   */
  #isStateOf({ url, workspaceId }: KnownPull, chat: Chat): boolean {
    const state = this.#known.stateOf?.(chat)
    const shown = this.#known.pulls.list.find((one) => one.workspaceId === workspaceId)
    if (!state || !shown || shown.url === url || chat.status !== 'finished') return state !== undefined
    if (state.is === 'problem') return shown.state !== 'red' && !shown.conflicts
    return state.waitsFor !== 'checks' && state.waitsFor !== 'pull'
  }

  /** Those that ended, and those that GitHub is still asked about: of a task that was put away nobody asks any more. */
  #pulls(): readonly KnownPull[] {
    const { list, others = [] } = this.#known.pulls
    const isAsked = ({ workspaceId }: KnownPull) => this.#store.findWorkspace(workspaceId)?.archivedAt === null
    this.#seen ??= [...list, ...others].filter((pull) => isOver(pull) || isAsked(pull))
    return this.#seen
  }

  /**
   * How a step stands that waits for a pull request. `by`: only the bot wrote so, so nothing in Vecdo looks for one that is
   * of none of its tasks. `green`: it waits for its checks alone.
   */
  #afterPull(
    { number, repo, green = false }: { number: number; repo: string | null; green?: boolean },
    { at, by }: Pick<StepStands, 'at' | 'by'>,
  ): Written {
    const as = (is: StandsIs, what: string, more: Partial<StepStands> = {}): Written =>
      written({ ...{ is, what, detail: null, at, until: null, opens: null }, ...more })
    const isIt = (one: KnownPull) => one.number === number && (repo === null || same(one.repo ?? '') === same(repo))
    const found = new Map(this.#pulls().flatMap((one) => (isIt(one) ? [[one.url, one]] : [])))
    const [pull] = found.values()
    // Two repositories can have the same number, and then nobody can tell which one is meant.
    if (!pull || found.size > 1) {
      const name = `#${number}${repo ? ` of ${inLine(repo, NAME)}` : ''}`
      if (by && at !== null && this.#now - at > LONGEST_MS) return as('look', `Has waited a month for ${name}`)
      return as('waits', `Waits for ${name}`, by ? { by } : {})
    }
    const name = nameOf(pull)
    const opens = opensPull(pull)
    const ended = overAt(pull)
    if (pull.state === 'merged') return as('next', `${name} was merged`, { at: ended, opens })
    if (pull.state === 'closed') return as('look', `${name} was closed and not merged`, { at: ended, opens })
    const words = `Waits for ${green ? 'the checks of ' : ''}${name}`
    const stands = this.#after(pull, words)
    // That somebody has to merge it is nothing of what waits for its checks alone. One that has none has none after a while.
    const hasChecks = pull.state !== 'none' || this.#now - pull.since < this.#known.stuckMs
    const isChecked = green && hasChecks && (stands.is === 'next' || isMerge(stands))
    return stands.is === 'waits' || isChecked ? as('waits', words, { opens }) : { stands, isOver: false }
  }

  // ---- An account ----

  /** How a step stands that waits for an account. `before`: how it stood at the last look. */
  #afterAccount(name: string | null, at: number, before: StepStands | undefined): Written {
    const rules = this.#rules()
    const as = (is: StandsIs, what: string, more: Partial<StepStands> = {}): Written =>
      written({ ...{ is, what, detail: null, at, until: null, opens: null }, ...more })
    const accounts = this.#store
      .listAccounts()
      .filter(({ id, label, removedAt }) =>
        name === null ? rules.logins.includes(id) : removedAt === null && same(label) === same(name),
      )
    if (accounts.length === 0) {
      if (name === null) return as('needs', NO_ACCOUNT, { opens: BOT_SETTINGS })
      const who = `the account ${labelOf({ label: name })}`
      // One that Vecdo does not know may never come.
      if (this.#now - at > LONGEST_MS) return as('look', `Has waited a month for ${who}`)
      return as('waits', `Waits for ${who}`, { by: 'bot' })
    }
    const closed = this.#closed(accounts, (account) => taskModelOf(this.#store, account), rules)
    if (closed) return written({ ...closed, at })
    const [first] = accounts
    const what = `${name === null || !first ? 'An account' : labelOf({ label: name })} can be used again`
    // Nobody wrote down when that came, so it counts from the first look that sees it.
    return as('next', what, { at: (before?.what.startsWith(what) && before.at) || this.#now })
  }

  #rules(): LoginRules {
    this.#logins ??= botRules(this.#store, this.#now)
    return this.#logins
  }

  /** How it stands until one of some accounts can be used, by these rules. `null`: one of them can be now. */
  #closed(
    accounts: readonly Account[],
    modelOf: (account: Account) => string | null,
    rules: LoginRules,
  ): StepStands | null {
    const now = this.#now
    const as = (is: StandsIs, what: string, more: Partial<StepStands> = {}): StepStands => ({
      ...{ is, what, detail: null, at: null, until: null, opens: null },
      ...more,
    })
    const closed = accounts.flatMap((account) => {
      const why = closedFor(account, modelOf(account), rules, now)
      return why === null ? [] : [{ account, why }]
    })
    if (closed.length < accounts.length) return null
    // They paused it, or it has a limit, which resets by itself. All else the user has to do something about.
    const ends = closed.flatMap(({ account }) => {
      const until = opensAgainAt(account, modelOf(account), rules, now)
      const isPause = until === account.pause?.until
      const it = isPause ? `The pause of ${labelOf(account)} ends` : `The limit of ${labelOf(account)} resets`
      return until === null ? [] : [{ until, what: it }]
    })
    const [first] = ends.toSorted((a, b) => a.until - b.until)
    if (first) return as('later', first.what, { until: first.until })
    const limited = closed.find(({ account }) => isAtLimit(account, rules, now))
    if (limited)
      return as('waits', `${labelOf(limited.account)} ${limited.why.replace('kept for the owner', 'kept for you')}`)
    const broken = closed.find(({ why }) => why !== PAUSED)
    if (!broken) {
      const names = closed.map(({ account }) => labelOf(account)).join(' and ')
      return as('paused', `You paused ${names}`, { opens: ACCOUNTS })
    }
    const { account, why } = broken
    const ticked = account.kind === 'key' ? (rules.keys ?? []) : rules.logins
    return as('needs', `${labelOf(account)} ${why}`, { opens: ticked.includes(account.id) ? ACCOUNTS : BOT_SETTINGS })
  }

  /** What Vecdo Bot itself waits for, while it has no account to work on. `null`: it has one. */
  #ofBot(): StepStands | null {
    if (this.#known.problem === null) return null
    if (this.#own) return this.#own.stands
    const rules = this.#rules()
    const accounts = couldWork(this.#store, rules)
    const closed = accounts.length > 0 ? this.#closed(accounts, opusOf, rules) : null
    const none = { is: 'needs' as const, what: NO_ACCOUNT, detail: null, at: null, until: null, opens: BOT_SETTINGS }
    this.#own = { stands: closed ?? none }
    return this.#own.stands
  }

  // ---- A step ----

  /**
   * A step with how it stands. `all`: how each of its tasks does. `before`: how it stood at the last look. `isGone`: its
   * goal was taken off the list, and with it what the bot wrote of the step.
   */
  withStands(step: KnownStep, all: readonly StepNow[], before: StepStands | undefined, isGone: boolean): KnownStep {
    const { now } = step
    // What the bot ticked and its proofs say is over waits for nothing more, whatever its tasks still show.
    if (isStepOver(now.is)) return now.stands ? { ...step, now: { ...now, stands: undefined } } : step
    const none = { detail: null, at: now.at, until: null, opens: null }
    // Without a task, or of one that was deleted.
    const task: StepStands = now.stands ?? { ...none, is: now.is === 'open' ? 'next' : 'look', what: now.what }
    const stands = isGone ? task : this.#ofWritten(step, task, all, before)
    if (now.is !== 'open' || stands.is === 'next') return { ...step, now: { ...now, stands } }
    // For who does not know `stands`.
    return { ...step, now: { ...now, is: 'waits', what: inWords(stands), until: stands.until, stands } }
  }

  /**
   * A step with what the bot wrote of it, where its task has ended well, only waits for a merge, or is not there at all.
   * That what it waited for has come counts only while the engine knows of nothing that came after that.
   */
  #ofWritten(step: KnownStep, task: StepStands, all: readonly StepNow[], before: StepStands | undefined): StepStands {
    const merges = isMerge(task)
    if (task.is !== 'next' && !merges) return task
    const said = this.#written(step, task, merges, before)
    const { stands, isOver } = said.find((one) => !one.isOver) ?? said[0] ?? written(task)
    const isBefore = step.chatId !== null && (stands.at ?? 0) < (task.at ?? 0)
    if (stands === task || (isOver && isBefore)) return task
    // Only since that has come it waits for who merges it.
    if (isOver && merges) return { ...task, at: stands.at }
    // It holds up what waits for its merge, and hides nothing of the other tasks below the same step.
    const other = firstOf(all.map((one) => (isMerge(one.stands) ? { ...one, stands: undefined } : one)))
    return other && COUNTS.includes(other.is) ? other : stands
  }

  /**
   * What the bot wrote behind a step and what it has Vecdo wait for there, what counts most first. `isMerge`: its pull
   * request could go in, which only what holds the step up itself hides: another pull request, a day, or that it was put
   * off. When the bot looks at it again does not, nor what it says of the user or of an account.
   */
  #written(
    { id, mark, came, moved }: KnownStep,
    { opens }: StepStands,
    isMerge: boolean,
    before: StepStands | undefined,
  ): Written[] {
    const waits = id === undefined ? [] : this.#store.getWaits().filter(({ steps }) => steps?.includes(id))
    const reminders = waits.flatMap((wait) => ('at' in wait.for ? [{ since: wait.since, until: wait.for.at }] : []))
    const since = mark?.since ?? moved
    const as = (is: StandsIs, what: string, more: Partial<StepStands> = {}): Written =>
      written({ ...{ is, what, detail: null, at: since, until: null, opens }, ...more })
    const all = waits.flatMap((wait) => ('at' in wait.for ? [] : [this.#afterWait(wait.for, wait.since)]))
    if (mark?.is === 'pull') all.push(this.#afterPull(mark, { at: since, by: 'bot' }))
    if (mark?.is === 'off') all.push(as('off', 'Put off by you', { by: 'bot' }))
    if (mark?.is === 'account' && !isMerge) all.push(this.#afterAccount(mark.name, since, before))
    // That it waits for the user is only its word, but where the engine sees it too.
    if (mark?.is === 'owner' && !isMerge)
      all.push(as('needs', WAITS_FOR_THEM, { by: 'bot', opens: opens ?? { kind: 'chat' } }))
    const [reminder] = isMerge ? [] : reminders.toSorted((a, b) => a.until - b.until)
    if (reminder) all.push(as('later', AS_PLANNED, { at: reminder.since, until: reminder.until, opens: null }))
    if (mark?.is === 'time')
      all.push(
        this.#now < mark.over
          ? as('later', 'Waits until then', { until: mark.at, day: mark.day, by: 'bot' })
          : as('next', TIME_HAS_COME, { at: mark.over }),
      )
    // What came before the bot wrote the step anew is nothing new.
    if (came && came.at >= moved) all.push(as('next', came.what, { at: came.at }))
    return all
  }

  /**
   * When something last went on for a step that its own task says nothing of, 0 for nothing: what it waited for came, or
   * what it waits for elsewhere, like the pull request below its own, stands in another way since then.
   */
  cameAt({ mark, came, chatId, now: { stands } }: KnownStep): number {
    // What only the bot says of it is nothing that went on.
    if (!stands || stands.by === 'bot') return 0
    const { is, at, opens } = stands
    const own = chatId === null ? undefined : this.#store.findChat(chatId)?.workspaceId
    const isElsewhere = opens?.kind === 'pull' || (opens?.kind === 'task' && opens.workspaceId !== own)
    return isElsewhere || ((mark || came) && is === 'next') ? (at ?? 0) : 0
  }

  /** What Vecdo itself looks for at GitHub, and then wakes the bot. */
  #afterWait(what: Exclude<WaitFor, { at: number }>, since: number): Written {
    if ('pull' in what)
      return this.#afterPull({ number: what.pull, repo: what.repo, green: what.is === 'green' }, { at: since })
    const words = `Waits for the next release of ${inLine(what.repo, NAME)}`
    return written({ is: 'waits', what: words, detail: null, at: since, until: null, opens: null })
  }

  // ---- A goal ----

  /**
   * The line of a goal that is not over. `states`: how each of the tasks of each step stands, because a step shows only what
   * counts first of them (`firstOf`). `isStill`: nothing has gone on there for a while, and nothing says why. `full`: why
   * the bot starts nothing more now.
   */
  ofGoal(
    steps: readonly KnownStep[],
    states: readonly (readonly StepNow[])[],
    nameOfStep: (step: KnownStep) => string,
    isStill: boolean,
    full: string | null,
  ): GoalStands {
    const { held } = this.#known
    const open = steps.flatMap((step, index) => {
      const { stands } = step.now
      const isWrongIn = stands?.is === 'look' || states[index]?.some((one) => one.stands?.is === 'look') === true
      return stands ? [{ step, stands, isWrongIn }] : []
    })
    const of = (is: StandsIs) => open.filter(({ stands }) => stands.is === is)
    const [asks, wrong, next] = [of('needs'), of('look'), of('next')]
    // What moves says more of what goes on than what may hang.
    const moves = of('works').filter(({ stands }) => !stands.still)
    const works = moves.length > 0 ? moves : of('works')
    const all = (is: StandsIs, what: string, more: Partial<StepStands> = {}) => ({
      ...{ step: null, stands: { ...{ is, what, detail: null, at: null, until: null, opens: null }, ...more } },
    })
    // Its own account counts only for what the bot itself goes on with.
    const bot = this.#ofBot()
    const ofBot = (is: StandsIs) => (next.length > 0 && bot?.is === is ? [all(is, bot.what, bot)] : [])
    // Where nobody knows when its limit resets, only the user can go on.
    const lacks = bot?.is === 'needs' ? all('needs', bot.what, bot) : all('needs', NO_ACCOUNT, { opens: BOT_SETTINGS })
    const [soonest] = [...of('later'), ...ofBot('later')].toSorted(
      (a, b) => (a.stands.until ?? 0) - (b.stands.until ?? 0),
    )
    const { step, stands }: { step: KnownStep | null; stands: StepStands } =
      // What the engine sees counts before what the bot wrote.
      asks.find((one) => !one.stands.by) ??
      wrong[0] ??
      asks[0] ??
      works[0] ??
      (held && all('paused', held.what, { at: held.at })) ??
      (bot && isStill ? lacks : null) ??
      soonest ??
      of('waits')[0] ??
      [...of('paused'), ...ofBot('paused')][0] ??
      (full === null ? null : all('waits', full)) ??
      next[0] ??
      of('off')[0] ??
      all('look', NO_REASON, { opens: { kind: 'chat' }, still: true })
    const name = (one: KnownStep) => inLine(nameOfStep(one), NAME)
    const some = (steps: typeof open) => (steps[0] ? { step: name(steps[0].step), of: steps.length } : null)
    // What went wrong in one of the tasks of a step stands beside what counts more there.
    const isBeside = stands.is === 'needs' || stands.is === 'works'
    const after = next.find((one) => one.step !== step)
    const goesOn = some(works)
    const detail = stands.detail && inLine(stands.detail, QUESTION)
    return {
      ...{ ...stands, detail, step: step && name(step), next: after ? name(after.step) : null },
      works: goesOn && works[0]?.stands.still ? { ...goesOn, still: true } : goesOn,
      also: some(isBeside ? open.filter(({ isWrongIn }) => isWrongIn) : stands.is === 'look' ? asks : []),
    }
  }

  /**
   * Whether what is known of its steps says why nothing goes on in a goal now, so that nobody has to look: something comes
   * by itself, or the user paused it or put all of it off. Never while something in it failed or needs the user, which that
   * would hide.
   */
  isHeld(steps: readonly KnownStep[]): boolean {
    // A task that something waits for elsewhere has called the user itself with what it asks, as one of its own.
    if (steps.some(({ now: { stands } }) => this.#asksItself(stands))) return true
    const is = steps.flatMap(({ now: { stands } }) => stands?.is ?? [])
    if (is.includes('look') || is.includes('needs')) return false
    // They paused the account with which the bot would go on.
    if (is.includes('next') && this.#ofBot()?.is === 'paused') return true
    return is.some((one) => WAITS.includes(one)) || (is.length > 0 && is.every((one) => one === 'off'))
  }

  #asksItself(stands: StepStands | undefined): boolean {
    if (stands?.is !== 'needs' || stands.opens?.kind !== 'task') return false
    const chat = this.#store.listChats(stands.opens.workspaceId).at(-1)
    const state = chat && this.#known.stateOf?.(chat)
    return chat !== undefined && state !== undefined && this.#hasCalled(chat, state)
  }

  /**
   * Whether nothing goes on in these steps, and nothing says why. A turn that says nothing may be at a long command, so it
   * counts as one that goes on, but not where something else failed or needs the user, which that would hide.
   */
  isStill(steps: readonly KnownStep[]): boolean {
    const all = steps.flatMap(({ now: { stands } }) => stands ?? [])
    const calls = all.some(({ is }) => is === 'look' || is === 'needs')
    return !this.isHeld(steps) && !all.some(({ is, still }) => is === 'works' && !(still && calls))
  }

  /** The steps of a goal in which nothing goes on: where nothing else says why, the one that comes next needs a look. */
  whenStill(steps: readonly KnownStep[]): KnownStep[] {
    const next = steps.filter(({ now: { stands } }) => stands?.is === 'next')
    const isSaid =
      this.#known.problem !== null ||
      steps.some(({ now: { stands } }) => stands?.is === 'look' || stands?.is === 'needs')
    const isBegun = (step: KnownStep) => step.now.stands?.what !== NOT_BEGUN
    // What has come and moved nothing says more than that nobody began.
    const one = isSaid ? undefined : (next.find(isBegun) ?? next[0])
    return steps.map((step) => {
      const { now } = step
      if (step !== one || !now.stands) return step
      const what = isBegun(step) ? `${now.stands.what}, and nothing has gone on since` : NOBODY_BEGAN
      const opens = (isBegun(step) ? now.stands.opens : null) ?? { kind: 'chat' as const }
      return { ...step, now: { ...now, stands: { ...now.stands, is: 'look', what, opens, still: true } } }
    })
  }
}

/** What stands at a step once that for which it waited has come, or did not for long. `what`: as the bot is told of it. */
export function cameWords({ for: waited, since }: Wait, what: string, now: number): string {
  if ('at' in waited) return TIME_HAS_COME
  if (now - since <= LONGEST_MS) return what
  const it = 'release' in waited ? 'the next release' : `#${waited.pull}`
  return `Has waited a month for ${it} of ${inLine(waited.repo, NAME)}`
}

/** Since when Vecdo knows that a pull request is over, which GitHub may have said only later. */
const overAt = ({ endedAt, since }: KnownPull) => Math.max(endedAt ?? 0, since)

const same = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase()

/** What the user has to do, as one phrase with what it is about, for who does not know `stands`. */
const inWords = ({ is, what, detail }: StepStands): string =>
  is === 'needs' && detail !== null ? `${what} “${inLine(detail, QUESTION)}”` : what

/** Whether the engine knows something against the work of a task. */
const isWrong = ({ is }: StepNow) => is === 'stuck' || is === 'look'
/** Whether something goes on there by itself now. */
export const isMoving = ({ is }: StepNow): boolean => is === 'works' || is === 'checks'
/**
 * Whether the user paused only the account with which a task works, or with which it would hear of others. That says
 * nothing of the task, so it holds back no word of what failed or needs them beside it.
 */
export const isByAccount = ({ is, what, opens }: StepStands): boolean =>
  is === 'paused' && (what === WITH_ACCOUNT || opens?.kind === 'accounts')
/** Whether all that is left is that somebody merges it. */
const isMerge = (stands: StepStands | undefined) => stands?.is === 'needs' && stands.opens?.kind === 'pull'
/** What counts more than what the bot wrote of a step. */
const COUNTS: readonly StandsIs[] = ['needs', 'look', 'works']

const labelOf = ({ label }: Pick<Account, 'label'>) => `“${inLine(label, NAME)}”`
const opensTask = ({ workspaceId }: Pick<Chat, 'workspaceId'>) => ({ kind: 'task' as const, workspaceId })

/** Its page, by the address that GitHub gave. */
const opensPull = ({ workspaceId, number, url }: KnownPull): StepStands['opens'] =>
  url.startsWith('https://') ? { kind: 'pull', number, url } : opensTask({ workspaceId })

/** What a task needs from the user, as something to do, with what it asks. `wrong`: what the engine knows against it. */
function asksOf(
  { what, waitsFor, detail, asks }: TaskState,
  wrong: string | null,
): [what: string, more: Pick<StepStands, 'detail'>] {
  const says = what ?? 'Waits for your answer'
  // Its chat says what is in the way and what to press.
  if (detail === null || (waitsFor === 'you' && !asks)) return [says, { detail: null }]
  if (wrong !== null) return [`${wrong}, and asks you`, { detail }]
  if (waitsFor === 'step') return ['Say yes or no to', { detail }]
  if (waitsFor === 'you') return ['Do', { detail }]
  const more = (asks?.count ?? 1) - 1
  return [more > 0 ? `Answer ${more + 1} questions, first` : 'Answer', { detail }]
}

/**
 * Of a task and those that it split off, what counts first. One that failed is its main chat's to see to while something
 * moves in the others, and what went wrong in the main chat itself nobody else sees to.
 */
export function firstOf([own, ...parts]: readonly StepNow[]): StepStands | undefined {
  const all = [own, ...parts].flatMap((one) => one?.stands ?? [])
  const first = (...order: StandsIs[]) => order.flatMap((is) => all.find((one) => one.is === is) ?? [])[0]
  return (
    first('needs') ??
    (own?.stands?.is === 'look' ? own.stands : undefined) ??
    all.find(({ is, still }) => is === 'works' && !still) ??
    first('look', 'works', 'later', 'waits', 'paused', 'next', 'off')
  )
}
