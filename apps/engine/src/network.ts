import { lookup } from 'node:dns/promises'
import { createServer, isIP, type Server, type Socket, connect as tcp } from 'node:net'
import { networkInterfaces } from 'node:os'

// The network of the guard of Windows. A program in that guard has no network of its own (guard.rs): it reaches the
// network through this proxy of the engine on 127.0.0.1, which the guard names in HTTPS_PROXY and the like, and which
// keeps a list of the hosts that each task reached, for its panel (`workspace.network`). It never looks into what goes
// through: HTTPS stays encrypted from the program to the server.

/** What a task did with one host since the last time it was kept: to be added to what was kept before. */
export interface Reached {
  host: string
  port: number
  at: number
  connections: number
  /** Bytes from the program to the host, and back. */
  sent: number
  received: number
  /** Connections that Vecdo did not make, like to this computer itself. */
  refused: number
}

export interface NetworkOptions {
  /** Keeps what tasks did, about once a second at most, to be added to what was kept before. */
  keep?: (workspaceId: string, reached: Reached[]) => void
  /** The proxy of the user that the engine goes through, like `http://proxy.corp:8080`: HTTPS_PROXY of the engine. */
  upstream?: string | null
  /** Hosts that the engine reaches without the user's proxy: NO_PROXY of the engine. */
  noProxy?: string | null
  /** Whether Vecdo does not connect a program of the guard to this address. Replaceable in tests. */
  refuses?: (address: string) => boolean
}

/** How long a program may take to say where it wants to go. */
const ASK_MS = 30_000
/** The most of what a program says before it is connected. */
const MOST_HEAD = 64 * 1024
/** After how long without a word a connection is asked whether its other side is still there. */
const KEEP_ALIVE_MS = 30_000

/** How long Vecdo waits before it keeps what tasks did. */
const KEEP_MS = 1_000
/** A task whose proxy nothing used for this long gets a new one when it needs one again. */
const IDLE_MS = 60 * 60_000
/** The most ports that one task may have forwarded at once. */
const MOST_FORWARDS = 20

interface Target {
  host: string
  port: number
}

/** The proxy of one task, or of the engine for the rest, and what it did that is not kept yet. */
interface Gate {
  server: Server
  address: string
  pending: Map<string, Reached>
  live: Set<Socket>
  usedAt: number
  forwards: Server[]
}

/** A connection to the host, or why there is none. `absolute`: it goes to the user's proxy, which gets the whole URL. */
type Reach = { socket: Socket; absolute: boolean } | { refused: string } | { failed: string }

export class Network {
  #options: NetworkOptions
  /** The sign-in of the user's proxy, worked out once. */
  readonly #sign: string[]
  readonly #gates = new Map<string, Promise<Gate>>()
  #keeping: NodeJS.Timeout | null = null
  readonly #sweeping: NodeJS.Timeout

  constructor(options: NetworkOptions = {}) {
    this.#options = options
    this.#sign = upstreamAuth(options.upstream)
    this.#sweeping = setInterval(() => this.#sweep(), IDLE_MS / 4)
    this.#sweeping.unref()
  }

  /** From now on keeps what tasks did with `keep`, like in the database of the engine once it is open. */
  keepWith(keep: NonNullable<NetworkOptions['keep']>): void {
    this.#options = { ...this.#options, keep }
  }

  /**
   * The address of the proxy of a task, like `127.0.0.1:52011`, which only that task's programs get, so that its list
   * of hosts is its own. `null`: the proxy of the engine, for what runs in the guard for no task, which keeps no list.
   */
  async open(workspaceId: string | null): Promise<string> {
    const gate = await this.#gate(workspaceId ?? '')
    gate.usedAt = Date.now()
    return gate.address
  }

