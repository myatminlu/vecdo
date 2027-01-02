import { globSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  type Account,
  type AccountInfo,
  AGENT_NAMES,
  type AgentEvent,
  type DeviceCode,
  efforts,
  type LimitWindow,
  type SignInState,
  type Tokens,
  type ToolKind,
} from '@vecdo/protocol'
import {
  type AgentAdapter,
  type AgentRun,
  type CliChat,
  type CliServer,
  CONVERSATION_LOST,
  contextUpdated,
  type DirectServer,
  inGuard,
  type Permission,
  type SaidLimit,
  type SkillSource,
  type TurnInput,
} from '../adapter.ts'
import { cleanEnv, detectCli, envOf, findCli, noneWaits, runLogin } from '../agent-process.ts'
import { PICTURES } from '../attachments.ts'
import { type Guard, inTemporary } from '../guard.ts'
import { HUB_NAME, toolTitle } from '../hub.ts'
import { builtinSkills } from '../instructions.ts'
import { copyOwn, makeOwnFolder, readItself } from '../own-files.ts'
import { isInside, realPath, samePath } from '../platform.ts'
import { withDetails } from '../problems.ts'
import { execFile } from '../processes.ts'
import { type Json, RpcProcess } from '../rpc-process.ts'
import { withoutShell, withoutWay } from '../shell.ts'
import { skillsOf } from '../skills.ts'
import { CodexSignIn } from './codex-sign-in.ts'
import { kindOf, kindOfStatus, limitsProblemOf } from './failures.ts'
import { onlyReads, textsOf } from './servers.ts'
import { skillOfFile, skillRoots } from './skill-use.ts'
import { TextBlocks } from './text.ts'

/**
 * Where Codex is on Windows besides PATH: the folder of its own installer, and the codex.exe inside its package of npm,
 * whose codex.cmd Node.js cannot start by itself.
 */
const WINDOWS_PLACES = ((): string[] => {
  if (process.platform !== 'win32') return []
  const { LOCALAPPDATA, APPDATA } = process.env
  const [cpu, target] = process.arch === 'arm64' ? ['arm64', 'aarch64'] : ['x64', 'x86_64']
  const vendor = join(`codex-win32-${cpu}`, 'vendor', `${target}-pc-windows-msvc`, 'bin')
  const npm = APPDATA ? join(APPDATA, 'npm', 'node_modules', '@openai') : null
  return [
    ...(LOCALAPPDATA ? [join(LOCALAPPDATA, 'Programs', 'OpenAI', 'Codex', 'bin')] : []),
    ...(npm ? [join(npm, 'codex', 'node_modules', '@openai', vendor), join(npm, vendor)] : []),
  ]
})()

interface Options {
  guard: Guard
  /** Opens the page on which the user enters a code. The page that comes back Codex opens itself. */
  open?: (url: string) => Promise<void>
  /** The CLI to start. Found automatically when empty. */
  command?: string[]
  /** How long a sign-in waits for the browser, for tests: five minutes by default. */
  loginTimeoutMs?: number
}

const STOP_GRACE_MS = 5_000
const CHECK_TIMEOUT_MS = 20_000
const SIGN_OUT_MS = 20_000
/** How often a running Codex is asked whether a server it loaded again is there, and how long between. */
const RECONNECT_TRIES = 40
const STATUS_EVERY_MS = 500
/** How long the end of a run waits for what Codex estimates the conversation has cost. */
const USAGE_READ_MS = 3_000
const TOKEN_VARIABLE = 'VECDO_HUB_TOKEN'
const THREADS = 2_000
const TITLE_LENGTH = 100
/** The kinds of threads that the user had, not those of agents that Codex started itself. Seen with 0.174. */
const OWN_THREADS = ['cli', 'vscode', 'exec', 'appServer', 'unknown']
/** A tool of the hub can wait for the user. */
const TOOL_TIMEOUT_SECONDS = 24 * 60 * 60

export class CodexAdapter implements AgentAdapter {
  readonly reaches = 'chatgpt.com'
  readonly showsPictures = true
  /** The browser comes back to a port that is always the same, 1455: a second `codex login` would end the first. */
  readonly signsInOneAtATime = true
  readonly #options: Options
  /** The program the user has chosen, `null` to look for it. */
  #chosen: string | null = null
  /** The sign-ins that run now, by account, for the user who goes on with a code. */
  readonly #signingIn = new Map<string, CodexSignIn>()
  /** The accounts whose user asked for a code and is not signed in yet: Try again gives a new one at once. */
  readonly #codeAsked = new Set<string>()

  constructor(options: Options) {
    this.#options = options
  }

  loginFiles(): string[] {
    return defaultLogins()
  }

  run(input: TurnInput): AgentRun {
    let server: AppServer | undefined
    let thread: Thread | undefined
    const start = () => {
      const settings = [
        ...withoutOwnServers(input.account, input.direct),
        ...withoutOwnSkills(input.account, input.skills.off),
        ...agentsLikeTheChat(input),
        ...(input.hub ? [hubSetting(input.hub.url)] : []),
        ...input.direct.map(directSetting),
      ]
      const writable = [...(input.readOnly ? [] : [input.cwd]), ...input.writable, codexHome(input.account)]
      const command = inGuard(
        this.#options.guard,
        input,
        this.#command(settings),
        writable,
        codexSettings(input.account),
        // Another account has its login in its own folder of Vecdo.
        input.account.home ? [] : defaultLogins(),
      )
      const hub: Record<string, string> = input.hub ? { [TOKEN_VARIABLE]: input.hub.token } : {}
      server = new AppServer(command, input.cwd, input.account, { ...envOf(input), ...hub })
      return server
    }
    return {
      events: follow(start, input, (started) => {
        thread = started
      }),
      stop() {
        if (!thread) server?.process.kill() // it has not heard the message yet
        thread?.interrupt()
        setTimeout(() => server?.process.kill(), STOP_GRACE_MS).unref()
      },
      gone: () => server?.process.hasEnded ?? true,
      say: (message) => thread?.add(message) ?? false,
      async reconnect(name) {
        const running = server
        const threadId = thread?.id
        if (!running || !threadId) return false
        await running.call('config/mcpServer/reload', null).catch(() => null)
        for (let tries = 0; tries < RECONNECT_TRIES; tries++) {
          const listed = await running
            .call('mcpServerStatus/list', { serverName: name, threadId, detail: 'toolsAndAuthOnly' })
            .catch(() => null)
          const row = (listed?.data ?? []).find((each: Json) => each?.name === name)
          if (row?.runtimeStatus === 'connected') return true
          if (row?.runtimeStatus === 'failed' || row?.runtimeStatus === 'authenticationRequired') return false
          await sleep(STATUS_EVERY_MS)
        }
        return false
      },
    }
  }

