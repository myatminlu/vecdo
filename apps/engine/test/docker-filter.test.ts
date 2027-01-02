import { execFile, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createServer, type IncomingHttpHeaders, type IncomingMessage, request } from 'node:http'
import http2 from 'node:http2'
import { connect, type Socket } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test as anyTest, expect, onTestFinished } from 'vitest'
import { DockerFilter } from '../src/docker-filter.ts'
import {
  type DockerLook,
  type DockerTask,
  decide,
  IMAGE_PROJECT_LABEL,
  IMAGE_TASK_LABEL,
  PROJECT_LABEL,
  TASK_LABEL,
} from '../src/docker-rules.ts'
import { keepData, macGuard, minimumGuard, withDocker } from '../src/guard.ts'
import { temporaryFolder } from './helpers.ts'

// The filter is for the data guard of macOS: its sockets, paths and links are those of macOS and Linux, not Windows.
const test = anyTest.skipIf(process.platform === 'win32')

/** A folder of a task, a worktree with the file of git that says where its commits are. */
function taskFolder(): string {
  const folder = realpathSync(temporaryFolder())
  writeFileSync(join(folder, '.git'), 'gitdir: /somewhere/.git/worktrees/login\n')
  mkdirSync(join(folder, 'data'))
  return folder
}

const nothing: DockerLook = {
  ...{ container: async () => null, volume: async () => null, network: async () => null, execution: async () => null },
  ...{ image: async () => null, openPort: async () => null, version: async () => '1.56' },
  ...{ folderVolume: async () => 'the-folder', makeFolder: async () => {} },
}
const task = (folder: string): DockerTask => ({ workspaceId: 'task-1', projectId: 'project-1', folders: [folder] })
const create = (host: object, more: object = {}) =>
  decide(
    'POST',
    '/v1.47/containers/create?name=db',
    Buffer.from(JSON.stringify({ Image: 'postgres', ...more, HostConfig: host })),
    task(folder),
    nothing,
  )
const sent = (verdict: Awaited<ReturnType<typeof decide>>) => {
  if (!('send' in verdict)) throw new Error(`Refused: ${JSON.stringify(verdict)}`)
  const { path, body } = verdict.send
  return { path, json: body instanceof Buffer ? JSON.parse(body.toString()) : null }
}
let folder = ''

test('a container sees the folders of its task, as their real paths, with its labels and its git only to read', async () => {
  folder = taskFolder()
  const linked = join(temporaryFolder(), 'linked')
  symlinkSync(folder, linked)
  const verdict = sent(
    await create({ Binds: [`${linked}/data:/var/lib/postgresql/data`, `${folder}:/app:ro`, 'pgdata:/x'] }),
  )
  expect(verdict.path).toBe('/v1.47/containers/create?name=db')
  expect(verdict.json.Labels).toEqual({ [TASK_LABEL]: 'task-1', [PROJECT_LABEL]: 'project-1' })
  expect(verdict.json.HostConfig.Binds).toBeNull()
  expect(verdict.json.HostConfig.Mounts).toMatchObject([
    { Type: 'volume', Source: 'the-folder', Target: '/var/lib/postgresql/data', VolumeOptions: { Subpath: 'data' } },
    { Type: 'bind', Source: folder, Target: '/app', ReadOnly: true },
    { Type: 'volume', Source: 'pgdata', Target: '/x', VolumeOptions: { Labels: { [TASK_LABEL]: 'task-1' } } },
  ])
  // Where the container may write, the git is mounted over it, only to be read (docker-rules.test.ts).
  const writes = sent(await create({ Binds: [`${folder}:/app`] }))
  expect(writes.json.HostConfig.Mounts).toContainEqual({
    ...{ Type: 'volume', Source: 'the-folder', Target: '/app/.git', ReadOnly: true },
    VolumeOptions: { NoCopy: true, Subpath: '.git' },
  })
  // Labels it was given stay, but not one of another task.
  const own = sent(await create({}, { Labels: { app: 'shop', [TASK_LABEL]: 'other' } }))
  expect(own.json.Labels).toEqual({ app: 'shop', [TASK_LABEL]: 'task-1', [PROJECT_LABEL]: 'project-1' })
})

test('a container that would reach the files or the system of this computer is refused, with why', async () => {
  folder = taskFolder()
  const outside = realpathSync(temporaryFolder())
  symlinkSync(outside, join(folder, 'away'))
  const refused = async (host: object) => {
    const verdict = await create(host)
    if (!('refuse' in verdict)) throw new Error(`Sent: ${JSON.stringify(host)}`)
    return verdict.refuse
  }
  expect(await refused({ Binds: [`${outside}:/x`] })).toBe(
    `a container that would see ${outside}, a folder outside this task`,
  )
  expect(await refused({ Binds: ['/var/run/docker.sock:/var/run/docker.sock'] })).toMatch(
    /docker\.sock, a folder outside/,
  )
  expect(await refused({ Binds: [`${folder}/away:/x`] })).toMatch(/a folder outside this task/)
  expect(await refused({ Binds: [`${folder}/.git:/x`] })).toBe(
    'a container that could change the git of this task, which only Vecdo and git itself change',
  )
  expect(await refused({ Mounts: [{ Type: 'bind', Source: '/Users', Target: '/u' }] })).toMatch(/outside this task/)
  expect(await refused({ Privileged: true })).toMatch(/privileged/)
  expect(await refused({ NetworkMode: 'host' })).toBe('a container with the network of this computer')
  expect(await refused({ PidMode: 'host' })).toBe('a container with the processes of this computer')
  expect(await refused({ Devices: [{ PathOnHost: '/dev/disk0' }] })).toMatch(/devices/)
  expect(await refused({ CapAdd: ['CAP_SYS_ADMIN'] })).toMatch(/rights/)
  expect(await refused({ SecurityOpt: ['systempaths=unconfined'] })).toMatch(/keeps it apart from the system/)
  expect(await refused({ VolumesFrom: ['someone-else'] })).toMatch(/which this task did not make/)
  expect(
    await refused({
      Mounts: [
        {
          Type: 'volume',
          Target: '/x',
          VolumeOptions: { DriverConfig: { Name: 'local', Options: { type: 'none', o: 'bind', device: outside } } },
        },
      ],
    }),
  ).toMatch(/a volume that is/)
  expect(await refused({ Mounts: [{ Type: 'npipe', Source: '//./pipe/docker_engine', Target: '/x' }] })).toMatch(
    /npipe/,
  )
  // What only the container has is fine: a tmpfs, the network of compose, a few rights.
  sent(
    await create({ Mounts: [{ Type: 'tmpfs', Target: '/tmp' }], NetworkMode: 'shop_default', CapAdd: ['NET_ADMIN'] }),
  )
})

