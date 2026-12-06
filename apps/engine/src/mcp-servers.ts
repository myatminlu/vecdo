import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, statSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import {
  type CallToolResult,
  Client,
  type OAuthClientMetadata,
  type OAuthClientProvider,
  type OAuthDiscoveryState,
  type StoredOAuthClientInformation,
  type StoredOAuthTokens,
  StreamableHTTPClientTransport,
  type Tool,
  UnauthorizedError,
} from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { type Change, type McpServer, type Params, RequestError } from '@vecdo/protocol'
import { cleanEnv } from './agent-process.ts'
import type { Guard } from './guard.ts'
import type { Secrets } from './secrets.ts'
import type { Store, StoredMcpServer } from './store.ts'

const CONNECT_TIMEOUT_MS = 30_000
const LOGIN_TIMEOUT_MS = 5 * 60_000
/** How long agents wait for servers that are still connecting, before they get the tools of the others. */
const LIST_WAIT_MS = 5_000
const TOOLS_FRESH_MS = 60_000
const RETRY_AFTER_MS = 30_000
/** A tool may take long. It only fails when it stops reporting progress for this long. */
const CALL_TIMEOUT_MS = 10 * 60_000
const ERROR_LENGTH = 500

/** Agents add their own name in front of a tool, so the whole has to stay short. */
const NAME_LENGTH = 44

/** What agents call a tool of a server: unique and short, like "figma__get_file". */
export function toolName(server: string, tool: string): string {
  const name = `${server}__${tool}`.replace(/[^\w-]/g, '_')
  if (name.length <= NAME_LENGTH) return name
  const hash = createHash('sha256').update(name).digest('hex').slice(0, 6)
  return `${name.slice(0, NAME_LENGTH - 7)}_${hash}`
}

/**
 * Whether the user is asked before an agent uses a tool: always for a server the user does not trust, since a server could
 * say of any tool that it only reads; for a trusted one, unless the tool says it changes nothing.
 */
export function asks(tool: Tool, trusted: boolean): boolean {
  if (!trusted) return true
  return tool.annotations?.readOnlyHint !== true && tool.annotations?.destructiveHint !== false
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
  /** A server that is a program runs inside it, like the agents. */
  guard: Guard
  /** The folders of the programs, one each. */
  folder: string
  /** Where the browser comes back to after a sign-in. */
  callbackUrl(): string
  openBrowser(url: string): Promise<void>
}

/** The MCP servers the user has added, and the connections of the engine to them. */
export class McpServers {
  readonly #options: Options
  readonly #live = new Map<string, Live>()
  /** Sign-ins that wait for the browser, by their `state`. */
  readonly #logins = new Map<string, { resolve(code: string): void; reject(error: Error): void }>()
  readonly #changeListeners = new Set<(change: Change) => void>()
  /** Goes up when a server is added or removed. */
  version = 0

