import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { CardRefused } from '../src/cards/kind.ts'
import { linkFolder } from '../src/platform.ts'
import {
  closedPlace,
  folderAt,
  lookAtFolder,
  onDisk,
  type Places,
  placesOf,
  shownServer,
} from '../src/project-folder.ts'
import { Store } from '../src/store.ts'
import { temporaryFolder, temporaryRepository } from './helpers.ts'

// What a folder is that a card adds as a project (project-folder.ts). The home folder here is one in a temporary folder.

const [onMac, onLinux, onUnix] = [
  test.runIf(process.platform === 'darwin'),
  test.runIf(process.platform === 'linux'),
  test.skipIf(process.platform === 'win32'),
]
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe', encoding: 'utf8' }).trim()

function setup() {
  const root = realpathSync.native(temporaryFolder())
  const folder = (...names: string[]) => {
    const path = join(root, ...names)
    mkdirSync(path, { recursive: true })
    return path
  }
  const [home, data] = [folder('home'), folder('home', 'vecdo')]
  const store = new Store(join(data, 'data.db'))
  onTestFinished(() => store.close())
  const places: Places = {
    ...{ home, data },
    inside: [{ path: join(root, 'system') }, { path: join(home, 'Library'), but: [join(home, 'Library', 'Clouds')] }],
    itself: [join(home, 'Documents')],
  }
  const look = (path: string) => lookAtFolder(path, { store, places })
  return { root, home, data, store, folder, look, places }
}

test('it says what is there: the repository that a folder is in, with its git, and no sign-in', async () => {
  const { folder, look, store } = setup()
  const shop = temporaryRepository(folder('home', 'Projects', 'KP ကံဇာတာ (1)'))
  git(shop, 'remote', 'add', 'origin', 'https://me:s3cret-Pass@example.com/me/shop.git')
  const found = await look(shop)
  expect(found).toEqual({
    ...{ path: shop, folder: folderAt(shop), name: basename(shop), git: 'repository' },
    servers: ['https://example.com/me/shop.git'],
  })
  // A folder in a repository is one for the repository, as in the app.
  expect(await look(folder('home', 'Projects', basename(shop), 'src'))).toEqual(found)
  expect(await look(folder('home', 'notes'))).toMatchObject({ name: 'notes', git: 'none', servers: [] })
  const empty = folder('home', 'empty')
  git(empty, 'init', '--quiet')
  expect(await look(empty)).toMatchObject({ git: 'empty', servers: [] })
  const file = join(empty, 'file')
  writeFileSync(file, '')
  await expect(look(file)).rejects.toThrow('it is none')

  // What is a project already, whatever its capitals or its links.
  const add = (path: string, name: string) =>
    store.addProject({ id: randomUUID(), name, path, git: true, branch: 'main' })
  const { id } = add(shop, 'Shop')
  await expect(look(join(shop, 'src'))).rejects.toThrow('This is the project “Shop” already.')
  store.hideProject(id, true)
  await expect(look(shop)).rejects.toThrow('already, hidden from the sidebar')
  await expect(look(folder('home', 'Projects'))).rejects.toThrow('other projects are in it')
})

test('every server that it fetches from or pushes to is told, its own first, and none without a name is left out', async () => {
  const { folder, look } = setup()
  const shop = temporaryRepository(folder('home', 'shop'))
  git(shop, 'remote', 'add', 'fork', 'git@github.com:someone/shop.git')
  git(shop, 'remote', 'add', 'origin', 'git@github.com:me/shop.git')
  git(shop, 'remote', 'set-url', '--push', 'origin', 'https://token@example.com/other.git')
  git(shop, 'config', 'branch.main.remote', 'https://me:pass@example.com/branch.git')
  git(shop, 'config', 'branch.main.pushRemote', 'fork')
  git(shop, 'config', 'remote.pushDefault', 'https://example.com/default.git?token=1')
  expect((await look(shop)).servers).toEqual([
    'git@github.com:me/shop.git',
    'git@github.com:someone/shop.git',
    'https://example.com/other.git',
    'https://example.com/branch.git',
    'https://example.com/default.git',
  ])
  for (let n = 0; n < 40; n++) git(shop, 'config', `branch.b${n}.remote`, `https://example.com/${n}.git`)
  await expect(look(shop)).rejects.toThrow('more servers than a card shows')
})

