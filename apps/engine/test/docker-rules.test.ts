import { mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test as anyTest, beforeEach, expect } from 'vitest'
import {
  type DockerLook,
  type DockerTask,
  decide,
  IMAGE_PROJECT_LABEL,
  IMAGE_TASK_LABEL,
  PROJECT_LABEL,
  TASK_LABEL,
} from '../src/docker-rules.ts'
import { temporaryFolder } from './helpers.ts'

// What the filter of Docker refuses, request by request. What docker itself asks for, and that it works, is in
// docker-filter.test.ts. The rules are for the data guard of macOS: their paths and links are not those of Windows.
const test = anyTest.skipIf(process.platform === 'win32')

let folder = ''
let task: DockerTask
beforeEach(() => {
  folder = realpathSync(temporaryFolder())
  writeFileSync(join(folder, '.git'), 'gitdir: /somewhere/.git/worktrees/login\n')
  mkdirSync(join(folder, 'data'))
  task = { workspaceId: 'task-1', projectId: 'project-1', folders: [folder] }
})

const ours = { [TASK_LABEL]: 'task-1', [PROJECT_LABEL]: 'project-1' }

/** A Docker in which there is nothing but what a test gives it. */
function look(has: Partial<Record<'container' | 'volume' | 'network' | 'image', Record<string, object>>> = {}) {
  const find = (kind: keyof typeof has) => async (id: string) => (has[kind]?.[id] as never) ?? null
  return {
    container: find('container'),
    volume: find('volume'),
    network: find('network'),
    image: find('image'),
    execution: async () => null,
    openPort: async () => null,
    version: async () => '1.56',
    folderVolume: async () => 'the-folder',
    makeFolder: async () => {},
  } satisfies DockerLook
}

const ask = (method: string, path: string, body: object | string | null = null, has: DockerLook = look()) =>
  decide(
    method,
    path,
    body === null ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)),
    task,
    has,
  )
const create = (host: object, has?: DockerLook, more: object = {}) =>
  ask('POST', '/v1.56/containers/create?name=x', { Image: 'alpine', ...more, HostConfig: host }, has)
const refused = async (verdict: ReturnType<typeof ask>) => {
  const said = await verdict
  if (!('refuse' in said)) throw new Error(`Not refused: ${JSON.stringify(said)}`)
  return said.refuse
}
const sent = async (verdict: ReturnType<typeof ask>) => {
  const said = await verdict
  if (!('send' in said)) throw new Error(`Not sent: ${JSON.stringify(said)}`)
  const { body, path } = said.send
  return { ...said.send, path, json: body instanceof Buffer ? JSON.parse(body.toString()) : null }
}

test('a path is judged as Docker reads it, and goes on as it was judged', async () => {
  // Docker decodes a path before it looks for what to do: with the old filter this made a privileged container.
  expect(await refused(ask('POST', '/v1.56/containers/cre%61te', { HostConfig: { Privileged: true } }))).toMatch(
    /^a privileged container/,
  )
  expect((await sent(ask('GET', '/v1.56/images/me%2Fshop%3A1/json'))).path).toBe('/v1.56/images/me/shop%3A1/json')
  for (const path of [
    ...[
      '/v1.56//containers/create',
      '/v1.56/containers/x/../create',
      '/containers/x/%2e%2e/create',
      '//containers/json',
    ],
    ...['/v1.56/containers/create/', 'http://docker/containers/json', '/%', '/v1.56/v1.40/containers/json'],
  ]) {
    expect(await refused(ask('POST', path, { HostConfig: { Privileged: true } })), path).toMatch(
      /does not know of Docker/,
    )
  }
})

