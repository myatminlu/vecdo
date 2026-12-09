import type { DeciderMerge, MergeStep, Turn } from '@vecdo/protocol'
import { type CiCheck, type GitHub, type MergeMethod, type PullRequest, repositoryOf } from './github.ts'
import { andList, COMMIT_FIRST, PUSH_FIRST } from './instructions.ts'
import type { GreenForMerge, LocalCiResult } from './runner.ts'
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
export type Merged =
  | { kind: 'merged'; merge: DeciderMerge }
  /** Not yet: the agent fixes what `work` says first, and the Decider decides again at the end of its turn. */
  | { kind: 'fix'; merge: DeciderMerge | null; why: string; work: string }
  /** The user decides, for `why`. */
  | { kind: 'left'; merge: DeciderMerge | null; why: string }
  /** No pull request into the main branch, like one into another branch or none yet: as if merging was not allowed. */
  | { kind: 'other' }

/** How a merge hears and tells what happens. */
type How = { signal: AbortSignal; step: (step: MergeStep) => void }

/** Vecdo's checks and a review of what a task's own folder has now, see `Runner.greenForMerge`. */
export type Green = (turn: Turn, how: How & { base: string }) => Promise<GreenForMerge>
/** The CI of the project on this computer, see `Runner.localCiForMerge`. */
export type LocalCi = (turn: Turn, how: How & { sha: string }) => Promise<LocalCiResult>

/** How often GitHub is asked again while its checks run or it works out whether it can merge. */
const POLL_MS = 30_000
/** How long the checks on GitHub may take, as the owner chose (2A). Then what still runs is the user's. */
const WAIT_MS = 60 * 60_000
/** How long GitHub may take to show the checks of a new commit. */
const NO_CHECKS_MS = 3 * 60_000
/** How long GitHub may take to work out whether it can merge. */
const MERGEABLE_MS = 2 * 60_000

/** How GitHub merged it, in the words of the chat. */
const METHOD_WORDS: Record<MergeMethod, string> = {
  merge: 'with a merge commit',
  squash: 'squashed into one commit',
  rebase: 'rebased onto it',
}

/** What the CI on GitHub said in the end. */
type GithubCi = { kind: 'green' } | { kind: 'not-run'; why: string } | { kind: 'left'; why: string }

export class Merging {
  readonly #store: Store
  readonly #workspaces: Workspaces
  readonly #github: GitHub
  readonly #green: Green
  readonly #localCi: LocalCi
  readonly #pollMs: number
  readonly #waitMs: number
  readonly #noChecksMs: number

