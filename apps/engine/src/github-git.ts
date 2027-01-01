import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { GitAuthor } from '@vecdo/protocol'
import type { GitHub } from './github.ts'
import { writeOwn } from './own-files.ts'
import { gitProgram, serverEnv } from './platform.ts'
import { spawn } from './processes.ts'

// Git over https with the sign-in of the user on GitHub, once they connected it in Vecdo (github-sign-in.ts) or take a
// repository from there. The GitHub CLI keeps that sign-in and gives it to git itself, when git asks for it: Vecdo never
// sees it. It is what `gh auth setup-git` does, but only for what Vecdo starts, and the settings of the user stay as they
// are.
//
// Only where git has no sign-in for GitHub of its own: one that worked before goes on as it did, like the one of a
// company in the keychain, of which the account that is connected here may know nothing.

const GITHUB = 'https://github.com'
const OVER_HTTPS = /^https:\/\/(?:[^/@]*@)?github\.com\//i
const OVER_SSH = /^(?:ssh:\/\/)?git@github\.com[:/]/i
/** The file in the data folder that says that git asks the GitHub CLI, also after the engine starts again. */
const KEPT = 'git-asks-gh'
/** How long the user's own helpers of git may take to say whether they know GitHub. */
const ASKS_MS = 15_000

/** A word in a line of sh, as git starts a helper that begins with "!", and a setting in the variable of `git -c`. */
const quoted = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`

/** `own`, the variable of `git -c`, with which git asks the GitHub CLI for github.com, and nothing else. */
export function askingGh(gh: string[], own = process.env.GIT_CONFIG_PARAMETERS): string {
  // The empty one takes away the helpers from before for this one server: they would open a window of theirs, and keep a
  // copy of a sign-in that is not theirs.
  const helpers = ['', `!${gh.map(quoted).join(' ')} auth git-credential`]
  return [own, ...helpers.map((helper) => quoted(`credential.${GITHUB}.helper=${helper}`))].filter(Boolean).join(' ')
}

/**
 * Whether git has a sign-in for GitHub of its own. What it would say goes nowhere: only how it ends counts, so that no
 * password comes to the engine. It asks nobody.
 */
export function gitKnowsGithub(): Promise<boolean> {
  return new Promise((resolve) => {
    const git = spawn(gitProgram(), ['credential', 'fill'], {
      cwd: homedir(),
      env: { ...process.env, ...serverEnv(), GIT_ASKPASS: 'false', SSH_ASKPASS: 'false' },
      stdio: ['pipe', 'ignore', 'ignore'],
      timeout: ASKS_MS,
      windowsHide: true,
    })
    git.on('error', () => resolve(false))
    git.on('close', (code) => resolve(code === 0))
    git.stdin.on('error', () => {}) // it ended before it read this
    git.stdin.end(`url=${GITHUB}\n\n`)
  })
}

interface Parts {
  dataDir: string
  github: Pick<GitHub, 'login' | 'author'>
  /** How the GitHub CLI starts, `null` while there is none. */
  command: () => string[] | null
}

export class GithubForGit {
  readonly #parts: Parts
  readonly #kept: string
  #asksGh = false

  constructor(parts: Parts) {
    this.#parts = parts
    this.#kept = join(parts.dataDir, KEPT)
    // As it was before the engine ended.
    if (existsSync(this.#kept)) this.#askGh()
  }

  /** The user has just connected GitHub. */
  async connected(): Promise<void> {
    if (!this.#asksGh && !(await gitKnowsGithub()) && this.#askGh()) writeOwn(this.#kept, '')
  }

  /** Git is about to get this repository. Where nobody is signed in to GitHub, git itself says what is missing. */
  async before(address: string): Promise<void> {
    if (this.#asksGh || !OVER_HTTPS.test(address) || !this.#parts.command()) return
    const isSignedIn = await this.#parts.github.login().then(
      () => true,
      () => false,
    )
    if (isSignedIn) await this.connected()
  }

  /**
   * Whom the versions of the user are by, as GitHub knows them, `null` when it is not connected. `from`: where a
   * repository is from, since one from elsewhere has nothing to do with GitHub.
   */
  async author(from?: string): Promise<GitAuthor | null> {
    const isElsewhere = from !== undefined && !OVER_HTTPS.test(from) && !OVER_SSH.test(from)
    if (isElsewhere || !this.#parts.command()) return null
    return this.#parts.github.author().catch(() => null)
  }

  #askGh(): boolean {
    const gh = this.#parts.command()
    if (!gh) return false
    // For all that the engine starts from now on: its own git, the agents, the checks and the terminals.
    process.env.GIT_CONFIG_PARAMETERS = askingGh(gh)
    this.#asksGh = true
    return true
  }
}
