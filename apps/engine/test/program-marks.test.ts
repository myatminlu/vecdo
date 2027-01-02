import { once } from 'node:events'
import { connect } from 'node:net'
import { createInterface } from 'node:readline'
import { expect, onTestFinished, test, vi } from 'vitest'
import { isWindows } from '../src/platform.ts'
import { spawn } from '../src/processes.ts'
import {
  joinedTcp,
  KEEP_MARK,
  linuxAroundIn,
  linuxEndedIn,
  linuxMarkIn,
  linuxSocketsIn,
  linuxTcpIn,
  macAroundIn,
  macEndedIn,
  macSocketsIn,
  macTcpIn,
  macWindowsIn,
  markEyes,
  marksIn,
  marksOf,
  simulatorIdsIn,
  TASK_MARK,
  unitIn,
  unmark,
} from '../src/program-marks.ts'
import { temporaryFolder } from './helpers.ts'

// How Vecdo knows which program a task started, and who uses what of this computer: what the small programs of each
// system say, and one look at a program that this test starts itself. No other program is ended here.

const CHAT = '0b9e6c1e-8d0c-4d0e-9d3a-0d6f0a3f2b11'

test('a mark is that of one chat of one Vecdo', () => {
  const [here, elsewhere] = [marksOf(temporaryFolder()), marksOf(temporaryFolder())]
  const { [TASK_MARK]: mark = '', ...others } = here.of(CHAT)
  expect(mark).toMatch(new RegExp(`^[0-9a-f]{12}:${CHAT}$`))
  expect(here.chatOf(mark)).toBe(CHAT)
  // A copy of the data, or an engine of a test, has the same chats.
  expect(elsewhere.chatOf(mark)).toBeNull()
  expect(here.chatOf(null)).toBeNull()
  expect(here.chatOf(CHAT)).toBeNull()
  // `simctl boot` hands this on to a simulator of Apple, which are only on a Mac.
  expect(others).toEqual(process.platform === 'darwin' ? { [`SIMCTL_CHILD_${TASK_MARK}`]: mark } : {})
  // Nothing else than an id comes into an environment.
  expect(here.of('a chat')).toEqual({})
  expect(here.of('x\nPATH=/tmp')).toEqual({})
})

test('an engine that an agent started hands on no mark of that one', () => {
  const env = { HOME: '/Users/saya', ...marksOf(temporaryFolder()).of(CHAT), [KEEP_MARK]: '1' }
  unmark(Object.assign(env, { [`SIMCTL_CHILD_${TASK_MARK}`]: 'x', [`SIMCTL_CHILD_${KEEP_MARK}`]: '1' }))
  expect(env).toEqual({ HOME: '/Users/saya' })
})

const A = `aaaaaaaaaaaa:${CHAT}`

test('macOS: the marks of all programs, and nothing else of their environments', () => {
  const device = '5C1F2E0A-3B7D-4C55-9A11-0123456789AB'
  const found = marksIn(`501 1798800000123 0 0 1 0 - ${A}
502 1798800000456 1 0 1 1 - -
1 1798000000000 0 1 0 0 ${device} -
503 1798800000789 0 0 1 0 - PATH=/usr/bin
not a line of it
504 1798800000789 0 0 1 0
505 1798800000789 0 1 0 0 ? -`)
  const none = {
    ...{ over: false, mark: null, shows: false, keep: false },
    ...{ terminal: false, bySystem: false, simulator: null },
  }
  expect([...found]).toEqual([
    [501, { ...none, started: 1_798_800_000_123, mark: A, shows: true }],
    [502, { ...none, started: 1_798_800_000_456, terminal: true, shows: true, keep: true }],
    [1, { ...none, started: 1_798_000_000_000, bySystem: true, simulator: device }],
    // What does not look like a mark is none.
    [503, { ...none, started: 1_798_800_000_789, shows: true }],
    // A simulator of which nothing says which one it is.
    [505, { ...none, started: 1_798_800_000_789, bySystem: true, simulator: '' }],
  ])
})

