import {
  ageText,
  type ComputerLook,
  type ComputerNow,
  type ComputerTone,
  type ComputerUse,
  computerSays,
  computerTones,
  diskText,
  isMachine,
  type LeftProgram,
  leftWords,
  memoryText,
  percentOf,
  programsText,
  simulatorText,
} from '@vecdo/protocol'

// How the computer is, in the words of the line over the tasks of Vecdo Bot and of its tab Computer, as the owner chose on
// 2026-12-23 (B1), without React, so that tests can check them.

/**
 * A part of the computer: `short` is how full or how hot it is, for beside its icon, `word` all of it in one line, and
 * `value` and `note` stand under each other on its card.
 */
export interface PartOfComputer {
  key: 'cpu' | 'memory' | 'disk' | 'heat'
  name: string
  /** `null`: this system says it only in words. */
  short: string | null
  word: string
  value: string
  note: string
  /** How full it is, `null` for what has no measure. */
  percent: number | null
  tone: ComputerTone
}

/** Instead of what the system did not say, which is never shown as nothing. */
export const UNKNOWN = 'Not known: this system did not say it.'

const HEAT = { normal: 'Normal', warm: 'Warm', high: 'High', critical: 'Critical' } as const
const joined = (parts: (string | null | false)[], by: string) => parts.filter(Boolean).join(by)

/** What had to go to the disk, where that is more than a little. */
export const swapText = ({ swapped, total }: ComputerNow['memory']): string | null =>
  swapped !== null && swapped >= total / 100 ? `swap ${memoryText(swapped)}` : null

/** The parts that this system says something about. */
export function partsOf(now: ComputerNow): PartOfComputer[] {
  const { system, cpu, memory, disk, heat } = now
  const tones = computerTones(now)
  const busy = `${Math.round(cpu.busy)}%`
  const load = cpu.load === null ? null : `load ${Math.round(cpu.load)}`
  const [used, total] = [memory.used === null ? null : memoryText(memory.used), memoryText(memory.total)]
  const filled = memory.used === null ? null : percentOf(memory.used, memory.total)
  // The same unit is said once: "42 of 48 GB".
  const one = (text: string) => text.replace(/ GB$/, '')
  const parts: PartOfComputer[] = [
    {
      ...{ key: 'cpu', name: 'CPU', short: busy, word: joined([busy, load], ' · '), value: busy },
      ...{ note: joined([`${cpu.cores} cores`, load], ' · '), percent: cpu.busy, tone: tones.cpu },
    },
    {
      ...{ key: 'memory', name: 'Memory', word: used ? `${one(used)} of ${total}` : 'not known', value: used ?? '–' },
      note: `${used ? '' : 'not known, '}of ${total}`,
      ...{ short: filled === null ? '–' : `${Math.round(filled)}%`, percent: filled, tone: tones.memory },
    },
  ]
  if (disk) {
    const [free, full] = [diskText(disk.free), percentOf(disk.total - disk.free, disk.total)]
    // Rounded up it would be full while something fits on it still.
    const percent = Math.min(disk.free > 0 ? 99 : 100, Math.round(full))
    parts.push({
      ...{ key: 'disk', name: 'Disk', short: `${percent}%`, word: `${free} free`, value: `${free} free` },
      ...{ note: `${percent}% full`, percent: full, tone: tones.disk },
    })
  }
  if (heat) {
    const short = heat.celsius === null ? null : `${heat.celsius} °C`
    const value = short ?? HEAT[heat.level]
    const slower = system === 'macos' ? 'slowed down by macOS' : 'runs slower'
    const note = tones.heat ? slower : 'full speed'
    parts.push({ key: 'heat', name: 'Heat', short, word: value, value, note, percent: null, tone: tones.heat })
  }
  return parts
}

/** All of it in words, a line for each part, and before these what needs a look. */
export function computerWords(now: ComputerNow): string[] {
  const { level, title, text } = computerSays(now)
  const parts = partsOf(now).map(({ name, word }) => `${name}: ${word}`)
  return level === 'free' ? parts : [`${title} ${text}`, ...parts]
}

