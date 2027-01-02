import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import {
  createServer,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  request,
  type Server,
  type ServerResponse,
} from 'node:http'
import { connect, type Socket } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import { joinBuild } from './docker-build.ts'
import {
  type DockerLook,
  type DockerTask,
  decide,
  findRule,
  ownLabels,
  Refused,
  type Sent,
  TASK_LABEL,
  type Verdict,
} from './docker-rules.ts'
import { containerEngines, isEngineSocket } from './guard.ts'
import { makeOwnFolder, readItself } from './own-files.ts'

/**
 * Docker for the agents in the data guard, as the owner decided on 2026-12-10 (A): docker and docker compose work without
 * a question through a socket of Vecdo for each task. What one asks of Docker there is judged by `docker-rules.ts`, and
 * only what that knows goes on to Docker, as it was understood. Everything that a task makes gets its labels.
 */

/** What every refusal says to the agent, after why: what it can do, as the owner decided (4A). */
const WAY_OUT =
  'A container could change or delete the files of this computer there, or what belongs to the user. When the work needs it, run the command with run_outside_guard and say why.'

/** How long Docker gets to say something that the filter asks itself. */
const LOOK_MS = 20_000
/** How long a container of a task that is archived gets to end, and how long the archive waits for all of them. */
const STOP_S = 3
const LEAVE_MS = 15_000

/** The most of a request body that the filter reads, like the JSON of a container. */
const MAX_BODY = 10_000_000

/** The most bytes of the path of a socket on macOS, where the system has 104 with the end. */
const MAX_SOCKET = 103

/**
 * Where the Docker of this computer listens, like the docker command finds it: DOCKER_HOST, the current context, or the
 * usual places of Docker Desktop, OrbStack, colima and Rancher Desktop. `null` without one, and for one that is
 * elsewhere, like a socket that ssh forwards from another computer (`isEngineSocket`).
 */
export function dockerSocket(home = homedir(), env: Record<string, string | undefined> = process.env): string | null {
  const here = (address: unknown) => {
    const path = text(address).startsWith('unix://') ? text(address).slice('unix://'.length) : null
    return path !== null && isEngineSocket(path, home) ? path : null
  }
  if (env.DOCKER_HOST) return here(env.DOCKER_HOST)
  const config = env.DOCKER_CONFIG || join(home, '.docker')
  const context = env.DOCKER_CONTEXT || text(readJson(join(config, 'config.json'))?.currentContext)
  if (context && context !== 'default') {
    const meta = join(config, 'contexts', 'meta')
    const all = existsSync(meta) ? readdirSync(meta).map((folder) => readJson(join(meta, folder, 'meta.json'))) : []
    const of = all.find((found) => found?.Name === context)?.Endpoints as { docker?: { Host?: unknown } } | undefined
    return here(of?.docker?.Host)
  }
  const usual = [
    '/var/run/docker.sock',
    join(home, '.docker/run/docker.sock'),
    join(home, '.orbstack/run/docker.sock'),
    join(home, '.colima/default/docker.sock'),
    join(home, '.rd/docker.sock'),
  ]
  return usual.find((path) => existsSync(path)) ?? null
}

const text = (value: unknown) => (typeof value === 'string' ? value : '')

function readJson(file: string): Record<string, unknown> | null {
  try {
    return JSON.parse(readItself(file, { limit: 1024 * 1024, follow: true })?.toString('utf8') ?? 'null')
  } catch {
    return null
  }
}

interface Opened {
  path: string
  server: Server
  /** Every connection, also those that Docker took over, which the server itself no longer knows. */
  sockets: Set<Socket>
  task: DockerTask
  /** Says in the chat of the task what was refused, each once a turn. */
  tell: (text: string) => void
  told: { turn: string; texts: Set<string> }
  listening: Promise<void>
}

/** How a request is answered here, not by Docker. */
type Reply = (status: number, said: string) => void

