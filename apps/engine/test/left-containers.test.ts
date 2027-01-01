import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import type { Container, Running } from '../src/computer-look.ts'
import type { DockerFilter } from '../src/docker-filter.ts'
import { groupsOf, LeftContainers } from '../src/left-containers.ts'
import { temporaryFolder } from './helpers.ts'
import { program } from './pretend-computer.ts'
import { HOUR, MINUTE, setup as setupOf } from './pretend-left.ts'

// Which containers Vecdo stops that a task left running, and which not, with a Docker that is made up. Nothing here
// reaches the Docker of the computer that the tests run on. That the filter says which ones a task started is in
// docker-filter.test.ts.

/** A container, as the Docker of a test has it. */
interface Made {
  id: string
  name: string
  image: string
  /** The project of the task that made it, as the filter wrote it there. */
  project: string | null
  startedAt: number
  running: boolean
  /** Ports of this computer, and those inside. */
  ports: number[]
  inside: string[]
  networks: string[]
  mode: string
  rm: boolean
  tmpfs: string[]
  /** The same by `--mount type=tmpfs`. */
  mounts: string[]
  execs: string[]
  cores: number | null
}

const idOf = (n: number) => n.toString(16).padStart(64, 'c')

/** A Docker with its containers, a server of it and what is asked of it. */
class PretendContainers {
  readonly all: Made[] = []
  /** What was asked of it, but for looks. */
  readonly done: string[] = []
  asked = 0
  /** Whether it runs, sleeps as far as anybody can tell without waking it, or does not answer. */
  is: 'on' | 'off' | 'asleep' | 'silent' | 'broken' = 'on'
  /** The ports to which somebody is connected, and whether a docker command runs. */
  readonly used = new Set<number>()
  command = false
  beforeStop: (() => void) | null = null
  #heard: Parameters<DockerFilter['onStarted']>[0] = () => {}

  make(name: string, more: Partial<Made> = {}): Made {
    const made: Made = {
      ...{ id: idOf(this.all.length + 1), name, image: 'postgres:17', project: null, startedAt: Date.now() },
      ...{ running: true, ports: [], inside: [], networks: ['bridge'], mode: 'bridge', rm: false },
      ...{ tmpfs: [], mounts: [], execs: [], cores: 0.01, ...more },
    }
    this.all.push(made)
    return made
  }

  /** A task starts it through the filter, which hears of that once Docker said that it runs. */
  async start(one: Made, task: { id: string; projectId: string }, again = false): Promise<void> {
    Object.assign(one, { running: true, startedAt: Date.now() })
    this.#heard({ workspaceId: task.id, projectId: task.projectId, folders: [] }, one.name, again)
    for (let n = 0; n < 5; n++) await Promise.resolve()
  }

