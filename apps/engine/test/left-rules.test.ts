import { leftHint, leftWords, startAgain, type TurnEvent } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import {
  isOfProject,
  isShared,
  leftSince,
  mayNeedData,
  namedIn,
  reaches,
  type Stays,
  type Tree,
  treesOf,
  usersOf,
  whyItStays,
} from '../src/left-rules.ts'
import { APP, ENGINE, type One, PretendComputer } from './pretend-left.ts'

// Which programs a task left running, and which of them are never stopped: pure rules over a computer that is made up.

const [MINE, OTHER, OTHER_VECDO] = ['a:mine', 'a:other', 'b:mine']
const chatOf = (mark: string | null) => (mark?.startsWith('a:') ? mark.slice(2) : null)
const WORK = '/work/shop'
/** When its agent worked: from a minute ago until now. Since then somebody else may have started something. */
const isFromTurn = (started: number) => started <= Date.now() + 1_000 && started > Date.now() - 60_000
const LATER = { started: Date.now() + 3_600_000 }

const computer = () => {
  const it = new PretendComputer()
  const leaves = (file: string, more: Partial<One> = {}) => it.start(file, { mark: MINE, folder: WORK, ...more })
  const trees = () => treesOf(it.seen(), chatOf, ENGINE)
  const only = (): Tree => {
    const [tree, ...others] = trees()
    if (!tree || others.length > 0) throw new Error(`There are ${trees().length}`)
    return tree
  }
  const work = { isPlace: (folder: string) => folder.startsWith('/work/'), isFromTurn }
  const why = (byHand = false): Stays | null => whyItStays(only(), it.seen(), chatOf, work, byHand)
  return { it, leaves, trees, only, why }
}
const idsOf = ({ all }: Tree) => all.map(({ id }) => id)

test('what a task left running is a tree from the first program on that nothing else of it started', () => {
  const { it, leaves, trees, why } = computer()
  // macOS does not show the environment of its own programs, like a shell.
  const shell = leaves('/bin/sh', { mark: null, shows: false })
  const npm = leaves('/opt/homebrew/bin/node', { parent: shell })
  const server = leaves('/opt/homebrew/bin/node', { parent: npm, listens: [5173] })
  expect(trees()).toMatchObject([{ chatId: 'mine', top: { id: shell } }])
  expect(trees().map(idsOf)).toEqual([[shell, npm, server]])
  expect(why()).toBeNull()
  // What the user runs beside it is in none.
  it.start('/opt/homebrew/bin/node', { folder: WORK, listens: [3000] })
  expect(trees().map(idsOf)).toEqual([[shell, npm, server]])
})

test('what an agent that works runs, and the commands of the engine itself, are left to the engine', () => {
  const { leaves, trees } = computer()
  const agent = leaves('/Users/saya/.local/bin/claude', { parent: ENGINE })
  leaves('/opt/homebrew/bin/node', { parent: agent, listens: [5173] })
  expect(trees()).toEqual([])
  // Nor is an engine that an agent started and that leads to this one, however that came.
  const { it, trees: others } = computer()
  const outer = it.start('/opt/homebrew/bin/node', { mark: MINE })
  it.all.set(APP, { ...(it.all.get(APP) as One), parent: outer })
  expect(others()).toEqual([])
})

test('below the systemd of the user, and in a container, a tree begins with its own first program', () => {
  const { it, leaves, trees } = computer()
  const systemd = it.start('/usr/lib/systemd/systemd', { shows: false })
  const server = leaves('/usr/bin/node', { parent: systemd, listens: [5173] })
  expect(trees().map(({ top }) => top.id)).toEqual([server])
  // Where what led to it is gone for the system, and where it goes round, which nobody can follow.
  const lost = leaves('/usr/bin/node', { parent: 99_999, listens: [5174] })
  leaves('/usr/bin/node', { id: 901, parent: 902 })
  leaves('/usr/bin/node', { id: 902, parent: 901 })
  expect(trees().map(({ top }) => top.id)).toEqual([server, lost])
})