  async check(account: Account, _key: string | null = null, { limits = true } = {}): Promise<AccountInfo> {
    const server = new AppServer(this.#command(), homedir(), account)
    const timer = setTimeout(() => server.process.kill(), CHECK_TIMEOUT_MS)
    const listening = server.listen(() => {})
    try {
      await server.initialize()
      const login = await server.account()
      if (!login) return { signedIn: false, email: null, plan: null, models: [], limits: [] }
      const [models, usage] = await Promise.all([
        server.call('model/list', {}),
        limits ? server.call('account/rateLimits/read', {}).catch((error: Error) => error) : null,
      ])
      const info = codexInfo(login, models, usage instanceof Error ? null : usage) // an API key has no limits
      return usage instanceof Error && info.limitsAt === null
        ? { ...info, limitsProblem: limitsProblemOf({ text: usage.message }) }
        : info
    } finally {
      clearTimeout(timer)
      await server.process.finish(2_000)
      await listening
    }
  }

  /** Codex opens the browser and waits on this computer for it to come back, or for the user to enter a code. */
  async login(account: Account, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted()
    const { open = async () => {}, loginTimeoutMs } = this.#options
    const signIn = new CodexSignIn({
      ...{ command: this.#cli(), env: env(account), open, loginTimeoutMs },
      asked: this.#codeAsked.has(account.id),
    })
    this.#signingIn.set(account.id, signIn)
    try {
      await signIn.run(signal)
    } finally {
      if (signIn.wantsCode) this.#codeAsked.add(account.id)
      else this.#codeAsked.delete(account.id)
      if (this.#signingIn.get(account.id) === signIn) this.#signingIn.delete(account.id)
    }
  }

  signInState(account: Account): SignInState | null {
    return this.#signingIn.get(account.id)?.state ?? null
  }

  deviceCode(account: Account): DeviceCode | null {
    return this.#signingIn.get(account.id)?.deviceCode ?? null
  }

  async signInByCode(account: Account): Promise<void> {
    await this.#waiting(account).useCode()
  }

  signInByBrowser(account: Account): void {
    this.#waiting(account).useBrowser()
  }

  async openDevicePage(account: Account): Promise<void> {
    await this.#waiting(account).openPage()
  }

  #waiting(account: Account): CodexSignIn {
    const running = this.#signingIn.get(account.id)
    if (!running) throw noneWaits(AGENT_NAMES.codex)
    return running
  }

  async signOut(account: Account): Promise<void> {
    await runLogin([...this.#cli(), 'logout'], env(account), undefined, SIGN_OUT_MS)
  }

  /** The skills of the login. Those that Codex brings itself, in `.system`, every login has. */
  skillFolders(account: Account): SkillSource[] {
    return [{ folder: join(codexHome(account), 'skills'), from: 'Codex' }]
  }

  /**
   * Codex's own sign-in to a server it connects to itself, like Figma, which keeps the token where Vecdo never sees it.
   * The server is given for this command only, so the settings of the login stay as they are.
   */
  async mcpLogin(account: Account, server: DirectServer, signal?: AbortSignal): Promise<void> {
    const command = [...this.#cli(), 'mcp', 'login', '-c', directSetting(server), server.name]
    // Codex opens the page itself, also without a terminal (0.174.0), and says why when it fails.
    const { code, said } = await runLogin(command, env(account), signal)
    if (signal?.aborted || code === 0) return
    throw new Error(
      code === null ? 'The sign-in was not finished within 5 minutes' : said || `Codex ended with ${code}`,
    )
  }

  /** Whether the login is signed in to servers that Codex connects to itself, as Codex lists them with its sign-ins. */
  async mcpSignedIn(account: Account, servers: DirectServer[]): Promise<Record<string, boolean | null>> {
    const [command = '', ...args] = this.#cli()
    const settings = servers.flatMap((server) => ['-c', directSetting(server)])
    const listed = await new Promise<string>((resolve) =>
      execFile(
        command,
        [...args, 'mcp', 'list', '--json', ...settings],
        { env: env(account), timeout: CHECK_TIMEOUT_MS, maxBuffer: 10_000_000 },
        (error, stdout) => resolve(error ? '[]' : String(stdout)),
      ),
    )
    const said: Record<string, boolean | null> = Object.fromEntries(servers.map(({ name }) => [name, null]))
    try {
      const rows: unknown = JSON.parse(listed)
      for (const row of Array.isArray(rows) ? rows : []) {
        if (!row || !(row.name in said)) continue
        said[row.name] = AUTH_STATUS[row.auth_status] ?? null
      }
    } catch {} // Codex said nothing that can be read: it cannot tell
    return said
  }

  installScript() {
    const hosts = ['chatgpt.com', 'releases.openai.com']
    return process.platform === 'win32'
      ? { address: 'https://chatgpt.com/codex/install.ps1', hosts }
      : { address: 'https://chatgpt.com/codex/install.sh', hosts, interpreter: 'sh' as const }
  }

  canUpdateCli(path: string): boolean {
    if (process.platform === 'win32') {
      const native = WINDOWS_PLACES[0]
      return !!process.env.LOCALAPPDATA && !!native && samePath(path, join(native, 'codex.exe'))
    }
    return (
      samePath(path, join(homedir(), '.local', 'bin', 'codex')) &&
      isInside(join(realPath(homedir()), '.codex', 'packages', 'standalone'), realPath(path))
    )
  }

  /**
   * Its installer keeps every release in a folder of its own (`~/.codex/packages/standalone/releases`), changes only
   * the link `current`, and removes an old one only when nothing uses it, as seen on macOS on 2026-12-19. Only there:
   * it was not looked at on Linux, and on Windows a program that runs cannot be replaced.
   */
  updatesBesideRunning(): boolean {
    return process.platform === 'darwin'
  }

  detect() {
    return detectCli('codex', this.#chosen, WINDOWS_PLACES)
  }

  useCli(path: string | null): void {
    this.#chosen = path
  }

  /** The settings and instructions of a project that Codex follows in its folder, with its skills in `.agents`. */
  projectSettings(): string[] {
    return ['.codex/', '.agents/', 'AGENTS.md', 'AGENTS.override.md']
  }

  /** What would start programs later in the user's own Codex, in the folder of its first login (`CODEX_SETTINGS`). */
  userSettings(): string[] {
    return codexSettings({ home: null })
  }

  /**
   * What the user's own Codex takes orders through, outside the guard: the control socket of its app server, through
   * which `codex app-server proxy` starts threads in the user's Codex app, which is a link to the socket in
   * /tmp/codex-daemon-<uid> with the files of its shells, and the socket through which it talks to the editors. Codex
   * keeps that folder closed for its own commands too. `codex app-server` with stdio, as Vecdo starts it, uses none of
   * them (the source of Codex 0.174), only that folder for a copy of the shell, without which it starts the shell as
   * usual (#207b). And the folder of its daemon, with the socket of its updater and its locks, which `codex app-server`
   * uses only as that daemon (the source of Codex 0.179). And the sockets of the Codex app in /tmp: of its browser, which
   * it steers through them without a token, and of its own tools, like starting a thread (the review of #258).
   */
  userControl(): string[] {
    const home = codexHome({ home: null })
    const folders = ['app-server-control', 'app-server-daemon', 'ipc'].map((name) => join(home, name))
    return [...folders, ...inTemporary('codex-daemon-*', 'codex-browser-use*', 'codex-app-tools-*')]
  }

  moveSessions(from: Account, to: Account, sessionIds: string[]): void {
    for (const id of sessionIds) bringSession({ id, account: from }, to)
  }

  /**
   * The servers Codex has for the login, as it lists them itself, with those of its plugins. Those that belong to the
   * Codex app and work only with it are marked, like its browser and computer tools. Codex knows no servers of a project.
   */
  async mcpServers(account: Account): Promise<CliServer[]> {
    const [command = '', ...args] = this.#cli()
    const listed = await new Promise<string>((resolve) =>
      execFile(
        command,
        [...args, 'mcp', 'list', '--json'],
        { env: env(account), timeout: CHECK_TIMEOUT_MS, maxBuffer: 10_000_000 },
        (error, stdout) => resolve(error ? '[]' : String(stdout)),
      ),
    )
    let servers: unknown
    try {
      servers = JSON.parse(listed)
    } catch {
      return []
    }
    if (!Array.isArray(servers)) return []
    return servers.flatMap((entry: Json): CliServer[] => {
      const { name, enabled, transport: way } = entry ?? {}
      if (typeof name !== 'string' || name === HUB_NAME || enabled === false || !way) return []
      if (way.type === 'stdio' && typeof way.command === 'string') {
        const env = textsOf(way.env)
        const ownApp = 'CODEX_HOME' in env || /\/Codex[^/]*\.app\//.test(way.command)
        const words = Array.isArray(way.args) ? way.args.filter((arg: unknown) => typeof arg === 'string') : []
        return [{ name, command: [way.command, ...words], url: null, headers: {}, env, project: null, ownApp }]
      }
      if (way.type !== 'streamable_http' || typeof way.url !== 'string') return []
      // What Codex takes from the environment, this computer's environment has too.
      const headers = textsOf(way.http_headers)
      for (const [header, variable] of Object.entries(textsOf(way.env_http_headers))) {
        const value = process.env[variable]
        if (value) headers[header] = value
      }
      const token = typeof way.bearer_token_env_var === 'string' ? process.env[way.bearer_token_env_var] : undefined
      if (token) headers.Authorization = `Bearer ${token}`
      return [{ name, command: null, url: way.url, headers, env: {}, project: null }]
    })
  }

  /**
   * The threads Codex keeps for the login, as it lists them itself. Not those of agents it started, and not threads that
   * were never kept. Codex continues a thread by its id, so there is nothing to get ready for that.
   */
  async chats(account: Account): Promise<CliChat[]> {
    const server = new AppServer(this.#command(), homedir(), account)
    const timer = setTimeout(() => server.process.kill(), CHECK_TIMEOUT_MS)
    const listening = server.listen(() => {})
    try {
      await server.initialize()
      const threads: Json[] = []
      let cursor: string | null = null
      // Without the kinds Codex leaves out threads of "codex exec" and of other apps. A version that does not know one
      // of them refuses the question, and then its own choice has to do.
      let kinds: { sourceKinds?: string[] } = { sourceKinds: OWN_THREADS }
      do {
        const ask = { limit: 100, ...kinds, ...(cursor ? { cursor } : {}) }
        const page: Json = await server.call('thread/list', ask).catch((error) => {
          if (!kinds.sourceKinds) throw error
          kinds = {}
          return { data: [], nextCursor: cursor ?? '' }
        })
        threads.push(...(page.data ?? []))
        cursor = page.nextCursor ?? null
      } while (cursor !== null && threads.length < THREADS)
      return threads
        .filter((thread) => !thread.ephemeral && !thread.parentThreadId && typeof thread.cwd === 'string')
        .map((thread) => ({
          sessionId: thread.id,
          title: String(thread.name || thread.preview || 'Without a title')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, TITLE_LENGTH),
          cwd: thread.cwd,
          updatedAt: (thread.updatedAt ?? thread.createdAt ?? 0) * 1_000,
          file: typeof thread.path === 'string' ? thread.path : null,
        }))
    } finally {
      clearTimeout(timer)
      await server.process.finish(2_000)
      await listening
    }
  }

  #cli(): string[] {
    return this.#options.command ?? [findCli('codex', this.#chosen, WINDOWS_PLACES)]
  }

  #command(more: string[] = []): string[] {
    const settings = [
      'features.default_mode_request_user_input=true', // without it the agent has no tool to ask the user something
      'project_doc_fallback_filenames=["CLAUDE.md"]', // for projects without an AGENTS.md
      ...more,
    ]
    return [...this.#cli(), 'app-server', ...settings.flatMap((setting) => ['-c', setting])]
  }
}

/**
 * The hub asks the user itself before a tool that may change something, so Codex lets all its tools pass. The key comes
 * from the environment, because other programs can see the arguments.
 */
const hubSetting = (url: string) =>
  `mcp_servers.${HUB_NAME}={url=${JSON.stringify(url)}, bearer_token_env_var="${TOKEN_VARIABLE}", ` +
  `tool_timeout_sec=${TOOL_TIMEOUT_SECONDS}, default_tools_approval_mode="approve"}`

/**
 * A server that Codex connects to itself, like Figma, which lets only certain apps sign in. Codex asks before each of its
 * tools, and the adapter answers for those that only read and asks the user about the others.
 */
/**
 * Codex connected to a server it connects to itself, like Figma, or found that the login has to sign in to it. The
 * engine shows it, and tells agents of the logins that are not signed in.
 */
function heardSignIn({ name, status, failureReason }: Json, { direct, signedIn }: TurnInput): void {
  if (!signedIn || !direct.some((server) => server.name === name)) return
  if (status === 'ready') signedIn(name, true)
  else if (status === 'failed' && failureReason === 'reauthenticationRequired') signedIn(name, false)
}

/** What Codex says of the sign-in of a login to a server, in `mcp list --json`. The rest it cannot tell. */
const AUTH_STATUS: Record<string, boolean> = { o_auth: true, oauth: true, not_logged_in: false }

const directSetting = ({ name, url }: DirectServer) =>
  `mcp_servers.${name}={url=${JSON.stringify(url)}, default_tools_approval_mode="prompt"}`

/** The settings of the login, empty without any. They may be a link, but never a pipe, which would keep the engine waiting. */
const ownSettings = (account: Account): string =>
  readItself(join(codexHome(account), 'config.toml'), { follow: true })?.toString('utf8') ?? ''

/**
 * The agents that the agent of a chat starts work with the model and effort of the chat, as Codex does by itself. Only
 * settings of the login can name others for them: then those of the chat are said instead, which such a Codex knows.
 */
function agentsLikeTheChat({ account, model, effort }: TurnInput): string[] {
  const settings = ownSettings(account)
  const names = (key: string) => new RegExp(`^[^#\\n]*\\b${key}\\s*=`, 'm').test(settings)
  return [
    ...(names(DEFAULT_MODEL) ? [`agents.${DEFAULT_MODEL}=${JSON.stringify(model)}`] : []),
    ...(names(DEFAULT_EFFORT) && effort ? [`agents.${DEFAULT_EFFORT}=${JSON.stringify(effort)}`] : []),
  ]
}

const DEFAULT_MODEL = 'default_subagent_model'
const DEFAULT_EFFORT = 'default_subagent_reasoning_effort'

/**
 * Every account has to behave the same, so the servers in its own settings are switched off. The hub has the tools, and
 * Codex connects to the `direct` ones itself.
 */
function withoutOwnServers(account: Account, direct: DirectServer[]): string[] {
  const settings = ownSettings(account)
  const names = [...settings.matchAll(/^\s*\[mcp_servers\.([\w-]+)\]/gm)].flatMap(([, name]) => (name ? [name] : []))
  const own = new Set([HUB_NAME, ...direct.map(({ name }) => name)])
  return [...new Set(names)].filter((name) => !own.has(name)).map((name) => `mcp_servers.${name}.enabled=false`)
}

/**
 * Codex reads the skills of the user and of the repository itself, from the same folders as Vecdo. Those in the folder
 * of the account are switched off, because the other accounts do not have them, and so are those the user turned off.
 */
function withoutOwnSkills(account: Account, turnedOff: string[] = []): string[] {
  const files = globSync('*/SKILL.md', { cwd: join(codexHome(account), 'skills') })
    .filter((file) => !file.startsWith('.'))
    .map((file) => join(codexHome(account), 'skills', file))
  const all = [...files, ...turnedOff]
  if (all.length === 0) return []
  const off = all.map((path) => `{path=${JSON.stringify(path)}, enabled=false}`)
  return [`skills.config=[${off.join(', ')}]`]
}

async function* follow(
  start: () => AppServer,
  input: TurnInput,
  onThread: (thread: Thread) => void,
): AsyncGenerator<AgentEvent> {
  const sessionId = input.session ? bringSession(input.session, input.account) : null
  const server = start()
  // Codex reads skills from its own folders as well, and those of the user and of the repository.
  const own = [join(codexHome(input.account), 'skills'), join(codexHome(input.account), 'skills', '.system')]
  const parse = codexParser(input.cwd, skillRoots(input, [...own, join(homedir(), '.agents', 'skills')]))
  const tokens = new CodexTokens()
  /** What the conversation had cost before this run, as Codex estimates it. A new one has cost nothing. */
  let before: Promise<number | null> = Promise.resolve(sessionId ? null : 0)
  let threadId: string | null = null
  const events: AgentEvent[] = []
  let wake = () => {}
  const push = (more: AgentEvent[]) => {
    events.push(...more)
    wake()
  }
  let ended = false
  let thread: Thread | undefined
  server.onRequest = (message) => answerRequest(message, input, (text) => thread?.steer(text).catch(() => {}))
  server.onRefusal = (line) => input.log(line)
  const listening = server
    .listen((line, message) => {
      if (!message.method?.endsWith('/delta')) input.log(line) // the full text follows in one piece
      tokens.read(message)
      const said = codexLimitsIn(message)
      if (said.length > 0) input.limitsSaid?.(said)
      if (message.method === 'mcpServer/startupStatus/updated') heardSignIn(message.params ?? {}, input)
      const result = codexResult(message)
      if (result) input.ended?.(result.tool, result.ok, result.printed)
      if (thread?.handle(message) !== 'goes on') push(parse(message))
    })
    .finally(() => {
      ended = true
      wake()
    })

  const begin = async () => {
    await server.initialize()
    if (!(await server.account())) {
      // Without a login Codex would try again and again for half a minute.
      push([{ type: 'turn.failed', reason: 'auth', message: `${input.account.label} is not signed in to Codex` }])
      return
    }
    const options = {
      cwd: input.cwd,
      model: input.model,
      // Codex finds skills only in its own folders, so it hears where Vecdo's are.
      developerInstructions: input.instructions + builtinSkills(skillsOf(input.skills.builtin)),
      // The guard protects the files. Its sandbox and the one of Codex cannot be used together.
      sandbox: 'danger-full-access',
      // Codex asks us before commands. With the other policies it does not, when there is no sandbox of its own.
      approvalPolicy: 'untrusted',
    }
    const answer = sessionId
      ? await server.call('thread/resume', { threadId: sessionId, ...options })
      : await server.call('thread/start', options)
    if (input.session && !sessionId) push([{ type: 'notice', text: CONVERSATION_LOST }])
    thread = new Thread(server, answer.thread.id, input, (event) => push([event]))
    threadId = answer.thread.id
    if (sessionId) before = threadDollars(server, answer.thread.id)
    onThread(thread)
    const pictures = input.attachments.filter(({ mediaType }) => PICTURES.has(mediaType)).map(({ path }) => path)
    await thread.say(sessionId ? input.text : input.withoutConversation + input.text, pictures)
  }
  let problem: unknown
  begin().catch((error) => {
    problem = error
    server.process.kill()
  })

  for (;;) {
    const event = events.shift()
    if (event?.type === 'turn.finished' || event?.type === 'turn.failed') {
      // What this run used, while Codex still answers.
      const after = threadId ? await threadDollars(server, threadId) : null
      const start = await before
      const usd = after !== null && start !== null ? Math.max(0, after - start) : null
      if (tokens.any || usd !== null) yield { type: 'usage', tokens: tokens.used, usd }
      await server.process.finish()
      await listening
      yield event
      return
    }
    if (event) yield event
    else if (ended) throw problem ?? server.process.ended('Codex ended without a result')
    else await new Promise<void>((resolve) => (wake = resolve))
  }
}

/**
 * The tokens of the requests of a run. Codex says them for each request, `last`, and for the whole conversation, `total`,
 * of which only what was added counts, so that a request it says twice counts once. Its input includes what came from
 * the cache.
 */
export class CodexTokens {
  #used: Tokens = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }
  #total: Tokens | null = null

  read({ method, params }: Json): void {
    if (method !== 'thread/tokenUsage/updated') return
    const total = tokensIn(params?.tokenUsage?.total)
    const last = tokensIn(params?.tokenUsage?.last)
    const added = total && this.#total ? minus(total, this.#total) : last
    if (total) this.#total = total
    if (!added) return
    this.#used = {
      input: this.#used.input + added.input,
      cacheRead: this.#used.cacheRead + added.cacheRead,
      cacheWrite: this.#used.cacheWrite + added.cacheWrite,
      output: this.#used.output + added.output,
    }
  }

  get used(): Tokens {
    return { ...this.#used }
  }

  get any(): boolean {
    return this.#used.input + this.#used.cacheRead + this.#used.cacheWrite + this.#used.output > 0
  }
}

/** The tokens of one of Codex's counts, `null` when they are no numbers, like after a change of its format. */
function tokensIn(breakdown: Json): Tokens | null {
  const count = (value: unknown) => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : null)
  const input = count(breakdown?.inputTokens)
  const output = count(breakdown?.outputTokens)
  if (input === null || output === null) return null
  const cacheRead = Math.min(input, count(breakdown?.cachedInputTokens) ?? 0)
  const cacheWrite = Math.min(input - cacheRead, count(breakdown?.cacheWriteInputTokens) ?? 0)
  return { input: input - cacheRead - cacheWrite, cacheRead, cacheWrite, output }
}

const minus = (a: Tokens, b: Tokens): Tokens => ({
  input: Math.max(0, a.input - b.input),
  cacheRead: Math.max(0, a.cacheRead - b.cacheRead),
  cacheWrite: Math.max(0, a.cacheWrite - b.cacheWrite),
  output: Math.max(0, a.output - b.output),
})

/**
 * What the conversation has cost so far, as Codex estimates it, in US dollars: its own dollars when it knows them, else
 * its estimate. `null` when it does not say in time, like for a login whose billing it cannot read.
 */
async function threadDollars(server: AppServer, threadId: string): Promise<number | null> {
  const answer: Json = await Promise.race([
    server.call('account/usage/read', { threadId }).catch(() => null),
    new Promise((resolve) => setTimeout(resolve, USAGE_READ_MS).unref()).then(() => null),
  ])
  const usage = answer?.threadUsage
  const micros = usage?.nativeUsageUsdMicros ?? usage?.estimatedUsageUsdMicros
  return typeof micros === 'number' && Number.isFinite(micros) && micros >= 0 ? micros / 1_000_000 : null
}

/**
 * The turns of Codex that belong to one turn of ours. Codex can ask something and go on without the answer. When it has
 * nothing left to do before the answer comes, its turn ends, and the answer starts the next one.
 */
class Thread {
  readonly #server: AppServer
  readonly #id: string
  readonly #input: TurnInput
  readonly #tell: (event: AgentEvent) => void
  #started = false
  #turnId: string | null = null
  #openQuestions = 0
  /** Messages of the user that are on their way to Codex. */
  #adding = 0
  /** Our turn has ended, so a message would come too late. */
  #ended = false
  /** Our turn is being stopped, so it waits for no answer and no message any more. */
  #stopping = false

  constructor(server: AppServer, id: string, input: TurnInput, tell: (event: AgentEvent) => void) {
    this.#server = server
    this.#id = id
    this.#input = input
    this.#tell = tell
  }

  /** Follows what Codex reports. Says when the end of its turn is not the end of ours. */
  handle({ method, params }: Json): 'goes on' | undefined {
    if (method === 'turn/started') {
      // From now on this account has the newest version of the conversation.
      if (!this.#started) this.#tell({ type: 'session.started', nativeSessionId: this.#id })
      this.#started = true
      this.#turnId = params.turn.id
    }
    if (method === 'item/completed') for (const question of params.item.questions ?? []) this.#ask(question)
    if (method !== 'turn/completed') return undefined
    if (params.turn.id !== this.#turnId) return 'goes on' // an answer has already started the next one
    this.#turnId = null
    const waits = params.turn.status === 'completed' && (this.#openQuestions > 0 || this.#adding > 0)
    // It ended by itself while the stop was on its way, which has nothing to interrupt then.
    if (waits && this.#stopping) this.interrupt()
    this.#ended ||= !waits
    return waits ? 'goes on' : undefined
  }

  /** The id of the thread of Codex, which its questions about the thread name. */
  get id(): string {
    return this.#id
  }

  /** A message of the user while it works. Codex gets it in the turn that runs, or in a new one when that has ended. */
  add({ id, text }: { id: string; text: string }): boolean {
    if (this.#ended) return false
    this.#adding++
    const give = async () => {
      const inTime = await this.steer(text).then(
        () => true,
        () => false,
      )
      if (!inTime) await this.say(text)
      this.#tell({ type: 'message.read', id })
      this.#adding--
      this.#endIfDone(inTime)
    }
    give().catch(() => {
      this.#adding-- // the turn is being stopped, or Codex has ended, which is noticed elsewhere
    })
    return true
  }

  /** Codex used the message or the answer and ended before we heard that it has arrived. */
  #endIfDone(inTime: boolean): void {
    if (!inTime || this.#turnId || this.#openQuestions > 0 || this.#adding > 0 || this.#ended) return
    this.#ended = true
    this.#tell({ type: 'turn.finished' })
  }

  /** Gives the agent a message while it works. Fails when it has just ended. */
  async steer(text: string): Promise<void> {
    if (!this.#turnId) throw new Error('No turn is running')
    const input = [{ type: 'text', text }]
    await this.#server.call('turn/steer', { threadId: this.#id, expectedTurnId: this.#turnId, input })
  }

  /** `pictures`: files that Codex shows to the model itself. */
  async say(text: string, pictures: string[] = []): Promise<void> {
    const input = [{ type: 'text', text }, ...pictures.map((path) => ({ type: 'localImage', path }))]
    // Codex keeps an effort for the turns after it, so the default is sent when there is none.
    const { account, model } = this.#input
    const effort = this.#input.effort ?? account.info?.models.find((m) => m.id === model)?.defaultEffort
    await this.#server.call('turn/start', { threadId: this.#id, input, ...(effort ? { effort } : {}), summary: 'auto' })
  }

  interrupt(): void {
    this.#stopping = true
    if (this.#turnId) {
      this.#server.call('turn/interrupt', { threadId: this.#id, turnId: this.#turnId }).catch(() => {})
    } else {
      this.#ended = true
      this.#tell({ type: 'turn.failed', reason: 'other', message: 'Interrupted' })
    }
  }

  async #ask({ title, options }: { title: string; options?: string[] }): Promise<void> {
    this.#openQuestions++
    try {
      const choices = (options ?? []).map((label) => ({ label, description: null }))
      const answer = await this.#input.ask({ title, detail: null, options: choices, multiple: false }, true)
      const text = `The answer to your question "${title}": ${answer}`
      const inTime = await this.steer(text).then(
        () => true,
        () => false,
      )
      if (!inTime) await this.say(text)
      this.#openQuestions--
      this.#endIfDone(inTime)
    } catch {
      // The turn is being stopped, or Codex has ended. Both are noticed elsewhere.
    }
  }
}

/** Codex wants to run a command, change files, use a tool of a server it connects to itself, or ask the user something. */
async function answerRequest(
  { method, params }: Json,
  { ask, permit, direct, useTool }: TurnInput,
  steer: (text: string) => void,
): Promise<Json> {
  switch (method) {
    case 'mcpServer/elicitation/request': {
      // Codex asks before a tool of a server it connects to itself. Those that only read run, the others ask the user.
      // Nothing else a server asks for is answered here.
      const refused = { action: 'decline', content: null, _meta: null }
      const meta = params._meta ?? {}
      const server = String(params.serverName ?? '')
      const tool = String(meta.tool_name ?? '')
      const isOwn = meta.codex_approval_kind === 'mcp_tool_call' && direct.some(({ name }) => name === server)
      if (!isOwn || !tool) return refused
      const allowed: Permission = { allowed: true }
      const permission = onlyReads(tool) ? allowed : await useTool(server, tool, meta.tool_params ?? {})
      if (permission.allowed) return { action: 'accept', content: {}, _meta: null }
      steer(permission.message) // the answer itself has no place for the reason
      return refused
    }
    case 'item/fileChange/requestApproval':
      return { decision: 'accept' }
    case 'item/commandExecution/requestApproval': {
      // Codex gives a reason only sometimes, like when the command needs the network.
      const about = typeof params.reason === 'string' ? params.reason : null
      // Codex runs its commands in PowerShell on Windows.
      const shell = process.platform === 'win32' ? 'powershell' : 'sh'
      const tool = typeof params.itemId === 'string' ? params.itemId : undefined
      const permission = await permit(params.command ?? '', params.cwd ?? null, about, shell, tool)
      if (permission.allowed) return { decision: 'accept' }
      steer(permission.message) // the answer itself has no place for the reason
      return { decision: 'decline' }
    }
    case 'item/tool/requestUserInput': {
      const answers = params.questions.map(async (q: Json) => {
        const options = (q.options ?? []).map((o: Json) => ({ label: o.label, description: o.description ?? null }))
        return [q.id, { answers: [await ask({ title: q.question, detail: null, options, multiple: false }, true)] }]
      })
      return { answers: Object.fromEntries(await Promise.all(answers)) }
    }
  }
  throw new Error(`Not supported by this client: ${method}`)
}

/** `codex app-server` */
class AppServer extends RpcProcess {
  constructor(command: string[], cwd: string, account: Account, more: Record<string, string> = {}) {
    super(command, { cwd, env: { ...env(account), ...more } })
  }

  async initialize(): Promise<void> {
    await this.call('initialize', {
      clientInfo: { name: 'vecdo', title: 'Vecdo', version: '0.0.0' },
      capabilities: { experimentalApi: true }, // for the questions to the user
    })
    this.notify('initialized')
  }

  /** `null` when nobody is signed in. */
  async account(): Promise<Json> {
    return (await this.call('account/read', { refreshToken: false })).account
  }
}

/** Translates the answers about the login, the models and the limits. */
export function codexInfo(login: Json, models: Json, usage: Json): AccountInfo {
  const { primary, secondary } = usage?.rateLimits ?? {}
  return {
    signedIn: true,
    email: login.email ?? null,
    plan: login.planType ? login.planType[0].toUpperCase() + login.planType.slice(1) : null,
    models: models.data.map((m: Json) => ({
      ...{ id: m.model, name: m.displayName, isDefault: m.isDefault },
      efforts: efforts(m.supportedReasoningEfforts?.map((e: Json) => e.reasoningEffort)),
      defaultEffort: efforts([m.defaultReasoningEffort])[0] ?? null,
    })),
    // An API key has none. A login whose limits could not be read has some, which are not known.
    limitsAt: usage || login.type === 'apiKey' ? Date.now() : null,
    limits: [primary, secondary].filter(Boolean).map((w: Json) => ({
      period: periodOf(w.windowDurationMins),
      model: null,
      usedPercent: w.usedPercent,
      resetsAt: w.resetsAt ? w.resetsAt * 1_000 : null,
      minutes: w.windowDurationMins ?? null,
    })),
  }
}

/**
 * How full the limits are, which Codex says while an agent works (`account/rateLimits/updated`, 0.177.4). Only those of
 * every model: a limit of a model of its own has another id. What it leaves out says nothing.
 */
export function codexLimitsIn({ method, params }: Json): SaidLimit[] {
  const limits = method === 'account/rateLimits/updated' ? params?.rateLimits : null
  if (!limits || (limits.limitId != null && limits.limitId !== 'codex')) return []
  return [limits.primary, limits.secondary].flatMap((w: Json) =>
    typeof w?.usedPercent === 'number' && w.windowDurationMins && w.resetsAt
      ? [{ period: periodOf(w.windowDurationMins), usedPercent: w.usedPercent, resetsAt: w.resetsAt * 1_000 }]
      : [],
  )
}

function periodOf(minutes: number | null): LimitWindow['period'] {
  if (!minutes) return 'other'
  const days = minutes / 60 / 24
  return days <= 1 ? 'session' : days <= 7 ? 'week' : 'month'
}

/** Translates the notifications of `codex app-server`. */
export function codexParser(cwd: string, skillFolders: string[] = []): (message: Json) => AgentEvent[] {
  const blocks = new TextBlocks()
  /** Commands that only read the SKILL.md of skills, which show as those skills instead, and what they end. */
  const skillReads = new Map<string, { ends: boolean }>()
  /** The skills of this run so far. Codex reads a long SKILL.md in parts, which is one use of it. */
  const skillsUsed = new Set<string>()
  return ({ method, params }) => {
    switch (method) {
      case 'item/agentMessage/delta':
        return blocks.delta(params.delta)
      // A summary of what it thinks, in parts. What it thinks itself (`item/reasoning/textDelta`) is not for the chat.
      case 'item/reasoning/summaryPartAdded':
        return [{ type: 'thinking', text: '\n\n' }]
      case 'item/reasoning/summaryTextDelta':
        return params.delta ? [{ type: 'thinking', text: params.delta }] : []
      case 'item/started': {
        if (params.item.type === 'agentMessage') blocks.start()
        const tool = describeItem(params.item, cwd)
        if (!tool) return []
        // Codex has no tool for skills: it reads the SKILL.md of one, which the chat shows on a line of its own, ended by
        // the end of the command.
        const { id } = params.item
        const { skills, only } = skillsRead(params.item, skillFolders, cwd)
        const fresh = skills.filter((name) => !skillsUsed.has(name))
        for (const name of fresh) skillsUsed.add(name)
        const used = fresh.map((name): AgentEvent => ({ type: 'skill.used', id, name }))
        if (only) {
          skillReads.set(id, { ends: fresh.length > 0 })
          return used
        }
        return [...used, { type: 'tool.started', id, ...tool }]
      }
      case 'item/completed': {
        const read = skillReads.get(params.item.id)
        skillReads.delete(params.item.id)
        if (!describeItem(params.item, cwd) || read?.ends === false) return []
        return [{ type: 'tool.finished', id: params.item.id, ok: !['failed', 'declined'].includes(params.item.status) }]
      }
      case 'thread/tokenUsage/updated': {
        // "last" is the request that was just made, so it is what the window holds now. "total" counts every request.
        const { last, modelContextWindow } = params.tokenUsage ?? {}
        return contextUpdated(last?.totalTokens, modelContextWindow)
      }
      case 'turn/completed': {
        const { status, error } = params.turn
        if (status === 'completed') return [{ type: 'turn.finished' }]
        const message = error?.message ? withDetails(error.message, error.additionalDetails) : `Codex ended: ${status}`
        return [{ type: 'turn.failed', reason: failureReason(error), message }]
      }
    }
    return []
  }
}

/** The kinds of errors that Codex names (`codexErrorInfo`, 0.177.4), by whether trying again can help. */
const CODEX_FAILURES: Record<string, Extract<AgentEvent, { type: 'turn.failed' }>['reason']> = {
  usageLimitExceeded: 'limit',
  modelNotFound: 'model_unavailable',
  unauthorized: 'auth',
  // Trying again cannot fix these.
  contextWindowExceeded: 'invalid',
  badRequest: 'invalid',
  cyberPolicy: 'invalid',
  // The provider had an error of its own, which passes.
  internalServerError: 'overloaded',
  serverOverloaded: 'overloaded',
  // No connection, or a stream that was cut: Codex gave up after its own tries.
  httpConnectionFailed: 'network',
  responseStreamConnectionFailed: 'network',
  responseStreamDisconnected: 'network',
  responseTooManyFailedAttempts: 'network',
}

export function failureReason(error: Json): Extract<AgentEvent, { type: 'turn.failed' }>['reason'] {
  const info = error?.codexErrorInfo
  // Connection problems come as an object, like { httpConnectionFailed: { httpStatusCode: 401 } }.
  const [name, details] = info && typeof info === 'object' ? (Object.entries<Json>(info)[0] ?? []) : [info, null]
  // The status says more than the name: a connection that "failed" with 429 is a short limit, with 503 an overload.
  const byStatus = kindOfStatus(details?.httpStatusCode)
  if (byStatus) return byStatus
  if (typeof name === 'string' && CODEX_FAILURES[name]) return CODEX_FAILURES[name]
  return (typeof error?.message === 'string' && kindOf(error.message)) || 'other'
}

/**
 * The skills whose SKILL.md a command reads, as Codex itself parses it (`commandActions`, 0.174.0), and whether that is
 * all the command does. A skill in the workspace, which the agent may be writing, keeps its command in sight as well.
 */
function skillsRead(item: Json, folders: string[], cwd: string): { skills: string[]; only: boolean } {
  if (item.type !== 'commandExecution' || !Array.isArray(item.commandActions)) return { skills: [], only: false }
  const actions: Json[] = item.commandActions
  const where = item.cwd ?? cwd
  const of = (action: Json) =>
    action?.type === 'read' && typeof action.path === 'string' ? skillOfFile(action.path, folders, where) : null
  const skills = [...new Set(actions.map(of).filter((name): name is string => name !== null))]
  const outside = actions.every(
    (action) => typeof action?.path !== 'string' || !isInside(resolve(cwd), resolve(where, action.path)),
  )
  return { skills, only: skills.length > 0 && outside && actions.every((action) => of(action) !== null) }
}

/** How a command of Codex ended, with what it printed. One that was refused did not run. */
export function codexResult({ method, params }: Json): { tool: string; ok: boolean; printed: string } | null {
  const item = method === 'item/completed' ? params?.item : null
  if (item?.type !== 'commandExecution' || typeof item.id !== 'string' || item.status === 'declined') return null
  const ok = item.status !== 'failed' && (item.exitCode ?? 0) === 0
  return { tool: item.id, ok, printed: typeof item.aggregatedOutput === 'string' ? item.aggregatedOutput : '' }
}

/** Nothing for items that are not tools, like messages and reasoning. */
function describeItem(item: Json, cwd: string): { kind: ToolKind; title: string } | null {
  switch (item.type) {
    case 'commandExecution':
      return { kind: 'command', title: withoutWay(withoutShell(item.command), cwd) }
    case 'fileChange':
      return { kind: 'edit', title: item.changes.map((c: { path: string }) => relative(cwd, c.path)).join(', ') }
    case 'webSearch':
      return { kind: 'web', title: item.query }
    case 'mcpToolCall':
      return { kind: 'other', title: toolTitle(item.server, item.tool) }
  }
  return null
}

function env(account: Account): Record<string, string | undefined> {
  return cleanEnv(account.home ? { CODEX_HOME: account.home } : {})
}

function codexHome(account: Pick<Account, 'home'>): string {
  return account.home ?? join(homedir(), '.codex')
}

/**
 * The files of the first login of Codex, in its own folder: its tokens, and those of MCP servers when not in a keyring,
 * its settings with their copies, which hold the tokens and headers of the user's MCP servers, the variables that it
 * sets for itself (`.env`), and the state of its app, which holds tokens too (#258b).
 */
const defaultLogins = () =>
  [
    'auth.json',
    '.credentials.json',
    'config.toml*',
    '.env',
    '.codex-global-state.json*',
    '..codex-global-state.json*',
  ].map((name) => join(homedir(), '.codex', name))

/**
 * What would make Codex start programs or follow instructions later, outside the guard: its settings with their
 * servers, hooks and rules, the variables of its `.env`, which Codex sets for itself and for every program it starts,
 * like `PATH` or `NODE_OPTIONS`, its instructions, memories, skills and plugins, the parts of its app that start
 * programs, and the program itself, which it installs in this folder. The first login of a computer shares the folder
 * with the user's own Codex. Codex itself writes none of it during a turn.
 */
const CODEX_SETTINGS = [
  ...[
    'config.toml',
    'managed_config.toml',
    'requirements.toml',
    'hooks.json',
    '.env',
    'rules',
    'AGENTS.md',
    'AGENTS.override.md',
  ],
  ...['prompts', 'skills', 'plugins', 'memories', 'packages', 'node_repl', 'computer-use'],
  ...['browser', 'chrome-native-hosts*', 'app-server-daemon', 'code-review-plugin', 'vendor_imports'],
]

const codexSettings = (account: Pick<Account, 'home'>) => CODEX_SETTINGS.map((name) => join(codexHome(account), name))

/**
 * Codex keeps a conversation in one file below the folder of the account. When another account continues it, that
 * account gets a copy. Returns nothing when the file is gone, so that a new conversation starts.
 */
function bringSession({ id, account: from }: { id: string; account: Account }, to: Account): string | null {
  const find = (account: Account) => {
    const root = join(codexHome(account), 'sessions')
    const [file] = globSync(`*/*/*/rollout-*-${id}.jsonl`, { cwd: root })
    return file ? { root, file } : null
  }
  const source = find(from)
  if (!source) return null
  if (codexHome(from) !== codexHome(to)) {
    // Both folders are open to the agents of their accounts: only the file itself, never what a link in its place or on
    // the way leads to, like the key of the engine, never into what one leads to, and never waiting for a pipe.
    const [fromRoot, toRoot] = [codexHome(from), codexHome(to)]
    const copy = join(toRoot, 'sessions', source.file)
    mkdirSync(toRoot, { recursive: true, mode: 0o700 }) // the folder of the account, which Vecdo made
    if (!makeOwnFolder(dirname(copy), toRoot)) return null
    if (!copyOwn(join(source.root, source.file), copy, { limit: SESSION_LIMIT, fromRoot, toRoot })) return null
  }
  return id
}

/** The biggest conversation that another account takes over: one that big has never been. */
const SESSION_LIMIT = 1024 * 1024 * 1024
