import { promisify } from 'node:util'
import { type GithubRepo, RequestError } from '@vecdo/protocol'
import { cleanEnv } from './agent-process.ts'
import { program } from './guard.ts'
import { execFile } from './processes.ts'

const exec = promisify(execFile)

/** How long the list is kept: an account with many repositories takes a few seconds. */
const KEEP_MS = 5 * 60_000
/** Owned, shared and those of the organisations of the user, as GitHub lists them on its own pages. */
const LIST = 'user/repos?per_page=100&affiliation=owner,collaborator,organization_member&sort=pushed'
const FIELDS = '.[] | {name: .full_name, private: .private, pushedAt: .pushed_at, url: .clone_url, description}'
/** Of a pull request, what the Decider's merges need. */
const PULL_FIELDS = [
  ...['number', 'title', 'url', 'state', 'isDraft', 'author', 'isCrossRepository'],
  ...['baseRefName', 'headRefName', 'headRefOid', 'mergeable', 'mergeStateStatus'],
].join(',')

/** How GitHub can merge a pull request: with a merge commit, squashed, or rebased onto the base. */
export type MergeMethod = 'merge' | 'squash' | 'rebase'

/** A pull request, as GitHub says it is now. */
export interface PullRequest {
  number: number
  title: string
  url: string
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  isDraft: boolean
  /** Who opened it. */
  author: string
  /** It comes from a fork. */
  isCrossRepository: boolean
  baseRefName: string
  headRefName: string
  /** The commit it has now. */
  headRefOid: string
  /** `UNKNOWN` while GitHub still works it out. */
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN'
  /** Like `CLEAN`, `BEHIND`, `BLOCKED`, `DIRTY`, `UNSTABLE` or `UNKNOWN`. */
  mergeStateStatus: string
}

/** What GitHub says of one check of a commit. */
export interface CiCheck {
  name: string
  /**
   * `pass` and `skipped` are green. `queued`: it has not started; `running`; `failed`: it ran and failed, or was stopped
   * while it ran; `not-run`: GitHub could not run it, like at the limit of the minutes or the spending of the account, or
   * a workflow that could not start, as GitHub itself says, never guessed.
   */
  state: 'pass' | 'skipped' | 'queued' | 'running' | 'failed' | 'not-run'
  /** GitHub's own words of why it failed or did not run. `null` when it says none. */
  reason: string | null
  /**
   * For `not-run`, what GitHub says: `startup`, the workflow could not start, which a pull request can cause itself
   * with a broken workflow file; `approval`, it waits for someone to approve it; `stale`; `no-runner`, no runner ever
   * started the job, like at the limit of the minutes or the spending.
   */
  cause?: 'startup' | 'approval' | 'stale' | 'no-runner'
}

/** Conclusions of a check run or a workflow with which GitHub says that it did not run it. */
const NOT_RUN: Record<string, NonNullable<CiCheck['cause']>> = {
  startup_failure: 'startup',
  action_required: 'approval',
  stale: 'stale',
}

/**
 * The repository on GitHub that a remote points to, as `gh --repo` takes it: `owner/name`, or `host/owner/name` on
 * another host than github.com. `null` for an address that is not of a repository on a server, like a folder.
 */
