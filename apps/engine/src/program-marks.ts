import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { uptime } from 'node:os'
import { said } from './local-look.ts'
import { isKnownInside } from './missing-service.ts'
import { isWindows, realPath, systemProgram } from './platform.ts'

// How Vecdo knows which program a task started, also once nothing of its agent runs any more (left-behind.ts). What an
// agent leaves running has lost all that leads back to it: its parent ended, and the folder it works in may also be one
// in which the user started something. But each program hands its environment on to what it starts, and the system keeps
// the one with which a program began. So agents, checks and what runs outside the guard for a task get a mark there, and
// the system is asked for it here. It only reads, and of an environment never more than these marks leave the small
// program that looks: a password can be in the rest, as in the words that a program was started with.

/** Whose work a program is of: `<whose data>:<chat>`. Its name has none of the words by which CLIs leave something out. */
export const TASK_MARK = 'VECDO_TASK'
/** What an agent gives something that the user wants to keep, as `VECDO_KEEP=1`: Vecdo never stops it by itself. */
export const KEEP_MARK = 'VECDO_KEEP'
/** Whether what stands behind `VECDO_KEEP=` asks for that. */
export const isKept = (value: string): boolean => !['', '0'].includes(value)
/** What stands before a variable that `simctl boot` hands on to a simulator of Apple. */
const FOR_SIMULATOR = 'SIMCTL_CHILD_'

/** What a mark may look like: whatever else stands there is none of Vecdo. */
const A_MARK = /^[0-9a-f]{12}:[\w-]{1,100}$/

/** The marks of the chats of one Vecdo. */
export interface Marks {
  /** What a program of a chat gets in its environment. */
  of(chatId: string): Record<string, string>
  /** The chat of a mark, `null` for that of another Vecdo: a copy of its data has the same chats. */
  chatOf(mark: string | null): string | null
}

export function marksOf(dataDir: string): Marks {
  const own = createHash('sha256').update(realPath(dataDir)).digest('hex').slice(0, 12)
  return {
    of(chatId) {
      const mark = `${own}:${chatId}`
      const simulators = process.platform === 'darwin' ? { [`${FOR_SIMULATOR}${TASK_MARK}`]: mark } : {}
      return A_MARK.test(mark) ? { [TASK_MARK]: mark, ...simulators } : {}
    },
    chatOf: (mark) => (mark?.startsWith(`${own}:`) ? mark.slice(own.length + 1) : null),
  }
}

/** Takes the marks out of an environment, like out of that of an engine that an agent started. */
export function unmark(env: NodeJS.ProcessEnv): void {
  for (const name of [TASK_MARK, KEEP_MARK]) for (const each of [name, `${FOR_SIMULATOR}${name}`]) delete env[each]
}

/** What the system says of a program by its id, beside what `computer-look.ts` reads. */
export interface Marked {
  /** When it started. Only with this an id names a program: the system gives it to another one once it has ended. */
  started: number
  /** It has ended and runs nothing, but what started it has not asked yet how, and some never do. macOS names none. */
  over: boolean
  mark: string | null
  /** Whether the system shows the environment it began with. macOS keeps back that of its own programs and of some apps. */
  shows: boolean
  keep: boolean
  /** It has a terminal, so somebody may sit before it. */
  terminal: boolean
  /** The system itself started it, or a service of it, and not another program. */
  bySystem: boolean
  /** All that runs in this simulator of Apple is below this one: its id, and '' where nothing says which one it is. */
  simulator: string | null
}

/** Who uses what of this computer, and what the user sees of it. */
export interface Around {
  /** The ports that each program listens on, all of them. */
  listens: Map<number, number[]>
  /** `by` is connected to what `to` listens on. 0: somebody whom the system does not name, like another computer. */
  uses: Use[]
  /** The programs that are connected to something themselves by TCP, on this computer or another one. */
  clients: Set<number>
  /** The programs that are connected to another computer themselves, like a tunnel, but not to a database there. */
  abroad: Set<number>
  /** The programs with a window, or with a sign of their own on the screen. */
  windows: Set<number>
  /** The programs that are also asked by a socket in a folder, where a short visit leaves no trace, unlike at a port. */
  sockets: Set<number>
}
export interface Use {
  to: number
  by: number
}