  /**
   * A port on 127.0.0.1 that leads to `host`:`port`, for a program of the task that knows no proxy, like the client of a
   * database. It stays while the task's proxy does.
   */
  async forward(workspaceId: string, host: string, port: number): Promise<number> {
    const target = parsed(`${host.includes(':') ? `[${host}]` : host}:${port}`)
    if (!target) throw new Error(`${host} port ${port} is no host and port`)
    const gate = await this.#gate(workspaceId)
    if (gate.forwards.length >= MOST_FORWARDS) throw new Error(`A task can forward at most ${MOST_FORWARDS} ports`)
    // What Vecdo would refuse anyway is refused at once.
    const refused = this.#refusal(target.host)
    if (refused) throw new Error(refused)
    const server = createServer((socket) => {
      this.#hold(gate, socket)
      socket.pause()
      void this.#reach(gate, target, false).then((outcome) => {
        if ('socket' in outcome) this.#join(gate, target, socket, outcome.socket, Buffer.alloc(0))
        else socket.destroy()
      })
    })
    await listening(server)
    gate.forwards.push(server)
    gate.usedAt = Date.now()
    return (server.address() as { port: number }).port
  }

  /** Closes the proxy of a task, like when it is deleted. */
  async close(workspaceId: string): Promise<void> {
    const opening = this.#gates.get(workspaceId)
    if (!opening) return
    this.#gates.delete(workspaceId)
    const gate = await opening
    this.#keepGate(workspaceId, gate)
    shut(gate)
  }

  /** Keeps what is not kept yet and closes every proxy, when the engine ends. */
  async closeAll(): Promise<void> {
    clearInterval(this.#sweeping)
    if (this.#keeping) clearTimeout(this.#keeping)
    this.#keeping = null
    const gates = [...this.#gates]
    this.#gates.clear()
    for (const [owner, opening] of gates) {
      const gate = await opening.catch(() => null)
      if (!gate) continue
      this.#keepGate(owner, gate)
      shut(gate)
    }
  }

  #gate(owner: string): Promise<Gate> {
    let opening = this.#gates.get(owner)
    if (!opening) {
      opening = this.#start()
      this.#gates.set(owner, opening)
      opening.catch(() => this.#gates.delete(owner))
    }
    return opening
  }

  async #start(): Promise<Gate> {
    const server = createServer((socket) => this.#serve(gate, socket))
    const gate: Gate = { server, address: '', pending: new Map(), live: new Set(), usedAt: Date.now(), forwards: [] }
    await listening(server)
    gate.address = `127.0.0.1:${(server.address() as { port: number }).port}`
    return gate
  }

  #hold(gate: Gate, socket: Socket): void {
    gate.live.add(socket)
    gate.usedAt = Date.now()
    socket.once('close', () => gate.live.delete(socket))
    socket.on('error', () => {})
  }

  /** One connection of a program: what it asks for, then the host, or why not. */
  #serve(gate: Gate, socket: Socket): void {
    this.#hold(gate, socket)
    socket.setTimeout(ASK_MS, () => socket.destroy())
    let head = Buffer.alloc(0)
    const read = (chunk: Buffer) => {
      head = Buffer.concat([head, chunk])
      const end = head.indexOf('\r\n\r\n')
      if (end === -1) {
        if (head.length > MOST_HEAD) socket.destroy()
        return
      }
      socket.off('data', read)
      socket.pause()
      socket.setTimeout(0)
      // Whatever a program asks, it never takes the engine down.
      this.#asked(gate, socket, head.subarray(0, end + 4), head.subarray(end + 4)).catch((error) => {
        console.error('The proxy of Vecdo could not answer a program', error)
        socket.destroy()
      })
    }
    socket.on('data', read)
  }

  async #asked(gate: Gate, socket: Socket, head: Buffer, rest: Buffer): Promise<void> {
    const [line = '', ...fields] = head.toString('latin1').split('\r\n')
    const [method = '', target = '', version = 'HTTP/1.1'] = line.split(' ')
    const tunnel = method.toUpperCase() === 'CONNECT'
    const web = !tunnel && /^http:\/\//i.test(target) ? urlOf(target) : null
    const where = tunnel ? parsed(target) : web ? parsed(`${web.hostname}:${web.port || 80}`) : null
    if (!where) return answer(socket, 400, 'The proxy of Vecdo takes CONNECT and http:// addresses only.')
    const outcome = await this.#reach(gate, where, !tunnel)
    if ('refused' in outcome) return answer(socket, 403, outcome.refused)
    if ('failed' in outcome) return answer(socket, 502, outcome.failed)
    if (tunnel) {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      return this.#join(gate, where, socket, outcome.socket, rest)
    }
    // One request for each connection, so that the next one, maybe to another host, asks again.
    const kept = fields.filter((field) => field && !/^(proxy-[a-z-]*|connection|keep-alive)\s*:/i.test(field))
    const path = outcome.absolute ? target : `${web?.pathname ?? '/'}${web?.search ?? ''}`
    const sign = outcome.absolute ? this.#sign : []
    const request = [`${method} ${path} ${version}`, ...kept, ...sign, 'Connection: close', '', ''].join('\r\n')
    this.#join(gate, where, socket, outcome.socket, Buffer.concat([Buffer.from(request, 'latin1'), rest]))
  }

  /** Why Vecdo does not connect a program of the guard to this host, or `null`. */
  #refusal(host: string): string | null {
    const refuses = this.#options.refuses ?? isThisComputer
    const local = /(^|\.)localhost\.?$/i.test(host) || (isIP(host) !== 0 && refuses(host))
    return local ? thisComputer(host) : null
  }

  async #reach(gate: Gate, where: Target, plain: boolean): Promise<Reach> {
    const refused = (why: string) => {
      this.#count(gate, where, { refused: 1 })
      return { refused: why }
    }
    const why = this.#refusal(where.host)
    if (why) return refused(why)
    const upstream = this.#upstreamFor(where.host)
    if (upstream) {
      try {
        // Plain http goes to the user's proxy as it is, which connects it itself; anything else through CONNECT.
        const socket = await connected(upstream.host, upstream.port)
        if (!plain) await upstreamTunnel(socket, where, this.#sign)
        return { socket, absolute: plain }
      } catch (error) {
        return { failed: `Vecdo could not reach ${where.host} through the proxy of this computer: ${messageOf(error)}` }
      }
    }
    let addresses: string[]
    try {
      addresses = isIP(where.host)
        ? [where.host]
        : (await lookup(where.host, { all: true })).map(({ address }) => address)
    } catch {
      return { failed: `Could not resolve host ${where.host}` }
    }
    // Also a name that leads to this computer, and Vecdo connects to the very address that it looked at.
    const refuses = this.#options.refuses ?? isThisComputer
    if (addresses.length === 0 || addresses.some(refuses)) return refused(thisComputer(where.host))
    let last: unknown = null
    for (const address of addresses) {
      try {
        return { socket: await connected(address, where.port), absolute: false }
      } catch (error) {
        last = error
      }
    }
    return { failed: `Could not connect to ${where.host} port ${where.port}: ${messageOf(last)}` }
  }

  /** The user's proxy for this host, `null` where the engine goes without one. */
  #upstreamFor(host: string): Target | null {
    const { upstream, noProxy } = this.#options
    const url = upstream ? urlOf(upstream.includes('://') ? upstream : `http://${upstream}`) : null
    if (url?.protocol !== 'http:' || bypasses(host, noProxy ?? '')) return null
    return { host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port || 80) }
  }

  /**
   * Joins the program and the host both ways, and counts the connection at once and what went through as it goes: a
   * program in the guard can end without closing its connections, which Vecdo then learns of late.
   */
  #join(gate: Gate, where: Target, client: Socket, server: Socket, first: Buffer): void {
    gate.live.add(server)
    this.#count(gate, where, { connections: 1, sent: first.length })
    server.on('error', () => client.destroy())
    client.on('error', () => server.destroy())
    // A connection that nothing goes through any more is let go once the other side no longer answers at all.
    client.setKeepAlive(true, KEEP_ALIVE_MS)
    server.setKeepAlive(true, KEEP_ALIVE_MS)
    client.on('data', (chunk: Buffer) => this.#count(gate, where, { sent: chunk.length }))
    server.on('data', (chunk: Buffer) => this.#count(gate, where, { received: chunk.length }))
    server.once('close', () => {
      gate.live.delete(server)
      gate.usedAt = Date.now()
    })
    if (first.length > 0) server.write(first)
    client.pipe(server)
    server.pipe(client)
    client.resume()
  }

  #count(gate: Gate, where: Target, more: Partial<Pick<Reached, 'connections' | 'sent' | 'received' | 'refused'>>) {
    const key = `${where.host}:${where.port}`
    const row = gate.pending.get(key) ?? {
      ...{ host: where.host, port: where.port, at: 0 },
      ...{ connections: 0, sent: 0, received: 0, refused: 0 },
    }
    row.at = Date.now()
    row.connections += more.connections ?? 0
    row.sent += more.sent ?? 0
    row.received += more.received ?? 0
    row.refused += more.refused ?? 0
    gate.pending.set(key, row)
    if (!this.#keeping) {
      this.#keeping = setTimeout(() => this.#keepAll(), KEEP_MS)
      this.#keeping.unref()
    }
  }

  #keepAll(): void {
    this.#keeping = null
    for (const [owner, opening] of this.#gates) void opening.then((gate) => this.#keepGate(owner, gate))
  }

  /** What a gate did since the last time. What ran for no task stays in no list. */
  #keepGate(owner: string, gate: Gate): void {
    if (gate.pending.size === 0) return
    const rows = [...gate.pending.values()]
    gate.pending.clear()
    if (!owner || !this.#options.keep) return
    try {
      this.#options.keep(owner, rows)
    } catch (error) {
      console.error('Vecdo could not keep the hosts that a task reached', error)
    }
  }

  #sweep(): void {
    const now = Date.now()
    for (const [owner, opening] of this.#gates) {
      void opening.then((gate) => {
        if (owner && gate.live.size === 0 && now - gate.usedAt > IDLE_MS) void this.close(owner)
      })
    }
  }
}

