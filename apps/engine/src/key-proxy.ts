import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import http, { type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http'
import https from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Transform } from 'node:stream'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'

/**
 * The API that a CLI sends its requests to with an API key, as its adapter knows it (`AgentAdapter.keyApi`). Vecdo's
 * proxy (`KeyProxy`) talks to it for the CLI, so that no CLI and nothing in the data guard ever has the real key, as the
 * owner decided on 2026-12-10 (2A).
 */
export interface KeyApi {
  /** The official host of the provider. The proxy sends nothing anywhere else. */
  host: string
  /** The headers that can carry a key: the key of the turn comes in one of them, and none of them goes on. */
  keyHeaders: string[]
  /** The headers with the real key, which take their place. */
  auth(key: string): Record<string, string>
  /**
   * What a request with the key of a turn is, by its method and its path without the query: `model` asks the model and
   * costs money, `free` costs nothing. `null`: the CLI never makes it, so it is refused, like the files or the batches
   * of the account.
   */
  kind(method: string, path: string): 'model' | 'free' | null
  /** Adds what an answer of the model used to `used`: once for a whole answer in JSON, or for each event of a stream. */
  count(data: unknown, used: Usage): void
  /** An error that the CLI understands, in the format of the API. */
  error(problem: Problem, message: string): { status: number; body: unknown }
}

/** Why the proxy answers a request itself. */
export type Problem = 'key' | 'refused' | 'budget' | 'unreachable'

/** What one answer of the model used, in tokens. */
export interface Usage {
  model: string | null
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

/** A key for one turn, or one check of an account: what a CLI gets instead of the real key. */
export interface Grant {
  /** Where the CLI sends its requests. */
  url: string
  /** The key of the turn. Only this proxy takes it, and only until `revoke`. */
  token: string
  /** What all answers of the model together used so far, and how many requests are still under way. */
  used(): { usage: Usage; running: number }
  /** From now on the token is refused. A request that is under way ends too. */
  revoke(): void
}

export interface GrantOptions {
  api: KeyApi
  /** The real key, which stays in the memory of the engine. */
  key: string
  /** What may still be spent in US dollars. At 0 or less, a request that costs money is refused. */
  left(): number
  /** Each answer of the model, when it has ended. */
  onUsage?(usage: Usage): void
}

interface Granted extends GrantOptions {
  used: Usage
  running: Set<() => void>
}

const empty = (): Usage => ({ model: null, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })

/** All tokens of a usage: what went in, also from the cache, and what came out. */
export const tokensOf = ({ input, output, cacheRead, cacheWrite }: Usage): number =>
  input + output + cacheRead + cacheWrite

/**
 * The tokens that the CLI may not have counted yet when it says what it used: its answers that were still on the way, or
 * small requests of its own. A tenth of what it used counts as well.
 */
const SLACK_TOKENS = 100_000

/**
 * Whether something other than the CLI uses the key of a turn, like a command of the agent that found it: more tokens
 * went through the proxy than the CLI says it used, twice in a row, by more than answers on the way could explain. As
 * the owner chose on 2026-12-10, the money counts as the CLI says, and this only finds who else uses the key.
 */
export class KeyWatch {
  readonly #counted: () => number
  /** What the CLI had used before the run, from its first word about it. */
  #before: number | null = null
  #over = 0

  /** `counted`: the tokens that went through the proxy with the key of the turn so far. */
  constructor(counted: () => number) {
    this.#counted = counted
  }

  /** What the CLI says the whole conversation has used, in tokens. `true`: something else uses the key. */
  heard(conversation: number): boolean {
    const counted = this.#counted()
    this.#before ??= conversation - counted
    const run = conversation - this.#before
    const over = counted - run > Math.max(SLACK_TOKENS, run / 10)
    this.#over = over ? this.#over + 1 : 0
    return this.#over >= 2
  }
}

/** How the key of a turn starts, so that the proxy knows it from a key of the user's own, which it does not touch. */
const TOKEN_START = 'vecdo-turn-'

/** Headers that belong to one connection, which never go on to the other side. */
const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
])

/** More of an answer in JSON is not read for what it used. The CLI still gets all of it. */
const MAX_JSON = 16 * 1024 * 1024

export interface KeyProxyOptions {
  /** Only for tests: where the requests go instead of `https://<host>`. The host header still names the API. */
  upstream?: (api: KeyApi) => URL
}

/**
 * A server on this computer that takes the requests of a CLI with the key of a turn, puts the real key in its place and
 * sends them on to the official API, unchanged but for that header. Answers come back as they come, also a stream of
 * events, and what they used is counted. A request without the key of a turn goes on as it is, because the commands of
 * the agent inherit the base URL of the CLI. Each API gets its own port with the first grant for it, so that nothing
 * listens before an API key is used.
 */
