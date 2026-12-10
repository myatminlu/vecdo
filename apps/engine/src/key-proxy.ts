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
  /**
   * A part of a request to the model that the API does not count by its letters, like a picture or a PDF given as data,
   * in `block`, an object in the list or the object named `parent`: which of its entries, and what that is estimated
   * at, in tokens (`estimateTokens`). `null`: all of it counts by its letters.
   */
  countsAs(block: Record<string, unknown>, parent: string | null): { entry: string; tokens: number } | null
  /**
   * The most that a request to the model may cost besides its input, from its body and its headers: what its answer may
   * use at most, its `max_tokens`, or `null` when the API may do more for it, like a search on the web; and how much
   * its context holds, which its input is never more than.
   */
  bounds(request: unknown, headers: IncomingHttpHeaders): Bounds
  /**
   * Why a request to the model with the key of a turn does not go on, though it is of a kind that the CLI makes: it asks
   * for what the CLI never asks, by which the API could run code, or reach servers and files, for the key at a cost
   * that no answer says (review round 5, finding 3). `null`: it goes on.
   */
  refuses(request: unknown, headers: IncomingHttpHeaders): string | null
  /** An error that the CLI understands, in the format of the API. */
  error(problem: Problem, message: string): { status: number; body: unknown }
}

/** Why the proxy answers a request itself. */
export type Problem = 'key' | 'refused' | 'budget' | 'busy' | 'someone else' | 'too big' | 'unreachable'

/** What answers of the model used, in tokens. */
export interface Usage {
  model: string | null
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

/** The most that a request to the model may cost besides its input (`KeyApi.bounds`), in tokens. */
export interface Bounds {
  /** What its answer may use at most, `null` when the API may do more for it, like a search on the web. */
  output: number | null
  /** How much its context holds, which its input is never more than. */
  context: number
}

/** A key for one turn, or one check of an account: what a CLI gets instead of the real key. */
export interface Grant {
  /** Where the CLI sends its requests. */
  url: string
  /** The key of the turn. Only this proxy takes it, and only until `revoke`. */
  token: string
  /** What the answers of the model said they used so far, also those still on the way and those cut off. */
  used(): Usage
  /**
   * What the watch holds against the key so far (`KeyWatch`): the requests whose answers ended, broke or were cut off, by
   * what they weigh (`weightOf`), and as much as those that broke or were cut off could have cost.
   */
  counted(): number
  /**
   * What the CLI says it has used in this run, by what it weighs (`weightOf`), each time it says so; `final` at the end of
   * a round, when it has counted all its answers. `true`: something other than the CLI uses the key, which is ended then
   * (`KeyWatch`).
   */
  heard(run: number, final?: boolean): boolean
  /**
   * How the proxy asks the CLI to say what it used, which it says through `heard`: before it stops a key through which
   * more went than the CLI said, as answers that ended may not be in what the CLI said yet, like while it runs a tool.
   */
  asks(ask: () => void): void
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
  /** Each answer of the model that ended, with what it used. */
  onUsage?(usage: Usage): void
}

const empty = (): Usage => ({ model: null, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })

/** All tokens of a usage: what went in, also from the cache, and what came out. */
export const tokensOf = ({ input, output, cacheRead, cacheWrite }: Usage): number =>
  input + output + cacheRead + cacheWrite

/**
 * What a usage weighs for the watch (`KeyWatch`), in tokens: what was read again from the cache counts a tenth, as it
 * costs a tenth (review round 5, F3 and N1). Otherwise a large context that the CLI and its agents send again and again
 * counts ten times what it costs, also in answers that broke on the way and that the CLI asked again, and stops a key
 * that only the CLI used. What the CLI says it used weighs the same (`Grant.heard`).
 */
export const weightOf = ({ input, output, cacheRead, cacheWrite }: Omit<Usage, 'model'>): number =>
  input + output + cacheWrite + Math.ceil(cacheRead / 10)

/** Small requests of the CLI that it may not count itself. A tenth of what it used counts as well. */
const SLACK_TOKENS = 100_000

/**
 * What may go through the key of a turn more than the CLI has said it used, before the proxy stops it by itself: also
 * while the CLI says nothing for a long time, like during a long command, which may be the one that uses the key. Its
 * own answers on the way stay far below, also those of its agents together. A quarter of what it used counts as well.
 */
const UNSAID_TOKENS = 2_000_000

/**
 * How long the CLI may take to count an answer that has ended: one that ended later than this before it said what it
 * used is not held against what it said.
 */
const LAG_MS = 1_000

/**
 * How long the proxy waits for the CLI to say what it used, when more went through a key than the CLI said: it asks the
 * CLI first (`Grant.asks`), which answers within moments, also while it runs a tool, before it stops the key.
 */
const ASK_MS = 5_000

/** Requests to the model at the same time with one key: the CLI and its agents need far fewer. */
const AT_ONCE = 16

/** The body of a request to the model that the proxy reads, at most: more than any API takes. */
const MAX_BODY = 64 * 1024 * 1024

/**
 * Whether something other than the CLI uses the key of a turn, like a command of the agent that found it, by what its
 * requests weigh (`weightOf`). Answers that ended a while before the CLI said what it used must be in what it said: when
 * more ended than it said, twice in a row, or once at the end of a round, by more than its small requests explain,
 * someone else used the key (`heard`). And when far more went through, also what broke or was cut off on the way, than
 * the CLI could have used without saying it, the proxy stops the key by itself (`unsaid`), after it asked the CLI once
 * more. A request counts once its answer ended, broke or was cut off: before, the CLI cannot have said it, and at most
 * `AT_ONCE` are on the way (review round 5, N1). As the owner chose on 2026-12-10, the money counts as the CLI says,
 * and this only finds who else uses the key.
 */
export class KeyWatch {
  readonly #ended: (asOf: number) => number
  readonly #cutOff: () => number
  readonly #now: () => number
  readonly #lagMs: number
  /** What the CLI has said it used in this run. */
  #said = 0
  #over = 0