test('what Vecdo does not know is refused: a request, an option, a setting, also in other letters', async () => {
  for (const [method, path] of [
    ['POST', '/swarm/init'],
    ['POST', '/plugins/pull?remote=vieux/sshfs'],
    ['POST', '/services/create'],
    ['POST', '/secrets/create'],
    ['POST', '/configs/create'],
    ['POST', '/containers/x/checkpoints'],
    ['GET', '/containers/x/attach/ws'],
    ['POST', '/exp/vDD4.40/inference/engines/llama.cpp/v1/chat/completions'],
    ['POST', '/v9.99/containers/x/something-new'],
    ['PUT', '/containers/create'],
  ] as const) {
    expect(await refused(ask(method, path)), path).toBe(
      `"${method} ${path.split('?')[0]}", which Vecdo does not know of Docker`,
    )
  }
  // A checkpoint is a container as it was elsewhere, with what it had open there.
  expect(await refused(ask('POST', '/containers/x/start?checkpoint=c&checkpoint-dir=/x'))).toMatch(
    /the option checkpoint/,
  )
  expect(await refused(create({ NewWayToTheHost: 'all' }))).toMatch(/the setting NewWayToTheHost of a container/)
  // Docker reads the names of JSON in any letters: with the old filter this made a privileged container.
  expect(await refused(ask('POST', '/containers/create', { Image: 'x', hostconfig: { Privileged: true } }))).toMatch(
    /the setting hostconfig/,
  )
  expect(await refused(create({ privileged: true }))).toMatch(/the setting privileged/)
  expect(await refused(create({ LogConfig: { type: 'syslog', Config: {} } }))).toMatch(/the setting type of the logs/)
  expect(await refused(create({ Mounts: [{ Type: 'volume', Target: '/x', bindoptions: { a: 1 } }] }))).toMatch(
    /the setting bindoptions/,
  )
  // One that says nothing is left out: docker compose sends every setting that it knows.
  const { json } = await sent(
    create({ Binds: null, Privileged: false, SomethingNew: null, OtherNew: [], More: { a: 0 } }),
  )
  expect(Object.keys(json.HostConfig)).not.toContain('SomethingNew')
  expect(await ask('POST', '/containers/create', 'no json')).toMatchObject({ answer: { status: 400 } })
  expect(await ask('POST', '/containers/create', '[1]')).toMatchObject({ answer: { status: 400 } })
})

test('a container gets nothing of the system of this computer', async () => {
  for (const [host, why] of [
    [{ MaskedPaths: [], ReadonlyPaths: [] }, /system folders/],
    [{ MaskedPaths: ['/proc/x'] }, /system folders/],
    [{ SecurityOpt: ['seccomp=unconfined'] }, /--security-opt/],
    [{ SecurityOpt: ['apparmor=unconfined'] }, /--security-opt/],
    [{ CapAdd: ['ALL'] }, /rights/],
    [{ CapAdd: ['bpf'] }, /rights/],
    [{ DeviceRequests: [{ Driver: 'nvidia', Count: -1 }] }, /devices/],
    [{ DeviceCgroupRules: ['c 1:3 rwm'] }, /devices/],
    [{ CgroupnsMode: 'host' }, /the system of this computer/],
    [{ CgroupParent: '/docker' }, /--cgroup-parent/],
    [{ IpcMode: 'host' }, /the memory of this computer/],
    [{ UTSMode: 'host' }, /the name of this computer/],
    [{ UsernsMode: 'host' }, /the users of this computer/],
    [{ Runtime: 'kata' }, /another runtime/],
    [{ VolumeDriver: 'local-persist' }, /volumes of another driver/],
    [{ LogConfig: { Type: 'fluentd', Config: {} } }, /--log-driver/],
    [{ Annotations: { 'run.oci.keep_original_groups': '1' } }, /annotations/],
    [{ Tmpfs: { '/x': 'bind,size=1m' } }, /a tmpfs with options/],
  ] as const) {
    expect(await refused(create(host)), JSON.stringify(host)).toMatch(why)
  }
  await sent(create({ SecurityOpt: ['no-new-privileges:true'], CapDrop: ['ALL'], CapAdd: ['CHOWN', 'cap_net_admin'] }))
  await sent(create({ Tmpfs: { '/run': 'size=64m,mode=1777,noexec' }, LogConfig: { Type: 'json-file', Config: {} } }))
})

