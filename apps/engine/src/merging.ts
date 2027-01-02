import type { DeciderMerge, MergeStep, Turn } from '@vecdo/protocol'
import { type CiCheck, type GitHub, type MergeMethod, type PullRequest, repositoryOf } from './github.ts'
import { andList, commitFirst, goOntoFirst, isMergedAlready, OPEN_FIRST, PUSH_FIRST, THEN_END } from './instructions.ts'
import type { OwnBranches, Stands } from './own-branches.ts'
import { MERGE_PULL } from './policy.ts'
import type { GreenForMerge, LocalCiResult } from './runner.ts'
import { staysTheirs } from './stays-yours.ts'
import type { Store } from './store.ts'
import type { Workspaces } from './workspaces.ts'

// When the user has allowed it, the Decider may merge the pull request of a task into the main branch of its repository,
// as the owner decided on 2026-12-10. The engine merges it itself, and only when every check is green, which it verifies
// itself and never takes from what an agent says: its own checks of the task, a review of all that the pull request
// brings in, the checks on GitHub, and that GitHub can merge it without conflicts. When the CI on GitHub could not run,
// like at the limit of its minutes, the CI of the project on this computer stands in for it, on exactly the same commit.
// Then exactly the commit that was verified goes in, with a merge commit that keeps all of the work. Anything else is
// left to the user, with why, or to the agent to fix first.

/** What became of a merge that the Decider decided. */
export type Merged = { kind: 'merged'; merge: DeciderMerge } | NotMerged

/** Why a pull request is not merged. `work`: what its agent does first, where it asked for the merge itself. */
export type NotMerged =
  /**
   * Not yet: the agent fixes what `work` says first, and the Decider decides again at the end of its turn. `commit`: what
   * it was looked at on. `number`: the pull request of the task that it is about, where its folder has or had all of that.
   * `isElsewhere`: it stands on another branch now, so nothing that is so there says anything of this one. `pushed`: the
   * commit that the pull request has on GitHub, whatever its folder has besides.
   */
  | {
      kind: 'fix'
      merge: DeciderMerge | null
      why: string
      work: string
      commit?: string
      number?: number
      isElsewhere?: true
      pushed?: string
    }
  /** The user decides, for `why`. `done`: this one is merged already, so there is nothing to decide, and `work` says so. */
  | { kind: 'left'; merge: DeciderMerge | null; why: string; work?: string; done?: Pick<Found, 'repo' | 'pr'> }
  /** No pull request into the main branch, like one into another branch or none yet: as if merging was not allowed. */
  | { kind: 'other'; why?: string; work?: string }

/** The pull request of a task into the main branch: open, the user's own, and exactly what the task has. */
export interface Found {
  kind: 'found'
  /** The repository on GitHub, like `me/shop`. */
  repo: string
  pr: PullRequest
  /** Whose sign-in of GitHub the engine has: the user's. */
  login: string
  /** The branch of the task that it is of: the one that Vecdo made for it, or one that the engine saw it make or push. */
  branch: string
  /** The main branch of the repository. */
  base: string
  /** The commit that is verified, and the only one that is merged. */
  head: string
  /** How the repository lets it be merged, the one that keeps the most of the work first. */
  methods: MergeMethod[]
}

/** How a merge hears and tells what happens. */
type How = { signal: AbortSignal; step: (step: MergeStep) => void }

/**
 * Vecdo's checks and a review of what a task's own folder has now, see `Runner.greenForMerge`. `from`: the files where
 * its branch parted from `base`, when they are known better than from the git of the task.
 */
export type Green = (turn: Turn, how: How & { base: string; from?: string }) => Promise<GreenForMerge>
/** The CI of the project on this computer, see `Runner.localCiForMerge`. */
export type LocalCi = (turn: Turn, how: How & { sha: string }) => Promise<LocalCiResult>

/** Waits for what nobody works on here, like the checks on GitHub, so that others may work meanwhile, see `Runner.asleep`. */
export type Asleep = <T>(turn: Turn, wait: () => Promise<T>) => Promise<T>

