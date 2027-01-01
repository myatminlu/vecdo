import { promisify } from 'node:util'
import { type GithubRepo, RequestError } from '@vecdo/protocol'
import { cleanEnv } from './agent-process.ts'
import { program } from './guard.ts'
import { isWindows } from './platform.ts'
import { execFile } from './processes.ts'

const exec = promisify(execFile)

/** How long the list is kept: an account with many repositories takes a few seconds. */
const KEEP_MS = 5 * 60_000
/** The usual way to install the GitHub CLI on this computer. */
const INSTALL_GH = isWindows ? 'winget install GitHub.cli' : 'brew install gh'
/** Where the app connects GitHub, for whoever never used a terminal. */
const IN_THE_APP = 'GitHub is not connected. Press "Connect GitHub" in "Clone a repository" in the app'
/** What to do where nobody is signed in to GitHub, or where not even its CLI is there: whatever asks GitHub says this. */
export const NOT_SIGNED_IN = `${IN_THE_APP}, or run "gh auth login" in a terminal. Then try again.`
export const NO_GITHUB_CLI = `${IN_THE_APP}, which gets the GitHub CLI too. Or install that yourself, like with "${INSTALL_GH}", and run "gh auth login".`
/** Owned, shared and those of the organisations of the user, as GitHub lists them on its own pages. */
const LIST = 'user/repos?per_page=100&affiliation=owner,collaborator,organization_member&sort=pushed'
const FIELDS = '.[] | {name: .full_name, private: .private, pushedAt: .pushed_at, url: .clone_url, description}'
/** Of a pull request, what the Decider's merges need. */
const PULL_FIELDS = [
  ...['number', 'title', 'url', 'state', 'isDraft', 'author', 'isCrossRepository'],
  ...['baseRefName', 'headRefName', 'headRefOid', 'mergeable', 'mergeStateStatus', 'closedAt', 'mergedAt'],
].join(',')
/** And who brings it on (pull-moves.ts), in the same request. An older gh does not know all of these. */
const MORE_FIELDS = ['createdAt', 'autoMergeRequest', 'reviewDecision', 'reviewRequests'].join(',')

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
  /** When it was merged or closed. Missing while it is open, and where that was not asked. */
  endedAt?: number
  /** When it was opened. Missing where GitHub did not say it. */
  openedAt?: number
  /** Somebody set it to merge by itself as soon as GitHub lets it. */
  mergesItself?: boolean
  /**
   * How it stands with its reviews, where these hold it up: somebody was asked for one, its branch takes nothing without
   * one and nobody was asked, or somebody wants changes.
   */
  review?: 'asked' | 'missing' | 'changes'
}

/** One check of the newest commit of a pull request, as `pullNow` gives it. */
export interface PullCheck {
  name: string
  /**
   * `waiting`: it has not ended. Only `pass` says that the code works: `skipped` looked at nothing, and `not-run` is one
   * that GitHub could not run, like at the limit of the minutes or before somebody approves it.
   */
  state: 'pass' | 'skipped' | 'waiting' | 'failed' | 'not-run'
  /** The rules of the repository ask for it. */
  required: boolean
  /** The file of the workflow of GitHub Actions that it is of, and what started that. `null` for any other. */
  workflow: { path: string; event: string } | null
}

/** A pull request with all that counts for a merge, as GitHub says it at one moment. */
export interface PullNow extends PullRequest {
  /** The files of `headRefOid`, as the id of their tree. */
  tree: string
  /** The main branch of the repository, and its newest commit. */
  main: { name: string; tip: string }
  /** It is merged through a queue: later, together with others. */
  queued: boolean
  /** Who asked for changes in a review, and nobody took that back. */
  changesAskedBy: string[]
  /**
   * Another pull request that was open from the same branch while this one was, by its number, else `null`. GitHub says
   * the checks of both of the same commit, and one into another branch may have run another CI.
   */
  beside: number | null
  /** The checks of `headRefOid`, without those that ran for another base or for the pull request of another branch. */
  checks: PullCheck[]
  /** What GitHub says of all of its checks together, like `SUCCESS`. `null` without one. */
  rollup: string | null
  /** It has more checks than `checks` has. */
  more: boolean
  /** The commit that its merge made. */
  mergeCommit: string | null
}

