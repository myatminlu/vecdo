import { PROJECT_LABEL, TASK_LABEL } from './docker-rules.ts'
import { COMPOSE_FOLDER, folderOf } from './local-look.ts'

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
}

/** What `docker inspect` is asked for: never the settings of what runs inside, where passwords are. */
export const CONTAINER_FIELDS = `[${['.Id', '.Name', '.State', '.HostConfig', '.Config.Labels']
  .map((field) => `{{json ${field}}}`)
  .join(',')}]`

type Labels = Record<string, string> | null | undefined
type Fields = [
  id: string,
  name: string,
  state: { Status?: string; ExitCode?: number; FinishedAt?: string; Health?: { Status?: string } | null } | null,
  host: { PortBindings?: Record<string, { HostPort?: string }[] | null> | null; Annotations?: Labels } | null,
  labels: Labels,
]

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
    const [id, name, state, host, labels] = fields
    if (!/^[0-9a-f]{64}$/.test(id)) return []
    const of = (label: string) => labels?.[`com.docker.compose.${label}`] || null
    const [project, service] = [of('project'), of('service')]
    const published = Object.entries(host?.PortBindings ?? {})
      .filter(([inside]) => !inside.endsWith('/udp'))
      .flatMap(([, to]) => (to ?? []).map(({ HostPort }) => Number(HostPort)))
    return [
      {
        ...{ id, name: name.replace(/^\//, ''), status: state?.Status ?? '', exitCode: state?.ExitCode ?? 0 },
        health: HEALTH.find((one) => one === state?.Health?.Status) ?? null,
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
    folder,
    folders.map(({ path }) => path),
  )
  return folders.filter(({ path }) => path === inside)
}

/** The projects that these containers are of. */
export const projectsOf = (all: readonly ServiceContainer[], folders: readonly ProjectFolder[]): Set<string> =>
  new Set(all.flatMap((one) => placesOf(one, folders)).map(({ project }) => project))

const RUNS = new Set(['running', 'restarting', 'paused'])
export const runs = ({ status }: Pick<ServiceContainer, 'status'>): boolean => RUNS.has(status)

/** For whom services are looked for: a task, or a project as a whole. `ports`: the ones that a check could not reach. */
export interface Wanted {
  project: string
  task: string | null
  ports: readonly number[] | null
}

export interface Choice {
  /** Those to start, in this order: what others need comes first. */
  start: ServiceContainer[]
  /** The services of the project that run already. */
  running: ServiceContainer[]
  /** What does not start, because another container has a port of it, which Vecdo leaves alone. */
  taken: { name: string; port: number; by: string; ofProject: boolean }[]
}

/**
 * What to start for a project: its services, which are the containers that something on this computer reaches by a port,
 * with those that they need. Where some ports are wanted, only the groups of compose that have them. Those of the task
 * itself come first and those of the user's own folder with them; the ones of another task only when there are no others,
 * and then the group that ran last, because the worktrees of a project often share one.
 */
export function choose(
  all: readonly ServiceContainer[],
  folders: readonly ProjectFolder[],
  { project, task, ports }: Wanted,
): Choice {
  const places = new Map(all.map((one) => [one.id, placesOf(one, folders).filter((of) => of.project === project)]))
  const placeOf = (one: ServiceContainer) => places.get(one.id) ?? []
  const rank = (one: ServiceContainer) => {
    const of = placeOf(one)
    return of.some((place) => place.task !== null && place.task === task) ? 0 : of.some((p) => p.task === null) ? 1 : 2
  }
  const groupOf = ({ id, compose, folder }: ServiceContainer) => (compose ? `${compose.project}\0${folder}` : id)
  const own = all.filter((one) => placeOf(one).length > 0 && !one.once)
  const services = own.filter((one) => one.ports.length > 0)
  const wanted = ports === null ? services : services.filter((one) => one.ports.some((port) => ports.includes(port)))
  const newest = (a: ServiceContainer, b: ServiceContainer) => b.finishedAt - a.finishedAt
  const near = wanted.filter((one) => rank(one) < 2)
  const [last] = wanted
    .filter((one) => rank(one) === 2)
    .sort((a, b) => Number(runs(b)) - Number(runs(a)) || newest(a, b))
  const groups = new Set((near.length > 0 ? near : last ? [last] : []).map(groupOf))
  const candidates = services
    .filter((one) => groups.has(groupOf(one)))
    .sort((a, b) => rank(a) - rank(b) || newest(a, b))

  const holder = new Map(all.filter(runs).flatMap((one) => one.ports.map((port) => [port, one] as const)))
  const choice: Choice = { start: [], running: candidates.filter(runs), taken: [] }
  const add = (one: ServiceContainer, above: ReadonlySet<string>): void => {
    if (runs(one) || choice.start.includes(one) || above.has(one.id)) return
    const port = one.ports.find((each) => holder.has(each))
    const by = port === undefined ? undefined : holder.get(port)
    if (port !== undefined && by) {
      choice.taken.push({ name: one.name, port, by: by.name, ofProject: placeOf(by).length > 0 })
      return
    }
    const next = new Set([...above, one.id])
    for (const service of one.needs) {
      const needed = own.find((other) => other.compose?.service === service && groupOf(other) === groupOf(one))
      if (needed) add(needed, next)
    }
    choice.start.push(one)
    for (const each of one.ports) holder.set(each, one)
  }
  for (const one of candidates) add(one, new Set())
  // A copy of a service whose place another one of the project has already is none that is missing.
  choice.taken = choice.taken.filter(({ ofProject }) => !ofProject)
  return choice
}
