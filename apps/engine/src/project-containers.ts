import { homedir } from 'node:os'
import { basename, relative, resolve, sep } from 'node:path'
import { hostRefusal, PROJECT_LABEL, TASK_LABEL } from './docker-rules.ts'
import { realAsFar } from './guard.ts'
import { COMPOSE_FOLDER, folderOf } from './local-look.ts'
import { isCalledLike, isForCode, isKnownInside, onlyRuns } from './missing-service.ts'
import { isInside } from './platform.ts'
import { holdsSecrets } from './secret-paths.ts'

// Which containers are the services of a project, and which of them Vecdo starts when its work needs them
// (`project-services.ts`). Only ones that are there already: Vecdo never makes, pulls or builds one, because what a
// compose file says can be changed by an agent, and a container that it describes could reach every file of the computer.

/** A container as Docker says it, with what counts for starting it. */
export interface ServiceContainer {
  id: string
  name: string
  /** As Docker calls it: created, running, paused, restarting, exited or dead. */
  status: string
  /** What its own check says of it, `null` without one. */
  health: 'starting' | 'healthy' | 'unhealthy' | null
  exitCode: number
  startedAt: number
  finishedAt: number
  /** The ports of this computer that lead into it while it runs. */
  ports: number[]
  /** The task and the project of the agent that made it, as the filter of Docker wrote it, which nobody can pretend. */
  task: string | null
  project: string | null
  /** The folder that compose started it in, with its project and its service there. */
  folder: string | null
  compose: { project: string; service: string } | null
  /** Of `docker compose run`: one command that somebody ran once, like a reset of the data. Never run again. */
  once: boolean
  /** The services that have to run before it. Not the ones that had to end first, like a migration, which have run. */
  needs: string[]
  /** What it is by its rights of the system of this computer, like "a privileged container". `null`: it has none. */
  rights: string | null
  /** The folders and files of this computer that it sees, and those of them that it has where code and pages are. */
  sees: string[]
  serves: string[]
  /** The name of its image, and whether compose built that for it, by this name: what runs in it is of the project. */
  image: string
  built: boolean
  /** Something known listens in it, like a database, whoever made its image. */
  known: boolean
}

/** What `docker inspect` is asked for: never the settings of what runs inside, where passwords are. */
export const CONTAINER_FIELDS = `[${[
  ...['.Id', '.Name', '.State', '.HostConfig', '.Config.Labels', '.Mounts', '.Config.Image', '.Config.ExposedPorts'],
]
  .map((field) => `{{json ${field}}}`)
  .join(',')}]`

type Labels = Record<string, string> | null | undefined
interface State {
  Status?: string
  ExitCode?: number
  StartedAt?: string
  FinishedAt?: string
  Health?: { Status?: string } | null
}
type Fields = [
  id: string,
  name: string,
  state: State | null,
  host: { PortBindings?: Record<string, { HostPort?: string }[] | null> | null; Annotations?: Labels } | null,
  labels: Labels,
  mounts?: Mount[] | null,
  image?: string | null,
  exposed?: Record<string, unknown> | null,
]
interface Mount {
  Type?: string
  Source?: string
  Destination?: string
}

/** The socket of a container engine by its name, wherever it is, and its pipe on Windows. */
const ENGINE_SOCKET = /(^|[\\/])((docker|podman|containerd|crio|buildkitd)[\w.-]*\.sock|docker_?engine\w*)$/i

/** A folder of this computer as it is called here. Docker Desktop names it as it is in its own machine. */
const calledHere = (path: string) =>
  path.replace(/^\/run\/desktop\/mnt\/host\/([a-z])(?=\/|$)/i, '$1:').replace(/^\/host_mnt(?=\/|$)/, '') || '/'

/** Rights by which a container reaches the system of this computer. What it logs to, and its memory, are none. */
const rightsOf = (host: object | null) => hostRefusal({ ...host, LogConfig: null, Tmpfs: null })

/** The clock of this computer, which many containers get to show the same time. */
const CLOCK = ['/etc/localtime', '/etc/timezone']

