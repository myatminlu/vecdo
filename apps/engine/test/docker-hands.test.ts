import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer as createHttpServer } from 'node:http'
import { type AddressInfo, createServer } from 'node:net'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import type { Running } from '../src/computer-look.ts'
import type { Here } from '../src/docker-app.ts'
import { answersOn, connectedIn, dockerHands, type HandsParts, reasonOf, roomOf } from '../src/docker-hands.ts'
import { said, serviceFiles } from '../src/local-look.ts'
import { temporaryFolder } from './helpers.ts'

// What Vecdo sees and does on the computer when work needs Docker, with a docker command that is made up. Nothing here
// asks, opens or changes the Docker of the computer that the tests run on.

const ID = 'a'.repeat(64)
const BACKEND = '/Applications/Docker.app/Contents/MacOS/com.docker.backend'

const running = (id: number, parent: number, file: string, own = true): Running => ({
  ...{ id, parent, file, own, started: 0, used: 0, ended: null, memory: 0, folder: null },
})

interface Made {
  /** What docker answers, by the first words of what it is asked: an error where it is none. */
  answers?: Record<string, string | Error>
  programs?: Running[] | null
  files?: string[]
  isHere?: boolean
  isThere?: boolean
}

function hands({ answers = {}, programs = [], files = ['/Applications/Docker.app'], ...more }: Made = {}) {
  const asked: string[][] = []
  const ran: string[] = []
  const here: Here = {
    ...{ system: 'darwin', home: '/Users/me', env: {}, link: () => null, read: () => null },
    owner: (path) => (files.some((file) => path === file || path.startsWith(`${file}/`)) ? 501 : null),
    run: async (file, args) => void ran.push([file, ...args].join(' ')),
  }
  const made = { programs }
  const eyes: NonNullable<HandsParts['eyes']> = {
    programs: async () => made.programs && { at: 0, all: made.programs, placed: true },
    memory: async () => ({ total: 16 * 1024 ** 3, used: 8 * 1024 ** 3, swapped: 0, short: false }),
    battery: async () => null,
  }
  const docker = async (args: string[]) => {
    asked.push(args)
    const found = Object.entries(answers).find(([words]) => args.join(' ').startsWith(words))?.[1]
    if (typeof found === 'string') return found
    throw found ?? new Error('Command failed: docker\nCannot connect to the Docker daemon')
  }
  const { isHere = true, isThere = true } = more
  return {
    ...{ asked, ran, made, answers },
    hands: dockerHands({ eyes, here, docker, isHere: () => isHere, isThere: () => isThere }),
  }
}

test('it tells whether Docker is ready, starts, is closed, or is none that Vecdo opens', async () => {
  const look = (made: Made) => hands(made).hands.look()
  const app = 'Docker Desktop'
  expect(await look({ answers: { version: '29.0.1\n' } })).toEqual({ is: 'ready' })
  expect(await look({})).toEqual({ is: 'closed', app })
  expect(await look({ programs: [running(7, 1, BACKEND)] })).toEqual({ is: 'starting', app })
  // The one of another user of this computer is not theirs.
  expect(await look({ programs: [running(7, 1, BACKEND, false)] })).toEqual({ is: 'closed', app })
  expect(await look({ files: [] })).toEqual({ is: 'other' })
  expect(await look({ files: [], isThere: false })).toEqual({ is: 'none' })
})

test('a Docker of another computer is never looked into, whatever it answers', async () => {
  const { hands: far, asked } = hands({ isHere: false, answers: { version: '29.0.1', container: ID } })
  expect(await far.look()).toEqual({ is: 'other' })
  expect(await far.containers()).toBeNull()
  await expect(far.start(ID)).rejects.toThrow('This is no container of this computer')
  expect(asked).toEqual([])
})

test('when the system does not say its programs for a moment, the app is as it was', async () => {
  const { hands: some, made } = hands({ programs: [running(7, 1, BACKEND)] })
  expect((await some.look()).is).toBe('starting')
  made.programs = null
  expect((await some.look()).is).toBe('starting')
  expect(await some.program()).toBeNull()
  made.programs = []
  expect((await some.look()).is).toBe('closed')
  made.programs = null
  expect((await some.look()).is).toBe('closed')
})

