import { z } from 'zod'

// How the computer is that the engine runs on, as the owner asked on 2026-12-23: for the board of Vecdo Bot with its tab
// Computer, and for Vecdo Bot itself. The engine measures it (`computer.ts` there), only by reading, and only while
// somebody looks or something waits until there is room for it. Of a program it says the name, never the words it was
// started with, which may have a password in them. What a system does not say is `null`, which is never the same as
// nothing.

/** What was measured at one moment, for the charts of the tab Computer. */
export const ComputerMoment = z.object({
  at: z.int(),
  /** Percent of all processors together: what programs did themselves, and what the system did for them. */
  user: z.number().min(0).max(100),
  system: z.number().min(0).max(100),
  memory: z.number().min(0).nullable(),
  graphics: z.number().min(0).max(100).nullable(),
})
export type ComputerMoment = z.infer<typeof ComputerMoment>

/** How it is now, which takes about a second to measure. All sizes are bytes. */
export const ComputerNow = z.object({
  at: z.int(),
  system: z.enum(['macos', 'linux', 'windows']),
  cpu: z.object({
    cores: z.int().min(1),
    /** Percent of all processors together. */
    busy: z.number().min(0).max(100),
    /** What of it programs did themselves. The rest the system did for them. Older engines do not say it. */
    user: z.number().min(0).max(100).optional(),
    /** What their maker calls them, like "Apple M5 Pro", where the system says it. */
    name: z.string().optional(),
    /** How many programs ran or waited for a processor in the last minute. Windows does not count them. */
    load: z.number().min(0).nullable(),
  }),
  memory: z.object({
    total: z.number().min(0),
    /** What programs and the system hold, without what is only kept to be faster and goes when somebody needs it. */
    used: z.number().min(0).nullable(),
    /** What had to go to the disk. */
    swapped: z.number().min(0).nullable(),
    /** The system itself says that there is not enough. */
    short: z.boolean().nullable(),
  }),
  /** The disk that Vecdo keeps its folders on. */
  disk: z.object({ total: z.number().min(0), free: z.number().min(0) }).nullable(),
  /** `high` and `critical`: the system slows the processors down because of it. `celsius`: where the system says it. */
  heat: z.object({ level: z.enum(['normal', 'warm', 'high', 'critical']), celsius: z.number().nullable() }).nullable(),
  /** Percent of the graphics processor. Older engines say it only with all of it (`ComputerLook`). */
  graphics: z.number().min(0).max(100).nullable().optional(),
  /**
   * What was measured in the last ten minutes, also just now, the oldest first. It has gaps, because nothing is measured
   * while nobody asks. Older engines do not say it.
   */
  history: z.array(ComputerMoment).optional(),
})
export type ComputerNow = z.infer<typeof ComputerNow>

/** What some programs take together. */
export const ComputerUse = z.object({
  /** The names of the programs, with how many there are of each, first those that take the most. */
  programs: z.array(z.object({ name: z.string(), count: z.int().min(1) })),
  /** How many programs there are, also those without a name above. */
  count: z.int().min(0),
  /** How many processors they keep busy, like 2.1: what they did between two looks. `null`: only one of these came. */
  cores: z.number().min(0).nullable(),
  memory: z.number().min(0),
  /** The ports of this computer that they listen on. */
  ports: z.array(z.int()).nullable(),
})
export type ComputerUse = z.infer<typeof ComputerUse>

/** What works in the folders of a task: its agents, its checks, its terminals and what these started. */
export const ComputerTask = ComputerUse.extend({ workspaceId: z.uuid(), name: z.string(), project: z.string() })
export type ComputerTask = z.infer<typeof ComputerTask>

/** An app of the user or a part of the system, which belongs to no task. */
export const ComputerApp = ComputerUse.extend({ name: z.string() })
export type ComputerApp = z.infer<typeof ComputerApp>

/**
 * Something that the work of a task left running, like a server: what it is called, its ports, and whether it was stopped.
 * `ended: false`: it still runs, because it did not end, or because Vecdo left it.
 */
export const LeftProgram = z.object({
  name: z.string(),
  ports: z.array(z.int()),
  ended: z.boolean(),
  /**
   * By this the engine knows it for as long as it runs (`leftRunning.stop`): `program`, `container` or `simulator`, what
   * the system calls it, and when it began, which another look may say a little differently (`isSameLeft`). What belongs
   * together has the same.
   */
  id: z.string().optional(),
  /** Its data may be gone once it stops. */
  loses: z.boolean().optional(),
  /** The user stopped it, and not Vecdo by itself. */
  byUser: z.boolean().optional(),
})
export type LeftProgram = z.infer<typeof LeftProgram>

