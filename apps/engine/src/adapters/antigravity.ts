import { existsSync, lstatSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative } from 'node:path'
import { promisify } from 'node:util'
import {
  type Account,
  type AccountInfo,
  type AgentEvent,
  type LimitWindow,
  RequestError,
  type ToolKind,
} from '@vecdo/protocol'
import {
  type AgentAdapter,
  type AgentRun,
  type CliServer,
  CONVERSATION_LOST,
  contextUpdated,
  guardFor,
  type SkillSource,
  type TurnInput,
} from '../adapter.ts'
import { cleanEnv, detectCli, findCli } from '../agent-process.ts'
import { type Guard, NoGuard } from '../guard.ts'
import { HUB_NAME } from '../hub.ts'
import { makeOwnFolder, readItself, writeOwn } from '../own-files.ts'
import { inPowerShell } from '../platform.ts'
import { execFile, spawn } from '../processes.ts'
import { type Json, RpcError, RpcProcess } from '../rpc-process.ts'
import { withoutWay } from '../shell.ts'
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
}

/**
 * The variable of agy that keeps its login in a file of its app data folder, never in the keychain of the computer. agy
 * says so in its log: "Using file-based token storage because AGY_CLI_FORCE_FILE_TOKEN_STORAGE is set" (the probes of
 * 2026-12-12, version 1.5.29).
 */
export const FILE_STORE = 'AGY_CLI_FORCE_FILE_TOKEN_STORAGE'
/** The file of the login in agy's app data folder, which only agy reads and writes: Vecdo only looks whether it is there. */
export const LOGIN_FILE = 'antigravity-oauth-token'
/** What agy logs about where it keeps its login, for the diagnostics of a sign-in that did not work. */
const LOGIN_LOG =
  /token storage|app data directory|keyringAuth|not logged in|failed to load saved credentials|credential manager|sign(ed)?[ -]in/i

const STOP_GRACE_MS = 5_000
const CHECK_TIMEOUT_MS = 20_000

/**
 * What would make the user's own Antigravity start programs or follow instructions later, outside the guard: its
 * settings, its servers and skills in `config`, its skills, instructions, extensions, commands and hooks, and the
 * variables of a `.env`, which Gemini CLI sets for itself and every program it starts (L4, the review of 2026-12-11).
 */
const ANTIGRAVITY_SETTINGS = [
  ...['settings.json', 'config', 'skills', 'GEMINI.md', 'extensions', 'commands', 'hooks'],
  ...['.env'],
]
const LOGIN_TIMEOUT_MS = 5 * 60_000
const QUESTION_TOOL = 'ask_question'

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

/**
 * Antigravity through `agy acp`, the way Google offers for other apps. Its login is in the keychain of the computer, so
 * there is only one. Everything else is in a folder of ours.
 *
 * On Windows the keychain is the Credential Manager, which the data guard keeps closed because it holds the user's other
 * passwords too. There the one account has a folder of its own in Vecdo (`ownFolder`), and agy keeps the login in a file
 * of its app data folder there, `agy\antigravity-oauth-token`, which only agy reads and writes: every agy of the account
 * runs with `AGY_CLI_FORCE_FILE_TOKEN_STORAGE` and `--app_data_dir`, also its sign-in, so that it never takes the login
 * of the user's own agy in the Credential Manager. Like the auth.json of Codex, the agents of other accounts cannot read
 * it (`keepPrivate`).
 */
export class AntigravityAdapter implements AgentAdapter {
  readonly hasOneLogin = true
  readonly #options: Options
  /** The program the user has chosen, `null` to look for it. */
  #chosen: string | null = null
  /** How the last sign-in through Vecdo ended, in agy's own words, for the diagnostics. */
  #lastSignIn: string | null = null

  constructor(options: Options) {
    this.#options = options
  }

  /** Its one account has a folder of its own on Windows, for the login file that agy keeps there. */
  get ownFolder(): boolean {
    return (this.#options.platform ?? process.platform) === 'win32'
  }

  /** The app data folder of agy in the account's own folder, `null` where agy keeps its login in the keychain. */
  #appData(account: Account): string | null {
    return this.ownFolder && account.home ? join(account.home, 'agy') : null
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
        mcpServers: { [HUB_NAME]: { url: input.hub.url, headers: { Authorization: `Bearer ${input.hub.token}` } } },
      }
      const folders = [input.skills.builtin, input.skills.user].filter((folder) => folder !== null)
      const skills = folders.length > 0 ? { entries: folders.map((path) => ({ path })) } : null
      writeOrRemove(join(folder, 'config', 'mcp_config.json'), hub, root)
      writeOrRemove(join(folder, 'config', 'skills.json'), skills, root)
      // agy takes its app data folder only relative to --gemini-dir, which is the folder of the workspace.
      const command = [
        ...this.#cli(),
        ...['--settings', JSON.stringify(SETTINGS), ...appDataFlag(folder, appData)],
        ...['acp', '--gemini-dir', folder],
      ]
      // The account's own folder too, where agy renews its login, also for a reviewer, like the folder of Codex.
      const own = appData && input.account.home ? [input.account.home] : []
      const writable = [...(input.readOnly ? [] : [input.cwd]), ...input.writable, folder, ...own]
      server = connect(guardFor(this.#options.guard, input)(command, writable), input.cwd, fileStore(appData))
      return server
    }
    return {
      events: follow(start, input, conversations, (how) => {
        cancel = how
      }),
      stop() {
        if (!cancel) server?.process.kill() // it has not heard the message yet
        cancel?.()
        setTimeout(() => server?.process.kill(), STOP_GRACE_MS).unref()
      },
    }
  }