/** A simulator of Apple that runs. */
export interface MarkedSimulator {
  id: string
  name: string
  mark: string | null
  keep: boolean
}

/** How the engine sees and ends what was left, which the tests replace. `null`: nobody can tell, never that nothing is. */
export interface MarkEyes {
  marks(): Promise<Map<number, Marked> | null>
  around(): Promise<Around | null>
  /**
   * The ports of this computer at which a connection ended in the last half minute, for which both systems keep it. Who
   * asks more often than that misses nobody who was there only between two looks. It costs next to nothing. macOS tells it
   * to nobody who began with a program that no one signed, like a node of Homebrew: there it is `null`.
   */
  ended(): Promise<Set<number> | null>
  /** Asked only while one runs, because the question starts the service of the simulators otherwise. */
  simulators(): Promise<MarkedSimulator[] | null>
  shutDown(simulator: string): Promise<void>
  /** Asks a program to end. Only what the user ends by hand is ever forced (`SIGKILL`). */
  signal(id: number, signal: 'SIGTERM' | 'SIGKILL'): void
}

/** The id of a simulator, and nothing else that `simctl` understands, like "all". */
const A_SIMULATOR = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

const quick = { ms: 8_000 }
const orNull = <T>(ask: Promise<T>): Promise<T | null> => ask.catch(() => null)

const numbersOf = (text: string) => [...text.matchAll(/\bpid=(\d+)/g)].map(([, id]) => Number(id))

// ---- Who is connected to whom ----

/** An end of a connection, or a program that waits for some (`other: null`). Who has it, 0 where that is not said. */
export interface End {
  ids: number[]
  own: string
  other: string | null
}

const portOf = (address: string) => Number(/:(\d+)$/.exec(address)?.[1] ?? 0)
/** An address of IPv4 that came in by a socket of IPv6 is the same one. */
const plain = (address: string) => address.replace(/^\[?::ffff:([\d.]+)\]?(?=:\d+$)/i, '$1')
/** An address that only this computer has for itself. */
const isLoopback = (address: string) => /^(127\.[\d.]+|\[::1\]|localhost):\d+$/.test(plain(address))
/** What a program only uses there, like most servers their database: also where a service gives it a port of its own. */
const isService = (address: string) => isKnownInside([address]) || [5671, 6380, 6543].includes(portOf(address))

/** Who listens, who is connected to it, and who to another computer, from all ends of TCP that the system says. */
export function joinedTcp(ends: readonly End[]): Pick<Around, 'listens' | 'uses' | 'clients' | 'abroad'> {
  const listens = new Map<number, number[]>()
  const ports = new Set<number>()
  const connected = new Map<string, number[]>()
  for (const { ids, own, other } of ends) {
    if (other !== null) {
      const key = `${plain(own)}>${plain(other)}`
      connected.set(key, [...(connected.get(key) ?? []), ...ids])
      continue
    }
    const port = portOf(own)
    ports.add(port)
    for (const id of ids) listens.set(id, [...new Set([...(listens.get(id) ?? []), port])])
  }
  const [uses, clients, abroad] = [[] as Use[], new Set<number>(), new Set<number>()]
  for (const { ids, own, other } of ends) {
    if (other === null) continue
    const there = connected.get(`${plain(other)}>${plain(own)}`) ?? []
    if (ports.has(portOf(own))) {
      for (const to of ids) for (const by of there.length > 0 ? there : [0]) uses.push({ to, by })
      continue
    }
    for (const id of ids) clients.add(id)
    if (there.length === 0 && !isLoopback(other) && !isService(other)) for (const id of ids) abroad.add(id)
  }
  return { listens, uses, clients, abroad }
}