/** What has no card of its own, in one quiet line. */
export const factsText = ({ upMs, online }: ComputerLook): string =>
  joined([`Up ${ageText(upMs)}`, online === null ? null : online ? 'internet works' : 'no internet'], ' · ')

export type UseBy = 'cores' | 'memory'

/** A task or an app with what it takes. */
export interface UseRow {
  key: string
  name: string
  /** What runs in it, and the ports of its servers. */
  about: string
  cores: number | null
  memory: number
}

const portsText = (ports: ComputerUse['ports']) =>
  ports && ports.length > 0 ? `${ports.length === 1 ? 'port' : 'ports'} ${ports.join(', ')}` : null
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
  rows.toSorted((a, b) => (b[by] ?? 0) - (a[by] ?? 0) || b.memory - a.memory)

/** How much of this computer one takes, in percent of its processors or of its memory. `null`: not known. */
export function shareOf({ cores, memory }: UseRow, by: UseBy, now: ComputerNow): number | null {
  if (by === 'memory') return percentOf(memory, now.memory.total)
  return cores === null ? null : percentOf(cores, now.cpu.cores)
}

/** All of one, for the pointer that rests on it, with what its bar says. */
export function shareText(row: UseRow, by: UseBy, now: ComputerNow): string {
  const share = shareOf(row, by, now)
  const words = share !== null && `${Math.round(share)}% of ${by === 'cores' ? 'all processors' : 'the memory'}`
  return joined([row.name, row.about, words], '\n')
}

export const coresText = (cores: number | null): string => (cores === null ? 'not known' : `${cores.toFixed(1)} cores`)

/** What is told of something without columns: what it is, and one word at the right. */
export interface PlainRow {
  key: string
  name: string
  about: string
  word: string
  /** All of it, for the pointer that rests on it. */
  title?: string
}

/**
 * What finished tasks left running, the longest there first. Each opens its task by its key. With its programs also the
 * containers and simulators that its "Stop" ends, so that nothing ends of which the row has no word.
 */
export const leftRows = ({ at, left }: ComputerLook): (PlainRow & { own: LeftProgram[] })[] | null =>
  left?.map((task) => {
    const { own = [] } = task
    const about = joined([aboutOf(task, task.project), leftWords(own.filter(isMachine))], ' · ')
    return { key: task.workspaceId, name: task.name, about, word: ageText(at - task.since), own }
  }) ?? null

/** What becomes of it, by the setting of Vecdo: an engine from before that does not say it and ends nothing. */
export const leftSays = (ends: boolean | undefined): string =>
  ends
    ? 'They run on although nobody works in these tasks. Vecdo ends what nobody uses after a while, and says so in its task. What may be at work it leaves to you.'
    : ends === false
      ? 'They run on although nobody works in these tasks. Vecdo ends none of them by itself, as you set it in Settings › General.'
      : 'They run on although nobody works in these tasks. Vecdo ends none of them: write to a task to end its own.'

/** The simulators and the containers that run, each with a row that says so where it is not known which do. */
export function machineRows({ simulators, docker: { containers, memory } }: ComputerLook): PlainRow[] {
  const rows = simulators?.map(({ device, name, system, memory, task }, n): PlainRow => {
    return {
      ...{ key: `${n} ${device} ${name}`, name: joined([simulatorText(device), name], ' · ') },
      ...{ about: joined([task?.name ?? null, system], ' · '), word: memory === null ? '' : memoryText(memory) },
    }
  }) ?? [{ key: 'simulators', name: 'Simulators', about: UNKNOWN, word: '' }]
  const takes = memory ? memoryText(memory) : ''
  if (!containers) {
    const about = 'Not known: Docker did not say it, or may be asleep.'
    return [...rows, { key: 'docker', name: 'Containers', about, word: takes }]
  }
  if (containers.length === 0) return rows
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
      ...{ about: containers.map(({ name }) => name).join(', '), word: takes, title: each.join('\n') },
    },
  ]
}
