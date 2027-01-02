import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { connect as connectTo } from 'node:net'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import {
  type Account,
  type AccountInfo,
  type AgentEvent,
  type LimitWindow,
  RequestError,
  type SignInState,
  type ToolKind,
} from '@vecdo/protocol'
import {
  type AgentAdapter,
  type AgentRun,
  type CliServer,
  CONVERSATION_LOST,
  contextUpdated,
  inGuard,
  type SkillSource,
  type TurnInput,
} from '../adapter.ts'
import {
  cleanEnv,
  detectCli,
  didNotFinish,
  envOf,
  findCli,
  lastWords,
  minutes,
  originOf,
  signInCode,
  waitedInVain,
  withoutAddresses,
} from '../agent-process.ts'
import { type Guard, NoGuard } from '../guard.ts'
import { HUB_NAME } from '../hub.ts'
import { notStarted } from '../not-started.ts'
import { isOwnFolder, makeOwnFolder, readItself, writeOwn } from '../own-files.ts'
import { isWindows, killTree, realPath, samePath } from '../platform.ts'
import { execFile, spawn } from '../processes.ts'
import { type Json, RpcError, RpcProcess } from '../rpc-process.ts'
import { withoutWay } from '../shell.ts'
import { jobbed, noteStartFailure, sealPrivate } from '../windows-helper.ts'
import { kindOf, resetsIn, saysUsageLimit } from './failures.ts'
import { readJson, serversOf } from './servers.ts'
import { skillOfFile, skillRoots } from './skill-use.ts'
import { TextBlocks } from './text.ts'

/** Where its own installer puts agy on Windows, besides PATH. */
const WINDOWS_PLACES =
  process.platform === 'win32' && process.env.LOCALAPPDATA ? [join(process.env.LOCALAPPDATA, 'agy', 'bin')] : []

const exec = promisify(execFile)

interface Options {
  guard: Guard
  /** Every workspace gets a folder here for the settings and conversations of the CLI. */
  rootDir: string
  /** The CLI to start. Found automatically when empty. */
  command?: string[]
  /** The folder of the user's own Antigravity, where its skills and servers are. `~/.gemini` by default. */
  home?: string
  /** The system, for tests: the one this runs on by default. */
  platform?: NodeJS.Platform
  /** Shows the sign-in page of Google in the user's browser, where agy cannot open it itself, like in the guard. */
  open?: (url: string) => Promise<void>
  /** How long a sign-in may wait for the browser, for tests: `LOGIN_TIMEOUT_MS` by default. */
  loginTimeoutMs?: number
  /** How long agy may take to give the page of a sign-in on Windows, for tests: `LOGIN_TIMEOUT_MS` by default. */
  pageTimeoutMs?: number
  /** How long agy may take to be reached from outside the guard, for tests: `REACHED_WITHIN_MS` by default. */
  reachedWithinMs?: number
}

/** A sign-in through `agy login` that runs, with what the user and the app do to it meanwhile. */
interface SigningIn {
  /** The page that was opened, which another press of the user shows again. */
  page: string | null
  state: SignInState
  /** Goes on with a code that the user pastes, instead of the browser that comes back. */
  useCode: ((why: SignInState['why']) => void) | null
  /** Gives agy the code, while it waits for one. */
  give: ((code: string) => void) | null
  done: Promise<void>
}

/**
 * The variable of agy that keeps its login in a file of its app data folder, never in the keychain of the computer. agy
 * says so in its log: "Using file-based token storage because AGY_CLI_FORCE_FILE_TOKEN_STORAGE is set" (the probes of
 * 2026-12-12, version 1.5.29).
 */
export const FILE_STORE = 'AGY_CLI_FORCE_FILE_TOKEN_STORAGE'
/** The file of the login in agy's app data folder, which only agy reads and writes: Vecdo only looks whether it is there. */
export const LOGIN_FILE = 'antigravity-oauth-token'
/** The file of agy for the secrets of its plugins where it cannot use the Credential Manager, like in the guard. */
export const PLUGIN_SECRETS = 'plugin-secrets.json'
/** What agy logs about where it keeps its login, for the diagnostics of a sign-in that did not work. */
const LOGIN_LOG =
  /token storage|app data directory|keyringAuth|not logged in|failed to load saved credentials|credential manager|sign(ed)?[ -]in/i

const STOP_GRACE_MS = 5_000
/** How much of what `agy login` says is kept: its page and its last line. */
const SAID_LENGTH = 64 * 1024
/** How long Vecdo waits after agy's page for another one, which it would not open then. */
const PAGE_SETTLE_MS = 500
/** The paths of Google's page for a sign-in, as agy 1.5.29 gives it (`/o/oauth2/auth`), and its newer version. */
const SIGN_IN_PATHS = ['/o/oauth2/auth', '/o/oauth2/v2/auth']
/**
 * The SHA-256 of the client of agy 1.5.29 in its page, never the client itself: the diagnostics say whether a later agy
 * signs in as another one, which Vecdo still opens, as an update of agy may change it.
 */
const KNOWN_CLIENT = 'bf00c418024ba6bf606ccdc37120976e41bc429dd1d46ecf16a729aa532626ea'
/** Where Google goes after a sign-in with `--no-browser`: a page of Antigravity that shows the code, to be copied. */
const CODE_PAGE = 'https://antigravity.google/oauth-callback'
/** On this computer a connection takes no time: whoever does not answer within this never does. */
const REACHED_WITHIN_MS = 3_000
const KNOCK_AGAIN_MS = 250
/** How much of the end of each of agy's logs the diagnostics look at. */
const LOG_TAIL = 1024 * 1024
const CHECK_TIMEOUT_MS = 20_000

/**
 * What would make the user's own Antigravity start programs or follow instructions later, outside the guard: its
 * settings, its servers and skills in `config`, its skills, instructions, extensions, commands and hooks, and the
 * variables of a `.env`, which Gemini CLI sets for itself and every program it starts (L4, the review of 2026-12-11).
 * And the folders of its programs and their data: agy itself in `bin`, and in the folders of agy, of the app and of its
 * editor the programs of its plugins, its servers and its own bin, which they start (#207b).
 */
const ANTIGRAVITY_SETTINGS = [
  ...['settings.json', 'config', 'skills', 'GEMINI.md', 'extensions', 'commands', 'hooks'],
  ...['.env', 'bin', 'antigravity-cli', 'antigravity', 'antigravity-ide'],
]
/**
 * How long a sign-in may wait for the browser, and on Windows how long agy may take to give its page, after which agy
 * and all it started end.
 */