  /**
   * `ended`: what the answers that had ended at a time weigh; `cutOff`: what the requests whose answers broke or were cut
   * off weigh, with as much as they could have cost, which the CLI never says.
   */
  constructor({
    ended,
    cutOff,
    now = Date.now,
    lagMs = LAG_MS,
  }: { ended: (asOf: number) => number; cutOff: () => number; now?: () => number; lagMs?: number }) {
    this.#ended = ended
    this.#cutOff = cutOff
    this.#now = now
    this.#lagMs = lagMs
  }

  /**
   * What the CLI says it has used in this run, by what it weighs (`weightOf`). `final`: at the end of a round, when it has
   * counted all of its answers, so that once is enough. `true`: something else uses the key.
   */
  heard(run: number, final = false): boolean {
    this.#said = Math.max(this.#said, run)
    const ended = this.#ended(this.#now() - this.#lagMs)
    const over = ended - this.#said > Math.max(SLACK_TOKENS, this.#said / 10)
    this.#over = over ? this.#over + 1 : 0
    return this.#over >= (final ? 1 : 2)
  }

  /**
   * Whether more went through than the CLI could have used without saying it yet, also before it says anything, with
   * `more` that is about to go: the answers that ended a while before, like for `heard`, and all that broke or was cut
   * off.
   */
  unsaid(more = 0): boolean {
    const through = this.#ended(this.#now() - this.#lagMs) + this.#cutOff()
    return through + more - this.#said > Math.max(UNSAID_TOKENS, this.#said / 4)
  }
}

/** A request to the model with the key of a turn, until its answer has ended or was cut off. */
interface Flight {
  /** What its input is estimated at, until its answer says what it used. */
  estimate: number
  /** The most it may cost besides its input. */
  bounds: Bounds
  /** What its answer said it used so far. */
  usage: Usage
}

interface Granted extends GrantOptions {
  /** The key of the turn. */
  token: string
  /** What the answers that ended used: what the CLI counts. */
  ended: Usage
  /** What the answers that ended so far weigh (`weightOf`), by when: for `KeyWatch`. */
  endedAt: { at: number; tokens: number }[]
  /** What answers that broke or were cut off said they used. */
  cut: Usage
  /** As much more as those could have cost, by what it weighs: for `KeyWatch`. */
  guessed: number
  flights: Set<Flight>
  ends: Set<() => void>
  /** Requests to the model under way, also those whose body still comes. */
  asking: number
  watch: KeyWatch
  stopped: 'budget' | 'someone else' | null
  /** Connections of its own to the API, which no other request uses. */
  agent: http.Agent
  /** How the CLI is asked to say what it used (`Grant.asks`). */
  ask: (() => void) | null
  /** What waits for the CLI to say what it used, after it was asked. */
  waiting: (() => void)[]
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
  /** Only for tests: how long the CLI may take to count an answer (`KeyWatch`). */
  watchLagMs?: number
  /** Only for tests: how long the proxy waits for the CLI to say what it used, when it asked (`ASK_MS`). */
  watchAskMs?: number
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
  readonly #lagMs: number
  readonly #askMs: number