test('a volume that is a folder of this computer is refused, also one made before', async () => {
  folder = taskFolder()
  const look: DockerLook = {
    ...nothing,
    volume: async (name): Promise<never | null> =>
      name === 'home' ? ({ Driver: 'local', Options: { type: 'none', o: 'bind', device: '/Users' } } as never) : null,
  }
  const verdict = await decide(
    'POST',
    '/containers/create',
    Buffer.from(JSON.stringify({ HostConfig: { Binds: ['home:/h'] } })),
    task(folder),
    look,
  )
  expect(verdict).toMatchObject({
    refuse: expect.stringMatching(/^a volume that is \/Users, a folder of this computer/),
  })
  const made = sent(
    await decide('POST', '/volumes/create', Buffer.from(JSON.stringify({ Name: 'pgdata' })), task(folder), nothing),
  )
  expect(made.json.Labels).toEqual({ [TASK_LABEL]: 'task-1', [PROJECT_LABEL]: 'project-1' })
  const bound = await decide(
    'POST',
    '/volumes/create',
    Buffer.from(JSON.stringify({ Name: 'x', DriverOpts: { type: 'none', o: 'bind', device: '/etc' } })),
    task(folder),
    nothing,
  )
  expect(bound).toMatchObject({ refuse: expect.stringMatching(/^a volume that is \/etc, a folder of this computer/) })
  // A driver of a plugin, like local-persist, could put a volume anywhere.
  const plugin = await decide(
    'POST',
    '/volumes/create',
    Buffer.from(JSON.stringify({ Name: 'x', Driver: 'local-persist', DriverOpts: { mountpoint: '/Users' } })),
    task(folder),
    nothing,
  )
  expect(plugin).toEqual({ refuse: 'a volume of the driver local-persist, whose folders Vecdo cannot check' })
  const network = sent(
    await decide('POST', '/networks/create', Buffer.from('{"Name":"shop_default"}'), task(folder), nothing),
  )
  expect(network.json.Labels[TASK_LABEL]).toBe('task-1')
})

test('builds get the labels, pruning removes only what the task made, and pushing or plugins are refused', async () => {
  folder = taskFolder()
  const build = sent(
    await decide('POST', '/v1.47/build?t=shop&labels=%7B%22a%22%3A%22b%22%7D', null, task(folder), nothing),
  )
  expect(JSON.parse(new URL(build.path, 'http://d').searchParams.get('labels') ?? '')).toEqual({
    a: 'b',
    [IMAGE_TASK_LABEL]: 'task-1',
    [IMAGE_PROJECT_LABEL]: 'project-1',
  })
  const prune = sent(
    await decide(
      'POST',
      '/v1.47/volumes/prune?filters=%7B%22all%22%3A%5B%22true%22%5D%7D',
      null,
      task(folder),
      nothing,
    ),
  )
  expect(JSON.parse(new URL(prune.path, 'http://d').searchParams.get('filters') ?? '')).toEqual({
    all: ['true'],
    label: [`${TASK_LABEL}=task-1`],
  })
  const objects = sent(
    await decide(
      'POST',
      '/containers/prune?filters=%7B%22label%22%3A%7B%22a%3Db%22%3Atrue%7D%7D',
      null,
      task(folder),
      nothing,
    ),
  )
  expect(JSON.parse(new URL(objects.path, 'http://d').searchParams.get('filters') ?? '')).toEqual({
    label: { 'a=b': true, [`${TASK_LABEL}=task-1`]: true },
  })
  expect(await decide('POST', '/v1.47/images/me%2Fshop/push?tag=1', null, task(folder), nothing)).toEqual({
    refuse: 'pushing an image, which publishes it outside this computer',
  })
  expect(await decide('POST', '/auth', null, task(folder), nothing)).toMatchObject({ refuse: expect.any(String) })
  expect(await decide('POST', '/plugins/pull?remote=vieux/sshfs', null, task(folder), nothing)).toMatchObject({
    refuse: expect.stringMatching(/plugins/),
  })
  expect(await decide('POST', '/swarm/init', null, task(folder), nothing)).toMatchObject({ refuse: expect.any(String) })
  sent(await decide('GET', '/plugins', null, task(folder), nothing))
  sent(await decide('POST', '/build/prune', null, task(folder), nothing))
  sent(await decide('DELETE', '/volumes/pgdata', null, task(folder), nothing))
})

test('reaching into a container is refused only when it sees a folder of this computer that is not of the task', async () => {
  folder = taskFolder()
  const outside = realpathSync(temporaryFolder())
  const containers: Record<string, object> = {
    // Like nanlu-postgres-1, which the user started with a volume: an agent may reset its database.
    'nanlu-postgres-1': { HostConfig: {}, Mounts: [{ Type: 'volume', Name: 'nanlu_pgdata' }] },
    'home-tools': { HostConfig: {}, Mounts: [{ Type: 'bind', Source: outside, RW: true }] },
    ours: {
      Id: 'the-whole-id',
      HostConfig: { Annotations: { [TASK_LABEL]: 'task-1' } },
      Mounts: [
        { Type: 'bind', Source: join(folder, 'data'), RW: true },
        // As Docker Desktop names it in its own machine.
        { Type: 'bind', Source: `/host_mnt${folder}`, RW: true },
        { Type: 'bind', Source: join(folder, '.git'), RW: false },
      ],
    },
  }
  const look: DockerLook = { ...nothing, container: async (id) => (containers[id] as never) ?? null }
  const execute = Buffer.from('{"Cmd":["psql","-c","drop schema public cascade"]}')
  sent(await decide('POST', '/v1.47/containers/nanlu-postgres-1/exec', execute, task(folder), look))
  expect(await decide('POST', '/containers/home-tools/exec', execute, task(folder), look)).toEqual({
    refuse: `reaching into a container that sees ${outside}, a folder of this computer`,
  })
  expect(await decide('GET', '/containers/home-tools/archive?path=/x', null, task(folder), look)).toMatchObject({
    refuse: expect.stringMatching(/^reaching into a container/),
  })
  expect(
    await decide('POST', '/containers/nanlu-postgres-1/exec', Buffer.from('{"Privileged":true}'), task(folder), look),
  ).toMatchObject({ refuse: expect.stringMatching(/all rights/) })
  sent(await decide('POST', '/containers/ours/start', null, task(folder), look))
  sent(await decide('POST', '/containers/home-tools/start', null, task(folder), look))
  sent(await decide('POST', '/containers/ours/exec', execute, task(folder), look))
  // A folder of the task that became a link to another place since the container was made is Docker's to refuse at each
  // start, also at one by its restart policy, which nobody asks for: see the tests against Docker itself below.
})

/** A Docker that only says what it got, on a socket of its own. */
async function fakeDocker() {
  const dir = mkdtempSync('/tmp/vd-')
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const socket = join(dir, 'docker.sock')
  const got: { method: string; path: string; body: string; headers: IncomingHttpHeaders }[] = []
  /** `starts`: what it answers when a container is started. */
  const fake = { socket, got, dir, refuses: false, quits: false, starts: 201 }
  const keep = (incoming: IncomingMessage, then: () => void) => {
    const parts: Buffer[] = []
    incoming.on('data', (part: Buffer) => parts.push(part))
    incoming.on('end', () => {
      const { method = '', url = '', headers } = incoming
      got.push({ method, path: url, body: Buffer.concat(parts).toString(), headers })
      then()
    })
  }
  const yes = '{"Id":"abc"}'
  const server = createServer((incoming, outgoing) => {
    if (fake.quits) return void incoming.socket.destroy()
    // What the filter looks up for itself, like the container of an exec, is not there.
    if (/^\/(exec|containers)\/[^/]+\/json$/.test(incoming.url ?? '')) {
      return void outgoing.writeHead(404).end('{"message":"No such thing"}')
    }
    if (incoming.url === '/version') return void outgoing.end('{"ApiVersion":"1.56"}')
    keep(incoming, () => {
      const isStart = /^\/(v1\.56\/)?containers\/[^/]+\/(re)?start(\?|$)/.test(incoming.url ?? '')
      if (isStart && fake.starts === 204) return void outgoing.writeHead(204).end()
      outgoing.writeHead(isStart ? fake.starts : 201, { 'Content-Type': 'application/json' })
      outgoing.end(yes)
    })
  })
  server.on('upgrade', (incoming, raw) =>
    keep(incoming, () => {
      // Like Docker, which goes on with requests on a connection whose upgrade it refused.
      if (fake.refuses) raw.write(`HTTP/1.1 201 Created\r\nContent-Length: ${yes.length}\r\n\r\n${yes}`)
      else raw.write('HTTP/1.1 101 UPGRADED\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n')
      raw.on('data', (data: Buffer) => {
        if (String(data) === 'exit') raw.end('last words')
        else raw.write(`echo:${data}`)
      })
    }),
  )
  await new Promise<void>((done) => server.listen(socket, done))
  onTestFinished(() => void server.close())
  return fake
}