test('the program of an app is the one that started its others', async () => {
  const desktop = [running(90, 33, BACKEND), running(33, 1, BACKEND), running(20, 33, BACKEND)]
  expect(await hands({ programs: [running(5, 1, '/sbin/launchd'), ...desktop] }).hands.program()).toBe(33)
  expect(await hands({ programs: [running(5, 1, '/sbin/launchd')] }).hands.program()).toBe(0)
  // Set to something else meanwhile: nobody closed the app.
  expect(await hands({ programs: desktop, files: [] }).hands.program()).toBeNull()
})

test('of docker it uses four commands: three that look, and one that starts a container that is there', async () => {
  const inspected = JSON.stringify([ID, '/shop-db', { Status: 'exited' }, { PortBindings: {} }, {}])
  const { hands: some, asked } = hands({
    answers: { version: '29', 'container ls': `${ID}\n`, 'container inspect': `${inspected}\n`, 'container start': ID },
  })
  await some.look()
  expect(await some.containers()).toMatchObject([{ id: ID, name: 'shop-db', status: 'exited' }])
  await some.start(ID)
  await some.program()
  await some.room()
  await some.used([1])
  expect(asked.map((args) => args.filter((word) => /^[a-z]+$/.test(word) && word !== ID).join(' '))).toEqual([
    'version',
    'container ls',
    'container inspect',
    'container start',
  ])
  // Never what the settings of a container say, where passwords are.
  expect(asked.flat().join(' ')).not.toMatch(/Env|Cmd|Args/)
  // Nor a name, which another container could have by now, or more words for docker.
  for (const id of ['shop-db', '--help', `${ID} other`, '']) await expect(some.start(id)).rejects.toThrow()
  expect(asked).toHaveLength(4)
})

test('a container that goes away while Vecdo looks takes nothing from the others', async () => {
  // Like the real one (29.8.2): it prints those that are there, says of the others that they are not, and ends with 1.
  const script = join(temporaryFolder(), 'docker.cjs')
  writeFileSync(
    script,
    `const [there, gone] = ['a', 'b'].map((letter) => letter.repeat(64))
const [, , , what, ...ids] = process.argv
if (what === 'ls') console.log(process.env.ALL_GONE ? gone : [gone, there].join('\\n'))
else {
  const fields = [there, '/shop-db', { Status: 'exited' }, { PortBindings: { '5432/tcp': [{ HostPort: '55432' }] } }, {}]
  process.stdout.write(ids.includes(there) ? JSON.stringify(fields) + '\\n' : '\\n')
  console.error('Error response from daemon: No such container: ' + gone)
  process.exitCode = 1
}`,
  )
  const look = (env: NodeJS.ProcessEnv) =>
    dockerHands({
      isHere: () => true,
      docker: (args, ms) => said(process.execPath, [script, ...args], { ms, env: { ...process.env, ...env } }),
    }).containers()
  expect(await look({})).toMatchObject([{ id: ID, name: 'shop-db', ports: [55432] }])
  // The only one there was: then there is none, which is not the same as a Docker that says nothing.
  expect(await look({ ALL_GONE: '1' })).toEqual([])
})

test('it finds a Docker that answers on a port to everyone', async () => {
  const listens = async (headers: Record<string, string>) => {
    const server = createHttpServer((_, answer) => answer.writeHead(200, headers).end('OK'))
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    onTestFinished(() => void server.close())
    return (server.address() as AddressInfo).port
  }
  const other = await listens({})
  const docker = await listens({ 'Api-Version': '1.51' })
  expect(await dockerHands({ ports: () => [other] }).openPort()).toBeNull()
  expect(await dockerHands({ ports: () => [other, docker] }).openPort()).toBe(docker)
})