test('the address of a server is shown without who signs in there', () => {
  expect(shownServer('https://token@github.com/me/a.git')).toBe('https://github.com/me/a.git')
  expect(shownServer('https://a:b@x.com/a.git?token=1#2')).toBe('https://x.com/a.git')
  expect(shownServer('git@github.com:me/a.git')).toBe('git@github.com:me/a.git')
  expect(shownServer('ssh://git@github.com/me/a.git')).toBe('ssh://git@github.com/me/a.git')
  expect(shownServer('gcrypt::https://token@x.com/a.git')).toBe('gcrypt::https://x.com/a.git')
  // What looks like a password there and is none.
  for (const address of [
    'ssh://git@example.com:2222/team/a.git',
    'git@ssh.dev.azure.com:v3/team/My%20Project/a',
    'https://example.com:8443/team/a.git',
    'ssh://git@[2001:db8::1]:2222/team/a.git',
    'server.example.com:team/a.git',
  ])
    expect(shownServer(address), address).toBe(address)
  const key = `ghp_${'a1B2'.repeat(9)}`
  for (const address of [
    `git@github.com:me/${key}.git`,
    `https://github.com/${key}/a.git`,
    `me:${key}@github.com:a.git`,
  ])
    expect(shownServer(address), address).not.toContain('a1B2')
})

test('no home folder is added, nor what is of the system, of Vecdo, of an account or of keys', async () => {
  const { root, home, data, store, folder, look } = setup()
  store.addAccount({ id: randomUUID(), family: 'echo', label: 'Me', home: folder('logins', 'me') })
  for (const [path, why] of [
    [home, 'home folder'],
    [root, 'home folder'],
    [data, 'belongs to Vecdo'],
    [folder('home', 'vecdo', 'workspaces', 'x'), 'belongs to Vecdo'],
    [folder('logins', 'me', 'projects'), 'account'],
    [folder('logins'), 'account'],
    [folder('home', 'keys', '.ssh'), 'passwords or keys'],
    [folder('home', '.config', 'tool'), 'settings and keys'],
    [folder('system', 'lib'), 'the system'],
    [folder('home', 'Library', 'Caches'), 'the system'],
    [folder('home', 'Shop.app', 'Contents'), 'part of an app'],
    [folder('home', 'Documents'), 'many things'],
  ] as const) {
    const refused = look(path)
    await expect(refused, path).rejects.toThrow(why)
    await expect(refused, path).rejects.toBeInstanceOf(CardRefused)
    // Neither is a repository there, which the app itself would take.
    if (path !== root && path !== data) {
      git(path, 'init', '--quiet')
      await expect(look(path), path).rejects.toThrow(why)
      rmSync(join(path, '.git'), { recursive: true, force: true })
    }
  }
  expect((await look(folder('home', 'Documents', 'work'))).name).toBe('work')
  expect((await look(folder('home', 'Library', 'Clouds', 'work'))).name).toBe('work')
  // A site can be called like an app.
  expect((await look(folder('home', 'site.app', 'src'))).name).toBe('src')
})

test('a repository around the folder counts as itself: one that is the home folder is no project', async () => {
  const { home, folder, look } = setup()
  const [notes, work] = [folder('home', 'notes'), folder('home', 'Documents', 'work')]
  git(folder('home', 'Documents'), 'init', '--quiet')
  await expect(look(work)).rejects.toThrow(
    'the repository that it is in is no project: this is a folder for many things',
  )
  git(home, 'init', '--quiet')
  await expect(look(notes)).rejects.toThrow('the repository that it is in is no project: this is the home folder')
})