  constructor(options: KeyProxyOptions = {}) {
    this.#upstream = options.upstream
    this.#lagMs = options.watchLagMs ?? LAG_MS
    this.#askMs = options.watchAskMs ?? ASK_MS
  }

  /** A key for one turn: until `revoke`, its requests reach `api` with `key`. */
  async grant(options: GrantOptions): Promise<Grant> {
    const port = await this.#listen(options.api)
    const token = `${TOKEN_START}${randomBytes(32).toString('base64url')}`
    const secure = (this.#upstream?.(options.api).protocol ?? 'https:') === 'https:'
    const agent = secure ? new https.Agent({ keepAlive: true }) : new http.Agent({ keepAlive: true })
    const granted: Granted = {
      ...options,
      token,
      ...{ ended: empty(), endedAt: [], cut: empty(), guessed: 0, flights: new Set(), ends: new Set() },
      ...{ asking: 0, stopped: null, agent, ask: null, waiting: [] },
      watch: new KeyWatch({
        ended: (asOf) => granted.endedAt.findLast(({ at }) => at <= asOf)?.tokens ?? 0,
        cutOff: () => cutOffTokens(granted),
        lagMs: this.#lagMs,
      }),
    }
    this.#grants.set(token, granted)
    const revoke = () => this.#end(token)
    return {
      url: `http://127.0.0.1:${port}`,
      token,
      used: () => usedBy(granted),
      counted: () => weightOf(granted.ended) + cutOffTokens(granted),
      heard: (run, final) => {
        const someoneElse = granted.watch.heard(run, final)
        if (someoneElse) {
          granted.stopped = 'someone else'
          revoke()
        }
        for (const wake of granted.waiting.splice(0)) wake()
        return someoneElse
      },
      asks: (ask) => {
        granted.ask = ask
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
      this.#pass(request, response, api, null, null)
      return
    }
    const granted = this.#grants.get(token)
    if (!granted || granted.api !== api) {
      answer(response, api.error('key', UNKNOWN_KEY))
      return
    }
    const path = target.split('?')[0] ?? '/'
    const kind = api.kind(method, path)
    if (kind === null) {
      const message = `Vecdo lets the key of a turn reach only what its CLI needs from ${api.host}, and ${method} ${path} is not part of it`
      answer(response, api.error('refused', message))
      return
    }
    if (kind === 'free') {
      this.#pass(request, response, api, granted, null)
      return
    }
    if (!this.#admits(granted, response)) return
    granted.asking += 1
    // Never an error that stops the engine, whatever a request holds.
    this.#toModel(granted, request, response).catch((error) => {
      console.error('A request to the model could not be sent on', error)
      response.destroy()
    })
  }

  /**
   * A request to the model with the key of a turn that `#admits` let in. Its body first, so that what it may cost is
   * known before it goes, and it goes only while the CLI could have used all that went through (`#goesOn`). Its place
   * among those at once (`asking`) comes back when its answer ends, or here when it does not go.
   */
  async #toModel(granted: Granted, request: IncomingMessage, response: ServerResponse): Promise<void> {
    const { api, token } = granted
    let sent = false
    try {
      const body = await bodyOf(request).catch((error: Error & { tooBig?: boolean }) => {
        if (error.tooBig) answer(response, api.error('too big', 'Vecdo takes requests to the model up to 64 MB'))
        else response.destroy()
        return null
      })
      if (body === null) return
      const asked = askedOf(body, request.headers, api)
      if (typeof asked === 'string') {
        answer(response, api.error('refused', asked))
        return
      }
      const goesOn = this.#grants.get(token) === granted && (await this.#goesOn(granted, asked.estimate))
      if (this.#grants.get(token) !== granted) {
        // Ended meanwhile: with the turn, or because someone else used the key.
        if (granted.stopped === 'someone else') answer(response, api.error('someone else', SOMEONE_ELSE))
        else answer(response, api.error('key', UNKNOWN_KEY))
      } else if (!goesOn) this.#someoneElse(token, granted, response)
      else {
        this.#pass(request, response, api, granted, { ...asked, usage: empty() }, asked.body)
        sent = true
      }
    } finally {
      if (!sent) granted.asking -= 1
    }
  }

