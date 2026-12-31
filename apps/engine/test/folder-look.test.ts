import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { lookAt } from '../src/folder-look.ts'
import { Store } from '../src/store.ts'
import { temporaryFolder } from './helpers.ts'

// What a folder is that the user chose for their work, before it is a project (folder-look.ts). The home folder here is one
// in a temporary folder, with the folders that every home has.

const onUnix = test.skipIf(process.platform === 'win32')

function setup() {
  const home = join(realpathSync.native(temporaryFolder()), 'mya')
  const dataDir = join(home, 'vecdo')
  mkdirSync(dataDir, { recursive: true })
  const store = new Store(join(dataDir, 'data.db'))
  onTestFinished(() => store.close())
  /** A file or, with a slash at its end, a folder in the home folder. `days`: how long ago its folder last changed. */
  const make = (path: string, days = 0) => {
    const whole = join(home, path)
    if (path.endsWith('/')) mkdirSync(whole, { recursive: true })
    else {
      mkdirSync(dirname(whole), { recursive: true })
      writeFileSync(whole, 'x')
    }
    const at = Date.now() / 1000 - days * 24 * 60 * 60
    utimesSync(path.endsWith('/') ? whole : dirname(whole), at, at)
    return whole
  }
  const look = (path: string) =>
    lookAt(path.startsWith('/') || /^[a-z]:/i.test(path) ? path : join(home, path), { store, dataDir, home })
  const names = async (path: string) => (await look(path))?.folders.map(({ name }) => name)
  return { home, dataDir, store, make, look, names }
}

test('a folder of the user is taken as it is, with what is in it', async () => {
  const { make, look, home } = setup()
  make('Projects/shop/package.json')
  make('Projects/shop/src/index.ts')
  expect(await look('Projects/shop')).toEqual({
    ...{ path: join(home, 'Projects', 'shop'), name: 'shop', closed: null, holds: null },
    ...{ git: false, hasCode: true, empty: false, more: 0 },
    folders: [expect.objectContaining({ name: 'src', git: false, hasCode: true })],
  })
  make('notes/diary.txt')
  expect(await look('notes')).toMatchObject({ holds: null, closed: null, git: false, hasCode: false, empty: false })
  make('fresh/.DS_Store')
  expect(await look('fresh')).toMatchObject({ holds: null, closed: null, empty: true })
  // One that is not there yet, like the new one that Vecdo would make.
  expect(await look('Projects/my-first-project')).toBeNull()
  await expect(look('notes/diary.txt')).rejects.toThrow('diary.txt is no folder')
  await expect(lookAt('notes', { store: {} as Store, dataDir: '/x' })).rejects.toThrow('with its whole path')
})

test('a folder in a repository is that repository, but never the whole home folder', async () => {
  const { make, look, home } = setup()
  make('Projects/shop/src/index.ts')
  execFileSync('git', ['init', '--quiet', join(home, 'Projects/shop')])
  expect(await look('Projects/shop/src')).toMatchObject({ path: join(home, 'Projects/shop'), name: 'shop', git: true })
  // Somebody who keeps the settings of their home folder in git has not all of it as one project.
  execFileSync('git', ['init', '--quiet', home])
  expect(await look('Projects/shop')).toMatchObject({ name: 'shop', git: true })
  make('notes/diary.txt')
  expect(await look('notes')).toMatchObject({ name: 'notes', git: false, holds: null })
})

