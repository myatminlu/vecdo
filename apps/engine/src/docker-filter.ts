import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, request, type Server, type ServerResponse } from 'node:http'
import { connect, type Socket } from 'node:net'
import { homedir } from 'node:os'
import { join, posix, relative, resolve } from 'node:path'
import { isInside } from './platform.ts'

/**
 * Docker for the agents in the data guard, as the owner decided on 2026-12-10 (A): docker and docker compose work without
 * a question through a socket of Vecdo for each task, which sends every request on to Docker and refuses only what could
 * reach the files of this computer or leave it: a folder outside the task in a container, a privileged container, the
 * network, processes or devices of this computer, a look into a container that sees such a folder, and pushing an image.
 * Everything that it creates gets the labels of the task and its project, so that Settings › Storage shows and cleans it.
 */

/** The labels that Vecdo puts on what an agent creates in Docker. */
export const TASK_LABEL = 'vecdo.task'
export const PROJECT_LABEL = 'vecdo.project'

/** A task whose agents use Docker. */
export interface DockerTask {
  workspaceId: string
  projectId: string
  /** Its worktrees: the only folders of this computer that a container may see. */
  folders: string[]
}

/** What Docker answers about a container or a volume, as far as the filter needs it. */
export interface DockerLook {
  container(id: string): Promise<ContainerInfo | null>
  volume(name: string): Promise<VolumeInfo | null>
}

interface ContainerInfo {
  Config?: { Labels?: Record<string, string> | null }
  HostConfig?: HostConfig
  Mounts?: { Type?: string; Source?: string; Destination?: string; RW?: boolean }[] | null
}

interface VolumeInfo {
  Driver?: string
  Options?: Record<string, string> | null
}

interface HostConfig {
  Binds?: string[] | null
  Mounts?: MountSpec[] | null
  Privileged?: boolean
  NetworkMode?: string
  PidMode?: string
  IpcMode?: string
  UTSMode?: string
  UsernsMode?: string
  CgroupnsMode?: string
  Devices?: unknown[] | null
  DeviceRequests?: unknown[] | null
  DeviceCgroupRules?: unknown[] | null
  CapAdd?: string[] | null
  SecurityOpt?: string[] | null
  VolumesFrom?: string[] | null
  VolumeDriver?: string
}

interface MountSpec {
  Type?: string
  Source?: string
  Target?: string
  ReadOnly?: boolean
  VolumeOptions?: { DriverConfig?: { Name?: string; Options?: Record<string, string> | null } | null } | null
}

/** What the filter does with a request: send it on, perhaps changed, or refuse it and say why. */
export type Verdict = { send: { path: string; body: Buffer | null } } | { refuse: string }

/** Rights of a container that reach the system under it, like a privileged one. */
const SYSTEM_RIGHTS = new Set([
  'ALL',
  'SYS_ADMIN',
  'SYS_MODULE',
  'SYS_RAWIO',
  'SYS_PTRACE',
  'DAC_READ_SEARCH',
  'SYS_BOOT',
])

/** The modes of a container that share something with this computer, with what the agent is told about it. */
const SHARED_MODES: [keyof HostConfig, string][] = [
  ['NetworkMode', 'the network of this computer'],
  ['PidMode', 'the processes of this computer'],
  ['IpcMode', 'the memory of the processes of this computer'],
  ['UTSMode', 'the name of this computer'],
  ['UsernsMode', 'the users of this computer'],
  ['CgroupnsMode', 'the system of this computer'],
]

/**
 * Decides about one request of the Docker API. `path` is as sent, like /v1.47/containers/create?name=db, `body` the JSON
 * of a request that the filter reads, else null.
 */
