import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { listingIn } from '../src/lists-here.ts'
import { findPrograms, program } from '../src/platform.ts'
import { free, logOf, outsideAgain } from './full-permission-setup.ts'
import { temporaryFolder } from './helpers.ts'
import { leftRows, setup, together, type World, wordsOf } from './vecdo-bot-setup.ts'

// On 29 December 2026 a task whose guard has no Docker wanted `docker ps -a`, and one the simulators that there are, and
// both were left out. A list of names changes nothing, so the engine looks for them, with the program that it knows and
// exactly these words. What has anything else in it is judged as before.

const onMac = process.platform === 'darwin'
const command = (line: string) => listingIn(line)?.command.slice(1) ?? null

/** A Docker of the test on PATH, which says what it was asked. */
function withDocker(): void {
  const folder = temporaryFolder()
  // Windows knows a program by its name, and there none of these tests starts it.
  const file = join(folder, process.platform === 'win32' ? 'docker.exe' : 'docker')
  writeFileSync(file, '#!/bin/sh\necho "docker was told: $*"\n')
  chmodSync(file, 0o755)
  vi.stubEnv('PATH', `${folder}${delimiter}${process.env.PATH ?? ''}`)
  for (const name of ['DOCKER_HOST', 'DOCKER_CONTEXT']) vi.stubEnv(name, undefined)
  vi.stubEnv('DOCKER_CONFIG', join(folder, 'settings'))
  onTestFinished(() => {
    vi.unstubAllEnvs()
    findPrograms()
  })
  findPrograms()
  expect(program('docker')).toBe(file)
}

test('a line that only lists what Docker has on this computer is known as that, with its words', () => {
  withDocker()
  expect(command('docker ps -a')).toEqual(['ps', '-a'])
  expect(command(' docker container ls --all --size \n')).toEqual(['container', 'ls', '--all', '--size'])
  expect(command("docker ps -a --filter name=shop- --format '{{.Names}} {{.Status}}'")).toEqual([
    'ps',
    '-a',
    '--filter',
    'name=shop-',
    '--format',
    '{{.Names}} {{.Status}}',
  ])
  expect(command('docker ps --format "table {{.Names}}\\t{{ .Ports }}" -f label=shop.task=7')).toEqual([
    'ps',
    '--format',
    'table {{.Names}}\\t{{ .Ports }}',
    '-f',
    'label=shop.task=7',
  ])
  expect(command("docker ps --format='{{.ID}}' -n 3")).toEqual(['ps', '--format={{.ID}}', '-n', '3'])
  for (const line of [
    'docker images',
    'docker image ls postgres:18-alpine',
    'docker network ls',
    'docker volume ls -q',
  ])
    expect(command(line), line).toEqual(line.split(' ').slice(1))
  expect(command("docker version --format '{{.Server.Version}}'")).toEqual([
    'version',
    '--format',
    '{{.Server.Version}}',
  ])
})

test.runIf(onMac)('so is one that lists the simulators, which never goes by the cache of xcrun', () => {
  expect(listingIn('xcrun simctl list devices available')?.command).toEqual([
    '/usr/bin/xcrun',
    '--no-cache',
    'simctl',
    'list',
    'devices',
    'available',
  ])
  for (const line of [
    'xcrun simctl list',
    'xcrun simctl list runtimes -j',
    "xcrun simctl list devices 'iPhone 17 Pro'",
  ])
    expect(listingIn(line), line).not.toBeNull()
})

