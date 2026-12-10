import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import http, { type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http'
import https from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Transform } from 'node:stream'
import { createBrotliDecompress, createGunzip, createInflate, createZstdDecompress } from 'node:zlib'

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
  /**
   * Adds what an answer of the model used to `used`: once for a whole answer in JSON, or for each event of a stream, as
   * soon as it comes. `end`: this was its end; `error`: the API ended it with an error, which costs nothing.
   */
  count(data: unknown, used: Usage): 'end' | 'error' | undefined
  /** An error that the CLI understands, in the format of the API. */
  error(problem: Problem, message: string): { status: number; body: unknown }
}

/** Why the proxy answers a request itself. */
export type Problem = 'key' | 'refused' | 'budget' | 'busy' | 'someone else' | 'unreachable'

/** What answers of the model used, in tokens. */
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
  /** What all answers of the model together used so far, also those still on the way. */
  used(): Usage
  /**
   * What the CLI says it has used in this run, in tokens, each time it says so. `true`: something other than the CLI uses
   * the key, which is ended then (`KeyWatch`).
   */
  heard(run: number): boolean
  /** Why the proxy refused a request of the turn, when it did: the money it may spend, or someone else using its key. */
  stopped(): 'budget' | 'someone else' | null
  /** From now on the token is refused. A request that is under way ends too. */
  revoke(): void
}

export interface GrantOptions {
  api: KeyApi
  /** The account of the key, so that its grants end when it is removed. */
  account: string
  /** The real key, which stays in the memory of the engine. */
  key: string
  /** What may still be spent in US dollars. At 0 or less, a request that costs money is refused. */
  left(): number
  /** Each answer of the model, when it has ended. */
  onUsage?(usage: Usage): void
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
 * What may go through the key of a turn more than the CLI has said it used, before the proxy stops it by itself: also
 * while the CLI says nothing for a long time, like during a long command, which may be the one that uses the key. Its
 * own answers on the way stay far below, also those of its agents together. A quarter of what it used counts as well.
 */
const UNSAID_TOKENS = 2_000_000

/** Requests to the model at the same time with one key: the CLI and its agents need far fewer. */
const AT_ONCE = 16

/**
 * Whether something other than the CLI uses the key of a turn, like a command of the agent that found it: more tokens
 * went through the proxy than the CLI says it used, twice in a row, by more than answers on the way could explain. As
 * the owner chose on 2026-12-10, the money counts as the CLI says, and this only finds who else uses the key.
 */
export class KeyWatch {
  readonly #counted: () => number
  /** What the CLI has said it used in this run. */
  #said = 0
  #over = 0

  /** `counted`: the tokens that went through the proxy with the key of the turn so far. */
  constructor(counted: () => number) {
    this.#counted = counted
  }

  /** What the CLI says it has used in this run, in tokens. `true`: something else uses the key. */
  heard(run: number): boolean {
    const counted = this.#counted()
    this.#said = Math.max(this.#said, run)
    const over = counted - this.#said > Math.max(SLACK_TOKENS, this.#said / 10)
    this.#over = over ? this.#over + 1 : 0
    return this.#over >= 2
  }

  /** Whether more went through than the CLI could have used without saying it yet, also before it says anything. */
  unsaid(): boolean {
    return this.#counted() - this.#said > Math.max(UNSAID_TOKENS, this.#said / 4)
  }
}

interface Granted extends GrantOptions {
  /** What ended answers used. Those on the way are in `running`. */
  used: Usage
  running: Usage[]
  ends: Set<() => void>
  /** Requests to the model under way. */
  asking: number
  watch: KeyWatch
  stopped: 'budget' | 'someone else' | null
  /** Connections of its own to the API, which no other request uses. */
  agent: http.Agent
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

/** Headers that say where a body ends: what a Connection header names never takes them away (`#pass`). */
const FRAMING = new Set(['content-length', 'transfer-encoding', 'host'])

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
 * the agent inherit the base URL of the CLI, on a connection of its own. Each API gets its own port with the first grant
 * for it, so that nothing listens before an API key is used.
 */
export class KeyProxy {
  readonly #grants = new Map<string, Granted>()
  readonly #servers = new Map<KeyApi, { server: http.Server; port: Promise<number> }>()
  readonly #upstream: KeyProxyOptions['upstream']

  constructor(options: KeyProxyOptions = {}) {
    this.#upstream = options.upstream
  }