export async function decide(
  method: string,
  path: string,
  body: Buffer | null,
  task: DockerTask,
  look: DockerLook,
): Promise<Verdict> {
  const url = new URL(path, 'http://docker')
  const route = url.pathname.replace(/^\/v[\d.]+(?=\/)/, '')
  const send = (changed: { query?: URLSearchParams; json?: unknown } = {}): Verdict => {
    const query = changed.query ?? url.searchParams
    const search = query.toString()
    const sentPath = `${url.pathname}${search ? `?${search}` : ''}`
    return {
      send: { path: sentPath, body: changed.json === undefined ? body : Buffer.from(JSON.stringify(changed.json)) },
    }
  }
  const json = () => {
    try {
      return body && body.length > 0 ? (JSON.parse(body.toString('utf8')) as Record<string, unknown>) : {}
    } catch {
      return null
    }
  }
  const labels = { [TASK_LABEL]: task.workspaceId, [PROJECT_LABEL]: task.projectId }
  const writes = method !== 'GET' && method !== 'HEAD'

  if (method === 'POST' && route === '/containers/create') {
    const config = json()
    if (!config) return { refuse: 'Docker could not read what the container should be' }
    const host = (config.HostConfig ?? {}) as HostConfig
    const why = await containerRefusal(host, task, look)
    if (why) return { refuse: why }
    const checked = await withRealFolders(host, task, look)
    if ('refuse' in checked) return checked
    const Labels = { ...((config.Labels as Record<string, string> | undefined) ?? {}), ...labels }
    return send({ json: { ...config, Labels, HostConfig: checked.host } })
  }
  const container = /^\/containers\/([^/]+)\/(start|restart|exec|attach|archive)$/.exec(route)
  if (container) {
    const [, id = '', action = ''] = container
    if (action === 'exec' && json()?.Privileged === true) {
      return { refuse: 'a command with all rights in a container, which reaches the system of this computer' }
    }
    const info = await look.container(decodeURIComponent(id))
    if (!info) return send()
    const ours = info.Config?.Labels?.[TASK_LABEL] === task.workspaceId
    // A container of this task again, since a folder of the task can have become a link to another one since it was
    // made. Another container only when someone could look or reach into it.
    if (action === 'start' || action === 'restart') {
      const why = ours ? mountsRefusal(info, task) : null
      return why ? { refuse: why } : send()
    }
    const why = ours
      ? mountsRefusal(info, task)
      : ((await containerRefusal(info.HostConfig ?? {}, task, look)) ?? mountsRefusal(info, task))
    return why ? { refuse: why.replace(/^a container/, 'reaching into a container') } : send()
  }
  if (method === 'POST' && route === '/volumes/create') {
    const config = json()
    if (!config) return { refuse: 'Docker could not read what the volume should be' }
    const driver = typeof config.Driver === 'string' ? config.Driver : 'local'
    const why = volumeRefusal(
      { Driver: driver, Options: (config.DriverOpts as Record<string, string> | undefined) ?? null },
      task,
    )
    if (why) return { refuse: why }
    return send({ json: { ...config, Labels: { ...((config.Labels as Record<string, string>) ?? {}), ...labels } } })
  }
  if (method === 'POST' && route === '/networks/create') {
    const config = json()
    if (!config) return { refuse: 'Docker could not read what the network should be' }
    return send({ json: { ...config, Labels: { ...((config.Labels as Record<string, string>) ?? {}), ...labels } } })
  }
  if (method === 'POST' && route === '/build') {
    const query = new URLSearchParams(url.searchParams)
    let given: Record<string, string> = {}
    try {
      given = JSON.parse(query.get('labels') ?? '{}') ?? {}
    } catch {
      // Docker refuses it itself.
    }
    query.set('labels', JSON.stringify({ ...given, ...labels }))
    return send({ query })
  }
  // Pruning removes only what this task made, since the rest belongs to other tasks and to the user.
  const prune = /^\/(containers|images|volumes|networks)\/prune$/.exec(route)
  if (method === 'POST' && prune) {
    const query = new URLSearchParams(url.searchParams)
    let filters: Record<string, unknown> = {}
    try {
      filters = JSON.parse(query.get('filters') ?? '{}') ?? {}
    } catch {
      // Docker refuses it itself.
    }
    const own = `${TASK_LABEL}=${task.workspaceId}`
    const given = filters.label
    const label = Array.isArray(given)
      ? [...given, own]
      : given && typeof given === 'object'
        ? { ...(given as Record<string, boolean>), [own]: true }
        : [own]
    query.set('filters', JSON.stringify({ ...filters, label }))
    return send({ query })
  }
  if (method === 'POST' && /^\/images\/.+\/push$/.test(route)) {
    return { refuse: 'pushing an image publishes it outside this computer' }
  }
  if (method === 'POST' && route === '/auth') return { refuse: 'signing in to a registry belongs to the user' }
  if (writes && /^\/(plugins|swarm|services|secrets|configs|nodes)(\/|$)/.test(route)) {
    return { refuse: 'plugins and swarms of Docker run with the rights of the system or on other computers' }
  }
  return send()
}