/** The ports in connections that have ended, as address, port, other address and port. That of another computer is none. */
const endedAt = (found: Iterable<RegExpExecArray>, base: number): Set<number> =>
  new Set(
    [...found].flatMap(([, own, port = '', other, otherPort = '']) =>
      (own === other ? [port, otherPort] : [port]).map((each) => Number.parseInt(each, base)),
    ),
  )

// ---- macOS ----

/**
 * Asks macOS for the marks of all programs of the user at one moment, in less than a hundredth of a second. The calls are
 * those of `OWN` in computer-look.ts, with getsid (310) and sysctl (202) for what a program was started with
 * (KERN_PROCARGS2, 49): the number of its words, its file, its words and then its environment. Where that is missing,
 * macOS keeps it back. A program that gives itself a longer title writes it over some of both, so what is to be kept is
 * looked for in all of it. Of the words themselves only one thing is taken: which simulator it is that `launchd_sim` runs,
 * whose folder they name. What launchd started itself is in its session, 1.
 */
const MARKS = `my ($max, $length, @most) = ("\\0" x 4, pack('Q', 4), 1, 8);
my $which = pack 'i2', @most;
exit 1 if syscall(202, $which, 2, $max, $length, 0, 0) != 0;
my $room = unpack 'i', $max;
my ($list, $said) = ("\\0" x 80000, "\\0" x $room);
my $bytes = syscall 336, 1, 1, 0, 0, $list, 80000;
exit 1 if $bytes <= 0;
for my $id (unpack 'i*', substr $list, 0, $bytes) {
  my $what = "\\0" x 136;
  next if $id <= 0 or syscall(336, 2, $id, 3, 0, $what, 136) != 136;
  my ($user, $name, $terminal, $started, $after) = unpack 'x20 L x24 Z16 x44 L x8 Q2', $what;
  next if $user != $<;
  my ($size, @of) = (pack('Q', $room), 1, 49, $id);
  my $asked = pack 'i3', @of;
  my ($shows, $keep, $mark, $device) = (0, 0, '-', $name eq 'launchd_sim' ? '?' : '-');
  if (syscall(202, $asked, 3, $said, $size, 0, 0) == 0) {
    my $all = substr $said, 0, unpack('Q', $size);
    my $words = unpack 'i', $all;
    $all = substr $all, 4;
    $all =~ s/^[^\\0]*\\0+//;
    my $at = 0;
    for (split /\\0/, $all, -1) {
      $keep = 1 if /^${KEEP_MARK}=[^0]/;
      $device = $1 if $device eq '?' and $at < $words and m{/Devices/([0-9A-Fa-f-]{36})/};
      next if $at++ < $words;
      $shows = 1 if /^[A-Za-z_]\\w*=/;
      $mark = $1 if /^${TASK_MARK}=([\\w:-]{1,120})\\z/;
    }
  }
  my $has = $terminal != 0 && $terminal != 0xffffffff;
  my @is = map { $_ ? 1 : 0 } $has, syscall(310, $id) == 1, $shows, $keep;
  print join(' ', $id, int($started * 1000 + $after / 1000), @is, $device, $mark), "\\n";
}`

type Four = [boolean, boolean, boolean, boolean]

/** What MARKS prints, one program in a line. */
export function marksIn(out: string): Map<number, Marked> {
  return new Map(
    out.split('\n').flatMap((line): [number, Marked][] => {
      const said = /^(\d+) (\d+) ([01](?: [01]){3}) (\S+) (\S+)$/.exec(line)
      const [, id, started, is = '', device = '', mark = ''] = said ?? []
      if (id === undefined) return []
      const [terminal, bySystem, shows, keep] = is.split(' ').map((one) => one === '1') as Four
      const simulator = device === '-' ? null : A_SIMULATOR.test(device) ? device : ''
      const known = { terminal, bySystem, simulator, shows, keep }
      return [[Number(id), { started: Number(started), over: false, mark: A_MARK.test(mark) ? mark : null, ...known }]]
    }),
  )
}

