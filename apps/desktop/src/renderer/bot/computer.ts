import {
  ageText,
  type ComputerLook,
  type ComputerNow,
  type ComputerTone,
  type ComputerUse,
  computerTones,
  diskText,
  memoryText,
  percentOf,
  programsText,
  simulatorText,
} from '@vecdo/protocol'

// How the computer is, in the words of the board of Vecdo Bot and of its tab Computer, as the owner chose on 2026-12-23
// (B1), without React, so that tests can check them.

/** A part of the computer: `word` is all of it in one line of the board, `value` and `note` stand under each other. */
export interface PartOfComputer {
  key: 'cpu' | 'memory' | 'disk' | 'heat'
  name: string
  word: string
  value: string
  note: string
  /** How full it is, `null` for what has no measure. */
  percent: number | null
  tone: ComputerTone
}

const HEAT = { normal: 'Normal', warm: 'Warm', high: 'High', critical: 'Critical' } as const
const joined = (parts: (string | null | false)[], by: string) => parts.filter(Boolean).join(by)

/** The parts that this system says something about. */
export function partsOf(now: ComputerNow): PartOfComputer[] {
  const { system, cpu, memory, disk, heat } = now
  const tones = computerTones(now)
  const busy = `${Math.round(cpu.busy)}%`
  const load = cpu.load === null ? null : `load ${Math.round(cpu.load)}`
  const [used, total] = [memoryText(memory.used), memoryText(memory.total)]
  // The same unit is said once: "42 of 48 GB".
  const one = (text: string) => text.replace(/ GB$/, '')
  const swapped = memory.swapped !== null && memory.swapped >= memory.total / 100 ? memoryText(memory.swapped) : null
  const parts: PartOfComputer[] = [
    {
      ...{ key: 'cpu', name: 'CPU', word: joined([busy, load], ' · '), value: busy },
      ...{ note: joined([load, `${cpu.cores} cores`], ' on '), percent: cpu.busy, tone: tones.cpu },
    },
    {
      ...{ key: 'memory', name: 'Memory', word: `${one(used)} of ${total}`, value: used },
      note: swapped ? `of ${one(total)} · swap ${swapped}` : `of ${total}`,
      ...{ percent: percentOf(memory.used, memory.total), tone: tones.memory },
    },
  ]
  if (disk) {
    const [free, full] = [diskText(disk.free), percentOf(disk.total - disk.free, disk.total)]
    // Rounded up it would be full while something fits on it still.
    const percent = Math.min(disk.free > 0 ? 99 : 100, Math.round(full))
    parts.push({
      ...{ key: 'disk', name: 'Disk', word: `${free} free`, value: free, note: `free · ${percent}% full` },
      ...{ percent: full, tone: tones.disk },
    })
  }
  if (heat) {
    const value = heat.celsius === null ? HEAT[heat.level] : `${heat.celsius} °C`
    const slower = system === 'macos' ? 'slowed down by macOS' : 'runs slower'
    const note = tones.heat ? slower : 'full speed'
    parts.push({ key: 'heat', name: 'Heat', word: value, value, note, percent: null, tone: tones.heat })
  }
  return parts
}

/** What else there is to know of it, in one quiet line. */
export function factsText({ battery, upMs, online, graphics }: ComputerLook): string {
  const left = battery && `${Math.round(battery.percent)}%`
  const line = joined(
    [
      battery && (battery.plugged ? `plugged in, battery ${left}` : `on battery, ${left} left`),
      `up ${ageText(upMs)}`,
      online === null ? null : online ? 'internet works' : 'no internet',
      graphics === null ? null : `graphics ${Math.round(graphics)}%`,
    ],
    ' · ',
  )
  return line.charAt(0).toUpperCase() + line.slice(1)
}

export type UseBy = 'cores' | 'memory'

/** A task or an app with what it takes. */
export interface UseRow {
  key: string
  name: string
  /** What runs in it, and the ports of its servers. */
  about: string
  cores: number
  memory: number
}

const portsText = (ports: number[]) =>
  ports.length === 0 ? null : `${ports.length === 1 ? 'port' : 'ports'} ${ports.join(', ')}`
const aboutOf = (use: ComputerUse, project: string | null = null) =>
  joined([project, programsText(use), portsText(use.ports)], ' · ')

/** The tasks whose programs use it. Each opens its task by its key. */
export const taskRows = ({ tasks }: ComputerLook): UseRow[] | null =>
  tasks?.map((task) => ({
    ...{ key: task.workspaceId, name: task.name, about: aboutOf(task, task.project) },
    ...{ cores: task.cores, memory: task.memory },
  })) ?? null

/** The apps of the user and the parts of the system. What runs in an app is told unless it is only the app itself. */
export const appRows = ({ apps }: ComputerLook): UseRow[] | null =>
  apps?.map((app) => {
    const [first, second] = app.programs
    const itself = first?.name === app.name && !second
    const about = itself
      ? joined([app.count > 1 && `${app.count} programs`, portsText(app.ports)], ' · ')
      : aboutOf(app)
    return { key: app.name, name: app.name, about, cores: app.cores, memory: app.memory }
  }) ?? null

export const sortedBy = (rows: readonly UseRow[], by: UseBy): UseRow[] =>
  rows.toSorted((a, b) => b[by] - a[by] || b.memory - a.memory)

export const coresText = (cores: number): string => `${cores.toFixed(1)} cores`

/** What is told of something without columns: what it is, and one word at the right. */
export interface PlainRow {
  key: string
  name: string
  about: string
  word: string
  /** All of it, for the pointer that rests on it. */
  title?: string
}

/** What finished tasks left running, the longest there first. Each opens its task by its key. */
export const leftRows = ({ at, left }: ComputerLook): PlainRow[] | null =>
  left?.map((task) => ({
    ...{ key: task.workspaceId, name: task.name, about: aboutOf(task, task.project) },
    word: ageText(at - task.since),
  })) ?? null

/** The simulators and the containers that run. */
export function machineRows({ simulators, docker }: ComputerLook): PlainRow[] {
  const rows = (simulators ?? []).map(({ device, name, system, memory, task }, n): PlainRow => {
    return {
      ...{ key: `${n} ${device} ${name}`, name: joined([simulatorText(device), name], ' · ') },
      ...{ about: joined([task?.name ?? null, system], ' · '), word: memory === null ? '' : memoryText(memory) },
    }
  })
  if (!docker || docker.containers.length === 0) return rows
  const { containers, memory } = docker
  const each = containers.map(({ name, cores, memory: takes, task }) =>
    joined(
      [
        ...[name, cores === null ? null : coresText(cores), takes === null ? null : memoryText(takes)],
        task && `of ${task.name}`,
      ],
      ' · ',
    ),
  )
  return [
    ...rows,
    {
      ...{ key: 'docker', name: `Docker · ${containers.length} container${containers.length === 1 ? '' : 's'}` },
      ...{ about: containers.map(({ name }) => name).join(', '), word: memory === null ? '' : memoryText(memory) },
      title: each.join('\n'),
    },
  ]
}