  /** A key for one turn: until `revoke`, its requests reach `api` with `key`. */
  async grant(options: GrantOptions): Promise<Grant> {
    const port = await this.#listen(options.api)
    const token = `${TOKEN_START}${randomBytes(32).toString('base64url')}`
    const secure = (this.#upstream?.(options.api).protocol ?? 'https:') === 'https:'
    const agent = secure ? new https.Agent({ keepAlive: true }) : new http.Agent({ keepAlive: true })
    const granted: Granted = {
      ...options,
      ...{ used: empty(), running: [], ends: new Set(), asking: 0, stopped: null, agent },
      watch: new KeyWatch(() => tokensOf(total(granted))),
    }
    this.#grants.set(token, granted)
    const revoke = () => this.#end(token)
    return {
      url: `http://127.0.0.1:${port}`,
      token,
      used: () => total(granted),
      heard: (run) => {
        if (!granted.watch.heard(run)) return false
        granted.stopped = 'someone else'
        revoke()
        return true
      },
      stopped: () => granted.stopped,
      revoke,
    }
  }

  /** Ends the grants of an account, like when it is removed while a turn runs. */
  revokeAccount(account: string): void {
    for (const [token, granted] of this.#grants) if (granted.account === account) this.#end(token)
  }

  async close(): Promise<void> {
    for (const token of [...this.#grants.keys()]) this.#end(token)
    const servers = [...this.#servers.values()]
    this.#servers.clear()
    await Promise.all(
      servers.map(async ({ server, port }) => {
        await port.catch(() => {})
        server.closeAllConnections()
        await new Promise<void>((resolve) => server.close(() => resolve()))
      }),
    )
  }

  #end(token: string): void {
    const granted = this.#grants.get(token)
    if (!granted) return
    this.#grants.delete(token)
    for (const end of granted.ends) end()
    granted.agent.destroy()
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
    if (kind === 'model') {
      if (granted.watch.unsaid()) {
        granted.stopped = 'someone else'
        this.#end(token)
        answer(response, api.error('someone else', SOMEONE_ELSE))
        return
      }
      if (!(granted.left() > 0)) {
        granted.stopped = 'budget'
        const message = 'Vecdo stopped this request: what the task may spend with this key is used up'
        answer(response, api.error('budget', message))
        return
      }
      if (granted.asking >= AT_ONCE) {
        answer(response, api.error('busy', 'Vecdo lets one key ask the model only so often at the same time'))
        return
      }
    }
    this.#pass(request, response, api, granted, kind === 'model')
  }

  /**
   * Sends the request on: with the real key of `granted` in place of the key of the turn, on a connection of the grant,
   * or as it is, on a connection of its own. `count`: what the answer used is the grant's.
   */
  #pass(
    request: IncomingMessage,
    response: ServerResponse,
    api: KeyApi,
    granted: Granted | null,
    count: boolean,
  ): void {
    const headers: Record<string, string | string[]> = {}
    const named = listed(request.headers.connection).filter((name) => !FRAMING.has(name))
    const dropped = new Set([...HOP_BY_HOP, ...(granted ? api.keyHeaders : []), ...named])
    for (const [name, value] of Object.entries(request.headers)) {
      if (value !== undefined && !dropped.has(name)) headers[name] = value
    }
    // Where its body ends, as it came: without it a body could run into the next request on the same connection.
    if (/\bchunked\b/i.test(String(request.headers['transfer-encoding'] ?? '')))
      headers['transfer-encoding'] = 'chunked'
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
      // A request without the key of a turn never shares a connection with one that has the real key.
      agent: granted ? granted.agent : false,
      ...(to.protocol === 'https:' ? { servername: api.host } : {}),
    })
    const end = () => {
      outgoing.destroy()
      response.destroy()
    }
    granted?.ends.add(end)
    const counting = count ? granted : null
    const running = empty()
    if (counting) {
      counting.asking += 1
      counting.running.push(running)
    }
    let counter: Counter | null = null
    let done = false
    const finish = async (how: 'ended' | 'cut' | 'failed') => {
      if (done) return
      done = true
      granted?.ends.delete(end)
      if (!counting) return
      counting.asking -= 1
      // An answer that the CLI cut off was used up to there, and costs that. One that the API ended with an error, or
      // that broke on the way from it, costs nothing.
      const usage = how === 'failed' || !counter ? null : await counter.end(how === 'cut')
      counting.running.splice(counting.running.indexOf(running), 1)
      if (usage) {
        add(counting.used, usage)
        counting.onUsage?.(usage)
      }
    }
    outgoing.on('response', (incoming) => {
      const back: Record<string, string | string[]> = {}
      const droppedBack = new Set([...HOP_BY_HOP, ...listed(incoming.headers.connection)])
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (value !== undefined && !droppedBack.has(name)) back[name] = value
      }
      response.writeHead(incoming.statusCode ?? 502, back)
      response.flushHeaders()
      counter = counting && incoming.statusCode === 200 ? new Counter(api, incoming.headers, running) : null
      incoming.on('data', (chunk: Buffer) => counter?.write(chunk))
      incoming.on('end', () => void finish('ended'))
      incoming.on('close', () => {
        if (incoming.complete) return
        end()
        void finish('failed')
      })
      incoming.pipe(response)
    })
    outgoing.on('error', (error) => {
      void finish(response.headersSent ? 'cut' : 'failed')
      if (response.headersSent) return void response.destroy()
      answer(response, api.error('unreachable', `Vecdo could not reach ${api.host}: ${error.message}`))
    })
    // The CLI gave up on it, like when the user stops the turn.
    response.on('close', () => {
      if (response.writableFinished) return
      end()
      void finish('cut')
    })
    request.pipe(outgoing)
  }
}

/** What the chat says when the proxy stopped the key of a turn because something other than the CLI used it. */
export const SOMEONE_ELSE =
  'Vecdo stopped the key of this turn: more went through it than the agent used, so something else in the task used it, like a command of the agent'

/** What ended answers used together with those on the way. */
function total({ used, running }: Granted): Usage {
  const sum = { ...used }
  for (const usage of running) add(sum, usage)
  return sum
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

/** The names in a Connection or Content-Encoding header. */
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

/** The unpacker of one content coding, `null` for one that is not known. */
function unpacker(coding: string): Transform | null {
  if (coding === 'gzip' || coding === 'x-gzip') return createGunzip()
  if (coding === 'br') return createBrotliDecompress()
  if (coding === 'deflate') return createInflate()
  if (coding === 'zstd') return createZstdDecompress()
  return null
}

/**
 * Reads what an answer used from a copy of it, as it comes: unpacked like the CLI does, a stream event by event, into
 * `used`, which counts while the answer is still on the way.
 */
class Counter {
  readonly #api: KeyApi
  readonly #stream: boolean
  /** The first unpacker, which the bytes go into, and the last, which gives the text. */
  readonly #unpack: { first: Transform; last: Transform } | null
  readonly #decoder = new TextDecoder()
  readonly #used: Usage
  #text = ''
  #size = 0
  /** The bytes cannot be read: packed in a way that is not known, or broken. */
  #unreadable = false
  #ended: 'end' | 'error' | undefined

  constructor(api: KeyApi, headers: IncomingHttpHeaders, used: Usage) {
    this.#api = api
    this.#used = used
    this.#stream = /text\/event-stream/i.test(String(headers['content-type'] ?? ''))
    // Several codings come in the order in which they were applied, so they are undone from the last.
    const codings = listed(String(headers['content-encoding'] ?? '')).filter((coding) => coding !== 'identity')
    const unpackers = codings.reverse().map(unpacker)
    const chain = unpackers.filter((one): one is Transform => one !== null)
    this.#unreadable = chain.length < unpackers.length
    for (const [n, one] of chain.entries()) {
      one.on('error', () => {
        this.#unreadable = true
      })
      const next = chain[n + 1]
      if (next) one.pipe(next)
    }
    const first = chain[0]
    const last = chain.at(-1)
    this.#unpack = first && last ? { first, last } : null
    this.#unpack?.last.on('data', (chunk: Buffer) => this.#read(chunk))
  }

  write(chunk: Buffer): void {
    if (this.#unreadable) return
    if (this.#unpack) this.#unpack.first.write(chunk)
    else this.#read(chunk)
  }

  /**
   * What the whole answer used, `null` when it said nothing about it, or when the API ended it with an error. `cut`: the
   * CLI did not wait for the end, so what came so far counts.
   */
  async end(cut: boolean): Promise<Usage | null> {
    if (this.#unpack && !this.#unreadable) {
      const unpacked = once(this.#unpack.last, 'end').catch(() => {})
      this.#unpack.first.end()
      await unpacked
    }
    if (!this.#unreadable) {
      this.#add(this.#decoder.decode())
      if (this.#stream) this.#events(this.#text)
      else if (!cut) this.#json(this.#text)
    }
    if (this.#ended === 'error') return null
    return tokensOf(this.#used) > 0 ? { ...this.#used } : null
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
      this.#ended = this.#api.count(JSON.parse(text), this.#used) ?? this.#ended
    } catch {
      // Not JSON, like the end of a stream of some APIs: nothing was used there.
    }
  }
}