export class KeyProxy {
  readonly #grants = new Map<string, Granted>()
  readonly #servers = new Map<KeyApi, { server: http.Server; port: Promise<number> }>()
  readonly #upstream: KeyProxyOptions['upstream']
  readonly #agent = new https.Agent({ keepAlive: true })

  constructor(options: KeyProxyOptions = {}) {
    this.#upstream = options.upstream
  }

  /** A key for one turn: until `revoke`, its requests reach `api` with `key`. */
  async grant(options: GrantOptions): Promise<Grant> {
    const port = await this.#listen(options.api)
    const token = `${TOKEN_START}${randomBytes(32).toString('base64url')}`
    const granted: Granted = { ...options, used: empty(), running: new Set() }
    this.#grants.set(token, granted)
    return {
      url: `http://127.0.0.1:${port}`,
      token,
      used: () => ({ usage: { ...granted.used }, running: granted.running.size }),
      revoke: () => {
        this.#grants.delete(token)
        for (const end of granted.running) end()
      },
    }
  }

  async close(): Promise<void> {
    for (const granted of this.#grants.values()) for (const end of granted.running) end()
    this.#grants.clear()
    const servers = [...this.#servers.values()]
    this.#servers.clear()
    this.#agent.destroy()
    await Promise.all(
      servers.map(async ({ server, port }) => {
        await port.catch(() => {})
        server.closeAllConnections()
        await new Promise<void>((resolve) => server.close(() => resolve()))
      }),
    )
  }

  #listen(api: KeyApi): Promise<number> {
    const running = this.#servers.get(api)
    if (running) return running.port
    const server = http.createServer((request, response) => this.#handle(request, response, api, server))
    const port = new Promise<number>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port))
    })
    this.#servers.set(api, { server, port })
    port.catch(() => this.#servers.delete(api))
    return port
  }

  #handle(request: IncomingMessage, response: ServerResponse, api: KeyApi, server: http.Server): void {
    const method = request.method ?? 'GET'
    const target = request.url ?? ''
    const port = (server.address() as AddressInfo).port
    // Only the form that a CLI sends to a base URL, and only to this address: not a page of another site in the browser
    // that found the port, nor a request meant for a proxy of other sites.
    const local = new Set([`127.0.0.1:${port}`, `localhost:${port}`])
    if (!target.startsWith('/') || target.startsWith('//') || !local.has(request.headers.host ?? '')) {
      response.writeHead(400, { 'content-type': 'text/plain' }).end('Vecdo: not a request for this proxy\n')
      return
    }
    const token = turnKeyIn(request.headers, api.keyHeaders)
    // What the agent's commands send with a key of their own, like an app of the project that uses the API: they inherit
    // the base URL of the CLI. It goes on as it is, and the proxy adds nothing.
    if (token === null) {
      this.#pass(request, response, api, null, false)
      return
    }
    const granted = this.#grants.get(token)
    if (!granted || granted.api !== api) {
      answer(response, api.error('key', 'Vecdo does not know this key of a turn, or its turn has ended'))
      return
    }
    const path = target.split('?')[0] ?? '/'
    const kind = api.kind(method, path)
    if (kind === null) {
      const message = `Vecdo lets the key of a turn reach only what its CLI needs from ${api.host}, and ${method} ${path} is not part of it`
      answer(response, api.error('refused', message))
      return
    }
    if (kind === 'model' && !(granted.left() > 0)) {
      const message = 'Vecdo stopped this request: what the task may spend with this key is used up'
      answer(response, api.error('budget', message))
      return
    }
    this.#pass(request, response, api, granted, kind === 'model')
  }

  /**
   * Sends the request on: with the real key of `granted` in place of the key of the turn, or as it is. `count`: what the
   * answer used counts.
   */
  #pass(
    request: IncomingMessage,
    response: ServerResponse,
    api: KeyApi,
    granted: Granted | null,
    count: boolean,
  ): void {
    const headers: Record<string, string | string[]> = {}
    const dropped = new Set([...HOP_BY_HOP, ...(granted ? api.keyHeaders : []), ...listed(request.headers.connection)])
    for (const [name, value] of Object.entries(request.headers)) {
      if (value !== undefined && !dropped.has(name)) headers[name] = value
    }
    headers.host = api.host
    if (granted) Object.assign(headers, api.auth(granted.key))
    const to = this.#upstream?.(api) ?? new URL(`https://${api.host}`)
    const send = to.protocol === 'http:' ? http.request : https.request
    const outgoing = send({
      protocol: to.protocol,
      hostname: to.hostname,
      port: to.port || (to.protocol === 'http:' ? 80 : 443),
      method: request.method,
      path: request.url,
      headers,
      ...(to.protocol === 'https:' ? { agent: this.#agent, servername: api.host } : {}),
    })
    const end = () => {
      outgoing.destroy()
      response.destroy()
    }
    granted?.running.add(end)
    const finish = () => void granted?.running.delete(end)
    outgoing.on('response', (incoming) => {
      const back: Record<string, string | string[]> = {}
      const droppedBack = new Set([...HOP_BY_HOP, ...listed(incoming.headers.connection)])
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (value !== undefined && !droppedBack.has(name)) back[name] = value
      }
      response.writeHead(incoming.statusCode ?? 502, back)
      response.flushHeaders()
      const counting = granted && count && incoming.statusCode === 200 ? new Counter(api, incoming.headers) : null
      incoming.on('data', (chunk: Buffer) => counting?.write(chunk))
      incoming.on('end', async () => {
        const usage = await counting?.end()
        if (granted && usage) {
          add(granted.used, usage)
          granted.onUsage?.(usage)
        }
        finish()
      })
      incoming.on('close', () => {
        if (!incoming.complete) end()
      })
      incoming.pipe(response)
    })
    outgoing.on('error', (error) => {
      finish()
      if (response.headersSent) return void response.destroy()
      answer(response, api.error('unreachable', `Vecdo could not reach ${api.host}: ${error.message}`))
    })
    // The CLI gave up on it, like when the user stops the turn.
    response.on('close', () => {
      if (!response.writableFinished) end()
      finish()
    })
    request.pipe(outgoing)
  }
}

