import { setTimeout as sleep } from 'node:timers/promises'
import {
  type ComputerApp,
  type ComputerLeft,
  type ComputerLook,
  type ComputerMoment,
  type ComputerNow,
  type ComputerSimulator,
  type ComputerTask,
  type ComputerUse,
  isMachine,
  type LeftProgram,
  leftInTwo,
  percentOf,
  RequestError,
  SAME_START_MS,
  type Workspace,
} from '@vecdo/protocol'
import {
  type AppleSimulator,
  type ComputerEyes,
  type Container,
  canAskDocker,
  EMULATOR,
  machineOf,
  type Programs,
  type Running,
  SIMULATOR,
  VIRTUAL,
} from './computer-look.ts'
import { isWindows, realPath } from './platform.ts'
import type { Store } from './store.ts'
import { inLine } from './vecdo-bot-lines.ts'

// How this computer is and what uses it, for the board of Vecdo Bot, its tab Computer and its tool `look_at_computer`,
// as the owner asked on 2026-12-23. The engine looks only when somebody asks, or while an agent, a check or a heavy
// command waits to begin (`roomIn`, `besideIn`), and says what it saw a moment ago again, so that several windows cost no
// more than one. It only reads: nothing here ends a program or changes one, also not what a finished task left behind,
// which `left-behind.ts` looks after. Whose a program is, it takes from the folder that the program works in, and of what
// was left first from what `left-behind.ts` has proven, never from what an agent says.

/** What was seen this recently is said again. */
const NOW_FRESH_MS = 2_000
const LOOK_FRESH_MS = 5_000
/** How busy something is, is what it did between two looks: at least this far apart, and at most so far. */
const GAP_MS = 1_000
const GAP_MOST_MS = 45_000
/** Whether the internet is there is asked this often at most. */
const ONLINE_MS = 30_000
/** What tasks left running is not waited for longer, like while Docker does not answer. */
const OWN_MS = 10_000
/** What was measured is kept this long, for the charts of the tab Computer. Nothing is measured for them alone. */
const KEPT_MS = 10 * 60_000
/** How far up the programs that started a program are followed. */
const FAR = 40
/** How many are named: those that use the processors the most and those that use the memory the most, so many of each. */
const MOST_TASKS = 25
const MOST_APPS = 14
const MOST_NAMES = 6
const MOST_PORTS = 8
/** What still ends by itself after a turn, or began just now, is not left behind. */
const SETTLES_MS = 60_000
/** What went to the disk and nobody needs again: 2.2 GB lay there for hours on 2027-01-02, with 20 GB of memory free. */
const FORGOTTEN = 2.5 * 2 ** 30

/** A task as far as the computer goes: whose folders they are, and whether somebody still works there. */
export interface TaskHere {
  workspace: Pick<Workspace, 'id' | 'name' | 'path'> & { repositories: { path: string }[] }
  project: string
  /** An agent works there, waits or is paused, or did until a moment ago. */
  works: boolean
}

/** What the user can stop of what tasks left running, by the task that surely started it (left-behind.ts). */
type Own = ReadonlyMap<string, readonly LeftProgram[]>

/** All that the system said of the programs, for `whoUses`. */
export interface Seen {
  /** Two looks at them, one after the other. `null`: only one came, which does not say how busy they are. */
  before: Programs | null
  now: Programs
  cores: number
  ports: Map<number, number[]> | null
  tasks: TaskHere[]
  /** `null`, or none: nobody can tell now, which is not that there is nothing. */
  own?: Own | null
  /** The id of the program of the engine. */
  engine: number
}

/** The task of something, as it is told. */
const told = (task: TaskHere | null | undefined): ComputerSimulator['task'] =>
  task ? { workspaceId: task.workspace.id, name: task.workspace.name } : null

/** A program with what it takes now, `null` for what is not known of any. */
interface Taking extends Running {
  cores: number | null
  ports: number[] | null
}

/** A name that somebody else chose: short, in one line, and without signs that turn the words beside it around. */
const plainly = (name: string, most: number) => inLine(name.replace(/[\p{Cc}\p{Bidi_Control}]/gu, ' '), most)

