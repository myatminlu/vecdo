import { expect, test } from 'vitest'
import {
  CONTAINER_FIELDS,
  choose,
  type ProjectFolder,
  type ServiceContainer,
  serviceContainersIn,
} from '../src/project-containers.ts'

// Which containers Vecdo starts for a project, from what Docker says of all of them. Nothing here talks to a Docker.

const FOLDERS: ProjectFolder[] = [
  { project: 'shop', task: null, path: '/dev/shop' },
  { project: 'shop', task: 'cart', path: '/work/shop/cart' },
  { project: 'shop', task: 'search', path: '/work/shop/search' },
  { project: 'blog', task: null, path: '/dev/blog' },
  // A project in the folder of another one.
  { project: 'docs', task: null, path: '/dev/shop/docs' },
]

const made = (name: string, more: Partial<ServiceContainer> = {}): ServiceContainer => ({
  ...{ id: name, name, status: 'exited', health: null, exitCode: 0, finishedAt: 1, ports: [], task: null },
  ...{ project: null, folder: '/dev/shop/infra', compose: { project: 'shop', service: name }, once: false, needs: [] },
  ...more,
})
const running = { status: 'running' }
const pick = (all: ServiceContainer[], task: string | null = 'cart', ports: number[] | null = null) => {
  const { start, running: up, taken } = choose(all, FOLDERS, { project: 'shop', task, ports })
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
})

test('it reads what Docker says, and asks for no settings of what runs inside', () => {
  expect(CONTAINER_FIELDS).not.toMatch(/Env|Cmd|Args|\.Config}}/)
  const id = 'a'.repeat(64)
  const line = JSON.stringify([
    id,
    '/shop-postgres-1',
    { Status: 'exited', ExitCode: 255, FinishedAt: '2026-12-29T16:40:00.5Z', Health: { Status: 'unhealthy' } },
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
  ])
  const plain = JSON.stringify(['b'.repeat(64), '/x', null, null, null])
  expect(serviceContainersIn([line, '', 'no json', plain, '["short","/y",null,null,null]'].join('\n'))).toEqual([
    {
      ...{ id, name: 'shop-postgres-1', status: 'exited', health: 'unhealthy', exitCode: 255 },
      ...{ finishedAt: Date.parse('2026-12-29T16:40:00.5Z'), ports: [55432], task: 'cart', project: 'shop' },
      ...{ folder: '/dev/shop/infra', compose: { project: 'shop', service: 'postgres' }, once: false, needs: ['disk'] },
    },
    {
      ...{ id: 'b'.repeat(64), name: 'x', status: '', health: null, exitCode: 0, finishedAt: 0, ports: [] },
      ...{ task: null, project: null, folder: null, compose: null, once: false, needs: [] },
    },
  ])
})
