import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type Server as HttpServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { localhostHostValidation, toNodeHandler } from '@modelcontextprotocol/node'
import { type CallToolResult, createMcpHandler, Server, type Tool } from '@modelcontextprotocol/server'
import { type Account, AGENT_NAMES, isLocalPage, type Turn } from '@vecdo/protocol'
import type { DirectServer } from './adapter.ts'
import { readFileItself } from './as-agent.ts'
import { type Authority, BEYOND, toolOf } from './authority.ts'
import type { BrowserTools } from './browser.ts'
import type { Decisions } from './decisions.ts'
import { toolFate } from './full-permission.ts'
import { SKILL_FATE } from './full-permission-own.ts'
import {
  ADD_SKILL,
  aboutSignIns,
  figmaAppSays,
  HUB,
  NOTHING_NEW,
  onlyReports,
  SEARCH_HISTORY,
  SIGN_IN,
  STEP_NOT_NEEDED,
  taskBrowserInstead,
} from './instructions.ts'
import type { LetDo } from './let-do.ts'
import { namedByAgent, realOrNull } from './locate.ts'
import { withoutSecrets } from './masking.ts'
import { asks, type HubTool, isFigma, type McpServers, onlyReading, ToolFailed, toolName } from './mcp-servers.ts'
import { isInside } from './platform.ts'
import { SKILL_BYTES, type SkillInstaller } from './skill-install.ts'
import { frontMatter } from './skills.ts'
import type { Store } from './store.ts'
import type { TaskTools } from './task-tools.ts'
import { inLine } from './vecdo-bot-lines.ts'

/** The name agents see for the hub. */
export const HUB_NAME = HUB

/** How a tool is shown, like "notes: read_notes", also when it came through the hub. */
export function toolTitle(server: string, tool: string): string {
  const [inner = '', ...rest] = tool.split('__')
  return server === HUB_NAME && rest.length > 0 ? `${inner}: ${rest.join('__')}` : `${server}: ${tool}`
}

/** How much of the arguments of a tool its question has: as much as Vecdo Bot reads of a command (`isShownWhole`). */
const DETAIL_LENGTH = 8_000
const FOUND = 20

/** The engine's own search. It never asks, because it only reads. */
const OWN: Tool[] = [
  {
    name: 'search_history',
    description: SEARCH_HISTORY,
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'One or more words to look for' } },
      required: ['query'],
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'sign_in',
    description: SIGN_IN,
    inputSchema: {
      type: 'object',
      properties: { server: { type: 'string', description: 'The name of the server, like figma' } },
      required: ['server'],
    },
    // It only asks the user; the sign-in itself happens in the browser, in the CLI's own way.
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
]