test('the real places of this computer close the system and temporary folders, and leave the work of the user', () => {
  const { store } = setup()
  const places = placesOf(join(homedir(), 'vecdo'))
  // Nothing has to be there: only the way to it is looked at.
  const reason = (...names: string[]) => closedPlace(join(...names), places, store)
  const system = process.platform === 'win32' ? (process.env.SystemRoot ?? '') : '/usr'
  for (const path of [homedir(), system, join(system, 'x'), realpathSync(temporaryFolder())])
    expect(reason(path), path).not.toBeNull()
  expect(reason(homedir(), '.config', 'shop')).not.toBeNull()
  for (const way of [['shop'], ['Projects', 'shop'], ['Documents', 'Dev', 'shop'], ['Desktop', 'shop']])
    expect(reason(homedir(), ...way), join(...way)).toBeNull()
})

onMac('on a Mac, work in other places of the disk and in iCloud can be a project, and an app cannot', () => {
  const { store, home, folder } = setup()
  const real = (...names: string[]) => closedPlace(join(...names), placesOf(join(homedir(), 'vecdo')), store)
  expect(real('/Applications', 'MAMP', 'htdocs', 'shop')).toBeNull()
  expect(real('/Users', 'Shared', 'shop')).toBeNull()
  expect(real('/Volumes', 'Disk', 'shop')).toBeNull()
  expect(real('/Applications', 'Shop.app')).not.toBeNull()
  expect(real('/Library', 'shop')).not.toBeNull()
  for (const place of ['/Applications', '/Users', '/Volumes']) expect(real(place), place).not.toBeNull()
  // With a home folder of its own, because not every Mac has iCloud. Its temporary folder is no place of the system here.
  const { inside, ...rest } = placesOf(join(home, 'vecdo'), home)
  const places = { ...rest, inside: inside.filter(({ path }) => path.startsWith(home)) }
  const cloud = folder('home', 'Library', 'Mobile Documents', 'com~apple~CloudDocs', 'shop')
  expect(closedPlace(cloud, places, store)).toBeNull()
  expect(closedPlace(join(cloud, '..'), places, store)).toContain('many things')
  expect(closedPlace(folder('home', 'Library', 'shop'), places, store)).toContain('the system')
})

onLinux('on Linux, work in /srv, /opt, /var/www and on other disks can be a project', () => {
  const { store } = setup()
  const reason = (path: string) => closedPlace(path, placesOf(join(homedir(), 'vecdo')), store)
  for (const path of ['/srv/shop', '/opt/shop', '/mnt/disk/shop', '/media/me/disk/shop'])
    expect(reason(path)).toBeNull()
  for (const path of ['/var/lib/shop', '/etc/shop', '/usr/share/shop', '/proc/1', '/srv', '/opt'])
    expect(reason(path), path).not.toBeNull()
  if (existsSync('/var/www')) {
    expect(reason('/var/www/shop')).toBeNull()
    expect(reason('/var/www')).not.toBeNull()
  }
})

onMac('a path has the capitals of the disk, also for a folder without git', async () => {
  const { root, folder, look } = setup()
  const notes = folder('home', 'Notes')
  const small = join(root, 'home', 'notes')
  // A disk can also tell them apart.
  if (!existsSync(small)) return
  expect(onDisk(small)).toBe(notes)
  expect((await look(onDisk(small) ?? '')).path).toBe(notes)
})