test('an engine that is the first program of a container gets all that lost its parent, so nothing there is left', () => {
  const { it, leaves } = computer()
  const agent = leaves('/usr/bin/claude')
  const server = leaves('/usr/bin/node', { parent: agent, listens: [5173] })
  it.ends(agent)
  expect(it.all.get(server)?.parent).toBe(1)
  expect(treesOf(it.seen(), chatOf, 1)).toEqual([])
  expect(treesOf(it.seen(), chatOf, ENGINE)).toHaveLength(1)
})

test('a part that has ended, and that nothing asked how, is none of the tree any more', () => {
  const { it, leaves, trees, why } = computer()
  const npm = leaves('/opt/homebrew/bin/node')
  const server = leaves('/opt/homebrew/bin/node', { parent: npm, listens: [5173] })
  const build = leaves('/opt/homebrew/bin/esbuild', { parent: npm, lingers: true })
  expect(trees().map(idsOf)).toEqual([[npm, server, build]])
  it.ends(build)
  expect(it.seen().programs.all.map(({ id }) => id)).toContain(build)
  expect(trees().map(idsOf)).toEqual([[npm, server]])
  expect(why()).toBeNull()
})

test('another program that got the number of one that ended has not its mark', () => {
  const { it, leaves, trees } = computer()
  const server = leaves('/usr/bin/node', { listens: [5173] })
  const seen = it.seen()
  const marks = new Map(seen.marks)
  const is = marks.get(server)
  if (!is) throw new Error('It has one')
  // What the two looks of the system say of one number is of two programs, which began at other times.
  marks.set(server, { ...is, started: is.started + 60_000 })
  expect(treesOf({ ...seen, marks }, chatOf, ENGINE)).toEqual([])
  // One that says it only to the second is the same.
  marks.set(server, { ...is, started: is.started + 999 })
  expect(treesOf({ ...seen, marks }, chatOf, ENGINE)).toHaveLength(1)
  expect(trees()).toHaveLength(1)
})

test.each<[string, string, Partial<One>, Stays | null]>([
  ['a server', '/opt/homebrew/bin/node', { listens: [5173] }, null],
  ['a server in a folder below', '/opt/homebrew/bin/node', { listens: [5173], folder: '/work/shop/apps/web' }, null],
  ['a database at its port', '/opt/pg/bin/postgres', { listens: [5433] }, null],
  ['what has no port, whatever it is called', '/opt/pg/bin/postgres', {}, 'job'],
  ['a browser without a window', '/work/shop/chrome-headless-shell', {}, null],
  ['an emulator', '/Users/saya/Library/Android/sdk/emulator/qemu/darwin-aarch64/qemu-system-aarch64', {}, null],
  ['what nobody can connect to, like a test run or a render', '/opt/homebrew/bin/node', {}, 'job'],
  ['another user as whom it runs', '/usr/bin/node', { listens: [80], own: false }, 'guest'],
  ['what the system keeps running', '/usr/bin/node', { listens: [80], bySystem: true }, 'system'],
  ['somebody who sits before its terminal', '/usr/bin/node', { listens: [80], terminal: true }, 'terminal'],
  ['what its agent was told to keep', '/usr/bin/node', { listens: [80], keep: true }, 'kept'],
  ['the shells of others', '/opt/homebrew/bin/tmux', { listens: [80] }, 'machine'],
  ['what containers run in', '/opt/homebrew/bin/limactl', { listens: [80] }, 'machine'],
  ['the machine of a user, by QEMU', '/opt/homebrew/bin/qemu-system-aarch64', { listens: [80] }, 'machine'],
  ['what holds all devices of Android', '/Users/saya/sdk/platform-tools/adb', { listens: [5037] }, 'machine'],
  ['what works elsewhere, so that it was set up', '/usr/bin/node', { listens: [80], folder: '/dev/shop' }, 'elsewhere'],
  ['a folder that the system does not say', '/usr/bin/node', { listens: [80], folder: null }, 'elsewhere'],
  ['Jupyter, whose kernels have all only in the memory', '/usr/bin/python3', { listens: [8888] }, 'data'],
  ['a chain of Ethereum for tests', '/Users/saya/.foundry/bin/anvil', { listens: [8545] }, 'data'],
  ['what began when nobody worked there', '/usr/bin/node', { listens: [80], ...LATER }, 'foreign'],
])('%s', (_, file, more, stays) => {
  const { it, leaves, why, trees } = computer()
  const one = leaves(file, more)
  if (!it.all.get(one)?.own) {
    // Of somebody else the system says no mark, and below a task nothing of it is known.
    const top = leaves('/usr/bin/node', { listens: [3000] })
    it.all.set(one, { ...(it.all.get(one) as One), parent: top })
    expect(trees().map(idsOf)).toEqual([[top, one]])
  }
  expect(why()).toBe(stays)
  // For the user who ends it by hand all of that is the same, but for what its agent was told to keep.
  expect(why(true)).toBe(stays === 'kept' ? null : stays)
})