  /**
   * Whether the key of a turn goes on although more went through it than the CLI said (`KeyWatch.unsaid`), with `more`
   * that is about to go. The CLI is asked to say what it used first, and the watch decides again when it did, or after
   * `ASK_MS`: answers that ended may not be in what it said yet, like while it runs a tool, or when large ones ended
   * together (review round 5). Without a way to ask, like for the check of an account, at once.
   */
  async #goesOn(granted: Granted, more = 0): Promise<boolean> {
    if (!granted.watch.unsaid(more)) return true
    const { ask } = granted
    if (!ask) return false
    await new Promise<void>((resolve) => {
      const timer = setTimeout(wake, this.#askMs)
      function wake() {
        clearTimeout(timer)
        // Also when the CLI did not say it in time, so that the next time it is asked again.
        const at = granted.waiting.indexOf(wake)
        if (at !== -1) granted.waiting.splice(at, 1)
        resolve()
      }
      // Once for all that wait at the same time.
      if (granted.waiting.push(wake) === 1) ask()
    })
    return !granted.watch.unsaid(more)
  }

  /** After an answer ended, broke or was cut off: the key goes on (`#goesOn`), or is stopped. */
  async #watchAfter(granted: Granted): Promise<void> {
    if (this.#grants.get(granted.token) !== granted) return
    if ((await this.#goesOn(granted)) || this.#grants.get(granted.token) !== granted) return
    granted.stopped = 'someone else'
    this.#end(granted.token)
  }

  /** Whether a request to the model with the key of a turn may go, or why not, which it answers itself. */
  #admits(granted: Granted, response: ServerResponse): boolean {
    const { api } = granted
    if (!(granted.left() > 0)) {
      granted.stopped = 'budget'
      answer(
        response,
        api.error('budget', 'Vecdo stopped this request: what the task may spend with this key is used up'),
      )
      return false
    }
    if (granted.asking >= AT_ONCE) {
      answer(response, api.error('busy', 'Vecdo lets one key ask the model only so often at the same time'))
      return false
    }
    return true
  }

  #someoneElse(token: string, granted: Granted, response: ServerResponse): void {
    granted.stopped = 'someone else'
    this.#end(token)
    answer(response, granted.api.error('someone else', SOMEONE_ELSE))
  }

