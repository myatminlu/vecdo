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
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { stripVTControlCharacters } from 'node:util'
import {
  type Account,
  type AccountInfo,
  AGENT_NAMES,
  type AgentEvent,
  type Effort,
  efforts,
  type Job,
  type LimitsProblem,
  type LimitWindow,
  RequestError,
  type SignInState,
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
  type SaidLimit,
  type SkillSource,
  type TurnInput,
} from '../adapter.ts'
import {
  AgentProcess,
  cleanEnv,
  detectCli,
  envOf,
  findCli,
  finishedLogin,
  LoginCode,
  noneWaits,
  runLogin,
  signInCode,
} from '../agent-process.ts'
import { isPicture } from '../attachments.ts'
import { type Guard, inTemporary } from '../guard.ts'
import { HUB_NAME, toolTitle } from '../hub.ts'
import { BACKGROUND } from '../instructions.ts'
import { copyOwn, makeOwnFolder, removeTree, writeOwn } from '../own-files.ts'
import { isInside, linkFolder, linkTargetOf, realPath, samePath, systemProgram } from '../platform.ts'
import type { Json } from '../rpc-process.ts'
import { secretInToolInput } from '../secret-paths.ts'
import { type Dialect, withoutWay } from '../shell.ts'
import type { SkillFolders } from '../skills.ts'
import { mayLeave } from '../steps.ts'
import { kindOf, limitsProblemOf } from './failures.ts'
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
  /**
   * A folder of the engine, in its data folder, for the temporary files of Claude Code in turns, like the output of its
   * commands in the background: a folder in it for each task (`CLAUDE_CODE_TMPDIR`). Otherwise Claude Code keeps them in
   * /tmp/claude-<uid>, with those of the user's own sessions, which the guard keeps closed (#207b).
   */
  tmpDir: string
  /** Opens the page of a sign-in that shows a code. The other page Claude Code opens itself. */
  open?: (url: string) => Promise<void>
  /** The CLI to start. Found automatically when empty. */
  command?: string[]
  /** How long a run waits for the CLI to go on by itself, other than `WAKE_MS`, for tests. */
  wakeMs?: number
  /** The longest command line it starts the CLI with, other than `LONGEST_COMMAND`, for tests. */
  longestCommand?: number
  /** How long a sign-in waits for the user, for tests: five minutes by default. */
  loginTimeoutMs?: number
}

/**
 * The longest command line with which a program starts on Windows is 32,767 characters, with the helper of the guard in
 * front. What an agent is told is most of it already, and with the rules of the user it was longer: Claude Code did not
 * start at all then ("spawn ENAMETOOLONG"), in any task. Other systems take a million.
 */