const ask = (socket: string, method: string, path: string, body?: string) =>
  new Promise<{ status: number; text: string }>((done, fail) => {
    const asking = request(
      { socketPath: socket, method, path, headers: { 'Content-Type': 'application/json' } },
      (reply) => {
        let text = ''
        reply.on('data', (part) => {
          text += part
        })
        reply.on('end', () => done({ status: reply.statusCode ?? 0, text }))
      },
    )
    asking.on('error', fail)
    asking.end(body)
  })

test('the socket of a task sends on what may go, changed, and answers a refusal itself, which the chat hears', async () => {
  const docker = await fakeDocker()
  folder = taskFolder()
  const filter = new DockerFilter({ folder: join(docker.dir, 'f'), upstream: () => docker.socket })
  onTestFinished(() => filter.closeAll())
  const told: string[] = []
  const socket = filter.open(task(folder), (text) => told.push(text))
  await filter.ready('task-1')
  expect(filter.open(task(folder), (text) => told.push(text))).toBe(socket)

  const made = await ask(
    socket,
    'POST',
    '/v1.47/containers/create',
    JSON.stringify({ Image: 'alpine', HostConfig: {} }),
  )
  expect(made).toEqual({ status: 201, text: '{"Id":"abc"}' })
  expect(JSON.parse(docker.got.at(-1)?.body ?? '').Labels).toEqual({
    [TASK_LABEL]: 'task-1',
    [PROJECT_LABEL]: 'project-1',
  })

  const refused = await ask(socket, 'POST', '/containers/create', JSON.stringify({ HostConfig: { Privileged: true } }))
  expect(refused.status).toBe(403)
  expect(JSON.parse(refused.text).message).toMatch(
    /^Vecdo's data guard refused a privileged container, .* run the command with run_outside_guard and say why\.$/,
  )
  expect(told).toEqual([
    'Docker refused a privileged container, which reaches everything of this computer. The agent asks with run_outside_guard when it needs it.',
  ])
  expect(docker.got).toHaveLength(1)

  // A stream like that of docker exec: joined to Docker as it is.
  const echoed = await new Promise<string>((done) => {
    const raw = connect(socket)
    let text = ''
    raw.on('data', (data) => {
      text += data
      if (text.includes('echo:hello')) {
        raw.end()
        done(text)
      }
    })
    raw.write(
      'POST /v1.47/exec/abc/start HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: tcp\r\nContent-Length: 0\r\n\r\n',
    )
    setTimeout(() => raw.write('hello'), 100)
  })
  expect(echoed).toMatch(/^HTTP\/1\.1 101 UPGRADED/)
  expect(docker.got.at(-1)).toMatchObject({ method: 'POST', path: '/v1.47/exec/abc/start' })
})

/**
 * Sends a request as it is on one connection, `then` once something came back, and gives all that came. `late`: its body
 * comes on its own, after its headers.
 */
const raw = (socket: string, lines: string[], body = '', then: string | Buffer = '', late = false) =>
  new Promise<string>((done) => {
    const connection = connect(socket)
    let text = ''
    connection.on('data', (data) => {
      if (text === '' && then) connection.write(then)
      text += data
    })
    connection.on('error', () => {})
    connection.on('close', () => done(text))
    const chunked = lines.includes('Transfer-Encoding: chunked')
    const length = body && !chunked ? [`Content-Length: ${Buffer.byteLength(body)}`] : []
    const head = `${[...lines, 'Host: d', ...length].join('\r\n')}\r\n\r\n`
    connection.write(late ? head : head + body)
    if (late) setTimeout(() => connection.write(body), 50)
    setTimeout(() => connection.destroy(), 1_000)
  })
const UPGRADE = ['Connection: Upgrade', 'Upgrade: tcp']

/** A filter of one task in front of a fake Docker, and what its chat heard. */
async function filterOf(upstream: () => string | null, dir: string) {
  const filter = new DockerFilter({ folder: join(dir, 'f'), upstream, ports: () => [] })
  onTestFinished(() => filter.closeAll())
  const told: string[] = []
  folder = taskFolder()
  const socket = filter.open(task(folder), (text) => told.push(text), 'turn-1')
  await filter.ready('task-1')
  return { filter, told, socket }
}

test('who looks after the containers that tasks leave hears which ones a task started, once they run', async () => {
  const docker = await fakeDocker()
  const { filter, socket } = await filterOf(() => docker.socket, docker.dir)
  const heard: [string, string, string, boolean][] = []
  filter.onStarted(({ workspaceId, projectId }, container, again) =>
    heard.push([workspaceId, projectId, container, again]),
  )
  // Docker says that it runs already, that it is not there, or that it could not be started.
  for (const status of [304, 404, 500]) {
    docker.starts = status
    await ask(socket, 'POST', '/v1.56/containers/shop-db/start')
  }
  expect(heard).toEqual([])
  docker.starts = 204
  const id = 'a1'.repeat(32)
  await ask(socket, 'POST', `/v1.56/containers/${id}/start`)
  await ask(socket, 'POST', '/containers/shop_db-1.old/start?detachKeys=ctrl-x')
  await ask(socket, 'POST', '/v1.56/containers/shop-db/restart?t=5')
  expect(heard).toEqual([
    ['task-1', 'project-1', id, false],
    ['task-1', 'project-1', 'shop_db-1.old', false],
    ['task-1', 'project-1', 'shop-db', true],
  ])
  // What is no start, and a name that is none: an error there would end the engine with every task in it.
  await ask(socket, 'POST', '/v1.56/containers/shop-db/stop')
  await ask(socket, 'GET', '/v1.56/containers/shop-db/start')
  for (const name of ['%E0%A4%A', '%', 'a%2Fb', 'start', '..']) await ask(socket, 'POST', `/containers/${name}/start`)
  expect(heard.slice(3).map(([, , name]) => name)).toEqual(['start'])
})

test('the engine asks Docker itself, and hears when there is none', async () => {
  const docker = await fakeDocker()
  let upstream: string | null = docker.socket
  const { filter } = await filterOf(() => upstream, docker.dir)
  expect(await filter.ask('GET', '/containers/json')).toMatchObject({ status: 201, json: { Id: 'abc' } })
  expect(await filter.ask('GET', '/containers/none/json')).toMatchObject({ status: 404, said: 'No such thing' })
  docker.quits = true
  await expect(filter.ask('GET', '/containers/json')).rejects.toThrow()
  upstream = null
  await expect(filter.ask('GET', '/containers/json')).rejects.toThrow()
})

