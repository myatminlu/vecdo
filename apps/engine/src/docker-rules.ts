import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { dirname, join, posix, relative, resolve } from 'node:path'
import { readItself } from './own-files.ts'
import { isInside } from './platform.ts'

// What the filter of Docker (`docker-filter.ts`) does with one request of a task: a list of what it knows. A request, a
// setting or a way of mounting that is not here is refused, never passed on, so that a newer Docker brings nothing in
// that nobody looked at. What is sent is written again from what was judged: the same words can mean one thing here and
// another in Docker, which reads the names of JSON in any capitals, a path with its letters written as %61, and the
// fields of a form before those of the address (shown against Docker on 2026-12-20).

/** The labels that Vecdo puts on the containers, volumes and networks that a task makes. */
export const TASK_LABEL = 'vecdo.task'
export const PROJECT_LABEL = 'vecdo.project'
/**
 * The same for an image. A name of its own, because a container takes over the labels of its image: one that the user
 * starts from an image that a task built would else look like one of the task, like in Settings › Storage.
 */
export const IMAGE_TASK_LABEL = 'vecdo.image.task'
export const IMAGE_PROJECT_LABEL = 'vecdo.image.project'

/** A task whose agents use Docker. */
export interface DockerTask {
  workspaceId: string
  projectId: string
  /** Its worktrees: the only folders of this computer that a container may see. */
  folders: string[]
  /** Whether another task is archived or deleted, so that what it left of the same project may be taken over. */
  isGone?: (workspaceId: string) => boolean
}

/** What Docker answers about a thing, and what the filter does in Docker and on the disk before it sends a request. */
export interface DockerLook {
  container(id: string): Promise<ContainerInfo | null>
  volume(name: string): Promise<VolumeInfo | null>
  network(id: string): Promise<NetworkInfo | null>
  image(name: string): Promise<{ Config?: { Labels?: Labels } | null } | null>
  /** The container that a command of `docker exec` is for. */
  execution(id: string): Promise<{ ContainerID?: string } | null>
  /** A port of this computer on which a Docker answers, which a container would reach without the filter. */
  openPort(): Promise<number | null>
  /** The newest version of its API, like 1.56. */
  version(): Promise<string>
  /** The volume of Vecdo that is this folder of the task (`folderMount`), made when it is missing. */
  folderVolume(folder: string, task: DockerTask): Promise<string>
  /** Makes a missing folder in a folder of the task, as Docker does for `-v`. */
  makeFolder(path: string, folder: string): Promise<void>
}

type Labels = Record<string, string> | null
type Json = Record<string, unknown>

interface ContainerInfo {
  Id?: string
  HostConfig?: Json
  Mounts?: { Type?: string; Name?: string; Source?: string; Destination?: string; RW?: boolean }[] | null
}

interface NetworkInfo {
  Id?: string
  Driver?: string
  Labels?: Labels
}

interface VolumeInfo {
  Driver?: string
  Options?: Record<string, string> | null
  Labels?: Labels
}

interface Mount {
  Type?: string
  Source?: string
  Target?: string
  ReadOnly?: boolean
  BindOptions?: { CreateMountpoint?: boolean; [name: string]: unknown } | null
  VolumeOptions?: {
    NoCopy?: boolean
    Labels?: Labels
    Subpath?: string
    DriverConfig?: { Name?: string; Options?: Record<string, string> | null } | null
  } | null
  ImageOptions?: { Subpath?: string } | null
  TmpfsOptions?: { SizeBytes?: number; Mode?: number; Options?: string[][] | null } | null
  Consistency?: string
}

/** Why something is not done, as words that go on after "refused". */
export class Refused extends Error {}

/** An answer that the filter gives itself, like Docker would. */
export class Answered extends Error {
  readonly status: number
  constructor(status: number, text: string) {
    super(text)
    this.status = status
  }
}

/** What goes to Docker. `stream`: the body as it comes, as `type`. `joins`: the connection becomes a stream both ways. */
export interface Sent {
  path: string
  body: Buffer | 'stream' | null
  type?: string
  joins?: 'raw' | 'build'
}

export type Verdict = { send: Sent } | { refuse: string } | { answer: { status: number; text: string } }

/** A request as the filter understood it. */
interface Asked {
  /** The names in its path, like the id of a container. */
  names: string[]
  query: URLSearchParams
  json: Json
  task: DockerTask
  look: DockerLook
}

/** What a rule changes of a request. */
interface Change {
  json?: Json
  query?: URLSearchParams
  /**
   * The whole id of what was looked at. It goes on instead of the name, which Docker would look up again: the beginning
   * of an id can by then be the name of another container.
   */
  id?: string | undefined
  /** The oldest version of the API that does what was asked, where an older one would leave something out. */
  needs?: string
}

interface Rule {
  method: string
  path: RegExp
  /** The names that its address may have after `?`. For a request that only reads, any. */
  query?: string[]
  /** `json`: read and written again. `tar`: streamed, as one. Without it, what comes as a body is not sent. */
  body?: 'json' | 'tar'
  joins?: 'raw' | 'build'
  judge?: (asked: Asked) => Promise<Change> | Change
}

const ID = '([^/]+)'
const route = (path: string) => new RegExp(`^${path}$`)