/** The ends in what `lsof -iTCP -Fpn` prints: `p` and the id of a program, and then `n` and the name of each. */
export function macTcpIn(out: string): End[] {
  let id = 0
  return out.split('\n').flatMap((line) => {
    if (line.startsWith('p')) id = Number(line.slice(1))
    if (!line.startsWith('n')) return []
    const [own = '', other = null] = line.slice(1).split('->')
    return [{ ids: [id], own, other }]
  })
}

/**
 * What `lsof -U -Fpdn` prints: of each socket its own address (`d`), and its name or the address of the other end
 * (`n->…`). Only the end of a server has a name, also for each connection that it took.
 */
export function macSocketsIn(out: string): Pick<Around, 'uses' | 'sockets'> {
  const named = new Map<string, number[]>()
  const clients: { id: number; to: string }[] = []
  let [id, address] = [0, '']
  for (const line of out.split('\n')) {
    const value = line.slice(1)
    if (line.startsWith('p')) id = Number(value)
    else if (line.startsWith('f')) address = ''
    else if (line.startsWith('d')) address = value
    else if (line.startsWith('n->')) clients.push({ id, to: value.slice(2) })
    else if (line.startsWith('n/')) named.set(address, [...(named.get(address) ?? []), id])
  }
  return {
    uses: clients.flatMap(({ id, to }) => (named.get(to) ?? []).map((of): Use => ({ to: of, by: id }))),
    sockets: new Set([...named.values()].flat()),
  }
}

/** `netstat -anp tcp`, which writes a port after a full stop. Something always listens, or macOS kept the list back. */
export const macEndedIn = (out: string): Set<number> | null =>
  /^tcp.*\sLISTEN\b/m.test(out)
    ? endedAt(out.matchAll(/^tcp\w*\s+\d+\s+\d+\s+(\S+)\.(\d+)\s+(\S+)\.(\d+)\s+TIME_WAIT\b/gm), 10)
    : null

/** The apps in what `lsappinfo list` prints that the user sees: all but those that say they are only in the background. */
export function macWindowsIn(out: string): Set<number> {
  const all = [...out.matchAll(/^\s*pid = (\d+)\b.*?\btype="(\w+)"/gm)]
  return new Set(all.filter(([, , type]) => type !== 'BackgroundOnly').map(([, id]) => Number(id)))
}

/**
 * Who uses what of a Mac, from what `lsof` says of TCP and of sockets, and `lsappinfo`. Something always listens, some
 * program always has a socket, and an app always a window: where there is none, it was not said, and nobody can tell.
 */
export function macAroundIn(tcp: string, sockets: string, apps: string): Around | null {
  const [ends, named, windows] = [macTcpIn(tcp), macSocketsIn(sockets), macWindowsIn(apps)]
  if (ends.length === 0 || sockets.trim() === '' || windows.size === 0) return null
  const { uses, ...joined } = joinedTcp(ends)
  return { ...joined, windows, sockets: named.sockets, uses: [...uses, ...named.uses] }
}

/** `xcrun simctl list devices booted --json`. */
export function simulatorIdsIn(out: string): { id: string; name: string }[] {
  const { devices } = JSON.parse(out) as { devices: Record<string, { udid: string; name: string; state: string }[]> }
  return Object.values(devices)
    .flat()
    .filter(({ state, udid }) => state === 'Booted' && A_SIMULATOR.test(udid))
    .map(({ udid: id, name }) => ({ id, name }))
}

const uid = process.getuid?.() ?? -1
const signal: MarkEyes['signal'] = (id, signal) => {
  // Never 0 or less, which would be a whole group or everything.
  if (Number.isSafeInteger(id) && id > 1) process.kill(id, signal)
}