/**
 * What still runs of a task although no agent works there and nothing that runs started it: programs in its folders, and
 * what it surely started, wherever that works. Of one that left only containers or simulators no program is counted.
 */
export const ComputerLeft = ComputerTask.extend({
  /** When the oldest of it started. */
  since: z.int(),
  /** What of it that task surely started, which the user can stop here. Older engines do not say it. */
  own: z.array(LeftProgram).optional(),
})
export type ComputerLeft = z.infer<typeof ComputerLeft>

/** The task that started something, `null` where nobody says it. */
const StartedBy = z.object({ workspaceId: z.uuid(), name: z.string() }).nullable()

export const ComputerSimulator = z.object({
  /** What it pretends to be, like "iPhone", "iPad" or "Android", and "Apple" where only that is known of it. */
  device: z.string(),
  /** Empty where nothing says it. */
  name: z.string(),
  /** Like "iOS 26.5". */
  system: z.string().nullable(),
  /** `null` with several of Apple at once, whose programs do not say to which they belong. */
  memory: z.number().min(0).nullable(),
  task: StartedBy,
})
export type ComputerSimulator = z.infer<typeof ComputerSimulator>

/** All of it, with what uses it. */
export const ComputerLook = ComputerNow.extend({
  /** How long this look took, so that whoever shows it does not ask too often. */
  tookMs: z.int().min(0),
  /** How long the computer runs already. */
  upMs: z.int().min(0),
  battery: z.object({ percent: z.number().min(0).max(100), plugged: z.boolean() }).nullable(),
  /** Whether the internet is there. */
  online: z.boolean().nullable(),
  graphics: z.number().min(0).max(100).nullable(),
  tasks: z.array(ComputerTask).nullable(),
  apps: z.array(ComputerApp).nullable(),
  /**
   * What all programs of tasks hold of the memory, and what all others do, those of Docker too. Together that may be more
   * than what is used, because programs share some of it. Older engines do not say it.
   */
  holds: z
    .object({ tasks: z.number().min(0).nullable(), others: z.number().min(0) })
    .nullable()
    .optional(),
  left: z.array(ComputerLeft).nullable(),
  simulators: z.array(ComputerSimulator).nullable(),
  /** The Docker of this computer: the containers that run in it, and what it takes for them. */
  docker: z.object({
    memory: z.number().min(0).nullable(),
    /** `null` also where Docker was not asked, because nobody could tell whether the question wakes it. */
    containers: z
      .array(
        z.object({
          name: z.string(),
          cores: z.number().min(0).nullable(),
          memory: z.number().min(0).nullable(),
          task: StartedBy,
        }),
      )
      .nullable(),
  }),
})
export type ComputerLook = z.infer<typeof ComputerLook>

/** Percent of a whole, from 0 to 100. */
export const percentOf = (part: number, whole: number): number =>
  whole > 0 ? Math.min(100, Math.max(0, (part / whole) * 100)) : 0

/** From when on each part is told in the colour of what needs a look, and of what is bad. */
const CPU_BUSY = 80
const CPU_FULL = 90
/** So many programs for each processor want one at the same time, before they are in each other's way. */
const CROWDED = 1.5
const SWAPPED = 1 / 6
const DISK_FULL = 95
const DISK_BAD = 99

export type ComputerTone = 'warn' | 'bad' | null

/** Which part of the computer needs a look, for the colours of the board and its tab. */
export function computerTones({ cpu, memory, disk, heat }: ComputerNow): {
  cpu: ComputerTone
  memory: ComputerTone
  disk: ComputerTone
  heat: ComputerTone
} {
  const full = disk ? percentOf(disk.total - disk.free, disk.total) : 0
  return {
    cpu: cpu.busy >= CPU_BUSY ? 'warn' : null,
    memory: memory.short || (memory.swapped ?? 0) > memory.total * SWAPPED ? 'warn' : null,
    disk: full >= DISK_BAD ? 'bad' : full >= DISK_FULL ? 'warn' : null,
    heat: heat?.level === 'critical' ? 'bad' : heat?.level === 'high' ? 'warn' : null,
  }
}