  constructor({
    store,
    workspaces,
    github,
    green,
    localCi,
    pollMs = POLL_MS,
    waitMs = WAIT_MS,
    noChecksMs = NO_CHECKS_MS,
  }: {
    store: Store
    workspaces: Workspaces
    github: GitHub
    green: Green
    localCi: LocalCi
    /** Shorter in tests. */
    pollMs?: number | undefined
    waitMs?: number | undefined
    noChecksMs?: number | undefined
  }) {
    this.#store = store
    this.#workspaces = workspaces
    this.#github = github
    this.#green = green
    this.#localCi = localCi
    this.#pollMs = pollMs
    this.#waitMs = waitMs
    this.#noChecksMs = noChecksMs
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
    const left = (why: string, merge: DeciderMerge | null = null): Merged => ({ kind: 'left', merge, why })
    const { workspaceId } = this.#store.getChat(turn.chatId)
    const workspace = this.#store.getWorkspace(workspaceId)
    if (workspace.copy) return left('The task works in a copy of a folder without git, which has no pull request.')
    // Its other repositories would stay behind, and with them what fits together.
    if (workspace.repositories.length > 0)
      return left('The task also changes another repository, which it would leave behind.')
    const remote = await this.#workspaces.origin(workspaceId)
    const repo = remote ? repositoryOf(remote) : null
    if (!repo) return left('The repository has no remote on GitHub.')
    let found: [Awaited<ReturnType<GitHub['repository']>>, PullRequest | null, string]
    try {
      found = await Promise.all([
        this.#github.repository(repo),
        this.#github.pullRequestOf(repo, workspace.branch),
        this.#github.login(),
      ])
    } catch (error) {
      return left(`GitHub could not be asked: ${messageOf(error)}`)
    }
    const [{ defaultBranch, methods }, pr, login] = found
    // None yet, or into another branch: like without the switch, the merge asks the user.
    if (!pr || (pr.state === 'OPEN' && pr.baseRefName !== defaultBranch)) return { kind: 'other' }
    if (pr.state === 'MERGED') return left(`Pull request #${pr.number} is merged already.`)
    if (pr.state === 'CLOSED') return left(`Pull request #${pr.number} is closed.`)
    if (pr.isCrossRepository || pr.headRefName !== workspace.branch)
      return left(`Pull request #${pr.number} comes from another repository.`)
    if (pr.author !== login) return left(`Pull request #${pr.number} is of someone else (${pr.author}).`)
    if (pr.isDraft) return left(`Pull request #${pr.number} is a draft.`)
    // What is merged has to be what is checked: everything committed, and pushed as it is.
    const { head, clean } = await this.#workspaces.committed(workspaceId)
    if (!clean) return { kind: 'fix', why: 'Not everything is committed.', work: COMMIT_FIRST, merge: null }
    if (pr.headRefOid !== head) {
      if (await this.#workspaces.contains(workspaceId, pr.headRefOid))
        return { kind: 'fix', why: 'The newest commits are not pushed.', work: PUSH_FIRST, merge: null }
      return left(`Pull request #${pr.number} has commits that the task does not have.`)
    }

    let merge: DeciderMerge = {
      ...{ number: pr.number, title: pr.title, url: pr.url, head: pr.headRefName, base: defaultBranch, sha: head },
      state: 'checking',
      steps: (['checks', 'review', 'github', 'conflicts', 'merge'] as const).map((kind) => ({
        ...{ kind, state: 'waiting' as const, text: '' },
      })),
      ...{ why: null, method: null, at: null },
    }
    const publish = (changes: Partial<DeciderMerge>) => {
      merge = { ...merge, ...changes }
      this.#store.changeDeciderRun(runId, { merge })
      this.#store.append(turn, { type: 'merge', runId, merge })
    }
    const step = (next: MergeStep) => {
      const before = merge.steps.find(({ kind }) => kind === next.kind)
      if (before?.state === next.state && before.text === next.text) return
      // The CI on this computer shows only when it stands in for the one on GitHub, right after it.
      const steps = before
        ? merge.steps.map((one) => (one.kind === next.kind ? next : one))
        : merge.steps.flatMap((one) => (one.kind === 'github' ? [one, next] : [one]))
      publish({ steps })
    }
    const end = (state: 'fixing' | 'left', why: string) => {
      publish({ state, why, at: Date.now() })
      return merge
    }
    const stopped = () => {
      const why = typeof signal.reason === 'string' ? signal.reason : 'Vecdo stopped before it merged.'
      return left(why, end('left', why))
    }
    publish({})

    const green = await this.#green(turn, { base: defaultBranch, signal, step })
    if (signal.aborted) return stopped()
    if (!green.ok) {
      if (green.fix) return { kind: 'fix', why: green.why, work: green.work, merge: end('fixing', green.why) }
      return left(green.why, end('left', green.why))
    }

    // A workflow that could not start is the pull request's own fault when it changes the workflows.
    const workflowsChanged = async () => {
      const { commit } = await this.#workspaces.mergeBase(workspaceId, defaultBranch)
      const files = await this.#workspaces.changedBetween(workspaceId, commit, head)
      return files.some((file) => file === '.github' || file.startsWith('.github/'))
    }
    const ci = await this.#githubCi(repo, pr.number, head, { step, still, signal, workflowsChanged })
    if (signal.aborted) return stopped()
    if (ci.kind === 'left') return left(ci.why, end('left', ci.why))
    if (ci.kind === 'not-run') {
      // Only what GitHub could not run, never what failed there, as the owner decided on 2026-12-10, and only the work
      // of the user's own task: a branch of this repository, which has exactly the commits of the task. Never code of
      // someone else, which would run on this computer, maybe without the guard.
      const own = !pr.isCrossRepository && pr.author === login && pr.headRefName === workspace.branch
      if (!own || pr.headRefOid !== head) {
        const why = `The CI on GitHub could not run (${ci.why}), and the CI on this computer runs only the work of your own task.`
        return left(why, end('left', why))
      }
      const local = await this.#localCi(turn, { sha: head, signal, step })
      if (signal.aborted) return stopped()
      if (!local.ok) {
        const why = `The CI on GitHub could not run (${ci.why}), and ${local.why}`
        return left(why, end('left', why))
      }
    }

    const blocked = await this.#mergeable(repo, pr.number, defaultBranch, { step, signal })
    if (signal.aborted) return stopped()
    if (blocked !== null) return left(blocked, end('left', blocked))

    // The last look before what cannot be undone.
    const late = still() ?? this.#turnedOff()
    if (late !== null) return left(late, end('left', late))
    // A merge commit keeps every commit of the work as it is.
    const [method] = methods
    if (!method) {
      const why = 'The repository allows no way to merge a pull request.'
      step({ kind: 'merge', state: 'failed', text: 'not allowed' })
      return left(why, end('left', why))
    }
    step({ kind: 'merge', state: 'running', text: `merges into ${defaultBranch}` })
    try {
      // Only exactly the commit that was verified, never as an admin, never deleting the branch.
      await this.#github.merge(repo, pr.number, method, head)
    } catch (error) {
      const why = `GitHub did not merge it: ${messageOf(error)}`
      step({ kind: 'merge', state: 'failed', text: 'GitHub refused' })
      return left(why, end('left', why))
    }
    // GitHub may take a moment to say so.
    let after: PullRequest | null = null
    for (let look = 0; look < 5 && after?.state !== 'MERGED'; look++) {
      if (look > 0) await pause(Math.min(this.#pollMs, 2_000), signal)
      after = await this.#github.pullRequestOf(repo, pr.number).catch(() => null)
    }
    if (after?.state !== 'MERGED') {
      const why = 'GitHub has not merged it yet, like when it waits in a merge queue. It merges it itself.'
      step({ kind: 'merge', state: 'running', text: 'GitHub merges it later' })
      return left(why, end('left', why))
    }
    step({ kind: 'merge', state: 'ok', text: `${METHOD_WORDS[method]}, exactly ${head.slice(0, 7)}` })
    publish({ state: 'merged', method, at: Date.now() })
    return { kind: 'merged', merge }
  }

  /** Why it may not merge after the user turned merging off meanwhile, else `null`. */
  #turnedOff(): string | null {
    const { mode, merge } = this.#store.getSettings().decider
    return mode === 'on' && merge ? null : 'Merging was turned off meanwhile.'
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
      const late = still() ?? this.#turnedOff()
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

/** Waits, or less when `signal` stops it. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done, { once: true })
  })
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