/** `host:port` as a program names it, the host of IPv6 in brackets, or `null`. */
function parsed(authority: string): Target | null {
  const found = /^\[([^\]\s]+)\]:(\d+)$/.exec(authority) ?? /^([^:\s/[\]@]+):(\d+)$/.exec(authority)
  const port = Number(found?.[2])
  if (!found?.[1] || !Number.isInteger(port) || port < 1 || port > 65_535) return null
  return { host: found[1].toLowerCase(), port }
}

const urlOf = (text: string) => {
  try {
    return new URL(text)
  } catch {
    return null
  }
}

const thisComputer = (host: string) =>
  `Vecdo does not connect programs of the guard to ${host}, which is this computer itself: they reach its servers at 127.0.0.1 directly.`

function answer(socket: Socket, status: 400 | 403 | 502, why: string): void {
  const words = { 400: 'Bad Request', 403: 'Forbidden', 502: 'Bad Gateway' }[status]
  const body = `${why}\n`
  const head = [`HTTP/1.1 ${status} ${words}`, 'Content-Type: text/plain; charset=utf-8']
  socket.end([...head, `Content-Length: ${Buffer.byteLength(body)}`, 'Connection: close', '', body].join('\r\n'))
}

function shut(gate: Gate): void {
  gate.server.close()
  for (const server of gate.forwards) server.close()
  for (const socket of gate.live) socket.destroy()
}