/** The key of a turn in one of the headers `names`, also after "Bearer". `null` when none has one. */
function turnKeyIn(headers: IncomingHttpHeaders, names: string[]): string | null {
  for (const name of names) {
    const value = headers[name]
    for (const text of Array.isArray(value) ? value : [value ?? '']) {
      const token = text.replace(/^Bearer\s+/i, '').trim()
      if (token.startsWith(TOKEN_START)) return token
    }
  }
  return null
}

/** The names in a Connection header, which belong to that connection only. */
const listed = (value: string | undefined): string[] =>
  (value ?? '')
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean)

function answer(response: ServerResponse, { status, body }: { status: number; body: unknown }): void {
  const text = JSON.stringify(body)
  response
    .writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) })
    .end(text)
}

const add = (to: Usage, usage: Usage) => {
  to.model = usage.model ?? to.model
  to.input += usage.input
  to.output += usage.output
  to.cacheRead += usage.cacheRead
  to.cacheWrite += usage.cacheWrite
}

/** Reads what an answer used from a copy of it, as it comes: unpacked like the CLI does, a stream event by event. */
class Counter {
  readonly #api: KeyApi
  readonly #stream: boolean
  readonly #unpack: Transform | null
  readonly #decoder = new TextDecoder()
  readonly #used = empty()
  #text = ''
  #size = 0
  #broken = false

  constructor(api: KeyApi, headers: IncomingHttpHeaders) {
    this.#api = api
    this.#stream = /text\/event-stream/i.test(String(headers['content-type'] ?? ''))
    const encoding = String(headers['content-encoding'] ?? '').toLowerCase()
    this.#unpack =
      encoding === 'gzip' || encoding === 'x-gzip'
        ? createGunzip()
        : encoding === 'br'
          ? createBrotliDecompress()
          : encoding === 'deflate'
            ? createInflate()
            : null
    this.#unpack?.on('data', (chunk: Buffer) => this.#read(chunk))
    this.#unpack?.on('error', () => {
      this.#broken = true
    })
  }

  write(chunk: Buffer): void {
    if (this.#broken) return
    if (this.#unpack) this.#unpack.write(chunk)
    else this.#read(chunk)
  }

  /** What the whole answer used, `null` when it said nothing about it. */
  async end(): Promise<Usage | null> {
    if (this.#unpack && !this.#broken) {
      const unpacked = once(this.#unpack, 'end').catch(() => {})
      this.#unpack.end()
      await unpacked
    }
    this.#add(this.#decoder.decode())
    if (this.#stream) this.#events(this.#text)
    else this.#json(this.#text)
    const { input, output, cacheRead, cacheWrite } = this.#used
    return input + output + cacheRead + cacheWrite > 0 ? this.#used : null
  }

  #read(chunk: Buffer): void {
    // A letter of more than one byte can be cut between two pieces.
    this.#add(this.#decoder.decode(chunk, { stream: true }))
  }

  #add(text: string): void {
    if (!this.#stream) {
      this.#size += text.length
      if (this.#size <= MAX_JSON) this.#text += text
      return
    }
    this.#text += text.replaceAll('\r\n', '\n')
    const last = this.#text.lastIndexOf('\n\n')
    if (last < 0) return
    this.#events(this.#text.slice(0, last))
    this.#text = this.#text.slice(last + 2)
  }

  #events(text: string): void {
    for (const event of text.split('\n\n')) {
      const data = event
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim())
        .join('\n')
      if (data) this.#json(data)
    }
  }

  #json(text: string): void {
    try {
      this.#api.count(JSON.parse(text), this.#used)
    } catch {
      // Not JSON, like the end of a stream of some APIs: nothing was used there.
    }
  }
}