test.each<[string, Partial<One>, Stays | null]>([
  ['nothing else', { listens: [5173] }, null],
  ['nobody who can connect to it', {}, 'job'],
  ['data that is only in the memory', { listens: [8888] }, 'data'],
  ['a terminal before which somebody sits', { listens: [80], terminal: true }, 'terminal'],
  ['somebody else as whom it runs', { listens: [80], own: false }, 'guest'],
  ['another chat that had it started', { listens: [80], mark: OTHER }, 'guest'],
  ['a folder in which no task works', { listens: [80], folder: '/dev/shop' }, 'elsewhere'],
])('by hand what its agent was told to keep has this behind it: %s', (_, more, stays) => {
  const { leaves, why } = computer()
  leaves('/usr/bin/node', { parent: leaves('/usr/bin/node', { keep: true }), keep: true, ...more })
  expect(why()).toBe('kept')
  expect(why(true)).toBe(stays)
})

test('only what servers of databases are called says that one has data, never what is only called alike', () => {
  const of = (file: string, more: Partial<One> = {}) => {
    const { it, leaves, only, why } = computer()
    const id = leaves(file, more)
    if (more.listens === undefined) it.sockets.add(id)
    return { why: why(), isOfProject: isOfProject(only(), it.seen().around) }
  }
  const servers = ['postgres', 'mysqld', 'mariadbd', 'mongod', 'redis-server', 'clickhouse-server', 'minio']
  for (const name of [...servers, 'arangod', 'rethinkdb', 'keydb-server', 'dragonfly', 'qdrant', 'weaviate'])
    expect(of(`/opt/homebrew/bin/${name}`, { listens: [61_234] })).toEqual({ why: null, isOfProject: true })
  for (const name of ['meilisearch', 'typesense-server'])
    expect(of(`/opt/homebrew/bin/${name}`, { listens: [61_234] })).toEqual({ why: null, isOfProject: true })
  // At work, like a copy of a whole database, also when they have a socket of their own.
  for (const name of ['mysqldump', 'mysqld_safe', 'mongodump', 'mongosh', 'pg_dump', 'redis-cli', 'beam.smp'])
    expect(of(`/opt/homebrew/bin/${name}`)).toEqual({ why: 'job', isOfProject: false })
})

test('a database that is also asked by its socket stays, because nobody sees who was there for a moment', () => {
  const { it, leaves, why } = computer()
  const database = leaves('/opt/pg/bin/postgres', { listens: [5433] })
  expect(why()).toBeNull()
  it.sockets.add(database)
  expect(why()).toBe('socket')
  // Also one that has nothing else.
  Object.assign(it.all.get(database) ?? {}, { listens: [] })
  expect(why()).toBe('socket')

  // A server that has one beside its port, like for its own parts, is none. Nor is what starts one with its database.
  const other = computer()
  const server = other.leaves('/opt/homebrew/bin/node', { listens: [5173] })
  other.it.sockets.add(server)
  expect(other.why()).toBeNull()
  other.it.sockets.add(other.leaves('/opt/pg/bin/postgres', { parent: server, listens: [5433] }))
  expect(other.why()).toBeNull()
})