/** How often GitHub is asked again while its checks run or it works out whether it can merge. */
export const POLL_MS = 30_000
/** How long the checks on GitHub may take, as the owner chose (2A). Then what still runs is the user's. */
export const WAIT_MS = 60 * 60_000
/** How long GitHub may take to show the checks of a new commit. */
export const NO_CHECKS_MS = 3 * 60_000
/** How long GitHub may take to work out whether it can merge. */
const MERGEABLE_MS = 2 * 60_000

/** How GitHub merged it, in the words of the chat. */
const METHOD_WORDS: Record<MergeMethod, string> = {
  merge: 'with a merge commit',
  squash: 'squashed into one commit',
  rebase: 'rebased onto it',
}

/** A merge as the chat shows it while the engine verifies it: one card for all of it. */
export class MergeCard {
  #merge: DeciderMerge
  readonly #show: (merge: DeciderMerge) => void

  constructor({ pr, base, head }: Found, show: (merge: DeciderMerge) => void, more: Partial<DeciderMerge> = {}) {
    this.#show = show
    this.#merge = {
      ...{ number: pr.number, title: pr.title, url: pr.url, head: pr.headRefName, base, sha: head },
      state: 'checking',
      steps: (['checks', 'review', 'github', 'conflicts', 'merge'] as const).map((kind) => ({
        ...{ kind, state: 'waiting' as const, text: '' },
      })),
      ...{ why: null, method: null, at: null },
      ...more,
    }
    show(this.#merge)
  }

  get merge(): DeciderMerge {
    return this.#merge
  }

  publish(changes: Partial<DeciderMerge>): DeciderMerge {
    this.#merge = { ...this.#merge, ...changes }
    this.#show(this.#merge)
    return this.#merge
  }

  /** Shows how one of its steps goes, and nothing where that is as it was. */
  readonly step = (next: MergeStep): void => {
    const { steps } = this.#merge
    const before = steps.find(({ kind }) => kind === next.kind)
    if (before?.state === next.state && before.text === next.text) return
    // The CI on this computer shows only when it stands in for the one on GitHub, right after it.
    this.publish({
      steps: before
        ? steps.map((one) => (one.kind === next.kind ? next : one))
        : steps.flatMap((one) => (one.kind === 'github' ? [one, next] : [one])),
    })
  }

  end(state: 'fixing' | 'left', why: string): DeciderMerge {
    return this.publish({ state, why, at: Date.now() })
  }
}

/** What the CI on GitHub said in the end. */
type GithubCi = { kind: 'green' } | { kind: 'not-run'; why: string } | { kind: 'left'; why: string }

export class Merging {
  readonly #store: Store
  readonly #workspaces: Workspaces
  readonly #github: GitHub
  readonly #ownBranches: Pick<OwnBranches, 'standsOn' | 'hasPushed' | 'hadAll'>
  readonly #green: Green
  readonly #localCi: LocalCi
  readonly #asleep: Asleep
  readonly #pollMs: number
  readonly #waitMs: number
  readonly #noChecksMs: number

  constructor({
    store,
    workspaces,
    github,
    ownBranches,
    green,
    localCi,
    asleep = (_, wait) => wait(),
    pollMs = POLL_MS,
    waitMs = WAIT_MS,
    noChecksMs = NO_CHECKS_MS,
  }: {
    store: Store
    workspaces: Workspaces
    github: GitHub
    ownBranches: Pick<OwnBranches, 'standsOn' | 'hasPushed' | 'hadAll'>
    green: Green
    localCi: LocalCi
    asleep?: Asleep | undefined
    /** Shorter in tests. */
    pollMs?: number | undefined
    waitMs?: number | undefined
    noChecksMs?: number | undefined
  }) {
    this.#store = store
    this.#workspaces = workspaces
    this.#github = github
    this.#ownBranches = ownBranches
    this.#green = green
    this.#localCi = localCi
    this.#asleep = asleep
    this.#pollMs = pollMs
    this.#waitMs = waitMs
    this.#noChecksMs = noChecksMs
  }