/** A skill that an agent wrote, which `add_skill` adds after the user said yes. */
const ADD_SKILL_TOOL: Tool = {
  name: 'add_skill',
  description: ADD_SKILL,
  inputSchema: {
    type: 'object',
    properties: {
      folder: { type: 'string', description: 'The folder of the skill in your workspace, with its SKILL.md' },
    },
    required: ['folder'],
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}

/**
 * What the runner does for a sign-in from a task: the CLI that works connects again, or the task goes on later. And it
 * says in the chat what went wrong.
 */
interface Running {
  reconnect(turnId: string, server: string): Promise<boolean>
  goOnAfter(turnId: string, text: string): void
  notice(turnId: string, text: string): void
}

/** The tool of a run of an automation that found nothing to do this time. */
const NOTHING: Tool = {
  name: 'nothing_new',
  description: NOTHING_NEW,
  inputSchema: { type: 'object', properties: {} },
  annotations: { readOnlyHint: true, openWorldHint: false },
}

/** The tool with which a task closes a step of its own that did not run and is not needed any more (let-do.ts). */
const NOT_NEEDED: Tool = {
  name: 'step_not_needed',
  description: STEP_NOT_NEEDED,
  inputSchema: {
    type: 'object',
    properties: {
      step: { type: 'string', description: 'The command or the name of the step, exactly as you were told it' },
      why: {
        type: 'string',
        description:
          'Why it is not needed any more, in a sentence for the user in the language and the way they want to be talked to',
      },
    },
    required: ['step', 'why'],
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
}

/** Tools of the browser that only go to a page, which a run that only reports needs to read the web. */
const GOES_TO_PAGE = new Set(['browser_open', 'browser_history'])

/**
 * Whether a tool of another server, like new_page of chrome-devtools, opens a page of this computer and nothing else, like
 * the app that the task runs on localhost or a file. That needs no permission, as the owner decided on 2026-12-10, like in
 * the browser of the task.
 */
export function opensPageHere(tool: string, args: Record<string, unknown>): boolean {
  if (!/(^|_)(new_page|navigate|navigate_page|goto|open|open_page|open_url|tab_new|new_tab)$/i.test(tool)) return false
  const addresses = Object.values(args).filter(
    (value): value is string => typeof value === 'string' && /^[a-z][\w+.-]*:/i.test(value),
  )
  // Only pages of a server here, like the browser of the task: never file:, with which a page could show a file with keys.
  return addresses.length > 0 && addresses.every((address) => /^https?:\/\//i.test(address) && isLocalPage(address))
}

/** The tools of Vecdo Bot (vecdo-bot-tools.ts), for its chat and for no other. */
interface BotHub {
  is(chatId: string): boolean
  tools: { tools: Tool[]; call(caller: Caller, name: string, args: Record<string, unknown>): Promise<CallToolResult> }
}

interface Caller {
  turn: Turn
  projectId: string
  /** The run of an automation that this turn is, when Vecdo started it. */
  runId: string | null
  /** A run that only reads and reports: tools that may change something are refused, not asked. */
  onlyReads: boolean
}

/**
 * One MCP server on this computer for all agents. It has the engine's own tools and those of the servers the user has
 * added, so every account and every agent has the same ones, and a login is needed only once. A tool that may change or
 * delete something asks the user first.
 */
export class Hub {
  readonly #store: Store
  readonly #decisions: Decisions
  readonly #servers: McpServers
  readonly #callers = new Map<string, Caller>()
  /** The tools for the tasks of Vecdo, which need the runner, which is made after the hub. */
  #tasks: TaskTools | null = null
  #gate: Pick<Authority, 'spreads'> | null = null
  #steps: Pick<LetDo, 'hasOpen' | 'notNeeded'> | null = null
  /** The tools for the browser of a task, which the app hosts. */
  #browser: BrowserTools | null = null
  /** The runner, which is made after the hub. */
  #running: Running | null = null
  /** What adds skills, for `add_skill`. */
  #skills: SkillInstaller | null = null
  #bot: BotHub | null = null
  /** The names agents see, and what they stand for. */
  #names = new Map<string, HubTool>()
  #namesOf = -1
  #http: HttpServer | undefined
  #url = ''

  constructor(parts: { store: Store; decisions: Decisions; servers: McpServers }) {
    this.#store = parts.store
    this.#decisions = parts.decisions
    this.#servers = parts.servers
  }

  get url(): string {
    return this.#url
  }

  /** The servers that the CLIs connect to themselves, which this hub does not. */
  direct(): DirectServer[] {
    return this.#servers.direct()
  }

  /** What a CLI said, at the start of a turn, about the sign-in of its login to a server it connects to itself. */
  heard(accountId: string, server: string, signedIn: boolean): void {
    this.#servers.heard(accountId, server, signedIn)
  }

  /** The servers that the CLIs connect to themselves, to which this login is known not to be signed in. */
  signedOut(accountId: string): DirectServer[] {
    return this.#servers.signedOut(accountId)
  }

  /**
   * What the agent of a turn is told about the servers like Figma that its account cannot use now: those its login has
   * not signed in to, and those its CLI cannot use at all, with the Figma app's server, which reads without a sign-in.
   */
  async aboutSignIns(account: Account): Promise<string> {
    // With an API key, Vecdo signs in to nothing: only a login can.
    const signedOut = this.#servers.canSignIn(account.id) ? this.#servers.signedOut(account.id) : []
    const lockedOut = this.#servers.lockedOut(account.id)
    if (signedOut.length === 0 && lockedOut.length === 0) return ''
    const figma = [...signedOut, ...lockedOut].some(({ url }) => isFigma(url))
    return aboutSignIns({
      ...{ signedOut: signedOut.map(({ name }) => name), lockedOut: lockedOut.map(({ name }) => name) },
      ...{ login: account.label, cli: AGENT_NAMES[account.family], figma },
      figmaApp: figma ? await this.#servers.figmaApp() : { name: null, answers: null, installed: false },
    })
  }

  /** What marks a task that reads the words of one that read text from outside. */
  useGate(gate: Pick<Authority, 'spreads'>): void {
    this.#gate = gate
  }

  /** The steps of a task that did not run, which its agent may close when they are not needed any more. */
  useSteps(steps: Pick<LetDo, 'hasOpen' | 'notNeeded'>): void {
    this.#steps = steps
  }

  useTasks(tools: TaskTools): void {
    this.#tasks = tools
  }

  useBrowser(tools: BrowserTools): void {
    this.#browser = tools
  }

  useRunner(running: Running): void {
    this.#running = running
  }

  useBot(bot: BotHub): void {
    this.#bot = bot
  }

  /** The turn of Vecdo Bot has only its own tools: none of other agents, of the browser or of MCP servers. */
  #botOf(caller: Caller | null): BotHub['tools'] | null {
    return caller && this.#bot?.is(caller.turn.chatId) ? this.#bot.tools : null
  }

  useSkills(installer: SkillInstaller): void {
    this.#skills = installer
  }

  async start(): Promise<void> {
    const validHost = localhostHostValidation()
    const mcp = toNodeHandler(
      createMcpHandler(({ authInfo }) => this.#serverFor(this.#callers.get(authInfo?.token ?? '') ?? null)),
    )
    this.#http = createServer((request, response) => {
      if (!validHost(request, response)) return
      this.#route(request, response, mcp).catch((error) => {
        console.error('The hub could not answer', error)
        if (!response.headersSent) response.writeHead(500).end()
      })
    })
    this.#http.listen(0, '127.0.0.1')
    await once(this.#http, 'listening')
    this.#url = `http://127.0.0.1:${(this.#http.address() as AddressInfo).port}`
  }

  /** Where the browser comes back to after the sign-in of a server. */
  get callbackUrl(): string {
    return `${this.#url}/callback`
  }

  /**
   * A key for the agents of one turn. The turn's tools stop working with `close`. `run`: the run of an automation that
   * the turn is, and whether it only reads and reports.
   */
  open(turn: Turn, run: { id: string | null; onlyReads: boolean } | null = null): string {
    const { workspaceId } = this.#store.getChat(turn.chatId)
    const { projectId } = this.#store.getWorkspace(workspaceId)
    const token = randomBytes(24).toString('base64url')
    this.#callers.set(token, { turn, projectId, runId: run?.id ?? null, onlyReads: run?.onlyReads ?? false })
    return token
  }

  close(token: string): void {
    this.#callers.delete(token)
  }

  async stop(): Promise<void> {
    if (!this.#http) return
    const closed = once(this.#http, 'close')
    this.#http.close()
    this.#http.closeAllConnections()
    await closed
  }

  async #route(
    request: IncomingMessage,
    response: ServerResponse,
    mcp: ReturnType<typeof toNodeHandler>,
  ): Promise<void> {
    const url = new URL(request.url ?? '/', this.#url)
    if (url.pathname === '/callback') {
      const waited = this.#servers.callback(url.searchParams)
      response.writeHead(waited ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' })
      response.end(
        waited ? '<p>Signed in. You can close this page and go back to Vecdo.</p>' : '<p>Nobody waits for this.</p>',
      )
      return
    }
    if (url.pathname !== '/mcp') return void response.writeHead(404).end()
    const token = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1] ?? ''
    // Not 401, which would make agents look for a sign-in.
    if (!this.#callers.has(token)) return void response.writeHead(403).end('This turn has ended')
    Object.assign(request, { auth: { token, clientId: HUB_NAME, scopes: [] } })
    await mcp(request, response)
  }

  #serverFor(caller: Caller | null): Server {
    const server = new Server({ name: HUB_NAME, version: '0.0.0' }, { capabilities: { tools: {} } })
    server.setRequestHandler('tools/list', async () => ({
      tools: this.#botOf(caller)?.tools ?? [
        ...(caller?.runId ? [NOTHING] : []),
        ...(await this.#tools()),
        ...(caller && this.#steps?.hasOpen(caller.turn.chatId) ? [NOT_NEEDED] : []),
      ],
    }))
    server.setRequestHandler('tools/call', async ({ params }) =>
      this.#call(caller, params.name, params.arguments ?? {}).catch((error: unknown) =>
        failure(error instanceof Error ? error.message : String(error)),
      ),
    )
    return server
  }

  async #tools(): Promise<Tool[]> {
    this.#namesOf = this.#servers.version
    const names = new Map<string, HubTool>()
    for (const found of await this.#servers.tools()) names.set(toolName(found.server, found.tool.name), found)
    this.#names = names
    const own = [
      ...OWN,
      ...(this.#skills ? [ADD_SKILL_TOOL] : []),
      ...(this.#tasks?.tools ?? []),
      ...(this.#browser?.tools ?? []),
    ]
    const offered = [...names].filter(([, found]) => !this.#besideTaskBrowser(found))
    return [...own, ...offered.map(([name, { tool }]) => ({ ...tool, name }))]
  }

  /**
   * Whether a tool belongs to a server with a browser of its own, like chrome-devtools, while the app of Vecdo is open.
   * Then it is not offered, as the owner decided on 2026-12-11 (4a): the browser of the task is the browser for checks,
   * which the user sees in the panel, and no agent asks to use another one beside it. It is back when the app is closed,
   * which is when the browser tools tell agents to use it.
   */
  #besideTaskBrowser(found: HubTool): boolean {
    return found.ownBrowser && this.#browser?.appOpen === true
  }

  async #call(caller: Caller | null, name: string, args: Record<string, unknown>): Promise<CallToolResult> {
    if (!caller) return failure('This turn has ended')
    // First of all, so that a name that the bot was never shown reaches nothing either.
    const bot = this.#botOf(caller)
    if (bot) return bot.call(caller, name, args)
    if (name === 'search_history') return this.#searchHistory(caller, String(args.query ?? ''))
    if (name === 'sign_in') return this.#signIn(caller, String(args.server ?? '').trim())
    if (name === 'add_skill' && this.#skills) {
      // A run of an automation that only reports changes nothing, also not the skills of the user.
      if (caller.onlyReads) return failure(onlyReports('add a skill'))
      return this.#addSkill(caller, this.#skills, String(args.folder ?? '').trim())
    }
    if (name === NOTHING.name && caller.runId) {
      this.#store.markNothing(caller.runId)
      return text('Noted. When this turn ends, Vecdo puts this run away. End now with one short line.')
    }
    if (name === NOT_NEEDED.name && this.#steps)
      return this.#notNeeded(caller, this.#steps, String(args.step ?? '').trim(), String(args.why ?? '').trim())
    const own = [...(this.#tasks?.tools ?? []), ...(this.#browser?.tools ?? [])].find((tool) => tool.name === name)
    // One more look at a time to come that only reads too, which a run of an automation does not need: it comes again.
    const isLook = name === 'follow_up' && args.changes !== true && caller.runId === null
    if (own && caller.onlyReads && own.annotations?.readOnlyHint !== true && !GOES_TO_PAGE.has(name) && !isLook) {
      return failure(onlyReports(`use ${name}`))
    }
    if (this.#tasks?.has(name)) return this.#tasks.call(caller, name, args)
    if (this.#browser?.has(name)) return this.#browser.call(caller, name, args)
    if (!this.#names.has(name) || this.#namesOf !== this.#servers.version) await this.#tools()
    const found = this.#names.get(name)
    if (!found) return failure(`There is no tool ${name}`)
    // A CLI that listed the tools while the app was closed still has this one: it hears where to go instead.
    if (this.#besideTaskBrowser(found)) return failure(taskBrowserInstead(found.server))
    // A tool that says it may change something is refused at once. One that says it only reads is still asked about
    // while its server is not trusted, since a server could say that of any tool.
    if (caller.onlyReads && !onlyReading(found.tool, found.url)) {
      return failure(onlyReports(`use ${found.tool.name} of ${found.server}`))
    }
    // A page of this computer opens without a question, but only with a server that the user trusts, as the review of
    // #167 asked, since an untrusted one could do anything with a tool of that name.
    if (asks(found.tool, found) && !(found.trusted && opensPageHere(found.tool.name, args))) {
      // The server says this tool only reads. Once trusted, all such tools of it run without asking.
      const trust =
        !found.trusted && !asks(found.tool, { ...found, trusted: true })
          ? { server: found.server, trust: () => void this.#servers.trust(found.id, true) }
          : null
      const shown = this.#decisions.hideIn(caller.turn, args)
      const { detail, cut } = toolDetail(shown, args)
      const { name: tool, annotations } = found.tool
      const deletes = annotations?.destructiveHint
      const permission = await this.#decisions.allowTool(caller.turn, `Use ${tool} of ${found.server}`, detail, trust, {
        onPhone: 'same',
        reach: toolOf(tool, { trusted: found.trusted, deletes }),
        fate: toolFate(tool, { deletes, args }),
        whole: `${found.server}: ${tool}\n${JSON.stringify(shown, null, 2)}`,
        cut,
      })
      if (!permission.allowed) return failure(permission.message)
      const { used = [] } = permission
      try {
        const result = await this.#servers.call(found.server, found.tool.name, args)
        this.#store.endAside(used, result.isError ? 'failed' : 'well')
        return result
      } catch (error) {
        // Any other error, like when no answer came in time, leaves open what it did.
        if (error instanceof ToolFailed) this.#store.endAside(used, 'failed')
        throw error
      }
    }
    return this.#servers.call(found.server, found.tool.name, args)
  }

  /** A task closes a step of its own that did not run. It allows nothing, and says what it could have meant. */
  #notNeeded({ turn }: Caller, steps: Pick<LetDo, 'notNeeded'>, step: string, why: string): CallToolResult {
    if (!why) return failure('Say in why, for the user, why it is not needed any more.')
    const done = steps.notNeeded(turn.chatId, step || null, why)
    if ('closed' in done) return text('Closed. Nobody is asked about it any more, and the user sees your reason.')
    const open = done.open.map(({ title, detail }) => `- ${inLine(detail ?? title, 300)}`)
    return failure(
      open.length === 0 ? 'No step of this task is open.' : `Which one? Give its line as it is:\n${open.join('\n')}`,
    )
  }

  /**
   * A login of a task signs in to a server that its CLI connects to itself, like Figma: the user is asked in the chat, the
   * CLI signs in in the browser, and then connects again while the agent works, or the task goes on by itself after its
   * answer, when the CLI starts again with the sign-in.
   */
  async #signIn({ turn }: Caller, name: string): Promise<CallToolResult> {
    const server = this.#servers.direct().find((each) => each.name === name.toLowerCase())
    if (!server) {
      const direct = this.#servers.direct().map((each) => each.name)
      return failure(
        `${name || 'That'} is not a server that your CLI connects to itself${direct.length > 0 ? `; those are: ${direct.join(', ')}` : ''}. The tools of the others come from ${HUB_NAME}; when one wants a sign-in, ask the user to sign in in Settings › MCP and skills.`,
      )
    }
    const account = this.#store.getAccount(turn.accountId)
    const cli = AGENT_NAMES[account.family]
    if (!this.#servers.canSignIn(account.id)) {
      const why =
        account.kind === 'key'
          ? `Vecdo signs in to ${server.name} only for an account that the user signs in to, and this task runs with an API key`
          : `${server.name} lets only certain apps sign in, and ${cli} is not one of them`
      const instead = isFigma(server.url) ? figmaAppSays(await this.#servers.figmaApp()) : null
      return failure(
        `${why}, so it cannot use it here. ${instead ?? 'Say in your final answer that a task on an account of Claude Code or Codex can do this.'}`,
      )
    }
    if ((await this.#servers.isSignedIn(server.name, account.id)) === true)
      return this.#goOn(turn, server.name, account.label)
    const answer = await this.#decisions.signIn(turn, { server: server.name, login: account.label, cli })
    if (!answer.signIn) return text(answer.told)
    const result = await this.#servers.signInLogin(server.name, account.id).catch((error: unknown) => {
      throw new Error(`The sign-in did not start: ${error instanceof Error ? error.message : String(error)}`)
    })
    if (result.error) {
      // In the chat, in the words of the CLI, and not only in what the agent makes of it.
      this.#running?.notice(
        turn.id,
        `${account.label} could not sign in to ${server.name}. ${cli} said: ${result.error}`,
      )
      return failure(
        `${account.label} could not sign in to ${server.name}. ${cli} said: ${result.error}. Tell the user so in plain words; it is in the chat as well. Go on without it, and say in your final answer what needs it.`,
      )
    }
    if (!result.signedIn)
      return failure(
        `${account.label} did not sign in to ${server.name}: the user closed the page or skipped it. Go on without it, and say in your final answer what needs it.`,
      )
    return this.#goOn(turn, server.name, account.label)
  }

  /**
   * A skill that the agent wrote in its workspace goes to the skills of the user for every project, as the owner chose on
   * 2026-12-10 (8A), after the user said yes: it changes a folder outside the workspace.
   */
  async #addSkill({ turn }: Caller, installer: SkillInstaller, folder: string): Promise<CallToolResult> {
    const { workspaceId } = this.#store.getChat(turn.chatId)
    const workspace = this.#store.getWorkspace(workspaceId).path
    const inWorkspace = failure(`Give the folder of the skill in your workspace, ${workspace}`)
    // Before anything looks at it: a path of another computer would sign the user in to that server.
    const path = namedByAgent(folder || '.', workspace)
    if (path === null) return inWorkspace
    // Where the folder really is: a link in the workspace must not lead out of it, like to the folder of another
    // account, because the engine reads and copies outside the data guard.
    const [real, own] = [realOrNull(path), realOrNull(workspace)]
    if (!real || !own || !isInside(own, real)) return inWorkspace
    // A copy made in the guard, as the agent could read the folder itself: only that is read, shown to the user and
    // added, whatever the agent does with its folder while the question waits, like a link or a pipe in its place.
    const id = randomUUID()
    let staged: string
    try {
      staged = await installer.stage(id, real)
    } catch (error) {
      return failure(error instanceof Error ? error.message : String(error))
    }
    let used: string[] = []
    try {
      const written = readFileItself(join(staged, 'SKILL.md'), { most: SKILL_BYTES })
      if (written === null) return failure(`There is no SKILL.md in ${path}`)
      const { name, description } = frontMatter(written)
      if (!name || !description)
        return failure('Its SKILL.md needs a name and a description of when to use it, in the front matter at its top')
      const title = `Add the skill ${name} for every project`
      const permission = await this.#decisions.allowTool(
        turn,
        title,
        `${description}\n\nFrom ${path}, into ~/.agents/skills, where every agent of every account reads it.`,
        null,
        {
          onPhone: { title, detail: description, rest: 'Every agent then reads it. Your computer says where it is.' },
          // What an agent of Vecdo Bot's tasks adds for every project is asked, also where the project has Full access.
          ...{ alsoFull: this.#store.ledByBot(turn.chatId), reach: BEYOND },
          fate: SKILL_FATE,
          // Its words say what it is for, and not what is in it.
          exact: installer.digestOf(id),
        },
      )
      if (!permission.allowed) return failure(permission.message)
      used = permission.used ?? []
      // After the answer, which may take long: the copy is still the folder that was made, with no link in it.
      installer.checkStaged(id)
      await installer.look(id, { folder: staged })
      const [added] = await installer.add(id, [name], undefined, true)
      this.#store.endAside(used, 'well')
      if (added) installer.noteWritten(added, 'an agent in Vecdo')
      return text(
        `The skill ${name} is added for every project. Every agent of every account has it from its next message.`,
      )
    } catch (error) {
      this.#store.endAside(used, 'failed')
      // In Vecdo's own words: what the system said, with its paths, goes to the log.
      if (!(error instanceof Error && 'syscall' in error))
        return failure(error instanceof Error ? error.message : String(error))
      console.error('A skill of an agent could not be added', error)
      return failure('The skill could not be added: Vecdo could not copy it into ~/.agents/skills')
    } finally {
      await installer.unstage(id)
    }
  }

  /** After a sign-in: the CLI that works connects again, or else the task goes on by itself after this answer. */
  async #goOn(turn: Turn, server: string, login: string): Promise<CallToolResult> {
    if (await this.#running?.reconnect(turn.id, server).catch(() => false))
      return text(
        `${login} is signed in to ${server}. Its tools are there now, named like mcp__${server}__…: go on with them.`,
      )
    this.#running?.goOnAfter(
      turn.id,
      `${login} is signed in to ${server} now, and its tools are there. Go on with what needed them.`,
    )
    return text(
      `${login} is signed in to ${server}, but your CLI gets its tools only when it starts again. End your answer now with a short line that you go on with ${server}: Vecdo then goes on by itself, with its tools.`,
    )
  }

  #searchHistory({ projectId, turn }: Caller, query: string): CallToolResult {
    const found = this.#store.searchHistory(projectId, query, FOUND, turn.id)
    if (found.length === 0) return text(`Nothing with "${query}" in this project.`)
    // What the user wrote to Vecdo Bot is from nowhere else.
    for (const { chatId, turnId, what } of found)
      if (what !== 'asked' || !this.#bot?.is(chatId)) this.#gate?.spreads(chatId, turn.chatId, turnId)
    const day = (at: number) => new Date(at).toISOString().slice(0, 10)
    const lines = found.map(
      ({ task, branch, at, what, text, onPhone }) =>
        `## ${task} (branch ${branch}, ${day(at)}), ${what}${onPhone ? ' on their phone' : ''}:\n${withoutSecrets(text).slice(0, 1_500)}`,
    )
    return text(lines.join('\n\n'))
  }
}

/**
 * The arguments of a tool, for its question. `shown`: the same without its passwords and keys, which are hidden before
 * anything is cut, or half of a key would stay. `cut`: they are long, so it does not show all of them. That goes by what
 * the tool gets and not by what is left of it, because what looks like a long key may hide anything, and it is cut about
 * where it would be with that, so that nothing looks whole that is not.
 */
export function toolDetail(
  shown: Record<string, unknown>,
  args: Record<string, unknown>,
): { detail: string; cut: boolean } {
  const detail = JSON.stringify(shown, null, 2)
  const hidden = Math.max(0, JSON.stringify(args, null, 2).length - detail.length)
  if (detail.length + hidden <= DETAIL_LENGTH) return { detail, cut: false }
  return { detail: `${detail.slice(0, Math.max(DETAIL_LENGTH - hidden, DETAIL_LENGTH / 4))}…`, cut: true }
}

const text = (words: string): CallToolResult => ({ content: [{ type: 'text', text: words }] })

const failure = (words: string): CallToolResult => ({ ...text(words), isError: true })
