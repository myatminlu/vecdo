import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  globSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, relative } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  type Account,
  type AccountInfo,
  type AgentEvent,
  type Effort,
  efforts,
  type Job,
  type LimitWindow,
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
  guardFor,
  type SkillSource,
  type TurnInput,
} from '../adapter.ts'
import { AgentProcess, cleanEnv, detectCli, findCli, runLogin } from '../agent-process.ts'
import { PICTURES } from '../attachments.ts'
import type { Guard } from '../guard.ts'
import { HUB_NAME, toolTitle } from '../hub.ts'
import { BACKGROUND } from '../instructions.ts'
import { copyOwn, makeOwnFolder } from '../own-files.ts'
import { inPowerShell, linkFolder, linkTargetOf, realPath, samePath } from '../platform.ts'
import type { Json } from '../rpc-process.ts'
import { withoutWay } from '../shell.ts'
import type { SkillFolders } from '../skills.ts'
import { onlyReads, readJson, serversOf } from './servers.ts'
import { TextBlocks } from './text.ts'

/** Code below names a running CLI `process`, so the system is known here. */
const ON_WINDOWS = process.platform === 'win32'

/**
 * Where Claude Code is on Windows besides PATH: the folder of its own installer, ~\.local\bin, which is searched anyway
 * and which it does not put in PATH, and the claude.exe of its package of npm.
 */
