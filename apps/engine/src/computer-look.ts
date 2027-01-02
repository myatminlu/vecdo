import { access, readdir, readFile, readlink, statfs } from 'node:fs/promises'
import { cpus, freemem, loadavg, totalmem, uptime } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { ComputerLook, ComputerNow } from '@vecdo/protocol'
import { agentFolders } from './agent-process.ts'
import { engineWhere } from './databases.ts'
import { TASK_LABEL } from './docker-rules.ts'
import { COMPOSE_FOLDER, programsIn, said } from './local-look.ts'
import { inPowerShell, isWindows, program, systemProgram } from './platform.ts'

// How each system says how the computer is, for computer.ts: with its own small programs on macOS and Windows, and in
// /proc and /sys on Linux. It only reads, and never what a program was started with, which may have a password in it.
// Each part says `null` where the system does not tell or did not answer, so that one of them never takes the rest along.

/** A program that runs, as the system says it. */
export interface Running {
  id: number
  parent: number
  /** Its file, from a `/` on, or the first word of what it calls itself. Only its name is ever said (`nameOf`). */
  file: string
  /** It is of the user as whom the engine runs. */
  own: boolean
  /** When it started. Some systems say it only to the second. */
  started: number
  /** Seconds of one processor that it has used since then. */
  used: number
  /**
   * The same of the programs that it started and that have ended, with those that these started. A test or a build is
   * mostly such short ones, like git or a compiler, which no look sees while they run. `null`: the system does not say it.
   */
  ended: number | null
  /** Bytes. */
  memory: number
  /** The folder that it works in, `null` where the system does not say it. */
  folder: string | null
}

/** All programs at one moment. */
export interface Programs {
  at: number
  all: Running[]
  /** Whether the system said the folders. Without them nobody knows which task a program is of. */
  placed: boolean
}

/** A simulator of Apple that runs. */
export interface AppleSimulator {
  device: string
  name: string
  system: string
}

export interface Container {
  name: string
  cores: number | null
  memory: number | null
  /** The id of the task that made it, as the Docker filter wrote it there, and the folder that compose started it in. */
  task: string | null
  folder: string | null
}

/** How the engine sees this computer, which the tests replace. */
export interface ComputerEyes {
  system: ComputerNow['system']
  /**
   * What all processors have done since the computer started, in any unit: two of them say how busy it was between, and
   * what of that programs did themselves. `name`: what their maker calls them, empty where nothing says it.
   */
  worked(): { idle: number; user: number; total: number; cores: number; name: string; load: number | null }
  memory(): Promise<ComputerNow['memory']>
  /** The disk that a folder is on. */
  disk(folder: string): Promise<ComputerNow['disk']>
  heat(): Promise<ComputerNow['heat']>
  upMs(): number
  battery(): Promise<ComputerLook['battery']>
  graphics(): Promise<number | null>
  programs(): Promise<Programs | null>
  /** The ports that each program listens on. */
  ports(): Promise<Map<number, number[]> | null>
  /** Asked only while one runs: the question would start the service of the simulators otherwise. */
  simulators(): Promise<AppleSimulator[] | null>
  /** Asked only where the question surely wakes nothing (`canAskDocker`). */
  containers(): Promise<Container[] | null>
}

/** The program below which everything in a simulator of Apple runs. */
export const SIMULATOR = /(^|\/)launchd_sim$/
/** The program of an Android emulator. */
export const EMULATOR = /\/emulator\/.*qemu-system-[^/]*$/
/** A virtual machine of macOS, like that of Docker Desktop: a program of the system, which does not say whose it is. */
export const VIRTUAL = /com\.apple\.Virtualization\.VirtualMachine$/
/** What containers run in, by a name of its own: the virtual machine of an app for them, or their server on Linux. */
const FOR_CONTAINERS = /(^|\/)(OrbStack Helper|vfkit|krunkit|dockerd)$/
/** Any other virtual machine: one of QEMU, or of Windows, whose Linux is one too, whatever runs in it. */
const ANY_MACHINE = /(^|\/)(qemu-system-[^/]*|vmwp|vmmem\w*)$/i
/** What stays beside each container on Linux, whoever runs it: also Podman, which has no server. */
const BESIDE_ONE = /(^|\/)(conmon|containerd-shim[^/]*)$/
/** Docker Desktop, which runs on while its machine sleeps: it ends that one when no container ran for a while. */
const DESKTOP = /(^|\/)com\.docker\.backend$/
/** The machine of Docker Desktop where it has a name of its own. */
const OF_DESKTOP = /(^|\/)com\.docker\.(hyperkit|krun)$/
/**
 * What Docker Desktop starts on macOS for each start of its machine, which itself starts right after it: within 0.13 s in
 * the 40 starts that the log of one Mac has. That tells it from the machine of another app.
 */