const LONGEST_COMMAND = ON_WINDOWS ? 30_000 : Number.POSITIVE_INFINITY
/** How long a command line is at most, once Windows has its quotes and every quote in it has its own. */
const commandLength = (command: string[]) =>
  command.reduce((sum, part) => sum + part.length + (part.match(/["\\]/g)?.length ?? 0) + 3, 0)

/** How long the temporary files of a task stay when no turn of it ran (`tidy`). */
const TIDY_AFTER_MS = 7 * 24 * 60 * 60_000
/** How many files and folders `tidy` looks at in the folder of one task, after which it keeps the folder. */
const TIDY_LOOKS = 100_000

const QUESTION_TOOL = 'AskUserQuestion'
const STOP_GRACE_MS = 5_000
const CHECK_TIMEOUT_MS = 20_000
const SIGN_OUT_MS = 20_000
/**
 * How long a run waits after an answer for the CLI to begin another round, or to say that it is idle, when nothing runs in
 * the background any more. It does one of them at once (within 20 ms, 2.1.353), so this is only for a CLI that does not:
 * then the run ends with the answer that it has.
 */
const WAKE_MS = 30_000
/** How long Claude may take to connect to the servers whose sign-in is asked about, and how often it is asked. */
const SIGN_IN_CHECK_MS = 30_000
const STATUS_EVERY_MS = 500
/** How long the sign-in to a server may wait for the user in the browser, like the CLI's own sign-in. */
const SIGN_IN_MS = 5 * 60_000
/** How often a sign-in that waits for the browser asks whether the server is connected now. */
const SIGN_IN_STATUS_EVERY_MS = 1_000
/**
 * The tools that Claude gives the agent for each server that needs a sign-in. They would sign in inside the data guard,
 * which keeps the keychain closed, and macOS then shows "Keychain Not Found". `sign_in` of the hub signs in outside it.
 */
const SIGN_IN_TOOLS = ['authenticate', 'complete_authentication']
/** What the CLI says on stderr when it could not use the keychain. */
const KEYCHAIN = /keychain/i
/** What the user is told then, in plain words, since macOS may show a dialog of its own. */
export const KEYCHAIN_CLOSED =
  'Claude Code tried to save a sign-in in the keychain from inside the data guard, which keeps the keychain closed. If macOS just showed "Keychain Not Found", that was all: nothing else touched your Mac, and nothing was saved. Sign-ins run outside the guard, from the card in this chat or in Settings › MCP and skills.'
/** How often a running Claude is asked whether a server it connects to again is there, every `STATUS_EVERY_MS`. */
const RECONNECT_TRIES = 40
/** How long a question of ours to a running Claude may wait for its answer. */
const ASK_TIMEOUT_MS = 20_000
const TOKEN_VARIABLE = 'VECDO_HUB_TOKEN'
/**
 * Claude Code says with a command in which folder its shell stands only where it is asked to call back before it: the
 * question whether it may run does not have that (2.1.358). It keeps a `cd` for the commands after it, so without this
 * nobody knows which files their names mean. It changes nothing else of a run.
 */
const SAYS_WHERE = {
  subtype: 'initialize',
  hooks: { PreToolUse: [{ matcher: 'Bash|PowerShell', hookCallbackIds: ['where'] }] },
}
/**
 * A tool of the hub can wait for the user. Claude Code gives up a call that says nothing for five minutes, unless its
 * server has a longer `timeout` (2.1.203 and later), and `MCP_TOOL_TIMEOUT` alone does not change that (2.1.357).
 */
const TOOL_TIMEOUT_MS = 24 * 60 * 60_000

export class ClaudeAdapter implements AgentAdapter {
  readonly keyPattern = /^sk-ant-(?!admin)[\w-]+$/
  readonly reaches = 'api.anthropic.com'
  readonly showsPictures = true
  readonly #options: Options
  /** The program the user has chosen, `null` to look for it. */
  #chosen: string | null = null
  /** Whether it may send Anthropic its telemetry (`Settings.claudeTelemetry`). */
  #telemetry = true
  /** The sign-ins that run now, by account, for the user who goes on with a code. */
  readonly #signingIn = new Map<string, LoginCode>()
  /** The accounts whose user asked for a code and is not signed in yet: Try again asks for one at once. */
  readonly #codeAsked = new Set<string>()

  constructor(options: Options) {
    this.#options = options
  }

  loginFiles(): string[] {
    return defaultLogins()
  }

  /**
   * The Sonnet and the Opus with which it was measured, also once the CLI has newer ones: on 519 lines each of them alone
   * overlooked one or two that only the user decides, and both together none, while a Haiku overlooked three. No other
   * version reads before somebody has measured it the same way.
   */
  readers({ info }: Account): readonly [string, string] | null {
    // One with a larger window, like `opus[1m]`, may cost extra.
    const models = (info?.models ?? []).filter(({ id }) => !id.includes('['))
    const [first, second] = MEASURED.map((its) => models.find(({ name }) => name === its)?.id)
    return first === undefined || second === undefined ? null : [first, second]
  }

  run(input: TurnInput): AgentRun {
    let process: AgentProcess | undefined
    /** What the agent is told, while its command line has no room for it. */
    let told: string | null = null
    const inbox = new Inbox()
    const { wakeMs = WAKE_MS, longestCommand = LONGEST_COMMAND } = this.#options
    const start = () => {
      const history = shareHistory(this.#options.historyDir, input)
      const sessionId = input.session?.id ?? randomUUID()
      const known = existsSync(join(history, `${sessionId}.jsonl`))
      // Only Claude Code wakes an agent when a command of its own ends in the background, so only it is told about it.
      const words = input.onlyHub
        ? ['--system-prompt', input.instructions]
        : ['--append-system-prompt', input.readOnly ? input.instructions : `${input.instructions}\n\n${BACKGROUND}`]
      const command = (instructions: string[]) => [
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
        ...(input.once ? ['--no-session-persistence'] : [known ? '--resume' : '--session-id', sessionId]),
        // The guard protects the files, so everything is allowed. Only commands come to us first, even when the
        // project or the account allows them.
        ...['--permission-mode', 'bypassPermissions', '--permission-prompt-tool', 'stdio'],
        ...[
          '--settings',
          JSON.stringify({
            ...{ ...SAFE, ...UNSIGNED, ...THINKING, ...keySetting(input.key?.command) },
            ...(input.effort === 'ultracode' ? { ultracode: true } : {}),
            // Also the tools of the servers it connects to itself, which the hub cannot ask about. PowerShell is the tool
            // for commands on Windows.
            // And its own file tools, which never reach a command: Vecdo keeps files with keys from them.
            permissions: {
              ask: ['Bash', 'PowerShell', ...FILE_TOOLS, ...input.direct.map(({ name }) => `mcp__${name}`)],
            },
          }),
        ],
        // A second net. The engine counts what all tasks spend and stops them earlier.
        ...(input.key ? ['--max-budget-usd', String(input.key.left)] : []),
        ...(input.onlyHub ? NO_TOOLS : []),
        ...instructions,
        // Every account has to behave the same, so its own settings, skills and servers are left out. The hub and the
        // skills of Vecdo take their place.
        ...['--setting-sources', input.onlyHub ? '' : 'project', '--strict-mcp-config'],
        ...disallowedTools(input),
        ...(input.hub || input.direct.length > 0 ? ['--mcp-config', JSON.stringify(mcpConfig(input))] : []),
        ...(input.onlyHub ? [] : showSkills(this.#options.linkDir, input.skills)).flatMap((dir) => ['--add-dir', dir]),
      ]
      let whole = command(words)
      if (commandLength(whole) > longestCommand) {
        // Where the links are, nothing in the guard writes.
        const folder = this.#toldDir
        mkdirSync(folder, { recursive: true, mode: 0o700 })
        told ??= join(folder, `${randomUUID()}.md`)
        const [flag, text = ''] = words
        writeOwn(told, text)
        whole = command([`${flag}-file`, told])
      }
      // Its temporary files, in a folder of the task's own, never in /tmp/claude-<uid> of the user's sessions (`tmpDir`).
      const scratch = this.#scratch(input)
      const writable = [
        ...(input.readOnly ? [] : [input.cwd]),
        ...input.writable,
        history,
        claudeHome(input.account),
        scratch,
      ]
      // The default login also has files next to its folder, and Claude replaces them all the time.
      if (!input.account.home) writable.push(join(homedir(), '.claude.json*'))
      const hub = input.hub ? { [TOKEN_VARIABLE]: input.hub.token, MCP_TOOL_TIMEOUT: String(TOOL_TIMEOUT_MS) } : {}
      process = new AgentProcess(
        inGuard(
          this.#options.guard,
          input,
          whole,
          writable,
          claudeSettings(input.account),
          // Another account has its login in its own folder of Vecdo.
          input.account.home ? [] : defaultLogins(),
        ),
        {
          cwd: input.cwd,
          // The agents that this one starts work with the model of the chat, unless it or their own file names another.
          // The built-in Explore keeps the model that Claude Code gives it, which this setting does not reach.
          env: {
            ...this.#env(input.account),
            ...envOf(input),
            // Claude Code puts a cmd.exe around each command of PowerShell, which writes what it says into a file. In
            // the guard that cmd.exe breaks off when it is done with a `>`, so every command came back as failed, with
            // "Exit code 8", also those that worked (measured with 2.1.310 to 2.1.358 on 2026-12-26). This leaves it out.
            ...(inWindowsGuard(input) ? { CLAUDE_CODE_DISABLE_WINDOWS_SHELL_LAUNCHER: '1' } : {}),
            CLAUDE_CODE_TMPDIR: scratch,
            CLAUDE_CODE_SUBAGENT_MODEL: input.model,
            // It says when it is idle, so when nothing comes any more after an answer (`Background`).
            CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1',
            ...hub,
          },
        },
      )
      // A conversation also counts what it has cost before, so the cost of this run starts from there.
      if (input.key) process.send(COST_SO_FAR)
      else if (known) process.send(SESSION_COST)
      if (!input.onlyHub) process.send({ type: 'control_request', request_id: randomUUID(), request: SAYS_WHERE })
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
          yield* follow(start, input, inbox, wakeMs)
        } finally {
          inbox.closed = true
          if (told) rmSync(told, { force: true })
        }
      })(),
      stop() {
        // What waits in the queue of the CLI goes to the next turn instead.
        const request = { subtype: 'interrupt', cancel_queued: true }
        process?.send({ type: 'control_request', request_id: randomUUID(), request })
        setTimeout(() => process?.kill(), STOP_GRACE_MS).unref()
      },
      gone: () => process?.hasEnded ?? true,
      say({ id, text, attachments = [] }) {
        if (!process || inbox.closed) return false
        // Claude takes it in after the tool that runs now, or answers it in another round after this one. Its own id,
        // because a message that a run before did not take in is given again.
        const uuid = randomUUID()
        inbox.sent(uuid, id)
        process.send(userMessage(uuid, withPictures(text, attachments)))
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

  async check(account: Account, keyCommand: string | null, { limits = true } = {}): Promise<AccountInfo> {
    const command = [
      ...this.#command(),
      '-p',
      ...['--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'],
      ...['--no-session-persistence', '--setting-sources', 'project', '--strict-mcp-config'],
      ...['--settings', JSON.stringify({ ...SAFE, ...CHECKING, ...keySetting(keyCommand) })],
      // Only there the CLI says why it has no limits (`UsageRefusal`). It writes none of it into a file.
      '--debug-to-stderr',
    ]
    const process = new AgentProcess(command, { cwd: this.#checkFolder(), env: this.#env(account) })
    const refusal = new UsageRefusal()
    process.hear((said, from) => from === 'stderr' && refusal.read(said))
    let late = false
    const timer = setTimeout(() => {
      late = true
      process.kill()
    }, CHECK_TIMEOUT_MS)
    // biome-ignore lint/suspicious/noExplicitAny: the format belongs to the CLI and changes between versions
    const answers = new Map<string, any>()
    const questions = ['initialize', ...(limits ? ['get_usage'] : []), 'get_settings']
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
    if (!answers.get('initialize')) {
      process.stderr = refusal.words
      throw process.ended('Claude did not answer')
    }
    const info = claudeInfo(answers.get('initialize'), answers.get('get_usage'), answers.get('get_settings'))
    if (!limits || !info.signedIn || info.limitsAt !== null) return info
    return { ...info, limitsProblem: refusal.problem(late && !answers.has('get_usage')) }
  }

  /**
   * Claude Code opens the browser and waits on this computer for it to come back. Where it cannot, like when something
   * closes localhost for it, the user goes on with a code of the other page that Claude Code names (`LoginCode`).
   */
  async login(account: Account, signal?: AbortSignal): Promise<void> {
    const { open = async () => {}, loginTimeoutMs } = this.#options
    const asked = this.#codeAsked.has(account.id)
    const byCode = new LoginCode({ name: AGENT_NAMES.claude, pageIn: codePageIn, open, asked })
    // Its own page did not work for this user: a browser that does nothing leaves them with the one that shows a code.
    const own = this.#env(account, asked ? { BROWSER: systemProgram('true') } : {})
    this.#signingIn.set(account.id, byCode)
    try {
      const end = await runLogin([...this.#command(), 'auth', 'login'], own, signal, loginTimeoutMs, byCode)
      if (signal?.aborted) return
      finishedLogin(AGENT_NAMES.claude, end, byCode.used)
      this.#codeAsked.delete(account.id)
    } finally {
      // One that was stopped can end after the next one began.
      if (this.#signingIn.get(account.id) === byCode) this.#signingIn.delete(account.id)
    }
  }

  signInState(account: Account): SignInState | null {
    return this.#signingIn.get(account.id)?.state ?? null
  }

  async signInByCode(account: Account): Promise<void> {
    await this.#waiting(account).use()
    this.#codeAsked.add(account.id)
  }

  async giveSignInCode(account: Account, pasted: string): Promise<void> {
    await this.#waiting(account).give(wholeCode(pasted))
  }

  #waiting(account: Account): LoginCode {
    const running = this.#signingIn.get(account.id)
    if (!running) throw noneWaits(AGENT_NAMES.claude)
    return running
  }

  async signOut(account: Account): Promise<void> {
    await runLogin([...this.#command(), 'auth', 'logout'], this.#env(account), undefined, SIGN_OUT_MS)
  }

  /**
   * Claude's own sign-in to a server it connects to itself, like Figma, which keeps the token in Claude's keychain, where
   * Vecdo never sees it. `claude mcp login` wants a terminal ("this isn't an interactive terminal", 2.1.340), so a session
   * of the login without one starts it (`mcp_authenticate`): Claude registers itself with the server, listens for the
   * browser on this computer, and gives the address of the page, which Vecdo opens. It is done when the server is
   * connected in that session. It runs outside the data guard, which keeps the keychain closed; the sessions of tasks only
   * connect again afterwards.
   */
  async mcpLogin(
    account: Account,
    server: DirectServer,
    signal?: AbortSignal,
    open?: (url: string) => Promise<void>,
  ): Promise<void> {
    signal?.throwIfAborted()
    const process = this.#serversSession(account, [server])
    const inbox = new Inbox()
    const reading = (async () => {
      for await (const line of process.lines) inbox.answered(line)
      inbox.ended(process.ended('Claude ended').message)
    })()
    let late = false
    const timer = setTimeout(() => {
      late = true
      process.kill()
    }, SIGN_IN_MS)
    const stop = () => process.kill()
    signal?.addEventListener('abort', stop, { once: true })
    const connected = async () => {
      const row = serverRow((await inbox.request(process, { subtype: 'mcp_status' })).mcpServers, server.name)
      if (row?.status === 'failed') throw new Error(typeof row.error === 'string' ? row.error : 'It did not connect')
      return row?.status === 'connected'
    }
    try {
      const started = await inbox
        .request(process, { subtype: 'mcp_authenticate', serverName: server.name })
        .catch(async (error: unknown) => {
          if (await connected().catch(() => false)) return { requiresUserAction: false } // signed in already
          throw error
        })
      if (typeof started.authUrl === 'string' && started.requiresUserAction !== false) await open?.(started.authUrl)
      while (!(await connected())) await sleep(SIGN_IN_STATUS_EVERY_MS)
    } catch (error) {
      if (late) throw new Error('The sign-in was not finished within 5 minutes')
      throw error
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
      process.kill()
      await reading.catch(() => {})
    }
  }

  /**
   * Whether the login is signed in to servers that Claude connects to itself, as Claude says of them when it connects
   * with the settings of a turn. Nothing is sent to a model.
   */
  async mcpSignedIn(account: Account, servers: DirectServer[]): Promise<Record<string, boolean | null>> {
    const process = this.#serversSession(account, servers)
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
   * A session of the login with these servers and no others, as in a turn, outside the data guard. It only answers
   * questions about them, and sends nothing to a model.
   */
  #serversSession(account: Account, servers: DirectServer[]): AgentProcess {
    const config = mcpConfig({ hub: null, direct: servers })
    const command = [
      ...this.#command(),
      '-p',
      ...['--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'],
      ...['--no-session-persistence', '--setting-sources', 'project', '--strict-mcp-config'],
      ...['--settings', JSON.stringify({ ...SAFE, ...CHECKING }), '--mcp-config', JSON.stringify(config)],
    ]
    return new AgentProcess(command, { cwd: this.#checkFolder(), env: this.#env(account) })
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

  /**
   * Anthropic's own installer, which puts claude.exe in ~\\.local\\bin and keeps it up to date, on Windows. Elsewhere its
   * page says how. Its address leads to downloads.claude.ai.
   */
  installScript() {
    const hosts = ['claude.ai', 'downloads.claude.ai']
    return process.platform === 'win32'
      ? { address: 'https://claude.ai/install.ps1', hosts }
      : { address: 'https://claude.ai/install.sh', hosts, interpreter: 'bash' as const }
  }

  canUpdateCli(path: string): boolean {
    if (process.platform === 'win32') return samePath(path, join(homedir(), '.local', 'bin', 'claude.exe'))
    return (
      samePath(path, join(homedir(), '.local', 'bin', 'claude')) &&
      isInside(join(realPath(homedir()), '.local', 'share', 'claude', 'versions'), realPath(path))
    )
  }

  updateCli(path: string): string[] {
    return [path, 'update']
  }

  /**
   * Its installer keeps every version in a file of its own (`~/.local/share/claude/versions`), changes only the link to
   * it, and removes an old one only when no program holds its lock, as seen on macOS on 2026-12-19. Only there: it was
   * not looked at on Linux, and on Windows a program that runs cannot be replaced.
   */
  updatesBesideRunning(): boolean {
    return process.platform === 'darwin'
  }

  detect() {
    return detectCli('claude', this.#chosen, WINDOWS_PLACES, undefined, this.ownEnv())
  }

  useCli(path: string | null): void {
    this.#chosen = path
  }

  useTelemetry(on: boolean): void {
    this.#telemetry = on
  }

  ownEnv(): Record<string, string> {
    return this.#telemetry ? {} : NO_TELEMETRY
  }

  telemetryOff() {
    const metrics = process.env.DISABLE_TELEMETRY
      ? 'DISABLE_TELEMETRY'
      : IS_ON.test(process.env.DO_NOT_TRACK ?? '')
        ? 'DO_NOT_TRACK'
        : null
    const errors = process.env.DISABLE_ERROR_REPORTING ? 'DISABLE_ERROR_REPORTING' : null
    return metrics || errors ? { metrics, errors } : null
  }

  /** The environment of every Claude Code of a login that Vecdo starts, whatever for: nothing here starts one without it. */
  #env(account: Account, more: Record<string, string> = {}): Record<string, string | undefined> {
    return cleanEnv({
      // On Windows commands may also go through PowerShell, which needs no Git Bash.
      ...(ON_WINDOWS ? { CLAUDE_CODE_USE_POWERSHELL_TOOL: '1' } : {}),
      // Naming the default folder would make the CLI look for a different login.
      ...(account.home ? { CLAUDE_CONFIG_DIR: account.home } : {}),
      // Each account would remember other things about the same project.
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
      DISABLE_AUTOUPDATER: '1',
      ...this.ownEnv(),
      ...more,
    })
  }

  /** The settings, instructions and servers of a project that Claude Code follows in its folder (`keepUnmade`). */
  projectSettings(): string[] {
    return ['.claude/', 'CLAUDE.md', 'CLAUDE.local.md', '.mcp.json']
  }

  /** What would start programs later in the user's own Claude Code, in the folder of its first login (`CLAUDE_SETTINGS`). */
  userSettings(): string[] {
    return claudeSettings({ home: null })
  }

  /**
   * What the user's own Claude Code takes orders through, outside the guard: the sockets through which its sessions take
   * messages (/tmp/cc-socks), those of its daemon, of the host of its app, of its bridge to Chrome and of what watches
   * its sandbox, with the keys of its daemon and its app, the lock files with the keys of the servers of the editors
   * (~/.claude/ide), and /tmp/claude-<uid> with the files of its sessions, as Claude Code keeps them closed for its own
   * commands. Not its file-history. A turn has its own temporary folder (`tmpDir`), and when it cannot make a socket
   * there, it goes on without (the test in a container of #207b).
   */
  userControl(): string[] {
    const home = join(homedir(), '.claude')
    const uid = process.getuid?.()
    const names = [
      ...['cc-socks*', 'cc-daemon-*', 'claude-host-*', 'claude-mcp-browser-bridge-*', 'srt-obs-*'],
      ...(uid === undefined ? [] : [`claude-${uid}`]),
    ]
    // Also where the user's sessions keep them when the engine was started with the same settings.
    const roots = [process.env.CLAUDE_CODE_TMPDIR, process.env.XDG_RUNTIME_DIR].filter((root) => root?.startsWith('/'))
    return [
      ...['ide', 'daemon', 'bridge-spawn', 'seed-admin', 'remote'].map((name) => join(home, name)),
      ...inTemporary(...names),
      ...roots.flatMap((root) => names.map((name) => join(root ?? '', name))),
    ]
  }

  /**
   * The conversations of the user's own Claude Code, in the folder that the turns of the first login share with it: they
   * write their own beside them, through a link to Vecdo's data folder (`shareHistory`), but never delete or replace one
   * of the user's (#258b).
   */
  userData(): string[] {
    return [join(homedir(), '.claude', 'projects')]
  }

  /** The temporary folders of all tasks (`tmpDir`): a turn opens only that of its own task. */
  privateFolders(): string[] {
    return [this.#options.tmpDir]
  }

  /**
   * Removes the temporary folders of tasks (`tmpDir`) in which nothing changed for a week, like those of tasks that are
   * gone, with the outputs of their commands in the background. A folder of a task as a whole, never a part of it: an
   * agent may still change what is in it, like a process of it that outlived its turn, but not the folder itself
   * (`pinned`), nor anything in the folder above it (`keepData`), and `removeTree` never follows a link in it.
   *
   * Only in the engine's own folder, never through a link: something outside the guard, like an agent of a project with
   * Full access, may have put a link in its place, or in the place of the folder of a task, to a folder of the user,
   * whose old files Vecdo would then delete without asking (B1, the review of #258). Such a link is removed itself, as
   * `makeOwnFolder` heals it, and a folder of a task is looked at again right before it goes.
   */
  async tidy(): Promise<void> {
    await this.#forgetTold()
    const root = this.#options.tmpDir
    const before = Date.now() - TIDY_AFTER_MS
    let names: string[]
    try {
      if (!makeOwnFolder(root, dirname(root), { heal: true })) return
      names = readdirSync(root)
    } catch (error) {
      console.error(`${root} could not be tidied`, error)
      return
    }
    for (const name of names) {
      const folder = join(root, name)
      if (!isRealFolder(folder) || lastChange(folder, { left: TIDY_LOOKS }) >= before) continue
      if (!isRealFolder(root) || !isRealFolder(folder)) continue
      await removeTree(folder).catch((error) => console.error(`${folder} could not be removed`, error))
    }
  }

  /** Where a run finds what it is told when that is too long for its command line. The file goes with the run. */
  get #toldDir(): string {
    return join(this.#options.linkDir, 'told')
  }

  /** What an engine that was ended in the middle of a run left there: the rules of the user, which nobody reads again. */
  async #forgetTold(): Promise<void> {
    if (!isRealFolder(this.#options.linkDir) || !isRealFolder(this.#toldDir)) return
    await removeTree(this.#toldDir).catch((error) => console.error(`${this.#toldDir} could not be removed`, error))
  }

  /**
   * The folder for the temporary files of Claude Code in the turns of a task (`tmpDir`), made by the engine, never through
   * a link: one for the task and one for its reviewers, which nothing of the task may change. A short name, since sockets
   * that Claude Code makes there may have paths of at most 104 bytes on macOS.
   */
  #scratch({ cwd, readOnly }: Pick<TurnInput, 'cwd' | 'readOnly'>): string {
    const root = this.#options.tmpDir
    const name = createHash('sha256')
      .update(`${readOnly ? 'review' : 'task'}\0${cwd}`)
      .digest('hex')
      .slice(0, 16)
    const folder = join(root, name)
    if (!makeOwnFolder(folder, dirname(root), { heal: true })) throw new Error(`${folder} could not be made`)
    return folder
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
    const shared = historyOf(root, cwd)
    // Agents may write both folders: only the file itself, never what a link in its place leads to, like the key of the
    // engine, never into what one leads to, and never waiting for a pipe.
    mkdirSync(root, { recursive: true, mode: 0o700 })
    if (!makeOwnFolder(shared, root, { heal: true })) throw new Error(`${shared} could not be made`)
    const copy = join(shared, `${chat.sessionId}.jsonl`)
    if (!copyOwn(chat.file, copy, { limit: 1024 * 1024 * 1024, toRoot: root })) {
      throw new Error('This conversation is no file of its own any more')
    }
  }

  /** Below the name of the new folder too, as `adopt` does with one of the user's own. */
  followTask(sessionId: string, from: string, to: string): boolean {
    const file = join(historyOf(this.#options.historyDir, from), `${basename(sessionId)}.jsonl`)
    if (!existsSync(file)) return false
    try {
      this.adopt({ sessionId: basename(sessionId), title: '', cwd: from, updatedAt: 0, file }, to)
      return true
    } catch {
      return false
    }
  }

  #command(): string[] {
    return this.#options.command ?? [findCli('claude', this.#chosen, WINDOWS_PLACES)]
  }
}

const COST_SO_FAR = { type: 'control_request', request_id: 'cost', request: { subtype: 'get_usage' } }
/**
 * The same for a login. "get_usage" makes the CLI ask Anthropic for the limits of the plan, each time in a new process,
 * and with many tasks that was often enough for Anthropic to refuse the question for everybody (429, 2026-12-31). This one
 * the CLI answers itself, in words (2.1.358). One that does not know it is asked as before.
 */
const SESSION_COST = { type: 'control_request', request_id: 'cost', request: { subtype: 'get_session_cost' } }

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

/**
 * Claude Code sums up what it thinks, for the line of now in the chat. Without it the thinking comes empty (2.1.346). A
 * setting rather than `--thinking-display`, which an older CLI would not start with.
 */
const THINKING = { showThinkingSummaries: true }

/** The key comes from the environment, because other programs can see the arguments. */
/** The hub, and the servers that Claude connects to itself, like Figma, which lets only certain apps sign in. */
const mcpConfig = ({ hub, direct }: Pick<TurnInput, 'hub' | 'direct'>) => ({
  mcpServers: {
    ...(hub
      ? {
          [HUB_NAME]: {
            ...{ type: 'http', url: hub.url, timeout: TOOL_TIMEOUT_MS },
            headers: { Authorization: `Bearer \${${TOKEN_VARIABLE}}` },
          },
        }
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

/**
 * The words, and the pictures of the message for the model itself. Their files are named in the words as well, from which
 * it reads one that is too large for that.
 */
function withPictures(text: string, files: TurnInput['attachments']): string | object[] {
  const pictures = files.filter(isPicture)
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
 * next step, and answers those that came too late for that in another round of the same process. The CLI says what becomes
 * of each message with `command_lifecycle`.
 *
 * The message that starts the run may have to wait too: a conversation that goes on first reports the commands that the
 * run before left running in the background, like one that was stopped or paused, in a round of its own without the
 * message. That round can be over before the CLI has read the message and said anything of it, because the message stands
 * behind `get_usage`, for which the CLI asks Anthropic with a login, and that takes seconds (measured with 2.1.354 to
 * 2.1.358). A run that took the end of that round for its own closed the input of an agent that had not begun, and after
 * Resume the task said "Done" and had done nothing (seen from 2026-12-23 on). So once the CLI has named
 * `msg_lifecycle_v1`, which it does at the start of each round, a message counts from the moment in which it was sent.
 */
export class Inbox {
  /** After the end, a message would come too late. */
  closed = false
  /** Our own questions to the CLI that wait for its answer, by their id. */
  readonly #asked = new Map<string, (answer: { response: Json } | { error: string }) => void>()

  /** Asks the running CLI something, like the status of its servers. `null` when it refuses or does not answer in time. */
  ask(process: AgentProcess, request: Json): Promise<Json | null> {
    return this.request(process, request).catch(() => null)
  }

  /** Asks the running CLI something. Fails with its own words when it refuses, ends, or does not answer in time. */
  request(process: AgentProcess, request: Json): Promise<Json> {
    // A CLI that has ended answers nothing, like after the user skipped a sign-in: no waiting for its answer.
    if (this.#gone !== null) return Promise.reject(new Error(this.#gone))
    const id = randomUUID()
    return new Promise((resolve, reject) => {
      this.#asked.set(id, (answer) => ('error' in answer ? reject(new Error(answer.error)) : resolve(answer.response)))
      process.send({ type: 'control_request', request_id: id, request })
      setTimeout(() => {
        if (this.#asked.delete(id)) reject(new Error('Claude did not answer'))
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
    resolve(
      response.subtype === 'error'
        ? { error: String(response.error ?? 'Claude refused it') }
        : { response: response.response ?? {} },
    )
    return true
  }

  /** Why the CLI ended, once it has. */
  #gone: string | null = null

  /** The CLI has ended: what it was asked, and what it is asked after this, gets no answer any more. */
  ended(why: string): void {
    this.#gone = why
    for (const [id, resolve] of this.#asked) {
      this.#asked.delete(id)
      resolve({ error: why })
    }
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
    if (line.startsWith('{"type":"system"') && line.includes('"msg_lifecycle_v1"')) this.#reports = true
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
    const isTaken = frame.state === 'started' || frame.state === 'completed'
    this.#begun ||= isTaken && id === null
    return isTaken ? id : null
  }

  /** The CLI has taken in the message that starts the run. */
  #begun = false

  /** Whether that message is in the conversation. An older CLI, which does not say it, is taken to begin with it. */
  get begun(): boolean {
    return this.#begun || !this.#reports
  }

  /** Whether the CLI still answers a message after the end of this round. */
  get pending(): boolean {
    return this.#reports && this.#waiting.size > 0
  }
}

/**
 * The kinds of jobs that are agents which the CLI started itself: they work like the one of the chat. Only the first was
 * measured (2.1.358). The other kinds are commands, what only watches something, and what runs on another computer.
 */
const OWN_AGENTS: unknown[] = ['local_agent', 'local_workflow', 'in_process_teammate']

/**
 * The commands that the agent runs in the background, which the CLI lists with `background_tasks_changed` whenever they
 * change: a long render, a build, or a watcher that ends when the user has done something outside Vecdo. Like Claude Code
 * itself, a run that may wait does not end with the answer while one of them runs: the CLI wakes the agent when one ends,
 * in another round of the same process. Ending the process would stop them.
 *
 * One that ends while the agent writes its answer has left the list before the `result`, and the CLI wakes the agent
 * right after it. A run that ended there closed the input of an agent that went on, whose tools then all failed, and the
 * task stood still as finished (seen on 2026-12-21). `queued_turn_count` of the result counts only messages of a person.
 * So the run also goes on while the agent has not heard of an end (`#news`), and after any of them has ended until the
 * CLI says that it is idle, which it does only when nothing is left. Several that end together get a round each, of which
 * only the last asks the model. All of it was measured with 2.1.341, 2.1.346 and 2.1.353; an older CLI that does not say
 * its state is waited for only by `#news`.
 */
export class Background {
  readonly #mayWait: boolean
  #jobs: Job[] = []
  /** One of them has ended in this run. */
  #ended = false
  /** One of them has ended after the last request to the model, which takes in all that ended before it. */
  #news = false
  /** What the CLI says about its session. `null` when it does not. */
  #idle: boolean | null = null
  /** The agent has ended its answer, and no other round has begun. */
  #answered = false
  /** What was said last: that the run waits. */
  #waiting = false
  #shown = false

  constructor(mayWait: boolean) {
    this.#mayWait = mayWait
  }

  /** What a line of the CLI says about them: their list, or that the agent works again after it waited. */
  read(line: string): AgentEvent[] {
    // Agents that Claude starts itself report in the same stream, also while the one of the chat waits for them.
    if (line.startsWith('{"type":"stream_event"') || line.startsWith('{"type":"assistant"'))
      return line.includes('"parent_tool_use_id":"') ? [] : this.#works()
    if (!line.includes('"type":"system"')) return []
    // biome-ignore lint/suspicious/noExplicitAny: the format belongs to the CLI and changes between versions
    let message: any
    try {
      message = JSON.parse(line)
    } catch {
      return []
    }
    if (message.type !== 'system') return []
    if (message.subtype === 'session_state_changed') this.#idle = message.state === 'idle'
    if (message.subtype === 'status' && message.status === 'requesting') this.#news = false
    // A new round: one of them ended, or the user wrote something.
    if (message.subtype === 'init') return this.#works()
    if (message.subtype !== 'background_tasks_changed' || !Array.isArray(message.tasks)) return []
    // biome-ignore lint/suspicious/noExplicitAny: see above
    const jobs: Job[] = message.tasks.map((task: any) => ({
      id: String(task.task_id ?? ''),
      title: String(task.description || 'A command in the background'),
      since: Number.isSafeInteger(task.start_time) ? task.start_time : Date.now(),
      ...(OWN_AGENTS.includes(task.task_type) ? { works: true as const } : {}),
    }))
    if (this.#jobs.some(({ id }) => !jobs.some((job) => job.id === id))) {
      this.#ended = true
      this.#news = true
    }
    this.#jobs = jobs
    // When the last one has ended, the CLI wakes the agent at once.
    if (jobs.length === 0) this.#waiting = false
    return [this.#event()]
  }

  /** Whether the run goes on after an answer, because the agent goes on when one of them ends, or has ended. */
  get waits(): boolean {
    return this.#mayWait && (this.#jobs.length > 0 || this.#news || (this.#ended && this.#idle === false))
  }

  /** The agent has ended its answer, and the run waits. Nothing to show while only the CLI has to say that it is idle. */
  waiting(): AgentEvent[] {
    this.#answered = true
    if (this.#jobs.length === 0 && !this.#news) return []
    this.#waiting = true
    return [this.#event()]
  }

  /** Whether the CLI has to go on at once after the answer, or be idle, since nothing runs any more. */
  get due(): boolean {
    return this.#answered && this.#jobs.length === 0
  }

  /** Whether nothing comes any more after the answer, as the CLI says. */
  get over(): boolean {
    return this.due && this.#idle === true && !this.#news
  }

  /** At the end of the run, which also ends them: that nothing runs any more, when something was shown. */
  ended(): AgentEvent[] {
    if (!this.#shown || (this.#jobs.length === 0 && !this.#waiting)) return []
    this.#jobs = []
    this.#waiting = false
    return [this.#event()]
  }

  /** The agent works again. */
  #works(): AgentEvent[] {
    this.#answered = false
    if (!this.#waiting) return []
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
  wakeMs: number,
): AsyncGenerator<AgentEvent> {
  const { process, isLost, fresh } = start()
  if (isLost) yield { type: 'notice', text: CONVERSATION_LOST }
  const parse = claudeParser(input.cwd, input.text)
  const costs = input.key && new CostMeter(fresh)
  const usage = new UsageMeter(fresh)
  const shell = new ShellFolder(input.cwd)
  // A reviewer or the Decider only looks: what it left running ends with it.
  const background = new Background(!input.readOnly)
  /** The steps that go on in the background, whose results are no end of them. */
  const goOn = new Set<string>()
  // When the CLI said on stderr that it could not use the keychain: right after macOS shows its own dialog about it, or
  // before. A login that could not be renewed is renewed outside the guard, and the runner says so itself.
  let keychain = false
  const keychainNotice = (): AgentEvent[] => {
    if (keychain || !KEYCHAIN.test(process.stderr)) return []
    keychain = true
    return [{ type: 'notice', text: KEYCHAIN_CLOSED }]
  }
  /** The start of the conversation, which the CLI said before it had read the message of the run. */
  let early: AgentEvent | null = null
  /** The end of an answer after which the run waits for another round of the CLI. */
  let answered: AgentEvent | null = null
  /** The CLI has begun none and is not idle: its input is ended, so that it ends too. */
  let gaveUp = false
  let late: NodeJS.Timeout | undefined
  const watchTheClock = () => {
    if (!background.due) {
      clearTimeout(late)
      late = undefined
      return
    }
    late ??= setTimeout(() => {
      gaveUp = true
      inbox.closed = true
      void process.finish()
    }, wakeMs).unref()
  }
  const end = async function* (event: AgentEvent): AsyncGenerator<AgentEvent> {
    clearTimeout(late)
    inbox.closed = true
    yield* background.ended()
    // The conversation has to be completely on disk before another turn can continue it.
    await process.finish()
    yield* keychainNotice()
    yield event
  }
  for await (const line of process.lines) {
    yield* keychainNotice()
    if (!line.includes('"type":"stream_event"')) input.log(line) // the full text follows in one piece
    if (line.startsWith('{"type":"system"')) heardSignIns(line, input)
    if (inbox.answered(line)) continue
    const request = requestIn(line)
    if (request) {
      answerRequest(request, input, shell).then(
        (response) => process.send({ type: 'control_response', response }),
        (error: unknown) => {
          // Never no answer, or Claude waits for it for ever, as the re-review of the freedom fixes found: a refusal that
          // says why. When the turn is being stopped, Claude hears that in another way, and this goes nowhere.
          const why = error instanceof Error ? error.message : String(error)
          const message = `Vecdo could not check this, so it did not run (${why}). Try it in another way, or ask the user.`
          try {
            process.send({
              type: 'control_response',
              response: { subtype: 'success', request_id: request.request_id, response: { behavior: 'deny', message } },
            })
          } catch {
            // Claude has ended.
          }
        },
      )
      continue
    }
    shell.read(line)
    yield* usage.read(line)
    if (!input.key) {
      const said = limitsIn(line)
      if (said.length > 0) input.limitsSaid?.(said)
      if (isUnknownCost(line)) process.send(COST_SO_FAR)
    }
    if (costs) {
      yield* costs.read(line)
      // After every answer of the model that used a tool.
      if (line.startsWith('{"type":"user"')) process.send(COST_SO_FAR)
      if (isRefusedKey(line)) {
        process.kill()
        yield { type: 'turn.failed', reason: 'auth', message: `The API key "${input.account.label}" was not accepted` }
        return
      }
      // Nobody is asked about the money any more, so a CLI that does not say what it costs may not spend any.
      if (isNoCost(line)) {
        process.kill()
        const message = `Claude Code does not say what it costs, so Vecdo cannot keep the budget of "${input.account.label}". Update Vecdo, or go on with an account that you sign in to.`
        yield { type: 'turn.failed', reason: 'other', message }
        return
      }
    }
    const taken = inbox.read(line)
    if (early && inbox.begun) {
      yield early
      early = null
    }
    if (taken) {
      yield { type: 'message.read', id: taken }
      continue
    }
    yield* background.read(line)
    // A message of the user that is still in the queue of the CLI gets another round too.
    if (answered && background.over && !inbox.pending) return yield* end(answered)
    watchTheClock()
    for (const { tool, job } of claudeJobs(line)) {
      goOn.add(tool)
      input.goesOn?.(tool, job)
    }
    for (const { tool, ok, printed } of claudeResults(line)) if (!goOn.has(tool)) input.ended?.(tool, ok, printed)
    for (const event of parse(line)) {
      // From this event on the engine takes the message for read. A task that is paused, stopped or cut off in the round
      // of the CLI before that would lose it: the agent has no word of it, and nothing would say it again.
      if (event.type === 'session.started' && !inbox.begun) {
        early = event
        continue
      }
      // Another round answers what came at the end, or the message of the run after the CLI reported what was left.
      if (event.type === 'turn.finished' && inbox.pending) continue
      // The CLI wakes the agent when one of them ends, in another round of the same process.
      if (event.type === 'turn.finished' && background.waits) {
        answered = event
        yield* background.waiting()
        watchTheClock()
        continue
      }
      if (event.type === 'turn.finished' || event.type === 'turn.failed') return yield* end(event)
      yield event
    }
  }
  if (gaveUp && answered) return yield* end(answered)
  throw process.ended('Claude ended without a result')
}

/**
 * Turns the running total of the CLI into what was added each time. A conversation that goes on has cost something before,
 * which the CLI says first. `fresh`: a new one, which has cost nothing yet.
 */
class CostMeter {
  #total: number | null

  constructor(fresh: boolean) {
    this.#total = fresh ? 0 : null
  }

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
    if (this.#total === null && line.startsWith('{"type":"control_response"')) this.#total = costInWords(line)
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

/** What a conversation has cost so far, from the words that answer `SESSION_COST`: "Estimated cost:  $0.0041". */
function costInWords(line: string): number | null {
  const { response } = JSON.parse(line)
  if (response?.request_id !== SESSION_COST.request_id) return null
  const [, usd] =
    /^\s*(?:Estimated|Total) cost:\s*\$([\d,]+(?:\.\d+)?)/m.exec(String(response.response?.text ?? '')) ?? []
  return usd === undefined ? null : Number(usd.replaceAll(',', ''))
}

/** The answer of a CLI that does not know `SESSION_COST`. To `COST_SO_FAR` it has what it costs, or nothing knows it. */
function isUnknownCost(line: string): boolean {
  if (!line.startsWith('{"type":"control_response"') || !line.includes('get_session_cost')) return false
  const { response } = JSON.parse(line)
  return response?.request_id === SESSION_COST.request_id && response.subtype === 'error'
}

/** The windows of Anthropic that count every model, by their names beside an answer. */
const SAID_WINDOWS: Record<string, LimitWindow['period']> = { five_hour: 'session', seven_day: 'week' }

/**
 * How full the limits are, which Anthropic says with each answer of the model and the CLI passes on when it changes
 * (`rate_limit_event`, 2.1.358). Those of one model are left out: nothing there says of which model they are.
 */
export function limitsIn(line: string): SaidLimit[] {
  if (!line.startsWith('{"type":"rate_limit_event"')) return []
  const windows = JSON.parse(line).rate_limit_info?.unifiedWindows
  if (!windows || typeof windows !== 'object') return []
  return Object.entries(SAID_WINDOWS).flatMap(([name, period]) => {
    const { utilization, resetsAt } = windows[name] ?? {}
    if (typeof utilization !== 'number' || !(utilization >= 0)) return []
    if (!Number.isSafeInteger(resetsAt) || resetsAt <= 0) return []
    return [{ period, usedPercent: Math.round(utilization * 1_000) / 10, resetsAt: resetsAt * 1_000 }]
  })
}

/**
 * Why Claude Code has no limits of a login. Its answer to "get_usage" does not say it: when Anthropic refuses the
 * question, the CLI answers with the figures that it had before, as if nothing was (measured with 2.1.358 on 2027-01-01
 * against a pretended Anthropic). Only what it says for finding mistakes names the error, and for how long it will not ask
 * again. That holds for its own process alone, so Vecdo has to keep it. Only these numbers are read, nothing is kept.
 */
export class UsageRefusal {
  #rest = ''
  #status: number | null = null
  #waitMs: number | null = null
  #error = ''
  #words = ''

  /** What it said to people, without all that is for finding mistakes. */
  get words(): string {
    return this.#words.slice(-2_000)
  }

  read(said: string): void {
    const lines = (this.#rest + said).split('\n')
    this.#rest = lines.pop() ?? ''
    for (const line of lines) this.#line(line)
  }

  #line(line: string): void {
    if (!/^\d{4}-\d{2}-\d{2}T\S+ \[[A-Z]+\]/.test(line)) {
      if (line.trim() && !/^\s/.test(line)) this.#words += `${line}\n`
      return
    }
    const wait = /fetchUtilization: (\d{3}) remembered .*not asking again for (\d+)s/.exec(line)
    if (wait) {
      this.#status = Number(wait[1])
      this.#waitMs = Number(wait[2]) * 1_000
      return
    }
    if (!/usage data|\/api\/oauth\/usage/.test(line)) return
    const status = /status(?: code |=)(\d{3})/.exec(line)
    if (status) this.#status = Number(status[1])
    else this.#error = line
  }

  /** `late`: the CLI did not answer in time. */
  problem(late: boolean, now = Date.now()): LimitsProblem {
    if (this.#rest) this.read('\n')
    return limitsProblemOf({ status: this.#status, text: this.#error, waitMs: this.#waitMs, late }, now)
  }
}

/** The answer to `COST_SO_FAR` without what it costs, like that of a CLI that does not know the question any more. */
function isNoCost(line: string): boolean {
  if (!line.includes('"control_response"') || line.includes('"total_cost_usd"')) return false
  return JSON.parse(line).response?.request_id === COST_SO_FAR.request_id
}

/** Claude tries for minutes with a key that is wrong. */
function isRefusedKey(line: string): boolean {
  return line.includes('"subtype":"api_retry"') && JSON.parse(line).error === 'authentication_failed'
}

interface ControlRequest {
  request_id: string
  request: {
    subtype: string
    tool_name: string
    /** What the tool gets, or of `SAYS_WHERE` what the CLI says before it runs, with `cwd`. */
    input: Record<string, unknown>
    tool_use_id?: unknown
  }
}

function requestIn(line: string): ControlRequest | null {
  if (!line.includes('"control_request"')) return null
  const message = JSON.parse(line)
  return message.type === 'control_request' ? message : null
}

/** The tools of Claude Code that read files themselves, which Vecdo checks for files with keys. */
const FILE_TOOLS = ['Read', 'Grep', 'Glob', 'NotebookRead']

/**
 * Where the shell of Claude stands. It keeps a `cd` into a folder of the task for the commands after it, and goes back to
 * the first folder only after one that leads out of those. The CLI says it before each command (`SAYS_WHERE`), also of
 * those that run side by side and of the agents that it started itself (measured with 2.1.358). Of one that does not, it
 * is not known any more after a line that may have left the folder of the task, until the CLI starts anew. That they went
 * back is not believed then either: another command may have run in between.
 */
export class ShellFolder {
  readonly #root: string
  #left = false
  /** What it said of commands that it has not asked about yet, by the id of their tool. */
  readonly #said = new Map<string, string>()

  constructor(root: string) {
    this.#root = root
  }

  /** What the CLI says right before a command. One that is not there any more it leaves for its first folder. */
  says(tool: unknown, folder: unknown): void {
    if (typeof tool !== 'string' || typeof folder !== 'string') return
    if (isAbsolute(folder) && existsSync(folder)) this.#said.set(tool, folder)
  }

  /** The folder of a command that is about to run, as `permit` takes it, before what that one changes. */
  of(command: string, dialect: Dialect, tool = ''): string | undefined | null {
    const said = this.#said.get(tool)
    this.#said.delete(tool)
    const unsaid = this.#left ? null : undefined
    this.#left ||= mayLeave(command, this.#root, dialect)
    return said === undefined ? unsaid : samePath(said, this.#root) ? undefined : said
  }

  /** Its own tool for a worktree takes the whole conversation to another folder. */
  read(line: string): void {
    if (line.includes('"name":"EnterWorktree"')) this.#left = true
  }
}

/** Claude wants to use a tool that needs an answer first. */
async function answerRequest(
  { request_id, request }: ControlRequest,
  { ask, permit, direct, useTool, cwd, readable = [] }: TurnInput,
  folder: ShellFolder,
) {
  if (request.subtype === 'hook_callback') {
    folder.says(request.input?.tool_use_id, request.input?.cwd)
    // Nothing is decided here: the CLI asks for that next.
    return { subtype: 'success', request_id, response: {} }
  }
  if (request.subtype !== 'can_use_tool') {
    return { subtype: 'error', request_id, error: `Not supported by this client: ${request.subtype}` }
  }
  const { tool_name, input } = request
  let response: object = { behavior: 'allow', updatedInput: input }
  if (FILE_TOOLS.includes(tool_name)) {
    if (secretInToolInput(tool_name, input, cwd)) {
      const own = readable.some((folder) => {
        const named = Object.values(input).filter((value): value is string => typeof value === 'string')
        return named.some((value) => value.startsWith(folder))
      })
      response = {
        behavior: 'deny',
        message: own
          ? 'A secret of this task stays out of the conversation. Use it only inside a command, straight from its file, and never print its value.'
          : 'Vecdo keeps files with passwords, keys and tokens from agents. Let the tool that holds a key use it, like git, gh or aws, and ask the user when the work needs one.',
      }
    }
  } else if (tool_name === QUESTION_TOOL) {
    const answers: Record<string, string> = {}
    await Promise.all(
      (input.questions as ClaudeQuestion[]).map(async ({ question, options, multiSelect }) => {
        const choices = options.map(({ label, description }) => ({ label, description: description ?? null }))
        const asked = { title: question, detail: null, options: choices, multiple: multiSelect ?? false }
        answers[question] = await ask(asked, true)
      }),
    )
    response = { behavior: 'allow', updatedInput: { ...input, answers } }
  } else if (typeof input.command === 'string') {
    // Claude Code says in "description" what the command does.
    const about = typeof input.description === 'string' ? input.description : null
    const shell = tool_name === 'PowerShell' ? 'powershell' : 'sh'
    const tool = typeof request.tool_use_id === 'string' ? request.tool_use_id : undefined
    const permission = await permit(input.command, folder.of(input.command, shell, tool), about, shell, tool)
    if (!permission.allowed) response = { behavior: 'deny', message: permission.message }
  } else {
    // A tool of a server it connects to itself: those that only read run, the others ask, like the hub's.
    const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(tool_name) ?? []
    const isDirect = server !== undefined && direct.some(({ name }) => name === server)
    if (isDirect && tool && SIGN_IN_TOOLS.includes(tool)) {
      // Left out of the turn already. Inside the data guard it could not save the sign-in.
      response = {
        behavior: 'deny',
        message: `Sign in to ${server} with sign_in of ${HUB_NAME} instead: Vecdo runs the sign-in outside the data guard.`,
      }
    } else if (isDirect && tool && !onlyReads(tool)) {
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

const thought = (text: string): AgentEvent => ({ type: 'thinking', text })

/** How Claude says with the result of a command that it goes on in the background (2.1.340). */
const IN_BACKGROUND = /^Command running in background with ID: (\w+)/

/** What a line of the CLI says, `null` for one that is no part of its protocol, like a warning. */
function saidIn(line: string): Json | null {
  try {
    return JSON.parse(line)
  } catch {
    return null
  }
}

/** The results of tools in a line, also those of agents that Claude started itself. */
function resultsIn(said: Json | null): Json[] {
  const content = said?.type === 'user' ? said.message?.content : null
  if (!Array.isArray(content)) return []
  return content.filter((block) => block?.type === 'tool_result' && typeof block.tool_use_id === 'string')
}

/**
 * Which steps go on in the background, and as which of the jobs that the CLI lists. It says so once it has listed the job
 * and before the step has its result: of a command that the agent left there, of one that the CLI moved there because its
 * time was over, and of its tool that watches something, also where an agent that it started itself did that (2.1.358). An
 * older one says it only with that result.
 */
export function claudeJobs(line: string): { tool: string; job: string }[] {
  if (line.includes('"subtype":"task_started"')) {
    const { type, tool_use_id, task_id, is_backgrounded } = saidIn(line) ?? {}
    const isSaid = type === 'system' && typeof tool_use_id === 'string' && typeof task_id === 'string'
    return isSaid && is_backgrounded === true ? [{ tool: tool_use_id, job: task_id }] : []
  }
  if (!line.includes('"tool_result"')) return []
  const said = saidIn(line)
  const results = resultsIn(said)
  // What the CLI says of a result besides its words is about the one result of such a line.
  const named = results.length === 1 ? said?.tool_use_result?.backgroundTaskId : undefined
  return results.flatMap((block) => {
    const job = typeof named === 'string' ? named : IN_BACKGROUND.exec(printedIn(block.content))?.[1]
    return job ? [{ tool: block.tool_use_id, job }] : []
  })
}

/** How tools ended, with what they gave the agent, unless they go on in the background (`claudeJobs`). */
export function claudeResults(line: string): { tool: string; ok: boolean; printed: string }[] {
  if (!line.includes('"tool_result"')) return []
  return resultsIn(saidIn(line)).map((block) => ({
    ...{ tool: block.tool_use_id, ok: !block.is_error, printed: printedIn(block.content) },
  }))
}

/** The words of a result, which is a text or a list of blocks with texts and pictures. */
const printedIn = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map((block) => (typeof block?.text === 'string' ? block.text : '')).join('\n')
      : ''

/** What a command of Claude Code itself says that it did, like /compact, which has no words in its result (2.1.358). */
const COMMAND_SAID = /^<local-command-stdout>([\s\S]*)<\/local-command-stdout>$/
/** After /clear, which says nothing at all. */
const CLEARED = 'Cleared. The agent begins anew and does not know any more what was said here before.'

/**
 * Translates the output of `claude --output-format stream-json`. `asked`: the message of the run, which may be a command
 * of Claude Code itself.
 */
export function claudeParser(cwd: string, asked = ''): (line: string) => AgentEvent[] {
  const blocks = new TextBlocks()
  /** What such a command did, where its result does not say it. */
  let did = ''
  /**
   * The words of a round that asked no model. A command of Claude Code itself, like /cost, gives them only in its result,
   * so nothing of it was shown, and the task said "Done". Not a round that the CLI began by itself (`origin`).
   */
  const withoutModel = ({ num_turns, origin, result }: Json): AgentEvent[] => {
    if (num_turns !== 0 || origin) return []
    const text = String(result ?? '').trim() || did || (/^\/\w/.test(asked) ? 'Claude Code did this itself.' : '')
    did = ''
    return text ? [{ type: 'text.delta', text }] : []
  }
  /** Questions, which the user sees themselves, so their results show nowhere either. */
  const hidden = new Set<string>()
  let session: string | undefined
  let failure: AgentEvent | undefined
  /** The last answer was whole, without a tool after which the agent goes on. */
  let whole = false
  /** The last request of the turn: what it sent and got back is what the context window holds now. */
  // biome-ignore lint/suspicious/noExplicitAny: the format belongs to the CLI and changes between versions
  let last: { usage: any; model: string } | undefined
  /** The size of the window of each model. The CLI says it only with a result, so the requests before use the last. */
  const windows = new Map<string, number>()
  /** What was said last about the window, so that the same is not said again. */
  let told = ''
  /** When the limit resets that refused the last request, which the CLI says exactly before its words of it (2.1.358). */
  let resetsAt: number | undefined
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

      case 'conversation_reset':
        did = CLEARED
        return []

      case 'stream_event': {
        const { event } = message
        if (event.type === 'message_start') whole = false
        if (event.type === 'message_delta') whole = event.delta?.stop_reason === 'end_turn'
        if (event.type === 'content_block_start' && event.content_block.type === 'text') blocks.start()
        if (event.type === 'content_block_delta' && event.delta.type === 'text_delta')
          return blocks.delta(event.delta.text)
        // Each block of thinking is a thought of its own.
        if (event.type === 'content_block_start' && event.content_block.type === 'thinking') return [thought('\n\n')]
        if (event.type === 'content_block_delta' && event.delta.type === 'thinking_delta' && event.delta.thinking)
          return [thought(event.delta.thinking)]
        return []
      }

      case 'assistant':
        if (message.error) {
          const text: string = message.message.content.find((c: { type: string }) => c.type === 'text')?.text ?? ''
          const reason = reasonOf(message.error, text)
          failure = {
            type: 'turn.failed',
            reason,
            message: text || message.error,
            ...(reason === 'limit' ? { resetsAt } : {}),
          }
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
            .flatMap((c: { id: string; name: string; input: Record<string, unknown> }): AgentEvent[] => {
              // The user sees the question itself.
              if (c.name === QUESTION_TOOL) {
                hidden.add(c.id)
                return []
              }
              // A skill shows on a line of its own, not among the tools. Its result says whether it worked.
              const skill = c.name === SKILL_TOOL ? skillOf(c.input) : null
              if (skill) return [{ type: 'skill.used', id: c.id, name: skill }]
              return [{ type: 'tool.started', id: c.id, ...describeTool(c.name, c.input, cwd) }]
            }),
        ]

      case 'rate_limit_event': {
        // Also said while something is left, with the window that is the fullest then.
        const { status, resetsAt: at } = message.rate_limit_info ?? {}
        resetsAt = status === 'rejected' && Number.isSafeInteger(at) && at > 0 ? at * 1000 : undefined
        return []
      }

      case 'user':
        if (typeof message.message.content === 'string') {
          const [, said = ''] = COMMAND_SAID.exec(message.message.content) ?? []
          did = stripVTControlCharacters(said).trim() || did
        }
        if (!Array.isArray(message.message.content)) return []
        return message.message.content
          .filter((c: { type: string; tool_use_id: string }) => c.type === 'tool_result' && !hidden.has(c.tool_use_id))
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
        if (!message.is_error) return [...withoutModel(message), ...said, { type: 'turn.finished' }]
        if (message.subtype === 'error_max_budget_usd') {
          // The CLI looks after each answer, so also after the last one, of which nothing is missing (2.1.358).
          if (whole) return [...said, { type: 'turn.finished' }]
          return [...said, { type: 'turn.failed', reason: 'limit', message: 'The budget for this month is used up' }]
        }
        if (failure) return [...said, failure]
        const why = String(message.result ?? message.errors ?? 'Unknown error')
        // Like a login whose token could not be renewed, because the data guard keeps the keychain closed.
        const reason = reasonOf(undefined, why)
        return [...said, { type: 'turn.failed', reason, message: why, ...(reason === 'limit' ? { resetsAt } : {}) }]
      }
    }
    return []
  }
}

const LOGIN_PROBLEM = /Failed to refresh OAuth token|not logged in|please run \/login|claude auth login/i

/** Claude Code's own tool for skills, like `{"skill": "code-review", "args": "…"}` (2.1.340). */
const SKILL_TOOL = 'Skill'

/** The name of the skill that Claude's tool for skills uses. */
function skillOf(input: Record<string, unknown>): string | null {
  const name = input.skill ?? input.command
  return typeof name === 'string' && name.trim() ? name.trim() : null
}

/** Whether a turn runs in the guard of Windows, as a reviewer also does with Full access. */
const inWindowsGuard = (input: TurnInput) => ON_WINDOWS && (!input.unguarded || input.readOnly)

/**
 * The tools a turn leaves out: Git Bash in the guard of Windows, whose commands go through the PowerShell tool there, and
 * Claude's own sign-in tools of the servers it connects to itself (`SIGN_IN_TOOLS`).
 */
/**
 * An agent with the tools of the hub and no other, like Vecdo Bot: none of the CLI's own, so no shell, no files and no
 * web. Nor does it take anything from the folder it runs in, where a task with Full access could put a `CLAUDE.md`, which
 * it would follow like words of Vecdo, or a hook, which would run (both measured with 2.1.353 on 2026-12-20): that is
 * what the empty `--setting-sources` is for. The words of Vecdo take the place of those that tell Claude Code to work on
 * code, which it does not, and which cost about 2,400 tokens in each of its turns.
 */
const NO_TOOLS = ['--tools', '']

function disallowedTools(input: TurnInput): string[] {
  const tools = [
    ...(inWindowsGuard(input) ? ['Bash'] : []),
    ...input.direct.flatMap(({ name }) => SIGN_IN_TOOLS.map((tool) => `mcp__${name}__${tool}`)),
  ]
  return tools.length > 0 ? ['--disallowedTools', tools.join(',')] : []
}

/** What Claude says of one server in `mcp_status`. */
function serverRow(rows: unknown, name: string): { status?: unknown; error?: unknown } | undefined {
  return Array.isArray(rows) ? rows.find((row) => row && typeof row === 'object' && row.name === name) : undefined
}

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
  const limits = usage?.rate_limits?.limits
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
    // Without the internet the CLI answers without them, which does not mean that all is left.
    limitsAt: Array.isArray(limits) || usage?.rate_limits_available === false ? Date.now() : null,
    limits: (limits ?? [])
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

/** The two models that read command lines, by their names in the CLI. Whoever changes one measures it first. */
const MEASURED = ['Sonnet 5.6', 'Opus 5.6'] as const

/** The levels of a model, with ultracode after them when the CLI can run it. */
const withUltracode = (levels: Effort[], workflows: boolean): Effort[] =>
  workflows && levels.includes('xhigh') ? [...levels, 'ultracode'] : levels

const FAILURES: Record<string, Extract<AgentEvent, { type: 'turn.failed' }>['reason']> = {
  billing_error: 'limit',
  authentication_failed: 'auth',
  oauth_org_not_allowed: 'auth',
  account_on_hold: 'auth',
  model_not_found: 'model_unavailable',
  // What no retry clears by itself, like credits that are used up (2.1.346).
  credits_required: 'limit',
  // The provider answered with an error of its own, like 500 or "Overloaded" (529): it passes.
  server_error: 'overloaded',
  overloaded: 'overloaded',
}

/** The words of Claude Code when the usage limit of the plan is reached, like "You've hit your weekly limit · resets 9am". */
const USAGE_LIMIT = /hit your\b|usage limit|limit reached|out of (?:extra )?usage|\bresets?\b|upgrade/i
/** The words of a short limit of requests, which passes by itself: not the usage limit of the plan. */
const SHORT_LIMIT = /\b429\b|rate[_ -]?limit|too many requests|per minute|try again in/i

/**
 * Why Claude Code failed, from the kind it names (`error` of its message) and its words. Its "rate_limit" is both the
 * usage limit of the plan, which waits for its reset or goes on with another account, and a short limit of requests,
 * which passes: only words that clearly say the second make it `rate`, so that a usage limit never counts as passing.
 */
export function reasonOf(
  error: string | undefined,
  text: string,
): Extract<AgentEvent, { type: 'turn.failed' }>['reason'] {
  // A login whose token could not be renewed comes as "invalid_request", seen with 2.1.337.
  if (LOGIN_PROBLEM.test(text)) return (error && FAILURES[error]) || 'auth'
  if (error === 'rate_limit') return !USAGE_LIMIT.test(text) && SHORT_LIMIT.test(text) ? 'rate' : 'limit'
  if (error && FAILURES[error]) return FAILURES[error]
  // A request that trying again cannot fix, like a prompt that is too long.
  if (error === 'invalid_request') return 'invalid'
  if (/usage limit|hit your .{0,24}limit/i.test(text)) return 'limit'
  return kindOf(text) ?? 'other'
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

/** Whether `path` is a folder itself, not a link to one, nor anything else. */
const isRealFolder = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true

/**
 * When anything in `folder` last changed, by the times of the files and folders themselves, never through a link. Now,
 * when something cannot be looked at or there are more than `looks` of them: then the folder is kept.
 */
function lastChange(folder: string, { left }: { left: number }): number {
  let newest = 0
  const waiting = [folder]
  for (let path = waiting.pop(); path !== undefined; path = waiting.pop()) {
    if (left-- <= 0) return Date.now()
    try {
      const kind = lstatSync(path)
      newest = Math.max(newest, kind.mtimeMs)
      if (kind.isDirectory()) for (const name of readdirSync(path)) waiting.push(join(path, name))
    } catch {
      return Date.now()
    }
  }
  return newest
}

/**
 * The files of the first login of Claude Code: its token on Linux and Windows (macOS keeps it in the keychain), and its
 * settings with their copies, which hold the keys of the user's MCP servers too, as may the variables of its settings for
 * every session (#258b).
 */
function defaultLogins(): string[] {
  const home = homedir()
  return [
    join(home, '.claude', '.credentials.json'),
    join(home, '.claude', 'settings.json'),
    join(home, '.claude', 'settings.local.json'),
    join(home, '.claude.json*'),
    join(home, '.claude', '.claude.json*'),
    join(home, '.claude', 'backups'),
  ]
}

/** Where Claude Code keeps its temporary files in turns (`tmpDir`): in the data folder of the engine. */
export const claudeTmpDir = (dataDir: string) => join(dataDir, 'claude-tmp')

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

/**
 * What turns off the metrics and the error reports of Claude Code. Any value but an empty one does, also `0`, so they are
 * left out while telemetry is on. Not CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC, which turns off more than that.
 */
const NO_TELEMETRY = { DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1' }

/** When DO_NOT_TRACK counts for Claude Code, which reads it as yes or no, unlike the two above (tried with 2.1.358). */
const IS_ON = /^(1|true|yes|on)$/i

/** What Claude Code asks with once it takes a code (2.1.358). An older one does not, and then only the browser counts. */
const ASKS_FOR_CODE = /paste code here/i
/** Where Anthropic signs its users in, for a plan and for the Console. */
const SIGN_IN_HOSTS = ['claude.ai', 'claude.com', 'platform.claude.com', 'console.anthropic.com']

/**
 * The page that shows a code, in what `claude auth login` says: the one that it prints, while the one that it opens
 * itself comes back to this computer. https at Anthropic itself, with no user or port in the address, and going nowhere
 * but to the page there that shows the code, when it says where it goes: that of 2.1.358 does not.
 */
export function codePageIn(said: string): string | null {
  if (!ASKS_FOR_CODE.test(said)) return null
  const atAnthropic = (url: string, path: string) => {
    try {
      const { protocol, host, username, password, pathname } = new URL(url)
      return protocol === 'https:' && SIGN_IN_HOSTS.includes(host) && !username && !password && pathname.endsWith(path)
    } catch {
      return false
    }
  }
  const pages = said.match(/https:\/\/[\x21-\x7e]+/g) ?? []
  return (
    pages.find(
      (page) =>
        atAnthropic(page, '/oauth/authorize') &&
        new URL(page).searchParams.getAll('redirect_uri').every((back) => atAnthropic(back, '/oauth/code/callback')),
    ) ?? null
  )
}

/** The code of Claude's page, which has two halves. Claude Code refuses the same, but in words for a terminal (2.1.358). */
function wholeCode(pasted: string): string {
  const code = signInCode(pasted)
  if (/^\d{4,8}$/.test(code)) {
    const why = 'That is a code for the browser, like one from an e-mail. Enter it there.'
    throw new RequestError('invalid', `${why} The page then shows a longer code: paste that one here.`)
  }
  if (!/^[^#]+#[^#]+$/.test(code))
    throw new RequestError('invalid', 'That is not the whole code. Copy all of it, including the # in the middle.')
  return code
}

/** Where the conversations of a folder are for all accounts, by the name that Claude makes from it. */
const historyOf = (historyDir: string, cwd: string) => join(historyDir, 'claude', cwd.replace(/[^a-zA-Z0-9]/g, '-'))

/**
 * Claude keeps conversations in the folder of the account, below a name made from the working folder. That name
 * becomes a link to one folder for all accounts. The working folder belongs to us, so nothing else uses the name.
 */
function shareHistory(historyDir: string, { account, cwd }: TurnInput): string {
  const name = cwd.replace(/[^a-zA-Z0-9]/g, '-')
  if (name.length > 200) throw new Error(`The path of the workspace is too long: ${cwd}`) // Claude shortens it then
  const shared = historyOf(historyDir, cwd)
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