/** Whether it is a folder that the user made in their home folder: not one of the system, of apps or with keys. */
function isOrdinary(path: string): boolean {
  const home = realAsFar(homedir())
  if (!isInside(home, path) || holdsSecrets(path, '/')) return false
  const [first = '', ...others] = relative(home, path).split(sep)
  return !/^(library|appdata)$/i.test(first) && ![first, ...others].some((name) => name.startsWith('.'))
}

/**
 * Why only the user starts a container, `null` when Vecdo may. Who reaches its port may reach what it reaches: a database
 * whose user may run a program is enough for that, and what the guard of a task closes would be open again. So it has no
 * rights of the system under it, and of this computer it sees only the folders of its project (`own`), ordinary ones of
 * the user, like one for its data, and the clock: a list of what is harmless, never of what is not. A volume that is
 * another folder by its options is not found here. The filter of Docker lets no task make one.
 */
function reachOf({ rights, sees }: ServiceContainer, own: () => readonly string[]): string | null {
  if (rights !== null) return rights
  if (sees.some((path) => ENGINE_SOCKET.test(path))) {
    return 'a container with the socket of Docker, which reaches everything of this computer'
  }
  const other = sees.find((path) => {
    // Where it leads: a link in the folder of a task can have changed since.
    const real = realAsFar(resolve(path))
    return !CLOCK.includes(path) && !own().some((folder) => isInside(folder, real)) && !isOrdinary(real)
  })
  if (other === undefined) return null
  return `a container that sees ${other}, which is neither in its project nor in an ordinary folder of yours`
}

const HEALTH = ['starting', 'healthy', 'unhealthy'] as const