  /**
   * The pull request of the task of `turn` that may be verified for a merge into the main branch, else why not. It is that
   * of the branch that Vecdo made for the task, or, where its folder stands on another one that the engine saw it make
   * (own-branches.ts), like for what comes after the first was merged, the one of that. `named`: the number of the one
   * that is asked for. A task may have several open at once, so this is its own too where it is that of the branch that
   * Vecdo made for it, or of one that the task itself pushed, wherever its folder stands now.
   */
  async find(turn: Turn, named: number | null = null): Promise<Found | NotMerged> {
    const left = (why: string): NotMerged => ({ kind: 'left', merge: null, why })
    const { workspaceId } = this.#store.getChat(turn.chatId)
    const workspace = this.#store.getWorkspace(workspaceId)
    if (workspace.copy) return left('The task works in a copy of a folder without git, which has no pull request.')
    // Its other repositories would stay behind, and with them what fits together.
    if (workspace.repositories.length > 0)
      return left('The task also changes another repository, which it would leave behind.')
    const remote = await this.#workspaces.origin(workspaceId)
    const repo = remote ? repositoryOf(remote) : null
    if (!repo) return left('The repository has no remote on GitHub.')
    const stands = await this.#ownBranches.standsOn(turn)
    const other = stands && stands.branch !== workspace.branch ? stands : null
    let found: [Awaited<ReturnType<GitHub['repository']>>, PullRequest | null, string]
    /** Why the pull request of the branch that the task made is not told as its own. */
    let notOwn: string | null = null
    /** The one that is asked for, where that is another one of the task than the one of the branch on which it is. */
    let beside: PullRequest | null = null
    /** That one is open as well, so what its folder has belongs there. */
    let isNext = false
    try {
      const ofBranch = (name: string) => this.#github.pullRequestOf(repo, name)
      const [repository, login, next] = await Promise.all([
        this.#github.repository(repo),
        this.#github.login(),
        other?.since ? ofBranch(other.branch) : null,
      ])
      const pr = next ?? (await ofBranch(workspace.branch))
      if (named !== null && pr?.number !== named) {
        const first = next && (await ofBranch(workspace.branch))
        beside = first?.number === named ? first : await this.#pushed(turn, repo, named, login)
        isNext = pr?.state === 'OPEN'
      }
      if (other && next && !beside) notOwn = await this.#notOwn(repo, next, other, login)
      found = [repository, beside ?? pr, login]
    } catch (error) {
      return left(`GitHub could not be asked: ${messageOf(error)}`)
    }
    if (notOwn !== null) return left(notOwn)
    const [{ defaultBranch: base, methods }, pr, login] = found
    // None yet, or into another branch: like without the switch, the merge asks the user.
    if (!pr) return { kind: 'other', why: 'The task has no pull request.', work: OPEN_FIRST }
    const branch = beside?.headRefName ?? (other?.branch === pr.headRefName ? other.branch : workspace.branch)
    if (pr.state === 'OPEN' && pr.baseRefName !== base)
      return { kind: 'other', why: `Pull request #${pr.number} goes into ${pr.baseRefName}, not into ${base}.` }
    if (pr.state === 'MERGED') {
      const why = `Pull request #${pr.number} is merged already.`
      // Its work went on on another branch: that is what it wants merged now.
      if (other && !beside && branch !== other.branch) {
        if (other.since) return { kind: 'other', why: `${why} ${other.branch} has none yet.`, work: OPEN_FIRST }
        return left(`${why} Its folder is on ${other.branch} now, and Vecdo did not see the task make that branch.`)
      }
      const work = isMergedAlready(pr.number, pr.baseRefName)
      return { kind: 'left', merge: null, why, work, done: { repo, pr } }
    }
    if (pr.state === 'CLOSED') return left(`Pull request #${pr.number} is closed.`)
    if (pr.isCrossRepository || pr.headRefName !== branch)
      return left(`Pull request #${pr.number} comes from another repository.`)
    if (pr.author !== login) return left(`Pull request #${pr.number} is of someone else (${pr.author}).`)
    if (pr.isDraft) return left(`Pull request #${pr.number} is a draft.`)
    // What is merged has to be what is checked: everything committed, and pushed as it is.
    const { head, clean } = await this.#workspaces.committed(workspaceId)
    const isSame = pr.headRefOid === head
    const hasAll = isSame || (await this.#workspaces.contains(workspaceId, pr.headRefOid))
    if (beside && !isSame && stands?.branch !== branch && (isNext || !hasAll)) {
      const { number, headRefOid: commit } = pr
      if (!hasAll && !(await this.#ownBranches.hadAll(turn, commit)))
        return left(`Pull request #${number} has commits that the task does not have.`)
      const why = `Its folder stands on another branch than that of pull request #${number}.`
      const work = goOntoFirst(number, branch)
      return { ...{ kind: 'fix', why, work, merge: null, commit, number }, isElsewhere: true }
    }
    const fix = (why: string, work: string): NotMerged => ({
      ...{ kind: 'fix', why, work, merge: null, commit: head },
      ...(hasAll && { number: pr.number, pushed: pr.headRefOid }),
    })
    if (!clean)
      return fix('Not everything is committed.', commitFirst(await this.#workspaces.openFileNames(workspaceId)))
    if (!hasAll) return left(`Pull request #${pr.number} has commits that the task does not have.`)
    if (!isSame) return fix('The newest commits are not pushed.', PUSH_FIRST)
    return { kind: 'found', repo, pr, login, branch, base, head, methods }
  }

  /**
   * Why a pull request from a branch that the task made in its folder is not told as its own, else `null`: the folder
   * knows only the branches of the server that were fetched, so GitHub has to say too that neither the branch nor the
   * pull request was there before the turn that made it.
   */
  async #notOwn(repo: string, pr: PullRequest, { branch, since }: Stands, login: string): Promise<string | null> {
    const [made, opened] = await Promise.all([
      this.#github.branchMade(repo, branch),
      this.#github.openedAt(repo, pr.number),
    ])
    if (since && made && made.at >= since && made.by === login && opened && opened >= since) return null
    return `Vecdo cannot tell from GitHub that the task made the branch ${branch} of pull request #${pr.number} itself.`
  }

  /**
   * The pull request of this number, where the task made its branch on the server itself with a push, else `null`: GitHub
   * says when that was, by whom and with which commit, and the engine saw what the task made and ran (own-branches.ts).
   */
  async #pushed(turn: Turn, repo: string, number: number, login: string): Promise<PullRequest | null> {
    const pr = await this.#github.pullRequestOf(repo, number)
    if (!pr || pr.isCrossRepository) return null
    const [made, opened] = await Promise.all([
      this.#github.branchMade(repo, pr.headRefName),
      this.#github.openedAt(repo, number),
    ])
    if (made?.by !== login || opened === null || opened < made.at) return null
    return (await this.#ownBranches.hasPushed(turn, { ...made, repo, branch: pr.headRefName })) ? pr : null
  }

  /**
   * Merges the pull request of the task of `turn` into the main branch, as the Decider decided in its run `runId`, when
   * everything is green. `still` says why it may no longer merge, like when the user wrote in the chat meanwhile, else
   * `null`. `signal` stops it, with its reason as why.
   */
  async merge(
    turn: Turn,
    runId: string,
    { still, signal }: { still: () => string | null; signal: AbortSignal },
  ): Promise<Merged> {
    const found = await this.find(turn)
    if (found.kind === 'fix') return { ...found, work: found.work + THEN_END }
    if (found.kind !== 'found') return found
    const { repo, pr, login, branch, base, head } = found
    const { workspaceId } = this.#store.getChat(turn.chatId)
    const card = new MergeCard(found, (merge) => {
      this.#store.changeDeciderRun(runId, { merge })
      this.#store.append(turn, { type: 'merge', runId, merge })
    })
    const { step } = card
    const left = (why: string): Merged => ({ kind: 'left', why, merge: card.end('left', why) })
    const stopped = () => left(typeof signal.reason === 'string' ? signal.reason : 'Vecdo stopped before it merged.')

    const green = await this.#green(turn, { base, signal, step })
    if (signal.aborted) return stopped()
    if (!green.ok) {
      if (green.fix) return { kind: 'fix', why: green.why, work: green.work, merge: card.end('fixing', green.why) }
      return left(green.why)
    }

    // A workflow that could not start is the pull request's own fault when it changes the workflows.
    const workflowsChanged = async () => {
      const { commit } = await this.#workspaces.mergeBase(workspaceId, base)
      const files = await this.#workspaces.changedBetween(workspaceId, commit, head)
      return files.some((file) => file === '.github' || file.startsWith('.github/'))
    }
    const why = () => still() ?? this.#turnedOff(turn)
    const how = { step, still: why, signal, workflowsChanged }
    const ci = await this.#asleep(turn, () => this.#githubCi(repo, pr.number, head, how))
    if (signal.aborted) return stopped()
    if (ci.kind === 'left') return left(ci.why)
    if (ci.kind === 'not-run') {
      // Only what GitHub could not run, never what failed there, as the owner decided on 2026-12-10, and only the work
      // of the user's own task: a branch of this repository, which has exactly the commits of the task. Never code of
      // someone else, which would run on this computer, maybe without the guard.
      const own = !pr.isCrossRepository && pr.author === login && pr.headRefName === branch
      if (!own || pr.headRefOid !== head) {
        return left(
          `The CI on GitHub could not run (${ci.why}), and the CI on this computer runs only the work of your own task.`,
        )
      }
      const local = await this.#localCi(turn, { sha: head, signal, step })
      if (signal.aborted) return stopped()
      if (!local.ok) return left(`The CI on GitHub could not run (${ci.why}), and ${local.why}`)
    }

    const blocked = await this.#asleep(turn, () => this.#mergeable(repo, pr.number, base, { step, signal }))
    if (signal.aborted) return stopped()
    if (blocked !== null) return left(blocked)

    // The last look before what cannot be undone.
    const late = why()
    if (late !== null) return left(late)
    const refused = await this.putIn(turn, found, card)
    return refused === null ? { kind: 'merged', merge: card.merge } : left(refused)
  }

  /**
   * Has GitHub merge exactly the commit that was verified, never as an admin, never deleting the branch. Gives `null`
   * once it is merged, else why it is not. Nobody was asked right before, so it is in the log of what was done, with the
   * `words` of the user where it goes live by an order of theirs (standing-order.ts).
   */
  async putIn(
    turn: Turn,
    { repo, pr, base, head, methods }: Found,
    card: MergeCard,
    words?: string | undefined,
  ): Promise<string | null> {
    const { step } = card
    // Nobody but the user asks for one that they keep for themselves, whoever got this far.
    const kept = staysTheirs(this.#store, turn.chatId, ['merge'])
    if (kept !== null) {
      step({ kind: 'merge', state: 'failed', text: 'yours' })
      return kept
    }
    // A merge commit keeps every commit of the work as it is.
    const [method] = methods
    if (!method) {
      step({ kind: 'merge', state: 'failed', text: 'not allowed' })
      return 'The repository allows no way to merge a pull request.'
    }
    const detail = `gh pr merge ${pr.number} --repo ${repo} --${method} --match-head-commit ${head}`
    // The card says it in the chat already.
    const by = words === undefined ? 'green' : 'words'
    this.#store.pass(turn, { category: 'push', title: MERGE_PULL, detail, by, words }, null)
    step({ kind: 'merge', state: 'running', text: `merges into ${base}` })
    let refused: string | null = null
    try {
      await this.#github.merge(repo, pr.number, method, head)
    } catch (error) {
      refused = messageOf(error)
    }
    // GitHub may take a moment to say so. What it refused may be merged all the same, like when only its answer was lost.
    // Nothing takes back what it was told, so no stop makes these looks shorter.
    let after: PullRequest | null = null
    for (let look = 0; look < 5 && after?.state !== 'MERGED'; look++) {
      if (look > 0) await pause(Math.min(this.#pollMs, 2_000))
      after = (await this.#github.pullRequestOf(repo, pr.number).catch(() => null)) ?? after
    }
    if (after === null) {
      step({ kind: 'merge', state: 'failed', text: 'GitHub does not say' })
      return 'Vecdo cannot tell whether GitHub merged it. Look at it there.'
    }
    if (after.state === 'MERGED' && after.baseRefName !== base) {
      step({ kind: 'merge', state: 'failed', text: `went into ${after.baseRefName}` })
      return `It went into ${after.baseRefName}, not into ${base}: somebody changed that in the moment of the merge.`
    }
    if (after.state !== 'MERGED') {
      if (refused !== null) {
        step({ kind: 'merge', state: 'failed', text: 'GitHub refused' })
        return `GitHub did not merge it: ${refused}`
      }
      step({ kind: 'merge', state: 'running', text: 'GitHub merges it later' })
      return 'GitHub has not merged it yet, like when it waits in a merge queue. It merges it itself.'
    }
    step({ kind: 'merge', state: 'ok', text: `${METHOD_WORDS[method]}, exactly ${head.slice(0, 7)}` })
    card.publish({ state: 'merged', method, at: Date.now() })
    return null
  }

  /** Why it may not merge after the user turned merging off meanwhile, or keeps it for themselves, else `null`. */
  #turnedOff({ chatId }: Pick<Turn, 'chatId'>): string | null {
    const { mode, merge } = this.#store.getSettings().decider
    return mode === 'on' && merge ? staysTheirs(this.#store, chatId, ['merge']) : 'Merging was turned off meanwhile.'
  }

  /**
   * Waits while the checks of the commit run on GitHub, and gives how they ended, by what GitHub says of each: green; a
   * check that failed, which is the user's; or checks that GitHub could not run, like at the limit of its minutes or still
   * in its queue after the hour, for which the CI on this computer may stand in.
   */
  async #githubCi(
    repo: string,
    number: number,
    sha: string,
    {
      step,
      still,
      signal,
      workflowsChanged,
    }: How & { still: () => string | null; workflowsChanged: () => Promise<boolean> },
  ): Promise<GithubCi> {
    const started = Date.now()
    step({ kind: 'github', state: 'running', text: 'asks GitHub' })
    for (;;) {
      if (signal.aborted) return { kind: 'left', why: '' }
      const late = still()
      if (late !== null) {
        step({ kind: 'github', state: 'failed', text: 'not waited for' })
        return { kind: 'left', why: late }
      }
      let checks: CiCheck[]
      let pr: PullRequest | null
      try {
        ;[checks, pr] = await Promise.all([this.#github.ci(repo, sha), this.#github.pullRequestOf(repo, number)])
      } catch (error) {
        step({ kind: 'github', state: 'failed', text: 'could not be asked' })
        return { kind: 'left', why: `GitHub could not be asked: ${messageOf(error)}` }
      }
      if (pr?.state !== 'OPEN') {
        step({ kind: 'github', state: 'failed', text: 'closed meanwhile' })
        return { kind: 'left', why: `Pull request #${number} was closed or merged meanwhile.` }
      }
      if (pr.headRefOid !== sha) {
        step({ kind: 'github', state: 'failed', text: 'changed meanwhile' })
        return { kind: 'left', why: `Something was pushed to pull request #${number} after it was checked.` }
      }
      const failed = checks.filter(({ state }) => state === 'failed')
      if (failed.length > 0) {
        step({ kind: 'github', state: 'failed', text: `${andList(failed.map(({ name }) => name))} failed` })
        const [first] = failed
        const said = first?.reason ? `: ${first.reason}` : ''
        return {
          kind: 'left',
          why: `${failed.length === 1 ? 'A check' : `${failed.length} checks`} failed on GitHub, ${first?.name}${said}`,
        }
      }
      const waited = Date.now() - started
      const queued = checks.filter(({ state }) => state === 'queued')
      const running = checks.filter(({ state }) => state === 'running')
      // After the hour, what GitHub has not even started did not run either.
      const timeUp = waited >= this.#waitMs
      if (timeUp && running.length > 0) {
        const minutes = Math.round(this.#waitMs / 60_000)
        step({ kind: 'github', state: 'failed', text: `still running after ${minutes} minutes` })
        return { kind: 'left', why: `${andList(running.map(({ name }) => name))} still ran after ${minutes} minutes.` }
      }
      if (checks.length > 0 && running.length === 0 && (queued.length === 0 || timeUp)) {
        const minutes = Math.round(this.#waitMs / 60_000)
        const missing = [
          ...checks.filter(({ state }) => state === 'not-run'),
          ...queued.map((check) => ({ ...check, reason: `still waited in GitHub's queue after ${minutes} minutes` })),
        ]
        const passed = checks.filter(({ state }) => state === 'pass').length
        if (missing.length === 0) {
          step({ kind: 'github', state: 'ok', text: `${passed} of ${checks.length} checks pass` })
          return { kind: 'green' }
        }
        // A workflow file that the pull request broke itself is a failure, not GitHub that could not run it.
        const broken = missing.find(({ cause }) => cause === 'startup')
        if (broken && (await workflowsChanged().catch(() => true))) {
          step({ kind: 'github', state: 'failed', text: `${broken.name} could not start` })
          return {
            kind: 'left',
            why: `${broken.name} could not start on GitHub, and the pull request changes .github, so it can be its own fault: ${broken.reason}`,
          }
        }
        const [first] = missing
        const why = `${first?.name}: ${first?.reason ?? 'GitHub did not run it'}${missing.length > 1 ? `, and ${missing.length - 1} more` : ''}`
        step({ kind: 'github', state: 'not-run', text: `could not run: ${why}` })
        return { kind: 'not-run', why }
      }
      if (checks.length === 0 && waited >= this.#noChecksMs) {
        step({ kind: 'github', state: 'failed', text: 'no checks' })
        return {
          kind: 'left',
          why: 'GitHub shows no checks for the pull request, so nothing there shows that it works.',
        }
      }
      const done = checks.length - queued.length - running.length
      step({
        kind: 'github',
        state: 'running',
        text: checks.length === 0 ? 'waits for its checks' : `${done} of ${checks.length} checks done`,
      })
      await pause(this.#pollMs, signal)
    }
  }

  /** Whether GitHub can merge it now, without conflicts and as its rules allow. `null` when it can, else why not. */
  async #mergeable(repo: string, number: number, base: string, { step, signal }: How): Promise<string | null> {
    const started = Date.now()
    step({ kind: 'conflicts', state: 'running', text: 'asks GitHub' })
    for (;;) {
      if (signal.aborted) return null
      const pr = await this.#github.pullRequestOf(repo, number).catch(() => null)
      const status = pr?.mergeStateStatus ?? 'UNKNOWN'
      if (pr?.mergeable === 'CONFLICTING' || status === 'DIRTY') {
        step({ kind: 'conflicts', state: 'failed', text: `conflicts with ${base}` })
        return `It conflicts with ${base}.`
      }
      if (pr?.mergeable === 'MERGEABLE' && (status === 'CLEAN' || status === 'HAS_HOOKS')) {
        step({ kind: 'conflicts', state: 'ok', text: 'none' })
        return null
      }
      const blocked = BLOCKED[status]
      if (pr?.mergeable === 'MERGEABLE' && blocked) {
        step({ kind: 'conflicts', state: 'failed', text: blocked.short(base) })
        return blocked.long(base)
      }
      if (Date.now() - started >= MERGEABLE_MS) {
        step({ kind: 'conflicts', state: 'failed', text: 'GitHub could not tell' })
        return 'GitHub could not tell whether it can be merged.'
      }
      await pause(Math.min(this.#pollMs, 5_000), signal)
    }
  }
}

/**
 * Why GitHub does not let a pull request without conflicts be merged, by its `mergeStateStatus`. Vecdo never goes
 * around it, like with the rights of an admin, and never updates the branch itself.
 */
const BLOCKED: Record<string, { short: (base: string) => string; long: (base: string) => string }> = {
  BEHIND: {
    short: (base) => `${base} went on`,
    long: (base) => `${base} has new commits, which GitHub wants in the pull request first.`,
  },
  BLOCKED: {
    short: () => 'blocked by its rules',
    long: () =>
      'The rules of the repository do not let it be merged yet, like without an approving review or a check that they require.',
  },
  UNSTABLE: { short: () => 'a check did not pass', long: () => 'Not every check on GitHub passed.' },
  DRAFT: { short: () => 'a draft', long: () => 'It is a draft.' },
}

/** Waits, or less when `signal` stops it, also where it did before. */
export function pause(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', done, { once: true })
  })
}

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