/** Why a container may not be made or looked into, by what it shares with this computer. `null`: it may. */
async function containerRefusal(host: HostConfig, task: DockerTask, look: DockerLook): Promise<string | null> {
  if (host.Privileged) return 'a privileged container, which reaches everything of this computer'
  if (host.VolumeDriver && host.VolumeDriver !== 'local') {
    return `a container with volumes of the driver ${host.VolumeDriver}, whose folders Vecdo cannot check`
  }
  for (const [mode, what] of SHARED_MODES) {
    if (host[mode] === 'host') return `a container with ${what}`
  }
  if ((host.Devices?.length ?? 0) > 0 || (host.DeviceRequests?.length ?? 0) > 0) {
    return 'a container with devices of this computer'
  }
  if ((host.DeviceCgroupRules?.length ?? 0) > 0) return 'a container with devices of this computer'
  const rights = (host.CapAdd ?? []).map((right) => right.toUpperCase().replace(/^CAP_/, ''))
  if (rights.some((right) => SYSTEM_RIGHTS.has(right))) {
    return 'a container with rights that reach the system of this computer'
  }
  if ((host.SecurityOpt ?? []).some((option) => /systempaths\s*=\s*unconfined/.test(option))) {
    return 'a container that sees the system folders of this computer'
  }
  // The processes or the folders of another container, which may see folders of this computer.
  for (const shared of [host.PidMode, host.IpcMode]) {
    const other = /^container:(.+)$/.exec(shared ?? '')?.[1]
    if (other && !(await isOurs(other, task, look)))
      return 'a container with the processes of a container of another task'
  }
  for (const from of host.VolumesFrom ?? []) {
    const other = from.replace(/:(ro|rw)$/, '')
    if (!(await isOurs(other, task, look))) return 'a container with the folders of a container of another task'
  }
  return null
}

async function isOurs(id: string, task: DockerTask, look: DockerLook): Promise<boolean> {
  return (await look.container(id))?.Config?.Labels?.[TASK_LABEL] === task.workspaceId
}

/** Why an existing container may not be started or reached into: a folder outside the task that it sees now. */
function mountsRefusal(info: ContainerInfo, task: DockerTask): string | null {
  for (const mount of info.Mounts ?? []) {
    if (mount.Type !== 'bind' || !mount.Source) continue
    // Docker Desktop names a folder of this computer also as it is in its own machine, under /host_mnt.
    const source = mount.Source.replace(/^\/host_mnt(?=\/)/, '')
    const place = inTask(source, task, mount.RW === false)
    if (typeof place !== 'string') return `a container that sees ${source}, a folder outside this task`
  }
  return null
}

/**
 * The folders of this computer that a container sees, each checked and as its real path, so that a link cannot lead
 * Docker elsewhere, and the git of each folder of the task only to be read in it, since the engine runs git there
 * outside the guard. A volume that is a folder of this computer counts as one.
 */
async function withRealFolders(
  host: HostConfig,
  task: DockerTask,
  look: DockerLook,
): Promise<{ host: HostConfig } | { refuse: string }> {
  const binds: string[] = []
  const protect: MountSpec[] = []
  for (const bind of host.Binds ?? []) {
    const [source = '', target = '', ...options] = bind.split(':')
    if (!source.startsWith('/')) {
      const why = volumeRefusal(await look.volume(source), task)
      if (why) return { refuse: why }
      binds.push(bind)
      continue
    }
    const place = inTask(source, task)
    if (typeof place !== 'string') return { refuse: place.refuse }
    binds.push([place, target, ...options].join(':'))
    protect.push(...gitOf(place, target, task))
  }
  const mounts: MountSpec[] = []
  for (const mount of host.Mounts ?? []) {
    const type = mount.Type ?? 'volume'
    if (type === 'bind') {
      const place = inTask(mount.Source ?? '', task)
      if (typeof place !== 'string') return { refuse: place.refuse }
      mounts.push({ ...mount, Source: place })
      protect.push(...gitOf(place, mount.Target ?? '', task))
    } else if (type === 'volume') {
      const driver = mount.VolumeOptions?.DriverConfig?.Name
      if (driver && driver !== 'local')
        return { refuse: `a volume of the driver ${driver}, whose folders Vecdo cannot check` }
      const options = mount.VolumeOptions?.DriverConfig?.Options ?? null
      const why = options
        ? volumeRefusal({ Options: options }, task)
        : mount.Source
          ? volumeRefusal(await look.volume(mount.Source), task)
          : null
      if (why) return { refuse: why }
      mounts.push(mount)
    } else if (type === 'tmpfs' || type === 'image') {
      mounts.push(mount)
    } else {
      return { refuse: `a container with a mount of the kind ${type}, which reaches outside it` }
    }
  }
  return {
    host: {
      ...host,
      ...(host.Binds ? { Binds: binds } : {}),
      ...(host.Mounts || protect.length > 0 ? { Mounts: [...mounts, ...protect] } : {}),
    },
  }
}