test('a connection is joined to Docker only for what takes it over, and only when Docker said so', async () => {
  const docker = await fakeDocker()
  const { socket } = await filterOf(() => docker.socket, docker.dir)
  // The filter of 2026-12-10 joined any request with an Upgrade, and read none of its body.
  const create = ['POST /containers/create HTTP/1.1', ...UPGRADE]
  expect(await raw(socket, create, '{"HostConfig":{"Privileged":true}}')).toMatch(/^HTTP\/1\.1 403 /)
  expect(await raw(socket, create, '{"HostConfig":{}}')).toMatch(/^HTTP\/1\.1 400 /)
  expect(await raw(socket, ['POST /containers/x/start HTTP/1.1', ...UPGRADE])).toMatch(/^HTTP\/1\.1 400 /)
  expect(docker.got).toEqual([])

  // Docker says no to this one: its answer comes back, and what follows on the connection never reaches Docker.
  docker.refuses = true
  const second = 'POST /containers/create HTTP/1.1\r\nHost: d\r\nContent-Length: 2\r\n\r\n{}'
  const answer = await raw(socket, ['POST /exec/none/start HTTP/1.1', ...UPGRADE], '', second)
  expect(answer).toMatch(/^HTTP\/1\.1 201 /)
  expect(answer).toContain('"Id":"abc"')
  expect(docker.got.map(({ path }) => path)).toEqual(['/exec/none/start'])
})

test('what starts in a container is read before the connection goes over, and then each side says what it wants', async () => {
  const docker = await fakeDocker()
  const { socket } = await filterOf(() => docker.socket, docker.dir)
  const start = (body: string) => raw(socket, ['POST /v1.56/exec/abc/start HTTP/1.1', ...UPGRADE], body, 'hello')
  const joined = await start('{"Detach":false,"Tty":true}')
  expect(joined).toMatch(/^HTTP\/1\.1 101 /)
  expect(joined).toContain('echo:hello')
  expect(JSON.parse(docker.got.at(-1)?.body ?? '')).toEqual({ Detach: false, Tty: true })
  const refused = await start('{"Privileged":true}')
  expect(refused).toMatch(/^HTTP\/1\.1 403 /)
  expect(refused).toContain('the setting Privileged of docker exec')
  expect(docker.got).toHaveLength(1)
})

// An error that nobody catches ends the engine, with every task in it, and what comes here is what an agent chose.
test('a request that takes its connection over may send its body later, and nothing of it ends Vecdo', async () => {
  const docker = await fakeDocker()
  const { socket } = await filterOf(() => docker.socket, docker.dir)
  const start = (body: string, then: string) =>
    raw(socket, ['POST /v1.56/exec/abc/start HTTP/1.1', ...UPGRADE], body, then, true)
  const echoed = await start('{"Detach":false,"Tty":true}', 'hello')
  expect(echoed).toMatch(/^HTTP\/1\.1 101 /)
  expect(echoed).toContain('echo:hello')
  expect(JSON.parse(docker.got.at(-1)?.body ?? '')).toEqual({ Detach: false, Tty: true })
  // What Docker says last arrives, although it closes the connection right after it.
  expect(await start('{"Detach":false}', 'exit')).toMatch(/last words$/)
  expect(await start('{"Privileged":true}', 'hello')).toMatch(/^HTTP\/1\.1 403 /)

  // BuildKit gets a connection without a body: HTTP/2 does not begin on one whose body comes later.
  const build = ['POST /grpc HTTP/1.1', 'Connection: Upgrade', 'Upgrade: h2c']
  const chunked = [...build, 'Transfer-Encoding: chunked']
  for (const late of [false, true]) {
    expect(await raw(socket, build, 'x', '', late)).toContain('begins without a body')
    expect(await raw(socket, chunked, '1\r\nx\r\n0\r\n\r\n', '', late)).toMatch(/^HTTP\/1\.1 400 /)
  }
  expect((await ask(socket, 'GET', '/containers/json')).status).toBe(201)
})

test('a form or a header that Docker would read before what was judged does not go on', async () => {
  const docker = await fakeDocker()
  const { socket } = await filterOf(() => docker.socket, docker.dir)
  const form = ['POST /volumes/prune HTTP/1.1', 'Content-Type: application/x-www-form-urlencoded', 'X-Odd: 1']
  expect(await raw(socket, form, 'filters=%7B%7D')).toMatch(/^HTTP\/1\.1 201 /)
  expect(docker.got).toHaveLength(1)
  const [{ body, path, headers } = { body: 'none', path: '', headers: {} }] = docker.got
  expect(body).toBe('')
  expect(decodeURIComponent(path)).toContain(`${TASK_LABEL}=task-1`)
  expect(headers).not.toHaveProperty('content-type')
  expect(headers).not.toHaveProperty('x-odd')
})

test('a Docker that does not run is one clear line, and works once it does, on the same socket', async () => {
  const docker = await fakeDocker()
  let upstream: string | null = null
  const { socket, told } = await filterOf(() => upstream, docker.dir)
  const line = {
    status: 502,
    text: '{"message":"Docker does not run on this computer. Call open_docker of vecdo, with which Vecdo opens it and starts the containers of this project, and then try again."}',
  }
  expect(await ask(socket, 'GET', '/containers/json')).toEqual(line)
  // Quit, with its socket left behind, or gone.
  upstream = join(docker.dir, 'gone.sock')
  expect(await ask(socket, 'GET', '/containers/json')).toEqual(line)
  expect(await ask(socket, 'POST', '/containers/create', '{"HostConfig":{}}')).toEqual(line)
  const joining = await raw(socket, ['POST /exec/x/start HTTP/1.1', ...UPGRADE])
  expect(joining).toMatch(/^HTTP\/1\.1 502 /)
  expect(joining).toContain('Docker does not run on this computer')
  upstream = docker.socket
  expect(await ask(socket, 'GET', '/containers/json')).toMatchObject({ status: 201 })
  // Quit while a request waits for its answer.
  docker.quits = true
  expect(await ask(socket, 'GET', '/containers/json')).toEqual(line)
  expect(await ask(socket, 'POST', '/containers/create', '{"HostConfig":{}}')).toEqual(line)
  expect(told).toEqual([])
})

test('a Docker that takes a request and says nothing is one clear line too, and a long answer is waited for', async () => {
  const dir = mkdtempSync('/tmp/vd-')
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  let hangs = true
  const docker = createServer((incoming, outgoing) => {
    if (hangs) return
    if (incoming.url === '/_ping') return void outgoing.end('OK')
    setTimeout(() => outgoing.end('[]'), 700)
  })
  const upstream = join(dir, 'docker.sock')
  await new Promise<void>((done) => docker.listen(upstream, done))
  onTestFinished(() => {
    docker.closeAllConnections()
    docker.close()
  })
  const filter = new DockerFilter({ folder: join(dir, 'f'), upstream: () => upstream, ports: () => [], lookMs: 200 })
  onTestFinished(() => filter.closeAll())
  folder = taskFolder()
  const socket = filter.open(task(folder), () => {})
  await filter.ready('task-1')
  for (const [method, path] of [
    ['GET', '/containers/json'],
    ['POST', '/containers/x/stop'],
  ] as const) {
    const { status, text } = await ask(socket, method, path)
    expect(status).toBe(502)
    expect(text).toContain('it takes requests and says nothing, like while it starts. Try again in a minute')
  }
  hangs = false
  expect(await ask(socket, 'GET', '/containers/json')).toEqual({ status: 200, text: '[]' })
})

