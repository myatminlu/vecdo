import { execFile, execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { connect } from 'node:net'
import { join } from 'node:path'
import { test as anyTest, expect, onTestFinished } from 'vitest'
import {
  DockerFilter,
  type DockerLook,
  type DockerTask,
  decide,
  PROJECT_LABEL,
  TASK_LABEL,
} from '../src/docker-filter.ts'
import { keepDockerSockets, macGuard, openDocker } from '../src/guard.ts'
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

const nothing: DockerLook = { container: async () => null, volume: async () => null }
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
  if (!('send' in verdict)) throw new Error(`Refused: ${verdict.refuse}`)
  return { path: verdict.send.path, json: verdict.send.body ? JSON.parse(verdict.send.body.toString()) : null }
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
  expect(verdict.json.HostConfig.Binds).toEqual([
    `${folder}/data:/var/lib/postgresql/data`,
    `${folder}:/app:ro`,
    'pgdata:/x',
  ])
  expect(verdict.json.HostConfig.Mounts).toEqual([
    { Type: 'bind', Source: join(folder, '.git'), Target: '/app/.git', ReadOnly: true },
  ])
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
    'a container that would change the git of this task, which only Vecdo changes',
  )
  expect(await refused({ Mounts: [{ Type: 'bind', Source: '/Users', Target: '/u' }] })).toMatch(/outside this task/)
  expect(await refused({ Privileged: true })).toMatch(/privileged/)
  expect(await refused({ NetworkMode: 'host' })).toBe('a container with the network of this computer')
  expect(await refused({ PidMode: 'host' })).toBe('a container with the processes of this computer')
  expect(await refused({ Devices: [{ PathOnHost: '/dev/disk0' }] })).toMatch(/devices/)
  expect(await refused({ CapAdd: ['CAP_SYS_ADMIN'] })).toMatch(/rights/)
  expect(await refused({ SecurityOpt: ['systempaths=unconfined'] })).toMatch(/system folders/)
  expect(await refused({ VolumesFrom: ['someone-else'] })).toMatch(/another task/)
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
    container: async () => null,
    volume: async (name) =>
      name === 'home' ? { Driver: 'local', Options: { type: 'none', o: 'bind', device: '/Users' } } : null,
  }
  const verdict = await decide(
    'POST',
    '/containers/create',
    Buffer.from(JSON.stringify({ HostConfig: { Binds: ['home:/h'] } })),
    task(folder),
    look,
  )
  expect(verdict).toEqual({ refuse: 'a volume that is /Users, a folder outside this task' })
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
  expect(bound).toEqual({ refuse: 'a volume that is /etc, a folder outside this task' })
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
    [TASK_LABEL]: 'task-1',
    [PROJECT_LABEL]: 'project-1',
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
    refuse: 'pushing an image publishes it outside this computer',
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

test('reaching into a container is refused only when it sees a folder outside the task, and a start checks again', async () => {
  folder = taskFolder()
  const outside = realpathSync(temporaryFolder())
  const containers: Record<string, object> = {
    // Like nanlu-postgres-1, which the user started with a volume: an agent may reset its database.
    'nanlu-postgres-1': { Config: { Labels: {} }, HostConfig: {}, Mounts: [{ Type: 'volume', Source: '' }] },
    'home-tools': { Config: { Labels: {} }, HostConfig: {}, Mounts: [{ Type: 'bind', Source: outside, RW: true }] },
    ours: {
      Config: { Labels: { [TASK_LABEL]: 'task-1' } },
      HostConfig: {},
      Mounts: [
        { Type: 'bind', Source: join(folder, 'data'), RW: true },
        // As Docker Desktop names it in its own machine.
        { Type: 'bind', Source: `/host_mnt${folder}`, RW: true },
        { Type: 'bind', Source: join(folder, '.git'), RW: false },
      ],
    },
  }
  const look: DockerLook = { container: async (id) => (containers[id] as never) ?? null, volume: async () => null }
  const execute = Buffer.from('{"Cmd":["psql","-c","drop schema public cascade"]}')
  sent(await decide('POST', '/v1.47/containers/nanlu-postgres-1/exec', execute, task(folder), look))
  expect(await decide('POST', '/containers/home-tools/exec', execute, task(folder), look)).toEqual({
    refuse: `reaching into a container that sees ${outside}, a folder outside this task`,
  })
  expect(await decide('GET', '/containers/home-tools/archive?path=/x', null, task(folder), look)).toMatchObject({
    refuse: expect.stringMatching(/^reaching into a container/),
  })
  expect(
    await decide('POST', '/containers/nanlu-postgres-1/exec', Buffer.from('{"Privileged":true}'), task(folder), look),
  ).toMatchObject({ refuse: expect.stringMatching(/all rights/) })
  sent(await decide('POST', '/containers/ours/start', null, task(folder), look))
  sent(await decide('POST', '/containers/home-tools/start', null, task(folder), look))
  // A folder of the task that became a link to another place since the container was made.
  rmSync(join(folder, 'data'), { recursive: true })
  symlinkSync(outside, join(folder, 'data'))
  expect(await decide('POST', '/containers/ours/start', null, task(folder), look)).toMatchObject({
    refuse: expect.stringMatching(/outside this task/),
  })
})