test('who listens, who is connected to it, and who to another computer', () => {
  const mac = macTcpIn(`p10
f20
n*:5173
f21
n127.0.0.1:5173->127.0.0.1:61000
f22
n192.168.1.7:5173->192.168.1.20:50111
p11
f9
n127.0.0.1:61000->127.0.0.1:5173
p12
f5
n192.168.1.7:61002->203.0.113.9:443
p13
f5
n192.168.1.7:61003->203.0.113.10:5432
p14
f5
n[::1]:61004->[::1]:3000
f6
n[::1]:9229
`)
  const { listens, uses, clients, abroad } = joinedTcp(mac)
  expect([...listens]).toEqual([
    [10, [5173]],
    [14, [9229]],
  ])
  // A phone in the same network is somebody whom the system does not name.
  expect(uses).toEqual([
    { to: 10, by: 11 },
    { to: 10, by: 0 },
  ])
  // Not one that uses a database elsewhere, nor one whose server on this computer is of another user.
  expect([...abroad]).toEqual([12])
  // All of them are connected to something, which a server is not by those who are connected to it.
  expect([...clients]).toEqual([11, 12, 13, 14])

  const linux = joinedTcp(
    linuxTcpIn(`LISTEN 0      511                *:3000             *:*     users:(("node",pid=20,fd=18))
LISTEN 0      511        127.0.0.1:5432       0.0.0.0:*
ESTAB  0      0      [::ffff:127.0.0.1]:3000  [::ffff:127.0.0.1]:40100 users:(("node",pid=20,fd=21))
ESTAB  0      0          127.0.0.1:40100     127.0.0.1:3000  users:(("curl",pid=21,fd=5),("sh",pid=22,fd=5))
ESTAB  0      0          127.0.0.1:5432      127.0.0.1:40101
ESTAB  0      0          127.0.0.1:40101     127.0.0.1:5432  users:(("node",pid=20,fd=22))
TIME-WAIT 0   0          127.0.0.1:3000      127.0.0.1:40102`),
  )
  expect([...linux.listens]).toEqual([
    [20, [3000]],
    // Of another user it does not say who that is.
    [0, [5432]],
  ])
  expect(linux.uses).toEqual([
    { to: 20, by: 21 },
    { to: 20, by: 22 },
    { to: 0, by: 20 },
  ])
  expect(linux.abroad.size).toBe(0)
})

const MAC_SOCKETS = `p30
f5
d0xaa
n/tmp/vecdo/app.sock
f6
d0xbb
n/tmp/vecdo/app.sock
p31
f3
d0xcc
n->0xbb
p32
f3
d0xdd
n->0xee`

const LINUX_SOCKETS = `u_str LISTEN 0      511    /tmp/app.sock 1001            * 0     users:(("node",pid=30,fd=18))
u_str ESTAB  0      0      /tmp/app.sock 1002            * 1003  users:(("node",pid=30,fd=19))
u_str ESTAB  0      0                  * 1003            * 1002  users:(("curl",pid=31,fd=5))
u_str ESTAB  0      0      @/tmp/.X11-unix/X0 1004       * 1005  users:(("Xorg",pid=40,fd=9))
u_str ESTAB  0      0                  * 1005            * 1004  users:(("code",pid=41,fd=7))
u_str ESTAB  0      0      /run/user/1000/wayland-0 1006 * 1007
u_str ESTAB  0      0                  * 1007            * 1006  users:(("foot",pid=42,fd=7))
u_str ESTAB  0      0      /tmp/db.sock 1008             * 1009  users:(("postgres",pid=50,fd=8))
u_str ESTAB  0      0                  * 1009            * 1008`

test('who is connected by a socket in a folder, where only the server has a name', () => {
  // Which programs are asked that way counts too, because of who was there for a moment nothing is left to see.
  expect(macSocketsIn(MAC_SOCKETS)).toEqual({ uses: [{ to: 30, by: 31 }], sockets: new Set([30]) })

  const linux = linuxSocketsIn(LINUX_SOCKETS)
  expect(linux.uses).toContainEqual({ to: 30, by: 31 })
  // A program of another user, like of the system, is somebody too.
  expect(linux.uses).toContainEqual({ to: 50, by: 0 })
  expect([...linux.sockets]).toEqual([30, 40, 50])
  // What shows its windows through the screen of the user has some.
  expect([...linux.windows]).toEqual([41, 42])
})

