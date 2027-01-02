import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { closeSync, constants, fstatSync, mkdirSync, openSync, readSync, statSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import {
  auth as authorize,
  type CallToolResult,
  Client,
  type OAuthClientMetadata,
  type OAuthClientProvider,
  type OAuthDiscoveryState,
  OAuthError,
  ProtocolError,
  ProtocolErrorCode,
  SdkError,
  SdkErrorCode,
  SdkHttpError,
  type StoredOAuthClientInformation,
  type StoredOAuthTokens,
  StreamableHTTPClientTransport,
  type StreamableHTTPClientTransportOptions,
  type Tool,
  type Transport,
  UnauthorizedError,
} from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import {
  type Account,
  AGENT_NAMES,
  type Change,
  type Family,
  type FoundMcpServer,
  GOOGLE_SERVERS,
  type GoogleServer,
  googleServerAt,
  type McpLogin,
  type McpServer,
  type Params,
  RequestError,
} from '@vecdo/protocol'
import type { AgentAdapter, CliServer, DirectServer } from './adapter.ts'
import { onlyReads } from './adapters/servers.ts'
import { asSaid, cleanEnv } from './agent-process.ts'
import { giveWay, givingWay } from './give-way.ts'
import type { Guard } from './guard.ts'
import { cliMaintenance, ensureCliReady } from './install.ts'
import { isWindows, startable } from './platform.ts'
import type { Secrets } from './secrets.ts'
import type { Asker } from './sign-ins.ts'
import type { Store, StoredMcpServer } from './store.ts'
import { cachesIn } from './task-caches.ts'

const CONNECT_TIMEOUT_MS = 30_000
/** The same on Windows for a server that npx and the like download first, which took 18 to 30 seconds on one of GitHub. */
const DOWNLOAD_TIMEOUT_MS = 120_000
const LOGIN_TIMEOUT_MS = 5 * 60_000
/** How long agents wait for servers that are still connecting, before they get the tools of the others. */
const LIST_WAIT_MS = 5_000
const TOOLS_FRESH_MS = 60_000
const RETRY_AFTER_MS = 30_000
/**
 * A server on this computer answers or refuses at once, so one that failed is tried again for every agent and waited for
 * this long: the agent that starts right after the user opened its app, like Figma, gets its tools.
 */
const LOCAL_WAIT_MS = 1_000
/** A tool may take long. It only fails when it stops reporting progress for this long. */
const CALL_TIMEOUT_MS = 10 * 60_000
const ERROR_LENGTH = 500
/** The client secrets of Google have 24 letters and more, and one is known by its first ones. */
const CLIENT_SECRET_START = 20

/** Agents add their own name in front of a tool, so the whole has to stay short. */
const NAME_LENGTH = 44

/**
 * Servers that let only certain apps sign in, like Figma, which refuses Vecdo. As the owner decided, the CLIs on their
 * list connect to them themselves, with their own sign-in, like in other apps that run these CLIs. The hub does not.
 */
const FIGMA = /^https:\/\/mcp\.figma\.com\//
const DIRECT = [FIGMA]
export const isDirect = (url: string | null) => url !== null && DIRECT.some((address) => address.test(url))
/** Figma's own server, whose desktop app has a server of its own too. */
export const isFigma = (url: string | null) => url !== null && FIGMA.test(url)
const DIRECT_NOTE =
  'Figma lets only certain apps sign in. Once it is added here, Claude Code and Codex connect to it themselves, each with its own Figma sign-in, like in other apps. Its tools that may change something ask you first.'
/** The server of the Figma desktop app, which needs no sign-in, for those who add it themselves. */
const FIGMA_APP = 'http://127.0.0.1:3845/mcp'
/** The address of the Figma app's server, also as Figma's own guides write it, with localhost. */
export const isFigmaApp = (url: string | null) =>
  url !== null && /^http:\/\/(127\.0\.0\.1|localhost):3845\/mcp\/?$/.test(url)
/** A server on this computer, which answers or refuses at once. */
const isLocal = (url: string | null) =>
  url !== null && /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/.test(url)
/**
 * Suggested when the Figma app is on this computer, as the owner chose on 2026-12-10 (2A): the hub connects to it, with
 * no sign-in, for every agent, also those Figma does not let in, like Antigravity. It can only read designs.
 */
const FIGMA_APP_NOTE =
  'The Figma app on this computer has a server of its own. It needs no sign-in and works for every agent, also Antigravity, while Figma is open with the desktop server of Dev Mode on (⇧D). It reads designs, without asking, and needs a Dev or Full seat of a paid or education plan.'
/** What helps when the Figma app's server does not answer. */
const FIGMA_APP_HINT =
  'The Figma desktop app does not answer. Open it, go to Dev Mode (⇧D) and turn on the desktop MCP server.'

/** Headers that say which app calls. Vecdo speaks as itself, so it leaves out those another app set up for itself. */
const IDENTIFYING = /^(user-agent|x-source|x-client[\w-]*|x-[\w-]*plugin[\w-]*)$/i

/** A name the hub can use for a server of a CLI: small letters, digits and hyphens. `null` for the hub's own. */
export function serverName(name: string): string | null {
  const clean = name
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30)
  return clean && clean !== 'vecdo' ? clean : null
}

/** How the hub takes over a server of a CLI: without the headers that name another app. */
export function takeOver(server: CliServer): CliServer {
  const headers = Object.fromEntries(Object.entries(server.headers).filter(([name]) => !IDENTIFYING.test(name)))
  return { ...server, headers }
}

/** What agents call a tool of a server: unique and short, like "figma__get_file". */
export function toolName(server: string, tool: string): string {
  const name = `${server}__${tool}`.replace(/[^\w-]/g, '_')
  if (name.length <= NAME_LENGTH) return name
  const hash = createHash('sha256').update(name).digest('hex').slice(0, 6)
  return `${name.slice(0, NAME_LENGTH - 7)}_${hash}`
}

/**
 * Whether the user is asked before an agent uses a tool: always for a server the user does not trust, since a server could
 * say of any tool that it only reads; for a trusted one, unless the tool says it changes nothing. The Figma app's server
 * says nothing about its tools, so those whose names say they only read run without asking, like those of Figma's own
 * server, which the CLIs connect to themselves (`onlyReads`).
 */
export function asks(tool: Tool, server: { trusted: boolean; url: string | null }): boolean {
  if (readsByName(tool, server.url)) return false
  if (!server.trusted) return true
  return tool.annotations?.readOnlyHint !== true && tool.annotations?.destructiveHint !== false
}

/** Whether a tool only reads, as it says itself, or by its name for the Figma app's server. */
export const onlyReading = (tool: Tool, url: string | null) =>
  tool.annotations?.readOnlyHint === true || readsByName(tool, url)

const readsByName = (tool: Tool, url: string | null) => isFigmaApp(url) && onlyReads(tool.name)

/** A tool of a server that the hub connects to, with what the hub has to know of its server. */
export interface HubTool {
  server: string
  id: string
  trusted: boolean
  url: string | null
  tool: Tool
  /** Its server brings a browser of its own, see `bringsBrowser`. */
  ownBrowser: boolean
}

/**
 * The server of the Figma app, which reads designs without a sign-in: its name when it is added, whether it answers
 * (`null` while that is not known yet), and whether the app is on this computer.
 */
export interface FigmaApp {
  name: string | null
  answers: boolean | null
  installed: boolean
}

/** What the engine knows of the sign-in of a login to a server that the CLIs connect to themselves. */
interface SignIn {
  state: Exclude<McpLogin['state'], 'unsupported'>
  checkedAt: number | null
  /** Why its last sign-in did not work, in the words of its CLI. */
  error?: string | null
}

/** The sign-ins of the logins to one server that run now, one after the other, and what stops them. */
interface Signing {
  current: AbortController | null
  stopped: boolean
  /** The kinds of agents whose CLI it signs in with. `null` until it knows which logins it goes through. */
  families: Set<Family> | null
}

/** The sign-in to a server that the engine connects to itself, while its page is open in the browser. */
interface OpenSignIn {
  by: Asker
  stop: AbortController
  /** Once nothing of it goes on any more, however it ended. */
  ended: Promise<void>
}

/** What the engine knows about a server while it runs. */
interface Live {
  status: McpServer['status']
  error: string | null
  tools: Tool[]
  listedAt: number
  client: Client | null
  connecting: Promise<void> | null
  triedAt: number
  /** The end of what a program said on stderr, which often says why it failed. */
  stderr: string
}

interface Options {
  store: Store
  secrets: Secrets
  /** They know the servers the user has set up in their CLIs. */
  adapters: Record<Family, AgentAdapter>
  /** A server that is a program runs inside it, like the agents. */
  guard: Guard
  /** The folders of the programs, one each. */
  folder: string
  /** Vecdo's data folder, to check whether a CLI is currently being updated. */
  dataDir?: string
  /** Where the browser comes back to after a sign-in. */
  callbackUrl(): string
  openBrowser(url: string): Promise<void>
  /** Whether the Figma desktop app is on this computer, whose own server is suggested then. */
  figmaApp?(): boolean
  /** The servers that sign in with an OAuth client of the user's own: Google's, or others in tests. */
  google?: readonly GoogleServer[]
}

