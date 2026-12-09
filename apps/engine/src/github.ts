import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { type GithubRepo, RequestError } from '@vecdo/protocol'
import { cleanEnv } from './agent-process.ts'

const exec = promisify(execFile)

/** How long the list is kept: an account with many repositories takes a few seconds. */
const KEEP_MS = 5 * 60_000
/** How long GitHub may take to say what became of the pull request of a branch. */
const PULL_REQUEST_MS = 20_000
/** Owned, shared and those of the organisations of the user, as GitHub lists them on its own pages. */
const LIST = 'user/repos?per_page=100&affiliation=owner,collaborator,organization_member&sort=pushed'
const FIELDS = '.[] | {name: .full_name, private: .private, pushedAt: .pushed_at, url: .clone_url, description}'

/**
 * The repositories that the user's GitHub account can reach, through the GitHub CLI, which has the sign-in. Vecdo never
 * sees the token, like with the logins of the agents.
 */
export class GitHub {
  readonly #command: string[]
  #kept: { at: number; repos: GithubRepo[] } | null = null

  constructor(command: string[] = ['gh']) {
    this.#command = command
  }

  async repos(refresh = false): Promise<GithubRepo[]> {
    if (!refresh && this.#kept && Date.now() - this.#kept.at < KEEP_MS) return this.#kept.repos
    const [cli = 'gh', ...first] = this.#command
    let stdout: string
    try {
      ;({ stdout } = await exec(cli, [...first, 'api', '--paginate', LIST, '--jq', FIELDS], {
        env: cleanEnv({ GH_PROMPT_DISABLED: '1', NO_COLOR: '1' }),
        timeout: 60_000,
        maxBuffer: 50_000_000,
      }))
    } catch (error) {
      const { code, stderr } = error as { code?: string; stderr?: string }
      if (code === 'ENOENT') {
        throw new RequestError(
          'not_found',
          'The GitHub CLI is not installed. Install it, like with "brew install gh", and sign in with "gh auth login".',
        )
      }
      const said = (stderr ?? String(error)).trim()
      if (/auth login|not logged|authentication|HTTP 401/i.test(said)) {
        throw new RequestError(
          'unauthorized',
          'Sign in to GitHub in the terminal with "gh auth login", then try again.',
        )
      }
      throw new RequestError('internal', `GitHub did not answer: ${said.split('\n')[0]}`)
    }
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

  /**
   * The newest pull request of a branch of the repository in `path`, as GitHub knows it: open, merged or closed, with
   * the commit it ends with. `null` when it has none, or when GitHub or its CLI cannot say.
   */
  async pullRequest(
    path: string,
    branch: string,
  ): Promise<{ state: 'open' | 'merged' | 'closed'; head: string } | null> {
    const [cli = 'gh', ...first] = this.#command
    const args = [
      ...first,
      'pr',
      'list',
      '--head',
      branch,
      '--state',
      'all',
      '--limit',
      '1',
      '--json',
      'state,headRefOid',
    ]
    try {
      const { stdout } = await exec(cli, args, {
        cwd: path,
        env: cleanEnv({ GH_PROMPT_DISABLED: '1', NO_COLOR: '1' }),
        timeout: PULL_REQUEST_MS,
      })
      const [found] = JSON.parse(stdout) as { state?: unknown; headRefOid?: unknown }[]
      const state = typeof found?.state === 'string' ? found.state.toLowerCase() : null
      if (typeof found?.headRefOid !== 'string' || (state !== 'open' && state !== 'merged' && state !== 'closed'))
        return null
      return { state, head: found.headRefOid }
    } catch {
      return null // not installed, not signed in, offline, or not a repository of GitHub
    }
  }
}