const LOGIN_TIMEOUT_MS = 10 * 60_000
const QUESTION_TOOL = 'ask_question'
/** A tool of the hub can wait for the user. Without it agy gives a call up after three minutes. */
const TOOL_TIMEOUT_SECONDS = 24 * 60 * 60

const AUTH_REQUIRED = -32000
const INVALID_PARAMS = -32602

/** For this session only, the settings of the user stay as they are. */
const SETTINGS = {
  // Credits cost money. Without this, the CLI takes over what is set in the Antigravity app.
  useG1Credits: false,
  toolPermission: 'request-review',
  agentMode: '',
  // The guard protects the files. Its sandbox and the one of the CLI cannot be used together.
  enableTerminalSandbox: false,
  allowNonWorkspaceAccess: true,
  permissions: {
    allow: ['read_file(*)', 'write_file(*)', 'read_url(*)'],
    ask: ['command(*)'], // also when the project allows them
  },
}

/** Whether a file is a script, by how it begins, however big it is. */
const isScript = (file: string): boolean =>
  readItself(file, { limit: Number.MAX_SAFE_INTEGER, most: 2 })?.toString() === '#!'

/**
 * Antigravity through `agy acp`, the way Google offers for other apps. Its login is in the keychain of the computer, so
 * there is only one. Everything else is in a folder of ours.
 *
 * On Windows the keychain is the Credential Manager, which the data guard keeps closed because it holds the user's other
 * passwords too. There the one account has a folder of its own in Vecdo (`ownLoginFolder`), and agy keeps the login in a file
 * of its app data folder there, `agy\antigravity-oauth-token`, which only agy reads and writes: every agy of the account
 * runs with `AGY_CLI_FORCE_FILE_TOKEN_STORAGE` and `--app_data_dir`, also its sign-in, so that it never takes the login
 * of the user's own agy in the Credential Manager. Like the auth.json of Codex, the agents of other accounts cannot read
 * it (`keepPrivate`).
 */
export class AntigravityAdapter implements AgentAdapter {
  readonly hasOneLogin = true
  readonly reaches = 'antigravity.google'
  readonly #options: Options
  /** The program the user has chosen, `null` to look for it. */
  #chosen: string | null = null
  /** How the last sign-in through Vecdo ended, in agy's own words, for the diagnostics. */
  #lastSignIn: string | null = null
  /** The sign-ins through Vecdo that run now, one per account: Google's page once agy gave it, and how it ends. */
  readonly #signingIn = new Map<string, SigningIn>()
  /** The accounts whose user asked for a code and is not signed in yet: Try again asks for one at once. */
  readonly #codeAsked = new Set<string>()

  constructor(options: Options) {
    this.#options = options
  }

  /**
   * The token of the one login of Antigravity in the folder of the user's own Antigravity, and those of the Gemini CLI
   * next to it, which every agent of Antigravity may use. And the settings of the user's MCP servers, of agy, of the app
   * and of its editor, with their tokens and headers, and the variables of a `.env` (#258b).
   */
  loginFiles(): string[] {
    const home = this.#home()
    return [
      join(home, 'antigravity-cli', 'antigravity-oauth-token'),
      join(home, 'oauth_creds.json'),
      join(home, 'mcp-oauth-tokens.json'),
      ...['settings.json', '.env', join('config', 'mcp_config.json')].map((name) => join(home, name)),
      ...['antigravity', 'antigravity-ide'].map((name) => join(home, name, 'mcp_config.json')),
    ]
  }

  /** Its one account has a folder of its own on Windows, for the login file that agy keeps there. */
  get ownLoginFolder(): boolean {
    return (this.#options.platform ?? process.platform) === 'win32'
  }

  /** The app data folder of agy in the account's own folder, `null` where agy keeps its login in the keychain. */
  #appData(account: Account): string | null {
    return this.ownLoginFolder && account.home ? join(account.home, 'agy') : null
  }

  /**
   * On Windows, where the Credential Manager is closed in the guard, agy keeps the secrets of its plugins in a file of its
   * own, `%APPDATA%\antigravity\plugin-secrets.json` (the probes of 2026-12-12), which no agent may read: a plugin that
   * needs a secret may then not work there.
   */
  userSecrets(): string[] {
    if (!this.ownLoginFolder) return []
    const roaming = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming')
    return [join(roaming, 'antigravity', PLUGIN_SECRETS)]
  }