/** A Docker that only says what it got, on a socket of its own. */
async function fakeDocker() {
  const dir = mkdtempSync('/tmp/vd-')
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const socket = join(dir, 'docker.sock')
  const got: { method: string; path: string; body: string }[] = []
  const server = createServer((incoming, outgoing) => {
    const parts: Buffer[] = []
    incoming.on('data', (part: Buffer) => parts.push(part))
    incoming.on('end', () => {
      got.push({ method: incoming.method ?? '', path: incoming.url ?? '', body: Buffer.concat(parts).toString() })
      outgoing.writeHead(201, { 'Content-Type': 'application/json' })
      outgoing.end('{"Id":"abc"}')
    })
  })
  server.on('upgrade', (incoming, raw) => {
    raw.write('HTTP/1.1 101 UPGRADED\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n')
    raw.on('data', (data: Buffer) => raw.write(`echo:${data}`))
    got.push({ method: incoming.method ?? '', path: incoming.url ?? '', body: '' })
  })
  await new Promise<void>((done) => server.listen(socket, done))
  onTestFinished(() => void server.close())
  return { socket, got, dir }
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

anyTest.runIf(process.platform === 'darwin')(
  'in the guard a task reaches only its own socket of the filter',
  async () => {
    const docker = await fakeDocker()
    const folderOf = join(docker.dir, 'f')
    const filter = new DockerFilter({ folder: folderOf, upstream: () => docker.socket })
    onTestFinished(() => filter.closeAll())
    const mine = taskFolder()
    const other = taskFolder()
    const own = filter.open({ workspaceId: 'mine-0000', projectId: 'p', folders: [mine] }, () => {})
    const theirs = filter.open({ workspaceId: 'theirs-000', projectId: 'p', folders: [other] }, () => {})
    await Promise.all([filter.ready('mine-0000'), filter.ready('theirs-000')])
    keepDockerSockets(folderOf)
    openDocker(mine, own)
    openDocker(other, theirs)
    const reach = (socket: string) => {
      const script = `require('net').connect(process.argv[1]).on('connect',()=>{console.log('open');process.exit(0)}).on('error',(e)=>{console.log(e.code);process.exit(0)})`
      const [file = '', ...args] = macGuard([process.execPath, '-e', script, socket], [mine])
      return execFileSync(file, args, { encoding: 'utf8' }).trim()
    }
    expect(reach(own)).toBe('open')
    expect(reach(theirs)).toMatch(/EPERM|EACCES/)
    // And not Docker itself.
    expect(reach(docker.socket)).toBe('open')
  },
)

const dockerHere = process.platform === 'darwin' && spawnSync('docker', ['info'], { timeout: 20_000 }).status === 0

anyTest.runIf(dockerHere)(
  'docker and its run work through the filter, and a folder outside the task does not',
  async () => {
    const dir = mkdtempSync('/tmp/vd-')
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
    folder = taskFolder()
    writeFileSync(join(folder, 'data', 'hello.txt'), 'hi\n')
    const filter = new DockerFilter({ folder: dir })
    onTestFinished(() => filter.closeAll())
    const told: string[] = []
    const workspaceId = `test-${Date.now()}`
    const socket = filter.open({ workspaceId, projectId: 'p', folders: [folder] }, (text) => told.push(text))
    await filter.ready(workspaceId)
    // Not spawnSync: the filter answers in this same process.
    const run = (...args: string[]) =>
      new Promise<{ status: number | null; stdout: string; stderr: string }>((done) => {
        const env = { ...process.env, DOCKER_HOST: `unix://${socket}` }
        execFile('docker', args, { env, encoding: 'utf8', timeout: 120_000 }, (error, stdout, stderr) =>
          done({ status: error ? ((error as { code?: number }).code ?? 1) : 0, stdout, stderr }),
        )
      })
    const name = `vecdo-filter-test-${Date.now()}`
    onTestFinished(() => void spawnSync('docker', ['rm', '-f', name]))
    const seen = await run('run', '--name', name, '-v', `${folder}/data:/data`, 'alpine:3', 'cat', '/data/hello.txt')
    expect(seen.stdout.trim(), seen.stderr).toBe('hi')
    const labels = spawnSync('docker', ['inspect', '-f', '{{json .Config.Labels}}', name], { encoding: 'utf8' })
    expect(JSON.parse(labels.stdout)).toMatchObject({ [PROJECT_LABEL]: 'p' })
    const away = await run('run', '--rm', '-v', '/etc:/x', 'alpine:3', 'ls', '/x')
    expect(away.status).not.toBe(0)
    expect(away.stderr).toMatch(/Vecdo's data guard refused a container that would see \/etc/)
    expect(told).toHaveLength(1)
  },
)

anyTest.runIf(dockerHere)(
  'docker compose works through the filter, and what it makes has the labels of the task',
  async () => {
    const dir = mkdtempSync('/tmp/vd-')
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
    folder = taskFolder()
    const project = `vecdofilter${Date.now()}`
    writeFileSync(
      join(folder, 'compose.yaml'),
      'services:\n  app:\n    image: alpine:3\n    command: ["sh", "-c", "cat /data/hello.txt"]\n    volumes:\n      - ./data:/data\n      - cache:/cache\nvolumes:\n  cache: {}\n',
    )
    writeFileSync(join(folder, 'data', 'hello.txt'), 'from compose\n')
    const filter = new DockerFilter({ folder: dir })
    onTestFinished(() => filter.closeAll())
    const workspaceId = `compose-${Date.now()}`
    const socket = filter.open({ workspaceId, projectId: 'p', folders: [folder] }, () => {})
    await filter.ready(workspaceId)
    const compose = (...args: string[]) =>
      new Promise<{ status: number; stdout: string; stderr: string }>((done) => {
        const env = { ...process.env, DOCKER_HOST: `unix://${socket}` }
        execFile(
          'docker',
          ['compose', '-p', project, ...args],
          { cwd: folder, env, encoding: 'utf8', timeout: 180_000 },
          (error, stdout, stderr) => done({ status: error ? 1 : 0, stdout, stderr }),
        )
      })
    onTestFinished(() => void spawnSync('docker', ['compose', '-p', project, 'down', '-v'], { cwd: folder }))
    const up = await compose('up', '--abort-on-container-exit')
    expect(up.status, up.stderr).toBe(0)
    expect(up.stdout).toMatch(/from compose/)
    const label = (kind: string, name: string) =>
      JSON.parse(spawnSync('docker', [kind, 'inspect', '-f', '{{json .Labels}}', name], { encoding: 'utf8' }).stdout)
    expect(label('volume', `${project}_cache`)).toMatchObject({ [TASK_LABEL]: workspaceId, [PROJECT_LABEL]: 'p' })
    expect(label('network', `${project}_default`)).toMatchObject({ [TASK_LABEL]: workspaceId })
    const down = await compose('down', '-v')
    expect(down.status, down.stderr).toBe(0)
  },
)
