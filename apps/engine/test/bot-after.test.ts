import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { BotAfter, type Trouble, wrongWith } from '../src/bot-after.ts'
import type { CiCheck, Release } from '../src/github.ts'
import { type KnownPull, Store } from '../src/store.ts'
import { temporaryFolder } from './helpers.ts'

// What became of a merge and of a release: the engine looks there itself, only by reading, and tells a trouble once.

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const NOW = 1_000 * HOUR
const release = (tag: string, at: number, ...files: string[]): Release => ({
  ...{ tag, at, early: false },
  files: files.map((name) => ({ name, isUp: !name.endsWith('?') })),
})

function setup() {
  const store = new Store(join(temporaryFolder(), 'vecdo.db'))
  onTestFinished(() => store.close())
  const project = { id: randomUUID(), name: 'shop', path: '/tmp/shop', git: true, branch: 'main', computer: false }
  const projectId = store.addProject(project as never).id
  const id = randomUUID()
  const place = { id, projectId, name: 'Shop', branch: 'vecdo/shop', path: '/tmp/s', base: null, copy: false }
  store.addWorkspace({ ...place, leadChatId: null })
  const chatId = store.createChat({ id: randomUUID(), workspaceId: id, title: 'Shop' }).id
  const pull: KnownPull = {
    ...{ workspaceId: id, project: 'shop', number: 7, title: 'It', url: 'https://github.com/o/shop/pull/7' },
    ...{ state: 'merged', sha: 'a', at: NOW, since: NOW, base: 'main', branch: 'vecdo/shop', repo: 'o/shop' },
  }
  const github = {
    commit: 'c1c1c1c1c1',
    checks: [] as Pick<CiCheck, 'name' | 'state'>[],
    releases: [] as Release[],
    fails: false,
    asked: 0,
  }
  const answers = <T>(what: T) => {
    github.asked++
    return github.fails ? Promise.reject(new Error('No internet')) : Promise.resolve(what)
  }
  const told: Trouble[] = []
  const open = () =>
    new BotAfter({
      store,
      github: {
        commitOf: () => answers(github.commit),
        ci: () => answers(github.checks as never),
        releases: () => answers(github.releases),
      },
      tells: (trouble) => void told.push(trouble),
    })
  let after = open()
  return {
    ...{ store, github, told, chatId, pull },
    merged: (now: number, number = 7) => after.merged('o/shop', 'main', { number, chatId }, now),
    look: (now: number) => after.look([{ ...pull, at: now }], now),
    /** The engine starts again. */
    again: () => {
      after = open()
    },
  }
}

test('a main branch that broke after a merge is told once, and one that is fine never', async () => {
  const { github, told, merged, look, again, chatId, store } = setup()
  merged(NOW)
  github.checks = [{ name: 'test', state: 'running' }]
  await look(NOW + MINUTE)
  expect(told).toEqual([])
  // Another one goes in meanwhile: both are one look at how the branch is then.
  merged(NOW + 2 * MINUTE, 8)
  github.checks = [
    { name: 'test', state: 'failed' },
    { name: 'lint', state: 'pass' },
  ]
  again()
  await look(NOW + 5 * MINUTE)
  expect(told).toMatchObject([
    {
      ...{ kind: 'main.red', chatId, id: 'after:o/shop:c1c1c1c1c1' },
      what: 'o/shop: after #7, #8 went into main, its newest commit c1c1c1c1 has checks that failed: test',
    },
  ])
  for (let n = 6; n < 60; n++) await look(NOW + n * MINUTE)
  again()
  await look(NOW + 2 * HOUR)
  expect(told).toHaveLength(1)
  expect(store.getAfter().merges).toEqual([])
  merged(NOW + 3 * HOUR, 9)
  github.checks = [{ name: 'test', state: 'pass' }]
  await look(NOW + 3 * HOUR + MINUTE)
  expect(told).toHaveLength(1)
  expect(store.getAfter().merges).toEqual([])
})

test('a repository without checks, one that never ends and GitHub without an answer are let go of without a word', async () => {
  const { github, told, merged, look, store } = setup()
  merged(NOW)
  await look(NOW + 10 * MINUTE)
  expect(store.getAfter().merges).toHaveLength(1)
  await look(NOW + 31 * MINUTE)
  expect(store.getAfter().merges).toEqual([])
  merged(NOW + HOUR)
  github.fails = true
  await look(NOW + 2 * HOUR)
  expect(store.getAfter().merges).toHaveLength(1)
  await look(NOW + 8 * HOUR)
  expect(store.getAfter().merges).toEqual([])
  expect(told).toEqual([])
})

test('a release without one of its files, or with checks that failed, is told once, and an old one never', async () => {
  const { github, told, look, again } = setup()
  github.releases = [release('v0.1.8', NOW - 100 * HOUR, 'Vecdo-0.1.8.dmg', 'Vecdo-0.1.8.exe')]
  github.checks = [{ name: 'release', state: 'pass' }]
  await look(NOW)
  expect(told).toEqual([])
  // Its files take a while to come.
  github.releases.unshift(release('v0.1.9', NOW, 'Vecdo-0.1.9.dmg'))
  await look(NOW + 20 * MINUTE)
  expect(told).toEqual([])
  await look(NOW + 50 * MINUTE)
  expect(told).toMatchObject([
    { id: 'after:o/shop:release:v0.1.9', kind: 'release.red', what: expect.stringContaining('without Vecdo-*.exe') },
  ])
  again()
  for (let n = 2; n < 30; n++) await look(NOW + n * HOUR)
  expect(told).toHaveLength(1)
  // One that is well is told to nobody.
  github.releases.unshift(release('v0.1.10', NOW + 40 * HOUR, 'Vecdo-0.1.10.dmg', 'Vecdo-0.1.10.exe'))
  await look(NOW + 42 * HOUR)
  await look(NOW + 43 * HOUR)
  expect(told).toHaveLength(1)
  github.releases.unshift(release('v0.1.11', NOW + 50 * HOUR, 'Vecdo-0.1.11.dmg', 'Vecdo-0.1.11.exe'))
  github.checks = [{ name: 'release', state: 'failed' }]
  await look(NOW + 52 * HOUR)
  await look(NOW + 53 * HOUR)
  expect(told.slice(1)).toMatchObject([{ what: 'o/shop: the release v0.1.11 is out, but its checks failed: release' }])
})

test('what is wrong with the files of a release is said by their names without the version', () => {
  const before = release('v1.0', 0, 'App-1.0.dmg', 'App-1.0.exe', 'latest.yml')
  expect(wrongWith(release('v1.1', 0, 'App-1.1.dmg', 'App-1.1.exe', 'latest.yml'), before)).toEqual([])
  expect(wrongWith(release('v1.1', 0, 'App-1.1.dmg?', 'latest.yml'), before)).toEqual([
    expect.stringContaining('not there to the end'),
    expect.stringContaining('App-*.exe'),
  ])
  expect(wrongWith(release('v1.1', 0), undefined)).toEqual([])
})