/** What a program is called: the name of its file, or the first word of what it calls itself. */
export function nameOf(file: string): string {
  if (EMULATOR.test(file)) return 'Android emulator'
  if (VIRTUAL.test(file)) return 'virtual machine'
  const plain = file.startsWith('/')
    ? file.replace(/^.*\//s, '').replace(/\.app$/, '')
    : // "-zsh" is a shell of a sign-in, "(git)" one that is just ending, and "postgres:" says after it what it does.
      (/^[-(]?([^\s):]+)/.exec(file)?.[1] ?? '')
  return plainly(plain, 40) || 'a program'
}

/** The app that a file belongs to, the outermost: "Google Chrome" also for its helpers. */
const appIn = (file: string) => /\/([^/]+)\.app(?:\/|$)/.exec(file)?.[1]

/**
 * How many processors each program kept busy between two looks, with the programs that it started and that ended
 * meanwhile: what those had used already at the first look is in the sum of the one that started them, and is taken off.
 * `null`: no time went by between them, like when the clock was set back, and so nobody can tell.
 */
export function busyBetween(before: Programs, now: Programs, cores: number): Map<number, number> | null {
  const seconds = (now.at - before.at) / 1000
  if (seconds <= 0) return null
  const [was, is] = [before, now].map(({ all }) => new Map(all.map((one) => [one.id, one]))) as [ById, ById]
  const isSame = (one: Running, later: Running | undefined): later is Running =>
    later !== undefined && Math.abs(one.started - later.started) <= SAME_START_MS
  const done = new Map<number, number>()
  for (const one of before.all) {
    if (isSame(one, is.get(one.id))) continue
    let up = was.get(one.parent)
    for (let steps = 0; up && steps < FAR && !isSame(up, is.get(up.id)); steps++) up = was.get(up.parent)
    if (up) done.set(up.id, (done.get(up.id) ?? 0) + one.used + (one.ended ?? 0))
  }
  return new Map(
    now.all.map((one) => {
      const first = was.get(one.id)
      let used = 0
      if (first && isSame(first, one)) {
        const known = one.ended !== null && first.ended !== null
        const ended = known ? Number(one.ended) - Number(first.ended) - (done.get(one.id) ?? 0) : 0
        used = one.used - first.used + Math.max(0, ended)
        // One that began since used all of it in between. An older one that the first look did not see says nothing yet.
      } else if (one.started >= before.at - SAME_START_MS) used = one.used + (one.ended ?? 0)
      return [one.id, Math.min(cores, Math.max(0, used / seconds))]
    }),
  )
}

type ById = Map<number, Running>

/** Who uses the computer: the programs of tasks by task, the others by app. */
export function whoUses({ before, now, cores, ports, tasks, own = null, engine }: Seen): {
  tasks: ComputerTask[] | null
  apps: ComputerApp[]
  /** The memory of all of them, also of those that are not named. */
  holds: NonNullable<ComputerLook['holds']>
  left: ComputerLeft[] | null
  emulators: ComputerSimulator[]
  /** How many simulators of Apple run. */
  apples: number
  /** What the machine takes in which containers run, `null` where nobody can tell which one that is. */
  machine: number | null
} {
  const busy = before && busyBetween(before, now, cores)
  const all = now.all.map((one): Taking => {
    return { ...one, cores: busy && (busy.get(one.id) ?? 0), ports: ports && (ports.get(one.id) ?? []) }
  })
  const byId = new Map(all.map((one) => [one.id, one]))
  /** A program and those that started it, the nearest first. */
  const chainOf = (one: Taking): Taking[] => {
    const chain: Taking[] = []
    for (let up: Taking | undefined = one; up && chain.length < FAR && !chain.includes(up); up = byId.get(up.parent))
      chain.push(up)
    return chain
  }
  const [taskAt, leftBy] = [tasksByFolder(tasks), tasksByLeft(tasks, own)]
  const taskOf = (chain: Taking[]): TaskHere | null => {
    // Who surely started it counts first, also where it works in a temporary folder or in that of another task.
    for (const one of chain) {
      const task = leftBy(one)
      if (task) return task
    }
    for (const { folder } of chain) {
      const task = folder && taskAt(folder)
      if (task) return task
    }
    return null
  }

  const machine = machineOf(now.all)
  const ofDocker = new Set(machine.filter(({ file }) => VIRTUAL.test(file)).map(({ id }) => id))
  const appOf = (one: Taking, chain: Taking[]): string => {
    // Its machine is a program of macOS, which does not say whose it is.
    if (ofDocker.has(one.id)) return 'Docker'
    // Everything in a simulator is an app of its own there.
    if (chain.some(({ file }) => SIMULATOR.test(file))) return 'Simulator'
    for (const { file } of chain) {
      const app = appIn(file)
      if (app) return plainly(app, 60)
    }
    return nameOf(one.file)
  }

  const inTasks = new Map<TaskHere, Taking[]>()
  const inApps = new Map<string, Taking[]>()
  const leftIn = new Map<TaskHere, Taking[]>()
  const emulators: ComputerSimulator[] = []
  for (const one of all) {
    const chain = chainOf(one)
    const task = taskOf(chain)
    if (EMULATOR.test(one.file))
      emulators.push({ device: 'Android', name: '', system: null, memory: one.memory, task: told(task) })
    if (!task) {
      add(inApps, appOf(one, chain), one)
      continue
    }
    add(inTasks, task, one)
    // The first above it that is not of the task: the engine, a terminal of the user, or nothing that still runs.
    const starter = chain.find((_, n) => taskOf(chain.slice(n)) !== task)
    const alone = !starter || starter.id === 1 || /(^|\/)systemd$/.test(starter.file)
    if (alone && one.id !== engine && !task.works && now.at - one.started >= SETTLES_MS) add(leftIn, task, one)
  }
  const ownOf = ({ workspace }: TaskHere) => own?.get(workspace.id) ?? []
  const beganAt = ({ id = '' }: LeftProgram) => leftInTwo(id)[1]
  // A container or a simulator is none of these programs, so a task that left nothing else would have no row.
  for (const task of tasks) {
    const isLeft = ownOf(task).some((one) => isMachine(one) && now.at - beganAt(one) >= SETTLES_MS)
    if (isLeft && !task.works && !leftIn.has(task)) leftIn.set(task, [])
  }

  const rowOf = ({ workspace: { id, name }, project }: TaskHere) => ({ workspaceId: id, name, project })
  const leftOf = ([task, group]: [TaskHere, Taking[]]): ComputerLeft => {
    const its = [...ownOf(task)]
    const since = Math.round(Math.min(...group.map(({ started }) => started), ...its.map(beganAt)))
    return { ...rowOf(task), ...useOf(group), since, ...(own ? { own: its } : {}) }
  }
  return {
    tasks: now.placed
      ? most(
          [...inTasks].map(([task, group]) => ({ ...rowOf(task), ...useOf(group) })),
          MOST_TASKS,
        )
      : null,
    apps: most(
      [...inApps].map(([name, group]) => ({ name, ...useOf(group) })),
      MOST_APPS,
    ),
    holds: {
      tasks: now.placed ? memoryOf([...inTasks.values()].flat()) : null,
      others: memoryOf([...inApps.values()].flat()),
    },
    // Windows says no folder of a program, so what an ended agent left there is not known.
    left: now.placed && !isWindows ? [...leftIn].map(leftOf).toSorted((a, b) => a.since - b.since) : null,
    emulators,
    apples: all.filter(({ file }) => SIMULATOR.test(file)).length,
    machine: machine.length > 0 ? memoryOf(machine) : null,
  }
}

const memoryOf = (of: Running[]) => of.reduce((all, { memory }) => all + memory, 0)
const coresOf = (of: Taking[]) =>
  of.some(({ cores }) => cores === null) ? null : of.reduce((all, { cores }) => all + (cores ?? 0), 0)
const portsOf = (of: Taking[]) =>
  of.some(({ ports }) => ports === null) ? null : of.flatMap(({ ports }) => ports ?? [])

function add<K, V>(groups: Map<K, V[]>, key: K, one: V): void {
  const group = groups.get(key)
  if (group) group.push(one)
  else groups.set(key, [one])
}

/** Finds the task that a folder is in: the innermost, because the folder of one can be in that of another. */
function tasksByFolder(tasks: TaskHere[]): (folder: string) => TaskHere | null {
  const key = (path: string) => (isWindows ? path.toLowerCase() : path).replace(/[\\/]+$/, '')
  const known = new Map<string, TaskHere>()
  for (const task of tasks) {
    for (const path of [task.workspace.path, ...task.workspace.repositories.map((other) => other.path)]) {
      known.set(key(path), task)
      // The system names a folder without the links in its path. One that is gone has no other name.
      try {
        known.set(key(realPath(path)), task)
      } catch {}
    }
  }
  return (folder) => {
    for (let at = key(folder); at !== ''; at = at.slice(0, Math.max(0, at.search(/[\\/][^\\/]*$/)))) {
      const task = known.get(at)
      if (task) return task
    }
    return null
  }
}

/** Finds the task that left a program running, by its number and the moment when it began. */
function tasksByLeft(tasks: TaskHere[], own: Own | null): (one: Running) => TaskHere | null {
  const known = new Map<string, { task: TaskHere; began: number }>()
  for (const task of tasks) {
    for (const { id = '' } of own?.get(task.workspace.id) ?? []) {
      const [key, began] = leftInTwo(id)
      known.set(key, { task, began })
    }
  }
  if (known.size === 0) return () => null
  return ({ id, started }) => {
    const is = known.get(`program ${id}`)
    return is && Math.abs(is.began - started) <= SAME_START_MS ? is.task : null
  }
}

/** What some programs take together. */
function useOf(group: Taking[]): ComputerUse {
  const named = new Map<string, Taking[]>()
  for (const one of group) add(named, nameOf(one.file), one)
  const [cores, memory, ports] = [coresOf(group), memoryOf(group), portsOf(group)]
  /** Its share of what they take, of the processors and of the memory alike. */
  const share = (of: Taking[]) => (coresOf(of) ?? 0) / (cores || 1) + memoryOf(of) / (memory || 1)
  return {
    programs: [...named]
      .toSorted(([, a], [, b]) => share(b) - share(a))
      .slice(0, MOST_NAMES)
      .map(([name, of]) => ({ name, count: of.length })),
    count: group.length,
    cores: cores && Math.round(cores * 100) / 100,
    memory: Math.round(memory),
    ports: ports && [...new Set(ports)].sort((a, b) => a - b).slice(0, MOST_PORTS),
  }
}

/** Those that use the processors the most and those that use the memory the most, the busiest first. */
function most<T extends ComputerUse>(rows: T[], each: number): T[] {
  const byCores = rows.toSorted((a, b) => (b.cores ?? 0) - (a.cores ?? 0) || b.memory - a.memory)
  const byMemory = rows.toSorted((a, b) => b.memory - a.memory)
  const kept = new Set([...byCores.slice(0, each), ...byMemory.slice(0, each)])
  return byCores.filter((row) => kept.has(row))
}

/**
 * Whether so much more fits into the memory. What lies on the disk instead counts as well, because it has to come back
 * when somebody needs it, but for what everybody has forgotten there. What a system does not say holds nothing back.
 */
export function hasMemoryFor(bytes: number, { total, used, swapped }: ComputerNow['memory']): boolean {
  return used === null || used + Math.max(0, (swapped ?? 0) - FORGOTTEN) + bytes <= total
}

export class Computer {
  readonly #eyes: ComputerEyes | null
  readonly #store: Pick<Store, 'listProjects' | 'listWorkspaces' | 'listChats'>
  /** Vecdo's own folder, whose disk counts. */
  readonly #folder: string
  readonly #online: () => Promise<boolean>
  readonly #own: () => Promise<Own>
  readonly #ownMs: number
  readonly #gapMs: number
  readonly #clock: () => number
  /** What the processors and the programs had done at the last look. */
  #worked: (ReturnType<ComputerEyes['worked']> & { at: number }) | null = null
  #ran: Programs | null = null
  #last: ComputerNow | null = null
  /** What was measured lately, the oldest first. */
  #history: ComputerMoment[] = []
  #lastLook: ComputerLook | null = null
  #measuring: Promise<ComputerNow> | null = null
  #looking: Promise<ComputerLook> | null = null
  #reached: { at: number; answer: Promise<boolean | null> } | null = null

  constructor(parts: {
    /** `null`: this engine does not look, like in most tests. */
    eyes: ComputerEyes | null
    store: Pick<Store, 'listProjects' | 'listWorkspaces' | 'listChats'>
    folder: string
    online: () => Promise<boolean>
    /** What the user can stop of what tasks left running, by their ids (left-behind.ts). */
    own?: (() => Promise<Own>) | undefined
    /** How long that is waited for, and how far apart two looks have to be. Shorter in tests. */
    ownMs?: number | undefined
    gapMs?: number | undefined
    now?: (() => number) | undefined
  }) {
    this.#eyes = parts.eyes
    this.#store = parts.store
    this.#folder = parts.folder
    this.#online = parts.online
    this.#own = parts.own ?? (async () => new Map())
    this.#ownMs = parts.ownMs ?? OWN_MS
    this.#gapMs = parts.gapMs ?? GAP_MS
    this.#clock = parts.now ?? Date.now
  }

  /** Whether it can look at all. */
  get looks(): boolean {
    return this.#eyes !== null
  }

  /** How it is now: how busy, how full and how hot. */
  async now(): Promise<ComputerNow> {
    const eyes = this.#use()
    if (this.#last && this.#isFresh(this.#last.at, NOW_FRESH_MS)) return this.#last
    this.#measuring ??= this.#measure(eyes).finally(() => {
      this.#measuring = null
    })
    return this.#measuring
  }

  /** All of it, with what uses it. */
  async look(): Promise<ComputerLook> {
    const eyes = this.#use()
    if (this.#lastLook && this.#isFresh(this.#lastLook.at, LOOK_FRESH_MS)) return this.#lastLook
    this.#looking ??= this.#lookAt(eyes).finally(() => {
      this.#looking = null
    })
    return this.#looking
  }

  /** How it was at the last look, `null` when that is longer ago. It measures nothing. */
  recent(withinMs: number): ComputerNow | null {
    return this.#last && this.#isFresh(this.#last.at, withinMs) ? this.#last : null
  }

  #use(): ComputerEyes {
    if (!this.#eyes) throw new RequestError('invalid', 'This engine does not look at its computer')
    return this.#eyes
  }

  /** Not when the clock was set back meanwhile either. */
  #isFresh(at: number, withinMs: number): boolean {
    const age = this.#clock() - at
    return age >= 0 && age < withinMs
  }

  /** Whether two looks are as far apart as it takes to say what was done in between. */
  #compares(before: number, now: number): boolean {
    return now - before >= this.#gapMs && now - before <= GAP_MOST_MS
  }

  async #measure(eyes: ComputerEyes): Promise<ComputerNow> {
    const [cpu, memory, disk, heat, graphics] = await Promise.all([
      this.#busy(eyes),
      eyes.memory(),
      eyes.disk(this.#folder),
      eyes.heat(),
      eyes.graphics(),
    ])
    const at = this.#clock()
    const { user } = cpu
    const moment = { at, user, system: cpu.busy - user, memory: memory.used, graphics }
    // What was measured before the clock was set back would stand in the time to come.
    const lately = this.#history.filter((one) => one.at < at && at - one.at <= KEPT_MS)
    this.#history = [...lately, moment]
    this.#last = { at, system: eyes.system, cpu, memory, disk, heat, graphics, history: this.#history }
    return this.#last
  }

  async #busy(eyes: ComputerEyes): Promise<ComputerNow['cpu'] & { user: number }> {
    const look = () => ({ ...eyes.worked(), at: this.#clock() })
    let before = this.#worked
    if (!before || !this.#compares(before.at, this.#clock())) {
      before = look()
      await sleep(this.#gapMs)
    }
    const after = look()
    this.#worked = after
    const total = after.total - before.total
    const percent = (of: number) => (total > 0 ? percentOf(of, total) : 0)
    const busy = percent(total - (after.idle - before.idle))
    const name = plainly(after.name, 60)
    return {
      ...{ cores: after.cores, busy, user: Math.min(busy, percent(after.user - before.user)), load: after.load },
      ...(name ? { name } : {}),
    }
  }

  async #lookAt(eyes: ComputerEyes): Promise<ComputerLook> {
    const started = performance.now()
    const first = eyes.programs()
    const twice = async (): Promise<Pick<Seen, 'before' | 'now'> | null> => {
      const now = await first
      if (!now) return null
      if (this.#ran && this.#compares(this.#ran.at, now.at)) return { before: this.#ran, now }
      await sleep(this.#gapMs)
      const later = await eyes.programs()
      return later ? { before: now, now: later } : { before: null, now }
    }
    /** What is asked only where the programs say that it runs already: `false` for nothing, and `null` for not known. */
    const where = async <T>(runs: (all: Running[]) => boolean | null, ask: () => Promise<T[] | null>) => {
      const seen = await first
      const some = seen && runs(seen.all)
      return some ? ask() : some === false ? [] : null
    }
    const own = Promise.race([this.#own(), sleep(this.#ownMs, null, { ref: false })]).catch(() => null)
    const [now, seen, ports, battery, online, left, simulators, containers] = await Promise.all([
      this.now(),
      twice(),
      eyes.ports(),
      eyes.battery(),
      this.#isOnline(),
      own,
      where(
        (all) => all.some(({ file }) => SIMULATOR.test(file)),
        () => eyes.simulators(),
      ),
      where(
        (all) => canAskDocker(all, eyes.system),
        () => eyes.containers(),
      ),
    ])
    this.#ran = seen?.now ?? null
    const { cores } = now.cpu
    const tasks = this.#tasks(now.at)
    const used = seen && whoUses({ ...seen, cores, ports, tasks, own: left, engine: process.pid })
    this.#lastLook = {
      ...now,
      ...{ tookMs: Math.round(performance.now() - started), upMs: Math.round(eyes.upMs()) },
      ...{ battery, online, graphics: now.graphics ?? null },
      ...{ tasks: used?.tasks ?? null, apps: used?.apps ?? null, holds: used?.holds ?? null, left: used?.left ?? null },
      simulators: used && [...applesOf(simulators ?? [], used), ...used.emulators],
      docker: {
        // On Linux containers run beside the other programs, without a machine of their own.
        memory: (eyes.system === 'linux' ? null : used?.machine) ?? inContainers(containers),
        containers: containers && withTasks(containers, tasks),
      },
    }
    return this.#lastLook
  }

  #isOnline(): Promise<boolean | null> {
    if (!this.#reached || !this.#isFresh(this.#reached.at, ONLINE_MS))
      this.#reached = { at: this.#clock(), answer: this.#online().catch(() => null) }
    return this.#reached.answer
  }

  /** All tasks, also those that were put away: a program that they left can still run in their folder. */
  #tasks(now: number): TaskHere[] {
    const projects = new Map(this.#store.listProjects().map(({ id, name }) => [id, name]))
    const works = new Set<string>()
    for (const { workspaceId, status, lastTurn } of this.#store.listChats()) {
      const open = status === 'running' || status === 'waiting' || status === 'paused'
      const endedAt = lastTurn?.endedAt ?? null
      if (open || (endedAt !== null && now - endedAt < SETTLES_MS)) works.add(workspaceId)
    }
    return this.#store.listWorkspaces().map((workspace) => ({
      workspace,
      ...{ project: projects.get(workspace.projectId) ?? '', works: works.has(workspace.id) },
    }))
  }
}

