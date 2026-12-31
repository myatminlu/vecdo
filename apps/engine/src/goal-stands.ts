import {
  type Account,
  type Chat,
  type GoalStands,
  isStepOver,
  NOT_BEGUN,
  type StandsIs,
  type StepNow,
  type StepStands,
  stateOf,
  type TaskState,
  tightestLimit,
} from '@vecdo/protocol'
import type { GoalsKnown } from './bot-goals.ts'
import { LONGEST_MS, type Wait, type WaitFor } from './bot-waits.ts'
import type { KnownPull, KnownStep, Store } from './store.ts'
import { inLine, lowerFirst } from './vecdo-bot-lines.ts'
import { isOver, nameOf } from './vecdo-bot-pulls.ts'
import { botRules, brokenLogin, closedFor, type LoginRules, PAUSED, taskModelOf } from './vecdo-bot-rules.ts'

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
//   what is wrong there (`#after`), or its line says that something in it does.
// - The words of a step or of an agent look like a button or a link. A button opens only an id of the engine or an address
//   that GitHub gave, and these words are never read for it.

const AS_PLANNED = 'As planned'
const WAITS_FOR_THEM = 'Waits for you'
const TIME_HAS_COME = 'Its time has come'
const NO_ACCOUNT = 'Give Vecdo Bot an account to work on'
const BOT_SETTINGS = { kind: 'settings' as const }
const ACCOUNTS = { kind: 'accounts' as const }
const OWN_LIMIT = 'The limit of its account resets'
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

/** One look at the goals. What more than one step needs is read once. */
export class StandsLook {
  readonly #store: Store
  readonly #known: GoalsKnown
  readonly #now: number
  #unasked: ReadonlySet<string> | null = null
  #logins: LoginRules | null = null
  #seen: readonly KnownPull[] | null = null

  constructor(store: Store, known: GoalsKnown, now: number) {
    this.#store = store
    this.#known = known
    this.#now = now
  }

  // ---- A task ----