function listening(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })
}

function connected(host: string, port: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = tcp({ host, port })
    socket.setTimeout(30_000, () => socket.destroy(new Error('it did not answer in 30 seconds')))
    socket.once('error', reject)
    socket.once('connect', () => {
      socket.setTimeout(0)
      socket.off('error', reject)
      resolve(socket)
    })
  })
}

/** Asks the user's proxy for a tunnel to the host, and waits for its yes. */
async function upstreamTunnel(socket: Socket, where: Target, sign: string[]): Promise<void> {
  const authority = where.host.includes(':') ? `[${where.host}]:${where.port}` : `${where.host}:${where.port}`
  socket.write([`CONNECT ${authority} HTTP/1.1`, `Host: ${authority}`, ...sign, '', ''].join('\r\n'))
  const head = await new Promise<string>((resolve, reject) => {
    let got = Buffer.alloc(0)
    const failed = (error?: Error) => reject(error ?? new Error('it closed the connection'))
    const read = (chunk: Buffer) => {
      got = Buffer.concat([got, chunk])
      const end = got.indexOf('\r\n\r\n')
      if (end === -1) return
      socket.off('data', read).off('error', failed).off('close', failed)
      socket.pause()
      // What came after its answer is already the host's.
      if (got.length > end + 4) socket.unshift(got.subarray(end + 4))
      resolve(got.subarray(0, end).toString('latin1'))
    }
    socket.on('data', read).once('error', failed).once('close', failed)
  })
  const status = head.split('\r\n')[0] ?? ''
  if (status.split(' ')[1] !== '200') throw new Error(status)
}

/** The sign-in of the user's proxy, when its address has one. A % that starts no code stays as it is, as in curl. */
function upstreamAuth(upstream: string | null | undefined): string[] {
  const url = upstream ? urlOf(upstream.includes('://') ? upstream : `http://${upstream}`) : null
  if (!url?.username) return []
  const decoded = (text: string) => {
    try {
      return decodeURIComponent(text)
    } catch {
      return text
    }
  }
  const pair = `${decoded(url.username)}:${decoded(url.password)}`
  return [`Proxy-Authorization: Basic ${Buffer.from(pair).toString('base64')}`]
}

/** Whether NO_PROXY lets the engine reach `host` without the user's proxy: `*`, a name, or the end of names. */
export function bypasses(host: string, noProxy: string): boolean {
  return noProxy.split(/[,\s]+/).some((raw) => {
    const entry = raw
      .trim()
      .toLowerCase()
      .replace(/:\d+$/, '')
      .replace(/^\*?\./, '')
    return raw.trim() === '*' || (entry !== '' && (host === entry || host.endsWith(`.${entry}`)))
  })
}

/**
 * Whether an address is this computer itself, which programs of the guard reach without Vecdo: its loopback, one of
 * its own addresses, the address of nowhere, one of a link only, like the servers of a cloud that give a machine its
 * secrets, or one of many at once.
 */
export function isThisComputer(address: string): boolean {
  const plain = address
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/%.*$/, '')
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(plain)?.[1]
  if (mapped) return isThisComputer(mapped)
  if (isIP(plain) === 4) {
    const [a = 0, b = 0] = plain.split('.').map(Number)
    if (a === 127 || a === 0 || a >= 224 || (a === 169 && b === 254)) return true
  } else if (isIP(plain) === 6) {
    if (plain === '::' || plain === '::1' || /^fe[89ab]/.test(plain) || plain.startsWith('ff')) return true
  } else {
    return false
  }
  return Object.values(networkInterfaces())
    .flat()
    .some((found) => found?.address.toLowerCase().replace(/%.*$/, '') === plain)
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