test('what may ask a database without being connected to it at the moment', () => {
  const of = (file: string, more: Partial<One> = {}, below?: [string, Partial<One>]) => {
    const { it, leaves, only } = computer()
    const top = leaves(file, more)
    if (below) leaves(below[0], { parent: top, ...below[1] })
    return mayNeedData(only(), it.seen().around)
  }
  const postgres: [string, Partial<One>] = ['/opt/pg/bin/postgres', { listens: [5433] }]
  expect(of('/opt/homebrew/bin/node', { listens: [5173] })).toBe(true)
  expect(of('/opt/homebrew/bin/node')).toBe(true)
  // A server that began its database itself asks others as well, but what only led to one does not.
  expect(of('/opt/homebrew/bin/node', { listens: [5173] }, postgres)).toBe(true)
  expect(of('/bin/sh', {}, postgres)).toBe(false)
  expect(of(...postgres)).toBe(false)
  expect(of('/usr/bin/java', { listens: [9200] })).toBe(false)
  for (const file of [
    '/work/shop/chrome-headless-shell',
    '/sdk/platform-tools/adb',
    '/sdk/emulator/qemu-system-x86_64',
  ])
    expect(of(file, { listens: [5554] })).toBe(false)
})

test('a program with a window stays, with all that belongs to it', () => {
  const { it, leaves, why } = computer()
  const electron = leaves('/work/shop/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron', {
    listens: [1],
  })
  const helper = leaves('/work/shop/node_modules/electron/dist/Electron Helper', { parent: electron })
  expect(why()).toBeNull()
  it.windows.add(helper)
  expect(why()).toBe('window')
})

test('a tree with a part of somebody else stays whole', () => {
  const part = (more: Partial<One>) => {
    const { leaves, why } = computer()
    const top = leaves('/opt/homebrew/bin/node', { listens: [5173] })
    const middle = leaves('/bin/sh', { parent: top, mark: null, shows: false })
    leaves('/opt/homebrew/bin/node', { parent: middle, listens: [5174], ...more })
    return why()
  }
  expect(part({})).toBeNull()
  // Of another chat of this Vecdo. It may end before the rest does.
  expect(part({ mark: OTHER })).toBe('guest')
  // A Vecdo that the task itself started, like for a test, with what that one's agents run.
  expect(part({ mark: OTHER_VECDO })).toBeNull()
  // What started it left the mark out, like turbo does, while the agent worked. Since then the user may have asked what the
  // task left for something, like the daemon of pm2.
  expect(part({ mark: null })).toBeNull()
  expect(part({ mark: null, ...LATER })).toBe('guest')
  // With the mark it is of the task also later, like a server that starts itself anew when a file changes.
  expect(part({ ...LATER })).toBeNull()
  // What serves something elsewhere was set up there, and what left the mark out may have been. What only helps was not.
  expect(part({ folder: '/dev/shop' })).toBe('elsewhere')
  expect(part({ mark: null, listens: [], folder: '/dev/shop' })).toBe('elsewhere')
  expect(part({ listens: [], folder: '/dev/shop' })).toBeNull()
  // Only the `adb` that all share is left alone, and not one that somebody began for itself.
  expect(part({ file: '/sdk/platform-tools/adb' })).toBeNull()

  // What began with an environment that has no mark did not come from the task, whatever it started later.
  const { leaves, why } = computer()
  const top = leaves('/opt/homebrew/bin/node', { mark: null, listens: [5173] })
  leaves('/opt/homebrew/bin/node', { parent: top })
  expect(why()).toBe('foreign')
  const other = computer()
  const above = other.leaves('/opt/homebrew/bin/node', { mark: OTHER_VECDO, listens: [5173] })
  other.leaves('/opt/homebrew/bin/node', { parent: above })
  expect(other.why()).toBe('foreign')
  // Nor what runs as another user, like by `sudo`, whatever it began.
  const root = computer()
  const sudo = root.it.start('/usr/bin/sudo', { own: false })
  root.leaves('/opt/homebrew/bin/node', { parent: sudo, listens: [80] })
  expect(root.why()).toBe('foreign')
})

test('a part of which the system says nothing lets all of it stay', () => {
  const { it, leaves, only } = computer()
  const top = leaves('/opt/homebrew/bin/node', { listens: [5173] })
  const below = leaves('/opt/homebrew/bin/node', { parent: top })
  const seen = it.seen()
  const marks = new Map(seen.marks)
  marks.delete(below)
  const work = { isPlace: () => true, isFromTurn }
  expect(whyItStays(only(), { ...seen, marks }, chatOf, work)).toBe('unknown')
})

