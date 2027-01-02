import { randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'
import type { BotCheck, Decision, Turn } from '@vecdo/protocol'
import { allows } from './aside.ts'
import { saidOf } from './authority.ts'
import type { Checker } from './checker.ts'
import { TurnEnded } from './decisions.ts'
import type { GitHub, MergeMethod, PullCheck, PullNow } from './github.ts'
import { runsForEachPull } from './github-workflows.ts'
import { changesItsChecks, type Files, filesAt, goesLive } from './goes-live.ts'
import {
  andList,
  askInFull,
  bringIn,
  ciDidNotRun,
  ciFailed,
  ciStillRuns,
  goesLiveNow,
  isMergedAlready,
  LEADS_AGAIN,
  MERGE_ALONE,
  mendFirst,
  mergedItself,
  namesOldCommit,
  notMergedYet,
  notUsedUp,
  PUSHED_MEANWHILE,
} from './instructions.ts'
import { DIGITS, isOf } from './letters.ts'
import {
  type Asleep,
  type Found,
  type Green,
  MergeCard,
  type Merging,
  messageOf,
  NO_CHECKS_MS,
  POLL_MS,
  pause,
  WAIT_MS,
} from './merging.ts'
import { plainWords } from './open-here.ts'
import type { Order } from './order.ts'
import { MERGE_PULL, MERGES } from './policy.ts'
import type { Dialect } from './shell.ts'
import type { StandingOrder } from './standing-order.ts'
import { staysTheirs } from './stays-yours.ts'
import type { Store } from './store.ts'
import { takesData } from './takes-data.ts'
import { isNew, ToldOnce } from './told-once.ts'
import { clock } from './vecdo-bot-board.ts'
import { inLine } from './vecdo-bot-lines.ts'
import { weakensChecks } from './weakens-checks.ts'

// While the user handed over everything and is not asked, a task that Vecdo Bot leads may have its own pull request merged
// into the main branch, as the owner decided on 2026-12-24 (E2). Its agent asks for that with `gh pr merge`, and the line
// is only a request: it never runs. The engine checks all of the rule itself, never by what the task says, and merges
// itself, exactly the commit that it checked:
//
// - The user is not asked now: at every look, and in the moment of the merge.
// - It is the task's own pull request, of its own branch, in the repository of its project (`Merging.find`), and it
//   changes nothing of what checks it.
// - Vecdo's checks, a review of all that it brings in, and every check on GitHub passed on that commit, also each workflow
//   that has to run for it, and nothing conflicts. What did not run, still runs, was skipped where it may count, or
//   what nobody can tell is not green.
// - As far as GitHub shows, nothing goes live with it (goes-live.ts), unless their order to finish everything stands
//   (standing-order.ts): then it may, one after the other in each repository, each once the main branch is well after the
//   last one, and never with a change of a database that takes data away.
// - The independent check, which sees what the user wrote themselves, finds nothing in it against this (checker.ts), and
//   where they answered to this merge before, that was not a no in the end.
//
// What its agent can do something about, it is told, once for the same commit. All else is set aside for the user, as
// everything that is theirs (authority.ts), also what "Always" let go before, which they said while they looked on. But
// where they gave the project Full access, they gave away merging there, so what this rule alone leaves goes on as its
// line stands, once it was looked at for that (access-merges.ts). What holds also then says so (`holds`).
//
// A merge that they let its task do from their list runs as its line stands there (let-do.ts), and nothing adds to it what
// the engine adds when it merges itself. So only a line that says all of it comes onto the list: which pull request, how it
// is merged, and which commit, so that what they read is what is merged, or nothing. Its agent is told that line, and asks
// for it itself.

/** What becomes of a line that merges a pull request while the user is not asked. */
export type Answer =
  /** What its agent is told instead: that it is merged, or what comes first. `theirs`: it is the user's, asked in full. */
  | { told: string; theirs?: true }
  /**
   * It is the user's, for `aside`. `dropped`: the same merge, which they took off their list already, by its id. `holds`:
   * nothing that they allowed for the whole project lets it go either.
   */
  | { aside: string; dropped?: string; holds?: true }

/**
 * Why a pull request is not merged. `work`: what its agent does first. Without it, it is the user's. `done`: it is merged
 * already, which `work` says, and nobody has to do anything. `read`: how far the independent check read what the user
 * wrote, see `#lastRead`. `holds`: see `Answer`.
 */
interface Not {
  why: string
  work?: string | undefined
  done?: boolean | undefined
  read?: number | undefined
  holds?: true | undefined
}

/** What a line that asks for one merge names, each `null` where it does not say it. */
interface Asked {
  /** The pull request: its number, its address or its branch. */
  which: string | null
  repo: string | null
  commit: string | null
  /** How it is merged. Also `null` where it says more than one way, of which `gh` takes none. */
  way: MergeMethod | null
}

/** The ways to merge, by the option of `gh` for each. */
const WAYS: Readonly<Record<string, MergeMethod>> = {
  ...{ '--merge': 'merge', '-m': 'merge', '--squash': 'squash', '-s': 'squash', '--rebase': 'rebase', '-r': 'rebase' },
}
const FULL_COMMIT = /^([0-9a-f]{40}|[0-9a-f]{64})$/i

/**
 * What a line asks for that is the merge of one pull request and nothing else: `gh pr merge`, plain, with no option but
 * those that say which one and how. `null` for every other line, like one that deletes a branch, goes around the rules
 * with `--admin`, merges later with `--auto`, or does something before or after it.
 */
export function mergeIn(line: string, shell: Dialect): Asked | null {
  const words = plainWords(line, shell)?.map(({ text }) => text) ?? []
  if (words.splice(0, 3).join(' ') !== 'gh pr merge') return null
  const asked: Asked = { which: null, repo: null, commit: null, way: null }
  const ways = new Set<MergeMethod>()
  while (words.length > 0) {
    const word = words.shift() ?? ''
    const way = Object.hasOwn(WAYS, word) ? WAYS[word] : undefined
    if (way) {
      ways.add(way)
      continue
    }
    const [, option, joined] = /^(--repo|-R|--match-head-commit)(?:=(.*))?$/.exec(word) ?? []
    if (option) {
      const value = joined ?? words.shift()
      const name = option === '--match-head-commit' ? 'commit' : 'repo'
      if (!value || asked[name] !== null) return null
      asked[name] = value
    } else if (word === '' || word.startsWith('-') || asked.which !== null) return null
    else asked.which = word
  }
  const [way = null] = ways
  return { ...asked, way: ways.size === 1 ? way : null }
}

/** The number of the pull request that a line names, by itself or at the end of its address, `null` where it has none. */
export function numberIn({ which }: Pick<Asked, 'which'>): number | null {
  const last = which?.split('/').at(-1) ?? ''
  const digits = last.startsWith('#') ? last.slice(1) : last
  const number = isOf(digits, DIGITS) ? Number(digits) : 0
  return number > 0 && Number.isSafeInteger(number) ? number : null
}

/** The line that merges what was found, and nothing else: in the way that the engine takes too, and exactly this commit. */
export const lineOf = ({ repo, pr, head, methods }: Pick<Found, 'repo' | 'pr' | 'head' | 'methods'>): string =>
  `gh pr merge ${pr.number} --repo ${repo} --${methods[0] ?? 'merge'} --match-head-commit ${head}`

/**
 * Whether a line merges as it stands: `gh` asks how where the line does not say it, and nobody answers there, and without
 * the commit it would merge whatever was pushed by then. `found`: the pull request that it is about, where that is known.
 */
export function saysAll({ which, commit, way }: Asked, found: Pick<Found, 'head' | 'methods'> | null): boolean {
  if (which === null || way === null || commit === null || !FULL_COMMIT.test(commit)) return false
  if (!found) return true
  return commit.toLowerCase() === found.head && (found.methods.length === 0 || found.methods.includes(way))
}

/** Whether two lines about the same pull request are the same merge in other words, like for its next commit. */
const isSameWay = (one: Asked, other: Asked): boolean => one.way === null || other.way === null || one.way === other.way

/** Whether what a line names is the pull request that was found for the task. */
export function isAbout({ which, repo }: Pick<Asked, 'which' | 'repo'>, found: Pick<Found, 'repo' | 'pr'>): boolean {
  const { number, url, headRefName } = found.pr
  const plain = (text: string) =>
    text
      .toLowerCase()
      .replace(/^https?:\/\/(www\.)?/, '')
      .replace(/^github\.com\//, '')
      .replace(/(\.git)?\/?$/, '')
  const names = [String(number), `#${number}`, headRefName]
  return (
    (which === null || names.includes(which) || plain(which) === plain(url)) &&
    (repo === null || plain(repo) === plain(found.repo))
  )
}

/** A workflow of the main branch that has to have passed, and by which event. */
export interface Needed {
  path: string
  name: string
  event: 'pull_request' | 'push'
}

/** What a step of the card says now. `passed`: what the one before it says, once all checks passed. */
interface Shown {
  step: 'github' | 'conflicts'
  text: string
  passed?: string
}

/** How a pull request stands on GitHub by one look at it. */
export type Standing =
  | { is: 'green'; passed: string }
  /** For checks that run, or for GitHub, which has to work something out. `not`: what it is when that does not end. */
  | (Shown & { is: 'waits'; for: 'checks' | 'github'; not: Not })
  | (Shown & { is: 'not'; not: Not })

/** Whether GitHub says that all of a pull request is green, on exactly the commit `head`, for a merge into `base`. */
export function standingOf(
  now: PullNow,
  { head, base, needed }: { head: string; base: string; needed: readonly Needed[] },
): Standing {
  const { number, checks, mergeStateStatus: status } = now
  const not = (step: Shown['step'], text: string, why: string, work?: string, done?: boolean): Standing => ({
    ...{ is: 'not', step, text },
    not: { why, work, done },
  })
  if (now.state === 'MERGED') {
    const why = `Pull request #${number} was merged meanwhile.`
    return not('github', 'merged meanwhile', why, isMergedAlready(number, now.baseRefName), true)
  }
  if (now.state !== 'OPEN') return not('github', 'closed meanwhile', `Pull request #${number} was closed meanwhile.`)
  if (now.headRefOid !== head) {
    const why = `Something was pushed to pull request #${number} after it was checked.`
    return not('github', 'changed meanwhile', why, PUSHED_MEANWHILE)
  }
  if (now.isDraft) return not('github', 'a draft', `Pull request #${number} is a draft.`)
  if (now.baseRefName !== base || now.main.name !== base)
    return not('github', 'goes elsewhere', `Pull request #${number} does not go into ${base} any more.`)
  if (now.queued)
    return not('github', 'has a queue', `${base} is merged through a queue there, later and together with others.`)
  if (now.beside !== null) {
    const why = `Pull request #${now.beside} was open from the same branch too, so its checks may be those of that one.`
    return not('github', 'not alone', why)
  }
  const [reviewer] = now.changesAskedBy
  if (reviewer) return not('github', 'changes asked for', `${reviewer} asked for changes in a review on GitHub.`)
  // Without a merge that GitHub can try, most checks do not even start, so this comes before them.
  if (now.mergeable === 'CONFLICTING' || status === 'DIRTY')
    return not('conflicts', `conflicts with ${base}`, `It conflicts with ${base}.`, bringIn(base, true))
  if (status === 'BEHIND') {
    const why = `${base} has new commits, which GitHub wants in the pull request first.`
    return not('conflicts', `${base} went on`, why, bringIn(base, false))
  }

  const those = (state: PullCheck['state']) => checks.filter((check) => check.state === state)
  const namesOf = (some: { name: string }[]) => andList([...new Set(some.map(({ name }) => name))])
  const [failed, waiting, passed, skipped] = [those('failed'), those('waiting'), those('pass'), those('skipped')]
  if (failed.length > 0) {
    const names = namesOf(failed)
    return not('github', `${names} failed`, `${names} did not pass on GitHub.`, ciFailed(names))
  }
  const [never] = those('not-run')
  if (never) {
    const why = `GitHub could not run ${never.name}, like at the limit of its minutes, or before somebody approves it.`
    return not('github', `${never.name} could not run`, why)
  }
  const waits = (on: Shown, what: 'checks' | 'github', then: Not): Standing => ({
    ...{ is: 'waits', ...on, for: what, not: then },
  })
  if (waiting.length > 0) {
    const names = namesOf(waiting)
    const text = `${checks.length - waiting.length} of ${checks.length} checks done`
    const why = `${names} still ran after an hour.`
    return waits({ step: 'github', text }, 'checks', { why, work: ciStillRuns(names) })
  }
  // One whose jobs were all skipped ran too: that it was skipped is said below.
  const missing = needed.filter(
    ({ path, event }) =>
      ![...passed, ...skipped].some(({ workflow }) => workflow?.path === path && workflow.event === event),
  )
  if (missing.length > 0) {
    const names = namesOf(missing)
    const text = checks.length === 0 ? 'waits for its checks' : `waits for ${names}`
    const why = `${names} did not run on its newest commit, so nothing on GitHub shows that it works.`
    return waits({ step: 'github', text }, 'github', { why, work: ciDidNotRun(names) })
  }
  // Only these two run the code of the pull request, unlike a workflow that puts labels on it.
  if (!passed.some(({ workflow }) => workflow?.event === 'pull_request' || workflow?.event === 'push')) {
    const why = 'No CI ran for it on GitHub, so nothing there shows that it works.'
    return waits({ step: 'github', text: 'waits for its checks' }, 'github', { why })
  }
  // A workflow that has to run for it and skipped all of its jobs looked at nothing, like one that leaves out drafts.
  const idle = needed.find(
    ({ path, event }) => !passed.some(({ workflow }) => workflow?.path === path && workflow.event === event),
  )
  if (idle) {
    const why = `All of ${idle.name} was skipped, so nothing of it shows that this works.`
    return not('github', `${idle.name} was skipped`, why)
  }
  // A check that was skipped looked at nothing. It counts for nothing only where GitHub says which ones have to pass.
  const [unclear] = checks.some(({ required }) => required) ? skipped.filter(({ required }) => required) : skipped
  if (unclear) {
    const why = unclear.required
      ? `${unclear.name} has to pass there, and was skipped.`
      : `${unclear.name} was skipped, and the repository does not say which checks have to pass.`
    return not('github', `${unclear.name} was skipped`, why)
  }
  if (now.more) return not('github', 'has more checks', 'It has more checks on GitHub than Vecdo reads.')
  const all = `${passed.length} of ${checks.length} checks pass`
  if (now.rollup !== 'SUCCESS')
    return waits({ step: 'github', text: all }, 'github', { why: 'GitHub does not say that all of its checks passed.' })
  if (now.mergeable !== 'MERGEABLE' || (status !== 'CLEAN' && status !== 'HAS_HOOKS')) {
    const why =
      status === 'BLOCKED'
        ? 'The rules of the repository do not let it be merged yet, like without an approving review.'
        : 'GitHub could not tell whether it can be merged.'
    return waits({ step: 'conflicts', text: 'asks GitHub', passed: all }, 'github', { why })
  }
  return { is: 'green', passed: all }
}

/** What a merge is held to while the main branch is at `tip`. */
interface Rules {
  /** What goes live with it, where the order of the user to finish everything lets it, else `null`. */
  live: string | null
  tip: string
  /** Why it may not be merged whatever its checks say, else `null`. */
  why: string | null
  /** The files where the pull request parted from the main branch, as the id of their tree. */
  from: string
  needed: Needed[]
}

/** What an agent asks for: until it is not wanted any more, and by a run of its CLI that was told this already. */
interface Asking {
  signal: AbortSignal
  told: Set<string>
}

/** How often in a row GitHub may fail to answer while a merge waits for it. */
const UNHEARD = 5
/** How long the engine waits, when it ends, for a merge that GitHub was told of. */
const LAST_MS = 20_000

const STOPPED: Not = { why: 'The turn was stopped before Vecdo had merged it.' }
/** From now on they are asked as always. */
const TAKEN_BACK: Not = { why: 'You lead the task again.', work: LEADS_AGAIN }
/** Their order to finish everything ended while it was checked. */
const NO_ORDER: Not = { why: 'It goes live, and your word to finish everything does not count for it any more.' }
const UNWANTED = { why: 'You said no to this merge before, and wrote nothing in its chat since.', holds: true } as const

const unchecked = (error: unknown): Not => ({ why: `Vecdo could not check it: ${messageOf(error)}` })

/** What goes live with a merge by the order of the user to finish everything. */
interface Live {
  /** Nothing else goes live there until this one is over. */
  holds: boolean
  says: string | null
  /** What is broken on the main branch, which this one may mend. */
  broken: string | null
}

/** Whether what was set aside would run in another folder than that of its task, so for another repository. */
const isElsewhere = ({ aside }: Pick<Decision, 'aside'>) => aside?.folder !== undefined && isAbsolute(aside.folder)

/** How a merge is taken back, by how it was merged. */
function wayBack(method: MergeMethod | null, commit: string | null): string {
  const revert =
    commit && method !== 'rebase' && `git revert ${method === 'merge' ? '-m 1 ' : ''}${commit.slice(0, 10)}`
  return `To take it back, press Revert on the pull request on GitHub${revert ? `, or use ${revert}` : ''}.`
}

export class OwnMerges {
  readonly #store: Store
  readonly #github: Pick<GitHub, 'look' | 'query' | 'textAt' | 'parted' | 'pullNow'>
  readonly #merging: Pick<Merging, 'find' | 'putIn'>
  readonly #green: Green
  readonly #checker: Pick<Checker, 'check'>
  readonly #order: Pick<StandingOrder, 'forTask' | 'mainNow' | 'factsOf'> | null
  readonly #whyNot: (turn: Turn) => string | null
  readonly #asleep: Asleep
  readonly #note: (text: string, chatId: string) => void
  readonly #pollMs: number
  readonly #waitMs: number
  readonly #noChecksMs: number
  /** What is asked for now, also what waits for another one of its workspace. */
  readonly #asking = new Set<{ turnId: string; stop: AbortController }>()
  /** The merges that are verified now, by the workspace of the task: one at a time. */
  readonly #running = new Map<string, { line: string; done: Promise<Answer> }>()
  /**
   * What the agent of a turn was told, each once: what to do first for a commit, and to say all of the merge in its line.
   * Not how often, as the owner asked on 2026-12-26: it may do better as often as it takes, but what it asks once more
   * without having changed anything is the user's, so that nothing goes round for ever.
   */
  readonly #told = new ToldOnce()
  /**
   * Why the merge of a commit is the user's, for the line in full that the agent of a turn was told to ask with. It counts
   * until they write something (`read`), which may change it.
   */
  readonly #theirs = new Map<string, { head: string; why: string; read: number; holds?: true | undefined }>()
  /** The repositories in which something goes live now by the order of the user: one after the other in each. */
  readonly #goesLive = new Set<string>()
  /** The merges that GitHub was told of and that are not written down yet. */
  readonly #going = new Set<Promise<unknown>>()

  constructor(parts: {
    store: Store
    github: Pick<GitHub, 'look' | 'query' | 'textAt' | 'parted' | 'pullNow'>
    merging: Pick<Merging, 'find' | 'putIn'>
    green: Green
    checker: Pick<Checker, 'check'>
    /** Their order to finish everything, by which a merge may also go live. */
    order?: Pick<StandingOrder, 'forTask' | 'mainNow' | 'factsOf'> | undefined
    /** Why nothing is done for the user in a turn now, like after a trip wire of Vecdo Bot, else `null`. */
    whyNot: (turn: Turn) => string | null
    asleep?: Asleep | undefined
    /** Writes what was merged into the log of Vecdo Bot, where the user sees all that was done for them. */
    note: (text: string, chatId: string) => void
    /** Shorter in tests. */
    pollMs?: number | undefined
    waitMs?: number | undefined
    noChecksMs?: number | undefined
  }) {
    this.#store = parts.store
    this.#github = parts.github
    this.#merging = parts.merging
    this.#green = parts.green
    this.#checker = parts.checker
    this.#order = parts.order ?? null
    this.#whyNot = parts.whyNot
    this.#asleep = parts.asleep ?? ((_, wait) => wait())
    this.#note = parts.note
    this.#pollMs = parts.pollMs ?? POLL_MS
    this.#waitMs = parts.waitMs ?? WAIT_MS
    this.#noChecksMs = parts.noChecksMs ?? NO_CHECKS_MS
  }

  /**
   * What becomes of a `line` that merges a pull request: it is never run while the user is not asked. `null` where they
   * are asked as always. Throws `TurnEnded` for a turn that ends or is stopped meanwhile, so that nothing of it goes on or
   * is set aside. `folder`: where it would run, from the folder of the task (`placeIn` in decisions.ts).
   */
  async instead(
    turn: Turn,
    line: string,
    { folder, dialect }: { folder: string | null; dialect: Dialect },
  ): Promise<Answer | null> {
    const { workspaceId } = this.#store.getChat(turn.chatId)
    const own = { turnId: turn.id, stop: new AbortController() }
    const { signal } = own.stop
    const told = this.#told.of(turn.id)
    this.#asking.add(own)
    try {
      for (let other = this.#running.get(workspaceId); other; other = this.#running.get(workspaceId)) {
        const { done } = other
        const answer = await this.#asleep(turn, () => done.catch(() => null))
        // The same asked twice at once has one answer.
        if (answer && other.line === line && !signal.aborted) return answer
      }
      if (signal.aborted || this.#store.findTurn(turn.id)?.status !== 'running') throw new TurnEnded()
      if (!this.#store.withoutAsking(turn.chatId)) return null
      const asked = folder !== null && isAbsolute(folder) ? null : mergeIn(line, dialect)
      const done = this.#answer(turn, asked, { signal, told })
      this.#running.set(workspaceId, { line, done })
      return await done.finally(() => this.#running.delete(workspaceId))
    } finally {
      this.#asking.delete(own)
    }
  }

  /**
   * What becomes of a `line` that the user let its task do from their list (let-do.ts), whoever leads the task now. It is
   * theirs, and runs as it stands, but for a plain merge that does not say all of it, like what older versions put there:
   * it would merge nothing, and use up what they allowed, or merge what was pushed after they read it.
   */
  asLet(line: string, dialect: Dialect): Answer {
    const asked = mergeIn(line, dialect)
    if (asked && !saysAll(asked, null)) return { told: notMergedYet(`${notUsedUp} ${askInFull(null)}`) }
    return { aside: 'It is no merge that Vecdo does itself.' }
  }

  /**
   * Why a pull request is not merged while the user is not asked, whatever they allowed for the whole project, else
   * `null`: nothing is done for them now, they keep merging for themselves, or they said no to it, in the task that asks
   * or in the one whose pull request it is (`ofTask`, by a chat of it). `isOwn`: that is the task that asks.
   */
  bars(
    turn: Turn,
    pull: Pick<Found, 'repo' | 'pr'>,
    { isOwn, ofTask }: { isOwn: boolean; ofTask: string | null },
  ): string | null {
    const why = this.#barred(turn)
    if (why !== null) return why
    const isNo = this.#unwanted(turn.chatId, pull, isOwn) || (ofTask !== null && this.#unwanted(ofTask, pull))
    return isNo ? UNWANTED.why : null
  }

  /** The run of the agent of a turn ended, and maybe not the turn. What it asked for is verified on: the next asks too. */
  runEnded(turnId: string): void {
    this.#told.forget(turnId)
  }

  /** The turn ends or is stopped: nothing is merged for it any more. */
  cancel(turnId: string): void {
    this.#told.forget(turnId)
    this.#theirs.delete(turnId)
    for (const own of this.#asking) if (own.turnId === turnId) own.stop.abort()
  }

  /** The engine ends: nothing is merged any more, and what GitHub was told of already is written down first. */
  async close(): Promise<void> {
    for (const { stop } of this.#asking) stop.abort()
    if (this.#going.size === 0) return
    const enough = new AbortController()
    await Promise.race([Promise.allSettled(this.#going), pause(LAST_MS, enough.signal)])
    enough.abort()
  }

  async #answer(turn: Turn, asked: Asked | null, asking: Asking): Promise<Answer> {
    const answer = await this.#merge(turn, asked, asking).catch((error) => this.#not(asking, unchecked(error), asked))
    if (asking.signal.aborted) throw new TurnEnded()
    return answer
  }

  /**
   * What its agent can do something about it is told, once for the same `commit`. Else it is the user's: with a line that
   * says all of it, which its agent is told first where it `asked` with less, once for the same line. `found`: the pull
   * request that it asks for.
   */
  #not(
    { told }: Pick<Asking, 'told'>,
    { why, work, done, holds }: Not,
    asked: Asked | null,
    { found = null, commit = found?.head ?? '' }: { found?: Found | null; commit?: string | undefined } = {},
  ): Answer {
    if (done && work) return { told: work }
    if (work && isNew(told, `${commit} ${why}`)) return { told: notMergedYet(work) }
    // Whatever it was told to do first: a line that says less does nothing on their list.
    if (!asked || saysAll(asked, found) || !isNew(told, `${commit} ${JSON.stringify(asked)}`))
      return { aside: why, ...(holds && { holds }) }
    return { told: notMergedYet(askInFull(found && lineOf(found))), theirs: true }
  }

  /** Why nothing may be merged for the user any more, else `null`: looked at until the very moment of the merge. */
  #over(turn: Turn, signal: AbortSignal, found: Found | null = null): Not | null {
    if (signal.aborted) return STOPPED
    if (!this.#store.withoutAsking(turn.chatId)) return TAKEN_BACK
    const why = this.#barred(turn)
    if (why !== null) return { why, holds: true }
    return found && this.#unwanted(turn.chatId, found) ? UNWANTED : null
  }

  /** Its project has Full access, by which another way than this rule may let a merge go (access-merges.ts). */
  #isFull({ chatId }: Turn): boolean {
    return this.#store.getProject(this.#store.projectOf(chatId)).access === 'full'
  }

  /** Why nothing is merged for the user in a turn now. What they keep for themselves is nobody's, however green it is. */
  #barred(turn: Turn): string | null {
    return this.#whyNot(turn) ?? staysTheirs(this.#store, turn.chatId, ['merge'])
  }

  /**
   * The last that the user answered to the merge of this task, where that was no, when they were asked or from their list,
   * and they wrote nothing in that chat since, which may change that. In every chat of the task, because all have the same
   * branch, and whatever number a no names, because a branch may get another pull request, but of one that is not the
   * task's own (`isOwn`). Of a line that says more than one plain merge nobody knows which pull request it is about, so it
   * counts too. `null`: it was not no. Else the plain merges of this pull request that they took off their list since they
   * wrote there.
   */
  #unwanted(
    ofTask: string,
    found: Pick<Found, 'repo' | 'pr'>,
    isOwn = true,
  ): { id: string; chatId: string; asked: Asked }[] | null {
    const { workspaceId } = this.#store.getChat(ofTask)
    const decided = this.#store
      .listChats(workspaceId)
      .flatMap(({ id }) => this.#store.listDecisions({ status: 'answered', chatId: id }))
    const answers = decided.flatMap((decision) => {
      const { id, chatId, title, also, detail, answer, answeredAt, byBot, byDecider, byVecdo, aside } = decision
      if (![title, ...also.map((one) => one.title)].some((one) => MERGES.has(one)) || isElsewhere(decision)) return []
      // Of what was set aside, only what they decided of it: `used` is done, or they let its task do it.
      if (aside ? aside.state !== 'dropped' && aside.state !== 'used' : byBot || byDecider || byVecdo) return []
      const no = aside ? aside.state === 'dropped' : !allows(decision, answer ?? '')
      const asked = detail === null ? null : mergeIn(detail, 'sh')
      if (asked && !isAbout(no && isOwn ? { which: null, repo: asked.repo } : asked, found)) return []
      const dropped = aside && no && asked && isAbout(asked, found) ? { id, chatId, asked } : null
      return [{ chatId, no, at: aside?.at ?? answeredAt ?? 0, dropped }]
    })
    const last = answers.toSorted((one, other) => one.at - other.at).at(-1)
    if (!last?.no || this.#wroteAt(last.chatId) > last.at) return null
    return answers.flatMap(({ chatId, at, dropped }) => (dropped && this.#wroteAt(chatId) <= at ? [dropped] : []))
  }

  /**
   * The merge that the user took off their list, by its id, where one is asked for in the same chat that is the same but
   * for its words, like with the commit that was pushed since: their no is to the merge, and not to one line of it.
   */
  #dropped({ chatId }: Turn, asked: Asked, found: Found): string | undefined {
    const dropped = this.#unwanted(chatId, found) ?? []
    return dropped.findLast((one) => one.chatId === chatId && isSameWay(one.asked, asked))?.id
  }

  /** When the user wrote last in one of these chats, but on a phone: a "no" stays one, whatever is written there. */
  #wroteAt(...chatIds: string[]): number {
    return Math.max(0, ...chatIds.map((id) => this.#store.lastWordAt(id)))
  }

  /** When the user wrote last what the independent check of a turn reads: until then its "no" counts. */
  #lastRead(turn: Turn): number {
    return this.#wroteAt(...this.#readFor(turn))
  }

  /** The same with what they wrote on a phone, where a "no" may stand too: until then its "yes" counts. */
  #lastHeard(turn: Turn): number {
    return Math.max(0, ...this.#readFor(turn).map((id) => this.#store.ownerWords(id, 1).at(-1)?.at ?? 0))
  }

  /** The chats that the independent check of a turn reads: its own, and that of Vecdo Bot. */
  #readFor({ chatId }: Turn): string[] {
    const { chatId: ofBot } = this.#store.getBot()
    return [chatId, ...(ofBot ? [ofBot] : [])]
  }

  /** Has all of the rule verified, and merges. */
  async #merge(turn: Turn, asked: Asked | null, asking: Asking): Promise<Answer> {
    const { signal } = asking
    const over = this.#over(turn, signal)
    if (over) return this.#not(asking, over, asked)
    if (!asked) return this.#not(asking, { why: 'Its line is more than one plain merge.', work: MERGE_ALONE }, asked)
    const found = await this.#merging.find(turn, numberIn(asked))
    const itsOwn = 'It names something else than its own pull request'
    if (found.kind !== 'found') {
      const { why = 'It has no pull request into the main branch.', work } = found
      const done = found.kind === 'left' ? found.done : undefined
      // That this one is merged says nothing of another one that its line names.
      if (done && !isAbout(asked, done))
        return this.#not(asking, { why: `${itsOwn}, #${done.pr.number}, which is merged already.` }, asked)
      const commit = found.kind === 'fix' ? found.commit : undefined
      // With Full access it goes on without the files of its folder: those of its next one, and what it has there besides
      // the commit that was pushed, are in nobody's way where the line names exactly that one.
      const isPushed = found.kind === 'fix' && saysAll(asked, null) && asked.commit?.toLowerCase() === found.pushed
      const goesOn = found.kind === 'fix' && (found.isElsewhere || isPushed) && this.#isFull(turn)
      const besides = isPushed ? `${why} What its folder has besides is not in the pull request.` : why
      const not = goesOn ? { why: besides } : { why, work, done: done !== undefined }
      return this.#not(asking, not, asked, { commit })
    }
    const { pr, base, head } = found
    if (!isAbout(asked, found)) return this.#not(asking, { why: `${itsOwn}, #${pr.number}.` }, asked, { commit: head })
    // What they took off their list is not asked for in other words, like for the newest commit: that would put it there
    // again.
    const dropped = this.#dropped(turn, asked, found)
    if (dropped) return { aside: UNWANTED.why, dropped, holds: true }
    if (asked.commit !== null && asked.commit.toLowerCase() !== head) {
      const why = 'It names another commit than the newest of its pull request.'
      return this.#not(asking, { why, work: namesOldCommit(head) }, asked, { found })
    }
    // From here on it asks for exactly this commit. What is found of it now counts for the same line in full too, or to
    // say all of it would be a second try, also with the independent check. But a no of the user is looked at each time.
    const not = (why: Not): Answer => {
      if (signal.aborted) return { aside: why.why }
      // They may have taken it off their list while it was checked.
      const dropped = why === UNWANTED ? this.#dropped(turn, asked, found) : undefined
      if (dropped) return { aside: why.why, dropped, holds: true }
      const answer = this.#not(asking, why, asked, { found })
      if ('told' in answer && answer.theirs && why !== UNWANTED)
        this.#theirs.set(turn.id, { head, why: why.why, read: why.read ?? this.#lastRead(turn), holds: why.holds })
      else this.#theirs.delete(turn.id)
      return answer
    }
    if (this.#unwanted(turn.chatId, found)) return not(UNWANTED)
    const before = this.#theirs.get(turn.id)
    if (before?.head === head && before.read === this.#lastRead(turn)) return not(before)

    // What bars it whatever its checks say comes before any of them runs.
    const first = await this.#now(found, signal)
    const standing = standingOf(first, { head, base, needed: [] })
    if (standing.is === 'not') return not(standing.not)
    const known = new Map<string, Promise<Files>>()
    const rules = await this.#rulesAt(turn, first.main.tip, found, known)
    if (rules.why !== null) return not({ why: rules.why })

    const runId = randomUUID()
    const card = new MergeCard(found, (merge) => this.#store.append(turn, { type: 'merge', runId, merge }), {
      unasked: true,
    })
    const live: Live = { holds: false, says: rules.live, broken: null }
    const verified = this.#verify(turn, found, { tree: first.tree, rules, known, card, signal, live })
    const bars = await verified.catch(unchecked)
    // The next one that goes live looks at the main branch as this merge left it.
    const isOver = () => live.holds && this.#goesLive.delete(found.repo)
    if (bars) {
      isOver()
      for (const step of card.merge.steps)
        if (step.state === 'running') card.step({ ...step, state: 'failed', text: 'did not end' })
      const answer = not(bars)
      const fixes = 'told' in answer && !answer.theirs && !bars.done && bars !== TAKEN_BACK
      card.end(fixes ? 'fixing' : 'left', bars.why)
      return answer
    }
    // From here on GitHub merges, whatever is stopped: it is written down first, also when the engine ends.
    const order = live.says === null ? null : this.#orderFor(turn)
    if (live.says !== null && !order) {
      isOver()
      card.end('left', NO_ORDER.why)
      return not(NO_ORDER)
    }
    const going = this.#merging.putIn(turn, found, card, order?.words).then(async (refused): Promise<Answer> => {
      if (refused === null) return { told: await this.#record(turn, found, card, live.says) }
      card.end('left', refused)
      return not({ why: refused })
    })
    this.#going.add(going)
    return await going.finally(() => {
      this.#going.delete(going)
      isOver()
    })
  }

  /** What GitHub says of the pull request now. It may fail to answer for a while, or not know a new commit yet. */
  async #now({ repo, pr }: Found, signal: AbortSignal): Promise<PullNow> {
    for (let tries = 1; ; tries++) {
      try {
        return await this.#github.pullNow(repo, pr.number)
      } catch (error) {
        if (tries === UNHEARD || signal.aborted) throw error
        await pause(this.#pollMs, signal)
      }
    }
  }

  /** The order of the user to finish everything, where it covers the task of a turn, else `null`. */
  #orderFor({ chatId }: Turn): Order | null {
    const order = this.#order?.forTask(chatId) ?? null
    return order && 'why' in order ? null : order
  }

  /** What bars a merge into the main branch at `tip`, and which workflows it is held to. `known`: files of commits. */
  async #rulesAt(
    turn: Turn,
    tip: string,
    { repo, pr, base, head }: Found,
    known: Map<string, Promise<Files>>,
  ): Promise<Rules> {
    const filesOf = (commit: string) => {
      const files = known.get(commit) ?? filesAt(this.#github, repo, commit)
      known.set(commit, files)
      return files
    }
    const { commit, tree: from } = await this.#github.parted(repo, tip, head)
    const [atTip, atHead, parted] = await Promise.all([filesOf(tip), filesOf(head), filesOf(commit)])
    const { projectId } = this.#store.getWorkspace(this.#store.getChat(turn.chatId).workspaceId)
    const changed =
      changesItsChecks(parted, atHead) ??
      (await weakensChecks({
        ...{ parted, head: atHead, checks: this.#store.getChecks(projectId) ?? [] },
        textAt: (path, side) => this.#github.textAt(repo, path, side === 'head' ? head : commit),
      }))
    if (changed !== null) {
      const why = `Pull request #${pr.number} changes ${changed}, which decides how it is checked or goes live.`
      return { live: null, tip, why, from, needed: [] }
    }
    const files = { tip: atTip, head: atHead, parted }
    const { why, workflows } = await goesLive(this.#github, { repo, base, tip, head, files })
    const needed = workflows.flatMap((workflow): Needed[] => {
      const event = runsForEachPull(workflow, { base, head: pr.headRefName })
      return event ? [{ path: workflow.path, name: workflow.name, event }] : []
    })
    if (why === null) return { live: null, tip, why, from, needed }
    // A merge that goes live deploys or publishes, whatever their order to finish everything covers.
    const kept = staysTheirs(this.#store, turn.chatId, ['deploy', 'publish'])
    if (kept !== null) return { live: null, tip, why: `${why} ${kept}`, from, needed }
    const order = this.#order?.forTask(turn.chatId) ?? null
    if (!order || 'why' in order) return { live: null, tip, why: order ? `${why} ${order.why}` : why, from, needed }
    const taken = await takesData({
      ...{ parted, head: atHead },
      textAt: (path, side) => this.#github.textAt(repo, path, side === 'head' ? head : commit),
    })
    if (taken === null) return { live: why, tip, why: null, from, needed }
    const takes = `${why} And ${taken} changes a database, and Vecdo cannot tell that it only adds something: data that is gone or written over no revert brings back, so your word to finish everything does not cover it.`
    return { live: null, tip, why: takes, from, needed }
  }

  /**
   * Waits until the main branch is well after what went live last, and nothing else goes live there by the order of the
   * user. Gives why not, else `null`: then no other one goes live there until this one is over.
   */
  async #afterTheLast(
    { repo, pr, base }: Found,
    { card, signal, live }: { card: MergeCard; signal: AbortSignal; live: Live },
  ): Promise<Not | null> {
    if (!this.#order) return NO_ORDER
    const wait = async (text: string) => {
      card.step({ kind: 'merge', state: 'running', text })
      await pause(this.#pollMs, signal)
    }
    const began = Date.now()
    const isLate = () => Date.now() - began >= this.#waitMs
    while (!live.holds) {
      if (signal.aborted) return STOPPED
      if (!this.#goesLive.has(repo)) {
        this.#goesLive.add(repo)
        live.holds = true
      } else if (isLate()) return { why: 'Another change of this repository still went live after an hour.' }
      else await wait('waits for another one that goes live')
    }
    for (;;) {
      const main = await this.#order.mainNow(repo, base)
      if (signal.aborted) return STOPPED
      live.broken = main.is === 'broken' ? main.why : null
      if (main.is === 'well') return null
      if (main.is === 'waits') {
        if (isLate()) return { why: `${main.why} It did after an hour too.` }
        await wait(`waits for ${base}, where the last one goes live`)
        continue
      }
      // What was opened after that may be what mends it, or takes it back.
      const opened = Date.parse(String(await this.#github.look(repo, `pulls/${pr.number}`, '.created_at')))
      if (opened > main.since) return null
      return { why: `${main.why} Nothing else goes live there until that is mended.`, work: mendFirst(main.why, base) }
    }
  }

  /**
   * Has everything checked, each step on the card, until nothing is left to look at. Gives why it may not be merged, and
   * `null` when it may be, now. `tree`: the files of the commit that is merged, as GitHub knows them.
   */
  async #verify(
    turn: Turn,
    found: Found,
    parts: {
      tree: string
      rules: Rules
      known: Map<string, Promise<Files>>
      card: MergeCard
      signal: AbortSignal
      live: Live
    },
  ): Promise<Not | null> {
    const { tree, known, card, signal, live } = parts
    let { rules } = parts
    const green = await this.#green(turn, { base: found.base, from: rules.from, signal, step: card.step })
    if (signal.aborted) return STOPPED
    if (!green.ok) return green
    if (green.tree !== tree) return { why: 'The files that Vecdo checked are not those of the commit on GitHub.' }
    // Whenever something took a while, all is looked at again. What the independent check agreed to counts as long as
    // the user has written nothing since, in either of the chats that it reads.
    // Whether nothing goes live was asked before all of this, and somebody may have put the repository on a host since.
    const afterTheLast = () => this.#asleep(turn, () => this.#afterTheLast(found, { card, signal, live }))
    let isFresh = false
    let saw: string | null = null
    for (let agreedTo = -1; ; ) {
      const last = live.holds ? await afterTheLast() : null
      if (last) return last
      // The check has to know what is broken there now.
      if (live.broken !== saw) agreedTo = -1
      const { needed } = rules
      const green = await this.#asleep(turn, () => this.#untilGreen(turn, found, { needed, card, signal }))
      if ('why' in green) return green
      if (agreedTo !== this.#lastHeard(turn)) {
        card.step({ kind: 'merge', state: 'running', text: 'an independent check looks at it' })
        const [read, heard] = [this.#lastRead(turn), this.#lastHeard(turn)]
        saw = live.broken
        const check = await this.#check(turn, found, { live: rules.live, broken: saw }, signal)
        if (signal.aborted) return STOPPED
        if (check.says !== 'yes') {
          card.step({ kind: 'merge', state: 'failed', text: 'the independent check did not agree' })
          // That it is not sure may be because of what this rule asks for, and that it says no is their own words.
          return { why: saidOf(check), read, ...(check.says === 'no' && { holds: true }) }
        }
        agreedTo = heard
        isFresh = false
      } else if (!isFresh || green.waited || green.now.main.tip !== rules.tip) {
        rules = await this.#rulesAt(turn, green.now.main.tip, found, known)
        if (rules.why !== null) return { why: rules.why }
        // What the check agreed to was another merge, where only by now something goes live with it.
        if ((live.says === null) !== (rules.live === null)) agreedTo = -1
        live.says = rules.live
        isFresh = true
      } else if (rules.live !== null && !live.holds) {
        const last = await afterTheLast()
        if (last) return last
        isFresh = false
      } else return this.#over(turn, signal, found) ?? (rules.live === null || this.#orderFor(turn) ? null : NO_ORDER)
    }
  }

  /** Waits until GitHub says that all of it is green, and gives what it said then, else why it is not. */
  async #untilGreen(
    turn: Turn,
    found: Found,
    { needed, card, signal }: { needed: readonly Needed[]; card: MergeCard; signal: AbortSignal },
  ): Promise<{ now: PullNow; waited: boolean } | Not> {
    const { step } = card
    const began = Date.now()
    let github = { waits: false, since: 0 }
    for (let waited = false; ; waited = true) {
      const over = this.#over(turn, signal, found)
      if (over) return over
      const now = await this.#now(found, signal)
      if (signal.aborted) return STOPPED
      const standing = standingOf(now, { ...found, needed })
      if (standing.is === 'green') {
        step({ kind: 'github', state: 'ok', text: standing.passed })
        step({ kind: 'conflicts', state: 'ok', text: 'none' })
        return { now, waited }
      }
      const { step: kind, text, passed } = standing
      if (passed) step({ kind: 'github', state: 'ok', text: passed })
      if (standing.is === 'waits') {
        const at = Date.now()
        const waits = standing.for === 'github'
        if (waits !== github.waits) github = { waits, since: at }
        // GitHub works something out within minutes, else it is not to be had.
        if (at - began < this.#waitMs && (!waits || at - github.since < this.#noChecksMs)) {
          // Every ten minutes it says so again, so that nobody takes it for a task that stands still.
          const minutes = Math.floor((at - began) / 600_000) * 10
          step({ kind, state: 'running', text: minutes > 0 ? `${text}, after ${minutes} minutes` : text })
          await pause(this.#pollMs, signal)
          continue
        }
      }
      step({ kind, state: 'failed', text })
      return standing.not
    }
  }

  /** Whether what the user wrote themselves has nothing against it, by an agent that sees nothing of the task. */
  async #check(
    turn: Turn,
    found: Found,
    { live, broken }: { live: string | null; broken: string | null },
    signal: AbortSignal,
  ): Promise<BotCheck> {
    const { chatId } = this.#store.getBot()
    const ofBot = chatId && this.#store.findChat(chatId)?.lastTurn
    const everything = this.#store.handedEverything()
    if (!ofBot || !everything) return { says: 'unsure', why: 'Vecdo Bot, which has it checked, has not begun yet.' }
    const until = everything.until === null ? 'until it is taken back' : `until ${clock(everything.until)}`
    const command = {
      ...{ chatId: turn.chatId, category: 'push' as const, title: MERGE_PULL, also: [], backup: null },
      detail: lineOf(found),
    }
    const order = this.#orderFor(turn)
    const what = 'and with it that Vecdo merges a task’s own pull request into the main branch once everything is green'
    const why =
      live === null || !order
        ? `You handed everything over on ${clock(everything.at)}, ${until}, ${what} and nothing goes live with it. Vecdo itself has checked both for this commit, and runs the command itself.`
        : `You handed everything over on ${clock(everything.at)}, ${until}, ${what}. Vecdo itself has checked that for this commit, and runs the command itself. This one goes live with it: ${live}${broken ? ` ${broken} It goes in all the same only because it was opened after that: it has to be what mends that or takes it back, and nothing else.` : ''} ${this.#order?.factsOf(order, turn.chatId).join(' ')}`
    return this.#checker.check(ofBot, command, signal, { by: 'user', isKind: true, everywhere: true, why }, null, order)
  }

  /** Writes down what was merged, with what was checked and how it is taken back. Gives what its agent is told. */
  async #record(turn: Turn, found: Found, card: MergeCard, live: string | null): Promise<string> {
    const { repo, pr, base, head } = found
    const after = await this.#github.pullNow(repo, pr.number).catch(() => null)
    const commit = after?.mergeCommit ?? null
    if (commit) card.publish({ commit })
    const { method, steps } = card.merge
    const said = (kind: string) => steps.find((step) => step.kind === kind)?.text ?? ''
    const name = inLine(this.#store.getWorkspace(this.#store.getChat(turn.chatId).workspaceId).name, 80)
    this.#note(
      `Merged #${pr.number} of "${name}" into ${base}${commit ? `, as ${commit.slice(0, 10)}` : ''}. Green on exactly ${head.slice(0, 10)}: Vecdo's checks (${said('checks')}), a review of all of it, and GitHub (${said('github')}). The independent check agreed, and ${live === null ? 'as far as GitHub shows nothing went live.' : `it goes live by your word to finish everything: ${live}`} ${wayBack(method, commit)}`,
      turn.chatId,
    )
    // It waits for the user no more, also where another line asked for it before, or they let its task do it meanwhile.
    for (const decision of [...this.#store.listAside(500), ...this.#store.listLetDo(turn.chatId)]) {
      const { chatId, detail, aside } = decision
      if (chatId !== turn.chatId || detail === null || isElsewhere(decision)) continue
      const asked = mergeIn(detail, 'sh')
      // Vecdo merges outside every guard, so also one that was asked to run there.
      if (asked && isAbout(asked, found)) this.#store.settleRun(chatId, detail, aside?.folder ?? null, true, 'well')
    }
    const told = mergedItself({ number: pr.number, base, head, commit })
    return live === null ? told : `${told} ${goesLiveNow(base)}`
  }
}