const STARTS_MACHINE = /(^|\/)com\.docker\.virtualization$/
/** Time enough for a computer that is busy, and for a system that says only to the second when a program started. */
const RIGHT_AFTER_MS = 3_000

/** The programs that surely are what the containers of this computer run in: what they take is what Docker takes. */
export function machineOf(all: Running[]): Running[] {
  if (!all.some(({ file }) => DESKTOP.test(file))) return all.filter(({ file }) => FOR_CONTAINERS.test(file))
  const starts = all.filter(({ file }) => STARTS_MACHINE.test(file)).map(({ started }) => started)
  const own = all.filter(
    ({ file, started }) => VIRTUAL.test(file) && starts.some((at) => Math.abs(started - at) <= RIGHT_AFTER_MS),
  )
  // Of two that started together nobody can tell which one is that of Docker.
  return own.length === 1 ? own : all.filter(({ file }) => OF_DESKTOP.test(file))
}

/** Whether Docker Desktop runs, also while its machine sleeps. */
export const hasDockerDesktop = (all: Running[]): boolean => all.some(({ file }) => DESKTOP.test(file))

/**
 * Whether Docker can be asked for its containers. `false`: nothing runs that there could be any in. `null`: something
 * does that may not be of Docker, like the machine of another app or the Linux of Windows, while Docker itself sleeps.
 * The question could wake it, so it is not asked, and which containers run is not known.
 */
export function canAskDocker(all: Running[], system: ComputerNow['system']): boolean | null {
  if (machineOf(all).length > 0) return true
  const desktop = hasDockerDesktop(all)
  // Linux needs no machine for containers, so one says nothing of them, unless Docker Desktop brings its own there too.
  // Those without the server of Docker are of others, like Podman, and systemd would start that server for a question.
  if (system === 'linux' && !desktop) return all.some(({ file }) => BESIDE_ONE.test(file)) ? null : false
  const some = all.some(
    ({ file }) => [VIRTUAL, FOR_CONTAINERS, ANY_MACHINE].some((one) => one.test(file)) && !EMULATOR.test(file),
  )
  // Without Docker Desktop nothing sleeps that a question wakes: another Docker answers, or nobody does.
  return some ? (desktop ? null : true) : false
}

/** A program that hangs is not waited for longer: the look goes on without it. */
const ASK_MS = 8_000
const quick = { ms: ASK_MS }

/** What fails, or is not there, is not known. */
const orNull = <T>(ask: Promise<T | null>): Promise<T | null> => ask.catch(() => null)
/** The same of a whole part, which is not waited for either when its program does not end although it is told to. */
const inTime = <T>(ask: Promise<T | null>): Promise<T | null> =>
  Promise.race([orNull(ask), sleep(ASK_MS + 2_000, null, { ref: false })])

const worked: ComputerEyes['worked'] = () => {
  const all = cpus()
  const sum = { idle: 0, user: 0, total: 0 }
  for (const { times } of all) {
    sum.idle += times.idle
    sum.user += times.user + times.nice
    sum.total += times.user + times.nice + times.sys + times.idle + times.irq
  }
  return {
    ...{ ...sum, cores: Math.max(1, all.length), name: processorIn(all[0]?.model ?? '') },
    load: isWindows ? null : (loadavg()[0] ?? null),
  }
}

