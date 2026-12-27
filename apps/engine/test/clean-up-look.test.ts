import { execFileSync } from 'node:child_process'
import { chmodSync, linkSync, mkdirSync, realpathSync, statfsSync, statSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import {
  freesOf,
  hasDisk,
  hasForeign,
  linuxMountsIn,
  macMountsIn,
  mounted,
  runsNow,
  usersOf,
} from '../src/clean-up-look.ts'
import type { Programs } from '../src/computer-look.ts'
import type { SeenContainer } from '../src/local-look.ts'
import { container, write } from './clean-up-setup.ts'
import { temporaryFolder } from './helpers.ts'
import { pretendEyes, program } from './pretend-computer.ts'

// What the engine asks the disk and the system before a folder goes with the card that cleans up (clean-up-look.ts).
// What it asks git is tried with real tasks, in clean-up-keeps.test.ts.

const KB = 1024
const isMac = process.platform === 'darwin'
// ext4 and the one in memory. On others, like that of a container, Vecdo does not say what gets free.
const says = isMac || (process.platform === 'linux' && [0xef53, 0x01021994].includes(statfsSync(tmpdir()).type))
/** What a file takes on the disk, which is a bit more than what is in it. */
const onDisk = (path: string) => statSync(path).blocks * 512

test.runIf(says)('only what nothing else has gets free: of a file with several names all of them must go', async () => {
  const folder = join(temporaryFolder(), 'task')
  const outside = temporaryFolder()
  write(join(folder, 'src', 'a b\n"c".ts'), Buffer.alloc(100 * KB, 1))
  const own = onDisk(join(folder, 'src', 'a b\n"c".ts'))
  expect(own).toBeGreaterThanOrEqual(100 * KB)
  expect(await freesOf(folder)).toBe(own)

  // As pnpm links a package out of its store: gone from here it is still there.
  write(join(outside, 'store.js'), Buffer.alloc(500 * KB, 2))
  mkdirSync(join(folder, 'node_modules'))
  linkSync(join(outside, 'store.js'), join(folder, 'node_modules', 'store.js'))
  expect(await freesOf(folder)).toBe(own)
  // With both of its names in the folder it is free, and counts once.
  write(join(folder, 'node_modules', 'one.js'), Buffer.alloc(200 * KB, 3))
  linkSync(join(folder, 'node_modules', 'one.js'), join(folder, 'node_modules', 'two.js'))
  const both = own + onDisk(join(folder, 'node_modules', 'one.js'))
  expect(await freesOf(folder)).toBe(both)

  // A link says nothing of what it leads to, neither in the folder nor in its place.
  symlinkSync(outside, join(folder, 'out'), 'junction')
  symlinkSync(folder, `${folder}-link`, 'junction')
  expect(await freesOf(folder)).toBe(both)
  expect(await freesOf(`${folder}-link`)).toBeNull()
  expect(await freesOf(join(folder, 'nothing'))).toBeNull()
  // Nothing in it is an answer, and not that nobody knows.
  mkdirSync(join(folder, 'empty'))
  expect(await freesOf(join(folder, 'empty'))).toBe(0)
})

test.runIf(isMac)(
  'a copy that shares what is in it with another file frees nothing, which du does not say',
  async () => {
    const folder = temporaryFolder()
    write(join(folder, 'store', 'large.bin'), Buffer.alloc(2_000 * KB, 1))
    mkdirSync(join(folder, 'task'))
    execFileSync('/bin/cp', ['-c', join(folder, 'store', 'large.bin'), join(folder, 'task', 'large.bin')])
    const du =
      Number(
        execFileSync('/usr/bin/du', ['-sk', join(folder, 'task')])
          .toString()
          .split('\t')[0],
      ) * KB
    expect(du).toBeGreaterThanOrEqual(2_000 * KB)
    expect(await freesOf(join(folder, 'task'))).toBeLessThan(100 * KB)
  },
)

test.runIf(!says)('where the system does not say what gets free, nothing is said', async () => {
  expect(await freesOf(temporaryFolder())).toBeNull()
})

test('the folders of other disks are read as the system says them', async () => {
  expect(
    macMountsIn(
      [
        '/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)',
        'map auto_home on /System/Volumes/Data/home (autofs, automounted, nobrowse)',
        '/dev/disk4s1 on /Volumes/My (old) Disk (apfs, local, nodev)',
        '//me@nas/all on /old on /Users/me/work/shop/data (smbfs, nodev, nosuid)',
      ].join('\n'),
    ),
  ).toEqual([
    '/',
    '/System/Volumes/Data/home',
    // By the name that the folders of the user have.
    '/home',
    '/Volumes/My (old) Disk',
    // Nobody can tell which of the two it is, so both count.
    '/old on /Users/me/work/shop/data',
    '/Users/me/work/shop/data',
  ])
  expect(
    linuxMountsIn(
      [
        '22 1 8:1 / / rw,relatime shared:1 - ext4 /dev/sda1 rw',
        '98 22 0:45 / /home/me/My\\040Disk rw,nosuid shared:50 - fuse.sshfs me@server:/ rw',
      ].join('\n'),
    ),
  ).toEqual(['/', '/home/me/My Disk'])
  if (process.platform !== 'win32') expect(await mounted()).toContain('/')
})

test('what runs is asked twice, and Docker only where that wakes nothing', async () => {
  const docker = program(900, 1, '/usr/bin/dockerd', { own: false })
  const node = program(50, 1, '/usr/local/bin/node', { folder: '/work/shop' })
  /** Answers in this order, and the last one again and again. */
  const eyes = (...answers: (Programs | null)[]) => {
    let asked = 0
    const programs = async () => answers[Math.min(asked++, answers.length - 1)] as Programs | null
    return { ...pretendEyes({ system: 'linux', programs }), asked: () => asked }
  }
  const seen = (all: Programs['all'], placed = true) => ({ at: 1, all, placed })
  const none = { dockerOutside: () => 'none' as const }
  let looked = 0
  const containers = (...answers: (SeenContainer[] | null)[]) => {
    looked = 0
    return async () => answers[Math.min(looked++, answers.length - 1)] as SeenContainer[] | null
  }

  const two = [container({ name: 'runs' }), container({ name: 'ended', running: false })]
  expect(await runsNow(eyes(seen([docker, node])), containers(two), none)).toMatchObject({
    programs: [docker, node],
    containers: [two[0]],
  })
  // Without the server of Docker nothing is asked: it would start.
  expect(await runsNow(eyes(seen([node])), containers(two), none)).toMatchObject({ programs: [node], containers: [] })
  expect(looked).toBe(0)
  // Podman has no server that anybody could ask, and is not taken for no containers.
  const podman = seen([program(901, 1, '/usr/bin/conmon'), node])
  expect(await runsNow(eyes(podman), containers(two), none)).toMatchObject({
    containers: null,
    unseen: expect.stringContaining('something that is not Docker'),
  })
  expect(looked).toBe(0)
  // A virtual machine on a computer without Docker says nothing of containers. With Docker, only Docker can.
  const machine = {
    ...eyes(seen([program(902, 1, '/usr/local/bin/qemu-system-x86_64'), node])),
    system: 'macos' as const,
  }
  expect(await runsNow(machine, containers(null), { hasDocker: () => false })).toMatchObject({ containers: [] })
  expect(looked).toBe(0)
  expect(await runsNow(machine, containers(null), { hasDocker: () => true })).toMatchObject({
    containers: null,
    unseen: 'Docker did not say which containers use its folder',
  })
  // The first time the computer was too busy to say it, or did not say in which folders.
  const late = eyes(null, seen([node]))
  expect(await runsNow(late, containers(two), none)).toMatchObject({ programs: [node] })
  expect(late.asked()).toBe(2)
  expect(await runsNow(eyes(seen([node], false), seen([node])), containers(two), none)).toMatchObject({
    programs: [node],
  })
  expect(await runsNow(eyes(seen([docker])), containers(null, []), none)).toMatchObject({ containers: [] })
  // Nobody knows.
  expect(await runsNow(eyes(null), containers(two), none)).toBeNull()
  expect(await runsNow(eyes(seen([node], false)), containers(two), none)).toBeNull()
  expect(await runsNow(eyes(seen([docker])), containers(null), none)).toMatchObject({
    programs: [docker],
    containers: null,
  })
})

test('Docker is asked where it can run unseen, and where nobody can say whether it runs that is said', async () => {
  const node = program(50, 1, '/usr/local/bin/node', { folder: '/work/shop' })
  const eyes = (system: 'windows' | 'linux', ...all: Programs['all']) =>
    pretendEyes({ system, programs: async () => ({ at: 1, all, placed: true }) })
  let asked = 0
  const docker = async () => {
    asked++
    return [container({ name: 'runs' })]
  }
  const found = { containers: [{ name: 'runs' }] }
  // On Windows its server runs in a machine that says nothing of itself, as a program of Windows sees it. Also where
  // nothing finds the program `docker`, because Docker Desktop itself is seen, by its name without ".exe".
  const desktop = [program(60, 1, '/com.docker.backend'), program(61, 1, '/vmmemWSL')]
  const notFound = { hasDocker: () => false }
  expect(await runsNow(eyes('windows', node, ...desktop), docker, notFound)).toMatchObject(found)
  expect(await runsNow(eyes('windows', node, ...desktop), async () => null, notFound)).toMatchObject({
    ...{ containers: null, unseen: 'Docker did not say which containers use its folder' },
  })
  // On Linux beside Windows, or in a container that was given the socket, it runs outside of what can be seen.
  expect(await runsNow(eyes('linux', node), docker, { dockerOutside: () => 'asks' })).toMatchObject(found)
  expect(asked).toBe(2)
  // And where a program sees only its own, nobody knows.
  expect(await runsNow(eyes('linux', node), docker, { dockerOutside: () => 'unseen' })).toMatchObject({
    ...{ containers: null, unseen: expect.stringContaining('Vecdo cannot see whether one uses its folder') },
  })
  expect(asked).toBe(2)
})

test.skipIf(process.platform === 'win32')(
  'folders of somebody else in a folder are found, and not its own',
  async () => {
    const folder = temporaryFolder()
    write(join(folder, 'node_modules', 'a.js'), 'a\n')
    const own = statSync(folder).uid
    expect(await hasForeign(folder, own)).toBe(false)
    // As if somebody else asked: all of them are of another user then.
    expect(await hasForeign(folder, own + 1)).toBe(true)
    expect(await hasForeign(join(folder, 'nothing'), own + 1)).toBeNull()
    // One of the user's own that is closed hides nobody's: only a look into it would fail.
    const closed = join(folder, 'node_modules', 'closed')
    mkdirSync(closed)
    chmodSync(closed, 0o000)
    onTestFinished(() => chmodSync(closed, 0o755))
    expect(await hasForeign(folder, own)).toBe(false)
  },
)

test('whether another disk is in a folder is told by the names alone, also of one that is not there', () => {
  const folder = temporaryFolder()
  expect(hasDisk(folder, ['/', join(folder, '..')])).toBe(false)
  expect(hasDisk(folder, ['/', `${folder}-disk`])).toBe(false)
  expect(hasDisk(folder, ['/', join(folder, 'data', 'never there')])).toBe(true)
  // By the name that the system has for it, like /private/var for /var.
  expect(hasDisk(folder, [join(realpathSync(folder), 'data')])).toBe(true)
})

test('only git of the engine itself counts for nothing, with what it starts, and also in a ring of programs', () => {
  const folder = temporaryFolder()
  const task = { id: 'a', folders: [folder], shells: [70] }
  const users = (...programs: Programs['all']) => usersOf({ programs, containers: [] }, task, 10)
  const at = { folder: join(folder, 'src') }
  const engine = program(10, 1, '/usr/local/bin/node')
  expect(
    users(
      engine,
      program(11, 10, '/usr/bin/git', at),
      program(12, 11, '/usr/libexec/git-core/git-remote-https', at),
      program(13, 12, '/bin/sh', at),
    ),
  ).toEqual([])
  // A check of the engine works in it, and so does what an agent left behind.
  expect(users(engine, program(20, 10, '/bin/sh', at), program(21, 20, '/usr/local/bin/pnpm', at))).toEqual([
    'sh',
    'pnpm',
  ])
  expect(users(program(30, 1, '/usr/local/bin/vite', at))).toEqual(['vite'])
  // The shell of its terminal, and what still runs in that.
  expect(users(engine, program(70, 10, '/bin/zsh', at))).toEqual([])
  expect(users(engine, program(70, 10, '/bin/zsh', at), program(71, 70, '/usr/bin/top', at))).toEqual(['top'])
  // The system names a program as parent that has ended, whose number another one has now.
  expect(users(program(40, 41, '/usr/bin/a', at), program(41, 40, '/usr/bin/b', at))).toEqual(['a', 'b'])
})
