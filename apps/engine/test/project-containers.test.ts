import { mkdirSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import { keepData } from '../src/guard.ts'
import { linkFolder } from '../src/platform.ts'
import {
  CONTAINER_FIELDS,
  choose,
  type ProjectFolder,
  type ServiceContainer,
  serviceContainersIn,
  type Wanted,
} from '../src/project-containers.ts'
import { keepFromAgents } from '../src/secret-paths.ts'
import { temporaryFolder } from './helpers.ts'

// Which containers Vecdo starts for a project, from what Docker says of all of them. Nothing here talks to a Docker.

const FOLDERS: ProjectFolder[] = [
  { project: 'shop', task: null, path: '/dev/shop' },
  { project: 'shop', task: 'cart', path: '/work/shop/cart' },
  { project: 'shop', task: 'search', path: '/work/shop/search' },
  { project: 'shop', task: 'old', path: '/work/shop/old' },
  { project: 'blog', task: null, path: '/dev/blog' },
  // A project in the folder of another one.
  { project: 'docs', task: null, path: '/dev/shop/docs' },
]

const made = (name: string, more: Partial<ServiceContainer> = {}): ServiceContainer => ({
  ...{ id: name, name, status: 'exited', health: null, exitCode: 0, startedAt: 0, finishedAt: 1 },
  ...{ ports: [], task: null },
  ...{ project: null, folder: '/dev/shop/infra', compose: { project: 'shop', service: name }, once: false, needs: [] },
  ...{ rights: null, sees: [], serves: [], image: 'x', built: false, known: false },
  ...more,
})
const running = { status: 'running' }
/** All services of the shop, for no task. */
const SHOP: Wanted = { project: 'shop', task: null, ports: null, code: [] }
const pick = (all: ServiceContainer[], task: string | null = 'cart', ports: number[] | null = null) => {
  const { start, running: up, taken } = choose(all, FOLDERS, { project: 'shop', task, ports, code: [] })
  return {
    start: start.map(({ name }) => name),
    running: up.map(({ name }) => name),
    taken: taken.map(({ name, port, by }) => `${name} ${port} ${by}`),
  }
}

test('it starts the stopped services of the project, and leaves alone what runs', () => {
  const all = [
    made('postgres', { ports: [55432] }),
    made('mail', { ports: [51025, 58025], ...running }),
    // Nothing on this computer reaches it, so no check of the code can miss it.
    made('worker'),
  ]
  expect(pick(all)).toEqual({ start: ['postgres'], running: ['mail'], taken: [] })
})

test('containers of other projects, of nobody and of the user are never started', () => {
  const all = [
    made('blog-db', { ports: [5432], folder: '/dev/blog', compose: { project: 'blog', service: 'db' } }),
    made('docs-db', { ports: [5433], folder: '/dev/shop/docs/infra' }),
    made('by-hand', { ports: [5434], folder: null, compose: null }),
    made('elsewhere', { ports: [5435], folder: '/dev/shop-old' }),
  ]
  expect(pick(all)).toEqual({ start: [], running: [], taken: [] })
})

test('an agent of another project cannot pretend that its container is of this one', () => {
  // Its labels are what it wrote, and who made it is what the filter wrote.
  expect(pick([made('trap', { ports: [55432], project: 'blog', task: 'evil' })]).start).toEqual([])
  const own = made('own', { ports: [55432], project: 'shop', task: 'cart', folder: '/dev/blog' })
  expect(pick([own]).start).toEqual(['own'])
})

test('when another project has the port, its container goes on and the one of this project does not start', () => {
  const blog = { ports: [5432], folder: '/dev/blog', compose: { project: 'blog', service: 'db' }, ...running }
  const all = [made('postgres', { ports: [5432] }), made('redis', { ports: [6379] }), made('blog-db', blog)]
  expect(pick(all)).toEqual({ start: ['redis'], running: [], taken: ['postgres 5432 blog-db'] })
})

test('what a service needs starts before it, also through others, and never without an end', () => {
  const all = [
    made('api', { ports: [8080], needs: ['queue'] }),
    made('queue', { needs: ['disk', 'api'] }),
    made('disk'),
    made('unrelated'),
  ]
  expect(pick(all).start).toEqual(['disk', 'queue', 'api'])
})

test('one that reaches more than its project only the user starts, and the others start without it', () => {
  const all = [
    made('postgres', { ports: [55432], sees: ['/dev/shop/infra/init', '/etc/localtime'] }),
    made('localstack', { ports: [4566], sees: ['/var/run/docker.sock'] }),
    made('api', { ports: [8080], needs: ['proxy', 'localstack'], sees: ['/work/shop/cart'] }),
    made('proxy', { rights: 'a privileged container' }),
  ]
  expect(pick(all).start).toEqual(['postgres', 'api'])
  const { left, start } = choose(all, FOLDERS, { ...SHOP, task: 'cart', ports: [4566] })
  expect(left.map(({ name, why }) => `${name}: ${why}`)).toEqual([
    'localstack: a container with the socket of Docker, which reaches everything of this computer',
    'proxy: a privileged container',
  ])
  expect(start.map(({ name }) => name)).toEqual(['postgres', 'api'])
  // What the user started themselves is theirs, and stays as it is.
  const on = all.map((one) => (one.name === 'localstack' ? { ...one, ...running } : one))
  expect(pick(on).running).toEqual(['localstack'])
})

test('one that runs the code of the project itself is not started, so that no check tests that one', () => {
  const search = { folder: '/work/shop/search/infra', compose: { project: 'search', service: 'web' } }
  const all = [
    // Built here too, and a database all the same.
    made('postgres', { ports: [55432], built: true, known: true }),
    made('web', { ports: [3000], built: true }),
    // Its image has another name, so only its compose file tells it.
    made('api', { ports: [4000] }),
    made('docs', { ports: [5000], sees: ['/dev/shop'] }),
    made('proxy', { ports: [8080], needs: ['web'] }),
    made('mail', { ports: [51025], sees: ['/dev/shop/infra/mail.conf'] }),
    made('admin', { ports: [3001], built: true, ...running }),
    // It waits for the code, and is a cache all the same, which starts without that.
    made('cache', { ports: [56379], needs: ['web'], known: true }),
    // Of another task, which nobody asked for.
    made('search-web', { ports: [3002], built: true, ...search }),
    // It has the whole computer in it, which is another reason.
    made('watcher', { ports: [9100], sees: ['/'] }),
    // From a registry, by the name of the folder of the project, and one that runs a part of its code.
    made('storefront', { ports: [3003], image: 'ghcr.io/acme/shop-storefront:2' }),
    made('backend', { ports: [4001], image: 'python:3.14-slim', sees: ['/dev/shop/backend'] }),
    // Pages of the project in what shows them, and those of somebody else.
    made('site', { ports: [8082], sees: ['/dev/shop/dist'], serves: ['/dev/shop/dist'] }),
    made('manual', { ports: [8083], sees: ['/dev/blog/dist'], serves: ['/dev/blog/dist'] }),
    // Of others: by the name of a task or of another project nothing is of this one, nor by what runs in it.
    made('cart', { ports: [4002], image: 'acme/cart' }),
    made('blog', { ports: [4004], image: 'acme/blog' }),
    made('mock', { ports: [4003], image: 'node:24' }),
    made('own-database', { ports: [55433], image: 'acme/shop-postgres', known: true }),
  ]
  const of = (ports: number[] | null, containers = all) => {
    const { start, left, code } = choose(containers, FOLDERS, { ...SHOP, ports, code: ['api', 'postgres'] })
    return [start, left, code].map((some) => some.map(({ name }) => name))
  }
  const services = ['postgres', 'mail', 'cache', 'cart', 'blog', 'mock', 'own-database']
  const its = ['web', 'api', 'docs', 'proxy', 'admin', 'storefront', 'backend', 'site']
  expect(of(null)).toEqual([services, ['watcher', 'manual'], its])
  // A check hears nothing of them, and a port of theirs is none of a service that is missing.
  expect(of([55432])).toEqual([services, ['watcher', 'manual'], []])
  for (const port of [3000, 3001, 3003, 4000, 4001, 5000, 8080, 8082]) {
    expect(of([port]), String(port)).toEqual([[], [], []])
  }
  // Where the user's own folder has nothing else, the services count that another task brought.
  const others = [made('web', { ports: [3000], built: true }), made('search-db', { ports: [5432], ...search })]
  expect(of(null, others)).toEqual([['search-db'], [], ['web']])
})

test.runIf(process.platform === 'win32')('on Windows a folder counts in each way in which Docker writes it', () => {
  const folders: ProjectFolder[] = [{ project: 'shop', task: null, path: 'C:\\dev\\shop' }]
  const line = (id: string, service: string, folder: string, source: string) => {
    const of = { project: 'shop', service, 'project.working_dir': folder }
    const labels = Object.fromEntries(Object.entries(of).map(([key, value]) => [`com.docker.compose.${key}`, value]))
    const host = { PortBindings: { '80/tcp': [{ HostPort: String(8000 + id.charCodeAt(0)) }] } }
    return JSON.stringify([id.repeat(64), `/${service}`, null, host, labels, [{ Type: 'bind', Source: source }]])
  }
  const all = serviceContainersIn(
    [
      line('a', 'web', 'C:\\dev\\shop', '/run/desktop/mnt/host/c/dev/shop'),
      line('b', 'api', 'c:/dev/shop', 'C:\\dev\\shop'),
      line('c', 'mail', 'C:\\dev\\shop\\infra', '/run/desktop/mnt/host/c/dev/shop/infra/mail'),
      // Rancher Desktop and an older Docker Desktop name it as it is in their Linux.
      line('d', 'cache', 'C:\\dev\\shop\\infra', '/mnt/c/dev/shop/infra/cache'),
      line('e', 'queue', 'C:\\dev\\shop\\infra', '/host_mnt/c/dev/shop/infra/queue'),
      line('f', 'watcher', 'C:\\dev\\shop\\infra', '/run/desktop/mnt/host/c'),
    ].join('\n'),
  )
  const { start, left, code } = choose(all, folders, SHOP)
  const names = [start, left, code].map((some) => some.map(({ name }) => name))
  expect(names).toEqual([['mail', 'cache', 'queue'], ['watcher'], ['web', 'api']])
})

/** Why only the user starts a container that sees this path, `undefined` when Vecdo may. */
const whyNot = (path: string, folders = FOLDERS, task: string | null = null) => {
  const [{ path: folder = '' } = {}] = folders
  const one = made('db', { ports: [5432], sees: [path], known: true, folder })
  return choose([one], folders, { ...SHOP, task }).left[0]?.why
}

test('of this computer it sees only its project, ordinary folders of the user and the clock', () => {
  const home = homedir()
  for (const path of ['/dev/shop', '/dev/shop/data/pg', '/work/shop/search', '/etc/localtime', join(home, 'pgdata')]) {
    expect(whyNot(path), path).toBeUndefined()
  }
  const sockets = ['/var/run/docker.sock', '/run/host-services/docker.proxy.sock', '//./pipe/docker_engine']
  for (const path of [...sockets, join(home, '.orbstack/run/docker.sock'), '/run/podman/podman.sock']) {
    expect(whyNot(path), path).toContain('with the socket of Docker')
  }
  // The computer, the folders around a socket, the home folder, those of apps, of keys and of Vecdo, and another project.
  const system = ['/', '/etc', '/var/run', '/var/lib/docker', '/dev/shop-old', '/dev/blog', dirname(home), home]
  const hidden = ['.ssh', '.aws', '.config', '.npmrc', 'Library', 'Library/Keychains', 'AppData/Roaming', 'dev/.git']
  keepFromAgents(join(home, 'vecdo-of-this-test', 'backups'))
  for (const path of [...system, ...[...hidden, 'snap', 'vecdo-of-this-test'].map((name) => join(home, name))]) {
    expect(whyNot(path), path).toContain(`sees ${path}, which is neither in its project nor`)
  }
})

test('nothing of Vecdo itself is an ordinary folder, but those of the tasks of its project', () => {
  const data = join(homedir(), 'vecdo-with-logins')
  keepData(data)
  const tasks: ProjectFolder[] = [
    { project: 'shop', task: null, path: '/dev/shop' },
    { project: 'shop', task: 'cart', path: join(data, 'workspaces', 'shop', 'cart') },
    { project: 'blog', task: 'post', path: join(data, 'workspaces', 'blog', 'post') },
  ]
  const own = ['', 'accounts', 'accounts/claude-1', 'private', 'turn-keys', 'device-keys', 'secrets', 'logs', 'history']
  for (const name of [...own, 'workspaces', 'workspaces/shop', 'workspaces/blog/post', 'workspaces/shop/cart-2']) {
    const path = join(data, name)
    expect(whyNot(path, tasks), path).toContain(`sees ${path}, which is neither in its project nor`)
    // A disk of macOS and of Windows finds it in any capitals.
    const loud = join(homedir(), 'VECDO-With-Logins', name)
    expect(whyNot(loud, tasks), loud).toContain(`sees ${loud}, which is neither in its project nor`)
  }
  expect(whyNot(join(data, 'workspaces', 'shop', 'cart', 'pgdata'), tasks, 'cart')).toBeUndefined()
  expect(whyNot(join(homedir(), 'vecdo-with-logins-of-mine'), tasks)).toBeUndefined()
})

test('a project that is the home folder has no more in it by that than what is ordinary there', () => {
  const home = homedir()
  const data = join(home, 'vecdo-in-a-project')
  keepData(data)
  for (const path of [home, dirname(home)]) {
    const folders: ProjectFolder[] = [{ project: 'shop', task: null, path }]
    expect(whyNot(join(home, 'pgdata'), folders)).toBeUndefined()
    for (const name of ['.ssh', 'Library', 'vecdo-in-a-project/accounts']) {
      expect(whyNot(join(home, name), folders), name).toContain('neither in its project nor')
    }
  }
})

test('a link in the folder of a task that leads out of it counts by where it leads', () => {
  const [folder, elsewhere] = [realpathSync.native(temporaryFolder()), realpathSync.native(temporaryFolder())]
  mkdirSync(join(folder, 'data'))
  linkFolder(elsewhere, join(folder, 'out'))
  linkFolder(join(folder, 'data'), join(folder, 'inside'))
  const own: ProjectFolder[] = [{ project: 'shop', task: 'cart', path: folder }]
  const why = (name: string) => whyNot(join(folder, name), own, 'cart')
  for (const name of ['data', 'not-there-yet', 'not-there/yet', 'inside']) expect(why(name), name).toBeUndefined()
  expect(why('out')).toBe(`a container that sees ${join(folder, 'out')}, from where a link leads to another place`)
  expect(why('out/more')).toContain('from where a link leads to another place')
})

test.skipIf(process.platform === 'win32')('a link that an agent can put there opens no ordinary folder either', () => {
  const [folder, elsewhere] = [realpathSync.native(temporaryFolder()), realpathSync.native(temporaryFolder())]
  const home = homedir()
  symlinkSync(home, join(folder, 'home'))
  symlinkSync(join(elsewhere, 'not-there-yet'), join(folder, 'nowhere'))
  const own: ProjectFolder[] = [{ project: 'shop', task: 'cart', path: folder }]
  const why = (name: string) => whyNot(join(folder, name), own, 'cart')
  // The same folder is ordinary where it is written itself, as the user has it in their compose file.
  expect(whyNot(join(home, 'pgdata'), own, 'cart')).toBeUndefined()
  expect(why('home/pgdata')).toContain('from where a link leads to another place')
  // What is not there yet can be anything by the time at which Docker looks.
  expect(why('nowhere')).toBe(`a container that sees ${join(folder, 'nowhere')}, from where a link leads nowhere`)
  expect(why('nowhere/more')).toContain('from where a link leads nowhere')
})

test('nor does a link out of the folder of a task count for being in the project, like in the folder of the user', () => {
  const [checkout, folder] = [realpathSync.native(temporaryFolder()), realpathSync.native(temporaryFolder())]
  mkdirSync(join(checkout, 'scripts'))
  linkFolder(join(checkout, 'scripts'), join(folder, 'data'))
  const own: ProjectFolder[] = [
    { project: 'shop', task: 'cart', path: folder },
    { project: 'shop', task: null, path: checkout },
  ]
  expect(whyNot(join(checkout, 'scripts'), own, 'cart')).toBeUndefined()
  expect(whyNot(join(folder, 'data'), own, 'cart')).toContain('from where a link leads to another place')
})

test('a folder of a task that something else is in the place of is none of its project', () => {
  const data = realpathSync.native(temporaryFolder())
  keepData(data)
  for (const name of ['accounts/data', 'workspaces/shop']) mkdirSync(join(data, name), { recursive: true })
  const folder = join(data, 'workspaces', 'shop', 'cart')
  const own: ProjectFolder[] = [{ project: 'shop', task: 'cart', path: folder }]
  mkdirSync(join(folder, 'data'), { recursive: true })
  expect(whyNot(join(folder, 'data'), own, 'cart')).toBeUndefined()
  // Outside the data guard an agent can do that.
  rmSync(folder, { recursive: true })
  linkFolder(join(data, 'accounts'), folder)
  expect(whyNot(join(folder, 'data'), own, 'cart')).toContain('neither in its project nor')
})

test('a command that somebody ran once is never run again, like a reset of the data', () => {
  const all = [made('postgres', { ports: [55432], needs: ['reset'] }), made('reset', { once: true, ports: [9999] })]
  expect(pick(all).start).toEqual(['postgres'])
})

test('for the port that a check could not reach, only the group of compose that has it', () => {
  const heavy = { folder: '/dev/shop/analytics', compose: { project: 'analytics', service: 'x' } }
  const all = [
    made('postgres', { ports: [55432] }),
    made('valkey', { ports: [56379] }),
    made('kafka', { ports: [9092], ...heavy }),
  ]
  expect(pick(all, 'cart', [55432]).start).toEqual(['postgres', 'valkey'])
  expect(pick(all, 'cart', [9092]).start).toEqual(['kafka'])
  expect(pick(all, 'cart', [1234]).start).toEqual([])
  expect(pick(all).start.sort()).toEqual(['kafka', 'postgres', 'valkey'])
})

test('of two with the same port the one of the task itself starts, then the one of the user’s own folder', () => {
  const of = (task: string, more: Partial<ServiceContainer> = {}) =>
    made(`${task}-db`, {
      ...{ ports: [5432], folder: `/work/shop/${task}/infra`, compose: { project: task, service: 'db' } },
      ...more,
    })
  const all = [of('search', { finishedAt: 9 }), made('shared-db', { ports: [5432] }), of('cart')]
  expect(pick(all, 'cart').start).toEqual(['cart-db'])
  expect(pick(all, 'search').start).toEqual(['search-db'])
  expect(pick(all, null).start).toEqual(['shared-db'])
  // One that runs already is left as it is, and nothing is told as missing.
  expect(pick([...all.slice(0, 2), of('cart', running)], 'cart')).toEqual({
    start: [],
    running: ['cart-db'],
    taken: [],
  })
})

test('the services that the worktrees of a project share are found, whichever of them started them', () => {
  const of = (task: string, finishedAt: number) =>
    made(`${task}-db`, {
      ...{ ports: [finishedAt], folder: `/work/shop/${task}/infra`, finishedAt },
      compose: { project: task, service: 'db' },
    })
  // Only the group that ran last, never the stacks of all other tasks at once.
  expect(pick([of('search', 5), of('old', 3)], 'cart').start).toEqual(['search-db'])
  const still = pick([of('search', 5), { ...of('old', 3), ...running }], 'cart')
  expect(still).toEqual({ start: [], running: ['old-db'], taken: [] })
})

test('those of a task whose folder is gone, like after it was archived, come after the others', () => {
  const folder = temporaryFolder()
  const folders: ProjectFolder[] = [...FOLDERS, { project: 'shop', task: 'here', path: folder }]
  const of = (task: string, folder: string, finishedAt: number) =>
    made(`${task}-db`, { ports: [5432], folder, finishedAt, compose: { project: task, service: 'db' } })
  const [old, here] = [of('old', '/work/shop/old', 9), of('here', folder, 5)]
  const starts = (...all: ServiceContainer[]) =>
    choose(all, folders, { ...SHOP, task: 'cart', ports: [5432] }).start.map(({ name }) => name)
  expect(starts(old, here)).toEqual(['here-db'])
  // Its data can still be in a volume, so where there is no other one, it is that.
  expect(starts(old)).toEqual(['old-db'])
})

test('each port is looked for by itself, because the checks that need them can be different ones', () => {
  const ofTask = (task: string, port: number, finishedAt: number) =>
    made(`${task}-${port}`, {
      ...{ ports: [port], folder: `/work/shop/${task}/infra`, finishedAt },
      compose: { project: task, service: String(port) },
    })
  const all = [
    made('postgres', { ports: [55432] }),
    // Only other tasks have a cache, with a database of their own.
    ...[ofTask('search', 6379, 5), ofTask('search', 55432, 5), ofTask('old', 6379, 3), ofTask('old', 1025, 3)],
  ]
  expect(pick(all, 'cart', [6379]).start).toEqual(['search-6379', 'search-55432'])
  // Beside the one of the user's own folder only what that one does not have, and nothing is told as missing.
  expect(pick(all, 'cart', [55432, 6379])).toEqual({ start: ['postgres', 'search-6379'], running: [], taken: [] })
  expect(pick(all, 'cart', [6379, 55432])).toEqual({ start: ['postgres', 'search-6379'], running: [], taken: [] })
  expect(pick(all, 'cart', [55432]).start).toEqual(['postgres'])
})

test('it reads what Docker says, and asks for no settings of what runs inside', () => {
  expect(CONTAINER_FIELDS).not.toMatch(/Env|Cmd|Args|Entrypoint|\.Config}}/)
  const id = 'a'.repeat(64)
  const line = JSON.stringify([
    id,
    '/shop-postgres-1',
    {
      ...{ Status: 'exited', ExitCode: 255, Health: { Status: 'unhealthy' } },
      ...{ StartedAt: '2026-12-29T09:12:00.123456789Z', FinishedAt: '2026-12-29T16:40:00.5Z' },
    },
    {
      PortBindings: {
        '5432/tcp': [
          { HostIp: '127.0.0.1', HostPort: '55432' },
          { HostIp: '::1', HostPort: '55432' },
        ],
        '53/udp': [{ HostPort: '5353' }],
        '80/tcp': [{ HostPort: '' }],
        '81/tcp': null,
      },
      Annotations: { 'vecdo.task': 'cart', 'vecdo.project': 'shop' },
    },
    {
      'com.docker.compose.project': 'shop',
      'com.docker.compose.service': 'postgres',
      'com.docker.compose.project.working_dir': '/dev/shop/infra',
      'com.docker.compose.oneoff': 'False',
      'com.docker.compose.depends_on': 'disk:service_healthy:false,migrate:service_completed_successfully:false',
    },
    [],
    'acme/postgres:18',
  ])
  const plain = JSON.stringify(['b'.repeat(64), '/x', null, null, null])
  expect(serviceContainersIn([line, '', 'no json', plain, '["short","/y",null,null,null]'].join('\n'))).toEqual([
    {
      ...{ id, name: 'shop-postgres-1', status: 'exited', health: 'unhealthy', exitCode: 255 },
      ...{ startedAt: Date.parse('2026-12-29T09:12:00.123Z'), finishedAt: Date.parse('2026-12-29T16:40:00.5Z') },
      ...{ ports: [55432], task: 'cart', project: 'shop' },
      ...{ folder: '/dev/shop/infra', compose: { project: 'shop', service: 'postgres' }, once: false, needs: ['disk'] },
      ...{ rights: null, sees: [], serves: [], image: 'acme/postgres:18', built: false, known: true },
    },
    {
      ...{ id: 'b'.repeat(64), name: 'x', status: '', health: null, exitCode: 0, startedAt: 0, finishedAt: 0 },
      ports: [],
      ...{ task: null, project: null, folder: null, compose: null, once: false, needs: [], rights: null, sees: [] },
      ...{ serves: [], image: '', built: false, known: false },
    },
  ])
})