  /**
   * Sends the request on: with the real key of `granted` in place of the key of the turn, on a connection of the grant,
   * or as it is, on a connection of its own. `flight`: a request to the model, whose cost counts; `body`: its body, which
   * was read already.
   */
  #pass(
    request: IncomingMessage,
    response: ServerResponse,
    api: KeyApi,
    granted: Granted | null,
    flight: Flight | null,
    body?: Buffer,
  ): void {
    const headers: Record<string, string | string[]> = {}
    const named = listed(request.headers.connection).filter((name) => !FRAMING.has(name))
    const dropped = new Set([...HOP_BY_HOP, ...(granted ? api.keyHeaders : []), ...named])
    for (const [name, value] of Object.entries(request.headers)) {
      if (value !== undefined && !dropped.has(name)) headers[name] = value
    }
    // Where its body ends: by the length of the body that the proxy read and sends itself, or as it came, without which a
    // body could run into the next request on the same connection.
    if (body) headers['content-length'] = String(body.length)
    else if (/\bchunked\b/i.test(String(request.headers['transfer-encoding'] ?? '')))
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
    const counting = flight ? granted : null
    if (counting && flight) counting.flights.add(flight)
    let counter: Counter | null = null
    let status: number | null = null
    /** Whether anything of its answer came from the API. */
    let came = false
    let done = false
    const finish = async (how: 'ended' | 'cut' | 'broken') => {
      if (done) return
      done = true
      granted?.ends.delete(end)
      if (!counting || !flight) return
      counting.asking -= 1
      const read = counter ? await counter.end(how !== 'ended') : null
      counting.flights.delete(flight)
      const said = tokensOf(flight.usage) > 0
      // The API ended it with an error: it costs nothing.
      if (read?.ended === 'error' || (status !== null && status !== 200)) return
      if (how === 'broken' && !came) {
        // The API or the network broke it before anything of its answer came: it costs nothing, or the CLI asks again,
        // which counts. No command can have a hand in it, as one can only hold up an answer that comes, by not reading
        // it (review round 5, F3).
        return
      }
      if (read?.ended === 'end' && !read.unreadable) {
        // It reached its end, also when the CLI closed the connection as soon as it read the end, as Claude Code does.
        add(counting.ended, flight.usage)
        counting.endedAt.push({ at: Date.now(), tokens: weightOf(counting.ended) })
        counting.onUsage?.({ ...flight.usage })
      } else {
        // Cut off by the CLI, broke on the way, or with an answer that cannot be read: what it said it used, and as much
        // more as it could have cost (`mostOf`).
        if (said) add(counting.cut, flight.usage)
        counting.guessed += Math.max(0, mostOf(flight) - weightOf(flight.usage))
      }
      // When the CLI could have counted it: whether all that went through is still what the CLI could have used.
      setTimeout(() => void this.#watchAfter(counting), this.#lagMs + 1).unref()
    }
    outgoing.on('response', (incoming) => {
      status = incoming.statusCode ?? 502
      const back: Record<string, string | string[]> = {}
      const droppedBack = new Set([...HOP_BY_HOP, ...listed(incoming.headers.connection)])
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (value !== undefined && !droppedBack.has(name)) back[name] = value
      }
      response.writeHead(status, back)
      response.flushHeaders()
      counter = flight && status === 200 ? new Counter(api, incoming.headers, flight.usage) : null
      incoming.on('data', (chunk: Buffer) => {
        came = true
        counter?.write(chunk)
      })
      incoming.on('end', () => void finish('ended'))
      incoming.on('close', () => {
        if (incoming.complete) return
        end()
        void finish('broken')
      })
      incoming.pipe(response)
    })
    outgoing.on('error', (error) => {
      void finish('broken')
      if (response.headersSent) return void response.destroy()
      answer(response, api.error('unreachable', `Vecdo could not reach ${api.host}: ${error.message}`))
    })
    // The CLI gave up on it, like when the user stops the turn.
    response.on('close', () => {
      if (response.writableFinished) return
      end()
      void finish('cut')
    })
    if (body) outgoing.end(body)
    else request.pipe(outgoing)
  }
}

/** What the chat says when the proxy stopped the key of a turn because something other than the CLI used it. */
export const SOMEONE_ELSE =
  'Vecdo stopped the key of this turn: more went through it than the agent used, so something else in the task used it, like a command of the agent'

/** What the CLI hears with a key of a turn that the proxy does not know, or no longer. */
const UNKNOWN_KEY = 'Vecdo does not know this key of a turn, or its turn has ended'

/** What the answers of a grant said they used: those that ended, were cut off, and are on the way. */
function usedBy({ ended, cut, flights }: Granted): Usage {
  const sum = { ...ended }
  add(sum, cut)
  for (const { usage } of flights) add(sum, usage)
  return sum
}

/**
 * What the requests of a grant whose answers broke or were cut off weigh (`weightOf`), with as much more as they could
 * have cost: what the CLI never says.
 */
function cutOffTokens({ cut, guessed }: Granted): number {
  return weightOf(cut) + guessed
}

/** The whole body of a request, at most `MAX_BODY`. */
function bodyOf(request: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY) {
        request.removeAllListeners('data')
        request.resume()
        reject(Object.assign(new Error('too big'), { tooBig: true }))
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => resolve(Buffer.concat(chunks)))
    request.on('error', reject)
    request.on('close', () => {
      if (!request.complete) reject(new Error('closed'))
    })
  })
}

/**
 * What the proxy knows of a request to the model before it sends it on: what its input is estimated at
 * (`estimateTokens`), the most that it may cost besides (`KeyApi.bounds`), and the body that goes on. Text that is not
 * JSON counts by its bytes and goes on as it came, which the API refuses without cost. JSON goes on as the proxy read
 * it, written again: an object with a name twice, like two `max_tokens`, could mean one thing here and another to the
 * API (review round 5, finding 6). Or why it does not go on, for what the CLI never sends: a request packed, like with
 * gzip (review round 4, F4: Node unpacks only the first of several streams one after another, also of gzip after a few
 * zeros, so the estimate could be far less than what the API counts), what the API may not run for a key of a turn
 * (`KeyApi.refuses`), or JSON nested too deep to be written again. This never throws, so that no request can stop the
 * engine or keep its place among those at once (F5).
 */