test('a container joins no network of this computer, by no name and no id of it', async () => {
  const has = look({
    network: {
      shop_default: { Id: 'b1', Driver: 'bridge' },
      '9f3c': { Id: '9f3cdef', Driver: 'host' },
      lan: { Id: 'm1', Driver: 'macvlan' },
    },
  })
  expect(await refused(create({ NetworkMode: '9f3c' }, has))).toBe('a container with the network of this computer')
  expect(await refused(create({ NetworkMode: 'lan' }, has))).toMatch(/the driver macvlan/)
  // Docker takes the id in the settings of a network before its name.
  const endpoint = { NetworkingConfig: { EndpointsConfig: { shop_default: { NetworkID: '9f3c' } } } }
  expect(await refused(create({ NetworkMode: 'shop_default' }, has, endpoint))).toMatch(/the network of this computer/)
  expect(
    await refused(
      ask('POST', '/networks/shop_default/connect', { Container: 'x', EndpointConfig: { NetworkID: '9f3c' } }, has),
    ),
  ).toMatch(/the network of this computer/)
  expect(await refused(ask('POST', '/networks/create', { Name: 'x', Driver: 'macvlan' }))).toMatch(/the driver macvlan/)
  expect(await refused(ask('POST', '/networks/create', { Name: 'x', IPAM: { driver: 'weave' } }))).toMatch(/driver/)
  await sent(
    create({ NetworkMode: 'shop_default' }, has, { NetworkingConfig: { EndpointsConfig: { shop_default: {} } } }),
  )
})

test('a folder of the task is one that Docker opens safely, also when it is a link by then', async () => {
  const { json, path } = await sent(
    ask('POST', '/v1.41/containers/create', { HostConfig: { Binds: [`${folder}/data:/data`], Mounts: null } }),
  )
  // As a part of the folder of the task, which Docker never leaves, and not as a path that it looks up each time.
  expect(json.HostConfig).toMatchObject({ Binds: null })
  expect(json.HostConfig.Mounts).toEqual([
    {
      ...{ Type: 'volume', Source: 'the-folder', Target: '/data', ReadOnly: false },
      VolumeOptions: { NoCopy: true, Subpath: 'data' },
    },
  ])
  // An older API leaves the part out, and would mount the whole folder. A Docker that has no newer one makes none.
  expect(path).toBe('/v1.45/containers/create')
  const old = { ...look(), version: async () => '1.44' }
  expect(await refused(ask('POST', '/v1.44/containers/create', { HostConfig: {} }, old))).toMatch(/older than 26/)
  expect(await refused(ask('POST', '/containers/create', { HostConfig: {} }, old))).toMatch(/older than 26/)
  // The whole folder stays where it is, so that one is mounted as it is.
  const whole = await sent(create({ Binds: [`${folder}:/app:ro`] }))
  expect(whole.json.HostConfig.Mounts).toEqual([{ Type: 'bind', Source: folder, Target: '/app', ReadOnly: true }])
})

test('links, odd paths and mounts that come out again are refused', async () => {
  const outside = realpathSync(temporaryFolder())
  symlinkSync(outside, join(folder, 'away'))
  symlinkSync(join(outside, 'not-there-yet'), join(folder, 'dangling'))
  symlinkSync(join(folder, 'data'), join(folder, 'inside'))
  for (const source of [
    `${folder}/away`,
    `${folder}/dangling`,
    `${folder}/dangling/x`,
    `${folder}/../`,
    '/',
    '/host_mnt/x',
  ]) {
    expect(await refused(create({ Binds: [`${source}:/x`] })), source).toMatch(/a folder outside this task/)
    expect(await refused(create({ Mounts: [{ Type: 'bind', Source: source, Target: '/x' }] })), source).toMatch(
      /outside/,
    )
  }
  expect(await refused(create({ Binds: [`${folder}/data:/x:shared`] }))).toMatch(/which Vecdo cannot read/)
  expect(await refused(create({ Binds: [`${folder}/data:/x:rw:more`] }))).toMatch(/which Vecdo cannot read/)
  const shared = { Type: 'bind', Source: `${folder}/data`, Target: '/x', BindOptions: { Propagation: 'rshared' } }
  expect(await refused(create({ Mounts: [shared] }))).toMatch(/comes out of the container again/)
  for (const Type of ['npipe', 'cluster', 'something-new']) {
    expect(await refused(create({ Mounts: [{ Type, Source: 'x', Target: '/x' }] }))).toMatch(/a mount of the kind/)
  }
  // A link to another folder of the task is that folder.
  const linked = await sent(create({ Binds: [`${folder}/inside:/x`] }))
  expect(linked.json.HostConfig.Mounts[0].VolumeOptions.Subpath).toBe('data')
})