const WINDOWS_PLACES =
  process.platform === 'win32' && process.env.APPDATA
    ? [join(process.env.APPDATA, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin')]
    : []

interface Options {
  guard: Guard
  /** Where the conversations are kept, so that every account can continue them. */
  historyDir: string
  /** Where the folders are made that show the skills to Claude. */
  linkDir: string
  /**
   * An empty folder of the engine, in its data folder, where Claude Code starts for the check of a login and of the
   * sign-ins of servers, outside the guard. Claude Code runs the hooks and helpers of the settings of the project of the
   * folder it starts in, also in one it never trusted: in a folder that agents may write, like the temporary one, an
   * agent could put settings there that the next check runs as the user (H1, the review of 2026-12-11).
   */
  checkDir: string
  /** The CLI to start. Found automatically when empty. */
  command?: string[]
}

const QUESTION_TOOL = 'AskUserQuestion'
const STOP_GRACE_MS = 5_000
const CHECK_TIMEOUT_MS = 20_000
/** How long Claude may take to connect to the servers whose sign-in is asked about, and how often it is asked. */
const SIGN_IN_CHECK_MS = 30_000
const STATUS_EVERY_MS = 500
/** How often a running Claude is asked whether a server it connects to again is there, every `STATUS_EVERY_MS`. */
const RECONNECT_TRIES = 40
/** How long a question of ours to a running Claude may wait for its answer. */
const ASK_TIMEOUT_MS = 20_000
const TOKEN_VARIABLE = 'VECDO_HUB_TOKEN'
/** A tool of the hub can wait for the user. */
const TOOL_TIMEOUT_MS = 24 * 60 * 60_000

export class ClaudeAdapter implements AgentAdapter {
  readonly keyPattern = /^sk-ant-(?!admin)[\w-]+$/
  readonly #options: Options
  /** The program the user has chosen, `null` to look for it. */
  #chosen: string | null = null

  constructor(options: Options) {
    this.#options = options
  }

  run(input: TurnInput): AgentRun {
    let process: AgentProcess | undefined
    const inbox = new Inbox()
    const start = () => {
      const history = shareHistory(this.#options.historyDir, input)
      const sessionId = input.session?.id ?? randomUUID()
      const known = existsSync(join(history, `${sessionId}.jsonl`))
      const command = [
        ...this.#command(),
        '-p',
        ...[
          '--input-format',
          'stream-json',
          '--output-format',
          'stream-json',
          '--verbose',
          '--include-partial-messages',
        ],
        ...['--model', input.model],
        // Ultracode is a setting of the session in Claude Code, and its agents work at extra high.
        ...(input.effort ? ['--effort', input.effort === 'ultracode' ? 'xhigh' : input.effort] : []),
        ...[known ? '--resume' : '--session-id', sessionId],
        // The guard protects the files, so everything is allowed. Only commands come to us first, even when the
        // project or the account allows them.
        ...['--permission-mode', 'bypassPermissions', '--permission-prompt-tool', 'stdio'],
        ...[
          '--settings',
          JSON.stringify({
            ...{ ...SAFE, ...UNSIGNED, ...keySetting(input.key?.command) },
            ...(input.effort === 'ultracode' ? { ultracode: true } : {}),
            // Also the tools of the servers it connects to itself, which the hub cannot ask about. PowerShell is the tool
            // for commands on Windows.
            permissions: { ask: ['Bash', 'PowerShell', ...input.direct.map(({ name }) => `mcp__${name}`)] },
          }),
        ],
        // A second net. The engine counts what all tasks spend and stops them earlier.
        ...(input.key ? ['--max-budget-usd', String(input.key.left)] : []),
        // Only Claude Code wakes an agent when a command of its own ends in the background, so only it is told about it.
        ...['--append-system-prompt', input.readOnly ? input.instructions : `${input.instructions}\n\n${BACKGROUND}`],
        // Every account has to behave the same, so its own settings, skills and servers are left out. The hub and the
        // skills of Vecdo take their place.
        ...['--setting-sources', 'project', '--strict-mcp-config'],
        // Git Bash does not run in the guard of Windows: there its commands go through the PowerShell tool.
        ...(ON_WINDOWS && (!input.unguarded || input.readOnly) ? ['--disallowedTools', 'Bash'] : []),
        ...(input.hub || input.direct.length > 0 ? ['--mcp-config', JSON.stringify(mcpConfig(input))] : []),
        ...showSkills(this.#options.linkDir, input.skills).flatMap((folder) => ['--add-dir', folder]),
      ]
      const writable = [...(input.readOnly ? [] : [input.cwd]), ...input.writable, history, claudeHome(input.account)]
      // The default login also has files next to its folder, and Claude replaces them all the time.
      if (!input.account.home) writable.push(join(homedir(), '.claude.json*'))
      const hub = input.hub ? { [TOKEN_VARIABLE]: input.hub.token, MCP_TOOL_TIMEOUT: String(TOOL_TIMEOUT_MS) } : {}
      process = new AgentProcess(
        guardFor(this.#options.guard, input)(command, writable, claudeSettings(input.account)),
        {
          cwd: input.cwd,
          env: { ...env(input.account), ...hub },
        },
      )
      // A conversation also counts what it has cost before, so the cost of this run starts from there.
      if (input.key || known) process.send(COST_SO_FAR)
      // With an id the CLI says what becomes of a message. So it shows early whether it does that, and the run waits while
      // the message is in its queue.
      const text = known ? input.text : input.withoutConversation + input.text
      const opening = randomUUID()
      inbox.sent(opening, null)
      process.send(userMessage(opening, withPictures(text, input.attachments)))
      return { process, isLost: input.session !== null && !known, fresh: !known }
    }
    return {
      events: (async function* () {
        try {
          yield* follow(start, input, inbox)
        } finally {
          inbox.closed = true
        }
      })(),
      stop() {
        // What waits in the queue of the CLI goes to the next turn instead.
        const request = { subtype: 'interrupt', cancel_queued: true }
        process?.send({ type: 'control_request', request_id: randomUUID(), request })
        setTimeout(() => process?.kill(), STOP_GRACE_MS).unref()
      },
      say({ id, text }) {
        if (!process || inbox.closed) return false
        // Claude takes it in after the tool that runs now, or answers it in another round after this one. Its own id,
        // because a message that a run before did not take in is given again.
        const uuid = randomUUID()
        inbox.sent(uuid, id)
        process.send(userMessage(uuid, text))
        return true
      },
      async reconnect(server) {
        const running = process
        if (!running || inbox.closed) return false
        await inbox.ask(running, { subtype: 'mcp_reconnect', serverName: server })
        for (let tries = 0; tries < RECONNECT_TRIES; tries++) {
          const status = await inbox.ask(running, { subtype: 'mcp_status' })
          if (!status) return false // an older CLI, which does not know the question
          const said = signInsIn(status.mcpServers)[server]
          if (said !== undefined) return said === true
          await sleep(STATUS_EVERY_MS)
        }
        return false
      },
    }
  }

  async check(account: Account, keyCommand: string | null): Promise<AccountInfo> {
    const command = [
      ...this.#command(),
      '-p',
      ...['--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'],
      ...['--no-session-persistence', '--setting-sources', 'project', '--strict-mcp-config'],
      ...['--settings', JSON.stringify({ ...SAFE, ...CHECKING, ...keySetting(keyCommand) })],
    ]
    const process = new AgentProcess(command, { cwd: this.#checkFolder(), env: env(account) })
    const timer = setTimeout(() => process.kill(), CHECK_TIMEOUT_MS)
    // biome-ignore lint/suspicious/noExplicitAny: the format belongs to the CLI and changes between versions
    const answers = new Map<string, any>()
    const questions = ['initialize', 'get_usage', 'get_settings']
    for (const subtype of questions)
      process.send({ type: 'control_request', request_id: subtype, request: { subtype } })
    for await (const line of process.lines) {
      if (!line.startsWith('{')) continue
      const message = JSON.parse(line)
      if (message.type !== 'control_response') continue
      answers.set(message.response.request_id, message.response.response)
      if (answers.size === questions.length) await process.finish(2_000)
    }
    clearTimeout(timer)
    if (!answers.get('initialize')) throw new Error(process.stderr.trim() || 'Claude did not answer')
    return claudeInfo(answers.get('initialize'), answers.get('get_usage'), answers.get('get_settings'))
  }

  async login(account: Account): Promise<void> {
    await runLogin([...this.#command(), 'auth', 'login'], env(account))
  }

  /**
   * Claude's own sign-in to a server it connects to itself, like Figma, which keeps the token in Claude's keychain, where
   * Vecdo never sees it. Claude signs in only to a server of its settings, so it is added there first when it is missing,
   * which the first login of a computer often has already.
   */
  async mcpLogin(account: Account, { name, url }: DirectServer, signal?: AbortSignal): Promise<void> {
    const [cli = '', ...first] = this.#command()
    // In the folder of the checks, not in the one the engine happens to run in (H3, the review of 2026-12-11).
    const options = { cwd: this.#checkFolder(), env: env(account), timeout: CHECK_TIMEOUT_MS }
    const run = (args: string[]) =>
      new Promise<boolean>((resolve) => execFile(cli, [...first, ...args], options, (error) => resolve(!error)))
    if (!(await run(['mcp', 'get', name])))
      await run(['mcp', 'add', '--scope', 'user', '--transport', 'http', name, url])
    await runLogin([...this.#command(), 'mcp', 'login', name], env(account), signal)
  }

  /**
   * Whether the login is signed in to servers that Claude connects to itself, as Claude says of them when it connects
   * with the settings of a turn. Nothing is sent to a model.
   */
  async mcpSignedIn(account: Account, servers: DirectServer[]): Promise<Record<string, boolean | null>> {
    const config = mcpConfig({ hub: null, direct: servers })
    const command = [
      ...this.#command(),
      '-p',
      ...['--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'],
      ...['--no-session-persistence', '--setting-sources', 'project', '--strict-mcp-config'],
      ...['--settings', JSON.stringify({ ...SAFE, ...CHECKING }), '--mcp-config', JSON.stringify(config)],
    ]
    const process = new AgentProcess(command, { cwd: this.#checkFolder(), env: env(account) })
    const timer = setTimeout(() => process.kill(), SIGN_IN_CHECK_MS)
    const ask = () =>
      process.send({ type: 'control_request', request_id: 'mcp_status', request: { subtype: 'mcp_status' } })
    const said: Record<string, boolean | null> = Object.fromEntries(servers.map(({ name }) => [name, null]))
    ask()
    try {
      for await (const line of process.lines) {
        if (!line.startsWith('{"type":"control_response"')) continue
        const statuses = signInsIn(JSON.parse(line).response?.response?.mcpServers)
        Object.assign(said, statuses)
        // Each server says "pending" while it connects.
        if (servers.every(({ name }) => statuses[name] !== undefined)) break
        await sleep(STATUS_EVERY_MS)
        ask()
      }
    } finally {
      clearTimeout(timer)
      process.kill()
    }
    return said
  }

  /**
   * The folder where Claude Code starts outside the guard (`checkDir`), as the engine made it, never through a link, and
   * without settings of a project in it, whose helpers, like apiKeyHelper, Claude Code would run there. Neither the engine
   * nor anything in the guard puts any there (`keepData`).
   */
  #checkFolder(): string {
    const folder = this.#options.checkDir
    if (!makeOwnFolder(folder, dirname(folder), { heal: true })) throw new Error(`${folder} could not be made`)
    const settings = join(folder, '.claude')
    if (lstatSync(settings, { throwIfNoEntry: false })) {
      throw new Error(`${settings} is there, but Vecdo never puts settings there. Remove it, then check again.`)
    }
    return folder
  }

  /** The skills of the login, and those of the plugins the user has turned on, each in the version that is installed. */
  skillFolders(account: Account): SkillSource[] {
    const home = claudeHome(account)
    const on = readJson(join(home, 'settings.json'))?.enabledPlugins
    const installed = readJson(join(home, 'plugins', 'installed_plugins.json'))?.plugins
    const plugins = Object.entries(on && typeof on === 'object' ? on : {}).flatMap(([id, enabled]) => {
      // biome-ignore lint/suspicious/noExplicitAny: the format belongs to the CLI and changes between versions
      const versions: any = installed && typeof installed === 'object' ? (installed as any)[id] : null
      const path = Array.isArray(versions) ? versions.at(-1)?.installPath : null
      if (enabled !== true || typeof path !== 'string') return []
      return [{ folder: join(path, 'skills'), from: `the ${id.split('@')[0]} plugin of Claude Code` }]
    })
    return [{ folder: join(home, 'skills'), from: 'Claude Code' }, ...plugins]
  }

  /** Anthropic's own installer, which puts claude.exe in ~\\.local\\bin and keeps it up to date, on Windows. Elsewhere its page says how. */
  installer() {
    return process.platform === 'win32' ? inPowerShell('irm https://claude.ai/install.ps1 | iex') : null
  }

  detect() {
    return detectCli('claude', this.#chosen, WINDOWS_PLACES)
  }

  useCli(path: string | null): void {
    this.#chosen = path
  }

  /** What would start programs later in the user's own Claude Code, in the folder of its first login (`CLAUDE_SETTINGS`). */
  userSettings(): string[] {
    return claudeSettings({ home: null })
  }

  /** The conversations in the folder of the login. Each is a file of its own, below a name made from its folder. */
  async chats(account: Account): Promise<CliChat[]> {
    const root = join(claudeHome(account), 'projects')
    if (!existsSync(root)) return []
    // Only the top: agents that Claude starts itself keep theirs in folders below.
    const files = globSync('*/*.jsonl', { cwd: root }).filter((file) => !basename(file).startsWith('agent-'))
    return files.flatMap((file) => {
      const path = join(root, file)
      const about = readStart(path)
      if (!about.cwd || about.isSidechain) return []
      const title = about.title || 'Without a title'
      const chat = { sessionId: basename(file, '.jsonl'), title, cwd: about.cwd, updatedAt: statSync(path).mtimeMs }
      return [{ ...chat, file: path }]
    })
  }

  /**
   * The servers in the settings of the login: for all projects, for a project, in its `.mcp.json`, and of the plugins
   * that are switched on. Only the parts about servers are read.
   */
  async mcpServers(account: Account, projects: string[]): Promise<CliServer[]> {
    const home = claudeHome(account)
    const settings = readJson(account.home ? join(account.home, '.claude.json') : join(homedir(), '.claude.json'))
    // Claude names a project by the folder it was started in, which may be a link to the one Vecdo knows.
    const byProject = Object.entries((settings?.projects ?? {}) as Record<string, { mcpServers?: unknown } | undefined>)
    const ofProject = (project: string) =>
      byProject
        .filter(([folder]) => realFolder(folder) === realFolder(project))
        .flatMap(([, entry]) => serversOf(entry?.mcpServers, project))
    return [
      ...serversOf(settings?.mcpServers, null),
      ...projects.flatMap((project) => [
        ...ofProject(project),
        ...serversOf(readJson(join(project, '.mcp.json'))?.mcpServers, project),
      ]),
      ...pluginServers(home),
    ].filter(({ name }) => name !== HUB_NAME)
  }

  /** Claude finds a conversation below the name of the folder it works in, which is shared by all accounts. */
  adopt(chat: CliChat, cwd: string): void {
    if (!chat.file) throw new Error('This conversation has no file')
    const root = this.#options.historyDir
    const shared = join(root, 'claude', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
    // Agents may write both folders: only the file itself, never what a link in its place leads to, like the key of the
    // engine, never into what one leads to, and never waiting for a pipe.
    mkdirSync(root, { recursive: true, mode: 0o700 })
    if (!makeOwnFolder(shared, root, { heal: true })) throw new Error(`${shared} could not be made`)
    const copy = join(shared, `${chat.sessionId}.jsonl`)
    if (!copyOwn(chat.file, copy, { limit: 1024 * 1024 * 1024, toRoot: root })) {
      throw new Error('This conversation is no file of its own any more')
    }
  }

  #command(): string[] {
    return this.#options.command ?? [findCli('claude', this.#chosen, WINDOWS_PLACES)]
  }
}

const COST_SO_FAR = { type: 'control_request', request_id: 'cost', request: { subtype: 'get_usage' } }

/** The start of a conversation is enough for its folder and title, and the files can be large. */
const START_BYTES = 128 * 1024
const TITLE_LENGTH = 100

/** The folder, the title and whether it belongs to an agent that Claude started, from the start of a conversation. */
function readStart(file: string): { cwd: string | null; title: string; isSidechain: boolean } {
  const buffer = Buffer.alloc(START_BYTES)
  // Never waiting for a pipe in its place, which an agent of the login may have put there.
  const handle = openSync(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0))
  let length = 0
  try {
    if (fstatSync(handle).isFile()) length = readSync(handle, buffer, 0, START_BYTES, 0)
  } finally {
    closeSync(handle)
  }
  let cwd: string | null = null
  let isSidechain = false
  let title = ''
  let asked = ''
  // The last line may be cut.
  for (const line of buffer.subarray(0, length).toString().split('\n').slice(0, -1)) {
    // biome-ignore lint/suspicious/noExplicitAny: the format belongs to the CLI and changes between versions
    let entry: any
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    if (typeof entry.cwd === 'string' && !cwd) {
      cwd = entry.cwd
      isSidechain = entry.isSidechain === true
    }
    if (entry.type === 'ai-title' && typeof entry.aiTitle === 'string') title ||= entry.aiTitle
    if (entry.type === 'summary' && typeof entry.summary === 'string') title ||= entry.summary
    if (entry.type === 'user' && !asked && !entry.isMeta) asked = textOf(entry.message?.content)
  }
  return { cwd, isSidechain, title: oneLine(title || asked).slice(0, TITLE_LENGTH) }
}

/** What the user wrote, without what Claude adds itself, like commands in angle brackets. */
function textOf(content: unknown): string {
  const parts = typeof content === 'string' ? [content] : Array.isArray(content) ? content : []
  const text = parts
    .map((part) => (typeof part === 'string' ? part : part?.type === 'text' ? String(part.text ?? '') : ''))
    .join(' ')
  return text.trim().startsWith('<') ? '' : text
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/**
 * The settings of a repository could send the login or the key to another server. These win over them. Other
 * settings of the repository still count, so only trusted repositories belong in Vecdo, as in Claude Code itself.
 */
const SAFE = { env: { ANTHROPIC_BASE_URL: 'https://api.anthropic.com' } }

/**
 * A check runs no hooks and no status line of other settings. That is all this does: their helpers, like apiKeyHelper or
 * awsAuthRefresh, would still run. Settings of agents stay out of a check through its folder (`checkDir`), the only one
 * from which it takes the settings of a project, in the data folder of the engine, where nothing in the guard may write
 * (`keepData`), and which the engine refuses with settings in it (the review of 2026-12-11).
 */
const CHECKING = { disableAllHooks: true }

/**
 * Commits and pull requests are the user's, under their own git name: without the trailer and the line of Claude Code.
 * `includeCoAuthoredBy` for versions before `attribution`.
 */
const UNSIGNED = { attribution: { commit: '', pr: '', sessionUrl: false }, includeCoAuthoredBy: false }

/** The key comes from the environment, because other programs can see the arguments. */
/** The hub, and the servers that Claude connects to itself, like Figma, which lets only certain apps sign in. */
const mcpConfig = ({ hub, direct }: Pick<TurnInput, 'hub' | 'direct'>) => ({
  mcpServers: {
    ...(hub
      ? { [HUB_NAME]: { type: 'http', url: hub.url, headers: { Authorization: `Bearer \${${TOKEN_VARIABLE}}` } } }
      : {}),
    ...Object.fromEntries(direct.map(({ name, url }) => [name, { type: 'http', url }])),
  },
})

/**
 * With only the project settings, Claude reads skills from `.claude/skills` of the repository and of every `--add-dir`
 * folder. Each folder of skills gets a folder of ours with such a link in it.
 */
function showSkills(linkDir: string, { builtin, user, project }: SkillFolders): string[] {
  return [builtin, user, project].flatMap((skills) => {
    if (!skills) return []
    const folder = join(linkDir, createHash('sha256').update(skills).digest('hex').slice(0, 16))
    const link = join(folder, '.claude', 'skills')
    mkdirSync(dirname(link), { recursive: true, mode: 0o700 })
    const there = lstatSync(link, { throwIfNoEntry: false })
    if (there?.isSymbolicLink() && samePath(linkTargetOf(link), skills)) return [folder]
    if (there) rmSync(link, { recursive: true, force: true })
    try {
      linkFolder(skills, link)
    } catch (error) {
      if ((error as { code?: string }).code !== 'EEXIST') throw error // another turn was faster
    }
    return [folder]
  })
}

/** The largest picture that goes to the model itself. A larger one it reads from its file. */
const PICTURE_BYTES = 5 * 1024 * 1024

/** The words, and the pictures of the message for the model itself. Their files are named in the words as well. */
function withPictures(text: string, files: TurnInput['attachments']): string | object[] {
  const pictures = files.filter(({ mediaType, size }) => PICTURES.has(mediaType) && size <= PICTURE_BYTES)
  if (pictures.length === 0) return text
  return [
    ...pictures.map(({ path, mediaType }) => ({
      type: 'image',
      source: { type: 'base64', media_type: mediaType, data: readFileSync(path).toString('base64') },
    })),
    { type: 'text', text },
  ]
}

const userMessage = (uuid: string, content: string | object[]) => ({
  type: 'user',
  uuid,
  session_id: '',
  parent_tool_use_id: null,
  message: { role: 'user', content },
})

/**
 * The messages of a run in the queue of the CLI. It takes the user's messages that come while Claude works in at its
 * next step, and answers those that came too late for that in another round of the same process. The message that starts
 * the run can wait in the queue too: a conversation that goes on first reports the commands that the run before left
 * running in the background, in a round of its own without the message (seen with 2.1.339). The CLI says what becomes of
 * each message with `command_lifecycle`.
 */
export class Inbox {
  /** After the end, a message would come too late. */
  closed = false
  /** Our own questions to the CLI that wait for its answer, by their id. */
  readonly #asked = new Map<string, (response: Json | null) => void>()

  /** Asks the running CLI something, like the status of its servers. `null` when it does not answer in time. */
  ask(process: AgentProcess, request: Json): Promise<Json | null> {
    const id = randomUUID()
    return new Promise((resolve) => {
      this.#asked.set(id, resolve)
      process.send({ type: 'control_request', request_id: id, request })
      setTimeout(() => {
        if (this.#asked.delete(id)) resolve(null)
      }, ASK_TIMEOUT_MS).unref()
    })
  }

  /** The answer of the CLI to one of our questions, from one of its lines. Whether the line was one. */
  answered(line: string): boolean {
    if (!line.startsWith('{"type":"control_response"') || this.#asked.size === 0) return false
    const { response } = JSON.parse(line)
    const resolve = this.#asked.get(response?.request_id)
    if (!resolve) return false
    this.#asked.delete(response.request_id)
    resolve(response.subtype === 'error' ? null : (response.response ?? {}))
    return true
  }
  /** Older versions of the CLI say nothing about the queue. */
  #reports = false
  /** The id that the CLI knows a message by, and ours. `null` for the message that starts the run. */
  readonly #waiting = new Map<string, string | null>()

  sent(uuid: string, id: string | null): void {
    this.#waiting.set(uuid, id)
  }

  /** The id of a message of the user that the CLI has taken in, from one of its lines. */
  read(line: string): string | null {
    if (!line.includes('"command_lifecycle"')) return null
    // biome-ignore lint/suspicious/noExplicitAny: the format belongs to the CLI and changes between versions
    let frame: any
    try {
      frame = JSON.parse(line)
    } catch {
      return null
    }
    if (frame.type !== 'command_lifecycle' || typeof frame.command_uuid !== 'string') return null
    this.#reports = true
    if (!this.#waiting.has(frame.command_uuid) || frame.state === 'queued') return null
    const id = this.#waiting.get(frame.command_uuid) ?? null
    this.#waiting.delete(frame.command_uuid)
    // Also "cancelled", "discarded" and "refused": then it never got it, and the engine gives it after the run.
    return frame.state === 'started' || frame.state === 'completed' ? id : null
  }

  /** Whether the CLI still answers a message after the end of this round. */
  get pending(): boolean {
    return this.#reports && this.#waiting.size > 0
  }
}

/**
 * The commands that the agent runs in the background, which the CLI lists with `background_tasks_changed` whenever they
 * change: a long render, a build, or a watcher that ends when the user has done something outside Vecdo. Like Claude Code
 * itself, a run that may wait does not end with the answer while one of them runs: the CLI wakes the agent when one ends,
 * in another round of the same process. Ending the process would stop them.
 */
export class Background {
  readonly #mayWait: boolean
  #jobs: Job[] = []
  #waiting = false
  #shown = false

  constructor(mayWait: boolean) {
    this.#mayWait = mayWait
  }

  /** What a line of the CLI says about them: their list, or that the agent works again after it waited. */
  read(line: string): AgentEvent[] {
    if (line.includes('"background_tasks_changed"')) {
      // biome-ignore lint/suspicious/noExplicitAny: the format belongs to the CLI and changes between versions
      let message: any
      try {
        message = JSON.parse(line)
      } catch {
        return []
      }
      if (message.type !== 'system' || !Array.isArray(message.tasks)) return []
      // biome-ignore lint/suspicious/noExplicitAny: see above
      this.#jobs = message.tasks.map((task: any) => ({
        id: String(task.task_id ?? ''),
        title: String(task.description || 'A command in the background'),
        since: Number.isSafeInteger(task.start_time) ? task.start_time : Date.now(),
      }))
      // When the last one has ended, the CLI wakes the agent at once.
      if (this.#jobs.length === 0) this.#waiting = false
      return [this.#event()]
    }
    // A new round: one of them ended, or the user wrote something.
    if (this.#waiting && (line.startsWith('{"type":"stream_event"') || line.startsWith('{"type":"assistant"'))) {
      this.#waiting = false
      return [this.#event()]
    }
    return []
  }

  /** Whether the run goes on after an answer, because the agent goes on when one of them ends. */
  get waits(): boolean {
    return this.#mayWait && this.#jobs.length > 0
  }

  /** The agent has ended its answer, and the run waits for them. */
  waiting(): AgentEvent {
    this.#waiting = true
    return this.#event()
  }

  /** At the end of the run, which also ends them: that nothing runs any more, when something was shown. */
  ended(): AgentEvent[] {
    if (!this.#shown || (this.#jobs.length === 0 && !this.#waiting)) return []
    this.#jobs = []
    this.#waiting = false
    return [this.#event()]
  }

  #event(): AgentEvent {
    this.#shown = true
    return { type: 'jobs', jobs: [...this.#jobs], waiting: this.#waiting }
  }
}

/** The CLI runs the command itself, so the key is not in the environment of what the agent starts. */
const keySetting = (command?: string | null) => (command ? { apiKeyHelper: command } : {})

/**
 * What Claude says when it starts about the servers it connects to itself: whether the login is signed in to them. The
 * engine shows it, and tells agents of the logins that are not.
 */
function heardSignIns(line: string, { direct, signedIn }: TurnInput): void {
  if (!signedIn || direct.length === 0) return
  let message: Json
  try {
    message = JSON.parse(line)
  } catch {
    return // not part of the protocol, which the parser leaves out too
  }
  if (message?.subtype !== 'init') return
  for (const [name, said] of Object.entries(signInsIn(message.mcp_servers))) {
    if (said !== null && direct.some((server) => server.name === name)) signedIn(name, said)
  }
}

/**
 * The servers of `mcp_status` or of the start of a session that have connected, or found that they need a sign-in:
 * `true` when connected, `false` when the login is not signed in, `null` when it failed otherwise. Those still
 * connecting are left out.
 */
export function signInsIn(rows: unknown): Record<string, boolean | null> {
  if (!Array.isArray(rows)) return {}
  const said: Record<string, boolean | null> = {}
  for (const row of rows) {
    if (!row || typeof row.name !== 'string') continue
    if (row.status === 'connected') said[row.name] = true
    else if (row.status === 'needs-auth') said[row.name] = false
    else if (row.status === 'failed') said[row.name] = null
  }
  return said
}

async function* follow(
  start: () => { process: AgentProcess; isLost: boolean; fresh: boolean },
  input: TurnInput,
  inbox: Inbox,
): AsyncGenerator<AgentEvent> {
  const { process, isLost, fresh } = start()
  if (isLost) yield { type: 'notice', text: CONVERSATION_LOST }
  const parse = claudeParser(input.cwd)
  const costs = input.key && new CostMeter()
  const usage = new UsageMeter(fresh)
  // A reviewer or the Decider only looks: what it left running ends with it.
  const background = new Background(!input.readOnly)
  for await (const line of process.lines) {
    if (!line.includes('"type":"stream_event"')) input.log(line) // the full text follows in one piece
    if (line.startsWith('{"type":"system"')) heardSignIns(line, input)
    if (inbox.answered(line)) continue
    const request = requestIn(line)
    if (request) {
      answerRequest(request, input).then(
        (response) => process.send({ type: 'control_response', response }),
        () => {}, // the turn is being stopped, Claude hears that in another way
      )
      continue
    }
    yield* usage.read(line)
    if (costs) {
      yield* costs.read(line)
      // After every answer of the model that used a tool.
      if (line.startsWith('{"type":"user"')) process.send(COST_SO_FAR)
      if (isRefusedKey(line)) {
        process.kill()
        yield { type: 'turn.failed', reason: 'auth', message: `The API key "${input.account.label}" was not accepted` }
        return
      }
    }
    const taken = inbox.read(line)
    if (taken) {
      yield { type: 'message.read', id: taken }
      continue
    }
    yield* background.read(line)
    for (const event of parse(line)) {
      // Another round answers what came at the end, or the message of the run after the CLI reported what was left.
      if (event.type === 'turn.finished' && inbox.pending) continue
      // The CLI wakes the agent when one of them ends, in another round of the same process.
      if (event.type === 'turn.finished' && background.waits) {
        yield background.waiting()
        continue
      }
      if (event.type === 'turn.finished' || event.type === 'turn.failed') {
        inbox.closed = true
        yield* background.ended()
        // The conversation has to be completely on disk before another turn can continue it.
        await process.finish()
        yield event
        return
      }
      yield event
    }
  }
  throw new Error(process.stderr.trim() || 'Claude ended without a result')
}

/** Turns the running total of the CLI into what was added each time. */
class CostMeter {
  #total: number | null = null

  read(line: string): AgentEvent[] {
    if (!line.includes('"total_cost_usd"')) return []
    const message = JSON.parse(line)
    const total =
      message.type === 'result' ? message.total_cost_usd : message.response?.response?.session?.total_cost_usd
    if (typeof total !== 'number') return []
    const usd = this.#total === null ? 0 : total - this.#total
    this.#total = total
    return usd > 0 ? [{ type: 'cost', usd }] : []
  }
}

/**
 * What each answer of the CLI used: the tokens of its round, and the cost at API prices that the CLI estimates. The CLI
 * keeps that cost for the whole conversation, also over earlier runs, so only what was added since the start of this
 * run, or since its last answer, counts. Without the start, when the CLI did not say what a continued conversation had
 * cost before, the cost is not known.
 */
export class UsageMeter {
  #total: number | null

  /** `fresh`: a new conversation, which has cost nothing yet. */
  constructor(fresh: boolean) {
    this.#total = fresh ? 0 : null
  }

  read(line: string): AgentEvent[] {
    if (!line.includes('"total_cost_usd"')) return []
    const message = JSON.parse(line)
    if (message.type !== 'result') {
      // The answer to "get_usage": what the conversation had cost when this run started.
      const before = message.response?.response?.session?.total_cost_usd
      if (this.#total === null && typeof before === 'number') this.#total = before
      return []
    }
    const total = typeof message.total_cost_usd === 'number' ? message.total_cost_usd : null
    const usd = total !== null && this.#total !== null ? Math.max(0, total - this.#total) : null
    if (total !== null) this.#total = total
    // biome-ignore lint/suspicious/noExplicitAny: the format belongs to the CLI and changes between versions
    const used: any = message.usage ?? {}
    const count = (value: unknown) => (Number.isSafeInteger(value) && (value as number) > 0 ? (value as number) : 0)
    const tokens = {
      input: count(used.input_tokens),
      cacheRead: count(used.cache_read_input_tokens),
      cacheWrite: count(used.cache_creation_input_tokens),
      output: count(used.output_tokens),
    }
    return [{ type: 'usage', tokens, usd }]
  }
}

/** Claude tries for minutes with a key that is wrong. */
function isRefusedKey(line: string): boolean {
  return line.includes('"subtype":"api_retry"') && JSON.parse(line).error === 'authentication_failed'
}

interface ControlRequest {
  request_id: string
  request: { subtype: string; tool_name: string; input: Record<string, unknown> }
}

function requestIn(line: string): ControlRequest | null {
  if (!line.includes('"control_request"')) return null
  const message = JSON.parse(line)
  return message.type === 'control_request' ? message : null
}

/** Claude wants to use a tool that needs an answer first. */
async function answerRequest({ request_id, request }: ControlRequest, { ask, permit, direct, useTool }: TurnInput) {
  if (request.subtype !== 'can_use_tool') {
    return { subtype: 'error', request_id, error: `Not supported by this client: ${request.subtype}` }
  }
  const { tool_name, input } = request
  let response: object = { behavior: 'allow', updatedInput: input }
  if (tool_name === QUESTION_TOOL) {
    const answers: Record<string, string> = {}
    await Promise.all(
      (input.questions as ClaudeQuestion[]).map(async ({ question, options, multiSelect }) => {
        answers[question] = await ask({
          title: question,
          detail: null,
          options: options.map(({ label, description }) => ({ label, description: description ?? null })),
          multiple: multiSelect ?? false,
        })
      }),
    )
    response = { behavior: 'allow', updatedInput: { ...input, answers } }
  } else if (typeof input.command === 'string') {
    // Claude Code says in "description" what the command does.
    const about = typeof input.description === 'string' ? input.description : null
    const permission = await permit(input.command, undefined, about, tool_name === 'PowerShell' ? 'powershell' : 'sh')
    if (!permission.allowed) response = { behavior: 'deny', message: permission.message }
  } else {
    // A tool of a server it connects to itself: those that only read run, the others ask, like the hub's.
    const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(tool_name) ?? []
    if (server && tool && direct.some(({ name }) => name === server) && !onlyReads(tool)) {
      const permission = await useTool(server, tool, input)
      if (!permission.allowed) response = { behavior: 'deny', message: permission.message }
    }
  }
  return { subtype: 'success', request_id, response }
}

interface ClaudeQuestion {
  question: string
  options: { label: string; description?: string }[]
  multiSelect?: boolean
}

/** Translates the output of `claude --output-format stream-json`. */
export function claudeParser(cwd: string): (line: string) => AgentEvent[] {
  const blocks = new TextBlocks()
  const questions = new Set<string>()
  let session: string | undefined
  let failure: AgentEvent | undefined
  /** The last request of the turn: what it sent and got back is what the context window holds now. */
  // biome-ignore lint/suspicious/noExplicitAny: the format belongs to the CLI and changes between versions
  let last: { usage: any; model: string } | undefined
  /** The size of the window of each model. The CLI says it only with a result, so the requests before use the last. */
  const windows = new Map<string, number>()
  /** What was said last about the window, so that the same is not said again. */
  let told = ''
  /** How full the context window is after the last request, said after every request, not only at the end. */
  const context = (): AgentEvent[] => {
    if (!last) return []
    // When the CLI names the model in another way, the largest window is the one of the conversation.
    const size = windows.get(last.model) ?? (windows.size > 0 ? Math.max(...windows.values()) : null)
    const events = contextUpdated(usedBy(last.usage), size)
    const now = JSON.stringify(events)
    if (now === told) return []
    told = now
    return events
  }

  return (line) => {
    // biome-ignore lint/suspicious/noExplicitAny: the format belongs to the CLI and changes between versions
    let message: any
    try {
      message = JSON.parse(line)
    } catch {
      return [] // not part of the protocol, for example a warning
    }
    // Agents that Claude starts itself report in the same stream. Only their result matters here.
    if (message.parent_tool_use_id) return []

    switch (message.type) {
      case 'system':
        if (message.subtype !== 'init' || message.session_id === session) return []
        session = message.session_id
        return [{ type: 'session.started', nativeSessionId: message.session_id }]

      case 'stream_event': {
        const { event } = message
        if (event.type === 'content_block_start' && event.content_block.type === 'text') blocks.start()
        if (event.type === 'content_block_delta' && event.delta.type === 'text_delta')
          return blocks.delta(event.delta.text)
        return []
      }

      case 'assistant':
        if (message.error) {
          const text: string = message.message.content.find((c: { type: string }) => c.type === 'text')?.text ?? ''
          // A login whose token could not be renewed comes as "invalid_request", seen with 2.1.337.
          const reason = FAILURES[message.error] ?? (LOGIN_PROBLEM.test(text) ? 'auth' : 'other')
          failure = { type: 'turn.failed', reason, message: text || message.error }
          return []
        }
        // The CLI makes some messages itself, without asking a model.
        if (message.message.usage && message.message.model !== '<synthetic>') {
          last = { usage: message.message.usage, model: message.message.model }
        }
        return [
          ...context(),
          ...message.message.content
            .filter((c: { type: string }) => c.type === 'tool_use')
            .flatMap((c: { id: string; name: string; input: Record<string, unknown> }) => {
              // The user sees the question itself.
              if (c.name === QUESTION_TOOL) questions.add(c.id)
              return c.name === QUESTION_TOOL
                ? []
                : [{ type: 'tool.started', id: c.id, ...describeTool(c.name, c.input, cwd) }]
            }),
        ]

      case 'user':
        if (!Array.isArray(message.message.content)) return []
        return message.message.content
          .filter(
            (c: { type: string; tool_use_id: string }) => c.type === 'tool_result' && !questions.has(c.tool_use_id),
          )
          .map((c: { tool_use_id: string; is_error?: boolean }) => ({
            type: 'tool.finished',
            id: c.tool_use_id,
            ok: !c.is_error,
          }))

      case 'result': {
        for (const [model, usage] of Object.entries(message.modelUsage ?? {})) {
          // biome-ignore lint/suspicious/noExplicitAny: the format belongs to the CLI and changes between versions
          const size = Number((usage as any)?.contextWindow)
          if (Number.isSafeInteger(size) && size > 0) windows.set(model, size)
        }
        const said = context()
        // "subtype" is "success" even when the account has reached its limit.
        if (!message.is_error) return [...said, { type: 'turn.finished' }]
        if (message.subtype === 'error_max_budget_usd') {
          return [...said, { type: 'turn.failed', reason: 'limit', message: 'The budget for this month is used up' }]
        }
        if (failure) return [...said, failure]
        const why = String(message.result ?? message.errors ?? 'Unknown error')
        // Like a login whose token could not be renewed, because the data guard keeps the keychain closed.
        return [...said, { type: 'turn.failed', reason: LOGIN_PROBLEM.test(why) ? 'auth' : 'other', message: why }]
      }
    }
    return []
  }
}

const LOGIN_PROBLEM = /Failed to refresh OAuth token|not logged in|please run \/login|claude auth login/i

/** What the context window holds after a request: what it sent, also from the cache, and got back. */
// biome-ignore lint/suspicious/noExplicitAny: the format belongs to the CLI and changes between versions
function usedBy(usage: any): number {
  const parts = ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'output_tokens']
  return parts.reduce((sum, part) => sum + (Number(usage?.[part]) || 0), 0)
}

const PERIODS: Record<string, LimitWindow['period']> = { session: 'session', weekly: 'week' }
/** The CLI does not say how long its periods are. */
const MINUTES: Record<string, number> = { session: 5 * 60, weekly: 7 * 24 * 60 }

/**
 * Translates the answers to the questions "initialize", "get_usage" and "get_settings". Claude Code runs a model with
 * ultracode when it also runs it at extra high, and while its workflows are on for the login, which "get_settings" says
 * for the model of the login. An older CLI does not know the question, and then there is no ultracode.
 */
// biome-ignore lint/suspicious/noExplicitAny: the format belongs to the CLI and changes between versions
export function claudeInfo({ account, models }: any, usage: any, settings?: any): AccountInfo {
  // biome-ignore lint/suspicious/noExplicitAny: see above
  type Json = any
  const standard = models.find((m: Json) => m.value === 'default')?.resolvedModel
  const workflows = settings?.applied?.ultracodeAvailable === true
  return {
    signedIn: Boolean(account) && account.tokenSource !== 'none',
    email: account?.email ?? null,
    plan: account?.subscriptionType?.replace(/^Claude /, '') ?? null,
    models: models
      .filter((m: Json) => m.value !== 'default')
      .map((m: Json) => ({
        ...{ id: m.value, name: m.displayName, isDefault: m.resolvedModel === standard },
        efforts: withUltracode(efforts(m.supportedEffortLevels), workflows),
        defaultEffort: null, // the CLI chooses one when there is no flag
        ...(m.overflow === true ? { older: true } : {}),
      })),
    limits: (usage?.rate_limits?.limits ?? [])
      .filter((l: Json) => !l.scope?.surface) // limits of other apps, not of the CLI
      .map((l: Json) => ({
        period: PERIODS[l.group] ?? 'other',
        model: l.scope?.model?.display_name ?? null,
        usedPercent: l.percent_precise ?? l.percent,
        resetsAt: l.resets_at ? Date.parse(l.resets_at) : null,
        minutes: MINUTES[l.group] ?? null,
      })),
  }
}

/** The levels of a model, with ultracode after them when the CLI can run it. */
const withUltracode = (levels: Effort[], workflows: boolean): Effort[] =>
  workflows && levels.includes('xhigh') ? [...levels, 'ultracode'] : levels

const FAILURES: Record<string, Extract<AgentEvent, { type: 'turn.failed' }>['reason']> = {
  rate_limit: 'limit',
  billing_error: 'limit',
  authentication_failed: 'auth',
  oauth_org_not_allowed: 'auth',
  account_on_hold: 'auth',
  model_not_found: 'model_unavailable',
}

const KINDS: Record<string, ToolKind> = {
  Bash: 'command',
  Read: 'read',
  Edit: 'edit',
  Write: 'edit',
  NotebookEdit: 'edit',
  Glob: 'search',
  Grep: 'search',
  WebFetch: 'web',
  WebSearch: 'web',
}

function describeTool(name: string, input: Record<string, unknown>, cwd: string): { kind: ToolKind; title: string } {
  const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(name) ?? []
  if (server && tool) return { kind: 'other', title: toolTitle(server, tool) }
  const file = input.file_path ?? input.notebook_path
  const kind = KINDS[name] ?? 'other'
  if (file) return { kind, title: relative(cwd, String(file)) }
  if (typeof input.command === 'string') return { kind, title: withoutWay(input.command, cwd) }
  return { kind, title: String(input.pattern ?? input.url ?? input.query ?? input.skill ?? name) }
}

function claudeHome(account: Pick<Account, 'home'>): string {
  return account.home ?? join(homedir(), '.claude')
}

/** Where Claude Code starts for checks (`checkDir`): in the data folder of the engine, where nothing in the guard writes. */
export const claudeCheckDir = (dataDir: string) => join(dataDir, 'cli')

/** The folder without links, or as it is when it is not there. */
function realFolder(folder: string): string {
  try {
    return realPath(folder)
  } catch {
    return folder
  }
}

/** What Claude fills in with the folder of a plugin. */
const PLUGIN_ROOT = ['$', '{CLAUDE_PLUGIN_ROOT}'].join('')

/** The servers of the plugins that are switched on, with the folder of each plugin filled in. */
function pluginServers(home: string): CliServer[] {
  const enabled = (readJson(join(home, 'settings.json'))?.enabledPlugins ?? {}) as Record<string, unknown>
  const installed = (readJson(join(home, 'plugins', 'installed_plugins.json'))?.plugins ?? {}) as Record<
    string,
    { installPath?: unknown }[] | undefined
  >
  return Object.entries(enabled).flatMap(([plugin, on]) => {
    const root = installed[plugin]?.[0]?.installPath
    if (on !== true || typeof root !== 'string') return []
    const file = readJson(join(root, '.mcp.json'))
    const servers = file && 'mcpServers' in file ? file.mcpServers : file
    return serversOf(servers, null, { expand: (text) => text.replaceAll(PLUGIN_ROOT, root) })
  })
}

/**
 * What would make Claude Code start programs or follow instructions later, outside the guard: its settings with their
 * hooks and servers, its memory, agents, commands, skills and plugins, the memories of projects, the parts that start
 * on their own, and the program when it is installed there. Its global config with the servers of the user, also the
 * older .config.json, which Claude Code takes instead of .claude.json when it is there (B1, the review of 2026-12-11).
 * The scripts that Claude Code runs before or in place of commands of Bash, as it says itself: the snapshots of the shell,
 * the variables of a session and rm-guard, and the lock files of the editors, whose servers it connects to (S1). Without
 * them Bash still works in a turn, only without the aliases of the user's shell. The first login of a computer shares
 * its folder with the user's own Claude Code. Claude itself writes nothing else of it during a turn.
 */
const CLAUDE_SETTINGS = [
  ...['settings.json', 'settings.local.json', 'CLAUDE.md', 'agents', 'commands', 'skills', 'plugins', 'hooks'],
  ...['rules', 'output-styles', 'workflows', 'routines', 'scheduled_tasks.json', 'launch.json', 'loop.md', 'jobs'],
  ...['daemon', 'daemon.json', 'bridge-spawn', 'seed-admin', 'remote', 'ssh', 'chrome', 'dev-mods', 'cowork_plugins'],
  ...['local', 'policy-limits.json*', 'projects/*/memory', '.claude.json', '.config.json'],
  ...['shell-snapshots', 'session-env', 'rm-guard', 'ide'],
]

function claudeSettings(account: Pick<Account, 'home'>): string[] {
  const home = claudeHome(account)
  // Beside the folder, for the first login: its servers and the trusted folders of the user's projects.
  return [
    ...CLAUDE_SETTINGS.map((name) => join(home, name)),
    ...(account.home ? [] : [join(homedir(), '.claude.json')]),
  ]
}

function env(account: Account): Record<string, string | undefined> {
  return cleanEnv({
    // On Windows commands may also go through PowerShell, which needs no Git Bash.
    ...(ON_WINDOWS ? { CLAUDE_CODE_USE_POWERSHELL_TOOL: '1' } : {}),
    // Naming the default folder would make the CLI look for a different login.
    ...(account.home ? { CLAUDE_CONFIG_DIR: account.home } : {}),
    // Each account would remember other things about the same project.
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    DISABLE_AUTOUPDATER: '1',
  })
}

/**
 * Claude keeps conversations in the folder of the account, below a name made from the working folder. That name
 * becomes a link to one folder for all accounts. The working folder belongs to us, so nothing else uses the name.
 */
function shareHistory(historyDir: string, { account, cwd }: TurnInput): string {
  const name = cwd.replace(/[^a-zA-Z0-9]/g, '-')
  if (name.length > 200) throw new Error(`The path of the workspace is too long: ${cwd}`) // Claude shortens it then
  const shared = join(historyDir, 'claude', name)
  mkdirSync(shared, { recursive: true, mode: 0o700 })
  const link = join(claudeHome(account), 'projects', name)
  mkdirSync(dirname(link), { recursive: true, mode: 0o700 })
  const there = lstatSync(link, { throwIfNoEntry: false })
  if (!there) linkFolder(shared, link)
  else if (realPath(link) !== realPath(shared)) {
    throw new Error(
      `${account.label} already has conversations for this folder in ${link}. Move them away to continue.`,
    )
  }
  return shared
}