const mac: MarkEyes = {
  signal,
  // Nothing of the environment of the engine changes what the script does.
  marks: () => orNull(said(systemProgram('perl'), ['-e', MARKS], { ...quick, env: {} }).then(marksIn)),
  async around() {
    const lsof = (args: string[]) => said(systemProgram('lsof'), ['-nP', '-a', '-u', String(uid), ...args], quick)
    const all = await orNull(
      Promise.all([
        lsof(['-iTCP', '-sTCP:LISTEN,ESTABLISHED', '-Fpn']),
        lsof(['-U', '-Fpdn']),
        said(systemProgram('lsappinfo'), ['list'], quick),
      ]),
    )
    return all && macAroundIn(...all)
  },
  ended: () => orNull(said(systemProgram('netstat'), ['-anp', 'tcp'], quick).then(macEndedIn)),
  async simulators() {
    const simctl = (args: string[]) => said(systemProgram('xcrun'), ['simctl', ...args], quick)
    const found = await orNull(simctl(['list', 'devices', 'booted', '--json']).then(simulatorIdsIn))
    if (!found) return null
    return Promise.all(
      found.map(async (one) => {
        // One without a variable says nothing, or that there is none.
        const of = async (name: string) => (await simctl(['getenv', one.id, name]).catch(() => '')).trim()
        const mark = await of(TASK_MARK)
        if (!A_MARK.test(mark)) return { ...one, mark: null, keep: false }
        return { ...one, mark, keep: isKept(await of(KEEP_MARK)) }
      }),
    )
  },
  async shutDown(simulator) {
    await said(systemProgram('xcrun'), ['simctl', 'shutdown', simulator], { ms: 60_000 })
  },
}

// ---- Linux ----

/** The unit of time in /proc, see `TICKS` in computer-look.ts. */
const TICKS = 100

/** The unit of systemd that a program is in, from its /proc/<id>/cgroup, like "foo.service". Empty without systemd. */
export const unitIn = (cgroup: string): string =>
  /^(?:0:|\d+:name=systemd):.*\/([^/\n]+)$/m.exec(cgroup)?.[1]?.trim() ?? ''

/**
 * A program from its /proc/<id>/stat, environ and cgroup, on a computer that started at this time. What an agent leaves
 * stays in the unit in which the engine was (`ownUnit`). Another service was started by systemd, also where it has the
 * mark because somebody gave all services the environment of a task, like `dbus-update-activation-environment --all`.
 */
export function linuxMarkIn(
  stat: string,
  environ: string,
  cgroup: string,
  startedUp: number,
  ownUnit: string,
): Marked | null {
  // The name is in brackets and may have some itself, so the numbers begin after the last one.
  const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
  const [terminal, started] = [Number(fields[4] ?? Number.NaN), Number(fields[19] ?? Number.NaN)]
  if (!Number.isFinite(terminal) || !Number.isFinite(started)) return null
  const env = environ.split('\0')
  const of = (name: string) => env.find((each) => each.startsWith(`${name}=`))?.slice(name.length + 1) ?? ''
  const unit = unitIn(cgroup)
  return {
    started: Math.round(startedUp + (started * 1000) / TICKS),
    over: /^[ZXx]/.test(fields[0] ?? ''),
    mark: A_MARK.test(of(TASK_MARK)) ? of(TASK_MARK) : null,
    shows: env.some((each) => /^[A-Za-z_]\w*=/.test(each)),
    keep: isKept(of(KEEP_MARK)),
    terminal: terminal !== 0,
    bySystem: unit.endsWith('.service') && unit !== ownUnit && !/^user@\d+\.service$/.test(unit),
    simulator: null,
  }
}

/** `ss -tanpH`: the state, two queues, the own end, the other one, and who has it. */
export function linuxTcpIn(out: string): End[] {
  return out.split('\n').flatMap((line) => {
    const [state = '', , , own = '', other = ''] = line.trim().split(/\s+/)
    if (state !== 'LISTEN' && state !== 'ESTAB') return []
    // Of another user it does not say who that is.
    const ids = numbersOf(line)
    return [{ ids: ids.length > 0 ? ids : [0], own, other: state === 'LISTEN' ? null : other }]
  })
}

/** /proc/net/tcp and tcp6, which write addresses, ports and states in hexadecimal: 06 has ended, and 0A listens. */
export const linuxEndedIn = (out: string): Set<number> | null =>
  /^\s*\d+: \S+ \S+ 0A /m.test(out)
    ? endedAt(out.matchAll(/^\s*\d+: ([\dA-F]+):([\dA-F]{4}) ([\dA-F]+):([\dA-F]{4}) 06 /gm), 16)
    : null