test('where a part of it was not said, nobody can tell who uses what', () => {
  const tcp = 'p10\nf20\nn*:5173\nf21\nn127.0.0.1:5173->127.0.0.1:61000\np11\nf9\nn127.0.0.1:61000->127.0.0.1:5173'
  const apps = 'bundleID="com.google.Chrome"\n    pid = 401 type="Foreground" flavor=3'
  expect(macAroundIn(tcp, MAC_SOCKETS, apps)).toEqual({
    ...{ listens: new Map([[10, [5173]]]), clients: new Set([11]), abroad: new Set() },
    ...{ windows: new Set([401]), sockets: new Set([30]) },
    uses: [
      { to: 10, by: 11 },
      { to: 30, by: 31 },
    ],
  })
  for (const [one, other, third] of [
    ['', MAC_SOCKETS, apps],
    [tcp, '\n', apps],
    [tcp, MAC_SOCKETS, ''],
    // Nobody has a window, like where nobody is signed in.
    [tcp, MAC_SOCKETS, apps.replace('Foreground', 'BackgroundOnly')],
  ] as const)
    expect(macAroundIn(one, other, third)).toBeNull()

  const ss = `LISTEN 0 511 *:3000 *:* users:(("node",pid=20,fd=18))
ESTAB 0 0 [::ffff:192.168.1.7]:3000 [::ffff:192.168.1.7]:40100 users:(("node",pid=20,fd=21))
ESTAB 0 0 192.168.1.7:40100 192.168.1.7:3000 users:(("curl",pid=21,fd=5))`
  const linux = linuxAroundIn(ss, LINUX_SOCKETS)
  // An address of IPv4 is the same one where the server takes it by a socket of IPv6.
  expect(linux?.uses).toEqual([{ to: 20, by: 21 }, ...linuxSocketsIn(LINUX_SOCKETS).uses])
  expect(linux?.abroad.size).toBe(0)
  expect([...(linux?.sockets ?? [])]).toEqual([30, 40, 50])
  for (const [one, other] of [
    ['', LINUX_SOCKETS],
    [ss, ''],
  ] as const)
    expect(linuxAroundIn(one, other)).toBeNull()
})

test('where a connection has just ended', () => {
  const mac = `Active Internet connections (including servers)
Proto Recv-Q Send-Q  Local Address          Foreign Address        (state)
tcp4       0      0  127.0.0.1.5173         127.0.0.1.61010        TIME_WAIT
tcp6       0      0  ::1.61011              ::1.3000               TIME_WAIT
tcp4       0      0  192.168.1.7.61012      203.0.113.9.443        TIME_WAIT
tcp4       0      0  127.0.0.1.8080         127.0.0.1.61013        ESTABLISHED
tcp46      0      0  *.9000                 *.*                    LISTEN`
  // Of a connection on this computer either end may be that of the server. A page elsewhere is none of ours.
  expect([...(macEndedIn(mac) ?? [])]).toEqual([5173, 61010, 61011, 3000, 61012])
  // Nobody says that nobody was there: macOS keeps all of it back from a program that no one signed, without a word.
  expect(macEndedIn('')).toBeNull()
  expect(macEndedIn(mac.split('\n').slice(0, 2).join('\n'))).toBeNull()
  expect(macEndedIn(mac.replace(/TIME_WAIT/g, 'ESTABLISHED'))).toEqual(new Set())

  const linux = `  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 0100007F:1435 0100007F:EE52 06 00000000:00000000 03:00000ABC 00000000     0        0 0 3 0000000000000000
   1: 0100007F:0BB8 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 12345 1 0000000000000000
   2: 0701A8C0:EE53 090071CB:01BB 06 00000000:00000000 03:00000ABC 00000000     0        0 0 3 0000000000000000`
  expect([...(linuxEndedIn(linux) ?? [])]).toEqual([5173, 61010, 61011])
  expect(linuxEndedIn(linux.split('\n')[0] as string)).toBeNull()
  expect(linuxEndedIn(linux.replaceAll(' 06 ', ' 01 '))).toEqual(new Set())
})

test('macOS: the apps that the user sees', () => {
  const out = ` 1) "loginwindow" ASN:0x0-0x1001: (in front)
    bundleID="com.apple.loginwindow"
    pid = 400 type="UIElement" flavor=3 Version="9.0"
 2) "Google Chrome" ASN:0x0-0x2002:
    bundleID="com.google.Chrome"
    pid = 401 type="Foreground" flavor=3 Version="1"
 3) "helper" ASN:0x0-0x3003:
    bundleID=[ NULL ]
    pid = 402 !type="BackgroundOnly" flavor=3`
  expect([...macWindowsIn(out.replace('!type', 'type'))]).toEqual([400, 401])
})