test('it opens and closes the app itself, and nothing else runs', async () => {
  const { hands: some, ran } = hands()
  await some.open()
  expect(ran.map((line) => line.replace(/ -R=.* (?=\/)/, ' … '))).toEqual([
    expect.stringMatching(/codesign --verify --strict … \/Applications\/Docker\.app$/),
    expect.stringMatching(/[\\/]open -g -j \/Applications\/Docker\.app$/),
  ])
  ran.length = 0
  await some.close()
  expect(ran.at(-1)).toMatch(/\/docker-desktop desktop stop --timeout 60$/)
  await expect(hands({ files: [] }).hands.open()).rejects.toThrow('There is no app here that Vecdo opens for Docker')
})

test('why a container did not start is said without the command', async () => {
  const said =
    'Command failed: docker container start aaaa\nError response from daemon: Bind for 0.0.0.0:5432 failed: port is already allocated\nError: failed to start containers: aaaa'
  expect(reasonOf(new Error(said))).toBe('Bind for 0.0.0.0:5432 failed: port is already allocated')
  expect(reasonOf(new Error('Command failed: docker container start aaaa'))).toBe('Docker did not answer in time')
  const { hands: some } = hands({ answers: { 'container start': new Error(said) } })
  await expect(some.start(ID)).rejects.toThrow(/^Bind for 0\.0\.0\.0:5432 failed/)
})