/** The containers in what `docker inspect` prints with `CONTAINER_FIELDS`, one in a line. */
export function serviceContainersIn(out: string): ServiceContainer[] {
  return out.split('\n').flatMap((line) => {
    let fields: Fields
    try {
      fields = JSON.parse(line) as Fields
    } catch {
      return []
    }
    const [id, name, state, host, labels, mounts, image, exposed] = fields
    if (!/^[0-9a-f]{64}$/.test(id)) return []
    const of = (label: string) => labels?.[`com.docker.compose.${label}`] || null
    const [project, service] = [of('project'), of('service')]
    const seen = (mounts ?? [])
      .filter(({ Type = '' }) => !['volume', 'tmpfs', 'image'].includes(Type))
      .map(({ Source = '', Destination = '' }) => ({ path: calledHere(Source), at: Destination }))
    const published = Object.entries(host?.PortBindings ?? {})
      .filter(([inside]) => !inside.endsWith('/udp'))
      .flatMap(([, to]) => (to ?? []).map(({ HostPort }) => Number(HostPort)))
    return [
      {
        ...{ id, name: name.replace(/^\//, ''), status: state?.Status ?? '', exitCode: state?.ExitCode ?? 0 },
        health: HEALTH.find((one) => one === state?.Health?.Status) ?? null,
        startedAt: Date.parse(state?.StartedAt ?? '') || 0,
        finishedAt: Date.parse(state?.FinishedAt ?? '') || 0,
        ports: [...new Set(published.filter((port) => port > 0))],
        ...{ task: host?.Annotations?.[TASK_LABEL] || null, project: host?.Annotations?.[PROJECT_LABEL] || null },
        folder: labels?.[COMPOSE_FOLDER] || null,
        compose: project && service ? { project, service } : null,
        once: of('oneoff')?.toLowerCase() === 'true',
        needs: (of('depends_on') ?? '').split(',').flatMap((each) => {
          const [needed = '', condition = ''] = each.split(':')
          return needed && condition !== 'service_completed_successfully' ? [needed] : []
        }),
        rights: rightsOf(host),
        sees: seen.map(({ path }) => path),
        serves: seen.filter(({ at }) => isForCode(at)).map(({ path }) => path),
        image: image ?? '',
        // As compose calls what it builds where the file gives it no name, today and before.
        built: [`${project}-${service}`, `${project}_${service}`].includes(image?.replace(/:latest$/, '') ?? ''),
        known: isKnownInside([...Object.keys(host?.PortBindings ?? {}), ...Object.keys(exposed ?? {})]),
      },
    ]
  })
}

/** A folder of a project: its own and those of its repositories (`task: null`), and those of its tasks. */
export interface ProjectFolder {
  project: string
  task: string | null
  path: string
}

/**
 * The projects that a container is of. One that an agent made is of the project of its task, whatever its labels say.
 * Else the folder counts in which compose started it, the innermost one, which can be a repository of two projects. One
 * that somebody started without compose is nobody's here: Vecdo cannot tell for what it is.
 */
function placesOf({ task, project, folder }: ServiceContainer, folders: readonly ProjectFolder[]): ProjectFolder[] {
  if (project) return [{ project, task, path: folder ?? '' }]
  if (!folder) return []
  const inside = folderOf(
    resolve(folder),
    folders.map(({ path }) => path),
  )
  return folders.filter(({ path }) => path === inside)
}

/** These folders as this computer writes them, for `placesOf`: Docker and compose have their own ways on Windows. */
const writtenHere = (folders: readonly ProjectFolder[]) => folders.map((of) => ({ ...of, path: resolve(of.path) }))

/** The projects that these containers are of. */
export function projectsOf(all: readonly ServiceContainer[], given: readonly ProjectFolder[]): Set<string> {
  const folders = writtenHere(given)
  return new Set(all.flatMap((one) => placesOf(one, folders)).map(({ project }) => project))
}

const RUNS = new Set(['running', 'restarting', 'paused'])
export const runs = ({ status }: Pick<ServiceContainer, 'status'>): boolean => RUNS.has(status)

/** For whom services are looked for: a task, or a project as a whole. `ports`: the ones that a check could not reach. */
export interface Wanted {
  project: string
  task: string | null
  ports: readonly number[] | null
  /** The services that run the code of the project itself, by its compose files. */
  code: readonly string[]
}

export interface Choice {
  /** Those to start, in this order: what others need comes first. */
  start: ServiceContainer[]
  /** The services of the project that run already. */
  running: ServiceContainer[]
  /** What does not start, because another container has a port of it, which Vecdo leaves alone. */
  taken: (ServiceContainer & { port: number; by: string; ofProject: boolean })[]
  /** What only the user starts, with why: it reaches more than its project (`reachOf`). */
  left: (ServiceContainer & { why: string })[]
  /**
   * Those that run the code of the project itself, or need one that does, whether they run or not. None of them is
   * started: it would have the port of what a check tests, or be tested in its place, with code of another day.
   */
  code: ServiceContainer[]
  /** The ports that are wanted and that no container of the project has. */
  none: number[]
}

/**
 * What to start for a project: its services, which are the containers that something on this computer reaches by a port,
 * with those that they need. Where some ports are wanted, only the groups of compose that have them, each port looked for
 * by itself, because the checks that need them can be different ones. Those of the task itself come first and those of the
 * user's own folder with them; the ones of another task only when there are no others, and then the group that ran last,
 * because the worktrees of a project often share one.
 */
export function choose(
  all: readonly ServiceContainer[],
  given: readonly ProjectFolder[],
  { project, task, ports, code: byFiles }: Wanted,
): Choice {
  const folders = writtenHere(given)
  const places = new Map(all.map((one) => [one.id, placesOf(one, folders).filter((of) => of.project === project)]))
  const placeOf = (one: ServiceContainer) => places.get(one.id) ?? []
  const rank = (one: ServiceContainer) => {
    const of = placeOf(one)
    return of.some((place) => place.task !== null && place.task === task) ? 0 : of.some((p) => p.task === null) ? 1 : 2
  }
  const groupOf = ({ id, compose, folder }: ServiceContainer) => (compose ? `${compose.project}\0${folder}` : id)
  const own = all.filter((one) => placeOf(one).length > 0 && !one.once)
  const neededBy = (one: ServiceContainer, service: string) =>
    own.find((other) => other.compose?.service === service && groupOf(other) === groupOf(one))
  const its = folders.filter((of) => of.project === project)
  const called = its.filter((of) => of.task === null).map(({ path }) => basename(path))
  /** What of these is of the project, and whether the whole folder of its compose file is in a container. */
  const partsOf = (paths: readonly string[]) =>
    paths.map((path) => resolve(path)).filter((part) => its.some((of) => isInside(of.path, part)))
  const hasAll = ({ folder, sees }: ServiceContainer) =>
    folder !== null && partsOf(sees).some((part) => isInside(part, resolve(folder)))
  const isCode = (one: ServiceContainer) =>
    one.built ||
    byFiles.includes(one.compose?.service ?? '') ||
    isCalledLike(one.image, called) ||
    hasAll(one) ||
    partsOf(onlyRuns(one.image) ? one.sees : one.serves).length > 0
  const code = new Set(own.filter((one) => !one.known && isCode(one)))
  // Those that are added on the way are looked at too.
  for (const one of code) {
    for (const other of own) {
      if (!other.known && other.needs.some((service) => neededBy(other, service) === one)) code.add(other)
    }
  }
  const reached = own.filter((one) => one.ports.length > 0)
  const services = reached.filter((one) => !code.has(one))
  const newest = (a: ServiceContainer, b: ServiceContainer) => b.finishedAt - a.finishedAt
  const nearest = (some: readonly ServiceContainer[]) => {
    const near = some.filter((one) => rank(one) < 2)
    if (near.length > 0) return near
    return some.toSorted((a, b) => Number(runs(b)) - Number(runs(a)) || newest(a, b)).slice(0, 1)
  }
  const having = (some: readonly ServiceContainer[], port: number) => some.filter((one) => one.ports.includes(port))
  const wanted = ports === null ? nearest(services) : ports.flatMap((port) => nearest(having(services, port)))
  const groups = new Set(wanted.map(groupOf))
  const candidates = services
    .filter((one) => groups.has(groupOf(one)))
    .sort((a, b) => rank(a) - rank(b) || newest(a, b))

  let real: string[] | null = null
  // A project can have hundreds of tasks, and most containers see no folder at all.
  const inProject = () => {
    real ??= folders.filter((of) => of.project === project).map(({ path }) => realAsFar(path))
    return real
  }
  const holder = new Map(all.filter(runs).flatMap((one) => one.ports.map((port) => [port, one] as const)))
  const none = ports?.filter((port) => having(reached, port).length === 0) ?? []
  const choice: Choice = { start: [], running: candidates.filter(runs), taken: [], left: [], code: [], none }
  // For the port of a service nobody has to hear of them.
  if (ports === null)
    choice.code = reached.filter((one) => code.has(one) && (rank(one) < 2 || groups.has(groupOf(one))))
  const add = (one: ServiceContainer, above: ReadonlySet<string>): void => {
    if (runs(one) || choice.start.includes(one) || choice.left.some(({ id }) => id === one.id) || above.has(one.id))
      return
    const why = reachOf(one, inProject)
    if (why !== null) {
      choice.left.push({ ...one, why })
      return
    }
    const port = one.ports.find((each) => holder.has(each))
    const by = port === undefined ? undefined : holder.get(port)
    if (port !== undefined && by) {
      choice.taken.push({ ...one, port, by: by.name, ofProject: placeOf(by).length > 0 })
      return
    }
    const next = new Set([...above, one.id])
    for (const service of one.needs) {
      const needed = neededBy(one, service)
      if (needed && !code.has(needed)) add(needed, next)
    }
    choice.start.push(one)
    for (const each of one.ports) holder.set(each, one)
  }
  for (const one of candidates) add(one, new Set())
  // A copy of a service whose place another one of the project has already is none that is missing.
  choice.taken = choice.taken.filter(({ ofProject }) => !ofProject)
  return choice
}