  /**
   * How a task stands, with who has to do something next. `own`: what became of its work. It counts as one that waits also
   * where only its state knows for what, or where it called the user itself with what it asks. `parts`: the tasks that it
   * split off, which say themselves what they wait for and what went wrong in them. `isPart`: it is such a one, for which
   * its main chat still waits when its work is done, like until its pull request goes in.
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
    if (isDone) return state.is === 'done' ? own : { ...own, stands: this.#standsOf(chat, state, own, pull) }
    const found = this.#standsOf(chat, state, own, pull)
    const isTheirs = !isWrong(own) && state.is === 'problem' && parts.some(({ stands }) => stands?.is === 'look')
    const stands: StepStands = isTheirs ? { ...found, is: 'waits', detail: null } : found
    // While nobody asks the user, what it asks has called nobody.
    const isUncalled = stands.is === 'needs' && this.#isUnasked(chat.id)
    if (own.is === 'checks' || (own.is === 'waits' && !isUncalled)) return { ...own, stands }
    // A turn in which nothing moves counts as one that works for long, but nothing has gone on there since.
    if (stands.is === 'works') return isWrong(own) ? { ...own, stands } : { ...own, is: 'works', stands }
    if (stands.is === 'look') return { ...own, is: own.is === 'stuck' ? 'stuck' : 'look', what: stands.what, stands }
    const hasCalled = state.is === 'needs' && (state.asks !== undefined || state.waitsFor === 'answer')
    const isBelow = isTheirs || state.waitsFor === 'tasks'
    const waits = !isBelow && (stands.is === 'later' || stands.is === 'waits' || stands.is === 'paused')
    if (waits || (hasCalled && !isUncalled))
      return { ...own, is: 'waits', what: inWords(stands), until: stands.until, stands }
    // What failed stays so, also while it needs the user for something else.
    return isWrong(own) ? { ...own, stands } : { ...own, is: 'open', stands }
  }

  /** `above`: the pull requests that wait for this one. */
  #standsOf(
    chat: Chat,
    state: TaskState,
    own: StepNow,
    pull: KnownPull | undefined,
    above: readonly KnownPull[] = [],
  ): StepStands {
    const { is, waitsFor, what, detail } = state
    const as = (now: StandsIs, words: string, more: Partial<StepStands> = {}): StepStands => {
      const opens = { kind: 'task' as const, workspaceId: chat.workspaceId }
      return { ...{ is: now, what: words, detail: null, at: state.at, until: null, opens }, ...more }
    }
    const wrong = isWrong(own)
    // What goes on at a time also without an answer holds nothing up.
    if (is === 'needs' && state.until === undefined) return as('needs', ...asksOf(state, wrong ? own.what : null))
    if (own.is === 'checks') return as('waits', (waitsFor === 'checks' && what) || own.what, { at: own.at })
    if (is === 'works' || waitsFor === 'command' || (own.is === 'works' && is !== 'problem')) {
      const still = this.#stillSince(chat, state)
      return as('works', what ?? (wrong ? 'Works on it' : own.what), still === null ? {} : { at: still, still: true })
    }
    // At a limit it goes on by itself, also while nobody knows yet when that resets.
    if (wrong && waitsFor !== 'limit')
      return as('look', own.what, { at: own.at, detail: is === 'problem' ? detail : null })
    if (is === 'stopped') return as('paused', own.what)
    if (is === 'paused') return as('paused', what ?? own.what)
    if (waitsFor === 'pull' && pull) return this.#goesIn(pull, !this.#isUnasked(chat.id), above)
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
  #goesIn(pull: KnownPull, isAsked: boolean, above: readonly KnownPull[] = []): StepStands {
    const { state, conflicts, draft, since: at } = pull
    const name = nameOf(pull)
    const as = (is: StandsIs, what: string): StepStands => ({
      ...{ is, what, detail: null, at, until: null, opens: opensPull(pull) },
    })
    if (state === 'red') return as('look', `Checks failed on ${name}`)
    if (conflicts) return as('look', `${name} has conflicts`)
    if (state === 'running') return as('waits', `Checks run on ${name}`)
    if (draft) return as('next', `${name} is a draft`)
    const first = this.#pulls().find(
      (one) => !isOver(one) && one.repo === pull.repo && one.branch !== undefined && one.branch === pull.base,
    )
    if (first && !above.includes(first))
      return this.#after(first, `${name} goes in after ${nameOf(first)}`, [...above, pull])
    const stood = this.#now - Math.max(at, this.#known.awakeSince)
    if (isAsked || stood >= this.#known.stuckMs) return as('needs', `Merge ${name}`)
    return as('next', state === 'green' ? `${name} is green, not merged yet` : `${name} is open, without checks`)
  }

  /**
   * How something stands that goes on only after a pull request, by how the task of that stands: whoever has to do
   * something there has it here too, and nothing just waits for what failed or does not go on. `words`: that it waits.
   */
  #after(pull: KnownPull, words: string, above: readonly KnownPull[] = []): StepStands {
    const chat = this.#store.listChats(pull.workspaceId).at(-1)
    const state = chat && this.#known.stateOf?.(chat)
    const open: StepNow = { is: 'open', what: nameOf(pull), at: null, until: null, pull: null }
    const stands = chat && state ? this.#standsOf(chat, state, open, pull, above) : this.#goesIn(pull, true, above)
    if (stands.is === 'needs') return stands
    if (stands.is === 'look' || stands.is === 'next') return { ...stands, what: `${words}: ${lowerFirst(stands.what)}` }
    return { is: 'waits', what: words, detail: null, at: pull.since, until: null, opens: opensPull(pull) }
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
    const ended = pull.endedAt ?? pull.since
    if (pull.state === 'merged') return as('next', `${name} was merged`, { at: ended, opens })
    if (pull.state === 'closed') return as('look', `${name} was closed and not merged`, { at: ended, opens })
    const words = `Waits for ${green ? 'the checks of ' : ''}${name}`
    const stands = this.#after(pull, words)
    // That somebody has to merge it is nothing of what waits for its checks alone.
    const isChecked = green && (stands.is === 'next' || (stands.is === 'needs' && stands.opens?.kind === 'pull'))
    return stands.is === 'waits' || isChecked ? as('waits', words, { opens }) : { stands, isOver: false }
  }

  // ---- An account ----

  /** How a step stands that waits for an account. `before`: how it stood at the last look. */
  #afterAccount(name: string | null, at: number, before: StepStands | undefined): Written {
    this.#logins ??= botRules(this.#store, this.#now)
    const rules = this.#logins
    const now = this.#now
    const as = (is: StandsIs, what: string, more: Partial<StepStands> = {}): Written =>
      written({ ...{ is, what, detail: null, at, until: null, opens: null }, ...more })
    const nameOfIt = ({ label }: Pick<Account, 'label'>) => `“${inLine(label, NAME)}”`
    const accounts = this.#store
      .listAccounts()
      .filter(({ id, label, removedAt }) =>
        name === null ? rules.logins.includes(id) : removedAt === null && same(label) === same(name),
      )
    if (accounts.length === 0)
      return name === null
        ? as('needs', NO_ACCOUNT, { opens: BOT_SETTINGS })
        : as('waits', `Waits for the account ${nameOfIt({ label: name })}`, { by: 'bot' })
    const model = (account: Account) => taskModelOf(this.#store, account)
    const closed = accounts.flatMap((account) => {
      const why = closedFor(account, model(account), rules, now)
      return why === null ? [] : [{ account, why }]
    })
    if (closed.length < accounts.length) {
      const what = `${name === null ? 'An account' : nameOfIt({ label: name })} can be used again`
      // Nobody wrote down when that came, so it counts from the first look that sees it.
      return as('next', what, { at: (before?.what.startsWith(what) && before.at) || now })
    }
    // They paused it, or it has a limit, which resets by itself. All else the user has to do something about.
    const paused = closed.filter(({ why }) => why === PAUSED)
    const limited = closed.filter(
      ({ account }) => rules.logins.includes(account.id) && brokenLogin(account, now) === null,
    )
    const ends = [
      ...paused.map(({ account }) => ({ until: account.pause?.until, what: `The pause of ${nameOfIt(account)} ends` })),
      ...limited.map(({ account }) => ({
        until: tightestLimit(account.info?.limits ?? [], model(account), now)?.resetsAt,
        what: `The limit of ${nameOfIt(account)} resets`,
      })),
    ].flatMap(({ until, what }) => (until && until > now ? [{ until, what }] : []))
    const [first] = ends.toSorted((a, b) => a.until - b.until)
    if (first) return as('later', first.what, { until: first.until })
    const [one] = limited
    if (one) return as('waits', `${nameOfIt(one.account)} ${one.why.replace('kept for the owner', 'kept for you')}`)
    const broken = closed.find((other) => !paused.includes(other))
    if (!broken) {
      const names = paused.map(({ account }) => nameOfIt(account)).join(' and ')
      return as('paused', `You paused ${names}`, { opens: ACCOUNTS })
    }
    const { account, why } = broken
    const ticked = account.kind === 'key' ? (rules.keys ?? []) : rules.logins
    const opens = ticked.includes(account.id) ? ACCOUNTS : BOT_SETTINGS
    return as('needs', `${nameOfIt(account)} ${why}`, { opens })
  }

  // ---- A step ----

  /**
   * A step with how it stands. `before`: how it stood at the last look. `isGone`: its goal was taken off the list, and with
   * it what the bot wrote of the step.
   */
  withStands(step: KnownStep, before: StepStands | undefined, isGone: boolean): KnownStep {
    const { now } = step
    // What the bot ticked and its proofs say is over waits for nothing more, whatever its tasks still show.
    if (isStepOver(now.is)) return now.stands ? { ...step, now: { ...now, stands: undefined } } : step
    const none = { detail: null, at: now.at, until: null, opens: null }
    // Without a task, or of one that was deleted.
    const task: StepStands = now.stands ?? { ...none, is: now.is === 'open' ? 'next' : 'look', what: now.what }
    const stands = isGone ? task : this.#ofWritten(step, task, before)
    if (now.is !== 'open' || stands.is === 'next') return { ...step, now: { ...now, stands } }
    // For who does not know `stands`.
    return { ...step, now: { ...now, is: 'waits', what: inWords(stands), until: stands.until, stands } }
  }

  /**
   * A step with what the bot wrote of it, where its task has ended well, only waits for a merge, or is not there at all.
   * That what it waited for has come counts only while the engine knows of nothing that came after that.
   */
  #ofWritten(step: KnownStep, task: StepStands, before: StepStands | undefined): StepStands {
    const isMerge = task.is === 'needs' && task.opens?.kind === 'pull'
    if (task.is !== 'next' && !isMerge) return task
    const said = this.#written(step, task, isMerge, before)
    const { stands, isOver } = said.find((one) => !one.isOver) ?? said[0] ?? written(task)
    const isBefore = step.chatId !== null && (stands.at ?? 0) < (task.at ?? 0)
    return isOver && (isMerge || isBefore) ? task : stands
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

  /** When something came for which a step waited, 0 for none. */
  cameAt({ mark, came, now: { stands } }: KnownStep): number {
    return (mark || came) && stands?.is === 'next' ? (stands.at ?? 0) : 0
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
    const { held, problem } = this.#known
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
    const resets = next.length > 0 && problem?.until ? [all('later', OWN_LIMIT, { until: problem.until })] : []
    const [soonest] = [...of('later'), ...resets].toSorted((a, b) => (a.stands.until ?? 0) - (b.stands.until ?? 0))
    const { step, stands }: { step: KnownStep | null; stands: StepStands } =
      // What the engine sees counts before what the bot wrote.
      asks.find((one) => !one.stands.by) ??
      wrong[0] ??
      asks[0] ??
      works[0] ??
      (held && all('paused', held.what, { at: held.at })) ??
      (problem && isStill ? all('needs', NO_ACCOUNT, { opens: BOT_SETTINGS }) : null) ??
      soonest ??
      of('waits')[0] ??
      of('paused')[0] ??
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
    const is = steps.flatMap(({ now: { stands } }) => stands?.is ?? [])
    if (is.includes('look') || is.includes('needs')) return false
    return is.some((one) => WAITS.includes(one)) || (is.length > 0 && is.every((one) => one === 'off'))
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

const same = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase()

/** What the user has to do, as one phrase with what it is about, for who does not know `stands`. */
const inWords = ({ is, what, detail }: StepStands): string =>
  is === 'needs' && detail !== null ? `${what} “${inLine(detail, QUESTION)}”` : what

/** Whether the engine knows something against the work of a task. */
const isWrong = ({ is }: StepNow) => is === 'stuck' || is === 'look'

/** Its page, by the address that GitHub gave. */
const opensPull = ({ workspaceId, number, url }: KnownPull): StepStands['opens'] =>
  url.startsWith('https://') ? { kind: 'pull', number, url } : { kind: 'task', workspaceId }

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
