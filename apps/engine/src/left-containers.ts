import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type ComputerEyes, canAskDocker } from './computer-look.ts'
import type { DockerFilter } from './docker-filter.ts'
import { PROJECT_LABEL } from './docker-rules.ts'
import { type Ends, type Found, type Left, NOTHING } from './left-programs.ts'
import { isInMemory, isTunnel, type Named, type Stays } from './left-rules.ts'
import { isKnownInside } from './missing-service.ts'
import { isKept, KEEP_MARK } from './program-marks.ts'

// The containers that tasks left running, as left-behind.ts hears of them. They only end: none is removed, and no volume.
//
// - Whose one is, the filter of Docker wrote on it when a task made it (docker-rules.ts), which nobody can change later.
//   But the user may start it again themselves, so Vecdo notes each run that a task started through the filter, and only
//   that one is of a task. One that Vecdo started for a check is not: `project-services.ts` looks after that.
// - Containers in a network of their own belong together, like a server and its database. All of them end, or none.
// - Docker is asked only where that surely does not wake it.

/** A run of a container that a task started. */
interface Run {
  task: string
  startedAt: string
}

/** A container that runs, as Docker says it. */
interface Info {
  id: string
  name: string
  image: string
  startedAt: string
  /** The project whose task made it. */
  project: string | null
  /** The ports of this computer that lead into it. */
  ports: number[]
  /** By the port in it at which everybody knows one: a database, or something else that has data for others. */
  isBase: boolean
  /** A command runs in it, like a shell. */
  entered: boolean
  /** Its data is only in the memory. Some write it down when they are asked to end, like the emulators of Firebase. */
  inMemory: boolean
  /** What is in it goes as soon as it ends: Docker removes it then with its own volumes, or its data is in the memory. */
  loses: boolean
  /** An agent was told to keep it, by what it got in its environment (`VECDO_KEEP=1`). Nothing else of that is kept here. */
  kept: boolean
}

interface Listed {
  Id: string
  HostConfig?: { NetworkMode?: string } | null
  NetworkSettings?: { Networks?: Record<string, unknown> | null } | null
}

interface Inspected {
  Id?: string
  Name?: string
  State?: { Status?: string; StartedAt?: string } | null
  HostConfig?: {
    Annotations?: Record<string, string> | null
    AutoRemove?: boolean
    Tmpfs?: Record<string, string> | null
  } | null
  Mounts?: { Type?: string; Destination?: string }[] | null
  Config?: { Image?: string; ExposedPorts?: Record<string, unknown> | null; Env?: string[] | null } | null
  NetworkSettings?: { Ports?: Record<string, { HostPort?: string }[] | null> | null } | null
  ExecIDs?: string[] | null
}

const ID = /^[0-9a-f]{64}$/
/** The networks that all containers of a computer share, by which none belongs to another. */
const FOR_ALL = new Set(['bridge', 'host', 'none'])
/** Where a container has files in the memory that it makes anew each time. */
const FOR_A_WHILE = /^\/(?:tmp|run|dev\/shm|var\/(?:tmp|run|cache|log))(?:\/|$)/
/** How long one gets to end, like a database that still writes, and while somebody waits for it. */
const ENDS_S = 60
const SOON_S = 10
/** How much longer Docker gets to say that it has. */
const SAYS_MS = 15_000
const MOST_PORTS = 4