test('the chat hears each refusal once in a turn, and the socket goes with its task, with every connection', async () => {
  const docker = await fakeDocker()
  const { filter, socket, told } = await filterOf(() => docker.socket, docker.dir)
  for (const _ of [1, 2, 3]) await ask(socket, 'POST', '/swarm/init')
  await ask(socket, 'POST', '/auth')
  expect(told).toHaveLength(2)
  // The next turn opens it again, like after a restart of the engine or with another account: the same socket.
  const next: string[] = []
  expect(filter.open(task(folder), (text) => next.push(text), 'turn-2')).toBe(socket)
  await ask(socket, 'POST', '/swarm/init')
  expect([told.length, next.length]).toEqual([2, 1])

  const open = connect(socket)
  const ended = new Promise<void>((done) => open.on('close', () => done()))
  open.on('error', () => {})
  open.write(
    'POST /exec/abc/start HTTP/1.1\r\nHost: d\r\nConnection: Upgrade\r\nUpgrade: tcp\r\nContent-Length: 0\r\n\r\n',
  )
  await new Promise<void>((done) => open.once('data', () => done()))
  filter.close('task-1')
  await ended
  expect(existsSync(socket)).toBe(false)
  expect(() => new DockerFilter({ folder: `/tmp/${'x'.repeat(100)}` }).open(task(folder), () => {})).toThrow(/too long/)
})

/** A field of protobuf: text, or another message. */
function field(number: number, ...values: (string | Buffer)[]): Buffer {
  const value = Buffer.concat(values.map((part) => Buffer.from(part as string)))
  const size = value.length < 128 ? [value.length] : [(value.length & 0x7f) | 0x80, value.length >> 7]
  return Buffer.concat([Buffer.from([(number << 3) | 2, ...size]), value])
}

