import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TaskState } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { didSomething } from '../src/enough-did.ts'
import type { Left } from '../src/left-programs.ts'
import { APP, ENGINE, HOUR, MINUTE, setup } from './pretend-left.ts'

// When Vecdo stops what a task left running, and when it does not, with programs and a clock that are made up. What is
// never stopped whatever the clock says is in left-rules.test.ts, containers are in left-containers.test.ts, and that the
// engine really does it with programs of this computer is in left-engine.test.ts.

const NODE = '/opt/homebrew/bin/node'
const POSTGRES = '/opt/pg/bin/postgres'
const EMULATOR = '/sdk/emulator/qemu/darwin-aarch64/qemu-system-aarch64'
const STOPPED = 'Vecdo stopped node on port 5173, because nobody had used it for 30 minutes.'

/** The mark of a chat of this Vecdo that nobody knows. */
const marksOfNobody = ({ mark, chatId }: { mark: string | null; chatId: string }) =>
  mark?.replace(chatId, randomUUID()) ?? null

/** A task that left a server running in a turn that has ended, and that the user has read. */
function left(made = setup(), more: Parameters<ReturnType<ReturnType<typeof setup>['task']>['leaves']>[1] = {}) {
  const task = made.task()
  task.begin()
  const server = task.leaves(NODE, { listens: [5173], ...more })
  return { ...made, add: made.task, task, server }
}

test('a server that a finished task left is stopped once nobody used it for half an hour', async () => {
  const { computer, task, server, make, pass, log } = left()
  make()
  task.ends()
  await pass(30 * MINUTE)
  expect(computer.done).toEqual([])
  await pass(2 * MINUTE)
  // Politely, and only that one.
  expect(computer.done).toEqual([`SIGTERM ${server}`])
  expect(task.told()).toEqual([STOPPED])
  // The user had read this chat, and nobody asked for this news.
  expect(task.isRead()).toBe(true)
  expect(log()).toEqual([
    {
      ...{ title: 'Stop node on port 5173?', by: 'left' },
      detail: 'Because nobody had used it for 30 minutes.',
    },
  ])
  // Nothing is left now, so after one more look nobody looks any more.
  await pass(6 * MINUTE)
  const { looks, watches } = computer
  await pass(HOUR)
  expect([computer.looks, computer.watches]).toEqual([looks, watches])
})

test('what one agent started ends with all that belongs to it, and for sure when it does not hear', async () => {
  const made = setup()
  const { computer, make, pass } = made
  const task = made.task()
  task.begin()
  const npm = task.leaves('/opt/homebrew/bin/npm', { deaf: ['SIGTERM'] })
  const server = task.leaves(NODE, { parent: npm, listens: [5173] })
  const worker = task.leaves(NODE, { parent: npm, deaf: ['SIGTERM'] })
  make()
  task.ends()
  await pass(33 * MINUTE)
  // The first one is asked once, because many take a second time as an order to end at once.
  expect(computer.done).toEqual([
    `SIGTERM ${npm}`,
    ...[server, worker].map((id) => `SIGTERM ${id}`),
    ...[npm, worker].map((id) => `SIGKILL ${id}`),
  ])
  expect(task.told()).toEqual([STOPPED])
})

test('what ended counts as that also while the system keeps its number, because nothing asks how it ended', async () => {
  const { computer, task, server, make, pass } = left(setup(), { lingers: true })
  make()
  task.ends()
  await pass(33 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
  expect(computer.all.get(server)?.over).toBe(true)
  expect(task.told()).toEqual([STOPPED])
})

test('a database is never ended for sure, and what does not end is told once and left alone', async () => {
  const made = setup()
  const { computer, make, pass, log } = made
  const task = made.task()
  task.begin()
  const database = task.leaves(POSTGRES, { listens: [5433], deaf: ['SIGTERM'] })
  // Java says nothing of what it runs, but its port does.
  const search = task.leaves('/usr/bin/java', { listens: [9200], deaf: ['SIGTERM'] })
  make()
  task.ends()
  await pass(3 * HOUR)
  expect(computer.done.toSorted()).toEqual([database, search].map((id) => `SIGTERM ${id}`))
  expect(task.told()).toEqual(['This did not end: postgres on port 5433 and java on port 9200.'])
  expect(log()).toHaveLength(2)
  // Nor is it tried again while Vecdo looks at something else, like what somebody uses.
  const other = made.task('A page')
  other.begin()
  computer.use(other.leaves(NODE, { listens: [5173] }), computer.start('/usr/bin/curl'))
  other.ends()
  await pass(3 * HOUR)
  expect(computer.done).toHaveLength(2)
  expect(task.told()).toHaveLength(1)
})

test('what the user has not read yet is kept for four hours after the end, and while they read it', async () => {
  const { computer, task, server, make, pass } = left()
  make()
  task.ends({ type: 'turn.finished' }, false)
  await pass(3 * HOUR + 50 * MINUTE)
  expect(computer.done).toEqual([])
  // They read it now and may look at its page, so the half hour begins then.
  task.read()
  await pass(25 * MINUTE)
  expect(computer.done).toEqual([])
  await pass(12 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])

  const late = left()
  late.make()
  late.task.ends({ type: 'turn.finished' }, false)
  await late.pass(4 * HOUR - MINUTE)
  expect(late.computer.done).toEqual([])
  await late.pass(7 * MINUTE)
  expect(late.computer.done).toEqual([`SIGTERM ${late.server}`])
  // Nobody had read it, and nobody has now.
  expect(late.task.isRead()).toBe(false)
})

test('what began in work that the user stopped goes soon, and what was there before it as always', async () => {
  const { computer, task, server: before, make, pass } = left()
  make()
  task.ends()
  await pass(MINUTE)
  task.begin()
  const since = task.leaves(NODE, { listens: [3000] })
  await pass(MINUTE)
  task.ends({ type: 'turn.stopped', by: 'user' })
  await pass(8 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${since}`])
  expect(task.told()).toEqual(['Vecdo stopped node on port 3000, because the work was stopped.'])
  await pass(26 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${since}`, `SIGTERM ${before}`])

  // Also when they have not read it, because they said themselves that they want no more of it.
  const unread = left()
  unread.make()
  unread.task.ends({ type: 'turn.stopped', by: 'user' }, false)
  await unread.pass(8 * MINUTE)
  expect(unread.computer.done).toEqual([`SIGTERM ${unread.server}`])
})