/**
 * Why a volume may not be used: it is a folder of this computer outside the task, on another computer, or of a driver
 * other than that of Docker itself, whose options Vecdo cannot check.
 */
function volumeRefusal(volume: VolumeInfo | null, task: DockerTask): string | null {
  if (volume?.Driver && volume.Driver !== 'local') {
    return `a volume of the driver ${volume.Driver}, whose folders Vecdo cannot check`
  }
  const options = volume?.Options ?? {}
  const device = options.device
  const type = options.type ?? ''
  if (!device && !type && !options.o) return null
  if (type === 'tmpfs') return null
  if (device?.startsWith('/') || /\bbind\b/.test(options.o ?? '') || type === 'none') {
    const place = inTask(device ?? '', task)
    return typeof place === 'string' ? null : `a volume that is ${device ?? 'a folder'}, a folder outside this task`
  }
  return `a volume of the kind ${type || 'unknown'}, which is on another computer`
}

/**
 * A folder of this computer as its real path, when it is inside a folder of the task and not its git, unless only to be
 * read: else why not. A folder that does not exist yet counts by the nearest one that does, since Docker makes it there.
 */
function inTask(path: string, task: DockerTask, readOnly = false): string | { refuse: string } {
  const outside = { refuse: `a container that would see ${path || 'a folder'}, a folder outside this task` }
  if (!path.startsWith('/')) return outside
  const whole = resolve(path)
  let existing = whole
  while (!existsSync(existing) && posix.dirname(existing) !== existing) existing = posix.dirname(existing)
  let real: string
  try {
    real = realpathSync(existing) + whole.slice(existing.length)
  } catch {
    return outside
  }
  for (const folder of task.folders) {
    let root: string
    try {
      root = realpathSync(folder)
    } catch {
      continue
    }
    if (!isInside(root, real)) continue
    const inside = relative(root, real)
    if (!readOnly && (inside === '.git' || inside.startsWith('.git/'))) {
      return { refuse: 'a container that would change the git of this task, which only Vecdo changes' }
    }
    return real
  }
  return outside
}

/**
 * Read-only mounts over the git of the folders of the task that a container sees, like its .git and those of its
 * submodules, so that nothing in the container can change what git does when the engine runs it.
 */
function gitOf(place: string, target: string, task: DockerTask): MountSpec[] {
  const found: MountSpec[] = []
  for (const folder of task.folders) {
    let root: string
    try {
      root = realpathSync(folder)
    } catch {
      continue
    }
    if (!isInside(place, root) && place !== root) continue
    const modules = readSubmodules(root)
    for (const repository of [root, ...modules.map((path) => join(root, path))]) {
      const git = join(repository, '.git')
      if (!isInside(place, repository) || !existsSync(git)) continue
      found.push({
        Type: 'bind',
        Source: git,
        Target: posix.join(target, relative(place, repository), '.git'),
        ReadOnly: true,
      })
    }
  }
  return found
}

function readSubmodules(root: string): string[] {
  try {
    return [...readFileSync(join(root, '.gitmodules'), 'utf8').matchAll(/^\s*path\s*=\s*(.+)$/gm)].map((match) =>
      (match[1] ?? '').trim(),
    )
  } catch {
    return []
  }
}

/**
 * Where the Docker of this computer listens, like the docker command finds it: DOCKER_HOST, the current context, or the
 * usual places of Docker Desktop, OrbStack, colima and Rancher Desktop. `null` without one on this computer.
 */