/** A server on this computer, which gives way like the agents that use it, with what it starts, like a browser. */
class ServerTransport extends StdioClientTransport {
  override async start(): Promise<void> {
    await super.start()
    giveWay(this.pid)
  }
}

/** A tool of a server that surely did not work: it was never called, or its server said so. */
export class ToolFailed extends Error {}

const failed = (error: unknown): never => {
  throw new ToolFailed(error instanceof Error ? error.message : String(error), { cause: error })
}

/** The codes with which the SDK also says itself that an answer does not fit the schema of its tool. */
const OF_ANSWERS: number[] = [ProtocolErrorCode.InvalidParams, ProtocolErrorCode.InvalidRequest]

/**
 * Whether an error of a tool says that it surely failed: its server answered with an error, or did not take the call.
 * Not when no answer came, in time or before the connection closed, nor where the answer may only not fit the schema of
 * the tool (`hasSchema`): it may have done all of its work then.
 */
function saysFailed(error: unknown, hasSchema: boolean): boolean {
  if (error instanceof ProtocolError) return !(hasSchema && OF_ANSWERS.includes(error.code))
  if (error instanceof SdkHttpError) return error.status >= 400 && error.status < 500 && error.status !== 408
  if (error instanceof SdkError) return error.code === SdkErrorCode.NotConnected
  return error instanceof UnauthorizedError
}

/** The MCP servers the user has added, and the connections of the engine to them. */
export class McpServers {
  readonly #options: Options
  readonly #live = new Map<string, Live>()
  /** Sign-ins that wait for the browser, by their `state`. */
  readonly #logins = new Map<string, { resolve(answer: URLSearchParams): void; reject(error: Error): void }>()
  /** The same by server, one for each, with what ends it. */
  readonly #open = new Map<string, OpenSignIn>()
  /** How the client secrets of Google's servers that this engine has used begin, to know one wherever it is written. */
  readonly #clientSecrets = new Set<string>()
  readonly #changeListeners = new Set<(change: Change) => void>()
  /** The automatic import that runs now, which another one joins, so that nothing is added twice. */
  #importing: Promise<McpServer[]> | null = null
  /** The sign-ins of logins to servers that the CLIs connect to themselves, by server and login. */
  readonly #signIns = new Map<string, SignIn>()
  /** Sign-ins of logins that run now, by server. */
  readonly #signing = new Map<string, Signing>()
  /** CLI status or list checks currently running, by the kind of agent whose CLI they ask. */
  readonly #checkingCli = new Map<Family, number>()
  /** Goes up when a server is added or removed. */
  version = 0

  constructor(options: Options) {
    this.#options = options
  }

  /**
   * Whether it runs the CLI of this kind of agent now, or is about to: a check of its servers, or a sign-in with one of
   * its logins. An update of that CLI waits for it, and for nothing that runs another CLI.
   */
  busyWith(family: Family): boolean {
    if ((this.#checkingCli.get(family) ?? 0) > 0) return true
    return [...this.#signing.values()].some(({ families }) => families?.has(family) ?? true)
  }

  #asking(family: Family, by: 1 | -1): void {
    this.#checkingCli.set(family, (this.#checkingCli.get(family) ?? 0) + by)
  }

  /** A server was added or removed, or what the engine knows about it has changed: its status, error or tools. */
  onChange(listener: (change: Change) => void): void {
    this.#changeListeners.add(listener)
  }

  #changed(id: string): void {
    const server = this.#options.store.listMcpServers().find((s) => s.id === id)
    const change: Change = server
      ? { kind: 'mcp', server: this.#describe(server) }
      : { kind: 'removed', what: 'mcp', id }
    for (const listener of this.#changeListeners) listener(change)
  }

  list(): McpServer[] {
    return this.#options.store.listMcpServers().map((server) => this.#describe(server))
  }

  /** Connects to every server in the background, so that the first agent does not have to wait. */
  connectAll(): void {
    for (const server of this.#servers()) void this.#connect(server).catch(() => {})
  }

  /** The servers that the CLIs connect to themselves. */
  direct(): DirectServer[] {
    return this.#options.store
      .listMcpServers()
      .flatMap(({ name, url }) => (url !== null && isDirect(url) ? [{ name, url }] : []))
  }

  /** The servers the hub connects to itself. */
  #servers(): StoredMcpServer[] {
    return this.#options.store.listMcpServers().filter(({ url }) => !isDirect(url))
  }

  async add(params: Params<'mcp.add'>): Promise<McpServer> {
    this.#options.store.rememberMcpRemoved(mcpFingerprint({ command: params.command, url: params.url }), false)
    const server = await this.#add(params)
    if (!isDirect(server.url)) await this.#connect(server).catch(() => {}) // the description says what went wrong
    return this.#describe(server)
  }

  async #add({ id, name, command, url, headers = {}, env = {}, client }: Params<'mcp.add'>): Promise<StoredMcpServer> {
    const all = this.#options.store.listMcpServers()
    const known = all.find((server) => server.id === id)
    if (known) return known
    if (all.some((server) => server.name === name))
      throw new RequestError('invalid', `There is a server "${name}" already`)
    const own = await this.#ownClient(url ?? null, client, Object.keys(headers).length > 0)
    const program = command ? env : {}
    if (Object.keys(headers).length > 0)
      await this.#options.secrets.saveText(secretOf(id, 'headers'), JSON.stringify(headers))
    if (Object.keys(program).length > 0)
      await this.#options.secrets.saveText(secretOf(id, 'env'), JSON.stringify(program))
    if (own) await this.#options.secrets.saveText(secretOf(id, 'login'), JSON.stringify({ client: own }))
    let server: StoredMcpServer
    try {
      server = this.#options.store.addMcpServer({
        id,
        name,
        command: command ?? null,
        url: url ?? null,
        headers: Object.keys(headers),
        env: Object.keys(program),
      })
    } catch (error) {
      // Nobody would ever remove the secrets of a server that is not there, like when another got its name meanwhile.
      for (const what of ['headers', 'env', 'login'] as const)
        await this.#options.secrets.saveText(secretOf(id, what), null)
      throw error
    }
    this.version++
    this.#changed(server.id)
    return server
  }

  /** The server of Google that this one is, when it signs in with an OAuth client of the user's own. */
  #google({ url, headers }: { url: string | null; headers: string[] }): GoogleServer | null {
    if (headers.length > 0) return null
    return googleServerAt(url, this.#options.google ?? GOOGLE_SERVERS) ?? null
  }

  /** Whether a value has the client secret of a server of Google in it, which no task may keep (`TaskSecrets`). */
  hasClientSecret(value: string): boolean {
    return [...this.#clientSecrets].some((start) => value.includes(start))
  }

  /**
   * Refuses what a client of the engine sends with such a secret in it, like a message that the user pasted it into by
   * mistake: the words of the user are stored and given to an agent as they are, and it is only for the keychain.
   */
  refuseClientSecret(params: unknown): void {
    if (this.#clientSecrets.size === 0 || !this.hasClientSecret(JSON.stringify(params) ?? '')) return
    throw new RequestError(
      'invalid',
      'This has the client secret of Gmail and Google Calendar in it, which only the keychain keeps. Take it out first.',
    )
  }

  /**
   * By its start, so that one is known also where it was cut, like in the title of a new task. One that is shorter than
   * any of Google's was typed wrong, and would be found in words that have nothing to hide.
   */
  #know(client: StoredOAuthClientInformation | undefined): void {
    const start = client?.client_secret?.slice(0, CLIENT_SECRET_START)
    if (start?.length === CLIENT_SECRET_START) this.#clientSecrets.add(start)
  }

  /**
   * The OAuth client that the user gave for a server of Google, or that another server of Google has already, so that a
   * secret which Google shows only once need not be kept somewhere to be typed again. No other server gets one.
   */
  async #ownClient(
    url: string | null,
    client: Params<'mcp.add'>['client'],
    hasHeaders: boolean,
  ): Promise<StoredOAuthClientInformation | null> {
    const google = hasHeaders ? null : this.#google({ url, headers: [] })
    if (!client && !google) return null
    if (!google) throw new RequestError('invalid', 'Only Gmail and Google Calendar sign in with a client of your own')
    if (!client) {
      throw new RequestError(
        'invalid',
        `${google.label} signs in only with a client of your own. Add it in Settings › MCP and skills › Add server › Gmail or Calendar.`,
      )
    }
    if ('id' in client) {
      // The ID goes into the address of the sign-in, so a secret pasted in its place would end up in the browser.
      if (!client.id.endsWith('.apps.googleusercontent.com')) {
        throw new RequestError(
          'invalid',
          'A client ID of Google ends with ".apps.googleusercontent.com". Copy the client ID and the client secret again.',
        )
      }
      const own = {
        client_id: client.id,
        client_secret: client.secret,
        token_endpoint_auth_method: 'client_secret_post',
      }
      this.#know(own)
      return own
    }
    const other = this.#options.store.getMcpServer(client.of)
    const saved = this.#google(other) ? await new Login(other, this.#options).clientInformation() : undefined
    if (!saved) throw new RequestError('invalid', `${other.name} has no client of your own to share`)
    return saved
  }