test('a repository whose own settings Vecdo does not know gets no card, and looking at it starts nothing', async () => {
  const { root, folder, look } = setup()
  const shop = temporaryRepository(folder('home', 'shop'))
  const marker = join(root, 'ran')
  const run = `node -e "require('fs').writeFileSync('${marker.replaceAll('\\', '/')}','')"`
  writeFileSync(join(shop, '.gitattributes'), '* filter=bad diff=bad\n')
  // As long as before, so that git has to run the filter to see whether it changed.
  writeFileSync(join(shop, 'README.md'), 'Test #\n')
  git(shop, 'config', 'filter.bad.clean', run)
  git(shop, 'status', '--porcelain')
  expect(existsSync(marker)).toBe(true)
  rmSync(marker)
  git(shop, 'config', '--unset', 'filter.bad.clean')
  writeFileSync(join(shop, 'more'), `[filter "bad"]\n\tclean = "${run.replaceAll('"', '\\"')}"\n`)
  const refused = 'its own git settings have something that Vecdo does not know as harmless'
  for (const [key, value] of [
    ['filter.bad.clean', run],
    ['filter.bad.process', run],
    ['core.fsmonitor', run],
    ['core.sshCommand', run],
    ['credential.helper', `!${run}`],
    ['core.alternateRefsCommand', run],
    ['gc.recentObjectsHook', run],
    ['hook.bad.command', run],
    ['include.path', join(shop, 'more')],
    ['includeIf.onbranch:other.path', join(shop, 'more')],
  ] as const) {
    git(shop, 'config', key, value)
    await expect(look(shop), key).rejects.toThrow(refused)
    git(shop, 'config', '--unset', key)
  }
  // Those of one worktree count too.
  git(shop, 'config', 'extensions.worktreeConfig', 'true')
  git(shop, 'config', '--worktree', 'filter.bad.clean', run)
  await expect(look(shop)).rejects.toThrow(refused)
  git(shop, 'config', '--worktree', '--unset', 'filter.bad.clean')
  git(shop, 'config', 'core.hooksPath', '.husky')
  expect((await look(shop)).git).toBe('repository')
  // Settings that name another folder as the files of the repository.
  git(shop, 'config', 'core.worktree', folder('home', 'elsewhere'))
  await expect(look(shop)).rejects.toThrow('its git settings lead to another folder')
  git(shop, 'config', '--unset', 'core.worktree')
  await expect(look(join(shop, '.git'))).rejects.toThrow('git does not take it')
  expect(existsSync(marker)).toBe(false)
})

const UNKNOWN = 'its own git settings have something that Vecdo does not know as harmless'
const KNOWN = 'git@github.com:me/shop.git'

/** A repository whose server is known. Each look at one starts git several times, which takes long on a busy computer. */
function withServer() {
  const { folder, look } = setup()
  const shop = temporaryRepository(folder('home', 'shop'))
  git(shop, 'remote', 'add', 'origin', KNOWN)
  return { shop, look }
}

// Git and ssh go to elsewhere.example with each of these, or start another program for it.
const slashes = '/'.repeat(300)
test.each([
  [
    'the server of the repository',
    [
      ['remote.origin.url', 'ssh://elsewhere.example%2Fx@github.com/me/shop.git'],
      ['remote.origin.url', 'git@github.com#@elsewhere.example:me/shop.git'],
      ['remote.origin.url', 'ssh://github.com#.elsewhere.example/me/shop.git'],
      ['remote.origin.url', `git@github.com:me/shop.git${slashes}@[elsewhere.example]:x`],
      ['remote.origin.url', 'ssh://github.com/me/shop.git%40%5Belsewhere.example%5D/x'],
    ],
  ],
  [
    'the server of the repository, in other ways',
    [
      ['remote.origin.url', 'ssh://github.com%40elsewhere.example/me/shop.git'],
      ['remote.origin.url', 'ssh://git@github.com:22@elsewhere.example/me/shop.git'],
      ['remote.origin.url', 'git@[2001:db8::1]:me/shop.git@[elsewhere.example]:x'],
      ['remote.origin.url', 'hg://elsewhere.example/shop'],
      ['remote.origin.url', 'git@elsewhere.example:me/shop\u2028.git'],
    ],
  ],
  [
    'what a branch or a push goes to',
    [
      ['remote.origin.pushurl', 'git://github.com/me/shop.git?@[elsewhere.example]/x'],
      ['branch.main.remote', 'ssh://elsewhere.example%2Fx@github.com/me/shop.git'],
      ['branch.main.remote', 'hg::x'],
      ['remote.pushDefault', 'github.com#@elsewhere.example:me/shop.git'],
      ['remote.origin.partialCloneFilter', 'blob:none\nx'],
    ],
  ],
])('an address that goes elsewhere than it seems gets no card: %s', async (_, settings) => {
  const { shop, look } = withServer()
  for (const [key = '', address = ''] of settings) {
    git(shop, 'config', key, address)
    await expect(look(shop), `${key} ${address}`).rejects.toThrow(UNKNOWN)
    git(shop, 'config', '--unset', key)
    git(shop, 'config', 'remote.origin.url', KNOWN)
  }
})