  /**
   * agy writes its login file anew in the guard, when it signs in and when it renews the login, and a file made there may
   * not get the label of the account folder, which keeps services like BITS from reading it for an agent (#214): so it is
   * marked again after every agy of the account. Never in the way of what agy did.
   */
  #seal(account: Account): void {
    const appData = this.#appData(account)
    if (!appData) return
    const file = join(appData, LOGIN_FILE)
    try {
      if (lstatSync(file, { throwIfNoEntry: false })?.isFile()) sealPrivate([file])
    } catch (error) {
      console.error("Antigravity's sign-in file could not be marked closed", error)
    }
  }

  /**
   * A turn that agy says is not signed in, where it keeps the login in the account's own folder: renewing it outside the
   * guard cannot help, as agy renews it there itself, so only a sign-in through Vecdo can.
   */
  notSignedInHere(account: Account): string | null {
    const appData = this.#appData(account)
    if (!appData) return null
    return existsSync(join(appData, LOGIN_FILE))
      ? 'The sign-in of Antigravity for Vecdo has ended. Sign in again under Settings › Accounts.'
      : 'Antigravity is not signed in for Vecdo. Sign in under Settings › Accounts: on Windows Vecdo keeps a sign-in of Antigravity of its own, apart from the agy of your terminal.'
  }

  /** agy keeps its conversations with the folder that they were in: the next one begins from the notes of the task. */
  followTask(): boolean {
    return false
  }

  run(input: TurnInput): AgentRun {
    const folder = join(this.#options.rootDir, input.cwd.replace(/[^a-zA-Z0-9]/g, '-'))
    const appData = this.#appData(input.account)
    // Its conversations are in its app data folder.
    const conversations = join(appData ?? join(folder, 'antigravity-cli'), 'conversations')
    let server: RpcProcess | undefined
    let cancel: (() => void) | undefined
    const start = () => {
      // Folders and files of the engine, in which something in the guard may have put a link: never followed.
      const root = this.#options.rootDir
      mkdirSync(root, { recursive: true, mode: 0o700 })
      if (!makeOwnFolder(join(folder, 'config'), root, { heal: true })) throw new Error(`${folder} could not be made`)
      // The CLI reads this with every message, so a change reaches conversations that are already running.
      writeOwn(join(folder, 'GEMINI.md'), input.instructions, { root })
      // Its global settings are in this folder too. Those of the user are left out, so that the hub and the skills of
      // Vecdo are the same as for every other agent. It reads the skills of the repository itself.
      const hub = input.hub && {
        mcpServers: {
          [HUB_NAME]: {
            ...{ url: input.hub.url, timeoutSeconds: TOOL_TIMEOUT_SECONDS },
            headers: { Authorization: `Bearer ${input.hub.token}` },
          },
        },
      }
      const folders = [input.skills.builtin, input.skills.user].filter((folder) => folder !== null)
      const skills = folders.length > 0 ? { entries: folders.map((path) => ({ path })) } : null
      writeOrRemove(join(folder, 'config', 'mcp_config.json'), hub, root)
      writeOrRemove(join(folder, 'config', 'skills.json'), skills, root)
      // The account's app data folder, where agy keeps and renews its login, made by the engine, never through a link.
      if (appData && input.account.home && !makeOwnFolder(appData, input.account.home, { heal: true })) {
        throw new Error(`${appData} could not be made`)
      }
      // agy takes its app data folder only relative to --gemini-dir, which is the folder of the workspace.
      const command = [
        ...this.#cli(),
        ...['--settings', JSON.stringify(SETTINGS), ...appDataFlag(folder, appData)],
        ...['acp', '--gemini-dir', folder],
      ]
      // Its app data folder too, where agy renews its login, also for a reviewer, like the folder of Codex. Only that: the
      // account's folder above it is agy's --gemini_dir for the check and the sign-in, whose settings, hooks and servers
      // nothing in a turn may make.
      const own = appData ? [appData] : []
      const writable = [...(input.readOnly ? [] : [input.cwd]), ...input.writable, folder, ...own]
      // The one login of Antigravity for the whole computer, which every agent of it may read, where agy keeps no login of
      // the account's own (on Windows): there the login of the user's own agy is no login of the agent.
      const logins = appData ? [] : this.loginFiles()
      server = connect(inGuard(this.#options.guard, input, command, writable, [], logins), input.cwd, {
        ...envOf(input),
        ...fileStore(appData),
      })
      return server
    }
    const seal = () => this.#seal(input.account)
    return {
      events: (async function* () {
        try {
          yield* follow(start, input, conversations, (how) => {
            cancel = how
          })
        } finally {
          seal()
        }
      })(),
      stop() {
        if (!cancel) server?.process.kill() // it has not heard the message yet
        cancel?.()
        setTimeout(() => server?.process.kill(), STOP_GRACE_MS).unref()
      },
      gone: () => server?.process.hasEnded ?? true,
    }
  }

  async check(account: Account): Promise<AccountInfo> {
    const appData = this.#appData(account)
    const ask = async (...words: string[]) => {
      // In a job of the helper on Windows, which ends what agy leaves running, like its language server.
      const [file = '', ...args] = jobbed(this.#own(account, words))
      const options = {
        cwd: account.home ?? homedir(),
        env: { ...env(), ...fileStore(appData) },
        timeout: CHECK_TIMEOUT_MS,
      }
      return (await exec(file, args, options)).stdout
    }
    try {
      const [models, usage] = await Promise.all([ask('models'), ask('usage', '--json')])
      this.#seal(account)
      return antigravityInfo(models, JSON.parse(usage))
    } catch (error) {
      this.#seal(account)
      const said = String((error as { stderr?: string }).stderr || error)
      noteStartFailure(said)
      if (/sign in/i.test(said)) return { signedIn: false, email: null, plan: null, models: [], limits: [] }
      if (/unexpected argument "usage"/.test(said)) throw new Error('It is too old. Update it with: agy update')
      throw new Error(said.trim())
    }
  }

  /** The skills of the user's own Antigravity, which has one login for the whole computer. */
  skillFolders(): SkillSource[] {
    return [{ folder: join(this.#home(), 'skills'), from: 'Antigravity' }]
  }

  #home(): string {
    return this.#options.home ?? join(homedir(), '.gemini')
  }

  /** The installer of Google, which puts agy.exe in %LOCALAPPDATA%\\agy\\bin, on Windows. Elsewhere its page says how. */
  installScript() {
    const hosts = ['antigravity.google']
    return isWindows
      ? { address: 'https://antigravity.google/cli/install.ps1', hosts }
      : { address: 'https://antigravity.google/cli/install.sh', hosts, interpreter: 'bash' as const }
  }

  /** Where that installer puts agy, `null` on a Windows that does not say where the programs of its user are. */
  #place(): string | null {
    if (!isWindows) return join(homedir(), '.local', 'bin', 'agy')
    return WINDOWS_PLACES[0] ? join(WINDOWS_PLACES[0], 'agy.exe') : null
  }

  /**
   * The installer of Google copies agy straight to its place, and does nothing once a file is there, as read in both of
   * its scripts on 2026-12-30: the half of one, as a cancel, a restart, a full disk or a power cut leaves it, would count
   * as installed for ever. A script there is none of it: agy is a program, so somebody wrote that one themselves.
   */
  async removeHalf(): Promise<void> {
    const place = this.#place()
    if (!place || !lstatSync(place, { throwIfNoEntry: false })?.isFile() || isScript(place)) return
    const starts = await detectCli('agy', place).then(
      (found) => found !== null,
      () => false,
    )
    // On Windows the file can be held for a moment after what wrote it has ended.
    if (!starts) await rm(place, { force: true, maxRetries: 5, retryDelay: 200 })
  }

  canUpdateCli(path: string): boolean {
    const place = this.#place()
    if (!place) return false
    return samePath(path, place) && samePath(realPath(path), join(realPath(dirname(place)), basename(place)))
  }

  updateCli(path: string): string[] {
    return [path, 'update']
  }

  /**
   * `agy update` puts a new file in the place of the old one, which a program that runs keeps until it ends, as seen
   * on macOS on 2026-12-19 (the file was made anew at the time of its last update). Only there: it was not looked at
   * on Linux, and on Windows a program that runs cannot be replaced.
   */
  updatesBesideRunning(): boolean {
    return process.platform === 'darwin'
  }

  detect() {
    return detectCli('agy', this.#chosen, WINDOWS_PLACES)
  }

  useCli(path: string | null): void {
    this.#chosen = path
  }

  /** The settings and instructions of a project that Antigravity follows in its folder (`keepUnmade`). */
  projectSettings(): string[] {
    return ['.gemini/', 'GEMINI.md']
  }

  /**
   * What would start programs or give instructions later in the user's own Antigravity (`ANTIGRAVITY_SETTINGS`). A turn
   * of Vecdo has a folder of its own (`rootDir`), so Antigravity writes none of them in a turn.
   */
  userSettings(): string[] {
    return ANTIGRAVITY_SETTINGS.map((name) => join(this.#home(), name))
  }

  /** The folder of the daemon of the user's own Antigravity, through which it takes orders, outside the guard (#207b). */
  userControl(): string[] {
    return [join(this.#home(), 'antigravity', 'daemon')]
  }

  /**
   * The folders of all workspaces (`rootDir`), with the conversations of agy and the login file that it writes there when
   * the guard keeps it from the keychain: a turn opens only the folder of its own workspace.
   */
  privateFolders(): string[] {
    return [this.#options.rootDir]
  }

  /** The servers in the settings of the user's own Antigravity, which has one login for the whole computer. */
  async mcpServers(): Promise<CliServer[]> {
    const settings = readJson(join(this.#home(), 'config', 'mcp_config.json'))
    return serversOf(settings?.mcpServers, null, { sse: 'url' }).filter(({ name }) => name !== HUB_NAME)
  }

  /**
   * The sign-in of agy. On Windows `agy login` in the data guard, with only the account's own folder open: it waits on
   * this computer for the browser to come back from Google, and writes its login file there. Vecdo opens its page, which
   * agy cannot do in the guard, and only a page of Google that comes back to this computer. Where the browser cannot come
   * back, the user pastes the code of that page (`giveSignInCode`). The login itself never reaches Vecdo. One at a time
   * for the account: another sign-in shows the same page again.
   */
  async login(account: Account, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted()
    if (this.#appData(account)) return this.#fileLogin(account, signal)
    const server = connect([...this.#cli(), 'acp'], homedir())
    const waits = this.#options.loginTimeoutMs ?? LOGIN_TIMEOUT_MS
    let late = false
    const stop = () => server.process.kill()
    const timer = setTimeout(() => {
      late = true
      stop()
    }, waits)
    signal?.addEventListener('abort', stop, { once: true })
    const listening = server.listen(() => {})
    try {
      await initialize(server)
      await server.call('authenticate', { methodId: 'oauth-personal' }) // opens the browser
    } catch (error) {
      const said = error instanceof Error ? error.message : String(error)
      throw new RequestError(
        'unauthorized',
        late ? waitedInVain('Antigravity', waits) : didNotFinish('Antigravity', said),
      )
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
      await server.process.finish(2_000)
      await listening
    }
  }

  /** The login that agy keeps in the account's own folder: only its file, and never through a link. */
  async signOut(account: Account): Promise<void> {
    const appData = this.#appData(account)
    if (appData && account.home && isOwnFolder(appData, account.home))
      rmSync(join(appData, LOGIN_FILE), { force: true })
  }

  /** The page of the sign-in that waits, once more, as the user may have closed it. */
  showSignIn(account: Account): void {
    const page = this.#signingIn.get(account.id)?.page
    if (page) this.#options.open?.(page).catch(() => {})
  }

  /** How the sign-in of the account that runs gets its answer, `null` when none runs. */
  signInState(account: Account): SignInState | null {
    return this.#signingIn.get(account.id)?.state ?? null
  }

  /** The user goes on with a code, because their browser does not come back. Nothing when it asks for one already. */
  signInByCode(account: Account): void {
    const running = this.#signingIn.get(account.id)
    if (!running) throw new RequestError('not_found', 'No sign-in of Antigravity waits any more. Begin it again.')
    this.#codeAsked.add(account.id)
    if (running.state.by === 'browser') running.useCode?.('asked')
  }

  /**
   * The code that Google showed the user goes to the input of agy, which alone can do something with it: it belongs to a
   * secret that agy made for this one sign-in. Vecdo keeps it nowhere, and sends nothing to an address because of it.
   */
  giveSignInCode(account: Account, pasted: string): void {
    const running = this.#signingIn.get(account.id)
    if (!running?.give) throw new RequestError('not_found', 'No sign-in of Antigravity waits for a code any more.')
    running.give(signInCode(pasted))
  }

  #fileLogin(account: Account, signal?: AbortSignal): Promise<void> {
    const running = this.#signingIn.get(account.id)
    if (running) {
      this.showSignIn(account)
      return running.done
    }
    const signIn: SigningIn = {
      ...{ page: null, useCode: null, give: null, done: Promise.resolve() },
      state: this.#codeAsked.has(account.id) ? { by: 'code', why: 'asked' } : { by: 'browser', why: null },
    }
    signIn.done = this.#signIn(account, signal, signIn).finally(() => this.#signingIn.delete(account.id))
    this.#signingIn.set(account.id, signIn)
    return signIn.done
  }

  /**
   * The browser comes back to agy by itself, or, where it cannot, the user pastes a code: then agy starts anew, as it
   * chooses its page by that. Both in the guard, which is the same.
   */
  async #signIn(account: Account, signal: AbortSignal | undefined, signIn: SigningIn): Promise<void> {
    while ((await this.#runSignIn(account, signal, signIn)) === 'with a code') signal?.throwIfAborted()
  }

  async #runSignIn(
    account: Account,
    signal: AbortSignal | undefined,
    signIn: SigningIn,
  ): Promise<'done' | 'with a code'> {
    const appData = this.#appData(account)
    const home = account.home
    if (!appData || !home) throw new Error('Antigravity has no folder of its own for its sign-in')
    if (!makeOwnFolder(appData, home, { heal: true })) throw new Error(`${appData} could not be made`)
    const byCode = signIn.state.by === 'code'
    // In a job of the helper on Windows, so that a stop ends agy and all it started, also its listener for the browser.
    const [file = '', ...args] = jobbed(this.#own(account, ['login', ...(byCode ? ['--no-browser'] : [])]))
    const child = spawn(file, args, {
      cwd: home,
      env: { ...env(), ...fileStore(appData) },
      stdio: [byCode ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      detached: !isWindows,
    })
    let said = ''
    let opened: Promise<void> | null = null
    let refused: Error | null = null
    let ended: 'timeout' | 'no-page' | 'stopped' | 'with a code' | null = null
    let client = ''
    const stop = (why: typeof ended) => {
      ended ??= why
      killTree(child)
      // For sure, where a polite end is not enough: on Windows the helper has ended its job by then.
      setTimeout(() => killTree(child, 'SIGKILL'), STOP_GRACE_MS).unref()
    }
    const useCode = (why: SignInState['why']) => {
      if (byCode || ended || refused) return
      signIn.page = null
      signIn.state = { by: 'code', why }
      stop('with a code')
    }
    signIn.useCode = useCode
    /** The codes that agy got, which nothing of what it says may hold afterwards. */
    const codes: string[] = []
    const over = new AbortController()
    const waits = this.#options.loginTimeoutMs ?? LOGIN_TIMEOUT_MS
    const startWaits = this.#options.pageTimeoutMs ?? LOGIN_TIMEOUT_MS
    // Until agy gives its page, as long as agy may take to start. The wait for the browser starts only when the page is
    // opened, so that a slow start of agy, like on a busy computer, takes nothing from the time of the user.
    let timer = setTimeout(() => stop('no-page'), startWaits)
    // The pages that agy printed, each on a line of its own that has ended, never an address in a line of its log. Each
    // of its outputs by itself, as a piece of one may come in the middle of a line of the other.
    const pages = new Set<string>()
    const lines = { stdout: '', stderr: '' }
    let settling: NodeJS.Timeout | null = null
    const choose = () => {
      if (opened || refused || ended) return
      const [url = '', ...more] = pages
      if (more.length > 0) {
        refused = new RequestError('invalid', 'Antigravity gave more than one sign-in page, so Vecdo opened none')
        stop(null)
        return
      }
      if (byCode ? !isGoogleSignInForCode(url) : !isGoogleSignIn(url)) {
        refused = new RequestError(
          'invalid',
          `Antigravity gave a sign-in page that Vecdo does not open: ${originOf(url)}`,
        )
        stop(null)
        return
      }
      client = clientOf(url)
      opened = show(url).catch((error: Error) => {
        refused = error
        stop(null)
      })
    }
    const show = async (url: string) => {
      // Before the user signs in, never after it: some Windows let nobody outside into the guard, whatever Vecdo allows,
      // like those before the update of 22 September 2026, and so may a firewall. The browser would only show its error.
      if (!byCode && !(await isReached(url, this.#options.reachedWithinMs ?? REACHED_WITHIN_MS, over.signal)))
        return useCode('unreachable')
      if (ended || refused) return
      clearTimeout(timer)
      timer = setTimeout(() => stop('timeout'), waits)
      signIn.page = url
      if (byCode) {
        signIn.give = (code) => {
          codes.push(code, encodeURIComponent(code))
          child.stdin?.write(`${code}\n`)
        }
      }
      await this.#options.open?.(url)
    }
    const hear = (from: keyof typeof lines) => (chunk: Buffer) => {
      const text = chunk.toString()
      said = (said + text).slice(-SAID_LENGTH)
      noteStartFailure(text)
      if (opened || refused || ended) return
      const complete = (lines[from] + text).split('\n')
      lines[from] = (complete.pop() ?? '').slice(-SAID_LENGTH)
      for (const line of complete) {
        const page = /^\s*(https:\/\/\S+)\s*$/.exec(line)?.[1]
        if (page) pages.add(page)
      }
      // Only after a moment, in which another page would come too.
      if (pages.size > 0) settling ??= setTimeout(choose, PAGE_SETTLE_MS)
    }
    child.stdout?.on('data', hear('stdout'))
    child.stderr?.on('data', hear('stderr'))
    // An agy that ended meanwhile takes no code: its end says why.
    child.stdin?.on('error', () => {})
    const abort = () => stop('stopped')
    signal?.addEventListener('abort', abort, { once: true })
    const code = await new Promise<number | null>((resolve) => {
      child.on('error', () => resolve(null))
      child.on('close', resolve)
    }).finally(() => {
      signIn.give = null
      signIn.useCode = null
      over.abort()
      clearTimeout(timer)
      if (settling) clearTimeout(settling)
      signal?.removeEventListener('abort', abort)
      this.#seal(account)
    })
    await opened
    // One that finished in the moment in which the user asked for a code is signed in, and needs none.
    if (ended === 'with a code' && code !== 0) return 'with a code'
    // Without addresses, whose queries may hold what the sign-in sends, like its state, and without secrets.
    const words = lastWords(codes.reduce((text, each) => text.replaceAll(each, '…'), said))
    const blocked = code === 0 ? null : notStarted(said, this.#cli()[0] ?? '')
    const failure: Error | null =
      refused ??
      (blocked ? new RequestError('invalid', blocked.message) : null) ??
      (ended === 'timeout'
        ? new RequestError('unauthorized', waitedInVain('Antigravity', waits, byCode))
        : ended === 'no-page'
          ? new RequestError(
              'unauthorized',
              `Antigravity gave no sign-in page in ${minutes(startWaits)}, so Vecdo ended it. Try again.`,
            )
          : ended === 'stopped'
            ? new RequestError('busy', 'The sign-in of Antigravity was stopped')
            : code !== 0
              ? new RequestError('unauthorized', didNotFinish('Antigravity', words, opened !== null, byCode))
              : null)
    // What agy said, why Vecdo ended it, when it did, and whether its page was of the client that agy was.
    const agySaid = `agy ended with ${code}${words ? `: ${words}` : ''}`
    const known = client && `, its page of ${client === KNOWN_CLIENT ? 'the same' : 'another'} client as agy 1.5.29`
    const { why } = signIn.state
    const way = !byCode
      ? ''
      : `, with a code, because ${why === 'unreachable' ? 'nothing outside the guard reached agy' : 'the user asked for one'}`
    this.#lastSignIn = `${(refused || ended) && failure ? `${failure.message} (${agySaid})` : agySaid}${known}${way}`
    if (failure) throw failure
    this.#codeAsked.delete(account.id)
    return 'done'
  }

  /**
   * agy with what it does for the account: on Windows with its app data folder in the account's own folder, in the data
   * guard with only that folder open. Without a guard on this Windows, as without it before, but still with its file.
   */
  #own(account: Account, words: string[]): string[] {
    const appData = this.#appData(account)
    if (!appData || !account.home) return [...this.#cli(), ...words]
    const command = [...this.#cli(), `--gemini_dir=${account.home}`, ...appDataFlag(account.home, appData), ...words]
    try {
      // Only its app data folder: the account's folder, its --gemini_dir, nothing in the guard writes, not even agy.
      return this.#options.guard(command, [appData])
    } catch (error) {
      if (error instanceof NoGuard) return command
      throw error
    }
  }

  /**
   * Where the login of the account is and whether agy has its file, never what is in it, with what agy logged about it
   * and how the last sign-in through Vecdo ended. Its logs are read only as files of their own, never through a link.
   */
  diagnose(account: Account): string[] {
    const appData = this.#appData(account)
    if (!appData) return ['sign-in: kept by agy in the keychain of this computer']
    const file = join(appData, LOGIN_FILE)
    let state = 'not there'
    try {
      const looked = lstatSync(file)
      state = looked.isFile()
        ? `there, ${looked.size} bytes, changed ${looked.mtime.toISOString()}`
        : 'there, but no file'
    } catch {}
    return [
      `sign-in: a file of agy in the account's own folder, with ${FILE_STORE}=1 and its app data folder ${appData}`,
      // Not as "token: …", which the diagnostics hide like a key.
      `file of the sign-in ${LOGIN_FILE} is ${state}`,
      ...(this.#lastSignIn ? [`last sign-in through Vecdo: ${this.#lastSignIn}`] : []),
      ...loginLog(appData, account.home ?? appData).map((line) => `agy logged: ${withoutAddresses(line)}`),
    ]
  }

  #cli(): string[] {
    return this.#options.command ?? [findCli('agy', this.#chosen, WINDOWS_PLACES)]
  }
}

/** `--app_data_dir` for agy, which takes it only relative to its --gemini-dir: nothing where agy has its own. */
function appDataFlag(gemini: string, appData: string | null): string[] {
  if (!appData) return []
  const path = relative(gemini, appData)
  // Only on another drive, which the data folder never is: agy would refuse it.
  if (isAbsolute(path)) throw new Error(`The folder of Antigravity's sign-in is on another drive than ${gemini}`)
  return [`--app_data_dir=${path}`]
}

/** The variable that keeps agy's login in its file, where it has one of Vecdo. */
const fileStore = (appData: string | null): Record<string, string> => (appData ? { [FILE_STORE]: '1' } : {})

/**
 * A page of Google's sign-in that comes back to agy on this computer, and nothing else: https on accounts.google.com
 * itself, with no user or port in its address, on the path of its sign-in, for a code (`response_type=code`), and one
 * `redirect_uri`, which is http on localhost or 127.0.0.1 with a port, again with no user in it. Its client is not
 * pinned, as an update of agy may change it. Anything else, like accounts.google.com.example.net or a user that looks like the
 * host, Vecdo does not open.
 */
export function isGoogleSignIn(url: string, comesBack: (back: URL) => boolean = toAgy): boolean {
  let page: URL
  let back: URL
  try {
    page = new URL(url)
    const backs = page.searchParams.getAll('redirect_uri')
    if (backs.length !== 1) return false
    back = new URL(backs[0] ?? '')
  } catch {
    return false
  }
  const plain = (address: URL) => address.username === '' && address.password === ''
  const codes = page.searchParams.getAll('response_type')
  return (
    page.protocol === 'https:' &&
    page.hostname === 'accounts.google.com' &&
    page.port === '' &&
    plain(page) &&
    SIGN_IN_PATHS.includes(page.pathname) &&
    codes.length === 1 &&
    codes[0] === 'code' &&
    comesBack(back) &&
    plain(back)
  )
}

/** To agy on this computer. */
const toAgy = (back: URL) =>
  back.protocol === 'http:' &&
  (back.hostname === 'localhost' || back.hostname === '127.0.0.1') &&
  /^\d+$/.test(back.port)

/** The same page for a sign-in with a code: it goes only to the page of Antigravity that shows the code. */
export const isGoogleSignInForCode = (url: string): boolean => isGoogleSignIn(url, ({ href }) => href === CODE_PAGE)

/**
 * Whether agy, in the guard, is reached on the port of its page by a program outside it, as the browser will be. It only
 * connects, and says nothing.
 */
async function isReached(url: string, withinMs: number, over: AbortSignal): Promise<boolean> {
  const back = new URL(new URL(url).searchParams.get('redirect_uri') ?? '')
  // A browser takes either of the two for localhost.
  const hosts = back.hostname === 'localhost' ? ['127.0.0.1', '::1'] : [back.hostname]
  const end = Date.now() + withinMs
  for (;;) {
    const left = end - Date.now()
    if (left <= 0 || over.aborted) return false
    const knocks = hosts.map((host) => knock(host, Number(back.port), left, over))
    if (
      await Promise.any(knocks).then(
        () => true,
        () => false,
      )
    )
      return true
    await sleep(Math.min(KNOCK_AGAIN_MS, Math.max(0, end - Date.now())))
  }
}

const knock = (host: string, port: number, withinMs: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const socket = connectTo({ host, port, timeout: withinMs, signal })
    socket.once('connect', () => {
      socket.destroy()
      resolve()
    })
    socket.once('timeout', () => socket.destroy(new Error('No answer')))
    socket.on('error', reject)
  })

/** The SHA-256 of the client of a page of Google's sign-in, to be compared with `KNOWN_CLIENT`, never shown itself. */
const clientOf = (url: string): string =>
  createHash('sha256')
    .update(new URL(url).searchParams.get('client_id') ?? '')
    .digest('hex')

/**
 * The newest lines of agy's own logs in its app data folder about its login: only in a folder of its own below the
 * account's folder, never through a link like a junction, and of each log only its end.
 */
function loginLog(appData: string, home: string): string[] {
  const logs = join(appData, 'log')
  if (!isOwnFolder(logs, home)) return []
  let names: string[] = []
  try {
    names = readdirSync(logs).filter((name) => name.endsWith('.log'))
  } catch {}
  // Their names start with the time, like cli-20261211_213009.log and acp-server-20261211_213010-5864.log.
  const newest = names
    .toSorted((a, b) => a.replace(/^\D+/, '').localeCompare(b.replace(/^\D+/, '')))
    .slice(-3)
    .map((name) => join(logs, name))
  return newest
    .flatMap((file) =>
      (readItself(file, { limit: Number.MAX_SAFE_INTEGER, last: LOG_TAIL })?.toString('utf8') ?? '')
        .split('\n')
        .filter((line) => LOGIN_LOG.test(line))
        .map((line) => line.trim()),
    )
    .slice(-12)
}

/** Only as a file of its own, never through a link, which `rmSync` also removes without following it. */
function writeOrRemove(file: string, json: object | null, root: string): void {
  if (json) writeOwn(file, JSON.stringify(json, null, 2), { root })
  else rmSync(file, { force: true })
}

const connect = (command: string[], cwd: string, more: Record<string, string> = {}) =>
  new RpcProcess(command, { cwd, env: { ...env(), ...more }, header: { jsonrpc: '2.0' } })

const initialize = (server: RpcProcess) =>
  server.call('initialize', {
    protocolVersion: 1,
    clientInfo: { name: 'vecdo', title: 'Vecdo', version: '0.0.0' },
    clientCapabilities: {
      fs: { readTextFile: false, writeTextFile: false },
      terminal: false,
      elicitation: { form: {} }, // for the questions to the user
    },
  })

/** Without variables that would use an API key instead of the login. */
function env(): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(cleanEnv({})).filter(([name]) => !/^(GEMINI|AGY|ANTIGRAVITY)_/.test(name)))
}

async function* follow(
  start: () => RpcProcess,
  input: TurnInput,
  conversations: string,
  onCancel: (cancel: () => void) => void,
): AsyncGenerator<AgentEvent> {
  const server = start()
  const parser = new AntigravityParser(input.cwd, skillRoots(input))
  const refusals: string[] = []
  const events: AgentEvent[] = []
  let wake = () => {}
  const push = (...more: AgentEvent[]) => {
    events.push(...more)
    wake()
  }
  let ended = false
  let heard: (() => void) | undefined
  server.onRequest = (message) => answerRequest(message, input, refusals)
  server.onRefusal = (line) => input.log(line)
  const listening = server
    .listen((line, { method, params }) => {
      if (!line.includes('_chunk"')) input.log(line)
      if (method !== 'session/update') return
      heard?.()
      const result = antigravityResult(params.update)
      if (result) input.ended?.(result.tool, result.ok, result.printed)
      push(...parser.parse(params.update))
    })
    .finally(() => {
      ended = true
      wake()
    })

  const work = async (): Promise<AgentEvent> => {
    await initialize(server)
    // A conversation of another place, like one from before Antigravity kept them in the account's own folder on Windows,
    // or one that agy cannot go on with: a new one, which gets the notes of the task, as when the chat comes from another
    // CLI. Only a missing login ends the turn.
    const place = { cwd: input.cwd, mcpServers: [] }
    const there = input.session && existsSync(join(conversations, `${input.session.id}.db`)) ? input.session.id : null
    const known =
      there &&
      (await server.call('session/resume', { ...place, sessionId: there }).then(
        () => there,
        (error) => {
          if (!(error instanceof RpcError) || error.code === AUTH_REQUIRED) throw error
          return null
        },
      ))
    if (input.session && !known) push({ type: 'notice', text: CONVERSATION_LOST })
    const sessionId: string = known ?? (await server.call('session/new', place)).sessionId
    await server.call('session/set_model', { sessionId, modelId: input.model }).catch((error) => {
      throw error instanceof RpcError && error.code === INVALID_PARAMS ? new UnknownModel(error.message) : error
    })
    onCancel(() => server.notify('session/cancel', { sessionId }))
    heard = () => {
      heard = undefined
      push({ type: 'session.started', nativeSessionId: sessionId })
    }
    let text = known ? input.text : input.withoutConversation + input.text
    for (;;) {
      const { stopReason } = await server.call('session/prompt', { sessionId, prompt: [{ type: 'text', text }] })
      const end = parser.end(stopReason)
      // After a refusal the agent ends without a word. What the user said about it is the next message.
      text = refusals.splice(0).join('\n\n')
      if (end.type !== 'turn.finished' || !text) return end
    }
  }
  let problem: unknown
  work().then(push, (error) => {
    const reason = failureOf(error)
    if (reason) return push({ type: 'turn.failed', reason, message: error.message })
    problem = error
    server.process.kill()
  })

  for (;;) {
    const event = events.shift()
    if (event?.type === 'turn.finished' || event?.type === 'turn.failed') {
      // The conversation has to be completely on disk before another turn can continue it.
      await server.process.finish()
      await listening
      yield event
      return
    }
    if (event) yield event
    else if (ended) throw problem ?? server.process.ended('Antigravity ended without a result')
    else await new Promise<void>((resolve) => (wake = resolve))
  }
}

class UnknownModel extends Error {}

/** How a tool of Antigravity ended, with what it gave the agent, as the Agent Client Protocol has it. */
export function antigravityResult(update: Json): { tool: string; ok: boolean; printed: string } | null {
  const { sessionUpdate, toolCallId, status, content, rawOutput } = update ?? {}
  if (sessionUpdate !== 'tool_call' && sessionUpdate !== 'tool_call_update') return null
  if ((status !== 'completed' && status !== 'failed') || typeof toolCallId !== 'string') return null
  const texts = Array.isArray(content) ? content.map((part) => part?.content?.text) : []
  const printed = texts.filter((text) => typeof text === 'string').join('\n')
  return { tool: toolCallId, ok: status === 'completed', printed: printed || outputIn(rawOutput) }
}

/** The output of a command where the CLI gives it only as it has it itself. */
const outputIn = (raw: unknown): string => (typeof raw === 'string' ? raw : raw ? JSON.stringify(raw) : '')

function failureOf(error: unknown): Extract<AgentEvent, { type: 'turn.failed' }>['reason'] | null {
  if (error instanceof UnknownModel) return 'model_unavailable'
  if (!(error instanceof RpcError)) return null
  // Antigravity names no kind, so its words say whether the error passes, like a lost connection.
  return error.code === AUTH_REQUIRED ? 'auth' : (kindOf(error.message) ?? 'other')
}

/** Antigravity wants to use a tool or ask the user something. */
async function answerRequest({ method, params }: Json, { ask, permit }: TurnInput, refusals: string[]): Promise<Json> {
  if (method === 'session/request_permission') {
    const { kind, title, args, toolCallId } = params.toolCall
    const choose = (wanted: string) => {
      const option = params.options.find((o: Json) => o.kind === wanted) ?? params.options[0]
      return { outcome: { outcome: 'selected', optionId: option.optionId } }
    }
    if (kind !== 'execute') return choose('allow_once') // the guard protects the files
    // Its title may say what the command does, or be the command again.
    const command = args?.CommandLine ?? title ?? ''
    const about = typeof title === 'string' && title.trim() && title.trim() !== command.trim() ? title : null
    // Antigravity runs its commands in PowerShell on Windows.
    const shell = process.platform === 'win32' ? 'powershell' : 'sh'
    const permission = await permit(
      command,
      args?.Cwd ?? null,
      about,
      shell,
      typeof toolCallId === 'string' ? toolCallId : undefined,
    )
    if (permission.allowed) return choose('allow_once')
    refusals.push(permission.message)
    return choose('reject_once')
  }
  if (method === 'elicitation/create' && params.mode === 'form') {
    const properties: [string, Json][] = Object.entries(params.requestedSchema.properties)
    // Every question has a second field for an answer in own words.
    const questions = properties.filter(
      ([name]) => !(name.endsWith('_other') && name.slice(0, -6) in params.requestedSchema.properties),
    )
    const answers = questions.map(async ([name, schema]) => {
      const choices: { const: string; title: string }[] =
        schema.oneOf ?? schema.items?.anyOf ?? schema.items?.oneOf ?? []
      const multiple = schema.type === 'array'
      const options = choices.map(({ title }) => ({ label: title, description: null }))
      const answer = await ask({ title: schema.title ?? params.message, detail: null, options, multiple })
      const chosen = (multiple ? answer.split(', ') : [answer]).map(
        (word) => choices.find((c) => c.title === word)?.const,
      )
      if (chosen.every((value) => value !== undefined)) return [name, multiple ? chosen : chosen[0]]
      return [`${name}_other` in params.requestedSchema.properties ? `${name}_other` : name, answer]
    })
    return { action: 'accept', content: Object.fromEntries(await Promise.all(answers)) }
  }
  throw new Error(`Not supported by this client: ${method}`)
}

const KINDS: Record<string, ToolKind> = {
  execute: 'command',
  read: 'read',
  edit: 'edit',
  delete: 'edit',
  move: 'edit',
  search: 'search',
  fetch: 'web',
}

/** Translates the updates of a session. */
export class AntigravityParser {
  readonly #cwd: string
  /** The folders of the skills it was given, whose SKILL.md it reads to use one. */
  readonly #skillFolders: string[]
  readonly #blocks = new TextBlocks()
  readonly #running = new Set<string>()
  /** The skills of this run so far. A skill that is read again is the same use of it. */
  readonly #skillsUsed = new Set<string>()
  /** The CLI reports problems like something the agent says, and then ends as if all was well. */
  #warning = ''

  constructor(cwd: string, skillFolders: string[] = []) {
    this.#cwd = cwd
    this.#skillFolders = skillFolders
  }

  parse(update: Json): AgentEvent[] {
    switch (update.sessionUpdate) {
      case 'agent_message_chunk': {
        const before = this.#notTheEnd()
        const text = update.content?.text ?? ''
        if (/^\n⚠ /.test(text)) {
          this.#warning = text
          return before
        }
        return [...before, ...this.#blocks.delta(text)]
      }
      // As the Agent Client Protocol has it. Nothing comes when the CLI does not say what it thinks.
      case 'agent_thought_chunk': {
        const text = update.content?.text
        return typeof text === 'string' && text ? [{ type: 'thinking', text }] : []
      }
      case 'tool_call': {
        if (update.name === QUESTION_TOOL) return [] // the user sees the question itself
        const { toolCallId: id, kind, title, locations } = update
        this.#blocks.start()
        // Antigravity has no tool for skills: it reads the SKILL.md of one, which the chat shows on a line of its own, ended
        // by the end of that read.
        const skill =
          kind === 'read' && locations?.[0]?.path ? skillOfFile(locations[0].path, this.#skillFolders, this.#cwd) : null
        if (skill) {
          if (this.#skillsUsed.has(skill)) return this.#notTheEnd()
          this.#skillsUsed.add(skill)
          this.#running.add(id)
          return [...this.#notTheEnd(), { type: 'skill.used', id, name: skill }, ...this.#finish(update)]
        }
        this.#running.add(id)
        const path = kind !== 'execute' && locations?.[0]?.path
        const name = path ? relative(this.#cwd, path) : withoutWay(String(title), this.#cwd)
        return [
          ...this.#notTheEnd(),
          { type: 'tool.started', id, kind: KINDS[kind] ?? 'other', title: name },
          ...this.#finish(update),
        ]
      }
      case 'tool_call_update':
        return this.#finish(update)
      case 'usage_update':
        return contextUpdated(update.used, update.size)
    }
    return []
  }

  #finish({ toolCallId: id, status }: Json): AgentEvent[] {
    if ((status !== 'completed' && status !== 'failed') || !this.#running.delete(id)) return []
    return [{ type: 'tool.finished', id, ok: status === 'completed' }]
  }

  /** Something came after the warning, so it was one of the agent. */
  #notTheEnd(): AgentEvent[] {
    const text = this.#warning
    this.#warning = ''
    return this.#blocks.delta(text)
  }

  end(stopReason: string): AgentEvent {
    this.#blocks.start()
    const message = this.#warning.replace('⚠', '').trim()
    this.#warning = ''
    if (message) {
      // "Individual quota reached" until 1.5.24, and "5-hour usage limit reached" since. It updates itself, and its words
      // with it: what they do not say clearly the engine finds in what is left of the login.
      if (saysUsageLimit(message)) return { type: 'turn.failed', reason: 'limit', message, resetsAt: resetsIn(message) }
      return { type: 'turn.failed', reason: kindOf(message) ?? 'other', message }
    }
    if (stopReason === 'end_turn') return { type: 'turn.finished' }
    return { type: 'turn.failed', reason: 'other', message: ENDS[stopReason] ?? `It ended with "${stopReason}"` }
  }
}

const ENDS: Record<string, string> = {
  cancelled: 'Interrupted',
  refusal: 'The model did not want to answer this',
  max_tokens: 'The answer was too long for the model',
  max_turn_requests: 'The agent needed too many steps',
}

const PERIODS: Record<string, LimitWindow['period']> = { '5h': 'session', weekly: 'week', monthly: 'month' }

/** How long a period is. A month is the calendar month before it resets. */
function minutesOf(window: string, resetsAt: number | null): number | null {
  if (window === '5h') return 5 * 60
  if (window === 'weekly') return 7 * 24 * 60
  if (window !== 'monthly' || resetsAt === null) return null
  const start = new Date(resetsAt)
  start.setMonth(start.getMonth() - 1)
  return Math.round((resetsAt - start.getTime()) / 60_000)
}

/** Translates what `agy models` and `agy usage --json` print. */
export function antigravityInfo(modelList: string, usage: Json): AccountInfo {
  // The effort is part of the model, like "gemini-4-neon-high".
  const models = [...modelList.matchAll(/^([\w.-]+)\t(.+)$/gm)].map(([, id = '', name = ''], n) => ({
    ...{ id, name, isDefault: n === 0, efforts: [], defaultEffort: null },
  }))
  const limits = (usage.command?.data?.groups ?? []).flatMap((group: Json) => {
    // Like "Claude and GPT models". A limit counts for the models with these words in their name.
    const words: string[] = group.name.replace(/ models$/i, '').split(/ and |, /)
    const used = words.filter((word) => models.some(({ id }) => id.includes(word.toLowerCase())))
    return used.flatMap((model) =>
      group.buckets
        .filter((bucket: Json) => !bucket.disabled)
        .map((bucket: Json) => {
          const resetsAt = bucket.reset_time ? Date.parse(bucket.reset_time) : null
          return {
            period: PERIODS[bucket.window] ?? 'other',
            model,
            usedPercent: 100 - bucket.remaining_fraction * 100,
            resetsAt,
            minutes: minutesOf(bucket.window, resetsAt),
          }
        }),
    )
  })
  const limitsAt = usage.command?.data?.groups ? Date.now() : null
  return { signedIn: true, email: null, plan: null, models, limits, limitsAt }
}