export function repositoryOf(remote: string): string | null {
  const address = remote.trim()
  const found =
    /^(?:https?|ssh|git):\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(address) ??
    /^[\w.-]+@([\w.-]+):([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(address)
  if (!found) return null
  const [, host = '', owner = '', name = ''] = found
  if (!owner || !name) return null
  return host === 'github.com' || host === 'www.github.com' ? `${owner}/${name}` : `${host}/${owner}/${name}`
}

/**
 * GitHub, through the GitHub CLI, which has the sign-in. Vecdo never sees the token, like with the logins of the agents:
 * the repositories of the user, and the pull requests that the Decider merges when the user allowed it.
 */
export class GitHub {
  readonly #command: string[]
  #kept: { at: number; repos: GithubRepo[] } | null = null
  #login: string | null = null

  constructor(command: string[] = [program('gh')]) {
    this.#command = command
  }

  /**
   * Runs the GitHub CLI and gives what it printed. `allowed`: exit codes that are an answer too, like 8 of `gh pr
   * checks` while checks still run. Fails with what the user can do, in their words.
   */
  async #gh(args: string[], allowed: number[] = []): Promise<string> {
    const [cli = program('gh'), ...first] = this.#command
    try {
      const { stdout } = await exec(cli, [...first, ...args], {
        env: cleanEnv({ GH_PROMPT_DISABLED: '1', NO_COLOR: '1', GH_NO_UPDATE_NOTIFIER: '1' }),
        timeout: 60_000,
        maxBuffer: 50_000_000,
      })
      return stdout
    } catch (error) {
      const { code, stderr, stdout } = error as { code?: string | number; stderr?: string; stdout?: string }
      // Like failed checks, which `gh pr checks` prints and then exits with 1.
      if (typeof code === 'number' && allowed.includes(code) && stdout?.trim()) return stdout
      if (code === 'ENOENT') {
        throw new RequestError(
          'not_found',
          'The GitHub CLI is not installed. Install it, like with "brew install gh", and sign in with "gh auth login".',
        )
      }
      const said = (stderr || stdout || String(error)).trim()
      if (/auth login|not logged|authentication|HTTP 401/i.test(said)) {
        throw new RequestError(
          'unauthorized',
          'Sign in to GitHub in the terminal with "gh auth login", then try again.',
        )
      }
      throw new RequestError('internal', `GitHub did not answer: ${said.split('\n')[0]}`)
    }
  }

  async repos(refresh = false): Promise<GithubRepo[]> {
    if (!refresh && this.#kept && Date.now() - this.#kept.at < KEEP_MS) return this.#kept.repos
    const stdout = await this.#gh(['api', '--paginate', LIST, '--jq', FIELDS])
    const repos = stdout
      .split('\n')
      .filter(Boolean)
      .flatMap((line): GithubRepo[] => {
        try {
          const repo = JSON.parse(line)
          if (typeof repo.name !== 'string' || typeof repo.url !== 'string') return []
          const description = typeof repo.description === 'string' ? repo.description : null
          return [
            {
              name: repo.name,
              private: repo.private === true,
              pushedAt: Date.parse(repo.pushedAt) || 0,
              url: repo.url,
              description,
            },
          ]
        } catch {
          return [] // not a line of the list
        }
      })
      .sort((a, b) => b.pushedAt - a.pushedAt)
    this.#kept = { at: Date.now(), repos }
    return repos
  }

  /** Who is signed in to the GitHub CLI, by their login. Kept, since it does not change while Vecdo runs. */
  async login(): Promise<string> {
    this.#login ??= (await this.#gh(['api', 'user', '--jq', '.login'])).trim()
    return this.#login
  }

  /**
   * The default branch of a repository, and the ways it allows to merge, a merge commit first: it keeps every commit as
   * it is, so nothing of the work is lost, as the owner decided on 2026-12-10. Squashing or rebasing only when the
   * repository allows no merge commits.
   */
  async repository(repo: string): Promise<{ defaultBranch: string; methods: MergeMethod[] }> {
    const fields = 'defaultBranchRef,mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed'
    const data = JSON.parse(await this.#gh(['repo', 'view', repo, '--json', fields]))
    const methods: MergeMethod[] = [
      ...(data.mergeCommitAllowed ? (['merge'] as const) : []),
      ...(data.squashMergeAllowed ? (['squash'] as const) : []),
      ...(data.rebaseMergeAllowed ? (['rebase'] as const) : []),
    ]
    return { defaultBranch: String(data.defaultBranchRef?.name ?? ''), methods }
  }

  /** Asks the API of GitHub about a repository, on its host, and gives the JSON it answers. */
  async #api(repo: string, path: string): Promise<unknown> {
    const parts = repo.split('/')
    const [host, owner, name] = parts.length === 3 ? parts : [null, ...parts]
    const args = ['api', ...(host ? ['--hostname', host] : []), `repos/${owner}/${name}/${path}`]
    return JSON.parse(await this.#gh(args))
  }

  /**
   * How the pull requests of a repository stand that come from its own branch `head`, also those that are merged or
   * closed: for whether deleting the branch on the server would close one (`Backups`). Not those of a fork, whose
   * branch of the same name is another one.
   */
  async pullRequestsFrom(repo: string, head: string): Promise<('open' | 'merged' | 'closed')[]> {
    const fields = 'state,headRefName,isCrossRepository'
    const list = ['pr', 'list', '--repo', repo, '--head', head, '--state', 'all', '--limit', '100', '--json', fields]
    const found = JSON.parse(await this.#gh(list)) as {
      state?: string
      headRefName?: string
      isCrossRepository?: boolean
    }[]
    return found
      .filter((request) => request.headRefName === head && request.isCrossRepository !== true)
      .map(({ state }) => (state === 'OPEN' ? 'open' : state === 'MERGED' ? 'merged' : 'closed'))
  }

  /**
   * How many open pull requests of a repository would merge into its branch `base`, also those of forks: GitHub closes
   * them when the branch is deleted, and no Undo opens them again (`Backups`).
   */
  async pullRequestsInto(repo: string, base: string): Promise<number> {
    const list = ['pr', 'list', '--repo', repo, '--base', base, '--state', 'open', '--limit', '100']
    const found = JSON.parse(await this.#gh([...list, '--json', 'baseRefName'])) as { baseRefName?: string }[]
    return found.filter((request) => request.baseRefName === base).length
  }

  /** A pull request of a repository on GitHub, by its branch or number, as the merges of the Decider need it. `null` when there is none. */
  async pullRequestOf(repo: string, which: string | number): Promise<PullRequest | null> {
    let data: Record<string, unknown>
    try {
      data = JSON.parse(await this.#gh(['pr', 'view', String(which), '--repo', repo, '--json', PULL_FIELDS]))
    } catch (error) {
      if (error instanceof RequestError && /no pull requests? found/i.test(error.message)) return null
      throw error
    }
    const text = (value: unknown) => (typeof value === 'string' ? value : '')
    const author = data.author as { login?: unknown } | null | undefined
    const mergeable = text(data.mergeable)
    return {
      ...{ number: Number(data.number), title: text(data.title), url: text(data.url) },
      state: text(data.state) === 'MERGED' ? 'MERGED' : text(data.state) === 'CLOSED' ? 'CLOSED' : 'OPEN',
      isDraft: data.isDraft === true,
      author: text(author?.login),
      isCrossRepository: data.isCrossRepository === true,
      ...{
        baseRefName: text(data.baseRefName),
        headRefName: text(data.headRefName),
        headRefOid: text(data.headRefOid),
      },
      mergeable: mergeable === 'MERGEABLE' || mergeable === 'CONFLICTING' ? mergeable : 'UNKNOWN',
      mergeStateStatus: text(data.mergeStateStatus) || 'UNKNOWN',
    }
  }

  /**
   * The checks of a commit on GitHub, by what GitHub says of each: the check runs of its apps, like GitHub Actions, the
   * statuses that other services set, and workflows that GitHub could not start, which have no check runs. Empty when
   * GitHub has none for it, or none yet.
   */
  async ci(repo: string, sha: string): Promise<CiCheck[]> {
    const [runs, status, workflows] = (
      await Promise.all([
        this.#api(repo, `commits/${sha}/check-runs?per_page=100`),
        this.#api(repo, `commits/${sha}/status`),
        // A repository without GitHub Actions has none.
        this.#api(repo, `actions/runs?head_sha=${sha}&per_page=100`).catch(() => ({})),
      ])
    ).map(asRecord) as [Record<string, unknown>, Record<string, unknown>, Record<string, unknown>]
    const checks: CiCheck[] = []
    for (const run of listOf(runs.check_runs)) {
      const name = textOf(run.name) || 'A check'
      const status = textOf(run.status)
      const conclusion = textOf(run.conclusion)
      if (status !== 'completed')
        checks.push({ name, state: status === 'in_progress' ? 'running' : 'queued', reason: null })
      else if (conclusion === 'success') checks.push({ name, state: 'pass', reason: null })
      else if (conclusion === 'neutral' || conclusion === 'skipped')
        checks.push({ name, state: 'skipped', reason: null })
      else {
        // A job of GitHub Actions that no runner ever started did not run, whatever GitHub calls its end.
        const cause =
          NOT_RUN[conclusion] ??
          (textOf(asRecord(run.app).slug) === 'github-actions' && !(await this.#started(repo, run.id))
            ? 'no-runner'
            : undefined)
        const reason =
          (await this.#reasonOf(repo, run)) ??
          `GitHub says ${conclusion.replaceAll('_', ' ') || 'it ended without a result'}.`
        checks.push(cause ? { name, state: 'not-run', reason, cause } : { name, state: 'failed', reason })
      }
    }
    for (const one of listOf(status.statuses)) {
      const name = textOf(one.context) || 'A status'
      const state = textOf(one.state)
      const reason = textOf(one.description) || null
      if (state === 'success') checks.push({ name, state: 'pass', reason: null })
      else if (state === 'pending') checks.push({ name, state: 'running', reason: null })
      else checks.push({ name, state: 'failed', reason })
    }
    const without = checks.length === 0
    for (const run of listOf(workflows.workflow_runs)) {
      const name = `${textOf(run.name) || 'A workflow'} (workflow)`
      const conclusion = textOf(run.status) === 'action_required' ? 'action_required' : textOf(run.conclusion)
      // A workflow that could not start has no check runs.
      const cause =
        conclusion === 'startup_failure' || conclusion === 'action_required' ? NOT_RUN[conclusion] : undefined
      if (cause)
        checks.push({
          ...{ name, state: 'not-run', cause },
          reason: `GitHub could not start the workflow: ${conclusion.replaceAll('_', ' ')}.`,
        })
      // Waits for a runner before it has jobs, which then have no check runs yet.
      else if (without && textOf(run.status) !== 'completed') checks.push({ name, state: 'queued', reason: null })
    }
    return checks
  }

  /** Whether a runner started the job of GitHub Actions of a check run. When GitHub does not say, it counts as started. */
  async #started(repo: string, id: unknown): Promise<boolean> {
    try {
      const job = asRecord(await this.#api(repo, `actions/jobs/${String(id)}`))
      return listOf(job.steps).length > 0 || Boolean(textOf(job.runner_name))
    } catch {
      return true
    }
  }

  /** Why a check run failed or did not run, in GitHub's own words: its first annotation, else its title. */
  async #reasonOf(repo: string, run: Record<string, unknown>): Promise<string | null> {
    const list = listOf(await this.#api(repo, `check-runs/${String(run.id)}/annotations`).catch(() => []))
    const failure = list.find((note) => textOf(note.annotation_level) === 'failure') ?? list[0]
    const output = asRecord(run.output)
    const words = textOf(asRecord(failure).message) || textOf(output.title) || textOf(output.summary)
    const line = words.replace(/\s+/g, ' ').trim()
    return line ? (line.length > 300 ? `${line.slice(0, 299)}…` : line) : null
  }

  /**
   * Merges a pull request, only when it still has exactly the commit `sha`, so that nothing that was pushed after it was
   * verified goes in with it. Never with the rights of an admin, which would pass over the rules of the repository.
   */
  async merge(repo: string, number: number, method: MergeMethod, sha: string): Promise<void> {
    await this.#gh(['pr', 'merge', String(number), '--repo', repo, `--${method}`, '--match-head-commit', sha])
  }
}

const textOf = (value: unknown) => (typeof value === 'string' ? value : '')
const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
const listOf = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.map(asRecord) : [])
