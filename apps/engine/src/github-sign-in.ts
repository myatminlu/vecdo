import { stripVTControlCharacters } from 'node:util'
import { type DeviceCode, type GithubState, RequestError } from '@vecdo/protocol'
import { cleanEnv, didNotFinish, type LoginEnd, minutes, noneWaits, originOf, runLogin } from './agent-process.ts'
import type { GitHub } from './github.ts'
import type { GithubForGit } from './github-git.ts'
import { unpacks } from './install.ts'
import { getGh, ownGh } from './own-gh.ts'
import type { GettingCopy, OwnRelease } from './own-programs.ts'
import { takeProgram } from './platform.ts'
import { type CodeFound, ShownCode } from './shown-code.ts'

// Connecting GitHub with a button, for whoever never used a terminal: the sign-in of the GitHub CLI, `gh auth login`,
// which gives a code that the user enters on a page of GitHub (shown-code.ts). Only the user signs in, in their own
// browser. The GitHub CLI keeps the sign-in, in the keychain where there is one, and Vecdo never sees it. Where there is
// no GitHub CLI, Vecdo gets it first, once the user pressed the button (own-gh.ts).
//
// Without a terminal it asks nothing in between, changes no settings of git and makes no key of ssh.

/** The one page on which a code of GitHub is entered. Vecdo opens and shows no other, whatever the program says. */
export const GITHUB_PAGE = 'https://github.com/login/device'
/** GitHub gives a code 899 seconds, which its program does not say. */
const CODE_MINUTES = 15
/** How long the program may take to get a code from GitHub. */
const CODE_WITHIN_MS = 60_000
const NAME = 'GitHub'

/**
 * With the rights that the GitHub CLI asks for by itself, and the one that it adds for whoever uses git over https:
 * without it GitHub refuses each push that changes a workflow.
 */
const SIGN_IN = [
  ...['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https'],
  ...['--web', '--skip-ssh-key', '--scopes', 'workflow'],
]

/** For a system whose GitHub CLI Vecdo does not have. */
const NO_GH =
  'Vecdo has no GitHub CLI for this system. Install it as https://cli.github.com says, then start Vecdo again.'