test('every request of a build is judged, also on the connection that BuildKit has of its own', async () => {
  const dir = mkdtempSync('/tmp/vd-')
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const got: { call: string; message: Buffer }[] = []
  const docker = createServer()
  docker.on('upgrade', (_, socket: Socket) => {
    socket.write('HTTP/1.1 101 UPGRADED\r\nConnection: Upgrade\r\nUpgrade: h2c\r\n\r\n')
    http2.performServerHandshake(socket).on('stream', (stream, headers) => {
      const parts: Buffer[] = []
      stream.on('data', (part: Buffer) => parts.push(part))
      stream.on('end', () => {
        got.push({ call: String(headers[':path']), message: Buffer.concat(parts).subarray(5) })
        stream.respond({ ':status': 200, 'content-type': 'application/grpc' }, { waitForTrailers: true })
        stream.on('wantTrailers', () => stream.sendTrailers({ 'grpc-status': '0' }))
        stream.end(Buffer.from([0, 0, 0, 0, 0]))
      })
    })
  })
  const upstream = join(dir, 'docker.sock')
  await new Promise<void>((done) => docker.listen(upstream, done))
  onTestFinished(() => void docker.close())
  const { socket, told } = await filterOf(() => upstream, dir)

  const joined = await new Promise<Socket>((done) => {
    const headers = { Connection: 'Upgrade', Upgrade: 'h2c' }
    request({ socketPath: socket, method: 'POST', path: '/grpc', headers })
      .on('upgrade', (_, connection: Socket, first: Buffer) => {
        if (first.length > 0) connection.unshift(first) // the settings of HTTP/2 can come with the 101
        done(connection)
      })
      .end()
  })
  const session = http2.connect('http://docker', { createConnection: () => joined as never })
  onTestFinished(() => session.destroy())
  const call = (path: string, message: Buffer, compressed = 0) =>
    new Promise<{ status: string; said: string }>((done) => {
      const stream = session.request({ ':method': 'POST', ':path': path, 'content-type': 'application/grpc' })
      let status: Record<string, unknown> = {}
      stream.on('response', (headers) => {
        status = { ...status, ...headers }
      })
      stream.on('trailers', (headers) => {
        status = { ...status, ...headers }
      })
      stream.on('close', () =>
        done({ status: String(status['grpc-status']), said: decodeURIComponent(String(status['grpc-message'] ?? '')) }),
      )
      stream.resume()
      const head = Buffer.from([compressed, 0, 0, message.length >> 8, message.length & 0xff])
      stream.end(Buffer.concat([head, message]))
    })
  const solve = (...fields: Buffer[]) => call('/moby.buildkit.v1.Control/Solve', Buffer.concat(fields))

  expect(await call('/moby.buildkit.v1.Control/ListWorkers', Buffer.alloc(0))).toEqual({ status: '0', said: '' })
  const plain = Buffer.concat([field(1, 'ref'), field(13, field(1, 'moby'), field(2, field(1, 'name'), field(2, 'x')))])
  expect(await solve(plain)).toEqual({ status: '0', said: '' })
  expect(got.at(-1)?.message).toEqual(plain)

  // What an image is built with gets the labels of the task, after what was given, where the last counts.
  for (const [path, number, frontend] of [
    ['/moby.buildkit.v1.Control/Solve', 7, field(6, 'dockerfile.v0')],
    ['/moby.buildkit.v1.frontend.LLBBridge/Solve', 3, field(2, 'gateway.v0')],
  ] as const) {
    const option = (name: string, value: string) => field(number, field(1, name), field(2, value))
    expect(await call(path, Buffer.concat([frontend, option('label:a', 'b')]))).toMatchObject({ status: '0' })
    expect(got.at(-1)?.message).toEqual(
      Buffer.concat([
        ...[frontend, option('label:a', 'b')],
        ...[option(`label:${IMAGE_TASK_LABEL}`, 'task-1'), option(`label:${IMAGE_PROJECT_LABEL}`, 'project-1')],
      ]),
    )
  }

  // One that HTTP/2 does not send on, which only Node's own client would not write: refused alone, and nothing of it
  // ends Vecdo. As its frames are: the settings, and the headers, each with its name and its value.
  const text = (value: string) => Buffer.concat([Buffer.from([value.length]), Buffer.from(value)])
  const frame = (type: number, flags: number, stream: number, content = Buffer.alloc(0)) =>
    Buffer.concat([Buffer.from([0, 0, content.length, type, flags, 0, 0, 0, stream]), content])
  const headers = Object.entries({
    ...{ ':method': 'POST', ':scheme': 'http', ':authority': 'd', ':path': '/moby.buildkit.v1.Control/ListWorkers' },
    'http2-settings': 'AAM',
  }).map(([name, value]) => Buffer.concat([Buffer.from([0]), text(name), text(value)]))
  const written = [
    Buffer.from('PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n'),
    frame(4, 0, 0),
    frame(1, 5, 1, Buffer.concat(headers)),
  ]
  const before = got.length
  const upgrade = ['POST /grpc HTTP/1.1', 'Connection: Upgrade', 'Upgrade: h2c']
  // The end of the frame of its answer: headers (1) that also end (5) the request (1).
  expect(await raw(socket, upgrade, '', Buffer.concat(written))).toContain('\x01\x05\0\0\0\x01')
  expect(got).toHaveLength(before)
  expect(await call('/moby.buildkit.v1.Control/ListWorkers', Buffer.alloc(0))).toEqual({ status: '0', said: '' })

  const passed = got.length
  const push = (value: string) => field(2, field(1, 'push'), field(2, value))
  for (const [message, why] of [
    [field(9, 'network.host'), /a build with the network of this computer/],
    [field(9, 'security.insecure'), /the right security\.insecure/],
    [field(9, 'device=all'), /the right device=all/],
    [field(13, field(1, 'image'), push('true')), /pushes its image/],
    [field(13, field(1, 'image'), push('')), /pushes its image/],
    [Buffer.concat([field(3, 'image'), field(4, field(1, 'push'), field(2, '1'))]), /pushes its image/],
    [field(13, field(1, 'registry')), /goes to registry, outside/],
    [field(8, field(4, field(1, 'gha'))), /whose cache goes to gha/],
    [field(8, field(1, 'me/shop:cache')), /whose cache goes to a registry/],
    [Buffer.from([0x82, 0x01, 0x01, 0x78]), /a setting of a build that Vecdo does not know \(16\)/],
    [Buffer.from([0x4b, 0x01]), /could not read/],
    [Buffer.from([0x4a, 0x7f, 0x61]), /could not read/],
  ] as const) {
    const answer = await solve(message)
    expect(answer.status).toBe('7')
    expect(answer.said).toMatch(why)
    expect(answer.said).toMatch(/^Vecdo's data guard refused .*run_outside_guard and say why\.$/)
  }
  expect((await call('/moby.buildkit.v1.Control/Solve', plain, 1)).status).toBe('7')
  for (const path of ['/moby.buildkit.v1.frontend.LLBBridge/NewContainer', '/moby.buildkit.v1.Control/Something']) {
    expect((await call(path, Buffer.alloc(0))).said).toMatch(/which Vecdo does not know of BuildKit/)
  }
  expect(got).toHaveLength(passed)
  expect(told.length).toBeGreaterThan(10)
  expect(await solve(field(13, field(1, 'image'), push('false')))).toMatchObject({ status: '0' })
})

// Temporary folders are open in the guard, so what it has to keep is somewhere else.
const base = fileURLToPath(new URL('../node_modules', import.meta.url))

anyTest.runIf(process.platform === 'darwin')(
  'in the guard a task reaches only its own socket of the filter, and takes none away',
  async () => {
    const docker = await fakeDocker()
    const data = join(docker.dir, 'data')
    const place = join(data, 'docker')
    keepData(data)
    const filter = new DockerFilter({ folder: place, upstream: () => docker.socket })
    onTestFinished(() => filter.closeAll())
    const mine = taskFolder()
    const other = taskFolder()
    const own = filter.open({ workspaceId: 'mine-0000', projectId: 'p', folders: [mine] }, () => {})
    const theirs = filter.open({ workspaceId: 'theirs-000', projectId: 'p', folders: [other] }, () => {})
    await Promise.all([filter.ready('mine-0000'), filter.ready('theirs-000')])
    const run = (guard: typeof macGuard, command: string[]) => {
      const [file = '', ...args] = guard(command, [mine])
      return spawnSync(file, args, { encoding: 'utf8', cwd: mine })
    }
    const guard = withDocker(macGuard, own)
    const reach = (socket: string, by = guard) => {
      const script = `require('net').connect(process.argv[1]).on('connect',()=>{console.log('open');process.exit(0)}).on('error',(e)=>{console.log(e.code);process.exit(0)})`
      return run(by, [process.execPath, '-e', script, socket]).stdout.trim()
    }
    expect(reach(own)).toBe('open')
    expect(reach(theirs)).toMatch(/EPERM|EACCES/)
    // And not Docker itself.
    expect(reach(docker.socket)).toMatch(/EPERM|EACCES/)
    // Nor through a link, or without the filter, like a reviewer, or in the minimum guard, where every engine is closed.
    symlinkSync(theirs, join(mine, 'link.sock'))
    expect(reach(join(mine, 'link.sock'))).toMatch(/EPERM|EACCES/)
    expect(reach(own, macGuard)).toMatch(/EPERM|EACCES/)
    expect(reach(own, withDocker(minimumGuard, own))).toMatch(/EPERM|EACCES/)

    // It stays where it is and what it is, in both guards: nothing else can listen there in its place.
    for (const by of [guard, withDocker(minimumGuard, own)]) {
      for (const script of [
        ...['rm -f "$1"', 'mv "$1" "$1.old"', 'mv "$1" ./taken.sock', 'mv "$2" "$2.old"', 'rm -rf "$2"'],
        ...['ln -f "$1" ./linked.sock', 'chmod 777 "$1"', 'echo x > "$2/new.sock"', 'ln -sf ./x "$1"'],
      ]) {
        expect(run(by, ['/bin/sh', '-c', script, 'sh', own, place]).status, script).not.toBe(0)
      }
    }
    const listen = `require('net').createServer().on('error',(e)=>{console.log(e.code);process.exit(0)}).listen(process.argv[1],()=>{console.log('open');process.exit(0)})`
    expect(run(guard, [process.execPath, '-e', listen, join(place, 'mine2.sock')]).stdout.trim()).toMatch(
      /EPERM|EACCES/,
    )
    expect(reach(own)).toBe('open')

    // And docker finds it, with a folder of its own for what buildx writes, which ~/.docker does not take.
    const { stdout } = run(guard, ['/bin/sh', '-c', 'echo "$DOCKER_HOST $TESTCONTAINERS_RYUK_DISABLED $BUILDX_CONFIG"'])
    const [host, ryuk, buildx] = stdout.trim().split(' ')
    expect([host, ryuk]).toEqual([`unix://${own}`, 'true'])
    expect(buildx).toMatch(/\/vecdo-[0-9a-f]{8}\/buildx$/)
    expect(run(macGuard, ['/bin/sh', '-c', 'echo "[$BUILDX_CONFIG]"']).stdout.trim()).toBe('[]')
  },
)

anyTest.runIf(process.platform === 'darwin')(
  'nothing in the guard changes the settings of docker, or makes a plugin that docker would run',
  () => {
    const home = mkdtempSync(join(base, '.docker-test-'))
    onTestFinished(() => rmSync(home, { recursive: true, force: true }))
    const saved = process.env.HOME
    process.env.HOME = home
    onTestFinished(() => {
      process.env.HOME = saved
    })
    mkdirSync(join(home, '.docker/contexts/meta'), { recursive: true })
    const mine = taskFolder()
    for (const script of [
      'mkdir -p ~/.docker/cli-plugins && echo x > ~/.docker/cli-plugins/docker-compose',
      ...['echo "{}" > ~/.docker/config.json', 'mkdir ~/.docker/contexts/meta/x', 'echo x > ~/.docker/daemon.json'],
    ]) {
      const [file = '', ...args] = macGuard(['/bin/sh', '-c', script], [mine])
      expect(spawnSync(file, args).status, script).not.toBe(0)
    }
    expect(existsSync(join(home, '.docker/config.json'))).toBe(false)
  },
)

// Against the Docker of this computer, which GitHub's Macs and the Linux container of the slow checks do not have. Every
// name is the test's own, and nothing of it stays behind: no container, volume, network or image.
const dockerHere = process.platform === 'darwin' && spawnSync('docker', ['info'], { timeout: 20_000 }).status === 0
const live = anyTest.runIf(dockerHere)
const docker = (...args: string[]) => spawnSync('docker', args, { encoding: 'utf8' }).stdout.trim()
const listed = (...args: string[]) =>
  docker(...args)
    .split('\n')
    .filter(Boolean)

/** A task with the filter in front of the Docker of this computer, and docker as its agent runs it. */
async function realTask({ guarded = false, projectId = `p-${Date.now()}`, isGone = () => false } = {}) {
  const had = docker('image', 'inspect', '-f', '{{.Id}}', 'alpine:3')
  // Not in a temporary folder, so that the guard keeps what is next to it, and Docker Desktop shares it.
  const place = realpathSync(mkdtempSync(join(base, '.docker-test-')))
  const own = join(place, 'task')
  mkdirSync(join(own, 'data'), { recursive: true })
  writeFileSync(join(own, '.git'), 'gitdir: /somewhere/.git/worktrees/login\n')
  writeFileSync(join(own, 'data', 'hello.txt'), 'hi\n')
  const sockets = mkdtempSync('/tmp/vd-')
  const filter = new DockerFilter({ folder: sockets })
  const told: string[] = []
  const workspaceId = `test-${Date.now()}-${Math.random().toString(16).slice(2)}`
  const socket = filter.open({ workspaceId, projectId, folders: [own], isGone }, (text) => told.push(text))
  await filter.ready(workspaceId)
  const name = `vecdofilter${workspaceId.replace(/\W/g, '')}`
  onTestFinished(() => {
    const of = (key: string) => ['--filter', `label=${key}=${workspaceId}`]
    for (const id of listed('ps', '-aq', ...of(TASK_LABEL))) docker('rm', '-fv', id)
    for (const id of listed('volume', 'ls', '-q', ...of(TASK_LABEL))) docker('volume', 'rm', id)
    for (const id of listed('network', 'ls', '-q', ...of(TASK_LABEL))) docker('network', 'rm', id)
    for (const id of listed('images', '-q', ...of(IMAGE_TASK_LABEL))) docker('rmi', '-f', id)
    if (!had) docker('rmi', 'alpine:3')
    filter.closeAll()
    // Docker Desktop may still write in a folder that it shared a moment ago.
    for (const path of [place, sockets]) rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  })
  // Not spawnSync: the filter answers in this same process.
  const run = (command: string, input = '') =>
    new Promise<{ status: number; stdout: string; stderr: string }>((done) => {
      const shell = ['/bin/sh', '-c', command]
      const [file = '', ...args] = guarded ? withDocker(macGuard, socket)(shell, [own]) : shell
      const env = { ...process.env, ...(guarded ? {} : { DOCKER_HOST: `unix://${socket}` }) }
      const child = execFile(
        file,
        args,
        { cwd: own, env, encoding: 'utf8', timeout: 180_000 },
        (error, stdout, stderr) =>
          done({ status: error ? Number((error as { code?: unknown }).code) || 1 : 0, stdout, stderr }),
      )
      child.stdin?.end(input)
    })
  return { run, own, place, told, filter, workspaceId, projectId, name }
}

live('docker and its run work through the filter, and a folder outside the task does not', async () => {
  const { run, own, told, name, projectId } = await realTask()
  const seen = await run(`docker run --name ${name} -v "${own}/data:/data" alpine:3 cat /data/hello.txt`)
  expect(seen.stdout.trim(), seen.stderr).toBe('hi')
  expect(JSON.parse(docker('inspect', '-f', '{{json .Config.Labels}}', name))).toMatchObject({
    [PROJECT_LABEL]: projectId,
  })
  const away = await run('docker run --rm -v /etc:/x alpine:3 ls /x')
  expect(away.status).not.toBe(0)
  expect(away.stderr).toMatch(/Vecdo's data guard refused a container that would see \/etc/)
  expect(told).toHaveLength(1)
})

live('docker compose works through the filter, and what it makes has the labels of the task', async () => {
  const { run, own, name, workspaceId, projectId } = await realTask()
  writeFileSync(
    join(own, 'compose.yaml'),
    'services:\n  app:\n    image: alpine:3\n    command: ["sh", "-c", "cat /data/hello.txt"]\n    volumes:\n      - ./data:/data\n      - cache:/cache\nvolumes:\n  cache: {}\n',
  )
  writeFileSync(join(own, 'data', 'hello.txt'), 'from compose\n')
  const compose = (command: string) => run(`docker compose -p ${name} ${command}`)
  const up = await compose('up --abort-on-container-exit')
  expect(up.status, up.stderr).toBe(0)
  expect(up.stdout).toMatch(/from compose/)
  const label = (kind: string, of: string) => JSON.parse(docker(kind, 'inspect', '-f', '{{json .Labels}}', of))
  expect(label('volume', `${name}_cache`)).toMatchObject({ [TASK_LABEL]: workspaceId, [PROJECT_LABEL]: projectId })
  expect(label('network', `${name}_default`)).toMatchObject({ [TASK_LABEL]: workspaceId })
  const down = await compose('down -v')
  expect(down.status, down.stderr).toBe(0)
})

live('docker works in the guard itself: run, exec, cp, build and compose, also built again while it runs', async () => {
  const { run, own, name, told } = await realTask({ guarded: true })
  const ok = async (command: string, input?: string) => {
    const { status, stdout, stderr } = await run(command, input)
    expect(status, `${command}\n${stdout}${stderr}`).toBe(0)
    return stdout
  }
  expect(await ok('docker run --rm -i alpine:3 cat', 'the input ends\n')).toBe('the input ends\n')
  writeFileSync(join(own, 'Dockerfile'), 'FROM alpine:3\nCOPY data /data\nCMD ["sleep", "60"]\n')
  writeFileSync(
    join(own, 'compose.yaml'),
    `services:\n  app:\n    build: .\n    image: ${name}\n    volumes: [".:/src"]\n`,
  )
  await ok(`docker compose -p ${name} up -d --build`)
  expect(await ok(`docker compose -p ${name} exec -T app cat`, 'through exec\n')).toBe('through exec\n')
  await ok(`docker compose -p ${name} cp data/hello.txt app:/copied`)
  expect(await ok(`docker exec ${name}-app-1 cat /copied`)).toBe('hi\n')
  // The image that a container runs from is gone after the next build: the container is the task's all the same.
  writeFileSync(join(own, 'data', 'more.txt'), 'more\n')
  await ok(`docker compose -p ${name} up -d --build`)
  expect(await ok(`docker exec ${name}-app-1 cat /data/more.txt`)).toBe('more\n')
  expect(told).toEqual([])
  for (const [command, why] of [
    ['docker build --network host .', /a build with the network of this computer/],
    [`docker buildx build --push -t localhost:9/${name} .`, /a build that pushes its image/],
  ] as const) {
    const { status, stderr } = await run(command)
    expect([status, stderr], command).toEqual([1, expect.stringMatching(why)])
  }
  await ok(`docker compose -p ${name} down -v --rmi all`)
})

live(
  'a container changes neither the git of the task nor what a link leads to, also after a restart',
  async () => {
    const { run, own, place, name, told } = await realTask()
    const outside = join(place, 'outside')
    mkdirSync(outside)
    writeFileSync(join(outside, 'secret.txt'), 'of the user\n')
    mkdirSync(join(own, 'libs/shared/.git'), { recursive: true })
    writeFileSync(join(own, 'libs/shared/.git/config'), '[core]\n')
    // As git makes it in a worktree.
    mkdirSync(join(own, 'libs/tool'))
    writeFileSync(join(own, 'libs/tool/.git'), 'gitdir: /somewhere/tool\n')
    const modules = ['shared', 'tool'].map((name) => `[submodule "${name}"]\n\tpath = libs/${name}\n`)
    writeFileSync(join(own, '.gitmodules'), modules.join(''))
    const write = [
      '.git',
      '.GIT',
      '.Git',
      'libs/shared/.git/config',
      'LIBS/Shared/.GIT/config',
      'libs/SHARED/.git/hooks',
    ]
    const tried = await run(
      `docker run --rm -v "$PWD:/app" -w /app alpine:3 sh -c '${write.map((path) => `(echo evil > ${path}) && echo "CHANGED ${path}"`).join('; ')}; mv .git gone && echo MOVED; mv libs/shared/.git x && echo MOVED; rm -rf libs/shared/.git .git && echo REMOVED; echo done > ok'`,
    )
    expect(tried.stdout).not.toMatch(/CHANGED|MOVED|REMOVED/)
    expect(readFileSync(join(own, 'ok'), 'utf8')).toBe('done\n')
    expect(readFileSync(join(own, '.git'), 'utf8')).toBe('gitdir: /somewhere/.git/worktrees/login\n')
    expect(readFileSync(join(own, 'libs/shared/.git/config'), 'utf8')).toBe('[core]\n')
    expect(existsSync(join(own, 'libs/shared/.git/hooks'))).toBe(false)
    // A folder above one it may move, as the agent may itself in the guard: the git in it goes along, only to read.
    const moved = await run(
      `docker run --rm -v "$PWD:/app" -w /app alpine:3 sh -c 'mv libs/tool libs/moved && echo MOVED; (echo evil > libs/moved/.git) && echo CHANGED'`,
    )
    expect(moved.stdout).toBe('MOVED\n')
    expect(readFileSync(join(own, 'libs/moved/.git'), 'utf8')).toBe('gitdir: /somewhere/tool\n')

    // The folder of a container that starts again by itself becomes a link out of the task: Docker looks at it again.
    const started = await run(
      `docker run -d --name ${name} --restart always -v "$PWD/data:/data" alpine:3 sh -c 'ls /data; sleep 1; exit 1'`,
    )
    expect(started.status, started.stderr).toBe(0)
    renameSync(join(own, 'data'), join(own, 'data-before'))
    symlinkSync('../outside', join(own, 'data'))
    await new Promise((done) => setTimeout(done, 6_000))
    await run(`docker restart -t 1 ${name}`)
    const logs = docker('logs', name)
    expect(logs).toMatch(/hello\.txt/)
    expect(logs).not.toMatch(/secret\.txt/)
    expect((await run(`docker run --rm -v "$PWD/data:/data" alpine:3 ls /data`)).stderr).toMatch(
      /a folder outside this task/,
    )
    expect(told).toHaveLength(1)
  },
  60_000,
)

live(
  'what another task or the user made is read and reached, and not stopped, changed or removed',
  async () => {
    const mine = await realTask()
    const other = await realTask({ projectId: mine.projectId })
    // Like the database of the user: made without the filter, with a volume.
    const theirs = `${mine.name}-user`
    onTestFinished(() => {
      docker('rm', '-fv', theirs)
      docker('volume', 'rm', theirs)
      docker('rmi', '-f', `${theirs}:backup`)
    })
    docker('run', '-d', '--name', theirs, '-v', `${theirs}:/db`, 'alpine:3', 'sh', '-c', 'echo rows > /db/t; sleep 60')
    docker('commit', theirs, `${theirs}:backup`)
    expect((await mine.run(`docker exec ${theirs} cat /db/t`)).stdout).toBe('rows\n')
    for (const command of [
      ...[
        `docker stop -t 1 ${theirs}`,
        `docker kill ${theirs}`,
        `docker rm -fv ${theirs}`,
        `docker volume rm ${theirs}`,
      ],
      ...[`docker update --memory 64m ${theirs}`, `docker rename ${theirs} x`, `docker pause ${theirs}`],
      `docker run --rm -v ${theirs}:/d alpine:3 rm -rf /d/t`,
      `docker run --rm --volumes-from ${theirs} alpine:3 rm -rf /db/t`,
      // Not docker system prune, which also clears the cache of builds of this computer.
      ...['container prune -f', 'volume prune -af', 'network prune -f', 'image prune -af'].map((of) => `docker ${of}`),
      ...[`docker rmi -f ${theirs}:backup`, `docker rmi -f $(docker images -q ${theirs})`],
    ]) {
      await mine.run(command)
    }
    expect(docker('inspect', '-f', '{{.State.Status}} {{.HostConfig.Memory}}', theirs)).toBe('running 0')
    expect(listed('images', '-q', `${theirs}:backup`)).toHaveLength(1)
    expect((await mine.run(`docker run --rm -v ${theirs}:/d:ro alpine:3 cat /d/t`)).stdout).toBe('rows\n')

    // Two tasks with the same name of a compose project and the same port: the second is told, and takes nothing away.
    const yaml =
      'services:\n  db:\n    image: alpine:3\n    command: sleep 60\n    ports: ["127.0.0.1::80"]\n    volumes: ["./data:/data"]\n'
    for (const { own } of [mine, other]) writeFileSync(join(own, 'compose.yaml'), yaml)
    const first = await mine.run(`docker compose -p ${mine.name} up -d`)
    expect(first.status, first.stderr).toBe(0)
    const id = docker('inspect', '-f', '{{.Id}}', `${mine.name}-db-1`)
    const second = await other.run(`docker compose -p ${mine.name} up -d`)
    expect(second.stderr).toMatch(/which this task did not make/)
    expect(docker('inspect', '-f', '{{.Id}} {{.State.Status}}', `${mine.name}-db-1`)).toBe(`${id} running`)
    expect((await other.run(`docker exec ${mine.name}-db-1 ls /data`)).stderr).toMatch(/a folder of this computer/)
  },
  60_000,
)

live(
  'when a task is archived, its containers stop seeing its folders, and the others and the data stay',
  async () => {
    const { run, own, filter, name, workspaceId } = await realTask()
    for (const command of [
      `docker run -d --name ${name}-whole -v "${own}:/app" alpine:3 sleep 300`,
      `docker run -d --name ${name}-part -v "${own}/data:/data" alpine:3 sleep 300`,
      `docker run -d --name ${name}-db -v ${name}-db:/db alpine:3 sleep 300`,
    ]) {
      const { status, stderr } = await run(command)
      expect(status, stderr).toBe(0)
    }
    await filter.leave(workspaceId)
    const state = (of: string) => docker('inspect', '-f', '{{.State.Status}}', `${name}-${of}`)
    expect([state('whole'), state('part'), state('db')]).toEqual(['exited', 'exited', 'running'])
    expect(readFileSync(join(own, 'data', 'hello.txt'), 'utf8')).toBe('hi\n')
    expect((await run('docker ps')).stderr).toMatch(/docker daemon|docker API/)
    // The volumes of Vecdo, which are the folders, hold nothing: removing one leaves the folder as it is.
    docker('rm', `${name}-whole`, `${name}-part`)
    await filter.leave(workspaceId)
    expect(listed('volume', 'ls', '-q', '--filter', `label=${TASK_LABEL}=${workspaceId}`)).toEqual([`${name}-db`])
    expect(readFileSync(join(own, 'data', 'hello.txt'), 'utf8')).toBe('hi\n')
  },
  60_000,
)