test('macOS: the simulators that run', () => {
  const device = (udid: string, state: string) => ({ udid, name: 'iPhone 18', state })
  const [booted, other] = ['5C1F2E0A-3B7D-4C55-9A11-0123456789AB', '5C1F2E0A-3B7D-4C55-9A11-0123456789AC']
  const devices = {
    'com.apple.CoreSimulator.SimRuntime.iOS-27-0': [device(booted, 'Booted'), device(other, 'Shutdown')],
    // What is no id never comes into a command: `simctl shutdown all` would end those of the user too.
    'com.apple.CoreSimulator.SimRuntime.iOS-26-0': ['all', '--all', 'booted', 'x; rm'].map((id) =>
      device(id, 'Booted'),
    ),
  }
  expect(simulatorIdsIn(JSON.stringify({ devices }))).toEqual([{ id: booted, name: 'iPhone 18' }])
})

test('Linux: the mark of a program, its terminal, and whether systemd started it', () => {
  const stat = (terminal: number, started: number, state = 'S') =>
    `77 (node (x) y) ${state} 1 77 77 ${terminal} -1 4194304 1 0 0 0 5 3 0 0 20 0 11 0 ${started} 1000 200`
  const env = (...all: string[]) => `${all.join('\0')}\0`
  const [session, ours] = ['0::/user.slice/user-1000.slice/session-2.scope', 'vecdo.service']
  const marked = linuxMarkIn(stat(0, 1_234), env('HOME=/home/saya', `${TASK_MARK}=${A}`), session, 1_000_000, ours)
  expect(marked).toEqual({
    ...{ started: 1_012_340, over: false, mark: A, shows: true, keep: false },
    ...{ terminal: false, bySystem: false, simulator: null },
  })
  // One that has ended stays in the list until what started it asks how.
  expect(linuxMarkIn(stat(0, 1_234, 'Z'), '', session, 1_000_000, ours)).toMatchObject({ over: true, mark: null })
  const kept = linuxMarkIn(stat(34_816, 1), env(`${KEEP_MARK}=1`, `${TASK_MARK}=x y`), session, 0, ours)
  expect(kept).toMatchObject({ mark: null, keep: true, terminal: true })
  expect(linuxMarkIn(stat(0, 1), env(`${KEEP_MARK}=0`), session, 0, ours)?.keep).toBe(false)
  // Of another user it says neither.
  expect(linuxMarkIn(stat(0, 1), '', '', 0, '')).toMatchObject({ mark: null, shows: false, bySystem: false })
  expect(linuxMarkIn('', '', '', 0, '')).toBeNull()

  const bySystem = (cgroup: string, own = ours) => linuxMarkIn(stat(0, 1), '', cgroup, 0, own)?.bySystem
  // What an agent leaves stays in the unit of the engine, also when the engine is one of systemd itself.
  expect(bySystem('0::/user.slice/user-1000.slice/user@1000.service/app.slice/vecdo.service')).toBe(false)
  expect(bySystem('0::/user.slice/user-1000.slice/user@1000.service/app.slice/shop.service')).toBe(true)
  expect(bySystem('0::/system.slice/shop.service')).toBe(true)
  expect(bySystem('0::/user.slice/user-1000.slice/user@1000.service')).toBe(false)
  expect(bySystem('0::/user.slice/user-1000.slice/user@1000.service/app.slice/run-1.scope')).toBe(false)
  // The older cgroups, and a container without systemd.
  expect(unitIn('12:pids:/x\n1:name=systemd:/system.slice/shop.service\n')).toBe('shop.service')
  expect(unitIn('0::/')).toBe('')
})

/** Listens, says where, and ends each connection that says "end" itself, like a server without keep-alive. */
const SERVER = `const server = require('node:net').createServer((socket) => {
  socket.on('error', () => {})
  socket.on('data', () => socket.end('bye'))
}).listen(0, '127.0.0.1', () => console.log(server.address().port))`

/** A look takes less than a tenth of a second, but on a computer with much to do it may be many of them. */
const SOON = { timeout: 20_000, interval: 100 }