/** What `docker` and `docker compose` ask, and what Vecdo does with it. */
const RULES: Rule[] = [
  // Looking, which is never asked.
  ...['/_ping', '/version', '/info', '/events', '/system/df', '/plugins'].map((path) => ({
    method: 'GET',
    path: route(path),
  })),
  ...['json', `${ID}/json`, `${ID}/top`, `${ID}/logs`, `${ID}/stats`, `${ID}/changes`].map((path) => ({
    method: 'GET',
    path: route(`/containers/${path}`),
  })),
  ...['json', 'search', 'get', '(.+)/json', '(.+)/history', '(.+)/get'].map((path) => ({
    method: 'GET',
    path: route(`/images/${path}`),
  })),
  ...['/networks', `/networks/${ID}`, '/volumes', `/volumes/${ID}`, `/exec/${ID}/json`, '/distribution/(.+)/json'].map(
    (path) => ({ method: 'GET', path: route(path) }),
  ),

  // Containers.
  {
    method: 'POST',
    path: route('/containers/create'),
    query: ['name', 'platform'],
    body: 'json',
    judge: createContainer,
  },
  { method: 'POST', path: route(`/containers/${ID}/start`), query: ['detachKeys'], judge: runs },
  { method: 'POST', path: route(`/containers/${ID}/wait`), query: ['condition'] },
  { method: 'POST', path: route(`/containers/${ID}/resize`), query: ['h', 'w'], judge: reaches },
  ...(
    [
      ['stop', 'stopping', ['t', 'signal']],
      ['restart', 'restarting', ['t', 'signal']],
      ['kill', 'stopping', ['signal']],
      ['pause', 'pausing', []],
      ['unpause', 'going on with', []],
      ['rename', 'renaming', ['name']],
    ] as const
  ).map(([path, what, query]) => ({
    method: 'POST',
    path: route(`/containers/${ID}/${path}`),
    query: [...query],
    judge: (asked: Asked) => changes(what, asked),
  })),
  {
    method: 'POST',
    path: route(`/containers/${ID}/update`),
    query: [],
    body: 'json',
    judge: updateContainer,
  },
  {
    method: 'DELETE',
    path: route(`/containers/${ID}`),
    query: ['v', 'force', 'link'],
    judge: (asked) => changes('removing', asked),
  },
  {
    method: 'POST',
    path: route(`/containers/${ID}/attach`),
    query: ['detachKeys', 'logs', 'stream', 'stdin', 'stdout', 'stderr'],
    joins: 'raw',
    judge: reaches,
  },
  { method: 'POST', path: route(`/containers/${ID}/exec`), query: [], body: 'json', judge: execute },
  { method: 'POST', path: route(`/exec/${ID}/start`), query: [], body: 'json', joins: 'raw', judge: startExecution },
  { method: 'POST', path: route(`/exec/${ID}/resize`), query: ['h', 'w'], judge: ofExecution },
  ...['GET', 'HEAD'].map((method) => ({
    method,
    path: route(`/containers/${ID}/archive`),
    query: ['path'],
    judge: reaches,
  })),
  {
    method: 'PUT',
    path: route(`/containers/${ID}/archive`),
    query: ['path', 'noOverwriteDirNonDir', 'copyUIDGID'],
    body: 'tar',
    judge: reaches,
  },
  { method: 'GET', path: route(`/containers/${ID}/export`), query: [], judge: reaches },

  // Volumes and networks.
  { method: 'POST', path: route('/volumes/create'), query: [], body: 'json', judge: createVolume },
  { method: 'DELETE', path: route(`/volumes/${ID}`), query: ['force'], judge: removeVolume },
  { method: 'POST', path: route('/networks/create'), query: [], body: 'json', judge: createNetwork },
  { method: 'DELETE', path: route(`/networks/${ID}`), query: [], judge: removeNetwork },
  ...['connect', 'disconnect'].map((path) => ({
    method: 'POST',
    path: route(`/networks/${ID}/${path}`),
    query: [],
    body: 'json' as const,
    judge: joinNetwork,
  })),

  // Images.
  {
    method: 'POST',
    path: route('/images/create'),
    query: ['fromImage', 'fromSrc', 'repo', 'tag', 'message', 'changes', 'platform'],
    body: 'tar',
  },
  { method: 'POST', path: route('/images/load'), query: ['quiet', 'platform'], body: 'tar' },
  { method: 'POST', path: route('/images/(.+)/tag'), query: ['repo', 'tag'] },
  { method: 'DELETE', path: route('/images/(.+)'), query: ['force', 'noprune', 'platforms'], judge: removeImage },
  {
    method: 'POST',
    path: route('/images/(.+)/push'),
    judge: () => {
      throw new Refused('pushing an image, which publishes it outside this computer')
    },
  },
  {
    method: 'POST',
    path: route('/commit'),
    query: ['container', 'repo', 'tag', 'comment', 'author', 'pause', 'changes'],
    body: 'json',
    judge: commit,
  },

  // Builds. The ones of BuildKit go over a connection of their own (`docker-build.ts`).
  {
    method: 'POST',
    path: route('/build'),
    query: [
      ...['dockerfile', 't', 'extrahosts', 'remote', 'q', 'nocache', 'cachefrom', 'pull', 'rm', 'forcerm', 'memory'],
      ...['memswap', 'cpushares', 'cpusetcpus', 'cpusetmems', 'cpuperiod', 'cpuquota', 'buildargs', 'shmsize'],
      ...['squash', 'labels', 'networkmode', 'platform', 'target', 'version', 'session', 'buildid', 'ulimits'],
      ...['outputs'],
    ],
    body: 'tar',
    judge: build,
  },
  { method: 'POST', path: route('/build/cancel'), query: ['id'] },
  // The cache of builds is of every build of the computer, and holds nothing that a build does not make again.
  { method: 'POST', path: route('/build/prune'), query: ['all', 'filters', 'keep-storage', 'reserved-space'] },
  { method: 'POST', path: route('/session'), query: [], joins: 'raw' },
  { method: 'POST', path: route('/grpc'), query: [], joins: 'build', judge: runs },

  // Pruning, only of what the task made: the rest belongs to other tasks and to the user.
  ...['containers', 'volumes', 'networks', 'images'].map((kind) => ({
    method: 'POST',
    path: route(`/${kind}/prune`),
    query: ['filters'],
    judge: (asked: Asked) => prune(kind === 'images' ? IMAGE_TASK_LABEL : TASK_LABEL, asked),
  })),

  // What belongs to the user, said in words of its own.
  {
    method: 'POST',
    path: route('/auth'),
    judge: () => {
      throw new Refused('signing in to a registry, which only the user does')
    },
  },
]

/** A request as Docker reads it: its path without the version, decoded, and the rule for it. */
export interface Found {
  rule: Rule
  version: string | null
  path: string
  names: string[]
  query: URLSearchParams
}

/**
 * The rule for a request, `null` for one that Vecdo does not know. The path is decoded first, as Docker does, and one
 * with an empty part or a `..` in it is not known: what is judged here is exactly what Docker then runs.
 */