test('a folder that is missing is made for -v, as Docker does, and not for --mount', async () => {
  const made: string[] = []
  const has = { ...look(), makeFolder: async (path: string) => void made.push(path) }
  await sent(create({ Binds: [`${folder}/new/cache:/x`] }, has))
  expect(made).toEqual([join(folder, 'new/cache')])
  expect(await create({ Mounts: [{ Type: 'bind', Source: `${folder}/other`, Target: '/x' }] }, has)).toEqual({
    answer: { status: 400, text: `invalid mount config for type "bind": ${folder}/other does not exist` },
  })
  expect(made).toHaveLength(1)
})

test('the git of the task is only to be read, by every name that the disk finds it by', async () => {
  for (const name of ['.git', '.GIT', '.Git/hooks']) {
    expect(await refused(create({ Binds: [`${folder}/${name}:/x`] })), name).toMatch(/the git of this task/)
  }
  mkdirSync(join(folder, 'libs/shared/.git'), { recursive: true })
  writeFileSync(
    join(folder, '.gitmodules'),
    '[submodule "shared"]\n\tpath = libs/shared\n[submodule "x"]\n\tpath = ../x\n',
  )
  const gits = async (host: object) =>
    ((await sent(create(host))).json.HostConfig.Mounts as { Target: string; ReadOnly: boolean }[])
      .filter(({ Target }) => /\.git$/i.test(Target))
      .map(({ Target, ReadOnly }) => `${Target}${ReadOnly ? '' : ' can change'}`)
  const names = process.platform === 'darwin' ? 8 : 1
  const root = await gits({ Binds: [`${folder}:/app`] })
  expect(root).toHaveLength(2 * names)
  expect(root).toEqual(expect.arrayContaining(['/app/.git', '/app/libs/shared/.git']))
  if (process.platform === 'darwin')
    expect(root).toEqual(expect.arrayContaining(['/app/.GIT', '/app/libs/shared/.GiT']))
  expect(await gits({ Binds: [`${folder}/libs:/libs`] })).toHaveLength(names)
  expect(await gits({ Binds: [`${folder}/data:/data`] })).toEqual([])
  expect(await gits({ Binds: [`${folder}:/app:ro`] })).toEqual([])
  // A mount of the container over it hides it as well, whichever comes first.
  const own = [`${folder}:/app`, '/app/.git']
  expect((await gits({ Binds: own })).filter((target) => target.startsWith('/app/.git'))).toEqual([
    '/app/.git can change',
  ])
  // One that became a link is nobody's git: the old filter mounted what it led to.
  rmSync(join(folder, 'libs/shared/.git'), { recursive: true })
  symlinkSync('/etc', join(folder, 'libs/shared/.git'))
  expect(await gits({ Binds: [`${folder}/libs:/libs`] })).toEqual([])
})