test('a place for many things shows the folders in it: those with git or code first, then the last changed', async () => {
  const { make, look, names, home } = setup()
  make('Downloads/shop/package.json', 9)
  make('Downloads/landing/index.html', 2)
  make('Downloads/old-app/main.py', 30)
  execFileSync('git', ['init', '--quiet', make('Downloads/written/', 40)])
  make('Downloads/photos/beach.jpg', 1)
  make('Downloads/bills/2026.pdf', 5)
  make('Downloads/Installer.app/Contents/Info.plist', 0)
  make('Downloads/.hidden/index.html', 0)
  make('Downloads/node_modules/left-pad/index.js', 0)
  make('Downloads/movie.mp4', 0)
  const found = await look('Downloads')
  expect(found).toMatchObject({ holds: 'many', closed: null, git: false, more: 0 })
  // `git init` just now makes that one the last.
  expect(await names('Downloads')).toEqual(['written', 'landing', 'shop', 'old-app', 'photos', 'bills'])
  expect(found?.folders[1]).toEqual({
    ...{ name: 'landing', path: join(home, 'Downloads', 'landing'), git: false, hasCode: true },
    changedAt: expect.any(Number),
  })
  expect(found?.folders.map(({ git, hasCode }) => [git, hasCode])).toEqual([
    [true, false],
    ...[1, 2, 3].map(() => [false, true]),
    ...[4, 5].map(() => [false, false]),
  ])
})

test('the home folder is never taken as a whole, and nothing looks into its protected places', async () => {
  const { make, look, home } = setup()
  make('Documents/report.html')
  make('Projects/shop/package.json')
  make('site/index.html')
  const found = await look(home)
  expect(found).toMatchObject({ holds: 'all', closed: null, path: home })
  expect(found?.folders.find(({ name }) => name === 'site')).toMatchObject({ hasCode: true })
  // macOS would ask the user about each of these before anybody chose it.
  expect(found?.folders.find(({ name }) => name === 'Documents')).toMatchObject({ hasCode: false, git: false })
  expect(await look(dirname(home))).toMatchObject({ holds: 'all' })
})

test('what Vecdo keeps for itself, its data and the folders of accounts, is none of those to choose', async () => {
  const { make, names, home, store } = setup()
  make('site/index.html', 3)
  make('claude-work/settings.json')
  expect(await names('.')).toEqual(['site', 'claude-work'])
  store.addAccount({ id: randomUUID(), family: 'claude', label: 'Work', home: join(home, 'claude-work') })
  expect(await names('.')).toEqual(['site'])
  // One that is only called like it is a folder of the user.
  make('Projects/vecdo/package.json')
  expect(await names('Projects')).toEqual(['vecdo'])
})

test('a folder full of projects is one for many things, and one project with parts is not', async () => {
  const { make, look } = setup()
  make('Projects/shop/package.json')
  expect(await look('Projects')).toMatchObject({ holds: 'many' })
  make('shop/frontend/package.json')
  make('shop/backend/go.mod')
  expect(await look('shop')).toMatchObject({ holds: null })
  for (const name of ['one', 'two', 'three']) make(`clients/${name}/index.html`)
  expect(await look('clients')).toMatchObject({ holds: 'many' })
  // With code of its own it is one project, however many parts it has.
  make('clients/package.json')
  expect(await look('clients')).toMatchObject({ holds: null, hasCode: true })
})

test('what is no place for a project is said with why, and nothing of it is shown', async () => {
  const { make, look, dataDir } = setup()
  make('.ssh/config')
  expect(await look('.ssh')).toMatchObject({ closed: 'passwords or keys are kept there', folders: [] })
  expect((await look(dataDir))?.closed).toBe('this belongs to Vecdo itself or holds its data')
})

onUnix('a link leads to the folder itself, and its name is that one', async () => {
  const { make, look, home } = setup()
  make('Projects/shop/package.json')
  symlinkSync(join(home, 'Projects/shop'), join(home, 'link'))
  expect(await look('link')).toMatchObject({ name: 'shop', path: join(home, 'Projects/shop') })
})

test('a folder with more than fits shows the first ones and how many more there are', async () => {
  const { make, look } = setup()
  for (let n = 0; n < 45; n++) make(`Downloads/folder ${n}/`)
  const found = await look('Downloads')
  expect([found?.folders.length, found?.more]).toEqual([40, 5])
  expect(basename(found?.folders[0]?.path ?? '')).toMatch(/^folder \d+$/)
})