test.each([
  ['the agent of another task', { byTask: true }],
  ['Vecdo Bot', { byTask: true, byBot: true }],
])('a stop by %s is none of the user, who may still look at it', async (_, by) => {
  const { computer, task, server, make, pass } = left()
  make()
  task.ends({ type: 'turn.stopped', by: 'user', ...by })
  await pass(29 * MINUTE)
  expect(computer.done).toEqual([])
  await pass(4 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
  expect(task.told()).toEqual([STOPPED])
})

test('a new engine finds what the one before it left, like after a crash', async () => {
  const { computer, task, server, make, pass } = left()
  const first = make()
  task.ends()
  await pass(20 * MINUTE)
  await first.close()
  await pass(2 * HOUR)
  expect(computer.done).toEqual([])
  make()
  // It has not seen yet that nobody uses it, and an engine that was not there says nothing of that.
  await pass(29 * MINUTE)
  expect(computer.done).toEqual([])
  await pass(4 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
  expect(task.told()).toEqual([STOPPED])
})

test('a turn that a crash cut off left something too', async () => {
  const { store, computer, task, server, make, pass } = left()
  // As the next engine writes it down when it starts, and nobody goes on with it.
  task.ends({ type: 'turn.stopped', by: 'engine' })
  expect(store.workingTasks().size).toBe(0)
  make()
  await pass(33 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
})

test('sooner while this computer is short of memory', async () => {
  const { computer, task, server, make, pass } = left()
  computer.short = true
  make()
  task.ends()
  await pass(5 * MINUTE)
  expect(computer.done).toEqual([])
  await pass(3 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
  expect(task.told()[0]).toMatch(
    /^Vecdo stopped node on port 5173, because this computer is short of memory and nobody had used it for [56] minutes\.$/,
  )
  // But what they have not read gets its half hour.
  const unread = left()
  unread.computer.short = true
  unread.make()
  unread.task.ends({ type: 'turn.finished' }, false)
  await unread.pass(30 * MINUTE)
  expect(unread.computer.done).toEqual([])
  await unread.pass(3 * MINUTE)
  expect(unread.computer.done).toEqual([`SIGTERM ${unread.server}`])
})

test('of a task that is archived it goes once nobody used it for some minutes', async () => {
  const { store, computer, task, server, make, pass } = left()
  store.archiveWorkspace(task.id, Date.now())
  make()
  task.ends({ type: 'turn.finished' }, false)
  const user = computer.start('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
  computer.use(server, user)
  await pass(HOUR)
  expect(computer.done).toEqual([])
  computer.ends(user)
  await pass(5 * MINUTE)
  expect(computer.done).toEqual([])
  await pass(6 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
  // Nobody writes there any more, so nobody is told to.
  expect(task.told()).toEqual(['Vecdo stopped node on port 5173, because the task is archived.'])
})

test('what all of a project may use waits for its other tasks, also when its own is archived', async () => {
  const made = left()
  const { store, computer, task, server, make, pass } = made
  const database = task.leaves(POSTGRES, { listens: [5433] })
  const other = made.add('The tests')
  other.begin()
  other.ends()
  store.archiveWorkspace(task.id, Date.now())
  make()
  task.ends()
  await pass(25 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
  await pass(7 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`, `SIGTERM ${database}`])

  // Where all of them are archived, nobody is left who could need it.
  const last = left()
  const its = last.task.leaves(POSTGRES, { listens: [5433] })
  last.store.archiveWorkspace(last.task.id, Date.now())
  last.make()
  last.task.ends()
  await last.pass(10 * MINUTE)
  expect(last.computer.done).toEqual([`SIGTERM ${last.server}`, `SIGTERM ${its}`])
  const alone = setup()
  const only = alone.task()
  only.begin()
  only.leaves(POSTGRES, { listens: [5433] })
  alone.store.archiveWorkspace(only.id, Date.now())
  alone.make()
  only.ends()
  await alone.pass(10 * MINUTE)
  expect(only.told()).toEqual([
    'Vecdo stopped postgres on port 5433, because all tasks that could use it are archived.',
  ])
})

test.each(['turn.failed', 'turn.paused'] as const)('it looks after a turn that ended with %s too', async (type) => {
  const made = setup()
  const { computer, make, pass } = made
  const task = made.task()
  task.begin()
  make()
  // Nothing is left by then, so nobody looks any more.
  await pass(5 * MINUTE)
  const server = task.leaves(NODE, { listens: [5173] })
  const message = { reason: 'error', message: 'It broke' }
  task.ends((type === 'turn.failed' ? { type, ...message } : { type, by: 'user', kept: 0 }) as never)
  await pass(33 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
})

test('a first look does not say whether something is at work, so it ends nothing', async () => {
  const { store, computer, task, make, pass } = left(setup(), { cores: 1 })
  task.ends()
  store.archiveWorkspace(task.id, Date.now())
  make()
  await pass(HOUR)
  expect(computer.done).toEqual([])
})

// ---- What is not touched ----

test('nothing that the user started is touched, nor what another Vecdo did', async () => {
  const { computer, task, make, pass } = left()
  const mine = [
    computer.start(NODE, { listens: [3000], folder: '/dev/blog' }),
    computer.start(POSTGRES, { listens: [5432], folder: '/opt/pg/data' }),
    // A copy of the data has the same chats, and its programs the marks of that one.
    computer.start(NODE, { listens: [3001], mark: `bbbbbbbbbbbb:${task.chatId}`, folder: task.path }),
    // A chat that nobody knows, like one of a task that was deleted.
    computer.start(NODE, { listens: [3002], mark: marksOfNobody(task) }),
  ]
  make()
  task.ends()
  await pass(6 * HOUR)
  for (const id of [APP, ENGINE, ...mine]) expect(computer.all.has(id)).toBe(true)
  // And that one works in the folder of the task, where the user may need what it left.
  expect(computer.done).toEqual([])
  computer.ends(mine[2] as number)
  await pass(36 * MINUTE)
  expect(computer.done).toHaveLength(1)
  for (const id of [APP, ENGINE, ...mine.toSpliced(2, 1)]) expect(computer.all.has(id)).toBe(true)
})

test('a server of the user in the folder of a task may need what the task left', async () => {
  const { store, shop, computer, task, server, make, pass } = left()
  const database = task.leaves(POSTGRES, { listens: [5433] })
  // The user tries the work of the task in a terminal, and nothing is connected to the database at any look.
  const own = computer.start(NODE, { listens: [4000], folder: join(task.path, 'apps', 'web'), terminal: true })
  make()
  task.ends()
  await pass(3 * HOUR)
  expect(computer.done).toEqual([])
  computer.ends(own)
  // What a whole project uses may be for its own folder too, but a server of the task is not.
  const inProject = computer.start(NODE, { listens: [4000], folder: store.getProject(shop).path, terminal: true })
  await pass(36 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
  computer.ends(inProject)
  await pass(36 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`, `SIGTERM ${database}`])

  // A project can have several repositories, each in a folder of its own.
  const many = setup()
  const folder = join('/dev', 'shop-web')
  const its = many.task('The API', { projectId: many.project('many', { repositories: [folder] }) })
  its.begin()
  its.leaves(POSTGRES, { listens: [5433] })
  many.computer.start(NODE, { listens: [4000], folder: join(folder, 'app'), terminal: true })
  many.make()
  its.ends()
  await many.pass(3 * HOUR)
  expect(many.computer.done).toEqual([])
})

test('a database of the user beside it needs nothing that the task left', async () => {
  const { computer, task, server, make, pass } = left()
  // Some of them write over what they were started with, so that one of a task looks as if somebody else began it.
  computer.start('/opt/homebrew/bin/redis-server', { listens: [6379], folder: task.path })
  make()
  task.ends()
  await pass(33 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
})

test('a part that somebody else began in it keeps it only for as long as that is there', async () => {
  const { computer, task, server, make, pass } = left()
  const theirs = computer.start(NODE, { parent: server, mark: null, folder: task.path })
  make()
  task.ends()
  await pass(30)
  Object.assign(computer.all.get(theirs) ?? {}, { started: Date.now() + HOUR })
  await pass(3 * HOUR)
  expect(computer.done).toEqual([])
  computer.ends(theirs)
  await pass(28 * MINUTE)
  expect(computer.done).toEqual([])
  await pass(8 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
})

test('a server in a temporary folder is of a task too', async () => {
  const { computer, task, server, make, pass } = left(setup(), { folder: join(tmpdir(), 'try') })
  make()
  task.ends()
  await pass(33 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
})

test('where nobody can tell who else serves in the folders of a task, nothing ends', async () => {
  const { computer, task, make, pass } = left()
  make()
  task.ends()
  // The programs are asked once for what is left, and once more for the servers of the user.
  const { programs } = computer.computer
  let asked = 0
  computer.computer.programs = () => (++asked % 2 === 0 ? Promise.resolve(null) : programs())
  await pass(3 * HOUR)
  expect(asked).toBeGreaterThan(10)
  expect(computer.done).toEqual([])
})

test('a mark that somebody else got somehow is no proof: the chat has to have worked when it began', async () => {
  const { computer, task, make, pass } = left()
  make()
  task.ends()
  await pass(5 * MINUTE)
  const later = task.leaves(NODE, { listens: [3000] })
  await pass(6 * HOUR)
  expect(computer.all.has(later)).toBe(true)
  expect(computer.done).toHaveLength(1)
})

test('what a check left is of its task, also when the check ran after the end of its turn', async () => {
  const { computer, task, server, make, pass } = left()
  make()
  task.ends()
  await pass(10 * MINUTE)
  task.say({ type: 'check.started', name: 'test' } as never)
  await pass(MINUTE)
  const ofCheck = task.leaves(NODE, { listens: [3000] })
  await pass(MINUTE)
  task.say({ type: 'check.finished', name: 'test', ok: true, seconds: 120, output: '' })
  task.read()
  await pass(MINUTE)
  // Somebody started this one after that.
  const later = task.leaves(NODE, { listens: [3001] })
  await pass(2 * HOUR)
  expect(computer.done.toSorted()).toEqual([`SIGTERM ${server}`, `SIGTERM ${ofCheck}`].toSorted())
  expect(computer.all.has(later)).toBe(true)
})

test('the clock begins anew while somebody is connected to it, also only between two looks', async () => {
  const { computer, task, server, make, pass } = left()
  make()
  task.ends()
  const chrome = computer.start('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
  computer.use(server, chrome)
  await pass(5 * HOUR)
  expect(computer.done).toEqual([])
  computer.ends(chrome)
  await pass(20 * MINUTE)
  // A page without a connection that stays: it asks for something and is gone again before the next look.
  computer.closed.add(5173)
  await pass(MINUTE)
  computer.closed.clear()
  await pass(25 * MINUTE)
  expect(computer.done).toEqual([])
  await pass(10 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
})

test('somebody who connects right before the end is seen, and the same of a task that goes on', async () => {
  const { computer, task, server, make, pass } = left()
  make()
  task.ends()
  await pass(30 * MINUTE)
  // Between the two looks of one end, of which the second is the one that counts.
  const { programs } = computer.computer
  let looked = 0
  computer.computer.programs = () => {
    if (++looked === 2) computer.use(server, computer.start('/usr/bin/curl'))
    return programs()
  }
  await pass(3 * MINUTE)
  expect(looked).toBeGreaterThan(1)
  expect(computer.done).toEqual([])
  expect(task.told()).toEqual([])
})

test('the work of a task goes on in the moment of the end, and nothing of it ends', async () => {
  const { computer, task, make, pass, log } = left()
  make()
  task.ends()
  await pass(30 * MINUTE)
  // The marks are looked at last, right before the signal.
  const { marks } = computer
  const begins = () => void task.begin()
  let asked = 0
  computer.marks = () => {
    // Two looks with who serves there, and then the one for the signal.
    if (++asked === 5) begins()
    return marks()
  }
  await pass(3 * MINUTE)
  expect(asked).toBeGreaterThan(4)
  expect(computer.done).toEqual([])
  expect(task.told()).toEqual([])
  expect(log()).toEqual([])
})

test('what only the second of two looks finds waits for the next ones', async () => {
  const { store, computer, task, server, make, pass } = left()
  const started = Date.now()
  make()
  task.ends()
  await pass(3 * MINUTE)
  // What nobody uses of a task that was put away has nothing to wait for.
  store.archiveWorkspace(task.id, Date.now())
  const { marks } = computer
  let asked = 0
  let emulator = 0
  computer.marks = () => {
    // A look, who serves there, and then the second look. Of an emulator one would say enough: it is never at work.
    if (++asked === 3) emulator = task.leaves(EMULATOR, { listens: [5554], started })
    return marks()
  }
  for (let n = 0; n < 60 && computer.done.length === 0; n++) await pass(10_000)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
  expect(computer.all.has(emulator)).toBe(true)
  await pass(10 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`, `SIGTERM ${emulator}`])
})

test('an engine that ends gives no signal any more, also where it was about to', async () => {
  const { computer, task, make, pass, log } = left()
  const behind = make()
  task.ends()
  await pass(30 * MINUTE)
  const { marks } = computer
  let asked = 0
  computer.marks = () => {
    if (++asked === 5) void behind.close()
    return marks()
  }
  await pass(3 * MINUTE)
  expect(asked).toBe(5)
  expect(computer.done).toEqual([])
  expect(task.told()).toEqual([])
  expect(log()).toEqual([])
})

test('nothing is stopped while its task works, waits, or goes on by itself soon', async () => {
  const { store, states, computer, task, server, make, pass } = left()
  make()
  await pass(5 * HOUR)
  expect(computer.done).toEqual([])
  task.ends()
  // Watched, like for a check on GitHub in ten minutes, again and again.
  const until = () =>
    void states.set(task.chatId, { is: 'watched', until: Date.now() + 10 * MINUTE } as unknown as TaskState)
  for (let n = 0; n < 12; n++) {
    until()
    await pass(5 * MINUTE)
  }
  expect(computer.done).toEqual([])
  // After a restart many go on, one after the other, and this one waits for its turn.
  states.clear()
  store.setLined(task.chatId, { since: Date.now(), before: 3, waitsFor: 'computer' })
  await pass(HOUR)
  expect(computer.done).toEqual([])
  store.setLined(task.chatId, null)
  // In three days is not soon.
  states.set(task.chatId, { is: 'watched', until: Date.now() + 72 * HOUR } as unknown as TaskState)
  await pass(36 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
  expect(store.workingTasks().size).toBe(0)
})

test('another task that works now and names its port keeps it', async () => {
  const made = left()
  const { computer, task, server, make, pass } = made
  const other = made.add('The tests', { projectId: made.project('another') })
  make()
  task.ends()
  other.begin()
  other.say({ type: 'tool.started', id: '1', kind: 'command', title: 'curl http://localhost:5173/health' } as never)
  await pass(3 * HOUR)
  expect(computer.done).toEqual([])
  // Also in the turn after that, in which it says nothing of it.
  other.ends()
  other.begin()
  await pass(3 * HOUR)
  expect(computer.done).toEqual([])
  // Once it has ended, half an hour later: it may have used it until then.
  other.ends()
  await pass(25 * MINUTE)
  expect(computer.done).toEqual([])
  await pass(12 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])

  // Nobody knows until when it used it, also where it ended right after that was seen first.
  const once = left()
  const short = once.add('The tests')
  once.make()
  once.task.ends()
  short.begin()
  short.say({ type: 'text.delta', text: 'I look at http://localhost:5173' })
  await once.pass(33 * MINUTE)
  short.ends()
  await once.pass(25 * MINUTE)
  expect(once.computer.done).toEqual([])
  await once.pass(12 * MINUTE)
  expect(once.computer.done).toEqual([`SIGTERM ${once.server}`])

  // Not for a longer number that only has this one in it.

  const beside = left()
  const busy = beside.add('The tests')
  beside.make()
  beside.task.ends()
  busy.begin()
  busy.say({ type: 'text.delta', text: 'It took 151735 ms' })
  await beside.pass(33 * MINUTE)
  expect(beside.computer.done).toHaveLength(1)
  // At the beginning of a line of what it ran.
  const inLines = left()
  const its = inLines.add('The tests')
  inLines.make()
  inLines.task.ends()
  its.begin()
  its.say({ type: 'tool.started', id: '1', kind: 'command', title: 'PORTS="\n5173\n"' } as never)
  await inLines.pass(3 * HOUR)
  expect(inLines.computer.done).toEqual([])
})

test('an emulator and a simulator stay while a task of any project works with one', async () => {
  const made = setup()
  const { computer, make, pass } = made
  const task = made.task()
  const other = made.task('The app', { projectId: made.project('app') })
  task.begin()
  const emulator = task.leaves(EMULATOR, { listens: [5554] })
  computer.boots('SIM-1', task.mark)
  make()
  task.ends()
  other.begin()
  // The `adb` of the computer takes whichever runs, and is connected to it for the moment of a command.
  other.say({ type: 'tool.started', id: '1', kind: 'command', title: 'cd app\nadb install app.apk' } as never)
  await pass(3 * HOUR)
  expect(computer.done).toEqual(['shut down SIM-1'])
  // A word that only begins like one of them is none.
  other.ends()
  for (const text of ['It is done', 'The androids dream', 'Nothing of it is left']) {
    other.begin()
    other.say({ type: 'text.delta', text })
    if (text !== 'Nothing of it is left') other.ends()
  }
  await pass(36 * MINUTE)
  expect(computer.done).toEqual(['shut down SIM-1', `SIGTERM ${emulator}`])

  const apple = setup()
  const [its, beside] = [apple.task(), apple.task('The app', { projectId: apple.project('app') })]
  its.begin()
  apple.computer.boots('SIM-2', its.mark)
  apple.make()
  its.ends()
  beside.begin()
  beside.say({
    type: 'tool.started',
    id: '1',
    kind: 'command',
    title: 'xcrun simctl io booted screenshot a.png',
  } as never)
  await apple.pass(3 * HOUR)
  expect(apple.computer.done).toEqual([])
  beside.ends()
  await apple.pass(36 * MINUTE)
  expect(apple.computer.done).toEqual(['shut down SIM-2'])
})

test('before a window or a terminal somebody may sit, so the clock begins once that is gone', async () => {
  const { computer, task, server, make, pass } = left()
  make()
  task.ends()
  for (const [is, isNot] of [
    [() => computer.windows.add(server), () => computer.windows.delete(server)],
    [
      () => Object.assign(computer.all.get(server) ?? {}, { terminal: true }),
      () => Object.assign(computer.all.get(server) ?? {}, { terminal: false }),
    ],
  ] as const) {
    is()
    await pass(2 * HOUR)
    isNot()
    await pass(25 * MINUTE)
    expect(computer.done).toEqual([])
  }
  await pass(12 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
})

test('an emulator gets a minute to keep its state, less while somebody waits for it, and is never forced', async () => {
  const made = setup()
  const task = made.task()
  task.begin()
  const emulator = task.leaves(EMULATOR, { listens: [5554], deaf: ['SIGTERM'] })
  const helper = task.leaves('/sdk/emulator/crashpad_handler', { parent: emulator })
  made.make()
  task.ends()
  /** When each signal came. */
  const at: number[] = []
  const notes = ({ computer }: ReturnType<typeof setup>) => {
    const { signal } = computer
    computer.signal = (...is) => {
      at.push(Date.now())
      signal(...is)
    }
  }
  notes(made)
  await made.pass(36 * MINUTE)
  expect(made.computer.done).toEqual([emulator, helper].map((id) => `SIGTERM ${id}`))
  expect((at[1] as number) - (at[0] as number)).toBe(MINUTE)
  expect(made.computer.all.has(emulator)).toBe(true)
  expect(task.told()).toEqual(['This did not end: an emulator of Android.'])

  // The folders of its task go, and who pressed that looks at it.
  const other = setup()
  const its = other.task()
  its.begin()
  its.leaves('/work/crashpad_handler', { parent: its.leaves(EMULATOR, { listens: [5554], deaf: ['SIGTERM'] }) })
  const behind = other.make()
  its.ends()
  at.length = 0
  notes(other)
  let isOver = 0
  const over = behind.leaves(other.store.getWorkspace(its.id)).then(() => {
    isOver = Date.now()
  })
  await other.pass(MINUTE)
  await over
  expect((at[1] as number) - (at[0] as number)).toBe(20_000)
  expect(isOver - (at[1] as number)).toBe(3_000)
})

test('a database that a task left is for all tasks of its project, and its server only for itself', async () => {
  const made = left()
  const { computer, task, server, make, pass } = made
  const database = task.leaves(POSTGRES, { listens: [5433] })
  const other = made.add('The tests')
  make()
  task.ends()
  other.begin()
  await pass(2 * HOUR)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
  other.ends()
  // One that was put away needs nothing any more, whatever it would have gone on with.
  const gone = made.add('An old one')
  made.states.set(gone.chatId, { is: 'watched', until: Date.now() } as unknown as TaskState)
  made.store.archiveWorkspace(gone.id, Date.now())
  await pass(36 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`, `SIGTERM ${database}`])
})

test('of two that need each other none goes before the other', async () => {
  const made = left()
  const { computer, task, server, make, pass } = made
  const database = task.leaves(POSTGRES, { listens: [5433] })
  // Its server holds a connection to it for as long as both run.
  computer.use(database, server)
  const user = computer.start('/usr/bin/curl')
  computer.use(server, user)
  make()
  task.ends()
  await pass(2 * HOUR)
  expect(computer.done).toEqual([])
  computer.ends(user)
  await pass(36 * MINUTE)
  expect(computer.done.toSorted()).toEqual([`SIGTERM ${server}`, `SIGTERM ${database}`].toSorted())
  expect(task.told()).toEqual([STOPPED.replace('node on port 5173', 'node on port 5173 and postgres on port 5433')])
})

test('a database is used for as long as a server of its project is, whose pool let its connections go', async () => {
  const made = left()
  const { computer, task, server, make, pass } = made
  // Another task began it, and the page of this one is open in the browser of the user.
  const first = made.add('Set up the database')
  first.begin()
  const database = first.leaves(POSTGRES, { listens: [5433] })
  first.ends()
  // That of another project has nothing to do with it.
  const elsewhere = made.add('A page', { projectId: made.project('blog') })
  elsewhere.begin()
  const other = elsewhere.leaves(POSTGRES, { listens: [5434] })
  elsewhere.ends()
  const user = computer.start('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
  computer.use(server, user)
  make()
  task.ends()
  await pass(5 * HOUR)
  expect(computer.done).toEqual([`SIGTERM ${other}`])
  computer.ends(user)
  await pass(30 * MINUTE)
  expect(computer.done).toHaveLength(1)
  await pass(7 * MINUTE)
  // First what asks it.
  expect(computer.done).toEqual([`SIGTERM ${other}`, `SIGTERM ${server}`, `SIGTERM ${database}`])
  expect(first.told()).toEqual([STOPPED.replace('node on port 5173', 'postgres on port 5433')])
})

test('a database stays for what was to be kept, for what is at work, and for a server that does not end', async () => {
  for (const more of [{ keep: true }, { cores: 1 }, { listens: [], cores: 1 }, { deaf: ['SIGTERM', 'SIGKILL'] }]) {
    const { computer, task, make, pass } = left(setup(), more)
    const database = task.leaves(POSTGRES, { listens: [5433] })
    make()
    task.ends()
    await pass(6 * HOUR)
    expect(computer.done).not.toContain(`SIGTERM ${database}`)
    expect(computer.all.has(database)).toBe(true)
  }
  // Also for a server to be kept that has a database of its own beside it.
  const both = left(setup(), { keep: true })
  both.task.leaves(POSTGRES, { parent: both.server, listens: [5434], keep: true })
  const beside = both.task.leaves(POSTGRES, { listens: [5433] })
  both.make()
  both.task.ends()
  await both.pass(6 * HOUR)
  expect(both.computer.done).toEqual([])
  expect(both.computer.all.has(beside)).toBe(true)
  // But not for what nobody can connect to and that is not at work, like one that waits for changes of files.
  const { computer, task, server, make, pass } = left(setup(), { listens: [] })
  const database = task.leaves(POSTGRES, { listens: [5433] })
  make()
  task.ends()
  await pass(33 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${database}`])
  expect(computer.all.has(server)).toBe(true)
})

test('a database that is asked by its socket stays for its project, and its chat says so once', async () => {
  const made = left()
  const { store, computer, task, server, make, pass } = made
  const database = task.leaves(POSTGRES, { listens: [5433] })
  computer.sockets.add(database)
  const other = made.add('The tests')
  const first = make()
  task.ends()
  await pass(6 * HOUR)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
  const stays =
    'Still running from this task: postgres on port 5433, to which nobody is connected now. Vecdo leaves it, because it cannot see who asks it for a moment by its socket.'
  expect(task.told()).toEqual([STOPPED, stays])
  // Nor does another engine say it again, or end it when Vecdo ends for good.
  await first.close()
  const second = make()
  await pass(3 * HOUR)
  expect(task.told()).toEqual([STOPPED, stays])
  const over = second.close(true)
  await pass(20_000)
  await over
  expect(computer.done).toHaveLength(1)
  // Nobody looks at it again and again, as long as a task of its project is there.
  const third = make()
  await pass(HOUR)
  const { looks } = computer
  store.archiveWorkspace(other.id, Date.now())
  await pass(HOUR)
  expect(computer.looks).toBe(looks)
  // Once none is, nobody is who would ask it.
  store.archiveWorkspace(task.id, Date.now())
  await Promise.all([pass(5_000), third.leaves({ ...store.getWorkspace(task.id), path: join('/work', 'gone') })])
  await pass(10 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`, `SIGTERM ${database}`])
})

test('a tunnel, by which somebody elsewhere may look at it at any time, keeps all that its chat left', async () => {
  const { computer, task, make, pass } = left()
  const tunnel = task.leaves('/opt/homebrew/bin/cloudflared')
  make()
  task.ends()
  await pass(12 * HOUR)
  expect(computer.done).toEqual([])
  computer.ends(tunnel)
  await pass(36 * MINUTE)
  expect(computer.done).toHaveLength(1)
})

test('what keeps a processor busy may be at work: it stays, and its chat says so once', async () => {
  const { computer, task, server, make, pass } = left(setup(), { cores: 1.02 })
  const render = task.leaves('/usr/bin/python3', { cores: 3.9 })
  make()
  task.ends()
  await pass(6 * HOUR)
  expect(computer.done).toEqual([])
  expect(task.told()).toEqual([
    'Still running from this task: node on port 5173, which keeps a processor busy. Vecdo leaves it, because it may be at work.',
    'Still running from this task: python3, which keeps about 4 processors busy. Vecdo leaves it, because it may be at work.',
  ])
  expect(task.isRead()).toBe(true)
  // Once it rests, the server goes as always, and what nobody can connect to ends by itself some day.
  for (const id of [server, render]) Object.assign(computer.all.get(id) ?? {}, { started: Date.now(), cores: 0 })
  await pass(HOUR)
  expect(computer.all.has(render)).toBe(true)
})

test('of another one that is called the same and came later the chat says it again', async () => {
  const { computer, task, server, make, pass } = left(setup(), { cores: 1 })
  make()
  task.ends()
  await pass(HOUR)
  expect(task.told()).toHaveLength(1)
  computer.ends(server)
  task.begin()
  task.leaves(NODE, { listens: [5173], cores: 1 })
  task.ends()
  await pass(HOUR)
  expect(task.told()).toHaveLength(2)
  expect(new Set(task.told()).size).toBe(1)
})

test('what a server began may be at work too', async () => {
  const { computer, task, server, make, pass } = left()
  task.leaves('/opt/homebrew/bin/esbuild', { parent: server, cores: 1 })
  make()
  task.ends()
  await pass(3 * HOUR)
  expect(computer.done).toEqual([])
  expect(task.told()).toHaveLength(1)
  expect(task.told()[0]).toContain('node on port 5173, which keeps a processor busy.')
})

test('a browser without a window and an emulator have nothing that they could be at, however busy they are', async () => {
  const made = setup()
  const { computer, make, pass } = made
  const task = made.task()
  task.begin()
  const browser = task.leaves('/work/shop/chrome-headless-shell', { cores: 1, listens: [9222] })
  const emulator = task.leaves(EMULATOR, { cores: 2, listens: [5554] })
  make()
  task.ends()
  await pass(36 * MINUTE)
  expect(computer.done.toSorted()).toEqual([`SIGTERM ${browser}`, `SIGTERM ${emulator}`].toSorted())
  expect(task.told()).toEqual([
    STOPPED.replace('node on port 5173', 'a browser without a window and an emulator of Android'),
  ])
})

test('a computer that slept says nothing of who used it meanwhile', async () => {
  const { computer, task, server, make, pass } = left()
  make()
  task.ends()
  await pass(25 * MINUTE)
  // Nothing of Vecdo ran for hours, and the clock went on.
  vi.setSystemTime(Date.now() + 8 * HOUR)
  await pass(25 * MINUTE)
  expect(computer.done).toEqual([])
  await pass(12 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
})

test('a clock that is put back says nothing of who used it either, and it is looked at all the same', async () => {
  const { computer, task, server, make, pass } = left()
  make()
  task.ends()
  await pass(25 * MINUTE)
  vi.setSystemTime(Date.now() - 8 * HOUR)
  await pass(25 * MINUTE)
  expect(computer.done).toEqual([])
  await pass(12 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
})

test('a look that the system did not answer changes nothing of how long nobody used it', async () => {
  const { computer, task, server, make, pass } = left()
  make()
  task.ends()
  await pass(12 * MINUTE)
  // It is still seen all the time where connections end.
  computer.silent.add('around')
  await pass(6 * MINUTE)
  computer.silent.delete('around')
  await pass(12 * MINUTE)
  expect(computer.done).toEqual([])
  await pass(5 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
  expect(task.told()).toEqual([STOPPED])
})

test('a look that fails is made again, and there is only one at a time', async () => {
  const { store, computer, task, server, make, pass } = left()
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => errors.mockRestore())
  const behind = make()
  task.ends()
  const listing = vi.spyOn(store, 'listWorkspaces').mockImplementationOnce(() => {
    throw new Error('It broke')
  })
  onTestFinished(() => listing.mockRestore())
  await pass(MINUTE)
  expect(errors).toHaveBeenCalledOnce()
  await pass(37 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
  expect(behind.look()).toBe(behind.look())
})

test('what nobody can end holds up nothing else, and its chat says that it did not end', async () => {
  const things: Left[] = []
  const made = left(setup({ more: [{ look: async () => ({ left: things, apps: new Set<number>() }) }] }))
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => errors.mockRestore())
  const ends = vi.fn(async () => Promise.reject(new Error('Docker does not answer')))
  things.push({
    ...{ key: 'container 1', startedAt: Date.now(), chatId: made.task.chatId, stays: null, shared: false },
    ...{ named: [{ name: 'the container shop-db', ports: [5433] }], ports: [5433], words: [], folder: null },
    ...{ ofProject: true, isBase: false, asks: false, cores: 0, ids: new Set<number>(), users: new Set<number>() },
    end: ends,
  })
  const { computer, task, server, make, pass } = made
  make()
  task.ends()
  await pass(3 * HOUR)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
  expect(task.told()).toEqual([`${STOPPED} This did not end: the container shop-db on port 5433.`])
  // It is left alone after that.
  expect(ends).toHaveBeenCalledOnce()
  expect(errors).toHaveBeenCalledOnce()
})

test('a task that is deleted while what it left ends keeps no other from hearing of theirs', async () => {
  const made = left()
  const { store, computer, task, make, pass } = made
  const other = made.add('A page')
  other.begin()
  other.leaves(NODE, { listens: [3000] })
  other.ends()
  make()
  task.ends()
  computer.beforeSignal = () => store.deleteWorkspace(task.id)
  await pass(33 * MINUTE)
  expect(computer.done).toHaveLength(2)
  expect(other.told()).toEqual([STOPPED.replace('5173', '3000')])
})

test.each(['marks', 'around', 'programs', 'folders'] as const)(
  'where the system does not say %s, nothing ends',
  async (what) => {
    const { computer, task, server, make, pass } = left()
    make()
    task.ends()
    computer.silent.add(what)
    await pass(5 * HOUR)
    expect(computer.done).toEqual([])
    // What it does not say may come back.
    computer.silent.delete(what)
    await pass(40 * MINUTE)
    expect(computer.done).toEqual([`SIGTERM ${server}`])
  },
)

test('where nobody can see who was there between two looks, nobody says that nobody was', async () => {
  const { computer, task, make, pass } = left()
  make()
  task.ends()
  computer.silent.add('ended')
  await pass(5 * HOUR)
  expect(computer.done).toEqual([])
})

// ---- Another program with the number of one that has ended ----

test('another program that got its number gets no signal, neither the first nor the last', async () => {
  const { computer, task, server, make, pass } = left(setup(), { deaf: ['SIGTERM'] })
  const somebodyElse = () => {
    computer.ends(server)
    computer.start('/Applications/Notes.app/Contents/MacOS/Notes', { id: server, started: Date.now() })
  }
  make()
  task.ends()
  // It hears nothing, and ends by itself while Vecdo waits. Its number goes to an app of the user at once.
  computer.beforeSignal = () => setTimeout(somebodyElse, 3_000)
  await pass(33 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
  expect(computer.all.get(server)?.file).toContain('Notes')
  expect(task.told()).toEqual([STOPPED])
})

test('another server of a task that got the number of one that ended has a time of its own', async () => {
  const { computer, task, server, make, pass } = left()
  make()
  task.ends()
  await pass(25 * MINUTE)
  // So quickly that no look sees any of it.
  computer.ends(server)
  task.begin()
  task.leaves(NODE, { id: server, listens: [5173], started: Date.now() })
  task.ends()
  await pass(25 * MINUTE)
  expect(computer.done).toEqual([])
  await pass(8 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
})

test('of one that ended just before, its number means nothing', async () => {
  const { computer, task, server, make, pass, log } = left()
  make()
  task.ends()
  await pass(30 * MINUTE)
  const { marks } = computer
  let asked = 0
  computer.marks = () => {
    if (++asked === 5) {
      computer.ends(server)
      computer.start('/usr/bin/vim', { id: server, started: Date.now() })
    }
    return marks()
  }
  await pass(3 * MINUTE)
  expect(asked).toBeGreaterThan(4)
  expect(computer.done).toEqual([])
  expect(task.told()).toEqual([])
  expect(log()).toEqual([])
})

test('no signal goes out, and nothing counts as ended, while the system does not say what runs', async () => {
  const { computer, task, server, make, pass, log } = left()
  make()
  task.ends()
  await pass(30 * MINUTE)
  const { marks } = computer
  let asked = 0
  // Only right before the signal.
  computer.marks = () => (++asked === 5 ? Promise.resolve(null) : marks())
  await pass(3 * MINUTE)
  expect(asked).toBeGreaterThan(4)
  expect(computer.done).toEqual([])
  expect([...task.told(), ...log()]).toEqual([])
  // A moment later it goes, and from then on nobody says whether it did.
  computer.beforeSignal = () => computer.silent.add('marks')
  await pass(6 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
  expect(task.told()).toEqual(['This did not end: node on port 5173.'])
})

// ---- The app of the user ----

test('a page in the background of the app does not keep a server, but one that the user looks at does', async () => {
  const { shown, computer, task, server, make, pass } = left()
  // The browser of the app asks through a program that is also connected to the engine.
  const network = computer.start('/Applications/Vecdo.app/Contents/Frameworks/Vecdo Helper', { parent: APP })
  computer.use(ENGINE, network)
  computer.use(server, network)
  shown.add(task.chatId)
  make()
  task.ends()
  await pass(3 * HOUR)
  expect(computer.done).toEqual([])
  shown.clear()
  await pass(36 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
})

test('the agent of another task, which talks to the engine too, is no page of the app', async () => {
  const made = left()
  const { computer, task, server, make, pass } = made
  const other = made.add('The tests', { projectId: made.project('another') })
  other.begin()
  const agent = other.leaves('/Users/saya/.local/bin/claude', { parent: ENGINE })
  computer.use(ENGINE, agent)
  computer.use(server, agent)
  make()
  task.ends()
  await pass(3 * HOUR)
  expect(computer.done).toEqual([])
  computer.ends(agent)
  await pass(36 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
})

// ---- The work of a main chat ----

test('a page that a part of some work left is looked at while the main chat is on the screen', async () => {
  const made = setup()
  const { shown, computer, make, pass } = made
  const main = made.task('The shop')
  const part = made.task('Its page', { leadChatId: main.chatId })
  for (const one of [main, part]) one.begin()
  const server = part.leaves(NODE, { listens: [5173] })
  const network = computer.start('/Applications/Vecdo.app/Contents/Frameworks/Vecdo Helper', { parent: APP })
  for (const to of [ENGINE, server]) computer.use(to, network)
  shown.add(main.chatId)
  make()
  for (const one of [part, main]) one.ends()
  await pass(3 * HOUR)
  expect(computer.done).toEqual([])
  shown.clear()
  await pass(36 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
})

test('what a part of some work left waits for the main chat, whose answer the user still has to read', async () => {
  const made = setup()
  const { computer, make, pass } = made
  const main = made.task('The shop')
  const part = made.task('Its page', { leadChatId: main.chatId })
  main.begin()
  part.begin()
  const server = part.leaves(NODE, { listens: [5173] })
  make()
  // The user never reads the chat of a part.
  part.ends({ type: 'turn.finished' }, false)
  main.say({ type: 'text.delta', text: 'Look at it: http://localhost:5173/shop' })
  main.ends({ type: 'turn.finished' }, false)
  await pass(3 * HOUR + 50 * MINUTE)
  expect(computer.done).toEqual([])
  await pass(50 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])

  // Where its answer says nothing of it, the part does not wait.
  const other = setup()
  const lead = other.task('The shop')
  const silent = other.task('Its page', { leadChatId: lead.chatId })
  for (const one of [lead, silent]) one.begin()
  const its = silent.leaves(NODE, { listens: [5173] })
  other.make()
  silent.ends({ type: 'turn.finished' }, false)
  lead.say({ type: 'text.delta', text: 'It is built.' })
  lead.ends({ type: 'turn.finished' }, false)
  await other.pass(33 * MINUTE)
  expect(other.computer.done).toEqual([`SIGTERM ${its}`])
})

test('a run of an automation, which nobody reads for hours, does not wait for the user either', async () => {
  const { store, accountId, shop, computer, task, server, make, pass } = left()
  const schedule = { days: [1], times: ['09:00'] }
  const { id: nightly } = store.saveAutomation({
    ...{ id: randomUUID(), projectId: shop, name: 'Nightly', prompt: 'Look', schedule, accountId },
    ...{ model: 'opus', branch: null },
  } as never)
  store.markRun(task.id, nightly)
  make()
  task.ends({ type: 'turn.finished' }, false)
  await pass(33 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
})

test('a task of Vecdo Bot, which reads its answers, waits for no user', async () => {
  const made = setup()
  const { store, computer, make, pass } = made
  const bot = made.task('Vecdo Bot', { projectId: made.project('This computer', { isComputer: true }) })
  store.changeBot({ chatId: bot.chatId, workspaceId: bot.id })
  store.switchBot(true, true)
  const task = made.task('The API', { leadChatId: bot.chatId })
  task.begin()
  const server = task.leaves(NODE, { listens: [5173] })
  make()
  task.ends({ type: 'turn.finished' }, false)
  // The chat of the bot is never the main chat that somebody reads to look at a page.
  bot.begin()
  bot.say({ type: 'text.delta', text: 'The page is on port 5173' })
  bot.ends({ type: 'turn.finished' }, false)
  await pass(33 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
})

// ---- Simulators of Apple ----

test('a simulator that a task booted is shut down, and one of the user never', async () => {
  const made = setup()
  const { computer, make, pass, log } = made
  const task = made.task()
  task.begin()
  const its = computer.boots('SIM-1', task.mark)
  const inIt = computer.start('/Library/Developer/SpringBoard', { parent: its, mark: task.mark, cores: 1 })
  make()
  task.ends()
  // Its window is open, so somebody may look at it.
  const window = computer.start(
    '/Applications/Xcode.app/Contents/Developer/Applications/Simulator.app/Contents/MacOS/Simulator',
  )
  await pass(2 * HOUR)
  expect(computer.done).toEqual([])
  computer.ends(window)
  // An app of the user is connected to something in it.
  const proxy = computer.start('/Applications/Proxy.app/Contents/MacOS/Proxy')
  computer.use(inIt, proxy)
  await pass(2 * HOUR)
  expect(computer.done).toEqual([])
  computer.ends(proxy)
  await pass(36 * MINUTE)
  expect(computer.done).toEqual(['shut down SIM-1'])
  expect(task.told()).toEqual([STOPPED.replace('node on port 5173', 'a simulator of Apple')])
  expect(log()).toMatchObject([{ title: 'Stop a simulator of Apple?', by: 'left' }])

  // In which another task started an app.
  const both = setup()
  const [first, second] = [both.task(), both.task('The app', { projectId: both.project('app') })]
  first.begin()
  const its3 = both.computer.boots('SIM-3', first.mark)
  const app = both.computer.start('/Library/Developer/App', { parent: its3, mark: second.mark })
  both.make()
  first.ends()
  await both.pass(3 * HOUR)
  expect(both.computer.done).toEqual([])
  both.computer.ends(app)
  await both.pass(36 * MINUTE)
  expect(both.computer.done).toEqual(['shut down SIM-3'])

  // One with its mark that began when nobody worked there, so nobody knows who did that.
  const late = setup()
  const before = late.task()
  before.begin()
  before.ends()
  await late.pass(HOUR)
  late.computer.boots('SIM-4', before.mark)
  late.make()
  await late.pass(6 * HOUR)
  expect(late.computer.done).toEqual([])

  // One that the user wants to keep.
  const keeps = setup()
  const its5 = keeps.task()
  its5.begin()
  keeps.computer.boots('SIM-5', its5.mark, true)
  keeps.make()
  its5.ends()
  await keeps.pass(6 * HOUR)
  expect([...keeps.computer.done, ...its5.told()]).toEqual([])

  // One that the user booted, in which an agent started an app.
  const users = setup()
  const other = users.task()
  other.begin()
  const root = users.computer.boots('SIM-2', null)
  users.computer.start('/Library/Developer/App', { parent: root, mark: other.mark })
  users.make()
  other.ends()
  await users.pass(6 * HOUR)
  expect(users.computer.done).toEqual([])
})

// ---- When the folders of a task go, and when Vecdo ends for good ----

test('before the folders of a task go, what works in them ends, whatever the clock says', async () => {
  const { store, computer, task, server, make, pass, log } = left()
  const watcher = task.leaves(NODE, { folder: join(task.path, 'apps', 'web') })
  const atWork = task.leaves('/usr/bin/python3', { cores: 1 })
  const elsewhere = task.leaves(NODE, { listens: [3000], folder: '/tmp/try' })
  const kept = task.leaves(NODE, { listens: [3001], keep: true })
  const used = task.leaves(NODE, { listens: [3002] })
  computer.use(used, computer.start('/usr/bin/curl'))
  // It may still write something to another computer.
  const abroad = task.leaves('/usr/bin/rsync')
  computer.abroad.add(abroad)
  const mine = computer.start(NODE, { listens: [4000], folder: task.path, terminal: true })
  const left1 = make()
  task.ends()
  const over = left1.leaves(store.getWorkspace(task.id))
  await pass(20_000)
  await over
  expect(computer.done.toSorted()).toEqual([`SIGTERM ${server}`, `SIGTERM ${watcher}`].toSorted())
  for (const id of [atWork, elsewhere, kept, used, abroad, mine]) expect(computer.all.has(id)).toBe(true)
  // Only the log has it: a note would make the task look as if something had happened in it.
  expect(task.told()).toEqual([])
  expect(log().map(({ detail }) => detail)).toEqual(Array(2).fill('Because the folders of the task go.'))
  // A second time, as in an archive, nothing more is done, also not to what somebody uses.
  const { length } = computer.done
  const again = left1.leaves(store.getWorkspace(task.id))
  await pass(2_000)
  await again
  expect(computer.done).toHaveLength(length)
})

test('a database in the folders goes with them, unless what asks it is used or kept', async () => {
  const goes = async (more: Parameters<ReturnType<ReturnType<typeof setup>['task']>['leaves']>[1], isUsed = false) => {
    const made = left()
    const { store, computer, task, server, make, pass } = made
    const databases = [
      task.leaves(POSTGRES, { listens: [5433] }),
      // With its socket in the folder, which goes too.
      task.leaves('/opt/homebrew/bin/redis-server', { listens: [6380] }),
    ]
    computer.sockets.add(databases[1] as number)
    // The server of another task of its project, in which nobody works now.
    const other = made.add('A page')
    other.begin()
    const its = other.leaves(NODE, { listens: [3000], ...more })
    other.ends()
    if (isUsed) computer.use(its, computer.start('/usr/bin/curl'))
    const behind = make()
    task.ends()
    const over = behind.leaves(store.getWorkspace(task.id))
    await pass(20_000)
    await over
    expect(computer.done[0]).toBe(`SIGTERM ${server}`)
    expect(computer.all.has(its)).toBe(true)
    vi.useRealTimers()
    return databases.filter((id) => computer.done.includes(`SIGTERM ${id}`)).length
  }
  // Its files are gone in a moment, so it does not wait for what rests.
  expect(await goes({})).toBe(2)
  expect(await goes({}, true)).toBe(0)
  expect(await goes({ keep: true })).toBe(0)
  expect(await goes({ cores: 1 })).toBe(0)
})

test('a page in the browser of the app, which shows the task that goes, keeps none of it', async () => {
  const { store, shown, computer, task, server, make, pass } = left()
  const network = computer.start('/Applications/Vecdo.app/Contents/Frameworks/Vecdo Helper', { parent: APP })
  for (const to of [ENGINE, server]) computer.use(to, network)
  shown.add(task.chatId)
  const behind = make()
  task.ends()
  const over = behind.leaves(store.getWorkspace(task.id))
  await pass(20_000)
  await over
  expect(computer.done).toEqual([`SIGTERM ${server}`])
})

test('what is left of a task that was deleted ends too, once nobody uses it', async () => {
  const made = left()
  const { store, computer, task, server, make, pass, log } = made
  const folder = join(tmpdir(), 'try')
  const elsewhere = task.leaves(NODE, { listens: [3000], folder })
  const database = task.leaves(POSTGRES, { listens: [5433], folder })
  const kept = task.leaves(NODE, { listens: [3001], folder, keep: true })
  const first = make()
  task.ends()
  await pass(MINUTE)
  // Somebody else began this one after the end of its work, with its mark.
  const later = task.leaves(NODE, { listens: [3002], folder })
  const curl = computer.start('/usr/bin/curl')
  computer.use(server, curl)
  const over = first.leaves(store.getWorkspace(task.id))
  await pass(20_000)
  await over
  expect(computer.done).toEqual([])
  const other = made.add('The tests')
  other.begin()
  store.deleteWorkspace(task.id)
  await pass(3 * MINUTE)
  expect(computer.done).toEqual([])
  // Nobody else needs what is only its own.
  await pass(6 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${elsewhere}`])
  computer.ends(curl)
  // Also for the next engine.
  await first.close()
  make()
  await pass(10 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${elsewhere}`, `SIGTERM ${server}`])
  // Its database stays for the others of its project, and for what may ask it and goes on.
  other.ends()
  await pass(3 * HOUR)
  expect(computer.done).toHaveLength(2)
  for (const id of [kept, later]) {
    expect(computer.all.has(id)).toBe(true)
    computer.ends(id)
  }
  // Nobody had used these either, all that time.
  await pass(7 * MINUTE)
  expect(computer.done.slice(2)).toEqual([`SIGTERM ${database}`])
  // Its log went with it, and no chat of another one hears of it.
  expect(log()).toEqual([])
  expect(other.told()).toEqual([])
})

test('when a whole project was removed, what its tasks left ends after that', async () => {
  const made = setup()
  const { store, computer, make, pass } = made
  const projectId = made.project('blog')
  const [task, other] = [made.task('The API', { projectId }), made.task('A page', { projectId })]
  for (const one of [task, other]) one.begin()
  const folder = join(tmpdir(), 'try')
  const database = task.leaves(POSTGRES, { listens: [5433], folder })
  const server = other.leaves(NODE, { listens: [3000], folder })
  const beside = computer.start(NODE, { listens: [4000], folder: join('/dev', 'blog') })
  make()
  for (const one of [task, other]) one.ends()
  for (const one of [task, other]) store.deleteWorkspace(one.id)
  store.removeProject(projectId)
  await pass(12 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`, `SIGTERM ${database}`])
  expect(computer.all.has(beside)).toBe(true)
})

test('a program whose chat this Vecdo never had is left alone', async () => {
  const { computer, task, marks, make, pass } = left()
  const stranger = computer.start(NODE, { listens: [3000], folder: task.path, ...{ mark: null } })
  const nobody = Object.values(marks.of(randomUUID()))[0] ?? null
  Object.assign(computer.all.get(stranger) ?? {}, { mark: nobody })
  make()
  task.ends()
  await pass(6 * HOUR)
  expect(computer.all.has(stranger)).toBe(true)
})

test('what ends already gets nothing more from somebody else who wants its end', async () => {
  const { store, computer, task, server, make, pass, log } = left(setup(), { deaf: ['SIGTERM'] })
  const behind = make()
  task.ends()
  const both = [0, 1].map(() => behind.leaves(store.getWorkspace(task.id)))
  await pass(20_000)
  await Promise.all(both)
  expect(computer.done).toEqual([`SIGTERM ${server}`, `SIGKILL ${server}`])
  expect(log()).toHaveLength(1)
})

test('what all of a project use does not end with the folders of one task while another one goes on', async () => {
  const made = left()
  const { store, states, computer, task, server, make, pass } = made
  const database = task.leaves(POSTGRES, { listens: [5433] })
  const emulator = task.leaves(EMULATOR, { listens: [5554] })
  const other = made.add('The tests')
  const elsewhere = made.add('A page', { projectId: made.project('blog') })
  const behind = make()
  task.ends()
  const goes = async () => {
    const over = behind.leaves(store.getWorkspace(task.id))
    await pass(20_000)
    await over
  }
  other.begin()
  elsewhere.begin()
  await goes()
  expect(computer.done).toEqual([`SIGTERM ${server}`])
  // It waits for a check on GitHub, and goes on after that.
  other.ends()
  states.set(other.chatId, { is: 'watched', until: Date.now() + 10 * MINUTE } as unknown as TaskState)
  await goes()
  expect(computer.done).toHaveLength(1)
  // One that is archived goes on with nothing, whatever it waits for.
  store.archiveWorkspace(other.id, Date.now())
  await goes()
  expect(computer.done.toSorted()).toEqual([server, database, emulator].map((id) => `SIGTERM ${id}`).toSorted())
})

test('where nobody can tell how busy something is, it goes on also without its folders and without Vecdo', async () => {
  const { store, computer, task, make, pass } = left()
  const behind = make()
  task.ends()
  // Two looks at once say nothing of what was between them, like where the clock stands still.
  const at = Date.now()
  const { programs } = computer.computer
  computer.computer.programs = async () => {
    const said = await programs()
    return said && { ...said, at }
  }
  for (const ends of [() => behind.leaves(store.getWorkspace(task.id)), () => behind.close(true)]) {
    const over = ends()
    await pass(20_000)
    await over
    expect(computer.done).toEqual([])
  }
})

test('an archive never fails for it, and takes no more than some seconds', async () => {
  const { store, computer, task, server, make, pass } = left(setup(), { deaf: ['SIGTERM', 'SIGKILL'] })
  const left1 = make()
  task.ends()
  let isOver = false
  const over = left1.leaves(store.getWorkspace(task.id)).then(() => {
    isOver = true
  })
  await pass(12_000)
  expect(isOver).toBe(true)
  await over
  expect(computer.all.has(server)).toBe(true)
  computer.silent.add('marks')
  await left1.leaves(store.getWorkspace(task.id))
  computer.marks = () => Promise.reject(new Error('It broke'))
  await left1.leaves(store.getWorkspace(task.id))
})

test('when Vecdo ends for good, what nobody uses ends with it, and else it is left to the next engine', async () => {
  const { computer, task, server, make, pass } = left()
  const job = task.leaves('/usr/bin/python3', { cores: 1 })
  const used = task.leaves(NODE, { listens: [3000] })
  computer.use(used, computer.start('/usr/bin/curl'))
  const first = make()
  task.ends()
  await pass(3 * MINUTE)
  // Like for an update, or a restart of the computer.
  await first.close()
  expect(computer.done).toEqual([])

  const second = make()
  await pass(2 * MINUTE)
  const over = second.close(true)
  await pass(20_000)
  await over
  expect(computer.done).toEqual([`SIGTERM ${server}`])
  for (const id of [job, used]) expect(computer.all.has(id)).toBe(true)
  expect(task.told()).toEqual(['Vecdo stopped node on port 5173, because Vecdo ended.'])
  // Nothing of it goes on after that.
  const { looks } = computer
  await pass(2 * HOUR)
  expect(computer.looks).toBe(looks)
})

test('nobody looks while nothing of a task runs, but a moment after each turn', async () => {
  const { computer, make, pass, ...made } = setup()
  let marks = 0
  const { marks: see } = computer
  computer.marks = () => {
    marks++
    return see()
  }
  const task = made.task()
  make()
  await pass(5 * HOUR)
  expect(marks).toBe(1)
  for (let turn = 0; turn < 3; turn++) {
    task.begin()
    task.ends()
    await pass(HOUR)
  }
  expect(marks).toBe(4)
  // The marks alone said that there is nothing, which costs next to nothing.
  expect([computer.looks, computer.watches]).toEqual([0, 0])
})

test('what Vecdo itself stopped is no work of an agent, whose turn only answered the user', async () => {
  const { store, task, make, pass, log } = left()
  make()
  task.ends()
  await pass(33 * MINUTE)
  expect(log()).toMatchObject([{ by: 'left' }])
  const turn = store.listTurns(task.id).at(-1)
  if (!turn) throw new Error('It has one')
  // Its folder is as it was, and nothing was committed.
  const trees = async () => new Map([['', 'the same']])
  const workspaces = { trees, saved: trees, head: async () => 'the same' }
  expect(await didSomething({ store, workspaces }, turn)).toBe(false)
  store.pass(turn, { category: 'push', title: 'Push a branch?', detail: 'git push', by: 'fullPermission' }, null)
  expect(await didSomething({ store, workspaces }, turn)).toBe(true)
})

// ---- By hand, and when the user wants none of it ----

test('the user stops by hand what Vecdo leaves, whoever uses it and whatever the clock says', async () => {
  const { computer, task, server, make, pass, log } = left(setup(), { cores: 1, keep: true })
  computer.use(server, computer.start('/usr/bin/curl'))
  const behind = make()
  task.ends()
  await pass(2 * MINUTE)
  const [mine] = (await behind.list()).get(task.id) ?? []
  expect(mine).toMatchObject({ name: 'node', ports: [5173], ended: false })
  const over = behind.stop([mine?.id ?? ''])
  await pass(5_000)
  expect(await over).toMatchObject([{ name: 'node', ports: [5173], ended: true }])
  expect(computer.done).toEqual([`SIGTERM ${server}`])
  expect(task.told()).toEqual(['You stopped node on port 5173.'])
  // It is no step that went on without them, and its agent hears who did it.
  expect(log()).toEqual([])
  expect(task.heard()).toContain(
    'The user has stopped this, which you had left running: node on port 5173. Start it again only when they ask for it.',
  )
  await expect(behind.stop([mine?.id ?? ''])).rejects.toThrow('It does not run any more.')
})

test('by hand a server goes before its database, and Vecdo Bot does it only as the user wrote', async () => {
  const { computer, task, server, make, pass } = left()
  const database = task.leaves(POSTGRES, { listens: [5433] })
  const behind = make()
  task.ends()
  await pass(2 * MINUTE)
  const ids = ((await behind.list()).get(task.id) ?? []).flatMap(({ id = '' }) => id)
  const over = behind.stop(ids, { byBot: true })
  await pass(5_000)
  await over
  expect(computer.done).toEqual([`SIGTERM ${server}`, `SIGTERM ${database}`])
  expect(task.told()).toEqual(['Vecdo Bot stopped node on port 5173 and postgres on port 5433, as you wrote.'])
})

test('by hand nothing ends in which somebody else has a part, or that has the number of one that ended', async () => {
  const { computer, task, server, make, pass } = left()
  const behind = make()
  task.ends()
  await pass(2 * MINUTE)
  const id = (await behind.list()).get(task.id)?.[0]?.id ?? ''
  // Of another chat of this Vecdo, like one that asked the daemon of pm2 for something.
  const theirs = computer.start(NODE, { parent: server, folder: task.path, mark: marksOfNobody(task) })
  await expect(behind.stop([id])).rejects.toThrow('Somebody else has a part in node on port 5173')
  expect(await behind.list()).toEqual(new Map())
  computer.ends(theirs)
  computer.ends(server)
  computer.start('/Applications/Notes.app/Contents/MacOS/Notes', { id: server, started: Date.now() })
  await expect(behind.stop([id])).rejects.toThrow('It does not run any more.')
  expect(computer.done).toEqual([])
})

test('by hand what may lose its data ends only when the user said so', async () => {
  const { computer, task, make, pass } = left()
  const notebook = task.leaves('/usr/bin/python3', { listens: [8888] })
  const behind = make()
  task.ends()
  await pass(2 * MINUTE)
  const its = ((await behind.list()).get(task.id) ?? []).find(({ name }) => name === 'python3')
  expect(its?.loses).toBe(true)
  await expect(behind.stop([its?.id ?? ''])).rejects.toThrow(
    'The data of python3 on port 8888 may be gone once it stops.',
  )
  const over = behind.stop([its?.id ?? ''], { data: true })
  await pass(5_000)
  await over
  expect(computer.done).toEqual([`SIGTERM ${notebook}`])
})

test('what does not end by hand either is told, and left alone by the clock', async () => {
  const { computer, task, server, make, pass } = left(setup(), { deaf: ['SIGTERM', 'SIGKILL'] })
  const behind = make()
  task.ends()
  await pass(2 * MINUTE)
  const id = (await behind.list()).get(task.id)?.[0]?.id ?? ''
  const over = behind.stop([id])
  await pass(10_000)
  expect(await over).toMatchObject([{ ended: false, id }])
  expect(task.told()).toEqual(['This did not end: node on port 5173.'])
  const { length } = computer.done
  await pass(3 * HOUR)
  expect(computer.done).toHaveLength(length)
  expect(computer.all.has(server)).toBe(true)
})

test('when the user wants none of it, nothing ends by itself, also not with a folder or with Vecdo', async () => {
  const { store, computer, task, server, make, pass } = left(setup(), { cores: 0 })
  store.changeSettings({ leftRunning: { ends: false } })
  const first = make()
  task.ends()
  await pass(6 * HOUR)
  await first.leaves(store.getWorkspace(task.id))
  await first.close(true)
  expect([...computer.done, ...task.told()]).toEqual([])
  // Nobody looks either, but by hand it goes.
  const { looks } = computer
  const second = make()
  await pass(6 * HOUR)
  expect(computer.looks).toBe(looks)
  const ids = ((await second.list()).get(task.id) ?? []).flatMap(({ id = '' }) => id)
  expect(ids).toHaveLength(1)
  // Once it is on again, it is looked at as always.
  store.changeSettings({ leftRunning: { ends: true } })
  second.begin()
  await pass(33 * MINUTE)
  expect(computer.done).toEqual([`SIGTERM ${server}`])
})

test('a chat of This computer leaves no marks, because what runs there is for the user', () => {
  const made = setup()
  const here = made.make()
  const inProject = made.task()
  const onComputer = made.task('Clean up', { projectId: made.project('This computer', { isComputer: true }) })
  expect(here.marksFor(inProject.chatId)).toEqual(made.marks.of(inProject.chatId))
  expect(here.marksFor(onComputer.chatId)).toEqual({})
  expect(here.marksFor(randomUUID())).toEqual({})
})