/** What people call a processor, of all that its system says: "Intel Core i7-9750H". Some say only that it is unknown. */
export function processorIn(model: string): string {
  const name = model
    .replace(/\((?:r|tm|c)\)/gi, '')
    .replace(/(?: CPU| processor)? *@.*$/i, '')
    .replace(/ \d+-core processor.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
  return /^unknown$/i.test(name) ? '' : name
}

const disk: ComputerEyes['disk'] = (folder) =>
  inTime(statfs(folder).then(({ blocks, bavail, bsize }) => ({ total: blocks * bsize, free: bavail * bsize })))

/** What `docker container ls` is asked of each container: its name, and what says whose it is. */
const CONTAINER = `[${['.Names', `(.Label "${TASK_LABEL}")`, `(.Label "${COMPOSE_FOLDER}")`]
  .map((field) => `{{json ${field}}}`)
  .join(',')}]`

/** Docker of this computer, and never another one: that of a server says nothing about this computer. */
const containers: ComputerEyes['containers'] = () => {
  if (engineWhere('docker', [], {}) !== 'here') return Promise.resolve(null)
  const listed = said(program('docker'), ['container', 'ls', '--no-trunc', '--format', CONTAINER], quick)
  // It looks twice, a second apart, so it is slower than the rest, and only the names are there when it does not answer.
  const stats = orNull(said(program('docker'), ['stats', '--no-stream', '--format', '{{json .}}'], { ms: 5_000 }))
  return inTime(Promise.all([listed, stats]).then(([all, taken]) => containersOf(all, taken ?? '')))
}

/** The containers in what `docker container ls` prints with CONTAINER, with what `docker stats` says that each takes. */
export function containersOf(listed: string, stats: string): Container[] {
  const lines = <T>(out: string) =>
    out.split('\n').flatMap((line): T[] => {
      try {
        return line.trim() ? [JSON.parse(line) as T] : []
      } catch {
        return []
      }
    })
  const taken = new Map(
    lines<{ Name?: string; CPUPerc?: string; MemUsage?: string }>(stats).map(({ Name, CPUPerc, MemUsage }) => [
      Name ?? '',
      { cores: percent(CPUPerc), memory: bytesOf(MemUsage?.split('/')[0]) },
    ]),
  )
  return lines<[name: string, task?: string, folder?: string]>(listed).map(([name, task, folder]) => ({
    ...{ name, ...(taken.get(name) ?? { cores: null, memory: null }) },
    ...{ task: task || null, folder: folder || null },
  }))
}

/** "253.1%" of one processor as how many processors, and `null` for "--", which Docker says of one that just ended. */
const percent = (text = ''): number | null => {
  const value = Number.parseFloat(text)
  return Number.isFinite(value) ? value / 100 : null
}

const UNITS: Record<string, number> = { b: 1, kib: 1024, kb: 1e3, mib: 1024 ** 2, mb: 1e6, gib: 1024 ** 3, gb: 1e9 }

/** "45.4MiB" in bytes. */
function bytesOf(text = ''): number | null {
  const [, value, unit = ''] = /^\s*([\d.]+)\s*([a-z]+)/i.exec(text) ?? []
  const times = UNITS[unit.toLowerCase()]
  return value !== undefined && times !== undefined ? Math.round(Number(value) * times) : null
}

/** "3-04:05:06", "1234:56.78" or "00:07" in seconds. */
function secondsOf(time: string): number {
  const [clock = '', days = '0'] = time.split('-').toReversed()
  return Number(days) * 86_400 + clock.split(':').reduce((sum, part) => sum * 60 + Number(part), 0)
}

// ---- macOS ----

/** In the letters of every language: without this a name in Burmese comes out as numbers. */
const macSaid = (file: string, args: string[]) =>
  said(file, args, { ...quick, env: { ...process.env, LC_ALL: 'en_US.UTF-8' } })

/** Never `args` or `command`, which are the words that a program was started with. */
const PS = ['-Axo', 'pid=,ppid=,uid=,time=,rss=,etime=,comm=']

/** The programs in what `ps` prints of them with `PS`, one in a line. */
export function runningIn(out: string, uid: number, at: number): Running[] {
  return out.split('\n').flatMap((line) => {
    const [, id, parent, user, used = '', kilobytes, age = '', file = ''] =
      /^\s*(\d+)\s+(\d+)\s+(-?\d+)\s+(\S+)\s+(\d+)\s+(\S+)\s+(.*\S)\s*$/.exec(line) ?? []
    if (id === undefined) return []
    return [
      {
        ...{ id: Number(id), parent: Number(parent), file, own: Number(user) === uid },
        ...{ started: at - secondsOf(age) * 1000, used: secondsOf(used), ended: null },
        ...{ memory: Number(kilobytes) * 1024, folder: null },
      },
    ]
  })
}

/** Whether a file or folder is there. One on a disk that does not answer is not waited for. */
const isThere = (path: string): Promise<boolean> => {
  const there = access(path).then(
    () => true,
    () => false,
  )
  return Promise.race([there, sleep(1_000, false, { ref: false })])
}

/**
 * `ps` says what a program calls itself. Most leave that as it was, their file, but others write there what they do, also
 * with the words that they were started with. So what has a space in it counts as a file only when that is there, or the
 * app that it was in before an update, and of anything else only the first word is kept.
 */
export async function withFiles(all: Running[], there = isThere): Promise<Running[]> {
  const files = new Map<string, string>()
  const spaced = new Set(all.map(({ file }) => file).filter((file) => file.includes(' ')))
  await Promise.all(
    [...spaced].map(async (file) => {
      const app = /^\/.*?\.app(?=\/)/.exec(file)?.[0]
      if (file.startsWith('/') && (await there(file))) return
      files.set(file, app && (await there(app)) ? app : file.slice(0, file.indexOf(' ')))
    }),
  )
  return all.map((one) => ({ ...one, file: files.get(one.file) ?? one.file }))
}

/**
 * How much memory is used, from what `vm_stat` prints, as the Activity Monitor counts it: what programs hold, what the
 * system cannot give away, and what is pressed together. Files that are only kept to be faster do not count.
 */
export function usedMemoryIn(out: string): number | null {
  const page = Number(/page size of (\d+) bytes/.exec(out)?.[1])
  const pages = (name: string) => Number(new RegExp(`^${name}:\\s+(\\d+)`, 'm').exec(out)?.[1] ?? Number.NaN)
  const held = pages('Anonymous pages') - pages('Pages purgeable')
  const used = (held + pages('Pages wired down') + pages('Pages occupied by compressor')) * page
  return Number.isFinite(used) ? used : null
}

/** `sysctl -n vm.swapusage kern.memorystatus_vm_pressure_level`: how much is on the disk, and whether it is short. */
export function pressureIn(out: string): { swapped: number | null; short: boolean | null } {
  const [, used, unit = ''] = /used = ([\d.]+)([KMG])/.exec(out) ?? []
  const level = /^(\d+)\s*$/m.exec(out)?.[1]
  return {
    swapped: used === undefined ? null : Math.round(Number(used) * (UNITS[`${unit}ib`.toLowerCase()] ?? 0)),
    // 1 is normal, 2 a warning and 4 critical.
    short: level === undefined ? null : Number(level) > 1,
  }
}

/** The memory of a Mac with so much of it, from what `vm_stat` and `sysctl` print, `null` for one that did not answer. */
export function macMemoryIn(total: number, pages: string | null, pressure: string | null): ComputerNow['memory'] {
  const used = usedMemoryIn(pages ?? '')
  // Never `freemem` instead: that counts the files that are only kept to be faster as used, like 39 GB where it is 29.
  return { total, used: used === null ? null : Math.min(total, used), ...pressureIn(pressure ?? '') }
}

/** What macOS says of the heat, from 0, nominal, to 4, sleeping: from 2, heavy, it slows the processors down. */
const HEAT = ['normal', 'warm', 'high', 'critical', 'critical'] as const

/** `notifyutil -g com.apple.system.thermalpressurelevel`. */
export function heatIn(out: string): ComputerNow['heat'] {
  const level = HEAT[Number(/\s(\d+)\s*$/.exec(out)?.[1] ?? Number.NaN)]
  return level ? { level, celsius: null } : null
}

/** `pmset -g batt`. A Mac without a battery names none. */
export function batteryIn(out: string): ComputerLook['battery'] {
  const left = /\s(\d{1,3})%/.exec(out)?.[1]
  return left === undefined ? null : { percent: Math.min(100, Number(left)), plugged: /'AC Power'/.test(out) }
}

/** `ioreg -r -d 1 -w 0 -c IOAccelerator`: the graphics processor that works the most. */
export function graphicsIn(out: string): number | null {
  const all = [...out.matchAll(/"Device Utilization %"\s*=\s*(\d+)/g)].map(([, value]) => Number(value))
  return all.length > 0 ? Math.min(100, Math.max(...all)) : null
}

/** `xcrun simctl list devices booted --json`. */
export function simulatorsIn(out: string): AppleSimulator[] {
  const { devices } = JSON.parse(out) as {
    devices: Record<string, { name: string; state: string; deviceTypeIdentifier?: string }[]>
  }
  return Object.entries(devices).flatMap(([runtime, listed]) =>
    listed
      .filter(({ state }) => state === 'Booted')
      .map(({ name, deviceTypeIdentifier = '' }) => ({
        device:
          /SimDeviceType\.([A-Za-z]+(?:-(?:Watch|TV|Vision))?)/.exec(deviceTypeIdentifier)?.[1]?.replace('-', ' ') ??
          'Apple',
        name,
        // "com.apple.CoreSimulator.SimRuntime.iOS-26-5"
        system: (runtime.split('.').at(-1) ?? '').replace('-', ' ').replaceAll('-', '.'),
      })),
  )
}

/**
 * Asks the system itself about the programs of the user, all at one moment: what they used, also those that they started
 * and that ended, what they take as the Activity Monitor says it, and the folders they work in. `ps` says none of that:
 * what is in memory now is 0.6 GB of the 8 GB of Docker once the rest is pressed together or on the disk. `top` and `lsof`
 * know some of it, but take seconds on a computer that is busy, while this one takes a few hundredths of one.
 *
 * The calls are those of libproc.h: 1 lists all programs, 9 says what one used (`rusage_info_v1` of sys/resource.h, 144
 * bytes), and 2 what it is (`proc_bsdinfo`, 3, 136 bytes) and where it works (`proc_vnodepathinfo`, 9, 2352 bytes, of
 * sys/proc_info.h). What programs used counts in ticks, `hw.tbfrequency` in a second. Never what they were started with.
 */
const OWN = `my ($list, $clock, $ticks, $size, $name) = ("\\0" x 80000, "\\0" x 16, "\\0" x 8, pack('Q', 8), 'hw.tbfrequency');
exit 1 if syscall(274, $name, length $name, $ticks, $size, 0, 0) != 0;
my $second = unpack 'Q', $ticks;
my $bytes = syscall 336, 1, 1, 0, 0, $list, 80000;
exit 1 if $bytes <= 0;
syscall 116, $clock, 0, 0;
my ($seconds, $micro) = unpack 'q l', $clock;
my @said = int($seconds * 1000 + $micro / 1000);
for my $id (unpack 'i*', substr $list, 0, $bytes) {
  my ($use, $what, $where) = ("\\0" x 144, "\\0" x 136, "\\0" x 2352);
  next if syscall(336, 9, $id, 1, 0, $use, 0) != 0 or syscall(336, 2, $id, 3, 0, $what, 136) != 136;
  my ($user, $system, $memory, $userOfEnded, $systemOfEnded) = unpack 'x16 Q2 x40 Q x16 Q2', $use;
  my ($parent, $short, $long, $started, $after) = unpack 'x16 L x28 Z16 Z32 x24 Q2', $what;
  my $folder = syscall(336, 2, $id, 9, 0, $where, 2352) == 2352 ? unpack('x152 Z1024', $where) : '';
  my @numbers = ($id, $parent, int($started * 1000 + $after / 1000), ($user + $system) / $second);
  push @said, join(' ', @numbers, ($userOfEnded + $systemOfEnded) / $second, $memory), $long || $short, $folder;
}
print join "\\0", @said;`

/** What OWN prints: when it looked, and then for each program its numbers, its name, cut to 32 letters, and its folder. */
export function ownIn(out: string): Programs | null {
  const [at = '', ...parts] = out.split('\0')
  if (!/^\d+$/.test(at)) return null
  const all: Running[] = []
  for (let n = 0; n + 2 < parts.length; n += 3) {
    const [id = 0, parent = 0, started = 0, used = 0, ended = 0, memory = 0] = (parts[n] ?? '').split(' ').map(Number)
    const folder = parts[n + 2] || null
    all.push({ id, parent, file: `/${parts[n + 1]}`, own: true, started, used, ended, memory, folder })
  }
  return { at: Number(at), all, placed: true }
}

/**
 * The programs of `ps`, which has those of all users by their files, with what the system itself says of the user's a
 * moment later: without those that ended meanwhile, and with those that began.
 */
export function together(listed: Running[], own: Programs): Programs {
  const files = new Map(listed.map(({ id, file }) => [id, file]))
  const others = listed.filter((one) => !one.own)
  return { ...own, all: [...others, ...own.all.map((one) => ({ ...one, file: files.get(one.id) ?? one.file }))] }
}

async function macPrograms(): Promise<Programs | null> {
  const at = Date.now()
  const listed = runningIn(await macSaid(systemProgram('ps'), PS), uid, at)
  // Nothing of the environment of the engine changes what the script does.
  const own = await orNull(said(systemProgram('perl'), ['-e', OWN], { ...quick, env: {} }).then(ownIn))
  const now = own ? together(listed, own) : { at, all: listed, placed: false }
  return { ...now, all: await withFiles(now.all) }
}

const uid = process.getuid?.() ?? -1

const mac: ComputerEyes = {
  system: 'macos',
  worked,
  disk,
  containers,
  upMs: () => uptime() * 1000,
  async memory() {
    const [pages, pressure] = await Promise.all([
      inTime(macSaid(systemProgram('vm_stat'), [])),
      inTime(macSaid(systemProgram('sysctl'), ['-n', 'vm.swapusage', 'kern.memorystatus_vm_pressure_level'])),
    ])
    return macMemoryIn(totalmem(), pages, pressure)
  },
  heat: () =>
    inTime(macSaid(systemProgram('notifyutil'), ['-g', 'com.apple.system.thermalpressurelevel']).then(heatIn)),
  battery: () => inTime(macSaid(systemProgram('pmset'), ['-g', 'batt']).then(batteryIn)),
  graphics: () =>
    inTime(macSaid(systemProgram('ioreg'), ['-r', '-d', '1', '-w', '0', '-c', 'IOAccelerator']).then(graphicsIn)),
  programs: () => inTime(macPrograms()),
  ports: () =>
    inTime(
      macSaid(systemProgram('lsof'), [
        '+c',
        '0',
        '-nP',
        '-a',
        '-u',
        String(uid),
        '-iTCP',
        '-sTCP:LISTEN',
        '-Fpcn',
      ]).then((out) => new Map([...programsIn(out)].map(([id, { listens }]) => [id, listens]))),
    ),
  simulators: () =>
    inTime(macSaid(systemProgram('xcrun'), ['simctl', 'list', 'devices', 'booted', '--json']).then(simulatorsIn)),
}

// ---- Linux ----

const text = (path: string): Promise<string> => readFile(path, 'utf8').then((all) => all.trim())
const names = (folder: string): Promise<string[]> => readdir(folder).catch(() => [])
/** The unit of time in /proc, which is the same on every Linux that Node.js runs on (USER_HZ). */
const TICKS = 100

/** /proc/meminfo and /proc/pressure/memory. What programs could still get counts as free, as `free` says it. */
export function linuxMemoryIn(info: string, pressure: string): ComputerNow['memory'] {
  const of = (name: string) => Number(new RegExp(`^${name}:\\s+(\\d+) kB`, 'm').exec(info)?.[1] ?? 0) * 1024
  const total = of('MemTotal')
  const free = of('MemAvailable') || of('MemFree')
  // How much of the last ten seconds something waited for memory, in percent.
  const waited = Number(/^some avg10=([\d.]+)/m.exec(pressure)?.[1] ?? 0)
  return {
    ...{ total, used: Math.max(0, total - free), swapped: of('SwapTotal') - of('SwapFree') },
    short: waited >= 10 || (total > 0 && free < total * 0.05),
  }
}

/**
 * A program from its /proc/<id>/stat and /proc/<id>/status, on a computer that started at this time. `null`: it ended
 * meanwhile.
 */
export function linuxProgramIn(
  stat: string,
  status: string,
  startedUp: number,
  uid: number,
): Omit<Running, 'id' | 'folder'> | null {
  // The name is in brackets and may have some itself, so the numbers begin after the last one.
  const [name = '', rest] = [
    stat.slice(stat.indexOf('(') + 1, stat.lastIndexOf(')')),
    stat.slice(stat.lastIndexOf(')') + 2),
  ]
  const fields = rest.split(' ')
  const at = (n: number) => Number(fields[n] ?? Number.NaN)
  const [parent, used, ended, started] = [at(1), at(11) + at(12), at(13) + at(14), at(19)]
  if (![parent, used, ended, started].every(Number.isFinite)) return null
  const of = (key: string) => Number(new RegExp(`^${key}:\\s+(\\d+)`, 'm').exec(status)?.[1] ?? Number.NaN)
  // Its own memory, without the files that it shares with others, and with what is on the disk.
  const own = of('RssAnon') + (of('VmSwap') || 0)
  return {
    ...{ parent, file: parent === 2 ? 'kernel' : name, own: of('Uid') === uid },
    ...{ started: Math.round(startedUp + (started * 1000) / TICKS), used: used / TICKS, ended: ended / TICKS },
    memory: (Number.isFinite(own) ? own : of('VmRSS') || 0) * 1024,
  }
}

/** A file or folder that is gone has this at the end of its link. */
const linked = (path: string) => readlink(path).then((to) => to.replace(/ \(deleted\)$/, ''))
const linuxIds = async () => (await readdir('/proc')).filter((name) => /^\d+$/.test(name))

/** The sensors of the processors by what the kernel calls them. */
const OF_PROCESSOR = /cpu|pkg|soc|core|k10temp|zenpower/i

async function linuxHeat(): Promise<ComputerNow['heat']> {
  const [zones, chips] = await Promise.all([names('/sys/class/thermal'), names('/sys/class/hwmon')])
  const asked = [
    ...zones.map((zone) => ({ of: `/sys/class/thermal/${zone}/type`, at: `/sys/class/thermal/${zone}/temp` })),
    ...chips.map((chip) => ({ of: `/sys/class/hwmon/${chip}/name`, at: `/sys/class/hwmon/${chip}/temp1_input` })),
  ]
  const found = await Promise.all(asked.map(({ of, at }) => orNull(Promise.all([text(of), text(at)]))))
  return hottest(found.flatMap((one) => (one ? [{ of: one[0], celsius: Number(one[1]) / 1000 }] : [])))
}

/** How hot the processors are. Most of them slow down from about 95 °C. */
export function hottest(sensors: { of: string; celsius: number }[]): ComputerNow['heat'] {
  const own = sensors.filter(({ of, celsius }) => OF_PROCESSOR.test(of) && celsius > 0 && celsius < 130)
  if (own.length === 0) return null
  const celsius = Math.round(Math.max(...own.map((one) => one.celsius)))
  return { level: celsius >= 95 ? 'critical' : celsius >= 85 ? 'high' : celsius >= 75 ? 'warm' : 'normal', celsius }
}

async function linuxBattery(): Promise<ComputerLook['battery']> {
  // Those of a mouse or a headset are there too, by other names.
  const [own] = (await names('/sys/class/power_supply')).filter((name) => /^(BAT|CMB|macsmc-battery)/.test(name))
  if (!own) return null
  const of = (what: string) => text(join('/sys/class/power_supply', own, what))
  const [percent, status] = await Promise.all([of('capacity'), of('status')])
  return { percent: Math.min(100, Number(percent) || 0), plugged: status !== 'Discharging' }
}

async function linuxGraphics(): Promise<number | null> {
  const cards = (await names('/sys/class/drm')).filter((name) => /^card\d+$/.test(name))
  const busy = await Promise.all(
    cards.map((card) => orNull(text(`/sys/class/drm/${card}/device/gpu_busy_percent`).then(Number))),
  )
  const known = busy.filter((one) => one !== null && Number.isFinite(one)) as number[]
  return known.length > 0 ? Math.min(100, Math.max(...known)) : null
}

/** `ss -ltnpH`: a line for each port, with the programs that listen on it. */
export function linuxPortsIn(out: string): Map<number, number[]> {
  const ports = new Map<number, number[]>()
  for (const line of out.split('\n')) {
    const port = Number(/:(\d+)$/.exec(line.trim().split(/\s+/)[3] ?? '')?.[1])
    for (const [, id] of line.matchAll(/\bpid=(\d+)/g)) listen(ports, Number(id), port)
  }
  return ports
}

/** Ports that the system gives out by itself, like to tests, say nothing (`FIRST_OF_SYSTEM` in local-look.ts). */
function listen(ports: Map<number, number[]>, id: number, port: number): void {
  if (!(port > 0 && port < 32_768)) return
  const own = ports.get(id) ?? []
  if (!own.includes(port)) ports.set(id, [...own, port])
}

async function linuxPrograms(): Promise<Programs> {
  const at = Date.now()
  const startedUp = at - uptime() * 1000
  const found = await Promise.all(
    (await linuxIds()).map(async (id) => {
      const read = await orNull(Promise.all([text(`/proc/${id}/stat`), text(`/proc/${id}/status`)]))
      const one = read && linuxProgramIn(read[0], read[1], startedUp, uid)
      if (!one) return []
      const [file, folder] = one.own
        ? await Promise.all([orNull(linked(`/proc/${id}/exe`)), orNull(linked(`/proc/${id}/cwd`))])
        : [null, null]
      return [{ ...one, id: Number(id), file: file ?? one.file, folder }]
    }),
  )
  return { at, all: found.flat(), placed: true }
}

const linux: ComputerEyes = {
  system: 'linux',
  worked,
  disk,
  containers,
  upMs: () => uptime() * 1000,
  async memory() {
    const [info, pressure] = await Promise.all([text('/proc/meminfo'), orNull(text('/proc/pressure/memory'))])
    return linuxMemoryIn(info, pressure ?? '')
  },
  heat: () => inTime(linuxHeat()),
  battery: () => inTime(linuxBattery()),
  graphics: () => inTime(linuxGraphics()),
  programs: () => inTime(linuxPrograms()),
  ports: () => inTime(said(systemProgram('ss'), ['-ltnpH'], quick).then(linuxPortsIn)),
  simulators: () => Promise.resolve(null),
}

// ---- Windows ----

const windowsSaid = (script: string) => {
  const [file = '', ...args] = inPowerShell(`[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n${script}`)
  return said(file, args, quick)
}

/** Never CommandLine, which are the words that a program was started with. */
const WINDOWS_PROGRAMS = `$all = Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, KernelModeTime, UserModeTime, PrivatePageCount, CreationDate
$now = Get-Date
([DateTimeOffset]$now).ToUnixTimeMilliseconds()
$all | ForEach-Object {
  $age = if ($_.CreationDate) { [int64]($now - $_.CreationDate).TotalMilliseconds } else { 0 }
  '{0} {1} {2} {3} {4} {5}' -f $_.ProcessId, $_.ParentProcessId, [uint64]($_.KernelModeTime + $_.UserModeTime), $_.PrivatePageCount, $age, $_.Name
}`

/**
 * What WINDOWS_PROGRAMS prints: when it looked, because PowerShell takes a while to start, and then the programs, with
 * their times in units of 100 nanoseconds. The names are those of files, which can have spaces, but Windows says the
 * folder only of some.
 *
 * Of a program whose starter has ended Windows still says the number of that, which another program may have by now. So one
 * that began later is never taken for the starter: the programs of Windows itself were once told as those of a task.
 */
export function windowsProgramsIn(out: string): Programs | null {
  const [first = '', ...lines] = out.trim().split(/\r?\n/)
  if (!/^\d+$/.test(first)) return null
  const at = Number(first)
  const all = lines.flatMap((line): Running[] => {
    const [, id, parent, used, memory, age, file = ''] =
      /^(\d+) (\d+) (\d+) (\d+) (-?\d+) (.+)$/.exec(line.trim()) ?? []
    // 0 is no program: it is what the processors do while they have nothing to do.
    if (id === undefined || id === '0') return []
    return [
      {
        ...{ id: Number(id), parent: Number(parent), file: `/${file.replace(/\.exe$/i, '')}`, own: true },
        ...{ started: at - Math.max(0, Number(age)), used: Number(used) / 1e7, ended: null },
        // Windows says no folder of a program: those that the engine started its agents in are known here.
        ...{ memory: Number(memory), folder: agentFolders.get(Number(id)) ?? null },
      },
    ]
  })
  // Of one that began at this very moment Windows did not say when.
  const began = new Map(all.filter(({ started }) => started < at).map(({ id, started }) => [id, started]))
  const isLater = ({ parent, started }: Running) => (began.get(parent) ?? 0) > started
  return { at, all: all.map((one) => (isLater(one) ? { ...one, parent: 0 } : one)), placed: true }
}

/** `netstat -ano`: its state is in the language of Windows, but only what listens has no other side, 0.0.0.0:0. */
export function windowsPortsIn(out: string): Map<number, number[]> {
  const ports = new Map<number, number[]>()
  for (const line of out.split(/\r?\n/)) {
    const [, port, id] = /^\s*TCP\s+\S*:(\d+)\s+(?:0\.0\.0\.0|\[::\]):0\s+\S+\s+(\d+)\s*$/i.exec(line) ?? []
    listen(ports, Number(id), Number(port))
  }
  return ports
}

/** The states of Win32_Battery in which it is what the computer runs on: discharging, low and critical. */
const DISCHARGES = [1, 4, 5]

export function windowsBatteryIn(out: string): ComputerLook['battery'] {
  const [, percent, status] = /^(\d+) (\d+)\s*$/m.exec(out) ?? []
  if (percent === undefined) return null
  return { percent: Math.min(100, Number(percent)), plugged: !DISCHARGES.includes(Number(status)) }
}

const windows: ComputerEyes = {
  system: 'windows',
  worked,
  disk,
  containers,
  upMs: () => uptime() * 1000,
  memory: () => {
    const [total, free] = [totalmem(), freemem()]
    return Promise.resolve({ total, used: total - free, swapped: null, short: free < total * 0.05 })
  },
  // Only an administrator may ask Windows for it.
  heat: () => Promise.resolve(null),
  battery: () =>
    inTime(
      windowsSaid(
        "Get-CimInstance Win32_Battery | ForEach-Object { '{0} {1}' -f $_.EstimatedChargeRemaining, $_.BatteryStatus }",
      ).then(windowsBatteryIn),
    ),
  graphics: () => Promise.resolve(null),
  programs: () => inTime(windowsSaid(WINDOWS_PROGRAMS).then(windowsProgramsIn)),
  ports: () =>
    inTime(
      Promise.all(['TCP', 'TCPv6'].map((of) => said(systemProgram('netstat.exe'), ['-ano', '-p', of], quick))).then(
        (out) => windowsPortsIn(out.join('\n')),
      ),
    ),
  simulators: () => Promise.resolve(null),
}

/** The eyes of the engine on this computer. */
export const computerEyes = (): ComputerEyes => (isWindows ? windows : process.platform === 'darwin' ? mac : linux)