test('a port answers only when somebody stays there, and not when only the proxy of Docker takes it', async () => {
  const listen = async (ends: boolean) => {
    const server = createServer((socket) => {
      socket.on('error', () => {})
      if (ends) socket.end()
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    onTestFinished(() => void server.close())
    return (server.address() as { port: number }).port
  }
  const [stays, ends] = [await listen(false), await listen(true)]
  const gone = createServer()
  await new Promise<void>((done) => gone.listen(0, '127.0.0.1', done))
  const { port: nobody } = gone.address() as { port: number }
  await new Promise((done) => gone.close(done))
  expect(await Promise.all([stays, ends, nobody].map(answersOn))).toEqual([true, false, false])
})

test('somebody uses Docker also with a command that no port shows, like a shell in a container or a build', async () => {
  const used = (programs: Running[] | null) => hands({ programs }).hands.used([])
  const app = [running(10, 1, BACKEND), running(11, 10, '/Applications/Docker.app/x/docker-agent')]
  expect(await used(app)).toBe(false)
  const commands = ['docker', '/usr/local/bin/docker', '/Users/me/.docker/cli-plugins/docker-buildx', 'docker-compose']
  for (const file of [...commands, 'com.docker.cli']) {
    expect(await used([...app, running(12, 1, file)]), file).toBe(true)
  }
  expect(await used(null)).toBeNull()
})

test('it reads on each system to which ports somebody is connected', () => {
  const ports = (out: string, system: NodeJS.Platform) => [...(connectedIn(out, system) ?? ['nobody knows'])]
  const mac = 'p10\nn*:5000\nn127.0.0.1:55432\nn127.0.0.1:61234->127.0.0.1:55432\nn[::1]:6379->[::1]:61000\n'
  expect(ports(mac, 'darwin').toSorted()).toEqual([55432, 61000, 61234, 6379])
  const windows =
    '\r\nAktive Verbindungen\r\n  TCP    0.0.0.0:135    0.0.0.0:0    ABHÖREN    900\r\n  TCP    127.0.0.1:55432    127.0.0.1:61234    HERGESTELLT    12\r\n  TCP    [::]:445    [::]:0    ABHÖREN    4\r\n'
  expect(ports(windows, 'win32').toSorted()).toEqual([55432, 61234])
  const linux =
    '  sl  local_address rem_address   st\n   0: 0100007F:D888 00000000:0000 0A 0\n   1: 0100007F:D888 0100007F:EF32 01 0\n'
  expect(ports(linux, 'linux').toSorted()).toEqual([55432, 61234])
  // Only what listens, and what says nothing at all.
  expect(ports('p10\nn*:5000\n', 'darwin')).toEqual([])
  for (const system of ['darwin', 'win32', 'linux'] as const) expect(connectedIn('', system)).toBeNull()
})

test('a low battery and short memory leave no room, and what nobody can tell holds nothing back', () => {
  const GB = 1024 ** 3
  const memory = (short: boolean | null, used: number | null = 8) => ({
    ...{ total: 16 * GB, used: used === null ? null : used * GB, swapped: null, short },
  })
  expect(roomOf(memory(false), { percent: 90, plugged: false })).toBe('free')
  expect(roomOf(memory(false), { percent: 15, plugged: false })).toBe('battery')
  expect(roomOf(memory(false), { percent: 15, plugged: true })).toBe('free')
  expect(roomOf(memory(true), null)).toBe('memory')
  // The system knows better than a number: macOS uses most of its memory all the time.
  expect(roomOf(memory(false, 15), null)).toBe('free')
  expect(roomOf(memory(null, 15), null)).toBe('memory')
  expect(roomOf(memory(null, 8), null)).toBe('free')
  expect(roomOf(memory(null, null), null)).toBe('free')
  expect(roomOf(null, null)).toBe('free')
})

test('the files of a project say which ports its services have, and nothing of a password leaves them', async () => {
  const root = temporaryFolder()
  mkdirSync(join(root, 'infra'))
  mkdirSync(join(root, 'node_modules', 'other'), { recursive: true })
  const compose = (port: string) => `services:\n  db:\n    image: x\n    ports:\n      - '${port}:5432'\n`
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a setting of compose, as such files have it
  writeFileSync(join(root, 'infra', 'docker-compose.yml'), compose('127.0.0.1:${DB_PORT:-55432}'))
  writeFileSync(join(root, 'compose.test.yaml'), compose('7000'))
  writeFileSync(join(root, 'node_modules', 'other', 'compose.yml'), compose('7001'))
  writeFileSync(
    join(root, '.env'),
    [
      'DATABASE_URL="postgresql://shop:55999@localhost:55433/shop"',
      'REDIS_URL=redis://localhost',
      'MONGO=mongodb://127.0.0.1/shop',
      // Its own server, and a database that is elsewhere.
      'APP_URL=http://localhost:3000',
      'REPLICA_URL=postgres://shop:x@db.example.com:5444/shop',
    ].join('\n'),
  )
  writeFileSync(join(root, '.env.example'), 'DATABASE_URL=postgres://localhost:1234/x')
  // The code of the project itself, whose port is of no service in whatever file it stands.
  const web = (what: string) => `services:\n  web:\n    ${what}\n    ports: ['3000:3000']\n`
  writeFileSync(join(root, 'compose.yaml'), web('build: .'))
  writeFileSync(join(root, 'compose.prod.yaml'), web('image: shop/web'))
  const { ports, compose: inDocker, code } = await serviceFiles(root)
  expect(ports.toSorted((a, b) => a - b)).toEqual([6379, 7000, 27017, 55432, 55433])
  expect([inDocker, code]).toEqual([true, ['web']])
  expect(await serviceFiles(join(root, 'nothing'))).toEqual({ ports: [], compose: false, code: [] })
  // A database that runs without Docker. The compose file of a package says nothing of the project.
  const other = temporaryFolder()
  mkdirSync(join(other, 'node_modules', 'other'), { recursive: true })
  writeFileSync(join(other, 'node_modules', 'other', 'compose.yml'), compose('7001'))
  writeFileSync(join(other, '.env'), 'REDIS_URL=redis://localhost')
  expect(await serviceFiles(other)).toEqual({ ports: [6379], compose: false, code: [] })
  // One of which only the image tells that it is of the project, by the name of its folder.
  const shop = join(temporaryFolder(), 'shop')
  mkdirSync(shop)
  const image = (name: string, port: number) => `  ${name}:\n    image: acme/${name}:2\n    ports: ['${port}:80']\n`
  writeFileSync(join(shop, 'compose.yaml'), `services:\n${image('shop-web', 3000)}${image('auth', 8081)}`)
  expect(await serviceFiles(shop)).toEqual({ ports: [8081], compose: true, code: ['shop-web'] })
  // A project of several repositories: each of them knows what is called like another one.
  const infra = join(temporaryFolder(), 'infra')
  mkdirSync(infra)
  writeFileSync(join(infra, 'compose.yaml'), `services:\n${image('shop-api', 4000)}${image('queue', 8082)}`)
  expect(await serviceFiles(shop, infra)).toEqual({
    ports: [8081, 8082],
    compose: true,
    code: ['shop-web', 'shop-api'],
  })
})