  readonly docker: Pick<DockerFilter, 'ask' | 'onStarted'> = {
    onStarted: (listener) => {
      this.#heard = listener
    },
    ask: async (method, path) => {
      this.asked++
      if (this.is === 'silent') throw new Error('Docker does not answer')
      if (this.is === 'broken') return { status: 500, json: null, said: 'It broke' }
      if (path === '/containers/json') return { status: 200, json: this.#list(), said: '' }
      const [, name = '', what = ''] = /^\/containers\/([\w.-]+)\/(json|stop\?t=\d+)$/.exec(path) ?? []
      const one = this.all.find(({ id, name: called }) => id === name || called === name)
      if (method === 'GET' && what === 'json')
        return one ? { status: 200, json: inspected(one), said: '' } : { status: 404, json: null, said: 'No such' }
      this.beforeStop?.()
      this.done.push(`${method} ${one?.name} ${what}`)
      if (one) one.running = false
      return { status: one ? 204 : 404, json: null, said: '' }
    },
  }

  #list = () =>
    this.all
      .filter(({ running }) => running)
      .map(({ id, networks, mode }) => ({
        ...{ Id: id, HostConfig: { NetworkMode: mode } },
        NetworkSettings: { Networks: Object.fromEntries(networks.map((one) => [one, {}])) },
      }))

  readonly computer = {
    system: 'macos' as const,
    programs: async () => ({
      ...{ at: Date.now(), placed: true },
      all: (this.is === 'off'
        ? []
        : this.is === 'asleep'
          ? [program(60, 1, '/Applications/Docker.app/Contents/MacOS/com.docker.backend'), program(61, 1, 'vfkit')]
          : [program(60, 1, '/Applications/OrbStack.app/Contents/Frameworks/OrbStack Helper')]) as Running[],
    }),
    containers: async (): Promise<Container[]> =>
      this.all.map(({ name, cores }) => ({ name, cores, memory: 1, task: null, folder: null })),
  }
  readonly isUsed = async (ports: number[]) => this.command || ports.some((port) => this.used.has(port))
}

const inspected = (one: Made) => ({
  ...{ Id: one.id, Name: `/${one.name}`, Config: { Image: one.image, ExposedPorts: of(one.inside, {}) } },
  State: { Status: one.running ? 'running' : 'exited', StartedAt: new Date(one.startedAt).toISOString() },
  HostConfig: {
    Annotations: one.project ? { 'vecdo.project': one.project, 'vecdo.task': 'whose' } : null,
    ...{ AutoRemove: one.rm, Tmpfs: of(one.tmpfs, '') },
  },
  Mounts: one.mounts.map((Destination) => ({ Type: 'tmpfs', Destination })),
  NetworkSettings: { Ports: Object.fromEntries(one.ports.map((port) => [`${port}/tcp`, [{ HostPort: `${port}` }]])) },
  ExecIDs: one.execs.length > 0 ? one.execs : null,
})
const of = <T>(names: string[], value: T) => Object.fromEntries(names.map((name) => [name, value]))

/** An engine whose tasks started containers, on a computer of the test. */
function setup(folder = join(temporaryFolder(), 'docker', 'started')) {
  const containers = new PretendContainers()
  const source = (chatOf: (task: string) => string | null) =>
    new LeftContainers({
      ...{ docker: containers.docker, folder, computer: containers.computer, used: containers.isUsed, chatOf },
    })
  // The store comes with the engine, which looks for the chat of a task only later.
  let chatOf = (_: string): string | null => null
  const more = [source((task) => chatOf(task))]
  const made = setupOf({ more })
  chatOf = (task) => made.store.listChats(task).at(-1)?.id ?? null
  const task = made.task()
  const its = { id: task.id, projectId: made.shop }
  const database = (name = 'shop-db', more: Partial<Made> = {}) =>
    containers.make(name, { project: made.shop, ports: [5433], inside: ['5432/tcp'], ...more })
  const notes = () => {
    try {
      return readdirSync(folder)
    } catch {
      return []
    }
  }
  return { ...made, add: made.task, task, its, containers, database, notes, folder }
}

const STOPPED = (what: string) =>
  `Vecdo stopped what this task had left running, because nobody had used it for 30 minutes: ${what}. Write here when you need it again, and its agent starts it.`

test('a container that a task left is stopped after half an hour, and never removed', async () => {
  const { containers, database, task, its, make, pass, log, notes } = setup()
  const made = database()
  task.begin()
  await containers.start(made, its)
  expect(notes()).toEqual([made.id])
  make()
  task.ends()
  await pass(30 * MINUTE)
  expect(containers.done).toEqual([])
  await pass(3 * MINUTE)
  // With a whole minute to write what it has.
  expect(containers.done).toEqual(['POST shop-db stop?t=60'])
  expect(task.told()).toEqual([STOPPED('the container shop-db on port 5433')])
  expect(log()).toMatchObject([{ title: 'Stop the container shop-db on port 5433?', by: 'left' }])
  // It is still there, with all that is in it, and nothing else is asked of Docker once nobody runs.
  expect(containers.all).toHaveLength(1)
  await pass(6 * MINUTE)
  expect(notes()).toEqual([])
  const { asked } = containers
  await pass(3 * HOUR)
  expect(containers.asked).toBe(asked)
})

test('the next engine knows which containers the tasks of the one before it started', async () => {
  const { containers, database, task, its, make, pass, folder } = setup()
  const made = database()
  task.begin()
  await containers.start(made, its)
  // What a crash left in the middle of a note says nothing, nor does a file of somebody else.
  writeFileSync(join(folder, idOf(99)), '{"task":"')
  writeFileSync(join(folder, 'README'), 'x')
  task.ends({ type: 'turn.stopped', by: 'engine' })
  make()
  await pass(33 * MINUTE)
  expect(containers.done).toEqual(['POST shop-db stop?t=60'])
})

test('one that the user started, or started again, is theirs, also when a task made it', async () => {
  const { containers, database, task, its, make, pass, notes } = setup()
  task.begin()
  const [its1, later, mine] = [database(), database('shop-mail'), database('shop-cache', { project: null })]
  await containers.start(its1, its)
  await containers.start(later, its)
  // One that no task made, which an agent may start but which is of the user.
  await containers.start(mine, its)
  // Of another project, like one with the same name that came since.
  await containers.start(database('blog-db', { project: 'another' }), its)
  expect(notes().toSorted()).toEqual([its1.id, later.id].toSorted())
  make()
  task.ends()
  await pass(10 * MINUTE)
  // In a terminal of theirs: it runs since another moment.
  later.startedAt = Date.now()
  await pass(6 * HOUR)
  expect(containers.done).toEqual(['POST shop-db stop?t=60'])
  expect(notes()).toEqual([])
})

test('one that a task only started again counts where a task had started it before', async () => {
  const { containers, database, task, its, notes } = setup()
  task.begin()
  const [ofUser, ofTask] = [database(), database('shop-mail')]
  await containers.start(ofUser, its, true)
  expect(notes()).toEqual([])
  await containers.start(ofTask, its)
  await containers.start(ofTask, its, true)
  expect(notes()).toEqual([ofTask.id])
})

test('all tasks of a project may need its containers', async () => {
  const made = setup()
  const { containers, database, task, its, make, pass } = made
  const other = made.add('The tests')
  const elsewhere = made.add('A page', { projectId: made.project('blog') })
  task.begin()
  await containers.start(database(), its)
  make()
  task.ends()
  other.begin()
  elsewhere.begin()
  await pass(5 * HOUR)
  expect(containers.done).toEqual([])
  other.ends()
  await pass(36 * MINUTE)
  expect(containers.done).toHaveLength(1)
})

test('somebody who is connected, a docker command and a shell in it keep it', async () => {
  const { containers, database, task, its, make, pass } = setup()
  task.begin()
  const made = database()
  await containers.start(made, its)
  make()
  task.ends()
  containers.used.add(5433)
  await pass(2 * HOUR)
  expect(containers.done).toEqual([])
  containers.used.clear()
  containers.command = true
  await pass(2 * HOUR)
  expect(containers.done).toEqual([])
  containers.command = false
  made.execs.push('a-shell')
  await pass(2 * HOUR)
  expect(containers.done).toEqual([])
  // They were in it until now.
  made.execs.length = 0
  await pass(25 * MINUTE)
  expect(containers.done).toEqual([])
  await pass(11 * MINUTE)
  expect(containers.done).toHaveLength(1)
})

test('what would be gone with its end stays, and its chat says so once', async () => {
  const { containers, database, task, its, make, pass } = setup()
  task.begin()
  // `docker run --rm`, which removes it with its volumes as soon as it ends, and data that is only in the memory.
  await containers.start(database('shop-db', { rm: true }), its)
  await containers.start(database('shop-test', { ports: [5434], tmpfs: ['/var/lib/postgresql/data'] }), its)
  await containers.start(database('shop-more', { ports: [5435], mounts: ['/data'] }), its)
  // What is only for a while there is no data.
  const plain = database('shop-tmp', { ports: [5436], tmpfs: ['/tmp', '/run/postgresql'], mounts: ['/dev/shm'] })
  await containers.start(plain, its)
  make()
  task.ends()
  await pass(3 * HOUR)
  expect(containers.done).toEqual(['POST shop-tmp stop?t=60'])
  const stays = (what: string) =>
    `Still running from this task: the container ${what}, which nobody uses now. Vecdo leaves it, because its data goes once it stops. Write here when its agent should stop it.`
  expect(task.told().toSorted()).toEqual(
    [stays('shop-db on port 5433'), stays('shop-test on port 5434'), stays('shop-more on port 5435')]
      .concat(STOPPED('the container shop-tmp on port 5436'))
      .toSorted(),
  )
})

test('a server and its database in a network of their own end together, the database last', async () => {
  const { containers, database, task, its, make, pass } = setup()
  const networks = ['shop_default']
  task.begin()
  const db = database('shop-db-1', { networks, ports: [] })
  await containers.start(db, its)
  const web = containers.make('shop-web-1', { networks, project: its.projectId, image: 'shop-web', ports: [8080] })
  await containers.start(web, its)
  make()
  task.ends()
  // Nobody is connected to the database from outside, but it is needed for as long as somebody uses the server.
  containers.used.add(8080)
  await pass(3 * HOUR)
  expect(containers.done).toEqual([])
  containers.used.clear()
  await pass(36 * MINUTE)
  expect(containers.done).toEqual(['POST shop-web-1 stop?t=60', 'POST shop-db-1 stop?t=60'])
  expect(task.told()).toEqual([STOPPED('the container shop-db-1 and the container shop-web-1 on port 8080')])
})

test('one that is in a network with a container of somebody else stays', async () => {
  const { containers, database, task, its, make, pass } = setup()
  task.begin()
  const networks = ['shop_default']
  await containers.start(database('shop-db', { networks }), its)
  // The user started the server that needs it, in the same compose project.
  containers.make('shop-web', { networks, ports: [8080] })
  // In the network that all share, nobody belongs to anybody.
  await containers.start(database('shop-mail', { ports: [1025] }), its)
  containers.make('of-the-user', { ports: [9000] })
  make()
  task.ends()
  await pass(6 * HOUR)
  expect(containers.done).toEqual(['POST shop-mail stop?t=60'])
})

test('two in one network that are of tasks of two projects stay, because nobody knows who needs them', async () => {
  const made = setup()
  const { containers, database, task, its, make, pass } = made
  const blog = made.project('blog')
  const other = made.add('The blog', { projectId: blog })
  const networks = ['dev']
  task.begin()
  other.begin()
  await containers.start(database('shop-db', { networks }), its)
  const second = database('blog-db', { networks, project: blog, ports: [5434] })
  await containers.start(second, { id: other.id, projectId: blog })
  make()
  task.ends()
  other.ends()
  await pass(6 * HOUR)
  expect(containers.done).toEqual([])
})

test('which containers belong together', () => {
  const [a, b, c, d, e] = [1, 2, 3, 4, 5].map(idOf) as [string, string, string, string, string]
  const listed = (Id: string, networks: string[], NetworkMode = 'default') => ({
    ...{ Id, HostConfig: { NetworkMode } },
    NetworkSettings: { Networks: Object.fromEntries(networks.map((one) => [one, {}])) },
  })
  const groups = (...all: ReturnType<typeof listed>[]) => groupsOf(all).map((ids) => ids.toSorted())
  expect(groups(listed(a, ['bridge']), listed(b, ['bridge']), listed(c, ['none']), listed(d, ['host']))).toEqual([
    [a],
    [b],
    [c],
    [d],
  ])
  // By one that is in both.
  expect(
    groups(listed(a, ['x']), listed(b, ['x', 'y']), listed(c, ['y']), listed(d, ['z']), listed(e, ['bridge'])),
  ).toEqual([[a, b, c], [d], [e]])
  // Two whose networks another one brings together only later.
  expect(groups(listed(a, ['x']), listed(b, ['y']), listed(c, ['x', 'y']))).toEqual([[a, b, c]])
  // In the network of another container, like a proxy beside it.
  expect(groups(listed(a, ['bridge']), listed(b, [], `container:${a}`))).toEqual([[a, b]])
  expect(groups(listed(a, [], `container:${b}`), listed(b, ['x']), listed(c, ['x']))).toEqual([[a, b, c]])
  // One that is not there any more, and what Docker does not say.
  expect(groups(listed(a, [], `container:${b}`), { Id: c } as never)).toEqual([[a], [c]])
})

test('one at work stays, and so does one that nobody can connect to, or of which nobody knows how busy it is', async () => {
  const { containers, database, task, its, make, pass } = setup()
  task.begin()
  await containers.start(database('shop-import', { cores: 2.1 }), its)
  await containers.start(database('shop-worker', { ports: [], inside: [], image: 'shop-worker' }), its)
  await containers.start(database('shop-db', { ports: [5434], cores: null }), its)
  make()
  task.ends()
  await pass(5 * HOUR)
  expect(containers.done).toEqual([])
  expect(task.told()).toEqual([
    'Still running from this task: the container shop-import on port 5433, which keeps about 2 processors busy. Vecdo leaves it, because it may be at work. Write here when its agent should stop it.',
  ])
})

test.each(['off', 'asleep', 'silent', 'broken'] as const)(
  'a Docker that is %s is not woken, and holds nothing else up',
  async (is) => {
    const { computer, containers, database, task, its, make, pass, notes } = setup()
    task.begin()
    await containers.start(database(), its)
    const server = task.leaves('/opt/homebrew/bin/node', { listens: [5173] })
    containers.is = is
    const { asked } = containers
    make()
    task.ends()
    await pass(2 * HOUR)
    expect(containers.done).toEqual([])
    if (is === 'off' || is === 'asleep') expect(containers.asked).toBe(asked)
    // What is no container goes all the same.
    expect(computer.done).toEqual([`SIGTERM ${server}`])
    // And once it is there, it is known which ones a task had started.
    expect(notes()).toHaveLength(1)
    containers.is = 'on'
    task.begin()
    task.ends()
    await pass(36 * MINUTE)
    expect(containers.done).toEqual(['POST shop-db stop?t=60'])
  },
)

test('without a container of a task Docker is never asked', async () => {
  const { containers, task, make, pass } = setup()
  containers.make('of-the-user', { ports: [5432] })
  make()
  task.begin()
  task.leaves('/opt/homebrew/bin/node', { listens: [5173] })
  task.ends()
  await pass(3 * HOUR)
  expect(containers.asked).toBe(0)
})

test('one that somebody started anew or uses right before the end is not stopped', async () => {
  /** Something changes after so many questions to Docker. */
  const begins = async (at: number, changes: (containers: PretendContainers, made: Made) => void) => {
    const { containers, database, task, its, make, pass, log } = setup()
    task.begin()
    const made = database()
    await containers.start(made, its)
    make()
    task.ends()
    await pass(30 * MINUTE)
    // Two looks, each with a question for the list and one for it, and then the one right before the end.
    const { ask } = containers.docker
    let asked = 0
    containers.docker.ask = async (method, path, ...rest) => {
      const said = await ask(method, path, ...rest)
      if (++asked === at) changes(containers, made)
      return said
    }
    await pass(3 * MINUTE)
    expect(asked).toBe(5)
    expect(containers.done).toEqual([])
    expect(log()).toEqual([])
    expect(task.told()).toEqual([])
  }
  await begins(4, (_, made) => Object.assign(made, { startedAt: Date.now() }))
  await begins(4, (_, made) => made.execs.push('a-shell'))
  await begins(5, (containers) => void containers.used.add(5433))
})

test('the names that an agent chose stand among the words of Vecdo only as plain ones', async () => {
  const { containers, database, task, its, make, pass } = setup()
  task.begin()
  await containers.start(database(`x${'a'.repeat(60)}`), its)
  make()
  task.ends()
  await pass(33 * MINUTE)
  expect(task.told()).toEqual([STOPPED('a container on port 5433')])
})

test('a folder of notes that is not there, or a file in its place, stops nothing else', async () => {
  const folder = join(temporaryFolder(), 'started')
  mkdirSync(join(folder, '..'), { recursive: true })
  writeFileSync(folder, 'x')
  const { computer, containers, database, task, its, make, pass } = setup(folder)
  task.begin()
  await containers.start(database(), its)
  const server = task.leaves('/opt/homebrew/bin/node', { listens: [5173] })
  make()
  task.ends()
  await pass(36 * MINUTE)
  expect(containers.done).toEqual([])
  expect(computer.done).toEqual([`SIGTERM ${server}`])
})