  async check(account: Account): Promise<AccountInfo> {
    const appData = this.#appData(account)
    const ask = async (...words: string[]) => {
      const [file = '', ...args] = this.#own(account, words)
      const options = {
        cwd: account.home ?? homedir(),
        env: { ...env(), ...fileStore(appData) },
        timeout: CHECK_TIMEOUT_MS,
      }
      return (await exec(file, args, options)).stdout
    }
    try {
      const [models, usage] = await Promise.all([ask('models'), ask('usage', '--json')])
      return antigravityInfo(models, JSON.parse(usage))
    } catch (error) {
      const said = String((error as { stderr?: string }).stderr || error)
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
  installer() {
    return process.platform === 'win32' ? inPowerShell('irm https://antigravity.google/cli/install.ps1 | iex') : null
  }

  detect() {
    return detectCli('agy', this.#chosen, WINDOWS_PLACES)
  }

  useCli(path: string | null): void {
    this.#chosen = path
  }

  /**
   * What would start programs or give instructions later in the user's own Antigravity (`ANTIGRAVITY_SETTINGS`). A turn
   * of Vecdo has a folder of its own (`rootDir`), so Antigravity writes none of them in a turn.
   */
  userSettings(): string[] {
    return ANTIGRAVITY_SETTINGS.map((name) => join(this.#home(), name))
  }

  /** The servers in the settings of the user's own Antigravity, which has one login for the whole computer. */
  async mcpServers(): Promise<CliServer[]> {
    const settings = readJson(join(this.#home(), 'config', 'mcp_config.json'))
    return serversOf(settings?.mcpServers, null, { sse: 'url' }).filter(({ name }) => name !== HUB_NAME)
  }

  /**
   * The sign-in of agy. On Windows `agy login` in the data guard, with only the account's own folder open: it waits on
   * this computer for the browser to come back from Google, and writes its login file there. Vecdo opens its page, which
   * agy cannot do in the guard, and only a page of Google that comes back to this computer. The code and the login never
   * reach Vecdo.
   */
  async login(account: Account): Promise<void> {
    if (this.#appData(account)) return this.#fileLogin(account)
    const server = connect([...this.#cli(), 'acp'], homedir())
    const timer = setTimeout(() => server.process.kill(), LOGIN_TIMEOUT_MS)
    const listening = server.listen(() => {})
    try {
      await initialize(server)
      await server.call('authenticate', { methodId: 'oauth-personal' }) // opens the browser
    } finally {
      clearTimeout(timer)
      await server.process.finish(2_000)
      await listening
    }
  }

  async #fileLogin(account: Account): Promise<void> {
    const appData = this.#appData(account)
    const home = account.home
    if (!appData || !home) throw new Error('Antigravity has no folder of its own for its login')
    if (!makeOwnFolder(appData, home, { heal: true })) throw new Error(`${appData} could not be made`)
    const [file = '', ...args] = this.#own(account, ['login'])
    const child = spawn(file, args, {
      cwd: home,
      env: { ...env(), ...fileStore(appData) },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let said = ''
    let opened: Promise<void> | null = null
    let refused: Error | null = null
    const hear = (chunk: Buffer) => {
      said += chunk.toString()
      if (opened || refused) return
      // The page that agy prints on a line of its own, never an address in a line of its log, and only once the line has
      // ended, as the output comes in pieces.
      const url = /^[ \t]*(https:\/\/\S+)[ \t]*\r?\n/m.exec(said)?.[1]
      if (!url) return
      if (!isGoogleSignIn(url)) {
        refused = new RequestError(
          'invalid',
          `Antigravity gave a sign-in page that Vecdo does not open: ${new URL(url).origin}`,
        )
        child.kill()
        return
      }
      const open = this.#options.open
      opened = open
        ? open(url).catch((error: Error) => {
            refused = error
            child.kill()
          })
        : Promise.resolve()
    }
    child.stdout?.on('data', hear)
    child.stderr?.on('data', hear)
    const timer = setTimeout(() => child.kill(), LOGIN_TIMEOUT_MS)
    const code = await new Promise<number | null>((resolve) => {
      child.on('error', () => resolve(null))
      child.on('close', resolve)
    }).finally(() => clearTimeout(timer))
    await opened
    // Without the address of the page, which has nothing of the login but is long.
    const words =
      said
        .replace(/https:\/\/\S+/g, '(the page of Google)')
        .trim()
        .split('\n')
        .at(-1)
        ?.trim() ?? ''
    this.#lastSignIn = refused ? (refused as Error).message : `agy ended with ${code}${words ? `: ${words}` : ''}`
    if (refused) throw refused
    if (code !== 0) {
      throw new RequestError(
        'unauthorized',
        `The sign-in of Antigravity did not finish${words ? `: ${words}` : ''}. Try again, and finish it in the browser.`,
      )
    }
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
      return this.#options.guard(command, [account.home])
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
    if (!appData) return ['login: kept by agy in the keychain of this computer']
    const file = join(appData, LOGIN_FILE)
    let state = 'not there'
    try {
      const looked = lstatSync(file)
      state = looked.isFile()
        ? `there, ${looked.size} bytes, changed ${looked.mtime.toISOString()}`
        : 'there, but no file'
    } catch {}
    return [
      `login: a file of agy in the account's own folder, with ${FILE_STORE}=1 and its app data folder ${appData}`,
      `login file ${LOGIN_FILE}: ${state}`,
      ...(this.#lastSignIn ? [`last sign-in through Vecdo: ${this.#lastSignIn}`] : []),
      ...loginLog(appData).map((line) => `agy logged: ${line}`),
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
  if (isAbsolute(path)) throw new Error(`The folder of Antigravity's login is on another drive than ${gemini}`)
  return [`--app_data_dir=${path}`]
}

/** The variable that keeps agy's login in its file, where it has one of Vecdo. */
const fileStore = (appData: string | null): Record<string, string> => (appData ? { [FILE_STORE]: '1' } : {})

/** A page of Google's sign-in that comes back to agy on this computer, and nothing else. */
function isGoogleSignIn(url: string): boolean {
  try {
    const page = new URL(url)
    const back = new URL(page.searchParams.get('redirect_uri') ?? '')
    return (
      page.protocol === 'https:' &&
      page.hostname === 'accounts.google.com' &&
      back.protocol === 'http:' &&
      ['localhost', '127.0.0.1'].includes(back.hostname)
    )
  } catch {
    return false
  }
}

/** The newest lines of agy's own logs in its app data folder about its login. */
function loginLog(appData: string): string[] {
  const logs = join(appData, 'log')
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
      (readItself(file, { limit: 8 * 1024 * 1024 })?.toString('utf8') ?? '')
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
  const listening = server
    .listen((line, { method, params }) => {
      if (!line.includes('_chunk"')) input.log(line)
      if (method !== 'session/update') return
      heard?.()
      push(...parser.parse(params.update))
    })
    .finally(() => {
      ended = true
      wake()
    })

  const work = async (): Promise<AgentEvent> => {
    await initialize(server)
    const known = input.session && existsSync(join(conversations, `${input.session.id}.db`)) ? input.session.id : null
    if (input.session && !known) push({ type: 'notice', text: CONVERSATION_LOST })
    const place = { cwd: input.cwd, mcpServers: [] }
    if (known) await server.call('session/resume', { ...place, sessionId: known })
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
    else if (ended) throw problem ?? new Error(server.process.stderr.trim() || 'Antigravity ended without a result')
    else await new Promise<void>((resolve) => (wake = resolve))
  }
}

class UnknownModel extends Error {}

function failureOf(error: unknown): 'auth' | 'model_unavailable' | 'other' | null {
  if (error instanceof UnknownModel) return 'model_unavailable'
  if (!(error instanceof RpcError)) return null
  return error.code === AUTH_REQUIRED ? 'auth' : 'other'
}

/** Antigravity wants to use a tool or ask the user something. */
async function answerRequest({ method, params }: Json, { ask, permit }: TurnInput, refusals: string[]): Promise<Json> {
  if (method === 'session/request_permission') {
    const { kind, title, args } = params.toolCall
    const choose = (wanted: string) => {
      const option = params.options.find((o: Json) => o.kind === wanted) ?? params.options[0]
      return { outcome: { outcome: 'selected', optionId: option.optionId } }
    }
    if (kind !== 'execute') return choose('allow_once') // the guard protects the files
    // Its title may say what the command does, or be the command again.
    const command = args?.CommandLine ?? title ?? ''
    const about = typeof title === 'string' && title.trim() && title.trim() !== command.trim() ? title : null
    // Antigravity runs its commands in PowerShell on Windows.
    const permission = await permit(command, args?.Cwd, about, process.platform === 'win32' ? 'powershell' : 'sh')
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
    if (message) return { type: 'turn.failed', reason: /\bquota\b/i.test(message) ? 'limit' : 'other', message }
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
  return { signedIn: true, email: null, plan: null, models, limits }
}