/** What Docker says of a container that runs, `null` for one that does not. */
function infoOf(said: Inspected | null): Info | null {
  const { Id = '', Name = '', State, HostConfig, Config, NetworkSettings } = said ?? {}
  if (!said || !ID.test(Id) || State?.Status !== 'running' || !State.StartedAt) return null
  const published = Object.values(NetworkSettings?.Ports ?? {}).flatMap((to) => to ?? [])
  const mounts = (said.Mounts ?? []).flatMap(({ Type, Destination }) => (Type === 'tmpfs' ? [Destination ?? ''] : []))
  const held = [...mounts, ...Object.keys(HostConfig?.Tmpfs ?? {})].some((path) => !FOR_A_WHILE.test(path))
  // As "5432/tcp".
  const inside = Object.keys(Config?.ExposedPorts ?? {})
  const inMemory = held || isInMemory(inside.map((port) => Number.parseInt(port, 10)))
  const isKeep = (one: string) => one.startsWith(`${KEEP_MARK}=`) && isKept(one.slice(KEEP_MARK.length + 1))
  return {
    ...{ id: Id, name: Name.replace(/^\//, ''), image: Config?.Image ?? '', startedAt: State.StartedAt },
    project: HostConfig?.Annotations?.[PROJECT_LABEL] ?? null,
    ports: [...new Set(published.map(({ HostPort }) => Number(HostPort)))].filter((port) => port > 0),
    isBase: isKnownInside(inside),
    entered: (said.ExecIDs ?? []).length > 0,
    inMemory,
    loses: HostConfig?.AutoRemove === true || inMemory,
    kept: (Config?.Env ?? []).some(isKeep),
  }
}

/** The containers that belong together: those in a network of their own, and those that share the network of another. */
export function groupsOf(listed: readonly Listed[]): string[][] {
  const groups = new Map<string, Set<string>>(listed.map(({ Id }) => [Id, new Set([Id])]))
  const join = (one: string, other: string) => {
    const [all, more] = [groups.get(one), groups.get(other)]
    if (!all || !more || all === more) return
    for (const id of more) {
      all.add(id)
      groups.set(id, all)
    }
  }
  const first = new Map<string, string>()
  for (const { Id, HostConfig, NetworkSettings } of listed) {
    const [, other = ''] = /^container:(.+)$/.exec(HostConfig?.NetworkMode ?? '') ?? []
    join(Id, other)
    for (const network of Object.keys(NetworkSettings?.Networks ?? {})) {
      if (FOR_ALL.has(network)) continue
      join(first.get(network) ?? Id, Id)
      first.set(network, first.get(network) ?? Id)
    }
  }
  return [...new Set(groups.values())].map((all) => [...all])
}

export class LeftContainers {
  readonly #docker: Pick<DockerFilter, 'ask' | 'onStarted'>
  /** Where the runs are noted, each in a file with the id of its container. Nothing in a guard writes there. */
  readonly #folder: string
  readonly #computer: Pick<ComputerEyes, 'system' | 'programs' | 'containers'>
  readonly #used: (ports: number[]) => Promise<boolean | null>
  readonly #chatOf: (task: string) => string | null

  constructor(parts: {
    docker: Pick<DockerFilter, 'ask' | 'onStarted'>
    folder: string
    computer: Pick<ComputerEyes, 'system' | 'programs' | 'containers'>
    /** Whether a docker command runs, or somebody is connected to one of these ports. `null`: nobody can tell. */
    used: (ports: number[]) => Promise<boolean | null>
    /** The chat in which it is told what became of the containers of a task. */
    chatOf: (task: string) => string | null
  }) {
    this.#docker = parts.docker
    this.#folder = parts.folder
    this.#computer = parts.computer
    this.#used = parts.used
    this.#chatOf = parts.chatOf
    this.#docker.onStarted(({ workspaceId, projectId }, container, again) =>
      this.#note(workspaceId, projectId, container, again).catch((error) =>
        console.error(`Which container task ${workspaceId} started could not be noted`, error),
      ),
    )
  }

  /**
   * Notes a run that a task started, of a container that a task of its project made. What was only started again (`again`)
   * may have been running for the user before, so it counts only where a task had started it then too.
   */
  async #note(task: string, project: string, container: string, again: boolean): Promise<void> {
    const is = await this.#inspect(container)
    if (is?.project !== project || (again && !this.#runs().has(is.id))) return
    mkdirSync(this.#folder, { recursive: true, mode: 0o700 })
    writeFileSync(join(this.#folder, is.id), JSON.stringify({ task, startedAt: is.startedAt } satisfies Run))
  }

  #runs(): Map<string, Run> {
    const read = (id: string): [string, Run][] => {
      try {
        const { task, startedAt } = JSON.parse(readFileSync(join(this.#folder, id), 'utf8')) as Partial<Run>
        return task && startedAt ? [[id, { task, startedAt }]] : []
      } catch {
        return [] // the half of one, of an engine that ended meanwhile
      }
    }
    try {
      return new Map(
        readdirSync(this.#folder)
          .filter((id) => ID.test(id))
          .flatMap(read),
      )
    } catch {
      return new Map() // no task has started one yet
    }
  }

  async #inspect(container: string): Promise<Info | null> {
    const { status, json, said } = await this.#docker.ask('GET', `/containers/${encodeURIComponent(container)}/json`)
    if (status !== 200 && status !== 404) throw new Error(said)
    return infoOf(status === 200 ? (json as Inspected) : null)
  }

  async look(): Promise<Found | null> {
    const runs = this.#runs()
    if (runs.size === 0) return NOTHING
    const programs = await this.#computer.programs()
    const asks = programs && canAskDocker(programs.all, this.#computer.system)
    // Nothing runs that a container could be in.
    if (asks === false) return NOTHING
    if (!asks) return null
    const { status, json } = await this.#docker.ask('GET', '/containers/json')
    if (status !== 200) return null
    const listed = (json as Listed[]).filter(({ Id }) => ID.test(Id))
    const there = new Set(listed.map(({ Id }) => Id))
    const of = new Map<string, Info>()
    for (const [id, { startedAt }] of runs) {
      const is = there.has(id) ? await this.#inspect(id) : null
      if (is?.startedAt === startedAt) of.set(id, is)
      // It ended, or somebody else started it since.
      else rmSync(join(this.#folder, id), { force: true })
    }
    const groups = groupsOf(listed).filter((ids) => ids.some((id) => of.has(id)))
    if (groups.length === 0) return NOTHING
    const cores = new Map((await this.#computer.containers())?.map((one) => [one.name, one.cores]))
    const left = groups.map((ids) => this.#leftOf(ids, of, runs, cores))
    return { left: await Promise.all(left), apps: new Set() }
  }

  async #leftOf(
    ids: readonly string[],
    of: ReadonlyMap<string, Info>,
    runs: ReadonlyMap<string, Run>,
    cores: ReadonlyMap<string, number | null>,
  ): Promise<Left> {
    const all = ids.flatMap((id) => of.get(id) ?? [])
    const [first] = all as [Info, ...Info[]]
    const ports = all.flatMap((one) => one.ports)
    const busy = all.map(({ name }) => cores.get(name) ?? null)
    // A list of what speaks against it, the first counts.
    const against: [boolean, Stays][] = [
      // One of somebody else is in the same network, or one of a task of another project.
      [all.length < ids.length || all.some(({ project }) => project !== first.project), 'foreign'],
      [all.some(({ kept }) => kept), 'kept'],
      [all.some(({ entered }) => entered), 'terminal'],
      [all.some(({ loses }) => loses), 'data'],
      [busy.includes(null), 'unknown'],
      // By no port of this computer, so nobody sees who reaches it in another way, like by its address.
      [ports.length === 0, 'job'],
    ]
    const why = (but: readonly Stays[] = []) => against.find(([is, stays]) => is && !but.includes(stays))?.[1] ?? null
    const isUsed = (await this.#used(ports)) !== false
    return {
      ...{ key: `container ${first.id}`, startedAt: Math.max(...all.map((one) => Date.parse(one.startedAt))) },
      ...{ chatId: this.#chatOf(runs.get(first.id)?.task ?? '') ?? '', named: all.map(namedOf), folder: null },
      // The user who ends it by hand knows that it was to be kept, and need not know how busy it is.
      ...{ ports, words: [], stays: why(), byHand: why(['kept', 'unknown']) },
      ...{ isBase: all.some((one) => one.isBase), asks: all.some((one) => !one.isBase && one.ports.length > 0) },
      mayWork: false,
      ...{ shared: all.some(({ image }) => isTunnel(image.replace(/^.*\/|[:@].*$/g, ''))), ofProject: true },
      cores: busy.reduce<number>((sum, one) => sum + (one ?? 0), 0),
      ...{ ids: new Set<number>(), users: new Set(isUsed ? [0] : []) },
      end: (may, how) => this.#end(all, ports, may, how),
    }
  }

  /**
   * Ends the containers of a group, each once it is still the run that was looked at, and only for the user themselves
   * also while somebody is connected to it. A database goes after what asks it, and not where that did not end. Neither it
   * nor what has its data in the memory ends by force: Docker waits for it then, however long it writes. What Docker
   * removes once it ends, it ends as any other, because that is gone either way.
   */
  async #end(
    all: readonly Info[],
    ports: number[],
    may: () => boolean,
    { soon = false, byHand = false }: Ends = {},
  ): Promise<boolean | null> {
    const now = await Promise.all(all.map(({ id }) => this.#inspect(id))).catch(() => null)
    if (!now || now.some((one, n) => one?.startedAt !== all[n]?.startedAt || one?.entered)) return null
    if ((!byHand && (await this.#used(ports)) !== false) || !may()) return null
    const seconds = soon ? SOON_S : ENDS_S
    const stop = async ({ id, isBase, inMemory }: Info) => {
      const path = `/containers/${id}/stop?t=${isBase || inMemory ? -1 : seconds}`
      // Nobody knows what became of one of which Docker says nothing.
      const said = await this.#docker.ask('POST', path, seconds * 1_000 + SAYS_MS).catch(() => null)
      return said !== null && (said.status < 300 || said.status === 304 || said.status === 404)
    }
    for (const isBase of [false, true]) {
      const ended = await Promise.all(all.filter((one) => one.isBase === isBase).map(stop))
      if (!ended.every(Boolean)) return false
    }
    return true
  }
}

/** Of a name that an agent chose only what is a plain word is told, because it stands among the words of Vecdo. */
const namedOf = ({ name, ports }: Info): Named => ({
  name: /^[\w.-]{1,40}$/.test(name) ? `the container ${name}` : 'a container',
  ports: ports.slice(0, MOST_PORTS),
})