test('a volume that is a folder, or is elsewhere, is refused in every way to make or name one', async () => {
  const device = '/host_mnt/Users'
  for (const DriverOpts of [
    { type: 'none', o: 'bind', device: '/Users' },
    { type: 'none', o: 'rbind', device },
    // Memory only by its name: with `bind` it is the folder. With the old filter a container read a file of the user.
    { type: 'tmpfs', o: 'bind', device },
    { type: 'tmpfs', device },
    { type: 'nfs', o: 'addr=10.0.0.1,rw', device: ':/home' },
    { type: 'cifs', device: '//server/share' },
    { mountpoint: '/Users' },
  ]) {
    expect(
      await refused(ask('POST', '/volumes/create', { Name: 'x', DriverOpts })),
      JSON.stringify(DriverOpts),
    ).toMatch(/^a volume/)
    const DriverConfig = { Name: 'local', Options: DriverOpts }
    expect(
      await refused(create({ Mounts: [{ Type: 'volume', Target: '/x', VolumeOptions: { DriverConfig } }] })),
    ).toMatch(/^a volume/)
    const has = look({ volume: { home: { Driver: 'local', Options: DriverOpts } } })
    expect(await refused(create({ Binds: ['home:/h:ro'] }, has))).toMatch(/^a volume/)
    expect(await refused(create({ Mounts: [{ Type: 'volume', Source: 'home', Target: '/h' }] }, has))).toMatch(
      /^a volume/,
    )
  }
  // A folder of the task is mounted by its path, not as a volume that could lead elsewhere later.
  const inside = { type: 'none', o: 'bind', device: join(folder, 'data') }
  expect(await refused(ask('POST', '/volumes/create', { Name: 'x', DriverOpts: inside }))).toMatch(
    /mounted by its path/,
  )
  await sent(
    ask('POST', '/volumes/create', { Name: 'x', DriverOpts: { type: 'tmpfs', device: 'tmpfs', o: 'size=100m' } }),
  )
  expect(await refused(ask('POST', '/volumes/create', { Name: 'x', Labels: { 'desktop.docker.io/a': 'b' } }))).toMatch(
    /only Docker Desktop itself sets/,
  )
})

test('the data of a volume that the task did not make is read, and not changed or deleted', async () => {
  const has = look({
    volume: {
      shop_pgdata: { Driver: 'local', Labels: {} },
      other_task: { Driver: 'local', Labels: { [TASK_LABEL]: 'task-2', [PROJECT_LABEL]: 'project-1' } },
      mine: { Driver: 'local', Labels: ours },
    },
  })
  expect(await refused(create({ Binds: ['shop_pgdata:/d'] }, has))).toMatch(
    /can change the data in the volume shop_pgdata/,
  )
  expect(await refused(create({ Mounts: [{ Source: 'shop_pgdata', Target: '/d' }] }, has))).toMatch(
    /can change the data/,
  )
  // Not filled from the image either, which Docker does for an empty volume.
  const read = await sent(create({ Binds: ['shop_pgdata:/d:ro'] }, has))
  expect(read.json.HostConfig.Mounts[0]).toMatchObject({ ReadOnly: true, VolumeOptions: { NoCopy: true } })
  await sent(create({ Binds: ['other_task:/d', 'mine:/m', 'new:/n'] }, has))
  expect(await refused(ask('DELETE', '/volumes/shop_pgdata?force=1', null, has))).toBe(
    'deleting the volume shop_pgdata with its data, which this task did not make',
  )
  expect(await refused(ask('DELETE', '/volumes/other_task', null, has))).toMatch(/which this task did not make/)
  await sent(ask('DELETE', '/volumes/mine', null, has))
})