/** The code in what `gh auth login` has said, once all of it is there: first the code, then the page. */
export function githubCodeIn(said: string): CodeFound | null {
  const plain = stripVTControlCharacters(said.slice(0, said.lastIndexOf('\n') + 1))
  const code = /\bone-time code:? \(?([A-Z0-9]{4}-[A-Z0-9]{4})\b/i.exec(plain)?.[1]
  const page = /\bhttps?:\/\/\S+/i.exec(plain)?.[0]
  if (!code || !page) return null
  return page === GITHUB_PAGE ? { code, minutes: CODE_MINUTES } : { elsewhere: originOf(page) }
}

interface Parts {
  dataDir: string
  github: GitHub
  git: GithubForGit
  /** How the GitHub CLI starts, `null` while there is none. */
  command: () => string[] | null
  /** Opens a page in the browser of the user. */
  open: (page: string) => Promise<void>
  /** The GitHub CLI that Vecdo gets where there is none, `null` where it has none for this system. */
  release: OwnRelease | null
  /** How it gets that one: tests give their own. */
  getting?: { get?: typeof fetch; free?: GettingCopy['free']; retryMs?: number } | undefined
}

/** How far it is, for whoever asks. */
interface Connecting {
  step: NonNullable<GithubState['connecting']>['step']
  since: number
  part: number | null
  shown: ShownCode | null
}

type Connected = { name: string | null }

export class GithubSignIn {
  readonly #parts: Parts
  #now: { is: Connecting; stop: AbortController; work: Promise<Connected> } | null = null

  constructor(parts: Parts) {
    this.#parts = parts
  }

  async state(): Promise<GithubState> {
    const tool = this.#parts.command() ? 'there' : this.#parts.release ? 'comes' : 'missing'
    if (this.#now) {
      const { step, since, part } = this.#now.is
      return { name: null, tool, connecting: { step, ms: Date.now() - since, part }, problem: null }
    }
    const who = tool === 'there' ? await this.#who() : { name: null, problem: null }
    return { ...who, tool, connecting: null }
  }

  /** Who is signed in now, as GitHub says it. */
  #who(): Promise<Pick<GithubState, 'name' | 'problem'>> {
    return this.#parts.github.login(true).then(
      (name) => ({ name, problem: null }),
      (error: Error) => {
        const isNobody = error instanceof RequestError && error.code === 'unauthorized'
        return { name: null, problem: isNobody ? null : error.message }
      },
    )
  }

  /** The user pressed "Connect GitHub". Ends when they are signed in, with who, or with `null` when it was cancelled. */
  connect(): Promise<Connected> {
    if (this.#now) return this.#now.work
    const stop = new AbortController()
    const is: Connecting = { step: 'begins', since: Date.now(), part: null, shown: null }
    const work = this.#connect(is, stop.signal)
      .then(
        (name): Connected => ({ name }),
        (error: unknown): Connected => {
          if (stop.signal.aborted) return { name: null }
          throw error
        },
      )
      .finally(() => {
        this.#now = null
      })
    this.#now = { is, stop, work }
    return work
  }

  async #connect(is: Connecting, signal: AbortSignal): Promise<string> {
    const { github, git, command } = this.#parts
    const goes = (step: Connecting['step'], shown: ShownCode | null = null) =>
      Object.assign(is, { step, since: Date.now(), part: null, shown })
    if (!command()) {
      goes('gets')
      await this.#get((part) => Object.assign(is, { part }), signal)
      goes('begins')
    }
    // They may be signed in already, like in a terminal meanwhile, or when the same request comes twice.
    const { name: already } = await this.#who()
    signal.throwIfAborted()
    if (!already) await this.#signIn(signal, (shown) => goes('waits', shown))
    github.forget()
    const name = await github.login()
    await git.connected()
    return name
  }

  async #signIn(signal: AbortSignal, waits: (shown: ShownCode) => void): Promise<void> {
    const shown: ShownCode = new ShownCode({
      name: NAME,
      from: 'stderr',
      find: githubCodeIn,
      otherwise: 'Try again.',
      shown: () => waits(shown),
    })
    const env = cleanEnv({ GH_PROMPT_DISABLED: '1', NO_COLOR: '1', GH_NO_UPDATE_NOTIFIER: '1' })
    const end = await runLogin([...(this.#parts.command() ?? []), ...SIGN_IN], env, signal, CODE_WITHIN_MS, shown)
    // It counts also when the user cancelled it in that moment: GitHub told them that they are connected.
    if (end.code === 0) return
    signal.throwIfAborted()
    throw new RequestError('unauthorized', whyNot(end, shown))
  }

  /** Gets the GitHub CLI from its maker, where this computer has none. */
  async #get(progress: (part: number) => void, signal: AbortSignal): Promise<void> {
    const { dataDir, release, getting: { get = fetch, ...getting } = {} } = this.#parts
    if (!release) throw new RequestError('not_found', NO_GH)
    const got = await getGh(release, dataDir, unpacks(signal), { ...getting, get, signal, progress })
    signal.throwIfAborted()
    const own = got.ok ? ownGh(dataDir) : null
    if (!own) throw new RequestError('internal', got.output)
    takeProgram('gh', own)
  }

  /** The code that the user enters, while it counts. */
  get code(): DeviceCode | null {
    const shown = this.#now?.is.shown
    return shown?.code && shown.left > 0 ? { code: shown.code, page: GITHUB_PAGE, left: shown.left } : null
  }

  /** Opens the page on which the user enters the code. */
  async openPage(): Promise<void> {
    if (!this.code) throw noneWaits(NAME)
    await this.#parts.open(GITHUB_PAGE)
  }

  /** The user cancelled it. Nothing when none runs. */
  stop(): void {
    this.#now?.stop.abort()
  }

  /** The engine ends. */
  async close(): Promise<void> {
    this.stop()
    await this.#now?.work.catch(() => {})
  }
}

function whyNot({ said, waited }: LoginEnd, { code, left }: ShownCode): string {
  if (!code && waited !== null) return `${NAME} gave no code within ${minutes(waited)}. Try again.`
  if (code && (left <= 0 || waited !== null || /expired|authentication timed out/i.test(said)))
    return 'The code ran out before it was entered. Try again for a new one.'
  if (/\baccess_denied\b/i.test(said)) return 'It was cancelled on the page of GitHub. Nothing was changed.'
  return didNotFinish(NAME, said, false)
}