/** What shows the windows of a program on Linux, by the name of its socket: X11 and Wayland. */
const SCREEN = /\.X11-unix\/X\d+$|\/wayland-\d+$/

/** `ss -xanpH`: both ends of a connection have a number, and that of a server has a name. */
export function linuxSocketsIn(out: string): Pick<Around, 'uses' | 'windows' | 'sockets'> {
  const all = out.split('\n').flatMap((line) => {
    const [, name = '', own = '', other = ''] =
      /^u_\w+\s+\S+\s+\d+\s+\d+\s+(.*?)\s+(\d+)\s+\S.*?\s+(\d+)(?:\s+users:\(.*)?\s*$/.exec(line.trim()) ?? []
    return own ? [{ name: name === '*' ? '' : name, own, other, ids: numbersOf(line) }] : []
  })
  const byNumber = new Map(all.map((one) => [one.own, one]))
  const [uses, windows, sockets] = [[] as Use[], new Set<number>(), new Set<number>()]
  for (const { name, other, ids } of all) {
    if (name) for (const id of ids) sockets.add(id)
    if (!name || other === '0') continue
    const clients = byNumber.get(other)?.ids ?? []
    if (SCREEN.test(name)) for (const id of clients) windows.add(id)
    for (const to of ids) for (const by of clients.length > 0 ? clients : [0]) uses.push({ to, by })
  }
  return { uses, windows, sockets }
}

/** Who uses what of a Linux, from what `ss` says of TCP and of sockets, of which there are always some, as on a Mac. */
export function linuxAroundIn(tcp: string, sockets: string): Around | null {
  const ends = linuxTcpIn(tcp)
  if (ends.length === 0 || sockets.trim() === '') return null
  const [{ uses, ...joined }, named] = [joinedTcp(ends), linuxSocketsIn(sockets)]
  return { ...joined, ...named, uses: [...uses, ...named.uses] }
}

async function linuxMarks(): Promise<Map<number, Marked>> {
  const startedUp = Date.now() - uptime() * 1000
  const read = (path: string) => readFile(path, 'utf8')
  const ownUnit = unitIn((await orNull(read('/proc/self/cgroup'))) ?? '')
  const ids = (await readdir('/proc')).filter((name) => /^\d+$/.test(name))
  const found = await Promise.all(
    ids.map(async (id): Promise<[number, Marked][]> => {
      const stat = await orNull(read(`/proc/${id}/stat`))
      if (stat === null) return []
      // Of another user it says neither.
      const [environ, cgroup] = await Promise.all([
        orNull(read(`/proc/${id}/environ`)),
        orNull(read(`/proc/${id}/cgroup`)),
      ])
      const one = linuxMarkIn(stat, environ ?? '', cgroup ?? '', startedUp, ownUnit)
      return one ? [[Number(id), one]] : []
    }),
  )
  return new Map(found.flat())
}

const linux: MarkEyes = {
  signal,
  marks: () => orNull(linuxMarks()),
  async around() {
    const ss = (args: string) => said(systemProgram('ss'), [args], quick)
    const all = await orNull(Promise.all([ss('-tanpH'), ss('-xanpH')]))
    return all && linuxAroundIn(...all)
  },
  // A computer without IPv6 has no second one.
  ended: () =>
    orNull(
      Promise.all([readFile('/proc/net/tcp', 'utf8'), readFile('/proc/net/tcp6', 'utf8').catch(() => '')]).then((all) =>
        linuxEndedIn(all.join('\n')),
      ),
    ),
  simulators: () => Promise.resolve([]),
  shutDown: () => Promise.reject(new Error('There are no simulators of Apple here')),
}

/**
 * How this computer is looked at, `null` where nothing has to be: on Windows each program of an agent is in a job, which
 * ends it with its agent, and the system tells no one the environment of a program.
 */
export const markEyes = (): MarkEyes | null => (isWindows ? null : process.platform === 'darwin' ? mac : linux)