test('a container that the task did not make is not stopped, changed or removed', async () => {
  const other = { Id: 'full-id-db', HostConfig: {}, Mounts: [] }
  const mine = { ...other, Id: 'full-id-mine', HostConfig: { Annotations: ours } }
  const of2 = { ...other, HostConfig: { Annotations: { [TASK_LABEL]: 'task-2', [PROJECT_LABEL]: 'project-1' } } }
  const has = look({ container: { db: other, mine, of2 } })
  const requests: [string, string, object | null][] = [
    ...['stop', 'restart', 'kill', 'pause', 'unpause', 'rename?name=y'].map(
      (what) => ['POST', what, null] as [string, string, null],
    ),
    ['POST', 'update', { Memory: 1 }],
    ['DELETE', '?v=1&force=1', null],
  ]
  for (const [method, what, body] of requests) {
    const path = (id: string) => `/v1.56/containers/${id}${what.startsWith('?') ? '' : '/'}${what}`
    for (const id of ['db', 'of2']) {
      expect(await refused(ask(method, path(id), body, has)), path(id)).toMatch(/which this task did not make$/)
    }
    // By its whole id: what was given can be the name of another one by the time that Docker looks it up.
    expect((await sent(ask(method, path('mine'), body, has))).path).toMatch(/^\/v1\.56\/containers\/full-id-mine/)
  }
  // One of a task that is gone belongs to nobody: the next one of the project may take its place.
  task.isGone = (id) => id === 'task-2'
  await sent(ask('DELETE', '/containers/of2', null, has))
  expect(await refused(ask('DELETE', '/containers/db', null, has))).toMatch(/did not make/)
  // Starting one, and reaching into one that sees nothing of this computer, as the owner decided for a database.
  await sent(ask('POST', '/containers/db/start', null, has))
  await sent(ask('POST', '/containers/db/exec', { Cmd: ['psql'] }, has))
  const nets = look({ network: { shop: { Id: 'n1', Driver: 'bridge' } }, container: { db: other } })
  expect(await refused(ask('DELETE', '/networks/shop', null, nets))).toMatch(/removing the network shop/)
  expect(await refused(ask('POST', '/networks/shop/disconnect', { Container: 'db', Force: true }, nets))).toMatch(
    /changing the networks of the container db/,
  )
})

test('a container is of the task by what only Vecdo gives it, not by the labels that it has from its image', async () => {
  const made = (await sent(create({}))).json
  expect(made).toMatchObject({ Labels: ours, HostConfig: { Annotations: ours } })
  expect(await refused(create({ Annotations: { [TASK_LABEL]: 'task-2' } }))).toMatch(/annotations/)
  // One that the user started from an image of the task.
  const theirs = { Id: 'x', Config: { Labels: ours }, HostConfig: { Privileged: true }, Mounts: [] }
  const has = look({ container: { x: theirs, mine: { Id: 'whole', HostConfig: { Annotations: ours } } } })
  expect(await refused(ask('POST', '/containers/x/exec', { Cmd: ['sh'] }, has))).toMatch(/^a privileged container/)
  expect(await refused(ask('POST', '/containers/x/stop', null, has))).toMatch(/did not make/)
  // Nor does an image that the task commits from its container take those labels along.
  const { path } = await sent(ask('POST', '/commit?container=mine&repo=x&changes=CMD%20sh', {}, has))
  const query = new URL(path, 'http://d').searchParams
  expect(query.get('container')).toBe('whole')
  expect(query.getAll('changes')).toEqual([
    ...['CMD sh', `LABEL ${IMAGE_TASK_LABEL}="task-1"`, `LABEL ${IMAGE_PROJECT_LABEL}="project-1"`],
    ...[`LABEL ${TASK_LABEL}=""`, `LABEL ${PROJECT_LABEL}=""`],
  ])
})

test('nothing is taken from a container that the task did not make, nor reached into one that sees this computer', async () => {
  const other = { Id: 'o', HostConfig: {}, Mounts: [] }
  const has = look({
    container: {
      other,
      mine: { ...other, Id: 'whole', HostConfig: { Annotations: ours } },
      tools: { ...other, Mounts: [{ Type: 'bind', Source: '/host_mnt/Users/me' }] },
      named: { ...other, Mounts: [{ Type: 'volume', Name: 'home' }] },
      shares: { ...other, HostConfig: { PidMode: 'container:tools' } },
      docker: { ...other, HostConfig: { Privileged: true } },
    },
    volume: { home: { Driver: 'local', Options: { type: 'none', o: 'bind', device: '/Users/me' } } },
  })
  for (const host of [
    { VolumesFrom: ['other'] },
    { VolumesFrom: ['other:ro'] },
    { PidMode: 'container:other' },
    { IpcMode: 'container:other' },
    { NetworkMode: 'container:other' },
  ]) {
    expect(await refused(create(host, has)), JSON.stringify(host)).toMatch(/which this task did not make/)
  }
  const { json } = await sent(create({ VolumesFrom: ['mine:ro'], NetworkMode: 'container:mine' }, has))
  expect(json.HostConfig).toMatchObject({ VolumesFrom: ['whole:ro'], NetworkMode: 'container:whole' })
  for (const [id, why] of [
    ['tools', /sees \/Users\/me, a folder of this computer/],
    ['named', /sees the volume home, a folder/],
    ['shares', /shares its processes/],
    ['docker', /privileged/],
  ] as const) {
    for (const [method, path, body] of [
      ['POST', `/containers/${id}/exec`, { Cmd: ['sh'] }],
      ['POST', `/containers/${id}/attach?stream=1`, null],
      ['GET', `/containers/${id}/archive?path=/`, null],
      ['PUT', `/containers/${id}/archive?path=/`, null],
      ['GET', `/containers/${id}/export`, null],
      ['POST', `/commit?container=${id}`, {}],
    ] as const) {
      expect(await refused(ask(method, path, body, has)), path).toMatch(why)
    }
    await sent(ask('GET', `/containers/${id}/logs?stdout=1`, null, has))
  }
})