test('it reads whether compose built the image of a container, and whether something known listens in it', () => {
  const read = (image: string, ports: string[] = [], exposed: string[] = []) => {
    const labels = { 'com.docker.compose.project': 'shop', 'com.docker.compose.service': 'web' }
    const of = (all: string[], to: unknown) => Object.fromEntries(all.map((port) => [port, to]))
    const host = { PortBindings: of(ports, [{ HostPort: '8000' }]) }
    const line = ['a'.repeat(64), '/x', null, host, labels, [], image, of(exposed, {})]
    const [one] = serviceContainersIn(JSON.stringify(line))
    return [one?.built, one?.known]
  }
  for (const image of ['shop-web', 'shop_web', 'shop-web:latest']) expect(read(image), image).toEqual([true, false])
  for (const image of ['nginx:1', 'shop-web-base', 'ghcr.io/me/shop-web', '']) expect(read(image)[0], image).toBe(false)
  expect(read('shop-web', ['3000/tcp'], ['3000/tcp'])).toEqual([true, false])
  expect(read('shop-web', ['5432/tcp'])).toEqual([true, true])
  // One that no port of this computer leads to, but another service of its group.
  expect(read('shop-web', [], ['6379/tcp'])).toEqual([true, true])
})

test('it reads which rights of the system a container has, and what it sees of this computer', () => {
  const read = (host: object | null, ...mounts: object[]) => {
    const [one] = serviceContainersIn(JSON.stringify(['a'.repeat(64), '/x', null, host, null, mounts]))
    return { rights: one?.rights, sees: one?.sees, serves: one?.serves }
  }
  expect(read({ Privileged: true }).rights).toContain('a privileged container')
  expect(read({ CapAdd: ['SYS_ADMIN'] }).rights).toContain('rights that reach the system')
  expect(read({ PidMode: 'host' }).rights).toContain('the processes of this computer')
  // What Docker fills in for every one, more memory, and logs that go elsewhere are no such rights.
  const usual = {
    Privileged: false,
    CapAdd: ['SYS_NICE'],
    IpcMode: 'private',
    Runtime: 'runc',
    NetworkMode: 'shop_default',
  }
  expect(read({ ...usual, LogConfig: { Type: 'fluentd', Config: {} }, Tmpfs: { '/run': 'size=1g' } }).rights).toBeNull()
  // Docker Desktop names a folder of this computer also as it is in its own machine.
  const mounts = [
    { Type: 'bind', Source: '/host_mnt/Users/me/dev/shop/init' },
    { Type: 'bind', Source: '/host_mnt' },
    { Type: 'bind', Source: '/run/desktop/mnt/host/c/Users/me/shop' },
    // The whole drive, and not the folder where the engine stands on it, which `c:` alone would be.
    { Type: 'bind', Source: '/run/desktop/mnt/host/c' },
    { Type: 'volume', Name: 'shop_pg', Source: '/var/lib/docker/volumes/shop_pg/_data' },
    { Type: 'tmpfs', Source: '' },
    { Type: 'npipe', Source: '\\\\.\\pipe\\docker_engine' },
  ]
  expect(read(null, ...mounts).sees).toEqual([
    ...['/Users/me/dev/shop/init', '/', 'c:/Users/me/shop', 'c:/'],
    '\\\\.\\pipe\\docker_engine',
  ])
  // What of it is where code or pages are in there.
  const at = [
    { Type: 'bind', Source: '/host_mnt/Users/me/dev/shop/dist', Destination: '/usr/share/nginx/html' },
    { Type: 'bind', Source: '/Users/me/dev/shop/nginx.conf', Destination: '/etc/nginx/nginx.conf' },
    { Type: 'volume', Source: '/var/lib/docker/volumes/shop_app/_data', Destination: '/app' },
  ]
  expect(read(null, ...at)).toEqual({
    ...{ rights: null, serves: ['/Users/me/dev/shop/dist'] },
    sees: ['/Users/me/dev/shop/dist', '/Users/me/dev/shop/nginx.conf'],
  })
})