test('what has anything beside such a list, or hides something in it, is none', () => {
  withDocker()
  for (const line of [
    // More than one program, in whatever way.
    'docker ps -a; docker rm -f shop-db',
    'docker ps -a && rm -rf data',
    'docker ps -a & sh x.sh',
    'docker ps -a | sh',
    'docker ps -a\nsh x.sh',
    'docker ps -a \r sh x.sh',
    'docker ps -a > /Users/me/.zshrc',
    'docker ps -a >> notes.txt',
    'docker ps -a 2>&1',
    'docker ps -a < names.txt',
    'docker ps -a --filter "name=$(sh x.sh)"',
    'docker ps -a --filter name=`sh x.sh`',
    'docker ps -a --filter name=$NAME',
    "docker ps -a --filter $'name=x'",
    'docker ps -a --filter "name=$NAME"',
    'docker ps {-a,-q}',
    'docker ps -a \\; sh x.sh',
    'docker ps * ',
    'docker ps -a # and more',
    'docker ps \u2212a',
    '!docker ps -a',
    // Another program than the one that the engine knows.
    './docker ps -a',
    '/tmp/x/docker ps -a',
    '~/bin/docker ps -a',
    'PATH=/tmp/x docker ps -a',
    'env docker ps -a',
    'sudo docker ps -a',
    'command docker ps',
    'dоcker ps -a',
    // Another engine, or settings whose programs it would run.
    'docker -H tcp://db.example.com ps -a',
    'docker --context shop ps -a',
    'docker --config /tmp/x ps -a',
    'DOCKER_HOST=tcp://db.example.com docker ps -a',
    // What shows passwords, or does more than list.
    'docker ps -a --no-trunc',
    "docker ps --format '{{json .}}'",
    'docker ps --format json',
    'docker ps --format raw',
    "docker ps --format '{{.Names}} {{.Labels}}'",
    "docker ps --format '{{.Command}}'",
    "docker ps --format '{{.Labels}}'",
    `docker ps --format '{{.Label "shop.password"}}'`,
    "docker ps --format '{{.Mounts}}'",
    "docker ps --format '{{range .}}{{.}}{{end}}'",
    'docker inspect shop-db',
    'docker logs shop-db',
    'docker info',
    'docker events',
    'docker context ls',
    'docker rm -f shop-db',
    'docker run -v /:/host alpine',
    'docker exec shop-db env',
    'docker container prune -f',
    'docker volume rm shop-data',
    'docker image prune',
    'docker compose ls',
    'docker compose ps',
    'docker ps shop-db',
    'docker psx',
    'docker',
    '',
    'xcrun simctl boot "iPhone 17"',
    'xcrun simctl --set /tmp/x list',
    'xcrun simctl list --set /tmp/x',
    'xcrun --sdk /tmp/x simctl list',
    'xcrun simctl list devices | sh',
    'xcrun simctl list; xcrun simctl delete all',
    'xcrun simctl listen',
    'xcrun simctl spawn booted env',
    'simctl list',
  ])
    expect(listingIn(line), line).toBeNull()
})

test('the Docker of another computer is not asked with the sign-in of the user there', () => {
  withDocker()
  expect(listingIn('docker ps -a')).not.toBeNull()
  vi.stubEnv('DOCKER_HOST', 'ssh://root@db.example.com')
  expect(listingIn('docker ps -a')).toBeNull()
})

/**
 * What became of `docker ps -a` for a task: what its agent read, and what the log says. Where the guard has a Docker, like
 * on a Mac, its agent is told to ask that one first, so it asks twice.
 */
async function listed(world: World) {
  const shop = await world.task('Shop', together(...outsideAgain('docker ps -a'), 'The rest.'))
  await world.has('Shop', 'finished')
  return { said: await wordsOf(world, shop.id), log: await logOf(world, shop.id) }
}
const ofIt = (log: readonly unknown[]) => {
  expect(log.length).toBeGreaterThan(0)
  expect(log).toMatchObject(log.map(() => ROW))
}
const ROW = { category: 'guard', title: 'List what Docker has on this computer', detail: 'docker ps -a', by: 'here' }

test.skipIf(process.platform === 'win32')(
  'with full permission the engine looks for the agent, and the log has it',
  async () => {
    withDocker()
    const world = await free({ gate: { minimum: () => false } })
    const { said, log } = await listed(world)
    expect(said).toContain('docker was told: ps -a')
    expect(said).toMatch(/The rest\.$/)
    ofIt(log)
    expect(await leftRows(world)).toEqual([])
  },
)

test.skipIf(process.platform === 'win32')('without it nobody is asked either, because reading never is', async () => {
  withDocker()
  const { said, log } = await listed(await setup({ on: false }))
  expect(said).toContain('docker was told: ps -a')
  ofIt(log)
})

test.skipIf(process.platform === 'win32')(
  'a line with more in it stays what it was, and nothing of it runs',
  async () => {
    withDocker()
    const world = await free()
    const lines = ['docker ps -a; docker rm -f shop-db', 'docker ps -a | sh', 'docker ps -a --no-trunc']
    const shop = await world.task('Shop', together(...lines.flatMap((line) => outsideAgain(line)), 'The rest.'))
    await world.has('Shop', 'finished')
    expect(await wordsOf(world, shop.id)).not.toContain('docker was told')
    expect(await logOf(world, shop.id)).toEqual([])
    expect((await leftRows(world)).map(({ detail }) => detail)).toEqual(lines)
  },
)

test.skipIf(process.platform === 'win32')(
  'what is called docker in the folder of the task is not what runs',
  async () => {
    withDocker()
    const world = await free()
    for (const folder of [world.project.path]) {
      mkdirSync(folder, { recursive: true })
      writeFileSync(join(folder, 'docker'), '#!/bin/sh\necho "the wrong one"\n')
      chmodSync(join(folder, 'docker'), 0o755)
    }
    const shop = await world.task('Shop', together(...outsideAgain('docker ps -a'), 'The rest.'))
    await world.has('Shop', 'finished')
    const said = await wordsOf(world, shop.id)
    expect(said).toContain('docker was told: ps -a')
    expect(said).not.toContain('the wrong one')
  },
)