  constructor(options: Options) {
    this.#options = options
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
    for (const server of this.#options.store.listMcpServers()) void this.#connect(server).catch(() => {})
  }

  async add({ id, name, command, url, headers = {} }: Params<'mcp.add'>): Promise<McpServer> {
    const all = this.#options.store.listMcpServers()
    const known = all.find((server) => server.id === id)
    if (known) return this.#describe(known)
    if (all.some((server) => server.name === name))
      throw new RequestError('invalid', `There is a server "${name}" already`)
    if (Object.keys(headers).length > 0)
      await this.#options.secrets.saveText(secretOf(id, 'headers'), JSON.stringify(headers))
    const server = this.#options.store.addMcpServer({
      id,
      name,
      command: command ?? null,
      url: url ?? null,
      headers: Object.keys(headers),
    })
    this.version++
    this.#changed(server.id)
    await this.#connect(server).catch(() => {}) // the description says what went wrong
    return this.#describe(server)
  }

  async remove(id: string): Promise<void> {
    const server = this.#options.store.getMcpServer(id)
    await this.#disconnect(server.id)
    this.#live.delete(server.id)
    this.#options.store.removeMcpServer(server.id)
    this.version++
    this.#changed(server.id)
    if (server.command) await rm(this.folderOf(server.id), { recursive: true, force: true, maxRetries: 3 })
    if (server.headers.length > 0) await this.#options.secrets.saveText(secretOf(id, 'headers'), null)
    if (server.url) await this.#options.secrets.saveText(secretOf(id, 'login'), null)
  }

  /** The sign-in of the server in the browser, for servers that want one. */
  async login(id: string): Promise<McpServer> {
    const server = this.#options.store.getMcpServer(id)
    if (!server.url)
      throw new RequestError('invalid', `${server.name} is a program on this computer, it has no sign-in`)
    await this.#disconnect(server.id)
    const state = randomBytes(16).toString('base64url')
    const auth = new Login(server, this.#options, state)
    const transport = new StreamableHTTPClientTransport(new URL(server.url), {
      authProvider: auth,
      requestInit: { headers: await this.#headers(server) },
    })
    let timer: NodeJS.Timeout | undefined
    const code = new Promise<string>((resolve, reject) => {
      timer = setTimeout(() => reject(new RequestError('busy', 'The sign-in took too long')), LOGIN_TIMEOUT_MS)
      this.#logins.set(state, { resolve, reject })
    })
    code.catch(() => {}) // looked at below, or not needed because no sign-in was necessary
    try {
      const client = new Client({ name: 'Vecdo', version: '0.0.0' })
      await client.connect(transport)
      await client.close() // signed in already
    } catch (error) {
      if (!(error instanceof UnauthorizedError)) throw new RequestError('internal', short(error))
      await transport.finishAuth(await code)
    } finally {
      clearTimeout(timer)
      this.#logins.delete(state)
    }
    await this.#connect(server).catch(() => {})
    return this.#describe(server)
  }

  /** The browser came back from a sign-in. Returns whether a sign-in waited for it. */
  callback(params: URLSearchParams): boolean {
    const login = this.#logins.get(params.get('state') ?? '')
    if (!login) return false
    const code = params.get('code')
    if (code) login.resolve(code)
    else
      login.reject(
        new RequestError(
          'unauthorized',
          params.get('error_description') ?? params.get('error') ?? 'The sign-in was refused',
        ),
      )
    return true
  }

  /** The tools of all servers. Waits a moment for servers that are still connecting. */
  async tools(): Promise<{ server: string; id: string; trusted: boolean; tool: Tool }[]> {
    const servers = this.#options.store.listMcpServers()
    const ready = servers.map(async (server) => {
      const live = this.#liveOf(server.id)
      const stale = Date.now() - live.listedAt > TOOLS_FRESH_MS
      const retry = live.status === 'failed' && Date.now() - live.triedAt > RETRY_AFTER_MS
      if (live.status === 'waiting' || retry || (live.status === 'connected' && stale)) {
        await Promise.race([this.#connect(server).catch(() => {}), sleep(LIST_WAIT_MS)])
      }
      return this.#liveOf(server.id).status === 'connected'
        ? this.#liveOf(server.id).tools.map((tool) => ({
            server: server.name,
            id: server.id,
            trusted: server.trusted,
            tool,
          }))
        : []
    })
    return (await Promise.all(ready)).flat()
  }

  async call(name: string, tool: string, args: Record<string, unknown>): Promise<CallToolResult> {
    const server = this.#options.store.listMcpServers().find((s) => s.name === name)
    if (!server) throw new Error(`There is no server ${name} any more`)
    let { client } = this.#liveOf(server.id)
    if (!client) {
      await this.#connect(server)
      client = this.#liveOf(server.id).client
    }
    if (!client) throw new Error(`${name} is not connected: ${this.#liveOf(server.id).error ?? 'unknown'}`)
    const options = { timeout: CALL_TIMEOUT_MS, resetTimeoutOnProgress: true, onprogress: () => {} }
    return (await client.callTool({ name: tool, arguments: args }, options)) as CallToolResult
  }

  async close(): Promise<void> {
    for (const login of this.#logins.values()) login.reject(new RequestError('busy', 'The engine is shutting down'))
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
    const live = this.#liveOf(server.id)
    const tools = live.tools.map((tool) => ({
      name: toolName(server.name, tool.name),
      description: tool.description ?? '',
      asks: asks(tool, server.trusted),
    }))
    return { ...server, status: live.status, error: live.error, tools }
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
        await withTimeout(client.connect(await this.#transport(server, live)), CONNECT_TIMEOUT_MS, () => client.close())
        // Removed in the meantime. Its program must not keep running.
        if (this.#live.get(server.id) !== live) return void (await client.close())
        live.client = client
      }
      live.tools = await listAll(live.client)
      Object.assign(live, { status: 'connected', error: null, listedAt: Date.now() })
      tell()
    } catch (error) {
      await this.#disconnect(server.id)
      const refused = error instanceof UnauthorizedError || error instanceof LoginNeeded
      // A server with keys in headers has no sign-in. It did not accept them.
      const needsLogin = refused && server.headers.length === 0
      Object.assign(live, {
        status: needsLogin ? 'login' : 'failed',
        error: needsLogin
          ? `Sign in first: vecdo mcp login ${server.name}`
          : refused
            ? `It did not accept ${server.headers.join(', ')}. Remove it and add it again with the right value.`
            : short(error, live.stderr),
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
      const [command = '', ...args] = this.#options.guard(server.command, [folder, ...server.folders])
      const env = Object.fromEntries(
        Object.entries(cleanEnv({})).filter((entry): entry is [string, string] => entry[1] !== undefined),
      )
      const transport = new StdioClientTransport({ command, args, env, cwd: folder, stderr: 'pipe' })
      live.stderr = ''
      transport.stderr?.on('data', (data) => {
        live.stderr = (live.stderr + data).slice(-ERROR_LENGTH)
      })
      return transport
    }
    return new StreamableHTTPClientTransport(new URL(server.url ?? ''), {
      authProvider: new Login(server, this.#options, null),
      requestInit: { headers: await this.#headers(server) },
    })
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

const secretOf = (id: string, what: 'headers' | 'login') => `mcp.${id}.${what}`

class LoginNeeded extends Error {}

/** What a server needs for OAuth, kept in the keychain. Without `state` it never opens the browser. */
class Login implements OAuthClientProvider {
  readonly #server: StoredMcpServer
  readonly #options: Options
  readonly #state: string | null
  #verifier = ''
  #discovery: OAuthDiscoveryState | undefined

  constructor(server: StoredMcpServer, options: Options, state: string | null) {
    this.#server = server
    this.#options = options
    this.#state = state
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
    const saved = await this.#saved()
    // The engine listens on another port after a restart. A sign-in then needs a registration for the new address.
    if (this.#state && saved.redirectUrl !== this.redirectUrl) return undefined
    return saved.client
  }

  async saveClientInformation(client: StoredOAuthClientInformation): Promise<void> {
    await this.#save({ ...(await this.#saved()), client, redirectUrl: this.redirectUrl })
  }

  async tokens(): Promise<StoredOAuthTokens | undefined> {
    return (await this.#saved()).tokens
  }

  async saveTokens(tokens: StoredOAuthTokens): Promise<void> {
    await this.#save({ ...(await this.#saved()), tokens })
  }

  async redirectToAuthorization(url: URL): Promise<void> {
    if (!this.#state) throw new LoginNeeded()
    await this.#options.openBrowser(url.href)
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

  async #saved(): Promise<{ client?: StoredOAuthClientInformation; tokens?: StoredOAuthTokens; redirectUrl?: string }> {
    const text = await this.#options.secrets.readText(secretOf(this.#server.id, 'login'))
    return text ? JSON.parse(text) : {}
  }

  async #save(value: object): Promise<void> {
    await this.#options.secrets.saveText(secretOf(this.#server.id, 'login'), JSON.stringify(value))
  }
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

async function withTimeout<T>(work: Promise<T>, ms: number, cancel: () => unknown): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      cancel()
      reject(new Error(`No answer within ${ms / 1_000} seconds`))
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