export function findRule(method: string, address: string): Found | null {
  const [, asked = '', search = ''] = /^([^?#]*)(\?[^#]*)?/.exec(address) ?? []
  let path: string
  try {
    path = decodeURIComponent(asked)
  } catch {
    return null
  }
  const version = /^\/v(\d+\.\d+)(?=\/)/.exec(path)?.[1] ?? null
  const rest = version === null ? path : path.slice(version.length + 2)
  const [first, ...parts] = rest.split('/')
  if (first !== '' || parts.some((part) => ['', '.', '..'].includes(part))) return null
  for (const rule of RULES) {
    if (rule.method !== method && !(rule.method === 'GET' && rule.query === undefined && method === 'HEAD')) continue
    const names = rule.path.exec(rest)
    if (names) return { rule, version, path: rest, names: names.slice(1), query: new URLSearchParams(search) }
  }
  return null
}

/** Decides about one request. `body` is its JSON where the rule reads one (`Rule.body`), else `null`. */
export async function decide(
  method: string,
  address: string,
  body: Buffer | null,
  task: DockerTask,
  look: DockerLook,
): Promise<Verdict> {
  const found = findRule(method, address)
  if (!found) {
    const [path = ''] = address.split('?')
    return { refuse: `"${method} ${path.slice(0, 200)}", which Vecdo does not know of Docker` }
  }
  const { rule, names, query } = found
  try {
    const odd = rule.query && [...query.keys()].find((name) => !rule.query?.includes(name))
    if (odd) throw new Refused(`the option ${odd} of ${method} ${found.path}, which Vecdo does not know`)
    const json = rule.body === 'json' ? read(body) : {}
    const change = (await rule.judge?.({ names, query, json, task, look })) ?? {}
    const search = (change.query ?? query).toString()
    // Written again from what was judged, so that Docker reads nothing else.
    const parts = found.path.split('/')
    if (change.id) parts[2] = change.id
    const path = parts.map(encodeURIComponent).join('/')
    const version = await versionFor(found.version, change.needs, look)
    return {
      send: {
        path: `${version === null ? '' : `/v${version}`}${path}${search ? `?${search}` : ''}`,
        body:
          rule.body === 'json'
            ? Buffer.from(JSON.stringify(change.json ?? json))
            : rule.body === 'tar'
              ? 'stream'
              : null,
        ...(rule.body ? { type: rule.body === 'json' ? 'application/json' : 'application/x-tar' } : {}),
        ...(rule.joins ? { joins: rule.joins } : {}),
      },
    }
  } catch (error) {
    if (error instanceof Refused) return { refuse: error.message }
    if (error instanceof Answered) return { answer: { status: error.status, text: error.message } }
    throw error
  }
}

function read(body: Buffer | null): Json {
  if (!body || body.length === 0) return {}
  let json: unknown
  try {
    json = JSON.parse(body.toString('utf8'))
  } catch {
    throw new Answered(400, 'Vecdo could not read the JSON of this request to Docker')
  }
  if (json === null || typeof json !== 'object' || Array.isArray(json)) {
    throw new Answered(400, 'The JSON of this request to Docker has to be an object')
  }
  return json as Json
}

const older = (a: string, b: string) => {
  const [x = [], y = []] = [a, b].map((version) => version.split('.').map(Number))
  return (x[0] ?? 0) - (y[0] ?? 0) || (x[1] ?? 0) - (y[1] ?? 0)
}

/** The version of the API to ask: the one of the client, or a newer one where that would leave out what matters. */
async function versionFor(given: string | null, needs: string | undefined, look: DockerLook): Promise<string | null> {
  if (!needs || (given !== null && older(given, needs) >= 0)) return given
  if (older(await look.version(), needs) < 0) {
    throw new Refused('a container, because this Docker is older than 26 and cannot keep it in the folders of the task')
  }
  return needs
}

/** Whether a setting says nothing, like null, "" or an empty list, so that one that Vecdo does not know may be left out. */
function saysNothing(value: unknown): boolean {
  if (value === null || value === undefined || value === '' || value === 0 || value === false) return true
  if (Array.isArray(value)) return value.every(saysNothing)
  return typeof value === 'object' && Object.values(value).every(saysNothing)
}

/** Only the settings of `given` that Vecdo knows, and `Refused` for another one that says something. */
function only<T extends object>(given: T, known: ReadonlySet<string>, of: string): T {
  const kept = Object.entries(given).filter(([name, value]) => {
    if (known.has(name)) return true
    if (!saysNothing(value)) throw new Refused(`the setting ${name} of ${of}, which Vecdo does not know`)
    return false
  })
  return Object.fromEntries(kept) as T
}

const names = (list: string) => new Set(list.split(/\s+/).filter(Boolean))

/** The settings of a container itself, which reach nothing outside it. */
const CONTAINER = names(`Hostname Domainname User AttachStdin AttachStdout AttachStderr ExposedPorts Tty OpenStdin
  StdinOnce Env Cmd Healthcheck ArgsEscaped Image Volumes WorkingDir Entrypoint NetworkDisabled MacAddress OnBuild Labels
  StopSignal StopTimeout Shell HostConfig NetworkingConfig`)

/** What a container may use of the computer, like its memory. */
const RESOURCES = names(`CpuShares Memory NanoCpus BlkioWeight BlkioWeightDevice BlkioDeviceReadBps BlkioDeviceWriteBps
  BlkioDeviceReadIOps BlkioDeviceWriteIOps CpuPeriod CpuQuota CpuRealtimePeriod CpuRealtimeRuntime CpusetCpus CpusetMems
  KernelMemory KernelMemoryTCP MemoryReservation MemorySwap MemorySwappiness OomKillDisable PidsLimit Ulimits CpuCount
  CpuPercent IOMaximumIOps IOMaximumBandwidth RestartPolicy`)

/** The settings between a container and the computer that are free as they are. Those of `HOST_CHECKS` are looked at. */
const HOST_FREE = names(`ContainerIDFile PortBindings AutoRemove ConsoleSize CapDrop Dns DnsOptions DnsSearch ExtraHosts
  GroupAdd Links OomScoreAdj PublishAllPorts ReadonlyRootfs StorageOpt ShmSize Sysctls Init`)

/**
 * The rights that a container may have: those that Docker gives every one, and a few that stay inside it. Not those that
 * reach the system under it, like SYS_ADMIN, SYS_PTRACE or BPF: there the files of this computer are mounted.
 */
const RIGHTS = names(`AUDIT_WRITE CHOWN DAC_OVERRIDE FOWNER FSETID KILL MKNOD NET_BIND_SERVICE NET_RAW SETFCAP SETGID
  SETPCAP SETUID SYS_CHROOT NET_ADMIN NET_BROADCAST IPC_LOCK IPC_OWNER SYS_NICE SYS_RESOURCE LEASE`)

/** The options of a tmpfs, which is only memory. Not `bind`, with which it is the folder that it names. */
const TMPFS =
  /^(size|mode|uid|gid|nr_inodes|nr_blocks)=[\w%]+$|^(ro|rw|exec|noexec|suid|nosuid|dev|nodev|sync|async|atime|noatime|diratime|nodiratime|relatime|norelatime)$/

const isTmpfs = (options: string) => options.split(',').every((option) => option === '' || TMPFS.test(option))
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : value ? [String(value)] : [])
const text = (value: unknown) => (typeof value === 'string' ? value : value ? JSON.stringify(value) : '')

/** A mode that may only be one of these, like the one for its processes: `null`, or what is shared with the computer. */
const oneOf =
  (what: string, ...modes: string[]) =>
  (value: unknown) =>
    modes.includes(text(value)) ? null : `a container with ${what}`

/**
 * The settings of a container that could reach the system or another container, with why one is refused. Also of one that
 * is there, whose settings Docker has filled in.
 */
const HOST_CHECKS: Record<string, (value: unknown) => string | null> = {
  Privileged: (value) => (value ? 'a privileged container, which reaches everything of this computer' : null),
  CapAdd: (value) =>
    strings(value).every((right) => RIGHTS.has(right.toUpperCase().replace(/^CAP_/, '')))
      ? null
      : 'a container with rights that reach the system of this computer',
  SecurityOpt: (value) =>
    strings(value).every((option) => /^(no-new-privileges([:=]true)?|label[:=].*|seccomp=builtin)$/.test(option))
      ? null
      : 'a container without what keeps it apart from the system of this computer (--security-opt)',
  // Empty lists, which `--security-opt systempaths=unconfined` becomes, open the settings of the system in /proc. Those
  // of a container that is there are the ones that Docker filled in.
  MaskedPaths: (value) => (Array.isArray(value) && value.length === 0 ? SYSTEM_FOLDERS : null),
  ReadonlyPaths: (value) => (Array.isArray(value) && value.length === 0 ? SYSTEM_FOLDERS : null),
  Devices: (value) => (saysNothing(value) ? null : 'a container with devices of this computer'),
  DeviceRequests: (value) => (saysNothing(value) ? null : 'a container with devices of this computer'),
  DeviceCgroupRules: (value) => (saysNothing(value) ? null : 'a container with devices of this computer'),
  UTSMode: oneOf('the name of this computer', ''),
  UsernsMode: oneOf('the users of this computer', ''),
  CgroupnsMode: oneOf('the system of this computer', '', 'private'),
  CgroupParent: oneOf('a place of its own in the system of this computer (--cgroup-parent)', ''),
  Cgroup: oneOf('the system of another container', ''),
  Isolation: oneOf('an isolation that Vecdo does not know', '', 'default'),
  Runtime: oneOf('another runtime than that of Docker', '', 'runc', 'io.containerd.runc.v2'),
  VolumeDriver: oneOf('volumes of another driver, whose folders Vecdo cannot check', '', 'local'),
  LogConfig: (value) =>
    ['', 'json-file', 'local', 'none', 'journald'].includes(
      text(only((value ?? {}) as Json, names('Type Config'), 'the logs of a container').Type),
    )
      ? null
      : 'a container whose logs go elsewhere (--log-driver)',
  Tmpfs: (value) =>
    Object.values((value as Record<string, string> | null) ?? {}).every((options) => isTmpfs(text(options)))
      ? null
      : 'a tmpfs with options that Vecdo does not know',
}
const SYSTEM_FOLDERS = 'a container that can change the system folders of this computer'

/** Where a container gets the processes, the memory or the network of another one. */
const SHARED: Record<string, { own: string[]; what: string; of: string }> = {
  PidMode: { own: [''], what: 'the processes', of: 'the processes of this computer' },
  IpcMode: { own: ['', 'none', 'private', 'shareable'], what: 'the memory', of: 'the memory of this computer' },
  NetworkMode: { own: [], what: 'the network', of: 'the network of this computer' },
}

const HOST = new Set([...HOST_FREE, ...RESOURCES, ...Object.keys(HOST_CHECKS), ...Object.keys(SHARED)])
for (const name of ['Annotations', 'Binds', 'Mounts', 'VolumesFrom']) HOST.add(name)

/** Why a container of these settings reaches what it should not, `null` when it does not. Its folders are looked at apart. */
export function hostRefusal(host: Json): string | null {
  for (const [name, check] of Object.entries(HOST_CHECKS)) {
    const why = check(host[name])
    if (why) return why
  }
  for (const [name, { of }] of Object.entries(SHARED)) if (text(host[name]) === 'host') return `a container with ${of}`
  return null
}

/**
 * Who made a container: the annotations that Vecdo gives it, not its labels, which it takes from its image as well, like
 * one that the user starts from an image that a task built. Nobody can give one to a container through the filter, nor
 * change it later.
 */
const makerOf = (info: ContainerInfo | null) => (info?.HostConfig?.Annotations ?? null) as Labels

const isOurs = (info: ContainerInfo | null, task: DockerTask) => makerOf(info)?.[TASK_LABEL] === task.workspaceId

/** Whether what has these labels is the task's, or of one of its project that is gone, whose place it may take. */
const isOfTask = (labels: Labels | undefined, task: DockerTask) =>
  labels?.[TASK_LABEL] === task.workspaceId ||
  (labels?.[PROJECT_LABEL] === task.projectId && task.isGone?.(labels[TASK_LABEL] ?? '') === true)

/** Stopping, removing and the like: only what this task made, or a task of its project that is gone. */
async function changes(what: string, { names: [id = ''], task, look }: Asked): Promise<Change> {
  const info = await look.container(id)
  if (!info) return {} // Docker says itself that there is none.
  if (isOfTask(makerOf(info), task)) return { id: info.Id }
  throw new Refused(`${what} the container ${id}, which this task did not make`)
}

/**
 * Looking or reaching into a container, like with exec, attach and cp: one of this task, which Vecdo judged when it was
 * made, or another that sees no folder of this computer and shares nothing with it, like a database with a volume.
 */
async function reaches({ names: [id = ''], task, look }: Asked): Promise<Change> {
  await noOpenDocker(look)
  const info = await look.container(id)
  if (info) await mayReach(info, task, look)
  return { id: info?.Id }
}

async function mayReach(info: ContainerInfo, task: DockerTask, look: DockerLook): Promise<void> {
  if (isOurs(info, task)) return
  const refuse = (why: string) => {
    throw new Refused(why.replace(/^a container/, 'reaching into a container'))
  }
  const host = info.HostConfig ?? {}
  const why = hostRefusal(host)
  if (why) refuse(why)
  for (const name of ['PidMode', 'IpcMode', 'NetworkMode']) {
    if (text(host[name]).startsWith('container:')) refuse('a container that shares its processes with another one')
  }
  for (const mount of info.Mounts ?? []) {
    if (mount.Type === 'bind') {
      // Docker Desktop names a folder of this computer also as it is in its own machine, under /host_mnt.
      refuse(
        `a container that sees ${(mount.Source ?? '').replace(/^\/host_mnt(?=\/)/, '')}, a folder of this computer`,
      )
    }
    if (mount.Type === 'volume' && volumeRefusal(await look.volume(mount.Name ?? ''))) {
      refuse(`a container that sees the volume ${mount.Name}, a folder of this computer`)
    }
  }
}

async function createContainer({ json, task, look }: Asked): Promise<Change> {
  const config = only(json, CONTAINER, 'a container')
  const host = only((config.HostConfig ?? {}) as Json, HOST, 'a container')
  const why = hostRefusal(host)
  if (why) throw new Refused(why)
  if (!saysNothing(host.Annotations)) throw new Refused('a container with annotations, which Vecdo does not know')
  // Only `null` asks for what Docker protects by itself.
  if (host.MaskedPaths || host.ReadonlyPaths) throw new Refused(SYSTEM_FOLDERS)
  /** The whole id of another container, only of one that the task made. */
  const ours = async (id: string, what: string) => {
    const info = await look.container(id)
    if (info?.Id && isOurs(info, task)) return info.Id
    throw new Refused(`a container with ${what} of the container ${id}, which this task did not make`)
  }
  for (const [name, { own, what }] of Object.entries(SHARED)) {
    const mode = text(host[name])
    const other = /^container:(.+)$/.exec(mode)?.[1]
    if (other) host[name] = `container:${await ours(other, what)}`
    else if (own.length > 0 && !own.includes(mode)) throw new Refused(`a container with the ${name} ${mode}`)
  }
  const volumesFrom: string[] = []
  for (const from of strings(host.VolumesFrom)) {
    const [, id = '', mode = ''] = /^(.*?)(:(?:ro|rw|z|Z))?$/.exec(from) ?? []
    volumesFrom.push(`${await ours(id, 'the volumes')}${mode}`)
  }
  for (const bindings of Object.values((host.PortBindings as Record<string, unknown> | null) ?? {})) {
    for (const binding of (bindings as { HostIp?: unknown }[] | null) ?? []) {
      only((binding ?? {}) as Json, names('HostIp HostPort'), 'a port')
    }
  }
  const networking = only((config.NetworkingConfig ?? {}) as Json, names('EndpointsConfig'), 'the network')
  const endpoints = (networking.EndpointsConfig as Record<string, Json | null> | null) ?? {}
  for (const name of new Set([
    ...(text(host.NetworkMode).startsWith('container:') ? [] : [text(host.NetworkMode)]),
    ...Object.keys(endpoints),
    ...Object.values(endpoints).map(networkOf),
  ])) {
    await mayJoin(name, look)
  }
  await noOpenDocker(look)
  const mounts = await mountsOf(host, task, look)
  return {
    json: {
      ...config,
      Labels: labelled(config.Labels, task),
      HostConfig: { ...host, Annotations: ownLabels(task), VolumesFrom: volumesFrom, Binds: null, Mounts: mounts },
      ...(config.NetworkingConfig ? { NetworkingConfig: networking } : {}),
    },
    // An older one leaves out which part of a folder is meant, and would mount all of it, and who made the container.
    needs: '1.45',
  }
}

/** The labels of what a task makes. */
export const ownLabels = (task: DockerTask) => ({ [TASK_LABEL]: task.workspaceId, [PROJECT_LABEL]: task.projectId })

/** The labels that something gets: its own, but not those with which Docker Desktop notes its folders, and the task's. */
function labelled(given: unknown, task: DockerTask): Record<string, string> {
  const labels = (given ?? {}) as Record<string, string>
  const odd = Object.keys(labels).find((name) => name.startsWith('desktop.docker.io/'))
  if (odd) throw new Refused(`the label ${odd}, which only Docker Desktop itself sets`)
  return { ...labels, ...ownLabels(task) }
}

/** The settings of a container in a network. Its `NetworkID` counts before the name of the network. */
const ENDPOINT = names(`IPAMConfig Links MacAddress Aliases DriverOpts GwPriority NetworkID EndpointID Gateway IPAddress
  IPPrefixLen IPv6Gateway GlobalIPv6Address GlobalIPv6PrefixLen DNSNames`)

const networkOf = (endpoint: Json | null) => text(only(endpoint ?? {}, ENDPOINT, 'a network').NetworkID)

/** A network of its own kind, like those of compose: not the one of this computer, also by its id. */
async function mayJoin(name: string, look: DockerLook): Promise<void> {
  if (['', 'default', 'bridge', 'none'].includes(name)) return
  const network = name === 'host' ? { Driver: 'host' } : await look.network(name)
  if (!network || ['bridge', 'null'].includes(network.Driver ?? '')) return
  throw new Refused(
    network.Driver === 'host'
      ? 'a container with the network of this computer'
      : `a container in the network ${name} of the driver ${network.Driver}, which Vecdo does not know`,
  )
}

/**
 * A Docker that also answers on a port of this computer, like with "Expose daemon on tcp://localhost:2375" of Docker
 * Desktop: the guard closes that port, but a container reaches it as host.docker.internal, without the filter.
 */
async function noOpenDocker(look: DockerLook): Promise<void> {
  const port = await look.openPort()
  if (port === null) return
  throw new Refused(
    `a container while Docker also answers on the port ${port} of this computer, through which a container would reach every file. The user can turn that off in the settings of Docker`,
  )
}

/**
 * Starting a container, any one: also one of the user, like a database that was stopped, does what it was made for. One
 * that a task made sees its folders as Vecdo mounted them, which Docker looks at again each time (`folderMount`). And a
 * build, which runs the commands of its Dockerfile in containers.
 */
async function runs({ look }: Asked): Promise<Change> {
  await noOpenDocker(look)
  return {}
}

async function updateContainer(asked: Asked): Promise<Change> {
  const json = only(asked.json, RESOURCES, 'a container')
  return { json, ...(await changes('changing', asked)) }
}

const EXECUTION = names(
  'User Tty ConsoleSize AttachStdin AttachStderr AttachStdout Detach DetachKeys Env WorkingDir Cmd',
)

async function execute(asked: Asked): Promise<Change> {
  if (asked.json.Privileged === true) {
    throw new Refused('a command with all rights in a container, which reaches the system of this computer')
  }
  const json = only(asked.json, EXECUTION, 'docker exec')
  return { json, ...(await reaches(asked)) }
}

async function startExecution(asked: Asked): Promise<Change> {
  const json = only(asked.json, names('Detach Tty ConsoleSize'), 'docker exec')
  return { json, ...(await ofExecution(asked)) }
}

async function ofExecution({ names: [id = ''], task, look }: Asked): Promise<Change> {
  const container = (await look.execution(id))?.ContainerID
  const info = container ? await look.container(container) : null
  if (info) await mayReach(info, task, look)
  return {}
}

async function commit({ query, json, task, look }: Asked): Promise<Change> {
  only(json, names([...CONTAINER].filter((name) => name !== 'HostConfig').join(' ')), 'an image')
  const info = await look.container(query.get('container') ?? '')
  if (info) await mayReach(info, task, look)
  const changed = new URLSearchParams(query)
  if (info?.Id) changed.set('container', info.Id)
  // Without the labels of the container, which the image would give on to every other one.
  const labels = { ...imageLabels(task), [TASK_LABEL]: '', [PROJECT_LABEL]: '' }
  for (const [name, value] of Object.entries(labels)) changed.append('changes', `LABEL ${name}="${value}"`)
  return { query: changed }
}

/**
 * Only an image that a task of this project built: one that the user built or pulled may be the only one of its kind,
 * like the backup that `docker commit` made of a container.
 */
async function removeImage({ names: [name = ''], task, look }: Asked): Promise<Change> {
  const image = await look.image(name)
  if (image && image.Config?.Labels?.[IMAGE_PROJECT_LABEL] !== task.projectId) {
    throw new Refused(`removing the image ${name}, which no task of this project built`)
  }
  return {}
}

export const imageLabels = (task: DockerTask): Record<string, string> => ({
  [IMAGE_TASK_LABEL]: task.workspaceId,
  [IMAGE_PROJECT_LABEL]: task.projectId,
})

async function createVolume({ json, task }: Asked): Promise<Change> {
  const config = only(json, names('Name Driver DriverOpts Labels'), 'a volume')
  const why = volumeRefusal({
    Driver: text(config.Driver) || 'local',
    Options: (config.DriverOpts as Record<string, string> | null) ?? null,
  })
  if (why) throw new Refused(why)
  return { json: { ...config, Labels: labelled(config.Labels, task) } }
}

async function removeVolume({ names: [name = ''], task, look }: Asked): Promise<Change> {
  // Data, so only what this task made itself: what another one left is for the user to decide.
  const volume = await look.volume(name)
  if (!volume || volume.Labels?.[TASK_LABEL] === task.workspaceId) return {}
  throw new Refused(`deleting the volume ${name} with its data, which this task did not make`)
}

const NETWORK = names(`Name CheckDuplicate Driver Scope EnableIPv4 EnableIPv6 IPAM Internal Attachable Options Labels`)

async function createNetwork({ json, task }: Asked): Promise<Change> {
  const config = only(json, NETWORK, 'a network')
  const driver = text(config.Driver)
  if (!['', 'bridge'].includes(driver)) {
    throw new Refused(`a network of the driver ${driver}, which may reach the network of this computer`)
  }
  if (!['', 'local'].includes(text(config.Scope))) throw new Refused(`a network of the scope ${text(config.Scope)}`)
  const manager = text(only((config.IPAM ?? {}) as Json, names('Driver Config Options'), 'a network').Driver)
  if (!['', 'default'].includes(manager)) throw new Refused(`a network with the addresses of the plugin ${manager}`)
  return { json: { ...config, Labels: labelled(config.Labels, task) } }
}

async function removeNetwork({ names: [id = ''], task, look }: Asked): Promise<Change> {
  const network = await look.network(id)
  if (network && !isOfTask(network.Labels, task)) {
    throw new Refused(`removing the network ${id}, which this task did not make`)
  }
  return { id: network?.Id }
}

async function joinNetwork({ names: [network = ''], json, task, look }: Asked): Promise<Change> {
  const given = only(json, names('Container EndpointConfig Force'), 'a network')
  const id = text(given.Container)
  const info = await look.container(id)
  if (info && !isOfTask(makerOf(info), task)) {
    throw new Refused(`changing the networks of the container ${id}, which this task did not make`)
  }
  await mayJoin(network, look)
  await mayJoin(networkOf((given.EndpointConfig as Json | null) ?? null), look)
  return { json: { ...given, Container: info?.Id ?? id } }
}

async function build({ query, task, look }: Asked): Promise<Change> {
  await noOpenDocker(look)
  const changed = new URLSearchParams(query)
  const mode = query.get('networkmode') ?? ''
  if (!['', 'default', 'bridge', 'none'].includes(mode)) {
    throw new Refused(mode === 'host' ? 'a build with the network of this computer' : `a build in the network ${mode}`)
  }
  for (const output of parsed(query.get('outputs'), []) as { Type?: string; Attrs?: Labels }[]) {
    if (['', 'moby', 'docker', 'tar', 'local', 'cacheonly'].includes(output?.Type ?? '') && !output?.Attrs?.push) {
      continue
    }
    throw new Refused(`a build that goes to ${output?.Type || 'a registry'}, outside this computer`)
  }
  changed.set('labels', JSON.stringify({ ...(parsed(query.get('labels'), {}) as object), ...imageLabels(task) }))
  return { query: changed }
}

function prune(key: string, { query, task }: Asked): Change {
  const filters = parsed(query.get('filters'), {}) as Record<string, unknown>
  const own = `${key}=${task.workspaceId}`
  const given = filters.label
  const label = Array.isArray(given)
    ? [...given, own]
    : given && typeof given === 'object'
      ? { ...(given as Record<string, boolean>), [own]: true }
      : [own]
  return { query: new URLSearchParams({ filters: JSON.stringify({ ...filters, label }) }) }
}

function parsed(json: string | null, none: object): object {
  if (!json) return none
  try {
    const value = JSON.parse(json)
    if (value && typeof value === 'object') return value
  } catch {
    // Said below.
  }
  throw new Answered(400, 'Vecdo could not read the JSON in the address of this request to Docker')
}

/**
 * Why a volume may not be used, `null` when it may: it is a folder of this computer, it is on another one, or it is of a
 * plugin, whose options Vecdo cannot check. A folder of the task as well: a container gets that itself (`folderMount`).
 */
function volumeRefusal(volume: VolumeInfo | null): string | null {
  if (volume?.Driver && volume.Driver !== 'local') {
    return `a volume of the driver ${volume.Driver}, whose folders Vecdo cannot check`
  }
  const { type = '', device = '', o = '', ...rest } = volume?.Options ?? {}
  if (!saysNothing(rest)) return `a volume with the option ${Object.keys(rest)[0]}, which Vecdo does not know`
  // Memory only. With `bind` in its options a tmpfs is the folder that it names.
  const memory = type === 'tmpfs' && ['', 'tmpfs'].includes(device) && isTmpfs(o)
  if (memory || (!type && !device && !o)) return null
  if (device.startsWith('/') || type === 'none' || /\br?bind\b/.test(o)) {
    return `a volume that is ${device || 'a folder'}, a folder of this computer. A folder of this task is mounted by its path`
  }
  return `a volume of the kind ${type || 'that it names'}, which Vecdo does not know`
}

/** What a container sees of this computer, each looked at, as mounts that Docker opens safely. */
async function mountsOf(host: Json, task: DockerTask, look: DockerLook): Promise<Mount[]> {
  const found: Seen[] = []
  for (const bind of strings(host.Binds)) found.push(await mountOfBind(bind, task, look))
  for (const given of (host.Mounts as Mount[] | null) ?? []) found.push(await mountOf(given, task, look))
  const mounts = found.map(({ mount }) => mount)
  // Not where the container has a mount of its own, which hides the git there as well.
  const taken = new Set(mounts.map(({ Target = '' }) => posix.normalize(Target)))
  return [...mounts, ...found.flatMap(({ gits }) => gits ?? []).filter(({ Target = '' }) => !taken.has(Target))]
}

/** A mount, and the git of the task that it would let a container change, as more mounts over it. */
interface Seen {
  mount: Mount
  gits?: Mount[]
}

/** The options of `-v` after the place in the container. Not `shared`, through which a mount would come out again. */
const BIND = /^(ro|rw|z|Z|nocopy|cached|delegated|consistent|r?private|r?slave)$/

/** `-v` in its short form: a folder, a volume by its name, or a volume without one. */
async function mountOfBind(bind: string, task: DockerTask, look: DockerLook): Promise<Seen> {
  const parts = bind.split(':')
  const [source = '', target = '', options = ''] = parts
  if (parts.length === 1)
    return { mount: { Type: 'volume', Target: source, VolumeOptions: { Labels: ownLabels(task) } } }
  const list = options.split(',').filter(Boolean)
  const odd = list.find((option) => !BIND.test(option))
  if (parts.length > 3 || odd) throw new Refused(`the mount ${bind}, which Vecdo cannot read`)
  const ReadOnly = list.includes('ro')
  // Docker makes a folder that is missing for `-v`.
  if (source.startsWith('/')) return folderMount(source, { Target: target, ReadOnly }, true, task, look)
  return volumeMount(
    { Type: 'volume', Source: source, Target: target, ReadOnly, VolumeOptions: { NoCopy: list.includes('nocopy') } },
    task,
    look,
  )
}

async function mountOf(given: Mount, task: DockerTask, look: DockerLook): Promise<Seen> {
  const known = names(
    'Type Source Target ReadOnly Consistency BindOptions VolumeOptions ImageOptions TmpfsOptions ClusterOptions',
  )
  const mount = only(given, known, 'a mount')
  const type = mount.Type || 'volume'
  const kind = `the --mount type=${type}`
  if (type === 'bind') {
    const options = only(
      mount.BindOptions ?? {},
      names('Propagation NonRecursive CreateMountpoint ReadOnlyNonRecursive ReadOnlyForceRecursive'),
      kind,
    )
    if (/shared/.test(text(options.Propagation))) throw new Refused('a mount that comes out of the container again')
    return folderMount(mount.Source ?? '', mount, options.CreateMountpoint === true, task, look)
  }
  if (type === 'volume') return volumeMount(mount, task, look)
  if (type === 'image') {
    only(mount.ImageOptions ?? {}, names('Subpath'), kind)
    return { mount }
  }
  if (type === 'tmpfs') {
    const options = only(mount.TmpfsOptions ?? {}, names('SizeBytes Mode Options'), kind)
    if (!(options.Options ?? []).every((option) => isTmpfs(option.join('=')))) {
      throw new Refused('a tmpfs with options that Vecdo does not know')
    }
    return { mount }
  }
  throw new Refused(`a container with a mount of the kind ${type}, which reaches outside it`)
}

/**
 * A volume. A new one gets the labels of the task. One that is there only to be read, unless Vecdo made it for this
 * project: the data of another project and of the user is changed only when the user says so.
 */
async function volumeMount(mount: Mount, task: DockerTask, look: DockerLook): Promise<Seen> {
  const given = only(mount.VolumeOptions ?? {}, names('NoCopy Labels Subpath DriverConfig'), 'a volume')
  const driver = only(given.DriverConfig ?? {}, names('Name Options'), 'a volume')
  const why = volumeRefusal({ Driver: driver.Name || 'local', Options: driver.Options ?? null })
  if (why) throw new Refused(why)
  const there = mount.Source ? await look.volume(mount.Source) : null
  if (there) {
    const odd = volumeRefusal(there)
    if (odd) throw new Refused(odd)
    if (!mount.ReadOnly && there.Labels?.[PROJECT_LABEL] !== task.projectId) {
      throw new Refused(
        `a container that can change the data in the volume ${mount.Source}, which Vecdo did not make for this project. Only to read it, mount it with :ro`,
      )
    }
  }
  return {
    mount: {
      ...mount,
      Type: 'volume',
      VolumeOptions: {
        ...given,
        // Docker fills an empty volume from the image, also one that is only to be read.
        ...(there && mount.ReadOnly ? { NoCopy: true } : {}),
        Labels: labelled(given.Labels, task),
      },
    },
  }
}

/**
 * A folder or a file of the task in a container. The whole folder of the task as it is: the guard keeps it where it is.
 * What is inside it can become a link to another place at any time, also after it was looked at and each time Docker
 * starts the container again by itself, so Docker gets it as a part (`Subpath`) of a volume that is the folder of the
 * task: that it opens without leaving the folder, whatever is there then, and else does not start the container.
 */
async function folderMount(
  source: string,
  { Target = '', ReadOnly = false }: Mount,
  make: boolean,
  task: DockerTask,
  look: DockerLook,
): Promise<Seen> {
  const place = placeIn(source, task)
  if (isGit(place.inside) && !ReadOnly) {
    throw new Refused('a container that could change the git of this task, which only Vecdo and git itself change')
  }
  if (!place.there) {
    if (!make) throw new Answered(400, `invalid mount config for type "bind": ${source} does not exist`)
    await look.makeFolder(join(place.folder, place.inside), place.folder)
  }
  const whole: Mount = { Type: 'bind', Source: place.folder, Target, ReadOnly }
  const gits = ReadOnly ? [] : gitsIn(place.folder, place.inside)
  if (place.inside === '' && gits.length === 0) return { mount: whole }
  const volume = await look.folderVolume(place.folder, task)
  const part = (inside: string, target: string, readOnly: boolean): Mount => ({
    ...{ Type: 'volume', Source: volume, Target: target, ReadOnly: readOnly },
    VolumeOptions: { NoCopy: true, Subpath: inside },
  })
  return {
    mount: place.inside === '' ? whole : part(place.inside, Target, ReadOnly),
    gits: gits.map((git) => part(git, posix.join(Target, relative(`/${place.inside}`, `/${git}`)), true)),
  }
}

/** Whether a path in a folder of the task is in a git folder, in any capitals, which a disk of macOS does not tell apart. */
const isGit = (inside: string) => inside.split('/').some((part) => part.toLowerCase() === '.git')

/** Whether something is at a path itself, also a link to nowhere. Not below a file, or where nobody may look. */
function isThere(path: string): boolean {
  try {
    return lstatSync(path, { throwIfNoEntry: false }) !== undefined
  } catch {
    return false
  }
}

/**
 * Where a path leads, as the disk finds it and spells it, and whether it is there. `null` when nobody can tell, like of
 * a link to nowhere yet, which may lead anywhere later.
 */
export function leadsTo(path: string): { real: string; there: boolean } | null {
  const whole = resolve(path)
  let existing = whole
  // Itself, not what it leads to.
  while (!isThere(existing) && dirname(existing) !== existing) existing = dirname(existing)
  try {
    return { real: join(realpathSync.native(existing), relative(existing, whole)), there: existing === whole }
  } catch {
    return null
  }
}

/** Where a path is in the folders of the task, and whether it is there (`leadsTo`). */
function placeIn(path: string, task: DockerTask): { folder: string; inside: string; there: boolean } {
  const outside = () => new Refused(`a container that would see ${path || 'a folder'}, a folder outside this task`)
  if (!path.startsWith('/') || path.includes('\0')) throw outside()
  const at = leadsTo(path)
  if (at === null) throw outside()
  const { real, there } = at
  for (const folder of task.folders) {
    let root: string
    try {
      root = realpathSync.native(folder)
    } catch {
      continue // a folder of the task that is not there
    }
    if (isInside(root, real)) return { folder: root, inside: relative(root, real), there }
  }
  throw outside()
}

/** `.git` in every way that a disk which does not tell capitals apart finds it (tried with every letter of Unicode). */
const SPELLINGS = ['.git', '.giT', '.gIt', '.gIT', '.Git', '.GiT', '.GIt', '.GIT']

/**
 * The git of a folder of the task and of its submodules, as far as it is in the part that a container sees, which it may
 * only read: the engine and the user run git there outside the guard, and git runs what its settings name. By all its
 * names, since a container on macOS would else open `.git` as `.GIT`.
 */
function gitsIn(folder: string, inside: string): string[] {
  return ['', ...submodulesOf(folder)].flatMap((repository) => {
    const git = join(repository, '.git')
    if (inside !== '' && !isInside(`/${inside}`, `/${repository}`)) return []
    // What is a link is none of git's: Docker would not follow it out of the folder either.
    const found = lstatSync(join(folder, git), { throwIfNoEntry: false })
    if (!found?.isFile() && !found?.isDirectory()) return []
    const sees = existsSync(join(folder, repository, '.GIT')) ? SPELLINGS : ['.git']
    return sees.map((name) => join(repository, name))
  })
}

function submodulesOf(folder: string): string[] {
  const text = readItself(join(folder, '.gitmodules'), { limit: 256 * 1024 })?.toString('utf8') ?? ''
  return [...text.matchAll(/^\s*path\s*=\s*(.+)$/gm)]
    .map((match) => relative(folder, resolve(folder, (match[1] ?? '').trim())))
    .filter((path) => path !== '' && !path.startsWith('..'))
}