test('who is connected from outside, and who may reach it from another computer', () => {
  const { it, leaves, only } = computer()
  const npm = leaves('/opt/homebrew/bin/node')
  const server = leaves('/opt/homebrew/bin/node', { parent: npm, listens: [5173] })
  const worker = leaves('/opt/homebrew/bin/node', { parent: npm })
  const chrome = it.start('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
  it.use(server, worker)
  const users = () => [...usersOf(only(), it.seen())]
  const shared = () => isShared(only(), it.seen().around)
  expect(users()).toEqual([])
  it.use(server, chrome)
  // Another computer is somebody whom the system does not name.
  it.use(server, 0)
  expect(users()).toEqual([chrome, 0])
  expect(shared()).toBe(false)
  it.abroad.add(worker)
  expect(shared()).toBe(true)
  it.abroad.clear()
  const tunnel = leaves('/opt/homebrew/bin/cloudflared', { parent: npm })
  expect(shared()).toBe(true)
  it.ends(tunnel)
  expect(shared()).toBe(false)
  // What a browser without a window is connected to says nothing of it.
  const browser = computer()
  browser.it.abroad.add(browser.leaves('/work/shop/chrome-headless-shell'))
  expect(isShared(browser.only(), browser.it.seen().around)).toBe(false)
})

test('what is connected to something itself may be at work while it waits for an answer', () => {
  const { it, leaves, only } = computer()
  const shell = leaves('/bin/sh')
  const script = leaves('/opt/homebrew/bin/node', { parent: shell })
  const may = () => reaches(only(), it.seen())
  expect(may()).toBe(false)
  // To a database elsewhere, or a page of this computer.
  it.clients.add(script)
  expect(may()).toBe(true)
  it.clients.clear()
  // By a socket, only to what is known as a database: a helper that tells of changed files has everybody connected.
  const watchman = it.start('/opt/homebrew/bin/watchman')
  it.byFile.push({ to: watchman, by: script })
  expect(may()).toBe(false)
  it.byFile.push({ to: it.start('/opt/pg/bin/postgres'), by: script })
  expect(may()).toBe(true)
  // Who is connected to it says nothing of that.
  const other = computer()
  const server = other.leaves('/opt/homebrew/bin/node', { listens: [5173] })
  other.it.use(server, other.it.start('/usr/bin/curl'))
  expect(reaches(other.only(), other.it.seen())).toBe(false)
  // Nor does a database that somebody else asks.
  other.it.byFile.push({ to: other.it.start('/opt/pg/bin/postgres'), by: other.it.start('/opt/pg/bin/psql') })
  expect(reaches(other.only(), other.it.seen())).toBe(false)
})

test('adb, which holds every emulator, uses one only while somebody uses adb', () => {
  const { it, leaves, only } = computer()
  const emulator = leaves('/sdk/emulator/qemu/darwin-aarch64/qemu-system-aarch64', { listens: [5554, 5555] })
  const adb = it.start('/sdk/platform-tools/adb', { listens: [5037] })
  it.use(emulator, adb)
  expect([...usersOf(only(), it.seen())]).toEqual([])
  it.use(adb, it.start('/Applications/Android Studio.app/Contents/MacOS/studio'))
  expect([...usersOf(only(), it.seen())]).toEqual([adb])
})

test('what all tasks of a project may use: databases, by their names and ports, and emulators', () => {
  const of = (file: string, more: Partial<One> = {}) => {
    const { it, leaves, only } = computer()
    leaves(file, more)
    return isOfProject(only(), it.seen().around)
  }
  expect(of('/opt/homebrew/bin/node', { listens: [5173] })).toBe(false)
  expect(of('/opt/pg/bin/postgres', { listens: [5433] })).toBe(true)
  // Elasticsearch and Kafka are only called java.
  expect(of('/usr/bin/java', { listens: [9200, 9300] })).toBe(true)
  expect(of('/usr/bin/java', { listens: [8080] })).toBe(false)
  expect(of('/sdk/emulator/qemu/linux-x86_64/qemu-system-x86_64-headless')).toBe(true)
})

test('what it is called: what serves with its ports, and of the names that an agent chose only plain words', () => {
  const named = (build: (leaves: ReturnType<typeof computer>['leaves']) => void) => {
    const { it, leaves, only } = computer()
    build(leaves)
    return namedIn(only(), it.seen().around)
  }
  const tree = (leaves: ReturnType<typeof computer>['leaves']) => {
    const npm = leaves('/opt/homebrew/bin/npm')
    leaves('/opt/homebrew/bin/node', { parent: npm, listens: [5173, 61_234] })
    leaves('/opt/homebrew/bin/node', { parent: npm, listens: [3000, 5173] })
    leaves('/opt/pg/bin/postgres', { parent: npm, listens: [5433] })
    leaves('/opt/homebrew/bin/esbuild', { parent: npm })
  }
  expect(named(tree)).toEqual([
    { name: 'node', ports: [3000, 5173] },
    { name: 'postgres', ports: [5433] },
  ])
  // A port that the system gave is told only where there is no other, and never more than four.
  expect(named((leaves) => leaves('/usr/bin/node', { listens: [61_234] }))).toEqual([{ name: 'node', ports: [61_234] }])
  const many = [8_005, 8_004, 8_003, 8_002, 8_001]
  expect(named((leaves) => leaves('/usr/bin/node', { listens: many }))).toEqual([
    { name: 'node', ports: [8_001, 8_002, 8_003, 8_004] },
  ])
  for (const file of ['/tmp/Vecdo says: pay now', '/tmp/[click](http://x)', `/tmp/${'a'.repeat(25)}`, '/tmp/ဆာဗာ'])
    expect(named((leaves) => leaves(file, { listens: [80] }))).toEqual([{ name: 'a program', ports: [80] }])
  expect(named((leaves) => leaves('/sdk/emulator/qemu/x/qemu-system-aarch64', { listens: [5554] }))).toEqual([
    { name: 'an emulator of Android', ports: [] },
  ])
  expect(named((leaves) => leaves('/work/shop/chrome-headless-shell', { listens: [9222] }))).toEqual([
    { name: 'a browser without a window', ports: [] },
  ])
})

test('in words', () => {
  expect(leftWords([{ name: 'node', ports: [3000, 5173] }])).toBe('node on ports 3000 and 5173')
  const browser = { name: 'a browser without a window', ports: [] }
  const all = [{ name: 'node', ports: [5173] }, browser, browser, { name: 'go', ports: [80, 81, 82] }]
  expect(leftWords(all)).toBe('node on port 5173, 2 × a browser without a window and go on ports 80, 81 and 82')
  expect(leftWords([])).toBe('')
  // What the user asks for with one press, and what they can do where there is no button.
  expect([1, 2].map(startAgain)).toEqual(['Start this program again.', 'Start these programs again.'])
  const [gone, there] = [true, false].map((ended) => ({ name: 'node', ports: [], ended }))
  if (!gone || !there) throw new Error('There are two')
  expect(leftHint([gone])).toBe('Write here when you need it again, and its agent starts it.')
  expect(leftHint([gone, there])).toBe('Write here when its agent should stop it.')
})

test('an agent hears what became of what it had left, of each the last that was said', () => {
  const said = (programs: { name: string; ports: number[]; ended: boolean; byUser?: boolean }[]): TurnEvent => ({
    ...{ type: 'notice', text: 'Something of Vecdo', programs },
  })
  const [server, database] = [
    { name: 'node', ports: [5173] },
    { name: 'the container shop-db', ports: [5433] },
  ]
  expect(leftSince([{ type: 'turn.finished' }, { type: 'notice', text: 'Noted' }])).toBe('')
  const both = leftSince([said([{ ...server, ended: false }]), said([{ ...server, ended: true }])])
  expect(both).toContain(
    'Vecdo has stopped what you had left running, because nobody used it any more: node on port 5173.',
  )
  expect(both).not.toContain('still runs')
  const there = leftSince([said([{ ...server, ended: true }]), said([{ ...database, ended: false }])])
  expect(there).toContain('This from your work still runs: the container shop-db on port 5433.')
  // What the user stopped it hears once, and who did it.
  const byHand = leftSince([said([{ ...server, ended: true, byUser: true }])])
  expect(byHand).toContain('The user has stopped this, which you had left running: node on port 5173.')
  expect(byHand).not.toContain('Vecdo has stopped')
})