function askedOf(
  body: Buffer,
  headers: IncomingHttpHeaders,
  api: KeyApi,
): (Pick<Flight, 'estimate' | 'bounds'> & { body: Buffer }) | string {
  const packing = listed(String(headers['content-encoding'] ?? '')).find((coding) => coding !== 'identity')
  if (packing !== undefined) {
    return `Vecdo reads a request to the model before it sends it on, and takes it only as it is, not packed as ${packing}`
  }
  let json: unknown = null
  try {
    json = JSON.parse(body.toString('utf8'))
  } catch {
    // Counts by its bytes.
  }
  let sent = body
  try {
    if (json !== null) sent = Buffer.from(JSON.stringify(json))
  } catch {
    return 'Vecdo reads a request to the model before it sends it on, and this one is nested too deep to be read'
  }
  try {
    const refused = api.refuses(json, headers)
    if (refused !== null) return refused
    const estimate = json !== null && typeof json === 'object' ? estimateTokens(json, api) : Math.ceil(body.length / 3)
    return { estimate, bounds: api.bounds(json, headers), body: sent }
  } catch {
    return { estimate: Math.ceil(body.length / 3), bounds: { output: null, context: MOST_CONTEXT }, body: sent }
  }
}

/** How much the context of a request to the model holds when its API cannot say: as much as any model holds. */
const MOST_CONTEXT = 1_000_000

/**
 * The most that a request to the model whose answer did not reach its end could have cost, by what it weighs
 * (`weightOf`), also when it was cut off on the way (review round 4, F3). Once the start of its answer said what went
 * in: that, and as much as it may answer, unless the API does more for it. Before that: as much as its context holds,
 * or its estimate, as its input could have been far more than its body, and the API may count what it did before the
 * connection was closed. The CLI rarely gives up on an answer, like when the user stops a turn.
 */
function mostOf({ estimate, bounds, usage }: Flight): number {
  const input = usage.input + usage.cacheRead + usage.cacheWrite
  if (input > 0 && bounds.output !== null) return weightOf({ ...usage, output: 0 }) + bounds.output
  return Math.max(bounds.context, estimate)
}

/**
 * What the input of a request to the model is estimated at, in tokens, before its answer says: a token for about every
 * three letters of its text and of its names, and what `api.countsAs` says for a part that the API does not count by
 * its letters, like a picture or a PDF given as data, but in the input of a tool, which is only text to the API (review
 * round 5, finding 4). Walked without calling itself, so that no depth of nesting stops the engine (review round 4, F5).
 */
export function estimateTokens(json: unknown, api: Pick<KeyApi, 'countsAs'>): number {
  let tokens = 0
  // Each value with the name that it has in its object, and whether it is in the input of a tool.
  const next: [unknown, string | null, boolean][] = [[json, null, false]]
  for (let item = next.pop(); item; item = next.pop()) {
    const [value, parent, input] = item
    if (typeof value === 'string') tokens += Math.ceil(value.length / 3)
    else if (Array.isArray(value)) for (const one of value) next.push([one, parent, input])
    else if (value && typeof value === 'object') {
      const part = input ? null : api.countsAs(value as Record<string, unknown>, parent)
      tokens += part?.tokens ?? 0
      for (const [name, one] of Object.entries(value)) {
        if (name === part?.entry) continue
        tokens += Math.ceil(name.length / 3)
        next.push([one, name, input || name === 'input'])
      }
    } else if (value !== undefined) tokens += Math.ceil(String(value).length / 3)
  }
  return tokens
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
    this.#unpack = first && last && !this.#unreadable ? { first, last } : null
    this.#unpack?.last.on('data', (chunk: Buffer) => this.#read(chunk))
  }

  write(chunk: Buffer): void {
    if (this.#unreadable) return
    if (this.#unpack) this.#unpack.first.write(chunk)
    else this.#read(chunk)
  }

  /**
   * Whether the answer reached its end, or the API ended it with an error, and whether it could be read at all. `cut`:
   * it did not come to its end, so what came so far counts, and a whole answer in JSON never came.
   */
  async end(cut: boolean): Promise<{ ended: 'end' | 'error' | undefined; unreadable: boolean }> {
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
    return { ended: this.#ended, unreadable: this.#unreadable }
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