test('the eyes of this system know a program by its mark, whoever started it, and see who uses it', async () => {
  const eyes = markEyes()
  // There each program of an agent ends with it, in the job of its CLI.
  if (isWindows) return expect(eyes).toBeNull()
  if (!eyes) throw new Error('This system has eyes')
  const marks = marksOf(temporaryFolder())
  const env = { ...process.env, ...marks.of(CHAT), PASSWORD: 'hunter2' }
  // In a session of its own, as what an agent leaves running.
  const child = spawn(process.execPath, ['-e', SERVER, 'password=hunter2'], { env, detached: true })
  const { pid = 0 } = child
  onTestFinished(() => void child.kill('SIGKILL'))
  const startedBy = Date.now()
  const port = await new Promise<number>((resolve) => {
    createInterface({ input: child.stdout }).once('line', (line) => resolve(Number(line)))
  })

  const found = await vi.waitFor(async () => {
    const all = await eyes.marks()
    expect(all?.get(pid)).toBeDefined()
    return all
  }, SOON)
  const is = found?.get(pid)
  expect(marks.chatOf(is?.mark ?? null)).toBe(CHAT)
  expect(is).toMatchObject({ shows: true, keep: false, terminal: false, bySystem: false, simulator: null })
  expect(Math.abs((is?.started ?? 0) - startedBy)).toBeLessThan(3_000)
  // Only marks come back, never what else was there.
  expect(JSON.stringify([...(found ?? [])])).not.toContain('hunter2')

  const socket = connect(port, '127.0.0.1').resume()
  onTestFinished(() => void socket.destroy())
  await once(socket, 'connect')
  const around = await vi.waitFor(async () => {
    const seen = await eyes.around()
    expect(seen?.uses).toContainEqual({ to: pid, by: process.pid })
    return seen
  }, SOON)
  expect(around?.listens.get(pid)).toEqual([port])
  expect(around?.abroad.has(pid)).toBe(false)
  expect(around?.windows.has(pid)).toBe(false)

  // Somebody who was only there between two looks. macOS says nothing of it where a program that no one signed is among
  // those that led to this one, like a node of Homebrew, and then the engine has to know that it was not said.
  socket.end('end')
  await once(socket, 'close')
  if (process.env.CI || (await eyes.ended()) !== null)
    await vi.waitFor(async () => expect((await eyes.ended())?.has(port)).toBe(true), SOON)
  expect((await vi.waitFor(async () => (await eyes.around()) ?? expect.fail(), SOON)).uses).not.toContainEqual({
    ...{ to: pid, by: process.pid },
  })

  // Never a whole group, nor everything. No signal is real here, or a mistake would end all programs of whoever tests it.
  const kill = vi.spyOn(process, 'kill').mockReturnValue(true)
  for (const id of [0, 1, -1, -pid, 1.5, Number.NaN]) eyes.signal(id, 'SIGTERM')
  expect(kill).not.toHaveBeenCalled()
  kill.mockRestore()
  const gone = once(child, 'exit')
  eyes.signal(pid, 'SIGTERM')
  expect(await gone).toEqual([null, 'SIGTERM'])
  await vi.waitFor(async () => expect((await eyes.marks())?.has(pid)).toBe(false), SOON)
}, 120_000)

test('a long title, which a program writes over what it was started with, hides no wish to keep it', async () => {
  const eyes = markEyes()
  if (!eyes) return // on Windows nothing is looked at
  const marks = marksOf(temporaryFolder())
  const script = "process.title = 'x'.repeat(500); console.log('has it'); setInterval(() => {}, 1_000)"
  // Of its words one is left, so macOS counts some of the variables behind them as words.
  const env = { [KEEP_MARK]: '1', A: 'a', B: 'b', C: 'c', D: 'd', ...marks.of(CHAT) }
  const child = spawn(process.execPath, ['-e', script, 'a', 'b'], { env, detached: true })
  onTestFinished(() => void child.kill('SIGKILL'))
  await once(createInterface({ input: child.stdout }), 'line')
  const is = await vi.waitFor(async () => {
    const one = (await eyes.marks())?.get(child.pid ?? 0)
    return one ?? expect.fail()
  }, SOON)
  expect(marks.chatOf(is.mark)).toBe(CHAT)
  expect(is.keep).toBe(true)
}, 60_000)