/** What a computer calls 48 GB of memory, in powers of 1024: "42 GB", "1.9 GB" or "640 MB". */
export function memoryText(bytes: number): string {
  const gigabytes = bytes / 1024 ** 3
  if (gigabytes < 0.95) return `${Math.round(bytes / 1024 ** 2)} MB`
  return `${gigabytes < 20 ? gigabytes.toFixed(1).replace(/\.0$/, '') : Math.round(gigabytes)} GB`
}

/** What a computer calls a disk of 1 TB, in powers of 1000: "35 GB" or "1.2 TB". */
export function diskText(bytes: number): string {
  if (bytes < 1e9) return `${Math.round(bytes / 1e6)} MB`
  if (bytes < 1e12) return `${bytes < 1e10 ? (bytes / 1e9).toFixed(1) : Math.round(bytes / 1e9)} GB`
  return `${(bytes / 1e12).toFixed(1).replace(/\.0$/, '')} TB`
}

/**
 * How full the computer is, in words. `over`: what works on it is in each other's way, `busy`: a part of it is nearly
 * full, `free`: there is room for more.
 */
export function computerSays(now: ComputerNow): { level: 'free' | 'busy' | 'over'; title: string; text: string } {
  const { system, cpu, memory, disk } = now
  const tones = computerTones(now)
  const mac = system === 'macos'
  const hot = tones.heat !== null
  const crowded = cpu.busy >= CPU_FULL && (cpu.load === null || cpu.load >= cpu.cores * CROWDED)
  const parts: string[] = []
  const slower = mac ? 'macOS slows them down because the Mac is hot' : 'they run slower because they are hot'
  if (tones.cpu) parts.push(`The processors are ${Math.round(cpu.busy)}% busy${hot ? `, and ${slower}` : ''}.`)
  else if (hot) parts.push(mac ? 'macOS slows the processors down because the Mac is hot.' : 'The processors are hot.')
  const swapped = memory.swapped !== null && memory.swapped >= memory.total / 100 ? memoryText(memory.swapped) : null
  if (memory.short) parts.push(`Memory is short${swapped ? `: ${swapped} had to go to the disk` : ''}.`)
  else if (tones.memory) parts.push(`${swapped} of the memory had to go to the disk.`)
  // A disk that is nearly full slows nothing down yet: told when nothing else is, or when nothing fits on it any more.
  if (disk && tones.disk && (parts.length === 0 || tones.disk === 'bad'))
    parts.push(`${diskText(disk.free)} of the disk are free.`)
  if (parts.length === 0) {
    // Only of what the system said: whether the memory is short is not known on a Mac that is too busy to say it.
    const enough = ['Processors', ...(memory.short === null ? [] : ['memory']), ...(disk ? ['disk'] : [])]
    const last = enough.length > 1 ? ` and ${enough.pop()}` : ''
    return { level: 'free', title: 'Room for more.', text: `${enough.join(', ')}${last} have enough left.` }
  }
  const level = crowded || hot || memory.short ? 'over' : 'busy'
  const title = tones.cpu
    ? level === 'over'
      ? 'Very busy.'
      : 'Busy.'
    : hot
      ? 'Hot.'
      : tones.memory
        ? 'Little memory left.'
        : 'The disk is almost full.'
  return { level, title, text: parts.join(' ') }
}

/** How long something is there, like "6 days", "3 hours" or "4 minutes". */
export function ageText(ms: number): string {
  const minutes = Math.floor(ms / 60_000)
  const [count, unit] =
    minutes >= 2 * 24 * 60
      ? [Math.floor(minutes / (24 * 60)), 'day']
      : minutes >= 2 * 60
        ? [Math.floor(minutes / 60), 'hour']
        : [minutes, 'minute']
  return count < 1 ? 'less than a minute' : `${count} ${unit}${count === 1 ? '' : 's'}`
}

/** What each maker calls it: "iPhone simulator", but "Android emulator". */
export const simulatorText = (device: string): string => `${device} ${device === 'Android' ? 'emulator' : 'simulator'}`

/** "node ×7, sandbox-exec", at most so many names. */
export function programsText({ programs, count }: Pick<ComputerUse, 'programs' | 'count'>, most = 3): string {
  const shown = programs.slice(0, most)
  const named = shown.map(({ name, count: times }) => (times > 1 ? `${name} ×${times}` : name))
  const left = count - shown.reduce((sum, { count: times }) => sum + times, 0)
  return [...named, ...(left > 0 ? [`${left} more`] : [])].join(', ')
}