/** What the containers take together, `null` while Docker said it of none of them. */
function inContainers(containers: Container[] | null): number | null {
  const known = containers?.flatMap(({ memory }) => memory ?? []) ?? []
  return known.length > 0 || containers?.length === 0 ? known.reduce((all, one) => all + one, 0) : null
}

/** The containers with the task that made each: the one that the Docker filter wrote there, or by the folder of compose. */
function withTasks(containers: Container[], tasks: TaskHere[]): NonNullable<ComputerLook['docker']['containers']> {
  const taskAt = containers.some(({ folder }) => folder) ? tasksByFolder(tasks) : () => null
  return containers.map(({ name, cores, memory, task, folder }) => {
    const maker = tasks.find(({ workspace }) => workspace.id === task) ?? (folder ? taskAt(folder) : null)
    return { name: plainly(name, 60), cores, memory, task: told(maker) }
  })
}

/**
 * The simulators of Apple that run, with what they take: with several, what each of them takes is not known. Those that
 * `simctl` does not name are there too, like all of them when it did not answer, or one of a preview of Xcode.
 */
function applesOf(
  named: AppleSimulator[],
  { apples, apps }: Pick<ReturnType<typeof whoUses>, 'apples' | 'apps'>,
): ComputerSimulator[] {
  const all = [
    ...named.map(({ device, name, system }) => ({
      ...{ device: plainly(device, 30), name: plainly(name, 60), system: plainly(system, 30) },
    })),
    ...Array.from({ length: Math.max(0, apples - named.length) }, () => ({ device: 'Apple', name: '', system: null })),
  ]
  const takes = all.length === 1 ? apps.find(({ name }) => name === 'Simulator')?.memory : null
  return all.map((one) => ({ ...one, memory: takes ?? null, task: null }))
}