/** Hears that a task started a container, by the name or the id that it gave. `again`: one that may have been running. */
type Started = (task: DockerTask, container: string, again: boolean) => void
/** A name of Docker has only these letters, so that nothing in it has to be read in another way first. */
const STARTS = /^(?:\/v[\d.]+)?\/containers\/([\w.-]+)\/(re)?start(?:\?|$)/

/**
 * The sockets of the filter, one for each task, in `folder`, which should have a short path. `upstream` finds the socket
 * of Docker each time, since Docker can start after the engine, or the user can change to another one.
 */
export class DockerFilter {
  readonly #folder: string
  readonly #upstream: () => string | null
  readonly #ports: () => number[]
  readonly #lookMs: number
  readonly #opened = new Map<string, Opened>()
  /** The tasks that this engine already noted as using Docker (`#note`). */
  readonly #noted = new Set<string>()
  #started: Started = () => {}

  constructor(options: {
    folder: string
    upstream?: () => string | null
    ports?: () => number[]
    lookMs?: number
  }) {
    this.#folder = options.folder
    this.#upstream = options.upstream ?? (() => dockerSocket())
    this.#ports = options.ports ?? (() => containerEngines().ports)
    this.#lookMs = options.lookMs ?? LOOK_MS
  }

  /**
   * The socket for the agents and checks of a task: the same one again for the same task, with its folders of now. It
   * belongs to the task, not to a turn, so each turn opens it, also the first after a restart of the engine, a pause or
   * a move to another account. It listens a moment later, long before an agent that starts now runs docker; `ready`
   * waits for it. `turn`: the one whose chat hears what is refused.
   */
  open(task: DockerTask, tell: (text: string) => void, turn = ''): string {
    const known = this.#opened.get(task.workspaceId)
    if (known) {
      known.task = task
      known.tell = tell
      if (known.told.turn !== turn) known.told = { turn, texts: new Set() }
      return known.path
    }
    const path = join(this.#folder, `${task.workspaceId.replace(/-/g, '').slice(0, 12)}.sock`)
    if (Buffer.byteLength(path) > MAX_SOCKET) throw new Error(`${path} is too long for a socket`)
    mkdirSync(this.#folder, { recursive: true, mode: 0o700 })
    rmSync(path, { force: true })
    // No limit of time: a build and the logs of a container go on for as long as they do.
    const server = createServer({ requestTimeout: 0, keepAliveTimeout: 0 })
    const sockets = new Set<Socket>()
    const listening = new Promise<void>((done) => {
      server.once('error', (error) => {
        console.error(`The filter of Docker for task ${task.workspaceId} does not listen`, error)
        this.#opened.delete(task.workspaceId) // the next turn tries again
        done()
      })
      server.listen(path, () => {
        chmodSync(path, 0o600)
        done()
      })
    })
    const opened: Opened = { path, server, sockets, task, tell, told: { turn, texts: new Set() }, listening }
    server.on('connection', (socket: Socket) => {
      sockets.add(socket)
      socket.on('close', () => sockets.delete(socket))
    })
    server.on('request', (incoming: IncomingMessage, outgoing: ServerResponse) => {
      this.#request(opened, incoming, outgoing).catch(ends(outgoing))
    })
    server.on('upgrade', (incoming, socket, head) => {
      this.#upgrade(opened, incoming, socket, head).catch(ends(socket))
    })
    this.#opened.set(task.workspaceId, opened)
    return path
  }

  /** Waits until the socket of a task listens. */
  async ready(workspaceId: string): Promise<void> {
    await this.#opened.get(workspaceId)?.listening
  }

  /** Closes the socket of a task, and every connection through it. */
  close(workspaceId: string): void {
    const opened = this.#opened.get(workspaceId)
    if (!opened) return
    this.#opened.delete(workspaceId)
    opened.server.close()
    for (const socket of opened.sockets) socket.destroy()
    rmSync(opened.path, { force: true })
  }

  closeAll(): void {
    for (const workspaceId of [...this.#opened.keys()]) this.close(workspaceId)
  }

  /**
   * When a task is archived or deleted: its socket goes, and the containers that it left running in its folders stop
   * before the folders go, so that none goes on with them. Only stopped: a container and its data stay, and one that
   * sees no folder of the task, like a database, goes on for as long as other tasks of the project may use it
   * (left-containers.ts). Never throws.
   * Docker is asked only about a task that asked it something (`#note`): every other one, which is most of them, goes
   * at once, also when Docker is slow or does not answer, and also each task of a project that is removed.
   */
  async leave(workspaceId: string): Promise<void> {
    this.close(workspaceId)
    const used = this.#usedPath(workspaceId)
    const upstream = this.#upstream()
    if (!upstream || !existsSync(used)) return
    let late: NodeJS.Timeout | undefined
    const done = await Promise.race([
      this.#stopThoseOf(workspaceId, upstream).catch((error: unknown) => {
        console.error(`The containers of task ${workspaceId} were not looked at`, error)
        return false
      }),
      new Promise<false>((given) => {
        late = setTimeout(() => given(false), LEAVE_MS)
      }),
    ])
    clearTimeout(late)
    // Until nothing of it is left to look at: a folder as a volume that a stopped container still has goes when the task
    // leaves again, like when it is deleted after it was archived.
    if (done) {
      rmSync(used, { force: true })
      this.#noted.delete(workspaceId)
    }
  }

  /** Who hears which containers the tasks start, once Docker has said that they run (left-containers.ts). */
  onStarted(listener: Started): void {
    this.#started = listener
  }

  /** Asks Docker itself something for the engine. Throws when there is none, or when it does not answer. */
  ask(method: 'GET' | 'POST', path: string, timeoutMs?: number): ReturnType<typeof askDocker> {
    const upstream = this.#upstream()
    if (!upstream) return Promise.reject(new Error(NOT_RUNNING))
    return askDocker(upstream, method, path, undefined, timeoutMs)
  }

  /** Whether a task asked Docker something, now or earlier. */
  isUsedBy(workspaceId: string): boolean {
    return existsSync(this.#usedPath(workspaceId))
  }

  /**
   * Notes that a task asks Docker something, before Docker hears of it: only then can it leave containers and folders as
   * volumes behind, which `leave` looks for. In the folder of the filter, where nothing in the guard writes, so that it
   * holds over a restart of the engine.
   */
  #note(workspaceId: string): void {
    if (this.#noted.has(workspaceId)) return
    mkdirSync(join(this.#folder, 'used'), { recursive: true, mode: 0o700 })
    writeFileSync(this.#usedPath(workspaceId), '')
    this.#noted.add(workspaceId)
  }

  #usedPath(workspaceId: string): string {
    return join(this.#folder, 'used', createHash('sha256').update(workspaceId).digest('hex').slice(0, 32))
  }

  /** Stops the containers of a task in its folders, and removes its folders as volumes: whether all of it went. */
  async #stopThoseOf(workspaceId: string, upstream: string): Promise<boolean> {
    const filters = (of: object) => encodeURIComponent(JSON.stringify(of))
    const label = [`${TASK_LABEL}=${workspaceId}`]
    const list = async (path: string) => (await askDocker(upstream, 'GET', path)).json
    const status = ['running', 'paused', 'restarting']
    const listed = ((await list(`/containers/json?filters=${filters({ label, status })}`)) ?? []) as { Id: string }[]
    const running = (await Promise.all(listed.map(({ Id }) => list(`/containers/${Id}/json`)))) as {
      Id: string
      HostConfig?: { Annotations?: Record<string, string> | null }
      Mounts?: { Type?: string; Name?: string }[]
    }[]
    const found = (await list(`/volumes?filters=${filters({ label: [...label, FOLDER_LABEL] })}`)) as {
      Volumes?: { Name: string }[] | null
    } | null
    const folders = new Set((found?.Volumes ?? []).map(({ Name }) => Name))
    const stopped = await Promise.all(
      running
        .filter(({ HostConfig }) => HostConfig?.Annotations?.[TASK_LABEL] === workspaceId)
        .filter(({ Mounts }) => Mounts?.some(({ Type, Name }) => Type === 'bind' || folders.has(Name ?? '')))
        .map(({ Id }) => askDocker(upstream, 'POST', `/containers/${Id}/stop?t=${STOP_S}`)),
    )
    // The folders of the task as volumes, which hold nothing themselves. One that a stopped container has stays.
    const removed = await Promise.all(
      [...folders].map((name) => askDocker(upstream, 'DELETE', `/volumes/${encodeURIComponent(name)}`)),
    )
    return [...stopped, ...removed].every(({ status }) => status < 300 || status === 304 || status === 404)
  }

  /** What the rules ask of Docker and of the disk. */
  #look(upstream: string): DockerLook {
    const look = async (path: string) => {
      const { status, json, said } = await askDocker(upstream, 'GET', path, undefined, this.#lookMs)
      if (status === 200) return json as never
      if (status === 404) return null
      throw new Error(said)
    }
    const named = encodeURIComponent
    return {
      container: (id) => look(`/containers/${named(id)}/json`),
      execution: (id) => look(`/exec/${named(id)}/json`),
      volume: (name) => look(`/volumes/${named(name)}`),
      network: (id) => look(`/networks/${named(id)}`),
      image: (name) => look(`/images/${name.split('/').map(named).join('/')}/json`),
      version: async () => ((await look('/version')) as { ApiVersion?: string } | null)?.ApiVersion ?? '0.0',
      openPort: () => openDockerPort(this.#ports()),
      folderVolume: (folder, task) => folderVolume(upstream, folder, task),
      makeFolder: async (path, folder) => {
        // As Docker makes them, but never through a link that came since.
        if (!makeOwnFolder(path, folder, { mode: 0o755 })) throw new Refused(`a container that would see ${path}`)
      },
    }
  }

  async #request(opened: Opened, incoming: IncomingMessage, outgoing: ServerResponse): Promise<void> {
    const reply: Reply = (status, said) => {
      incoming.resume()
      if (outgoing.headersSent) return void outgoing.destroy()
      outgoing.writeHead(status, { 'Content-Type': 'application/json' })
      outgoing.end(JSON.stringify({ message: said }))
    }
    const judged = await this.#judge(opened, incoming, reply)
    if (!judged) return
    const { sent, upstream } = judged
    if (sent.joins === 'build') return reply(400, 'BuildKit needs a connection of its own, with Upgrade: h2c')
    const { method } = incoming
    const headers = headersOf(incoming, sent)
    const forward = request({ socketPath: upstream, agent: false, method, path: sent.path, headers }, (answer) => {
      outgoing.writeHead(answer.statusCode ?? 502, answer.statusMessage, headersBack(answer))
      // At once, before any of the body: docker run waits for those of /wait before it starts the container.
      outgoing.flushHeaders()
      answer.pipe(outgoing)
      answer.on('error', () => outgoing.destroy())
      const [, container, again] = (method === 'POST' && answer.statusCode === 204 && STARTS.exec(sent.path)) || []
      if (container) this.#started(opened.task, container, again !== undefined)
    })
    forward.on('error', (error) => reply(502, notRunning(error)))
    // While Docker starts, or when it hangs, it takes a request and says nothing. One that takes long, like a build, goes
    // on for as long as Docker itself still answers.
    const waiting = setInterval(() => {
      askDocker(upstream, 'GET', '/_ping', undefined, this.#lookMs).catch((error) => forward.destroy(error))
    }, this.#lookMs)
    forward.on('response', () => clearInterval(waiting))
    forward.on('close', () => clearInterval(waiting))
    outgoing.on('close', () => forward.destroy())
    if (sent.body === 'stream') incoming.pipe(forward)
    else forward.end(sent.body ?? undefined)
  }

  /**
   * A request that takes the connection over, like those of docker exec, docker attach and a build: judged like any
   * other, and joined to Docker only after Docker itself said that it goes on that way. Else the connection would stay
   * one of requests, of which only the first was judged.
   */
  async #upgrade(opened: Opened, incoming: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    socket.on('error', () => socket.destroy())
    const answer = (status: number, body: Buffer, type = 'application/json') => {
      const lines = [`HTTP/1.1 ${status} Vecdo`, `Content-Type: ${type}`, `Content-Length: ${body.length}`]
      socket.end(Buffer.concat([Buffer.from(`${lines.join('\r\n')}\r\nConnection: close\r\n\r\n`), body]))
    }
    const reply: Reply = (status, said) => answer(status, Buffer.from(JSON.stringify({ message: said })))
    const judged = await this.#judge(opened, incoming, reply)
    if (!judged) return
    const { sent, upstream } = judged
    if (!sent.joins) return reply(400, 'This request to Docker does not take the connection over')
    // docker sends none. When one comes later than its headers, `socket` is no socket, and HTTP/2 throws at it.
    if (sent.joins === 'build' && hasBody(incoming)) return reply(400, 'A connection to BuildKit begins without a body')
    const upgrade = sent.joins === 'build' ? 'h2c' : (incoming.headers.upgrade ?? 'tcp')
    const forward = request({
      ...{ method: incoming.method, path: sent.path },
      headers: { ...headersOf(incoming, sent), connection: 'Upgrade', upgrade },
      // Each side may end on its own, like the input of `echo hi | docker run -i`, after which the output still comes.
      // Without `agent`, with which Node would not ask this.
      createConnection: () => connect({ path: upstream, allowHalfOpen: true }),
    })
    socket.on('close', () => forward.destroy())
    forward.on('upgrade', (given, docker: Socket, first: Buffer) => {
      const lines = Object.entries(given.headersDistinct).flatMap(([name, values = []]) =>
        values.map((value) => `${name}: ${value}`),
      )
      socket.write(`HTTP/1.1 101 ${given.statusMessage}\r\n${lines.join('\r\n')}\r\n\r\n`)
      if (first.length > 0) docker.unshift(first)
      if (head.length > 0) socket.unshift(head)
      docker.on('error', () => socket.destroy())
      socket.on('close', () => docker.destroy())
      if (sent.joins === 'build') return joinBuild(socket, docker, opened.task, (why) => this.#refused(opened, why))
      docker.on('close', () => endSoon(socket))
      docker.pipe(socket)
      socket.pipe(docker)
    })
    forward.on('response', (given) => {
      const parts: Buffer[] = []
      given.on('data', (part: Buffer) => parts.push(part))
      given.on('error', () => socket.destroy())
      given.on('end', () => answer(given.statusCode ?? 502, Buffer.concat(parts), given.headers['content-type']))
    })
    forward.on('error', (error) => {
      if (socket.writable) reply(502, notRunning(error))
    })
    forward.end(sent.body instanceof Buffer ? sent.body : undefined)
  }

  /** Reads a request as far as the rules need it, and judges it. What does not go on is answered here: then `null`. */
  async #judge(
    opened: Opened,
    incoming: IncomingMessage,
    reply: Reply,
  ): Promise<{ sent: Sent; upstream: string } | null> {
    const { method = 'GET', url = '/' } = incoming
    const upstream = this.#upstream()
    const verdict = await this.#verdict(opened, incoming, method, url, upstream)
    if ('send' in verdict && upstream) return { sent: verdict.send, upstream }
    if ('refuse' in verdict) reply(403, this.#refused(opened, verdict.refuse))
    if ('answer' in verdict) reply(verdict.answer.status, verdict.answer.text)
    return null
  }

  async #verdict(
    { task }: Opened,
    incoming: IncomingMessage,
    method: string,
    url: string,
    upstream: string | null,
  ): Promise<Verdict> {
    const reads = findRule(method, url)?.rule.body
    let body: Buffer | null = null
    if (reads === 'json') {
      body = await readBody(incoming)
      if (!body) return { answer: { status: 413, text: 'The request to Docker is too big for Vecdo to read' } }
    } else if (reads !== 'tar') incoming.resume()
    if (!upstream) return { answer: { status: 502, text: NOT_RUNNING } }
    try {
      this.#note(task.workspaceId)
    } catch (error) {
      const text = `Vecdo could not note that this task uses Docker, so it asked Docker nothing: ${(error as Error).message}`
      return { answer: { status: 500, text } }
    }
    try {
      return await decide(method, url, body, task, this.#look(upstream))
    } catch (error) {
      const { code, message } = error as NodeJS.ErrnoException
      const text = code ? notRunning(error as Error) : `Vecdo could not check this with Docker: ${message}`
      return { answer: { status: 502, text } }
    }
  }

  /** Tells the chat what was refused, and gives the words for the agent, with the way out that the user decides. */
  #refused(opened: Opened, why: string): string {
    if (!opened.told.texts.has(why)) {
      opened.told.texts.add(why)
      opened.tell(`Docker refused ${why}. The agent asks with run_outside_guard when it needs it.`)
    }
    return `Vecdo's data guard refused ${why}. ${WAY_OUT}`
  }
}

/** Ends a connection whose request Vecdo itself failed at, and only that: the agent chooses what it sends. */
const ends = (connection: { destroy(): unknown }) => (error: unknown) => {
  console.error('A request to the filter of Docker failed', error)
  connection.destroy()
}

/** Whether a request says that it has a body, also one that has not come yet. */
const hasBody = ({ headers }: IncomingMessage) =>
  headers['transfer-encoding'] !== undefined || Number(headers['content-length'] ?? 0) !== 0

/**
 * Closes a connection after all that was written to it went out, as `destroySoon` of a socket does. What Node gives for
 * a request that takes its connection over is only a socket when its body came together with its headers.
 */
function endSoon(connection: Duplex): void {
  connection.end()
  if (connection.writableFinished) connection.destroy()
  else connection.once('finish', () => connection.destroy())
}

/** A label of the volumes that are a folder of a task, with which `leave` finds them. */
const FOLDER_LABEL = 'vecdo.folder'

/**
 * The volume that is a folder of a task, for the parts of it that a container sees (`folderMount` of the rules): made
 * the first time, and then the same one. Its name has the folder and the task in it, and what Docker has under it is
 * looked at, also right after it was made, because Docker gives back one that was there before.
 */
async function folderVolume(upstream: string, folder: string, task: DockerTask): Promise<string> {
  const hash = createHash('sha256').update(`${task.workspaceId}\0${folder}`).digest('hex')
  const Name = `vecdo-folder-${hash.slice(0, 16)}`
  const DriverOpts = { type: 'none', o: 'bind', device: folder }
  const Labels = { ...ownLabels(task), [FOLDER_LABEL]: 'yes' }
  const asked = { Name, Driver: 'local', DriverOpts, Labels }
  const { status, said } = await askDocker(upstream, 'POST', '/volumes/create', asked)
  if (status !== 201) throw new Error(said)
  const { json } = await askDocker(upstream, 'GET', `/volumes/${Name}`)
  const { Driver, Options } = (json ?? {}) as { Driver?: string; Options?: Record<string, string> | null }
  const same = Object.entries(DriverOpts).every(([name, value]) => Options?.[name] === value)
  if (Driver !== 'local' || !same) throw new Refused(`a container with the volume ${Name}, which Vecdo did not make`)
  return Name
}

/** The headers of docker that go on: what Docker does depends on none that the filter does not know. */
const PASSED =
  /^(accept|accept-encoding|user-agent|x-registry-(auth|config)|x-docker-.+|traceparent|tracestate|baggage)$/

function headersOf(incoming: IncomingMessage, { body, type }: Sent): OutgoingHttpHeaders {
  const given = Object.entries(incoming.headersDistinct).filter(([name]) => PASSED.test(name))
  return {
    ...Object.fromEntries(given),
    host: 'docker',
    ...(type ? { 'content-type': type } : {}),
    ...(body === 'stream' ? {} : { 'content-length': String(body?.length ?? 0) }),
  }
}

/** The headers of an answer, without those of the connection that it came through. */
function headersBack(answer: IncomingMessage): OutgoingHttpHeaders {
  const ofConnection = ['connection', 'keep-alive', 'transfer-encoding', 'upgrade']
  return Object.fromEntries(Object.entries(answer.headersDistinct).filter(([name]) => !ofConnection.includes(name)))
}

const NOT_RUNNING =
  'Docker does not run on this computer. Call open_docker of vecdo, with which Vecdo opens it and starts the containers of this project, and then try again.'

const SILENT =
  'it takes requests and says nothing, like while it starts. Try again in a minute, or call open_docker of vecdo, which waits for it, then ask the user to look'

/** What an agent hears when Docker does not answer, like while it starts or after it was quit. */
const notRunning = (error: Error) =>
  ['ENOENT', 'ECONNREFUSED', 'ECONNRESET', 'EPIPE'].includes((error as NodeJS.ErrnoException).code ?? '')
    ? NOT_RUNNING
    : `Docker did not answer: ${error.message}`

/** Asks Docker something for Vecdo itself. Throws when it does not answer. */
function askDocker(
  upstream: string,
  method: string,
  path: string,
  body?: object,
  timeout = LOOK_MS,
): Promise<{ status: number; json: unknown; said: string }> {
  return new Promise((done, fail) => {
    const sent = body === undefined ? undefined : Buffer.from(JSON.stringify(body))
    const headers = { host: 'docker', 'content-type': 'application/json', 'content-length': String(sent?.length ?? 0) }
    const asking = request({ socketPath: upstream, agent: false, method, path, headers, timeout }, (answer) => {
      const parts: Buffer[] = []
      answer.on('data', (part: Buffer) => parts.push(part))
      answer.on('error', fail)
      answer.on('end', () => {
        const status = answer.statusCode ?? 0
        const all = Buffer.concat(parts).toString('utf8')
        let json: unknown = null
        try {
          json = JSON.parse(all)
        } catch {
          // Said as it is.
        }
        const message = text((json as { message?: unknown } | null)?.message)
        done({ status, json, said: message || `Docker answered ${status} ${all.slice(0, 200)}`.trim() })
      })
    })
    asking.on('timeout', () => asking.destroy(new Error(SILENT)))
    asking.on('error', fail)
    asking.end(sent)
  })
}

/** The first of `ports` of this computer on which a Docker answers to everyone, `null` for none. */
export async function openDockerPort(ports: number[] = containerEngines().ports): Promise<number | null> {
  const open = await Promise.all(ports.map(async (port) => ((await isDocker(port)) ? port : null)))
  return open.find((port) => port !== null) ?? null
}

/** Whether a Docker answers on a port of this computer to everyone, without the keys that TLS would ask for. */
function isDocker(port: number): Promise<boolean> {
  return new Promise((done) => {
    const asking = request({ host: '127.0.0.1', port, path: '/_ping', agent: false, timeout: 1000 }, (answer) => {
      answer.resume()
      done(answer.headers['api-version'] !== undefined)
    })
    asking.on('timeout', () => asking.destroy())
    asking.on('close', () => done(false))
    asking.on('error', () => done(false))
    asking.end()
  })
}

function readBody(incoming: IncomingMessage): Promise<Buffer | null> {
  return new Promise((done) => {
    const parts: Buffer[] = []
    let size = 0
    incoming.on('data', (part: Buffer) => {
      size += part.length
      if (size <= MAX_BODY) parts.push(part)
      else done(null)
    })
    incoming.on('end', () => done(Buffer.concat(parts)))
    incoming.on('error', () => done(null))
  })
}