test('the card tells each address as it is, but not who signs in', async () => {
  const { shop, look } = withServer()
  for (const [address, told] of [
    ['https://me%40example.com:token@example.com/shop.git?key=1', 'https://example.com/shop.git'],
    ['/srv/C#/shop.git', '/srv/C#/shop.git'],
    ['git@ssh.dev.azure.com:v3/me/My%20Project/shop', 'git@ssh.dev.azure.com:v3/me/My%20Project/shop'],
    ['ssh://git@[2001:db8::1]:2222/~me/shop@2.git', 'ssh://git@[2001:db8::1]:2222/~me/shop@2.git'],
    ['me@server:shop', 'me@server:shop'],
  ] as const) {
    git(shop, 'config', 'remote.origin.url', address)
    expect((await look(shop)).servers, address).toEqual([told])
  }
})

test('a server is told or refused, never left out, also one that git lists in another way or not at all', async () => {
  const { shop, look } = withServer()
  // One that has no address of its own: git takes its name for it, and lists only that.
  git(shop, 'config', 'remote.git@elsewhere.example:x.fetch', '+refs/heads/*:refs/remotes/x/*')
  expect((await look(shop)).servers).toContain('git@elsewhere.example:x')
  git(shop, 'config', '--remove-section', 'remote.git@elsewhere.example:x')
  // More than git can tell at once. Nothing of it is left out in silence.
  const lines = Array.from(
    { length: 7_000 },
    (_, n) => `[remote "r${n}"]\n\turl = https://example.com/${'a'.repeat(60)}\n`,
  )
  const settings = readFileSync(join(shop, '.git', 'config'), 'utf8')
  writeFileSync(join(shop, '.git', 'config'), `${settings}${lines.join('')}`)
  await expect(look(shop)).rejects.toThrow(UNKNOWN)
  writeFileSync(join(shop, '.git', 'config'), settings)

  // As git did it long ago: it still goes there, and lists them nowhere.
  git(shop, 'remote', 'remove', 'origin')
  for (const [name, text] of [
    ['remotes', 'URL: git://elsewhere.example/shop.git\n'],
    ['branches', 'git://elsewhere.example/shop.git\n'],
  ] as const) {
    const old = join(shop, '.git', name)
    mkdirSync(old, { recursive: true })
    expect((await look(shop)).servers).toEqual([])
    writeFileSync(join(old, 'origin'), text)
    expect(git(shop, 'remote', 'get-url', 'origin').trim()).toBe('git://elsewhere.example/shop.git')
    await expect(look(shop), name).rejects.toThrow(UNKNOWN)
    rmSync(join(old, 'origin'))
  }
  expect((await look(shop)).servers).toEqual([])
})

onUnix('a path with letters that nobody sees, or that turn the others around, gets no card', async () => {
  const { folder, look } = setup()
  for (const name of ['a\u202Egnp.exe', 'a\nb', 'a\u2066b', 'a\u00adb'])
    await expect(look(folder('home', name)), JSON.stringify(name)).rejects.toThrow('letters that cannot be shown')
  expect((await look(folder('home', 'မြန်မာ 👨‍👩‍👧'))).name).toBe('မြန်မာ 👨‍👩‍👧')
})

test('a link leads to the folder itself, whose place counts', async () => {
  const { home, data, folder, look } = setup()
  const shop = folder('home', 'shop')
  linkFolder(shop, join(home, 'link'))
  expect(onDisk(join(home, 'link'))).toBe(shop)
  linkFolder(data, join(home, 'other'))
  await expect(look(onDisk(join(home, 'other')) ?? '')).rejects.toThrow('belongs to Vecdo')
  expect(onDisk(join(home, 'gone'))).toBeNull()
  if (process.platform === 'win32') return
  symlinkSync(join(home, 'loop'), join(home, 'loop'))
  expect(onDisk(join(home, 'loop'))).toBeNull()
})