export function dockerSocket(home = homedir(), env: Record<string, string | undefined> = process.env): string | null {
  const host = env.DOCKER_HOST
  if (host) return host.startsWith('unix://') ? host.slice('unix://'.length) : null
  const config = env.DOCKER_CONFIG || join(home, '.docker')
  let context = env.DOCKER_CONTEXT
  if (!context) {
    try {
      context = JSON.parse(readFileSync(join(config, 'config.json'), 'utf8'))?.currentContext
    } catch {
      // No settings of docker.
    }
  }
  if (context && context !== 'default') {
    const meta = join(config, 'contexts', 'meta')
    for (const folder of existsSync(meta) ? readdirSync(meta) : []) {
      try {
        const found = JSON.parse(readFileSync(join(meta, folder, 'meta.json'), 'utf8'))
        if (found?.Name !== context) continue
        const address = found?.Endpoints?.docker?.Host
        return typeof address === 'string' && address.startsWith('unix://') ? address.slice('unix://'.length) : null
      } catch {
        // Another one.
      }
    }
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

/** The most of a request body that the filter reads, like the JSON of a container. */
const MAX_BODY = 10_000_000

/** Requests whose JSON the filter reads. The rest goes through as it streams, like the context of a build. */
const READS_BODY = /^\/(containers\/create|containers\/[^/]+\/exec|volumes\/create|networks\/create)$/

interface Opened {
  path: string
  server: Server
  task: DockerTask
  /** Says in the chat of the task what Docker refused. */
  tell: (text: string) => void
  listening: Promise<void>
}

/**
 * The sockets of the filter, one for each task, in `folder`, which should have a short path, since a socket may have at
 * most 104 letters. `upstream` finds the socket of Docker each time, since Docker can start after the engine.
 */
export class DockerFilter {
  readonly #folder: string
  readonly #upstream: () => string | null
  readonly #opened = new Map<string, Opened>()

  constructor(options: { folder: string; upstream?: () => string | null }) {
    this.#folder = options.folder
    this.#upstream = options.upstream ?? (() => dockerSocket())
  }

  /**
   * The socket for the agents of a task: the same one again for the same task, with its folders of now. It listens a
   * moment later, long before an agent that starts now runs docker; `ready` waits for it.
   */
  open(task: DockerTask, tell: (text: string) => void): string {
    const known = this.#opened.get(task.workspaceId)
    if (known) {
      known.task = task
      known.tell = tell
      return known.path
    }
    mkdirSync(this.#folder, { recursive: true, mode: 0o700 })
    const path = join(this.#folder, `${task.workspaceId.replace(/-/g, '').slice(0, 12)}.sock`)
    rmSync(path, { force: true })
    const server = createServer()
    const listening = new Promise<void>((done) => {
      server.once('error', (error) => {
        console.error(`The filter of Docker for task ${task.workspaceId} does not listen`, error)
        done()
      })
      server.listen(path, () => {
        chmodSync(path, 0o600)
        done()
      })
    })
    const opened: Opened = { path, server, task, tell, listening }
    server.on('request', (incoming: IncomingMessage, outgoing: ServerResponse) => {
      void this.#request(opened, incoming, outgoing)
    })
    server.on('upgrade', (incoming: IncomingMessage, socket: Socket, head: Buffer) => {
      void this.#upgrade(opened, incoming, socket, head)
    })
    this.#opened.set(task.workspaceId, opened)
    return path
  }

  /** Waits until the socket of a task listens. */
  async ready(workspaceId: string): Promise<void> {
    await this.#opened.get(workspaceId)?.listening
  }

  /** Closes the socket of a task, like when it is archived. */
  close(workspaceId: string): void {
    const opened = this.#opened.get(workspaceId)
    if (!opened) return
    this.#opened.delete(workspaceId)
    opened.server.close()
    opened.server.closeAllConnections()
    rmSync(opened.path, { force: true })
  }

  closeAll(): void {
    for (const workspaceId of [...this.#opened.keys()]) this.close(workspaceId)
  }

  /** What Docker says about a container or a volume, asked of Docker itself. */
  #look(upstream: string): DockerLook {
    const get = (path: string) =>
      new Promise<unknown>((done) => {
        const asking = request({ socketPath: upstream, method: 'GET', path, headers: { host: 'docker' } }, (answer) => {
          const parts: Buffer[] = []
          answer.on('data', (part: Buffer) => parts.push(part))
          answer.on('end', () => {
            if (answer.statusCode !== 200) return done(null)
            try {
              done(JSON.parse(Buffer.concat(parts).toString('utf8')))
            } catch {
              done(null)
            }
          })
        })
        asking.on('error', () => done(null))
        asking.end()
      })
    return {
      container: async (id) => (await get(`/containers/${encodeURIComponent(id)}/json`)) as ContainerInfo | null,
      volume: async (name) => (await get(`/volumes/${encodeURIComponent(name)}`)) as VolumeInfo | null,
    }
  }

  async #request(opened: Opened, incoming: IncomingMessage, outgoing: ServerResponse): Promise<void> {
    const upstream = this.#upstream()
    const method = incoming.method ?? 'GET'
    const path = incoming.url ?? '/'
    if (!upstream) return answer(outgoing, 502, 'Docker does not run on this computer, or Vecdo cannot find it')
    const route = new URL(path, 'http://docker').pathname.replace(/^\/v[\d.]+(?=\/)/, '')
    let body: Buffer | null = null
    if (method === 'POST' && READS_BODY.test(route)) {
      body = await readBody(incoming)
      if (!body) return answer(outgoing, 413, 'The request to Docker is too big for Vecdo to read')
    }
    const verdict = await decide(method, path, body, opened.task, this.#look(upstream)).catch(
      (error: unknown) => ({ refuse: `Vecdo could not check this request: ${(error as Error).message}` }) as Verdict,
    )
    if ('refuse' in verdict)
      return this.#refuse(opened, verdict.refuse, (status, text) => answer(outgoing, status, text))
    const { path: sentPath, body: sentBody } = verdict.send
    const headers = { ...incoming.headers, host: 'docker' }
    if (sentBody) {
      delete headers['transfer-encoding']
      headers['content-length'] = String(sentBody.length)
    }
    const forward = request({ socketPath: upstream, method, path: sentPath, headers }, (reply) => {
      outgoing.writeHead(reply.statusCode ?? 502, reply.statusMessage, reply.headers)
      // At once, before any of the body: docker run waits for those of /wait before it starts the container.
      outgoing.flushHeaders()
      reply.pipe(outgoing)
    })
    forward.on('error', (error) => {
      if (!outgoing.headersSent) answer(outgoing, 502, `Docker did not answer: ${error.message}`)
      else outgoing.destroy()
    })
    outgoing.on('close', () => forward.destroy())
    if (sentBody) forward.end(sentBody)
    else incoming.pipe(forward)
  }

  /** A request that takes over the connection, like docker exec and attach: checked, then joined to Docker as it is. */
  async #upgrade(opened: Opened, incoming: IncomingMessage, socket: Socket, head: Buffer): Promise<void> {
    const upstream = this.#upstream()
    const reply = (status: number, text: string) => {
      const json = JSON.stringify({ message: text })
      socket.end(
        `HTTP/1.1 ${status} Refused\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(json)}\r\n\r\n${json}`,
      )
    }
    if (!upstream) return reply(502, 'Docker does not run on this computer, or Vecdo cannot find it')
    const method = incoming.method ?? 'POST'
    const verdict = await decide(method, incoming.url ?? '/', null, opened.task, this.#look(upstream)).catch(
      (error: unknown) => ({ refuse: `Vecdo could not check this request: ${(error as Error).message}` }) as Verdict,
    )
    if ('refuse' in verdict) return this.#refuse(opened, verdict.refuse, reply)
    const docker = connect(upstream)
    const lines = [`${method} ${verdict.send.path} HTTP/1.1`]
    for (let i = 0; i < incoming.rawHeaders.length; i += 2) {
      const name = incoming.rawHeaders[i] ?? ''
      lines.push(`${name}: ${name.toLowerCase() === 'host' ? 'docker' : incoming.rawHeaders[i + 1]}`)
    }
    docker.on('error', () => socket.destroy())
    socket.on('error', () => docker.destroy())
    docker.write(`${lines.join('\r\n')}\r\n\r\n`)
    if (head.length > 0) docker.write(head)
    docker.pipe(socket)
    socket.pipe(docker)
  }

  /** Tells the agent why, with the way out that the user decides, and the chat what was refused. */
  #refuse(opened: Opened, why: string, reply: (status: number, text: string) => void): void {
    reply(
      403,
      `Vecdo's data guard refused ${why}. A container can change or delete the files of this computer there. When the work needs it, run the command with run_outside_guard and say why.`,
    )
    opened.tell(`Docker refused ${why}. The agent asks with run_outside_guard when it needs it.`)
  }
}

function answer(outgoing: ServerResponse, status: number, text: string): void {
  outgoing.writeHead(status, { 'Content-Type': 'application/json' })
  outgoing.end(JSON.stringify({ message: text }))
}

function readBody(incoming: IncomingMessage): Promise<Buffer | null> {
  return new Promise((done) => {
    const parts: Buffer[] = []
    let size = 0
    incoming.on('data', (part: Buffer) => {
      size += part.length
      if (size > MAX_BODY) {
        done(null)
        incoming.destroy()
        return
      }
      parts.push(part)
    })
    incoming.on('end', () => done(Buffer.concat(parts)))
    incoming.on('error', () => done(null))
  })
}