  /**
   * The servers the user has set up in their CLIs and not in Vecdo, for all logins: those for all projects, and those of
   * the projects of Vecdo. One that is set up in several CLIs comes once.
   */
  async found(): Promise<FoundMcpServer[]> {
    return (await this.#found()).map(({ server: _, ...found }) => found)
  }

  /**
   * Adds by itself the servers of the CLIs that work in every project and in Vecdo, so that every agent has the tools of
   * this computer without a step of the user. One that the user removed stays out, until they add it again themselves.
   */
  importFound(): Promise<McpServer[]> {
    this.#importing ??= (async () => {
      const removed = new Set(this.#options.store.removedMcpServers())
      const chosen = (await this.#found())
        .filter(({ suggested, server }) => suggested && !removed.has(mcpFingerprint(server)))
        .map(({ key }) => ({ key, id: randomUUID() }))
      return chosen.length > 0 ? this.import(chosen, false) : []
    })().finally(() => {
      this.#importing = null
    })
    return this.#importing
  }

  /**
   * Adds servers the user has set up in their CLIs. They connect in the background, so that one slow one holds up none.
   * `chosen`: the user chose them, so one they removed before is no longer kept out.
   */
  async import(chosen: { key: string; id: string }[], byUser = true): Promise<McpServer[]> {
    const found = await this.#found()
    const added: McpServer[] = []
    for (const { key, id } of chosen) {
      const known = this.#options.store.listMcpServers().find((server) => server.id === id)
      if (known) {
        added.push(this.#describe(known))
        continue
      }
      const one = found.find((server) => server.key === key)
      if (!one) throw new RequestError('not_found', 'This server is not in the settings of a CLI any more')
      if (byUser) this.#options.store.rememberMcpRemoved(mcpFingerprint(one.server), false)
      const { command, url, headers, env } = one.server
      const server = await this.#add({
        ...{ id, name: this.#freeName(one.name), headers, env },
        ...(command ? { command } : { url: url ?? '' }),
      })
      if (!isDirect(server.url)) void this.#connect(server).catch(() => {}) // the description says what went wrong
      added.push(this.#describe(server))
    }
    return added
  }

  async #found(): Promise<(FoundMcpServer & { server: CliServer })[]> {
    const { store, adapters } = this.#options
    const projects = store.listProjects().map(({ path }) => path)
    // One look for each folder of a CLI: logins that share it have the same settings.
    const looked = new Set<string>()
    const logins = store.listAccounts().filter((account) => {
      const where = `${account.family}:${account.home ?? ''}`
      if (account.kind !== 'login' || looked.has(where)) return false
      looked.add(where)
      return true
    })
    const lists = await Promise.all(
      logins.map(async (account) => {
        if (this.#options.dataDir && account.family !== 'echo' && cliMaintenance(this.#options.dataDir, account.family))
          return []
        this.#asking(account.family, 1)
        try {
          const servers = (await adapters[account.family].mcpServers?.(account, projects).catch(() => null)) ?? []
          return servers.map((server) => ({ server: takeOver(server), from: AGENT_NAMES[account.family] }))
        } finally {
          this.#asking(account.family, -1)
        }
      }),
    )
    const known = store.listMcpServers()
    const found = new Map<string, FoundMcpServer & { server: CliServer }>()
    for (const { server, from } of lists.flat()) {
      const name = serverName(server.name)
      if (!name || known.some((other) => other.name === name || sameServer(other, server))) continue
      // Google's servers sign in only with a client of the user's own, which a CLI keeps for itself.
      if (this.#google({ url: server.url, headers: Object.keys(server.headers) })) continue
      const key = keyOf(name, server)
      const twin = found.get(key)
      if (twin) {
        if (!twin.from.includes(from)) twin.from.push(from)
        // One CLI knows that it belongs to its app, when another has it too.
        if (server.ownApp && twin.suggested) Object.assign(twin, { suggested: false, note: ownAppNote(from) })
        continue
      }
      found.set(key, {
        ...{ key, name, command: server.command, url: server.url },
        ...{ headers: Object.keys(server.headers), env: Object.keys(server.env), from: [from] },
        ...{ project: server.project, suggested: server.project === null && !server.ownApp, server },
        note: isDirect(server.url) ? DIRECT_NOTE : server.ownApp ? ownAppNote(from) : null,
      })
    }
    // The Figma app's own server, unless it is added already.
    if (this.#options.figmaApp?.() && !known.some((server) => isFigmaApp(server.url))) {
      const server: CliServer = {
        name: 'figma-desktop',
        command: null,
        url: FIGMA_APP,
        headers: {},
        env: {},
        project: null,
      }
      const key = keyOf(server.name, server)
      if (![...found.values()].some((other) => isFigmaApp(other.url)))
        found.set(key, {
          ...{ key, name: this.#freeName(server.name), command: null, url: FIGMA_APP, headers: [], env: [] },
          ...{ from: ['the Figma app'], project: null, suggested: false, note: FIGMA_APP_NOTE, server },
        })
    }
    return [...found.values()]
  }

  /** The name, or with a number when another server has it, like "figma-2". */
  #freeName(name: string): string {
    const taken = new Set(this.#options.store.listMcpServers().map((server) => server.name))
    if (!taken.has(name)) return name
    for (let n = 2; ; n++) {
      const other = `${name.slice(0, 27)}-${n}`
      if (!taken.has(other)) return other
    }
  }

  async remove(id: string): Promise<void> {
    const server = this.#options.store.getMcpServer(id)
    // So that the automatic import does not bring it back from the settings of a CLI.
    this.#options.store.rememberMcpRemoved(mcpFingerprint(server), true)
    await this.#endSignIn(server.id)
    await this.#disconnect(server.id)
    this.#live.delete(server.id)
    this.#options.store.removeMcpServer(server.id)
    this.version++
    this.#changed(server.id)
    if (server.command) await rm(this.folderOf(server.id), { recursive: true, force: true, maxRetries: 3 })
    if (server.headers.length > 0) await this.#options.secrets.saveText(secretOf(id, 'headers'), null)
    if (server.env.length > 0) await this.#options.secrets.saveText(secretOf(id, 'env'), null)
    if (server.url) await this.#options.secrets.saveText(secretOf(id, 'login'), null)
  }

  /**
   * The sign-in of the server in the browser, for servers that want one. To one that the CLIs connect to themselves, each
   * login of a CLI that can signs in with its own sign-in, one after the other. Taken back (`stopLogin`) or begun anew,
   * it is no failure: the server is as it was before, with the connection and the sign-in that it had.
   */
  async login(id: string, accountId: string | undefined, by: Asker): Promise<McpServer> {
    const server = this.#options.store.getMcpServer(id)
    if (server.url && isDirect(server.url)) return this.#signInDirect(server, accountId)
    if (!server.url)
      throw new RequestError('invalid', `${server.name} is a program on this computer, it has no sign-in`)
    // One at a time: a newer one takes the place of the one before, like after the user closed the page of that one.
    const before = this.#open.get(id)
    before?.stop.abort()
    const stop = new AbortController()
    const ended = Promise.withResolvers<void>()
    const open: OpenSignIn = { by, stop, ended: ended.promise }
    this.#open.set(id, open)
    this.#changed(id)
    const live = this.#liveOf(id)
    let signedIn = false
    try {
      await before?.ended
      await this.#signIn(server, stop.signal)
      // From here on it works with the new sign-in, also where an attempt with the one of before still runs.
      await live.connecting?.catch(() => {})
      await this.#disconnect(id)
      Object.assign(live, { status: 'waiting', error: null })
      signedIn = true
    } catch (error) {
      if (!stop.signal.aborted) throw error
    } finally {
      if (this.#open.get(id) === open) this.#open.delete(id)
      ended.resolve()
      this.#changed(id)
    }
    if (this.#live.get(id) !== live) throw new RequestError('not_found', `${server.name} was removed`)
    if (signedIn) await this.#connect(server).catch(() => {})
    return this.#describe(server)
  }

  /** Signs in with the page of the server in the browser, until `signal` ends it. Only one that works is kept. */
  async #signIn(server: StoredMcpServer, signal: AbortSignal): Promise<void> {
    const headers = await this.#headers(server)
    signal.throwIfAborted()
    const state = randomBytes(16).toString('base64url')
    const google = this.#google(server)
    const auth = new Login(server, this.#options, { state, signal, google })
    const transport = new StreamableHTTPClientTransport(new URL(server.url ?? ''), {
      authProvider: auth,
      requestInit: { headers },
      // Also for what the transport asks for the sign-in alone, which goes on when only the transport is closed.
      fetch: (url, init) =>
        fetch(url, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal }),
    })
    let timer: NodeJS.Timeout | undefined
    const answer = new Promise<URLSearchParams>((resolve, reject) => {
      timer = setTimeout(() => reject(new RequestError('busy', 'The sign-in took too long')), LOGIN_TIMEOUT_MS)
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      this.#logins.set(state, { resolve, reject })
    })
    answer.catch(() => {}) // looked at below, or not needed because no sign-in was necessary
    try {
      if (google) await this.#signInAtGoogle(google, auth, new URL(server.url ?? ''), answer, signal)
      else {
        const client = new Client({ name: 'Vecdo', version: '0.0.0' })
        await client.connect(transport)
        await client.close() // signed in already
      }
    } catch (error) {
      if (google) throw signInFailed(error, google)
      // A server may let only the apps on its own list register for a sign-in.
      if (refusedApp(error))
        throw new RequestError('unauthorized', `${server.name} lets only the apps on its own list sign in.`)
      if (!(error instanceof UnauthorizedError)) throw new RequestError('internal', short(error))
      // With all that the browser brought back, of which the SDK checks who it is from (RFC 9207).
      const given = await answer
      await transport.finishAuth(given).catch((error: Error) => {
        const why = asSaid(error.message.replaceAll(given.get('code') || '\n', '…'))
        throw new RequestError('unauthorized', `${server.name} did not take the sign-in: “${why}”`)
      })
    } finally {
      clearTimeout(timer)
      this.#logins.delete(state)
    }
  }

  /**
   * The sign-in with a client of the user's own. Vecdo starts it itself: Google's servers list their tools to everyone,
   * so that connecting would never ask for one, and the SDK would ask for every scope that the server lists.
   */
  async #signInAtGoogle(
    { scope }: GoogleServer,
    auth: Login,
    serverUrl: URL,
    answer: Promise<URLSearchParams>,
    signal: AbortSignal,
  ): Promise<void> {
    const request = { serverUrl, scope, fetchFn: fetchInTime(signal) }
    if ((await authorize(auth, request)) !== 'REDIRECT') return
    const said = await answer
    // `iss` says who answered, which Google always sends and the SDK wants to see (RFC 9207).
    const iss = said.get('iss') ?? undefined
    await authorize(auth, { ...request, authorizationCode: said.get('code') ?? '', ...(iss ? { iss } : {}) })
  }

  /**
   * The sign-in of a login to a server that the CLIs connect to themselves, or of each login that is not signed in yet,
   * one after the other. Each CLI keeps its own sign-in; the engine only waits for it, and asks the CLI afterwards
   * whether it worked.
   */
  async #signInDirect(server: StoredMcpServer, accountId?: string): Promise<McpServer> {
    if (this.#signing.has(server.id)) throw new RequestError('busy', `A sign-in to ${server.name} is open already`)
    const run: Signing = { current: null, stopped: false, families: null }
    this.#signing.set(server.id, run)
    try {
      if (!accountId && this.#loginsOf(server).some(({ state }) => state === 'unknown')) await this.#check(server)
      const logins = this.#capable().filter((account) =>
        accountId ? account.id === accountId : this.#signInOf(server.id, account.id).state !== 'signedIn',
      )
      if (accountId && logins.length === 0)
        throw new RequestError('invalid', `This account cannot sign in to ${server.name}`)
      run.families = new Set(logins.map(({ family }) => family))
      for (const account of logins) {
        if (run.stopped) break
        if (this.#options.dataDir) ensureCliReady(this.#options.dataDir, account.family)
        const direct = { name: server.name, url: server.url ?? '' }
        const adapter = this.#options.adapters[account.family]
        const current = new AbortController()
        run.current = current
        this.#noteSignIn(server, account.id, { state: 'signingIn', checkedAt: null })
        // What the CLI said when it failed is kept, unless the user skipped it. Whether it worked is asked below.
        let error: string | null = null
        await adapter
          .mcpLogin?.(account, direct, current.signal, (url) => this.#options.openBrowser(url))
          .catch((failed: unknown) => {
            if (!current.signal.aborted) error = short(failed)
          })
        run.current = null
        const said = await this.#checkSignedIn(account, direct)
        const signIn = signInFrom(said?.[server.name] ?? null)
        this.#noteSignIn(server, account.id, { ...signIn, error: signIn.state === 'signedIn' ? null : error })
      }
    } finally {
      this.#signing.delete(server.id)
    }
    return this.#describe(server)
  }

  async #checkSignedIn(account: Account, direct: DirectServer) {
    if (this.#options.dataDir && account.family !== 'echo' && cliMaintenance(this.#options.dataDir, account.family)) {
      return null
    }
    this.#asking(account.family, 1)
    try {
      return await this.#options.adapters[account.family].mcpSignedIn?.(account, [direct]).catch(() => null)
    } finally {
      this.#asking(account.family, -1)
    }
  }

  /**
   * Whether a login is signed in to a server that its CLI connects to itself, as the CLI says now. `null` when it cannot
   * tell, or the server is not one of those.
   */
  async isSignedIn(name: string, accountId: string): Promise<boolean | null> {
    const server = this.#options.store.listMcpServers().find((s) => s.name === name && isDirect(s.url))
    if (!server) return null
    const account = this.#options.store.getAccount(accountId)
    const direct = { name: server.name, url: server.url ?? '' }
    const said = await this.#checkSignedIn(account, direct)
    const signedIn = said?.[server.name] ?? null
    if (this.#signInOf(server.id, account.id).state !== 'signingIn')
      this.#noteSignIn(server, account.id, signInFrom(signedIn))
    return signedIn
  }

  /**
   * The sign-in of one login to a server that its CLI connects to itself, like from a task that needs it now. Whether the
   * login is signed in afterwards, as its CLI says, and else what its CLI said when the sign-in failed.
   */
  async signInLogin(name: string, accountId: string): Promise<{ signedIn: boolean; error: string | null }> {
    const server = this.#options.store.listMcpServers().find((s) => s.name === name && isDirect(s.url))
    if (!server) return { signedIn: false, error: null }
    await this.#signInDirect(server, accountId)
    const { state, error = null } = this.#signInOf(server.id, accountId)
    return { signedIn: state === 'signedIn', error }
  }

  /**
   * Stops waiting for the sign-in that is open now, and with `all` also for the logins after it. Answers once it has
   * ended: what its page still sends counts no more. One that has worked in that moment stays.
   */
  async stopLogin(id: string, all: boolean): Promise<void> {
    await this.#endSignIn(id)
    const run = this.#signing.get(id)
    if (!run) return
    run.stopped ||= all
    run.current?.abort()
  }

  async #endSignIn(id: string): Promise<void> {
    const open = this.#open.get(id)
    open?.stop.abort()
    await open?.ended
  }

  /** Who asked for sign-ins is gone, like a terminal after Ctrl+C: nobody waits for them any more. */
  left(by: Asker): void {
    for (const open of this.#open.values()) if (open.by === by) open.stop.abort()
  }

  /** Asks the CLI of each login again whether it is signed in to a server that the CLIs connect to themselves. */
  async check(id: string): Promise<McpServer> {
    const server = this.#options.store.getMcpServer(id)
    if (!isDirect(server.url)) return this.#describe(server)
    await this.#check(server)
    return this.#describe(server)
  }

  async #check(server: StoredMcpServer): Promise<void> {
    const direct = { name: server.name, url: server.url ?? '' }
    await Promise.all(
      this.#capable().map(async (account) => {
        const said = await this.#checkSignedIn(account, direct)
        // A sign-in that is open in the browser now says more than an answer from before it.
        if (this.#signInOf(server.id, account.id).state === 'signingIn') return
        this.#noteSignIn(server, account.id, signInFrom(said?.[server.name] ?? null))
      }),
    )
  }

  /** What a CLI said, at the start of a turn, about the sign-in of its login to a server it connects to itself. */
  heard(accountId: string, name: string, signedIn: boolean): void {
    const server = this.#options.store.listMcpServers().find((s) => s.name === name && isDirect(s.url))
    if (!server || this.#signInOf(server.id, accountId).state === 'signingIn') return
    this.#noteSignIn(server, accountId, { state: signedIn ? 'signedIn' : 'signedOut', checkedAt: Date.now() })
  }

  /** The servers that the CLIs connect to themselves, to which the login is known not to be signed in. */
  signedOut(accountId: string): DirectServer[] {
    return this.direct().filter((server) => {
      const stored = this.#options.store.listMcpServers().find((s) => s.name === server.name)
      return stored !== undefined && this.#signInOf(stored.id, accountId).state === 'signedOut'
    })
  }

  /**
   * Logins were added or removed, or a login has a folder of its own now: the list of logins of each server that the
   * CLIs connect to themselves changes, and a login in another folder has to sign in again.
   */
  accountsChanged(accountId?: string): void {
    for (const key of this.#signIns.keys()) if (accountId && key.endsWith(` ${accountId}`)) this.#signIns.delete(key)
    for (const server of this.#options.store.listMcpServers()) if (isDirect(server.url)) this.#changed(server.id)
  }

  /** Whether the CLI of a login can connect to servers like Figma itself, and so sign in to them. */
  canSignIn(accountId: string): boolean {
    return this.#capable().some(({ id }) => id === accountId)
  }

  /** The logins whose CLI can connect to servers like Figma itself. */
  #capable() {
    return this.#options.store
      .listAccounts()
      .filter(({ kind, family }) => kind === 'login' && this.#options.adapters[family].mcpLogin !== undefined)
  }

  #signInOf(serverId: string, accountId: string): SignIn {
    return this.#signIns.get(`${serverId} ${accountId}`) ?? { state: 'unknown', checkedAt: null }
  }

  #noteSignIn(server: StoredMcpServer, accountId: string, signIn: SignIn): void {
    const before = this.#signInOf(server.id, accountId)
    // What the CLI said when the last sign-in failed stays until it is signed in, or signs in again.
    const error =
      signIn.state === 'signedIn' || signIn.state === 'signingIn' ? null : (signIn.error ?? before.error ?? null)
    this.#signIns.set(`${server.id} ${accountId}`, { ...signIn, error })
    if (before.state !== signIn.state || before.checkedAt !== signIn.checkedAt || (before.error ?? null) !== error)
      this.#changed(server.id)
  }

  /** Each login and its sign-in, for a server that the CLIs connect to themselves. */
  #loginsOf(server: StoredMcpServer): McpLogin[] {
    const { store, adapters } = this.#options
    return store
      .listAccounts()
      .filter(({ kind }) => kind === 'login')
      .map((account) =>
        adapters[account.family].mcpLogin
          ? { accountId: account.id, ...this.#signInOf(server.id, account.id) }
          : { accountId: account.id, state: 'unsupported', checkedAt: null },
      )
  }

  /** The browser came back from a sign-in: with a code, refused, or `null` when no sign-in waited for it. */
  callback(params: URLSearchParams): 'code' | 'refused' | null {
    const login = this.#logins.get(params.get('state') ?? '')
    if (!login) return null
    if (params.get('code')) {
      login.resolve(params)
      return 'code'
    }
    const said = asSaid(params.get('error_description') ?? params.get('error')?.replaceAll('_', ' ') ?? '')
    login.reject(
      new RequestError('unauthorized', said ? `The sign-in page said: “${said}”` : 'The sign-in was refused'),
    )
    return 'refused'
  }

  /**
   * The tools of all servers. Every CLI waits for them before it starts on a message, so they come at once from what is
   * known: a list older than a minute is read again, and a server that failed is tried again, in the background, for the
   * agents after this one. Only a server that has never listed its tools, like right after the engine started, is waited
   * for a moment, and one on this computer that failed, like the Figma app's while the app was closed.
   */
  async tools(): Promise<HubTool[]> {
    const servers = this.#servers()
    const ready = servers.map(async (server) => {
      const live = this.#liveOf(server.id)
      const stale = Date.now() - live.listedAt > TOOLS_FRESH_MS
      const retry = live.status === 'failed' && Date.now() - live.triedAt > RETRY_AFTER_MS
      if (live.status === 'waiting' && live.listedAt === 0) {
        await Promise.race([this.#connect(server).catch(() => {}), sleep(LIST_WAIT_MS)])
      } else if (live.status === 'failed' && isLocal(server.url)) {
        await this.#tryAgain(server)
      } else if (live.status === 'waiting' || retry || (live.status === 'connected' && stale)) {
        void this.#connect(server).catch(() => {}) // the description says what went wrong
      }
      const { trusted, url } = server
      const ownBrowser = bringsBrowser(server.command)
      return this.#answers(server.id)
        ? this.#liveOf(server.id).tools.map((tool) => ({
            ...{ server: server.name, id: server.id, trusted, url, tool, ownBrowser },
          }))
        : []
    })
    return (await Promise.all(ready)).flat()
  }

  /** A connection that closed has its tools still: using one connects again. */
  #answers(id: string): boolean {
    const live = this.#liveOf(id)
    return live.status === 'connected' || (live.status === 'waiting' && live.listedAt > 0)
  }

  /** A server on this computer that failed, tried again and waited for a moment, since it answers or refuses at once. */
  async #tryAgain(server: StoredMcpServer): Promise<void> {
    await Promise.race([this.#connect(server).catch(() => {}), sleep(LOCAL_WAIT_MS)])
  }

  /** The server of the Figma app, which reads designs without a sign-in, for what agents are told about Figma. */
  async figmaApp(): Promise<FigmaApp> {
    const installed = this.#options.figmaApp?.() ?? false
    const server = this.#servers().find(({ url }) => isFigmaApp(url))
    if (!server) return { name: null, answers: null, installed }
    if (this.#liveOf(server.id).status === 'failed') await this.#tryAgain(server)
    const { status } = this.#liveOf(server.id)
    const answers = this.#answers(server.id) ? true : status === 'failed' || status === 'login' ? false : null
    return { name: server.name, answers, installed: true }
  }

  /** The servers that the CLIs connect to themselves, which the CLI of the account cannot, like Antigravity Figma. */
  lockedOut(accountId: string): DirectServer[] {
    const { family } = this.#options.store.getAccount(accountId)
    return this.#options.adapters[family].mcpLogin ? [] : this.direct()
  }

  /** Uses a tool of a server. With `ToolFailed` it surely did not work; any other error leaves open what it did. */
  async call(name: string, tool: string, args: Record<string, unknown>): Promise<CallToolResult> {
    const server = this.#options.store.listMcpServers().find((s) => s.name === name)
    if (!server) throw new ToolFailed(`There is no server ${name} any more`)
    // Its sign-in may have ended: then the tool was not used, and whoever called it hears what the user can do.
    const signedOut = (error: unknown) => wantsSignIn(error) && server.headers.length === 0
    const notDone = (error: unknown) => failed(signedOut(error) ? signInAgain(name) : error)
    let { client } = this.#liveOf(server.id)
    if (!client) {
      await this.#connect(server).catch(notDone)
      client = this.#liveOf(server.id).client
    }
    if (!client) throw new ToolFailed(`${name} is not connected: ${this.#liveOf(server.id).error ?? 'unknown'}`)
    const options = { timeout: CALL_TIMEOUT_MS, resetTimeoutOnProgress: true, onprogress: () => {} }
    try {
      return (await client.callTool({ name: tool, arguments: args }, options)) as CallToolResult
    } catch (error) {
      if (signedOut(error)) {
        const live = this.#liveOf(server.id)
        await this.#disconnect(server.id)
        Object.assign(live, { status: 'login', error: signInFirst(server, error), tools: [] })
        this.#changed(server.id)
        return notDone(error)
      }
      const hasSchema = this.#liveOf(server.id).tools.some((one) => one.name === tool && one.outputSchema)
      return saysFailed(error, hasSchema) ? failed(error) : Promise.reject(error)
    }
  }

  async close(): Promise<void> {
    await Promise.all([...this.#open.keys()].map((id) => this.#endSignIn(id)))
    await Promise.all([...this.#live.keys()].map((id) => this.#disconnect(id)))
  }

  /** The folder of a server that is a program, where it may change files. */
  folderOf(id: string): string {
    return join(this.#options.folder, id)
  }

  /** Whether to believe what a server says about its tools. Agents see the change at their next list of tools. */
  trust(id: string, trusted: boolean): McpServer {
    const server = this.#options.store.changeMcpServer(id, { trusted })
    this.version++
    this.#changed(id)
    return this.#describe(server)
  }

  /** Where a program may change files besides its own folder. Its guard is made when it starts, so it starts again. */
  async folders(id: string, folders: string[]): Promise<McpServer> {
    const before = this.#options.store.getMcpServer(id)
    if (!before.command)
      throw new RequestError('invalid', `${before.name} runs elsewhere, it changes no files on this computer`)
    for (const folder of folders) {
      if (!isAbsolute(folder)) throw new RequestError('invalid', `Give the whole path of ${folder}`)
      if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory())
        throw new RequestError('invalid', `There is no folder ${folder}`)
    }
    const wanted = [...new Set(folders.map((folder) => resolve(folder)))]
    if (JSON.stringify(wanted) === JSON.stringify(before.folders)) return this.#describe(before)
    const server = this.#options.store.changeMcpServer(id, { folders: wanted })
    await this.#disconnect(id)
    this.#changed(id)
    await this.#connect(server).catch(() => {}) // the description says what went wrong
    return this.#describe(server)
  }

  #describe(server: StoredMcpServer): McpServer {
    if (isDirect(server.url))
      return { ...server, status: 'direct', error: null, tools: [], logins: this.#loginsOf(server) }
    const live = this.#liveOf(server.id)
    const tools = live.tools.map((tool) => ({
      name: toolName(server.name, tool.name),
      description: tool.description ?? '',
      asks: asks(tool, server),
    }))
    const ownBrowser = bringsBrowser(server.command) ? { ownBrowser: true } : {}
    const signingIn = this.#open.has(server.id) ? { signingIn: true } : {}
    return { ...server, status: live.status, error: live.error, tools, logins: [], ...signingIn, ...ownBrowser }
  }

  #liveOf(id: string): Live {
    let live = this.#live.get(id)
    if (!live) {
      live = {
        ...{ status: 'waiting', error: null, tools: [], listedAt: 0 },
        ...{ client: null, connecting: null, triedAt: 0, stderr: '' },
      }
      this.#live.set(id, live)
    }
    return live
  }

  /** One connection attempt at a time. Lists the tools again on a connection that exists. */
  #connect(server: StoredMcpServer): Promise<void> {
    const live = this.#liveOf(server.id)
    live.connecting ??= this.#attempt(server, live).finally(() => {
      live.connecting = null
    })
    return live.connecting
  }

  async #attempt(server: StoredMcpServer, live: Live): Promise<void> {
    live.triedAt = Date.now()
    const before = this.#looks(server)
    // Listing the tools again usually changes nothing, which is not worth telling.
    const tell = () => {
      if (this.#live.get(server.id) === live && this.#looks(server) !== before) this.#changed(server.id)
    }
    try {
      if (!live.client) {
        const client = new Client({ name: 'Vecdo', version: '0.0.0' })
        client.onclose = () => {
          if (live.client !== client) return
          live.client = null
          live.status = 'waiting' // connects again when it is needed
          if (this.#live.get(server.id) === live) this.#changed(server.id)
        }
        const ms = isWindows && downloadsFirst(server.command) ? DOWNLOAD_TIMEOUT_MS : CONNECT_TIMEOUT_MS
        await connectWithin(client, await this.#transport(server, live), ms)
        // Removed in the meantime. Its program must not keep running.
        if (this.#live.get(server.id) !== live) return void (await client.close())
        live.client = client
      }
      const tools = await listAll(live.client)
      // Of Google's servers only the tools that read, since Vecdo has no right to more there.
      live.tools = this.#google(server) ? tools.filter(({ annotations }) => annotations?.readOnlyHint === true) : tools
      Object.assign(live, { status: 'connected', error: null, listedAt: Date.now() })
      tell()
    } catch (error) {
      await this.#disconnect(server.id)
      const refused = wantsSignIn(error)
      // A server with keys in headers has no sign-in. It did not accept them.
      const needsLogin = refused && server.headers.length === 0
      Object.assign(live, {
        status: needsLogin ? 'login' : 'failed',
        error: needsLogin
          ? signInFirst(server, error)
          : refused
            ? `It did not accept ${server.headers.join(', ')}. Remove it and add it again with the right value.`
            : [
                isFigmaApp(server.url) && FIGMA_APP_HINT,
                short(error, live.stderr),
                browserHint(server, error, live.stderr),
              ]
                .filter(Boolean)
                .join('\n'),
        tools: [],
      })
      tell()
      throw error
    }
  }

  /** What a client sees of a server, to tell whether it has changed. */
  #looks(server: StoredMcpServer): string {
    const { status, error, tools } = this.#describe(server)
    return JSON.stringify([status, error, tools])
  }

  async #transport(server: StoredMcpServer, live: Live) {
    if (server.command) {
      // In the data guard, like an agent. Besides caches and temporary folders, it may change files only in a folder of
      // its own, where it starts, and in those the user gave it.
      const folder = this.folderOf(server.id)
      mkdirSync(folder, { recursive: true, mode: 0o700 })
      const own = server.env.length > 0 ? await this.#options.secrets.readText(secretOf(server.id, 'env')) : null
      // npx keeps its packages there too on Windows, or it would download them at every start (task-caches.ts).
      const caches = isWindows ? cachesIn(join(folder, 'caches')) : {}
      const env = Object.fromEntries(
        Object.entries(cleanEnv({ ...caches, ...browserEnv(server.command), ...(own ? JSON.parse(own) : {}) })).filter(
          (entry): entry is [string, string] => entry[1] !== undefined,
        ),
      )
      const settings = server.command.some(isChromeDevtools) ? chromeSettings(env) : null
      const program = withoutBrowserWindow(
        withOwnBrowserProfile(withoutBrowserSandbox(server.command), chromeChosenIn(settings)),
        settings !== null && (settings === 'unreadable' || chromeChosenIn(settings) || 'headless' in settings),
      )
      const guarded = this.#options.guard(isWindows ? startable(program, env.PATH) : program, [
        folder,
        ...server.folders,
      ])
      const [command = '', ...args] = givingWay(guarded)
      const transport = new ServerTransport({ command, args, env, cwd: folder, stderr: 'pipe' })
      live.stderr = ''
      transport.stderr?.on('data', (data) => {
        live.stderr = (live.stderr + data).slice(-ERROR_LENGTH)
      })
      return transport
    }
    const google = this.#google(server)
    const login = new Login(server, this.#options, { google })
    const options: StreamableHTTPClientTransportOptions = {
      authProvider: login,
      requestInit: { headers: await this.#headers(server) },
    }
    if (google) {
      this.#know(await login.clientInformation())
      // Google's servers answer also without a sign-in until a tool is used, so it is renewed first, which says whether
      // it still holds. A tool that wants another scope fails: Vecdo never asks for more.
      const serverUrl = new URL(server.url ?? '')
      await authorize(login, { serverUrl, scope: google.scope, fetchFn: fetchInTime() })
      options.onInsufficientScope = 'throw'
    }
    return new StreamableHTTPClientTransport(new URL(server.url ?? ''), options)
  }

  async #headers(server: StoredMcpServer): Promise<Record<string, string>> {
    if (server.headers.length === 0) return {}
    const saved = await this.#options.secrets.readText(secretOf(server.id, 'headers'))
    return saved ? JSON.parse(saved) : {}
  }

  async #disconnect(id: string): Promise<void> {
    const live = this.#live.get(id)
    const client = live?.client
    if (!live || !client) return
    live.client = null
    await client.close().catch(() => {})
  }
}

const secretOf = (id: string, what: 'headers' | 'login' | 'env') => `mcp.${id}.${what}`

/** What a CLI answered about a sign-in, kept with the time it said it. */
const signInFrom = (said: boolean | null): SignIn => ({
  state: said === true ? 'signedIn' : said === false ? 'signedOut' : 'unknown',
  checkedAt: said === null ? null : Date.now(),
})

const ownAppNote = (cli: string) => `It belongs to the app of ${cli} and may work only there.`

/** An address without the slash at its end, which does not make another server. */
const plainUrl = (url: string | null) => url?.replace(/\/+$/, '') ?? null

/** What a server is, its address or its program, the same for one of a CLI and the one it became in Vecdo. */
export const mcpFingerprint = ({ command, url }: { command?: string[] | null; url?: string | null }) =>
  command ? JSON.stringify(command) : (plainUrl(url ?? null) ?? '')

/** Whether a server in the hub is the same as one of a CLI: the same address, or the same program. */
const sameServer = (known: StoredMcpServer, server: CliServer) =>
  (known.url !== null && plainUrl(known.url) === plainUrl(server.url)) ||
  (known.command !== null && JSON.stringify(known.command) === JSON.stringify(server.command))

/** What tells a server of a CLI apart: its name, what it is, and its project. */
const keyOf = (name: string, server: CliServer) =>
  createHash('sha256')
    .update(JSON.stringify([name, server.command ?? plainUrl(server.url), server.project]))
    .digest('hex')
    .slice(0, 16)

/** Whether a server refused to let Vecdo register for a sign-in, because only the apps on its list may. */
const refusedApp = (error: unknown) =>
  /\b403\b|forbidden|not (an )?(approved|allowed|supported) client|client_name/i.test(
    error instanceof Error ? error.message : String(error),
  )

/** A server wants a sign-in, which only the user can start. Its message says why, when that is known. */
class LoginNeeded extends Error {}

/** The requests of a sign-in, which fail after a while instead of holding up every agent that waits for the tools. */
const fetchInTime =
  (signal?: AbortSignal): typeof fetch =>
  (input, init) => {
    const late = AbortSignal.timeout(CONNECT_TIMEOUT_MS)
    return fetch(input, { ...init, signal: signal ? AbortSignal.any([late, signal]) : late })
  }

const wantsSignIn = (error: unknown) => error instanceof UnauthorizedError || error instanceof LoginNeeded

/** What an agent or an automation hears that uses a server whose sign-in has ended. */
const signInAgain = (name: string) =>
  new RequestError(
    'unauthorized',
    `${name} wants you to sign in again: open Settings › MCP and skills › ${name} and choose Sign in.`,
  )

const signInFirst = ({ name }: StoredMcpServer, error: unknown) =>
  error instanceof LoginNeeded && error.message
    ? `${error.message} Sign in again: vecdo mcp login ${name}`
    : `Sign in first: vecdo mcp login ${name}`

/** Why a sign-in with a client of the user's own did not work, in words that say what to do. */
function signInFailed(error: unknown, { label }: GoogleServer): RequestError {
  const said = error instanceof Error ? error.message : String(error)
  // The browser brings the code back as words (`callback`).
  const code =
    error instanceof OAuthError ? error.code : /client_user_mismatch|access_denied/.exec(said.replaceAll(' ', '_'))?.[0]
  if (code === 'client_user_mismatch') {
    return new RequestError(
      'unauthorized',
      'Only the Google Account that made the client can sign in with it. Sign in again and choose that account.',
    )
  }
  if (code === 'access_denied') return new RequestError('unauthorized', `You did not allow Vecdo to read ${label}.`)
  if (code === 'invalid_client' || code === 'unauthorized_client') {
    return new RequestError(
      'unauthorized',
      `Google does not know this client ID and secret. Remove ${label} here and add it again with both as Google shows them.`,
    )
  }
  if (error instanceof RequestError) return error
  return new RequestError(error instanceof LoginNeeded ? 'unauthorized' : 'internal', short(error))
}

/** What the keychain keeps of the sign-in of a server: its client, its tokens and the address it came back to. */
interface Saved {
  client?: StoredOAuthClientInformation
  tokens?: StoredOAuthTokens
  redirectUrl?: string
}

/**
 * What a server needs for OAuth, kept in the keychain. Without `state` it never opens the browser. With it, it is a
 * sign-in of the user, of which nothing is kept until it has worked, nor once `signal` has ended it. With `google`, the
 * client is the user's own, which Vecdo neither registers nor forgets, and only its one scope is ever asked for or kept.
 */
class Login implements OAuthClientProvider {
  readonly #server: StoredMcpServer
  readonly #options: Options
  readonly #state: string | null
  readonly #google: GoogleServer | null
  readonly #signal: AbortSignal | undefined
  #verifier = ''
  #discovery: OAuthDiscoveryState | undefined
  /** How the server knows Vecdo since this sign-in, which the tokens of the one before do not go with. */
  #client: StoredOAuthClientInformation | undefined
  /** The server took the sign-in back, or it has expired. */
  #ended = false

  constructor(
    server: StoredMcpServer,
    options: Options,
    { state, signal, google = null }: { state?: string; signal?: AbortSignal; google?: GoogleServer | null } = {},
  ) {
    this.#server = server
    this.#options = options
    this.#state = state ?? null
    this.#google = google
    this.#signal = signal
  }

  get redirectUrl(): string {
    return this.#options.callbackUrl()
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: 'Vecdo',
      redirect_uris: [this.redirectUrl],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }
  }

  state(): string {
    return this.#state ?? ''
  }

  async clientInformation(): Promise<StoredOAuthClientInformation | undefined> {
    if (this.#client) return this.#client
    const saved = await this.#saved()
    // The engine listens on another port after a restart. A sign-in then needs a registration for the new address, but
    // a client of the user's own is the same for every address on this computer.
    if (this.#state && saved.redirectUrl !== this.redirectUrl && !this.#google) return undefined
    return saved.client
  }

  async saveClientInformation(client: StoredOAuthClientInformation): Promise<void> {
    if (this.#state) this.#client = client
    else await this.#save({ ...(await this.#saved()), client, redirectUrl: this.redirectUrl })
  }

  async tokens(): Promise<StoredOAuthTokens | undefined> {
    return (await this.#saved()).tokens
  }

  async saveTokens(tokens: StoredOAuthTokens): Promise<void> {
    const wrong = this.#google && wrongScope(tokens, this.#google)
    if (wrong) {
      // What is renewed gave more than Vecdo may have, so it goes. A new sign-in leaves the one before as it is.
      if (!this.#state) await this.invalidateCredentials('tokens')
      throw new LoginNeeded(wrong)
    }
    const saved = await this.#saved()
    this.#signal?.throwIfAborted()
    // Those of before, on which the SDK only puts its mark: they do not go with what a sign-in that still runs has.
    if (this.#state && tokens.access_token === saved.tokens?.access_token) return
    const client = this.#client ? { client: this.#client, redirectUrl: this.redirectUrl } : {}
    await this.#save({ ...saved, ...client, tokens })
  }

  /** The server does not accept the tokens, or the client, any more. A client of the user's own only they can change. */
  async invalidateCredentials(what: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery'): Promise<void> {
    if (what === 'verifier' || what === 'discovery') return
    this.#signal?.throwIfAborted()
    const { client, tokens, ...rest } = await this.#saved()
    const keepsClient = this.#google !== null || what === 'tokens'
    const keepsTokens = what === 'client'
    this.#ended ||= tokens !== undefined && !keepsTokens
    await this.#save({
      ...rest,
      ...(client && keepsClient ? { client } : {}),
      ...(tokens && keepsTokens ? { tokens } : {}),
    })
  }

  async redirectToAuthorization(url: URL): Promise<void> {
    const signal = this.#signal
    if (!this.#state || !signal) {
      // The SDK asks for a new sign-in also when it could not reach the server to renew one that still holds.
      if (this.#google && (await this.tokens())?.refresh_token) {
        throw new Error('Its sign-in could not be renewed just now. Vecdo tries again by itself.')
      }
      throw new LoginNeeded(this.#ended ? 'Its sign-in has ended: it was taken back or has expired.' : '')
    }
    signal.throwIfAborted()
    if (this.#google) {
      // The last word on what Google is asked for, whatever its server lists or the SDK adds.
      url.searchParams.set('scope', this.#google.scope)
      url.searchParams.delete('include_granted_scopes')
      url.searchParams.set('access_type', 'offline')
      url.searchParams.set('prompt', 'select_account consent')
    }
    // What opens the browser can run for as long as that does, like `xdg-open` of Linux where none was open yet.
    await Promise.race([this.#options.openBrowser(url.href), once(signal, 'abort')])
    signal.throwIfAborted()
  }

  saveCodeVerifier(verifier: string): void {
    this.#verifier = verifier
  }

  codeVerifier(): string {
    return this.#verifier
  }

  /** Where the sign-in started, so that the answer cannot come from another server. Only needed during it. */
  saveDiscoveryState(state: OAuthDiscoveryState): void {
    this.#discovery = state
  }

  discoveryState(): OAuthDiscoveryState | undefined {
    return this.#discovery
  }

  async #saved(): Promise<Saved> {
    const text = await this.#options.secrets.readText(secretOf(this.#server.id, 'login'))
    return text ? JSON.parse(text) : {}
  }

  async #save(value: Saved): Promise<void> {
    const { store, secrets } = this.#options
    const id = secretOf(this.#server.id, 'login')
    const isThere = () => store.listMcpServers().some((server) => server.id === this.#server.id)
    if (!isThere()) throw new Error(`${this.#server.name} was removed`)
    await secrets.saveText(id, JSON.stringify(value))
    // Removed while it was written: its secrets go with it.
    if (!isThere()) await secrets.saveText(id, null)
  }
}

/**
 * Why Vecdo does not keep what Google gave: more than the one scope it asked for, not that scope, or nothing to renew it
 * with. `null` when it is right. Without `scope` in the answer it is what was asked for (RFC 6749, 5.1).
 */
function wrongScope({ scope, refresh_token }: StoredOAuthTokens, google: GoogleServer): string | null {
  const given = scope === undefined ? [google.scope] : scope.split(/\s+/).filter(Boolean)
  const more = given.filter((each) => each !== google.scope)
  if (more.length > 0)
    return `${google.label} gave more rights than Vecdo asked for (${more.join(', ')}), so Vecdo did not keep them.`
  if (given.length === 0) return `${google.label} was not allowed to be read: allow it on the page of Google.`
  if (!refresh_token) return 'Google gave a sign-in that ends after an hour. Make the client as a Desktop app.'
  return null
}

async function listAll(client: Client): Promise<Tool[]> {
  const tools: Tool[] = []
  let cursor: string | undefined
  do {
    const page = await client.listTools(cursor ? { cursor } : {})
    tools.push(...page.tools)
    cursor = page.nextCursor
  } while (cursor)
  return tools
}

const DOWNLOADERS = /^(npx|npm|pnpx|pnpm|yarn|bunx|bun|uvx|uv|pipx)(\.(cmd|exe))?$/i

/** Whether a program is started by one that downloads it first, like `npx -y …`, also as `cmd /c npx -y …`. */
export const downloadsFirst = (command: readonly string[] | null): boolean =>
  command?.slice(0, 3).some((word) => DOWNLOADERS.test(word.split(/[\\/]/).at(-1) ?? '')) ?? false

/** A server that did not answer in time. */
export class NoAnswer extends Error {}

/**
 * What helps when a server that is a program did not answer and named an address meanwhile: it may wait for the user in
 * the browser, like to sign in, and on a Mac nothing in the data guard opens a page there (`ASKED_OUTSIDE` of guard.ts),
 * so the user would wait for nothing. Vecdo signs in itself to a server that is added by its address.
 */
export function browserHint(
  server: { name: string; command: string[] | null },
  error: unknown,
  said: string,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const waits = server.command !== null && error instanceof NoAnswer && /https?:\/\/\S/.test(said)
  if (platform !== 'darwin' || !waits) return null
  return `If it waits for you in the browser, like to sign in: a server that is a program runs in the data guard, where nothing opens a page in your browser. When the server has an address, add it by that instead, and Vecdo signs in itself: vecdo mcp add <name> --url <address>, then vecdo mcp login <name>`
}

/** Waits `ms` for the first answer of a server, which the client itself would give up on after 60 seconds. */
export const connectWithin = (client: Client, transport: Transport, ms: number): Promise<void> =>
  withTimeout(client.connect(transport, { timeout: ms }), ms, () => client.close())

async function withTimeout<T>(work: Promise<T>, ms: number, cancel: () => unknown): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      cancel()
      reject(new NoAnswer(`No answer within ${ms / 1_000} seconds`))
    }, ms)
  })
  try {
    return await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms).unref())

function short(error: unknown, said = ''): string {
  const message = (error instanceof Error ? error.message : String(error)).slice(0, ERROR_LENGTH)
  return said.trim() ? `${message}\n${said.trim()}` : message
}

/**
 * Chrome cannot start its own sandbox inside the data guard, which is a sandbox already: its pages crashed at once
 * ("Requesting main frame too early!") and macOS said that Chrome quit. The servers that start Chrome are told to start
 * it without its own sandbox; the guard still holds it. Playwright's server reads it from its environment.
 */
const BROWSER_ENV = { PLAYWRIGHT_MCP_SANDBOX: 'false' }

/** The flags of Playwright's server for a browser of the user's choice, whose window may be wanted, like to sign in. */
const CHOSEN_PLAYWRIGHT = /^--(user-data-dir|cdp-endpoint|endpoint|extension|config|headless)(=|$)/

/**
 * The environment of a server that may start a browser. Playwright's runs without a window, as `withoutBrowserWindow`
 * says, unless its command chooses its browser; the environment that the user gave the server goes over this.
 */
export const browserEnv = (command: string[]): Record<string, string> =>
  command.some((part) => CHOSEN_PLAYWRIGHT.test(part))
    ? BROWSER_ENV
    : { ...BROWSER_ENV, PLAYWRIGHT_MCP_HEADLESS: 'true' }

/**
 * The program of chrome-devtools-mcp: `chrome-devtools-mcp@latest`, a path into its package, its bin file or the shim of
 * npm on Windows (`chrome-devtools-mcp.cmd`), never a wrapper with a similar name.
 */
const isChromeDevtools = (part: string) =>
  /(^|[/\\])chrome-devtools-mcp(@[^/\\]*)?(\.(cmd|exe|ps1|js|mjs|cjs))?([/\\]|$)/i.test(part)

/**
 * Whether a server brings a browser of its own, which is chrome-devtools-mcp with its Chrome. While the app of Vecdo is
 * open, the hub does not offer the tools of such a server, as the owner decided on 2026-12-11 (4a): the browser of the
 * task is the browser for checks then, which the user sees, and agents no longer ask to use another one beside it.
 */
export function bringsBrowser(command: readonly string[] | null): boolean {
  if (!command) return false
  if (command.some(isChromeDevtools)) return true
  // Also in the line that a shell is given to run, like `sh -c "npx -y chrome-devtools-mcp@latest; exit"`: its words.
  // Only of a shell: an argument of another program that names it in a sentence is no call of it.
  const ofShell = command.some((part) => /(^|[/\\])(sh|bash|zsh|dash|fish|cmd|powershell|pwsh)(\.exe)?$/i.test(part))
  return ofShell && command.some((part) => part.split(/[\s"'`;|&()<>]+/).some(isChromeDevtools))
}

/** chrome-devtools-mcp takes it as a flag for Chrome. */
export function withoutBrowserSandbox(command: string[]): string[] {
  if (!command.some(isChromeDevtools)) return command
  if (command.some((part) => part.includes('--no-sandbox'))) return command
  return [...command, '--chromeArg=--no-sandbox']
}

/**
 * The flags of chrome-devtools-mcp that say which Chrome it uses: a profile of the user's choice, a Chrome that runs
 * already, a file with its settings, or `--isolated` itself. With one of them, the user chose, and it stays as it is.
 */
const CHOSEN_CHROME =
  /^(--isolated|--no-isolated|--user-?data-?dir|--browser-?url|-u|--ws-?endpoint|-w|--auto-?connect|--config)(=|$)/i

/** The same in its file of settings, where `isolated: false` is a choice too. */
const CHOSEN_IN_SETTINGS = ['userDataDir', 'browserUrl', 'u', 'wsEndpoint', 'w', 'autoConnect']

/**
 * The file of settings that chrome-devtools-mcp finds by itself, with the environment it runs in, `null` when there is
 * none. Found as chrome-devtools-mcp 1.16 finds it:
 * `$PLUGIN_DATA/cd4a.config.json`, else `%LOCALAPPDATA%\Google\cd4a\config.json` on Windows or
 * `$XDG_CONFIG_HOME/cd4a/config.json` elsewhere, else `~/.config/cd4a/config.json`; the first that is there counts. Only
 * which Chrome it chooses is looked at, and nothing of it is kept.
 */
export function chromeSettings(
  env: Record<string, string | undefined>,
  platform: NodeJS.Platform = process.platform,
  home: string = platform === 'win32' ? homedir() : env.HOME || homedir(),
): Record<string, unknown> | 'unreadable' | null {
  if (env.CHROME_DEVTOOLS_MCP_NO_CONFIG_DISCOVERY) return null
  const global =
    platform === 'win32' && env.LOCALAPPDATA
      ? join(env.LOCALAPPDATA, 'Google', 'cd4a', 'config.json')
      : platform !== 'win32' && env.XDG_CONFIG_HOME && isAbsolute(env.XDG_CONFIG_HOME)
        ? join(env.XDG_CONFIG_HOME, 'cd4a', 'config.json')
        : join(home, '.config', 'cd4a', 'config.json')
  const places = [...(env.PLUGIN_DATA ? [join(env.PLUGIN_DATA, 'cd4a.config.json')] : []), global]
  // Each place on its own, like chrome-devtools-mcp: one that cannot be looked into, like a ~/.config of sudo, is no file
  // there, and the next place still counts.
  const isFile = (place: string) => {
    try {
      return statSync(place, { throwIfNoEntry: false })?.isFile() === true
    } catch {
      return false
    }
  }
  const file = places.find(isFile)
  if (!file) return null
  // An agent may write where it lies, like a pipe that takes its place after the look above: what is then no small file,
  // read without waiting, counts as chosen, and the command stays as it is. A link is followed, as chrome-devtools-mcp
  // follows it, like the links that tools for dotfiles make.
  const text = smallFileOf(file)
  if (text === null) return 'unreadable'
  try {
    const settings: unknown = JSON.parse(text.replace(/^\uFEFF/, ''))
    return typeof settings === 'object' && settings !== null ? (settings as Record<string, unknown>) : 'unreadable'
  } catch {
    // A file that it cannot read stops it anyway, with its own words; nothing is added to that.
    return 'unreadable'
  }
}

/**
 * Whether its settings choose its Chrome, like a profile or a Chrome that runs already, which `--isolated` must not
 * meet: it would not start ("Arguments userDataDir and isolated are mutually exclusive").
 */
export function chromeChosenIn(settings: ReturnType<typeof chromeSettings>): boolean {
  if (settings === null || settings === 'unreadable') return settings !== null
  // As chrome-devtools-mcp counts it: every value but none and false, also "" and null.
  const given = (value: unknown) => value !== undefined && value !== false
  return 'isolated' in settings || CHOSEN_IN_SETTINGS.some((key) => given(settings[key]))
}

/** The most that a file of settings may have: one that is larger is not read. */
const SETTINGS_BYTES = 64 * 1024

/**
 * The text of a small file, `null` for anything else: never from a pipe or a device, which could hold the engine up for
 * ever, and never more than `SETTINGS_BYTES`. A link is followed on every system, to a file that passes the same checks:
 * what is read decides only whether `--isolated` is added, and nothing of it is kept or shown.
 */
export function smallFileOf(path: string): string | null {
  let fd: number
  try {
    // Without waiting for a pipe that nothing writes to. Windows has no such flag, and no pipes in a folder.
    fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0))
  } catch {
    return null
  }
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size > SETTINGS_BYTES) return null
    const size = stat.size
    const bytes = Buffer.alloc(size)
    let read = 0
    while (read < size) {
      const count = readSync(fd, bytes, read, size - read, read)
      if (count === 0) break
      read += count
    }
    return bytes.subarray(0, read).toString('utf8')
  } catch {
    return null
  } finally {
    closeSync(fd)
  }
}

/**
 * chrome-devtools-mcp keeps one profile of Chrome for every copy of it on this computer, and a second one that starts
 * fails at once with "The browser is already running for …/chrome-devtools-mcp/chrome-profile", like beside the agents
 * of another app. The one that the hub starts gets a profile of its own with `--isolated`, made for it and removed when
 * its Chrome ends, unless the user chose which Chrome it uses, in its command or in its file of settings (`chosen`).
 */
export function withOwnBrowserProfile(command: string[], chosen = false): string[] {
  const at = command.findIndex(isChromeDevtools)
  if (at === -1 || chosen) return command
  if (command.slice(at + 1).some((part) => CHOSEN_CHROME.test(part))) return command
  return [...command, '--isolated']
}

/** What else says whether its Chrome has a window. */
const CHOSEN_WINDOW = /^--(no-)?headless(=|$)/i

/**
 * chrome-devtools-mcp opens its Chrome as a window over whatever the user does, as the owner saw on 2026-12-17: one that
 * the hub starts for an agent runs without a window, since the user watches an agent in the browser of Vecdo's panel.
 * Not when the user chose which Chrome it uses, in its command or its file of settings (`chosen`), like a profile to
 * sign in to or a Chrome that runs already, nor when the command says it itself: `--no-headless` brings the window back.
 */
export function withoutBrowserWindow(command: string[], chosen = false): string[] {
  const at = command.findIndex(isChromeDevtools)
  if (at === -1 || chosen) return command
  const own = command.slice(at + 1)
  // `--isolated` alone, of the user or of `withOwnBrowserProfile`, is a Chrome for this server, with nothing in it.
  if (own.some((part) => CHOSEN_WINDOW.test(part) || (CHOSEN_CHROME.test(part) && !/^--isolated$/i.test(part))))
    return command
  return [...command, '--headless']
}