test('a Docker that answers on a port of this computer lets nothing run, which a container would reach there', async () => {
  const has = { ...look({ container: { x: { Id: 'x' } } }), openPort: async () => 2375 }
  for (const [method, path, body] of [
    ['POST', '/containers/create', {}],
    ['POST', '/containers/x/start', null],
    ['POST', '/containers/x/exec', { Cmd: ['sh'] }],
    ['POST', '/build', null],
    ['POST', '/grpc', null],
  ] as const) {
    expect(await refused(ask(method, path, body, has)), path).toMatch(/Docker also answers on the port 2375/)
  }
  await sent(ask('GET', '/containers/json', null, has))
})

test('builds, images and pruning: nothing leaves this computer, and only what the task made is cleaned', async () => {
  const query = async (path: string) => new URL((await sent(ask('POST', path))).path, 'http://d').searchParams
  expect(JSON.parse((await query('/build?t=x&labels=%7B%22a%22%3A%22b%22%7D')).get('labels') ?? '')).toEqual({
    ...{ a: 'b', [IMAGE_TASK_LABEL]: 'task-1', [IMAGE_PROJECT_LABEL]: 'project-1' },
  })
  expect(await refused(ask('POST', '/build?networkmode=host'))).toBe('a build with the network of this computer')
  expect(await refused(ask('POST', '/build?networkmode=container:x'))).toMatch(/a build in the network/)
  const outputs = encodeURIComponent(JSON.stringify([{ Type: 'registry', Attrs: {} }]))
  expect(await refused(ask('POST', `/build?outputs=${outputs}`))).toMatch(/outside this computer/)
  expect(await refused(ask('POST', '/build?entitlements=x'))).toMatch(/the option entitlements/)
  // A form would count before the address, so no body of one goes on.
  const prune = await sent(ask('POST', '/volumes/prune?filters=%7B%22all%22%3A%5B%22true%22%5D%7D'))
  expect(prune).toMatchObject({ body: null })
  expect(prune.type).toBeUndefined()
  const images = JSON.parse((await query('/images/prune')).get('filters') ?? '')
  expect(images).toEqual({ label: [`${IMAGE_TASK_LABEL}=task-1`] })

  // An image that the user built or pulled may be the only one of its kind.
  const built = (projectId: string) => ({ Config: { Labels: { [IMAGE_PROJECT_LABEL]: projectId } } })
  const has = look({
    image: { 'shop/backup:1': { Config: { Labels: null } }, mine: built('project-1'), other: built('project-2') },
  })
  expect(await refused(ask('DELETE', '/images/shop/backup:1?force=1', null, has))).toBe(
    'removing the image shop/backup:1, which no task of this project built',
  )
  expect(await refused(ask('DELETE', '/images/shop%2Fbackup:1', null, has))).toMatch(/^removing the image shop\/backup/)
  expect(await refused(ask('DELETE', '/images/other', null, has))).toMatch(/^removing the image other/)
  expect((await sent(ask('DELETE', '/images/mine?force=1', null, has))).path).toBe('/images/mine?force=1')
  await sent(ask('DELETE', '/images/none', null, has)) // Docker says itself that there is none.
})