/** A release on GitHub that everybody sees. */
export interface Release {
  tag: string
  /** When it came out. */
  at: number
  /** GitHub calls it a pre-release. */
  early: boolean
  /** `isUp`: it is there to its end. */
  files: { name: string; isUp: boolean }[]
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

/** How a branch came to be on the server. `commit` is empty where GitHub does not say which one it began with. */
export interface BranchMade {
  at: number
  by: string
  commit: string
}

/** All of a pull request at one moment, so that nothing changes between two of its parts. */
const PULL_NOW = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    defaultBranchRef { name target { oid } }
    pullRequest(number: $number) {
      number title url state isDraft isCrossRepository baseRefName headRefName headRefOid mergeable mergeStateStatus
      isMergeQueueEnabled createdAt author { login } mergeCommit { oid }
      timelineItems(last: 1, itemTypes: [BASE_REF_CHANGED_EVENT, AUTOMATIC_BASE_CHANGE_SUCCEEDED_EVENT]) { nodes {
        ... on BaseRefChangedEvent { createdAt }
        ... on AutomaticBaseChangeSucceededEvent { createdAt }
      } }
      headRef { associatedPullRequests(last: 100) { nodes { number closedAt } } }
      latestOpinionatedReviews(first: 100, writersOnly: true) { nodes { state author { login } } }
      commits(last: 1) { nodes { commit {
        oid tree { oid }
        checkSuites(first: 100) { pageInfo { hasNextPage } nodes { status conclusion ...run } }
        statusCheckRollup { state contexts(first: 100) {
          pageInfo { hasNextPage }
          nodes {
            __typename
            ... on CheckRun {
              name status conclusion startedAt isRequired(pullRequestNumber: $number)
              steps(first: 1) { totalCount } checkSuite { ...run }
            }
            ... on StatusContext { context state isRequired(pullRequestNumber: $number) }
          }
        } }
      } } }
    }
  }
}
fragment run on CheckSuite { createdAt branch { name } workflowRun { event file { path } workflow { name } } }`

/**
 * How long after another base, or the end of another pull request, a run may still be of what was there before: GitHub
 * begins it some seconds after it says for what it is.
 */
const SETTLES_MS = 2 * 60_000

/**
 * GitHub, through the GitHub CLI, which has the sign-in. Vecdo never sees the token, like with the logins of the agents:
 * the repositories of the user, and the pull requests that the Decider merges when the user allowed it.
 */
export class GitHub {
  readonly #command: string[]
  #kept: { at: number; repos: GithubRepo[] } | null = null
  #login: string | null = null
  /** Whether its `gh` knows all that says who brings a pull request on. */
  #knowsMore = true

  /** `command`: the fake of a test. Else gh as it is when it is asked, since Vecdo may get it only later (own-gh.ts). */
  constructor(command: string[] = []) {
    this.#command = command
  }

  /** The user signed in anew, maybe as somebody else: nothing of before counts. */
  forget(): void {
    this.#kept = null
    this.#login = null
    this.#knowsMore = true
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
      if (code === 'ENOENT') throw new RequestError('not_found', NO_GITHUB_CLI)
      const said = (stderr || stdout || String(error)).trim()
      if (/auth login|not logged|authentication|HTTP 401/i.test(said))
        throw new RequestError('unauthorized', NOT_SIGNED_IN)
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

  /** Who is signed in to the GitHub CLI, by their login. Kept, since it hardly changes while Vecdo runs. */
  async login(anew = false): Promise<string> {
    if (anew) this.#login = null
    this.#login ??= (await this.#gh(['api', 'user', '--jq', '.login'])).trim()
    return this.#login
  }

  /**
   * Whom the commits of the user are by: their name, and the address that GitHub gives everybody for this, by which it
   * knows them and which shows nobody their own one.
   */
  async author(): Promise<{ name: string; email: string }> {
    const { id, login, name } = asRecord(JSON.parse(await this.#gh(['api', 'user', '--jq', '{id, login, name}'])))
    if (typeof login !== 'string' || typeof id !== 'number') throw new Error('GitHub does not say who is signed in.')
    return { name: textOf(name) || login, email: `${id}+${login}@users.noreply.github.com` }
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
    return JSON.parse(await this.#read(repo, path))
  }

  /** Reads from the API of GitHub about a repository, on its host, or with a / before the `path` about anything there. */
  #read(repo: string, path: string, options: string[] = []): Promise<string> {
    const { onHost, owner, name } = placeOf(repo)
    const place = path.startsWith('/') ? path.slice(1) : `repos/${owner}/${name}${path && '/'}${path}`
    return this.#gh(['api', ...onHost, place, ...options])
  }

  /** What `jq` takes from an answer of the API about a repository, so that nothing else of it comes here. */
  async look(repo: string, path: string, jq: string): Promise<unknown> {
    const said = (await this.#read(repo, path, ['--jq', jq])).trim()
    try {
      return JSON.parse(said)
    } catch {
      return said // a text alone, which gh prints without quotes
    }
  }

  /** Asks about a repository in GraphQL, only to read. `variables` beside its `$owner` and `$name`. */
  async query(repo: string, query: string, variables: Record<string, string | number>): Promise<unknown> {
    const { onHost, owner, name } = placeOf(repo)
    // -F makes a number of what looks like one, which a name must not become.
    const given = Object.entries(variables).flatMap(([key, value]) => [
      typeof value === 'number' ? '-F' : '-f',
      `${key}=${value}`,
    ])
    const words = ['-f', `owner=${owner}`, '-f', `name=${name}`, ...given, '-f', `query=${query}`]
    const data = asRecord(JSON.parse(await this.#gh(['api', 'graphql', ...onHost, ...words]))).data
    return asRecord(data).repository
  }

  /** The text of a file of a repository at a commit. */
  textAt(repo: string, path: string, commit: string): Promise<string> {
    const place = `contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${commit}`
    return this.#read(repo, place, ['-H', 'Accept: application/vnd.github.raw+json'])
  }

  /** Where a commit parted from another one, as GitHub knows their history. */
  async parted(repo: string, from: string, commit: string): Promise<{ commit: string; tree: string }> {
    const jq = '.merge_base_commit | {commit: .sha, tree: .commit.tree.sha}'
    const { commit: at, tree } = asRecord(await this.look(repo, `compare/${from}...${commit}`, jq))
    if (typeof at !== 'string' || typeof tree !== 'string') throw new Error('GitHub does not say where it parted.')
    return { commit: at, tree }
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
    const fields = this.#knowsMore ? `${PULL_FIELDS},${MORE_FIELDS}` : PULL_FIELDS
    let data: Record<string, unknown>
    try {
      data = JSON.parse(await this.#gh(['pr', 'view', String(which), '--repo', repo, '--json', fields]))
    } catch (error) {
      if (!(error instanceof RequestError)) throw error
      // The first is what it says of a branch, the other of a number.
      if (/no pull requests? found|could not resolve to a pullrequest/i.test(error.message)) return null
      if (!this.#knowsMore || !/unknown json field/i.test(error.message)) throw error
      this.#knowsMore = false
      return this.pullRequestOf(repo, which)
    }
    return pullOf(data)
  }

  /** When a pull request was opened. */
  async openedAt(repo: string, number: number): Promise<number | null> {
    return Date.parse(textOf(asRecord(await this.#api(repo, `pulls/${number}`)).created_at)) || null
  }

  /** When a branch was made on the server last, by whom, and with which commit. `null`: GitHub does not say it. */
  async branchMade(repo: string, branch: string): Promise<BranchMade | null> {
    const ref = encodeURIComponent(`refs/heads/${branch}`)
    const made = await this.#api(repo, `activity?ref=${ref}&activity_type=branch_creation&per_page=1`)
    const [{ timestamp, actor, after } = {}] = listOf(made)
    const at = Date.parse(textOf(timestamp))
    return at ? { at, by: textOf(asRecord(actor).login), commit: textOf(after) } : null
  }

  /**
   * To which commits a branch on the server was moved and when, the newest first, by the clock of GitHub: the date of a
   * commit says whoever makes it.
   */
  async pushesTo(repo: string, branch: string): Promise<{ at: number; to: string }[]> {
    const ref = encodeURIComponent(`refs/heads/${branch}`)
    return listOf(await this.#api(repo, `activity?ref=${ref}&per_page=100`))
      .flatMap(({ timestamp, after }) => ({ at: Date.parse(textOf(timestamp)) || 0, to: textOf(after) }))
      .filter(({ at, to }) => at > 0 && to !== '')
      .toSorted((a, b) => b.at - a.at)
  }

  /** The files that a pull request changes: how many, and the first hundred of them, which is all that `gh` says. */
  async filesOf(repo: string, number: number): Promise<{ count: number; paths: string[] }> {
    const said = await this.#gh(['pr', 'view', String(number), '--repo', repo, '--json', 'changedFiles,files'])
    const { changedFiles, files } = asRecord(JSON.parse(said))
    const paths = listOf(files).flatMap(({ path }) => textOf(path) || [])
    return { count: typeof changedFiles === 'number' ? changedFiles : paths.length, paths }
  }

  /** The commit that a branch or a tag has now. */
  async commitOf(repo: string, ref: string): Promise<string> {
    const sha = textOf(asRecord(await this.#api(repo, `commits/${encodeURIComponent(ref)}`)).sha)
    if (!sha) throw new Error(`GitHub shows no commit of ${ref}.`)
    return sha
  }

  /** The releases that everybody sees, the newest first, with their files. Without drafts. */
  async releases(repo: string): Promise<Release[]> {
    return listOf(await this.#api(repo, 'releases?per_page=10'))
      .filter(({ draft, tag_name }) => draft !== true && textOf(tag_name) !== '')
      .map((release) => ({
        tag: textOf(release.tag_name),
        at: Date.parse(textOf(release.published_at)) || 0,
        early: release.prerelease === true,
        files: listOf(release.assets).map(({ name, state }) => ({ name: textOf(name), isUp: state === 'uploaded' })),
      }))
      .toSorted((a, b) => b.at - a.at)
  }

  /** A pull request with its checks and the main branch, all at one moment, for a merge that nobody is asked about. */
  async pullNow(repo: string, number: number): Promise<PullNow> {
    const { defaultBranchRef, pullRequest } = asRecord(await this.query(repo, PULL_NOW, { number }))
    if (!pullRequest) throw new Error(`GitHub shows no pull request #${number}.`)
    const pr = asRecord(pullRequest)
    const main = asRecord(defaultBranchRef)
    const { commit } = asRecord(listOf(asRecord(pr.commits).nodes)[0])
    const { oid, tree, statusCheckRollup, checkSuites } = asRecord(commit)
    // What is said of a commit has to be of the one that the pull request has.
    if (textOf(oid) !== textOf(pr.headRefOid)) throw new Error('GitHub does not know its newest commit yet.')
    const rollup = asRecord(statusCheckRollup)
    const contexts = asRecord(rollup.contexts)
    const suites = asRecord(checkSuites)
    const began = Date.parse(textOf(pr.createdAt))
    const [moved] = listOf(asRecord(pr.timelineItems).nodes)
    const since = Math.max(began, moved ? Date.parse(textOf(moved.createdAt)) + SETTLES_MS : 0)
    // A pull request runs the workflows as they are together with its base, which a check of its commit does not say.
    const isOfThis = (suite: unknown) => {
      const { createdAt, branch, workflowRun } = asRecord(suite)
      if (asRecord(workflowRun).event !== 'pull_request') return true
      return asRecord(branch).name === pr.headRefName && Date.parse(textOf(createdAt)) >= since
    }
    const checks = newest(listOf(contexts.nodes).filter(({ checkSuite }) => isOfThis(checkSuite)))
    const others = listOf(asRecord(asRecord(pr.headRef).associatedPullRequests).nodes)
    const beside = others.find(({ number: other, closedAt }) => {
      const isOver = Date.parse(textOf(closedAt)) + SETTLES_MS < began
      return other !== pr.number && !isOver
    })
    return {
      ...pullOf(pr),
      tree: textOf(asRecord(tree).oid),
      main: { name: textOf(main.name), tip: textOf(asRecord(main.target).oid) },
      queued: pr.isMergeQueueEnabled !== false,
      changesAskedBy: listOf(asRecord(pr.latestOpinionatedReviews).nodes)
        .filter(({ state }) => state === 'CHANGES_REQUESTED')
        .map(({ author }) => textOf(asRecord(author).login) || 'somebody'),
      beside: beside ? Number(beside.number) : null,
      checks: [...checks, ...runsWithout(checks, listOf(suites.nodes).filter(isOfThis))],
      rollup: textOf(rollup.state) || null,
      more:
        asRecord(suites.pageInfo).hasNextPage !== false ||
        (statusCheckRollup != null && asRecord(contexts.pageInfo).hasNextPage !== false),
      mergeCommit: textOf(asRecord(pr.mergeCommit).oid) || null,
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

/** What a pull request is, from the words of `gh pr view` and of GraphQL, which are the same. */
function pullOf(data: Record<string, unknown>): PullRequest {
  const state = textOf(data.state)
  const mergeable = textOf(data.mergeable)
  const isOver = state === 'MERGED' || state === 'CLOSED'
  const endedAt = isOver ? Date.parse(textOf(data.mergedAt) || textOf(data.closedAt)) : Number.NaN
  const openedAt = Date.parse(textOf(data.createdAt))
  const review = isOver ? undefined : reviewOf(textOf(data.reviewDecision), listOf(data.reviewRequests).length)
  return {
    ...{ number: Number(data.number), title: textOf(data.title), url: textOf(data.url) },
    state: isOver ? state : 'OPEN',
    isDraft: data.isDraft === true,
    author: textOf(asRecord(data.author).login),
    isCrossRepository: data.isCrossRepository === true,
    ...{
      baseRefName: textOf(data.baseRefName),
      headRefName: textOf(data.headRefName),
      headRefOid: textOf(data.headRefOid),
    },
    mergeable: mergeable === 'MERGEABLE' || mergeable === 'CONFLICTING' ? mergeable : 'UNKNOWN',
    mergeStateStatus: textOf(data.mergeStateStatus) || 'UNKNOWN',
    ...(Number.isNaN(endedAt) ? {} : { endedAt }),
    ...(Number.isNaN(openedAt) ? {} : { openedAt }),
    ...(!isOver && data.autoMergeRequest ? { mergesItself: true } : {}),
    ...(review ? { review } : {}),
  }
}

/** How the reviews of a pull request hold it up, by what GitHub decided of them and how many it still asks for. */
function reviewOf(decision: string, asked: number): PullRequest['review'] {
  // Who wanted changes and is asked once more looks again.
  if (decision === 'APPROVED') return undefined
  if (asked > 0) return 'asked'
  return decision === 'CHANGES_REQUESTED' ? 'changes' : decision === 'REVIEW_REQUIRED' ? 'missing' : undefined
}

/** What the words of GitHub for a check or a workflow mean here. What it says in a way that is new did not pass. */
const STATES: Record<string, PullCheck['state']> = {
  ...{ SUCCESS: 'pass', SKIPPED: 'skipped', NEUTRAL: 'skipped', PENDING: 'waiting', EXPECTED: 'waiting' },
  ...{ ACTION_REQUIRED: 'not-run', STALE: 'not-run', STARTUP_FAILURE: 'not-run' },
}
const stateOf = (said: string) => STATES[said] ?? 'failed'
/** How something stands that GitHub runs: what it ended with, once it has. */
const endOf = ({ status, conclusion }: Record<string, unknown>) =>
  status === 'COMPLETED' ? textOf(conclusion) : 'PENDING'

/** The workflow of GitHub Actions that a check suite is of, `null` for the suite of any other app. */
function workflowOf(suite: unknown): { name: string; path: string; event: string } | null {
  const { event, file, workflow } = asRecord(asRecord(suite).workflowRun)
  const path = textOf(asRecord(file).path)
  return path ? { name: textOf(asRecord(workflow).name) || path, path, event: textOf(event) } : null
}

/** A check of GraphQL: a run of an app, like of GitHub Actions, or a status that a service set. */
function checkOf(node: Record<string, unknown>): PullCheck {
  const isRun = node.__typename === 'CheckRun'
  const workflow = workflowOf(node.checkSuite)
  const said = isRun ? endOf(node) : textOf(node.state)
  // A job of GitHub Actions that failed without a step never began: no machine took it.
  const neverBegan = said === 'FAILURE' && workflow !== null && asRecord(node.steps).totalCount === 0
  return {
    name: textOf(isRun ? node.name : node.context) || 'A check',
    state: neverBegan ? 'not-run' : stateOf(said),
    required: node.isRequired === true,
    workflow: workflow && { path: workflow.path, event: workflow.event },
  }
}

/** The newest of all that have the same key, each with when it was, in an order that texts have too. */
function newestOf<T>(all: readonly { key: string; at: string; one: T }[]): T[] {
  const found = new Map<string, { at: string; one: T }>()
  for (const { key, at, one } of all) if (at >= (found.get(key)?.at ?? '')) found.set(key, { at, one })
  return [...found.values()].map(({ one }) => one)
}

/**
 * The checks of GraphQL, of each the newest: a workflow that ran twice for the same event, like after a pull request was
 * opened again, has its checks twice.
 */
const newest = (nodes: Record<string, unknown>[]): PullCheck[] =>
  newestOf(
    nodes.map((node) => {
      const one = checkOf(node)
      // Of the same run, one that has not begun is the newest.
      const at = `${textOf(asRecord(node.checkSuite).createdAt)} ${textOf(node.startedAt) || '~'}`
      return { key: JSON.stringify([node.__typename, one.name, one.workflow]), at, one }
    }),
  )

/**
 * The runs of workflows whose `checks` do not say how they stand: one that waits for its turn, or for a job that comes
 * after another, has no check for that yet, and one that GitHub could not start has none at all.
 */
function runsWithout(checks: readonly PullCheck[], suites: Record<string, unknown>[]): PullCheck[] {
  const runs = suites.flatMap((suite) => {
    const workflow = workflowOf(suite)
    if (!workflow) return []
    const { name, path, event } = workflow
    const one: PullCheck = { name, state: stateOf(endOf(suite)), required: false, workflow: { path, event } }
    return [{ key: `${event} ${path}`, at: textOf(suite.createdAt), one }]
  })
  return newestOf(runs).filter(({ state, workflow }) => {
    const said = checks.filter(
      (check) => check.workflow?.path === workflow?.path && check.workflow?.event === workflow?.event,
    )
    if (state === 'waiting') return !said.some((check) => check.state === 'waiting')
    return (
      (state === 'failed' || state === 'not-run') &&
      !said.some((check) => check.state === 'failed' || check.state === 'not-run')
    )
  })
}

/** A repository as the API takes it, with the option for another host than github.com. */
function placeOf(repo: string): { onHost: string[]; owner: string; name: string } {
  const [name = '', owner = '', host] = repo.split('/').reverse()
  return { onHost: host ? ['--hostname', host] : [], owner, name }
}

const textOf = (value: unknown) => (typeof value === 'string' ? value : '')
const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
const listOf = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.map(asRecord) : [])
