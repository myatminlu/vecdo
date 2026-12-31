// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import type { FolderInside, FoundProject, GithubRepo, LookedFolder } from '@vecdo/protocol'
import { afterEach, expect, test } from 'vitest'
import {
  afterLook,
  type Chosen,
  forgetSetup,
  freeName,
  getsItsGit,
  hasPassword,
  keepSetup,
  likely,
  nameProblem,
  pageOf,
  pathOf,
  placeForNew,
  readSetup,
  repoRows,
  stepNow,
  typedAddress,
  whoWorks,
} from '../src/renderer/first-launch/steps.ts'

// The setup as steps, without its screens: what is kept while it is not finished, which folder is taken for what, and
// what the search makes of what somebody types or pastes there.

const HOME = '/Users/me'
afterEach(() => localStorage.clear())

const NEW: Chosen = {
  ...{ kind: 'new', id: 'one', parent: '/Users/me/Projects', name: 'my-first-project', git: false },
  author: { name: 'Aye Aye', email: 'ayeaye@example.com' },
}
const HERE: Chosen = {
  ...{ kind: 'here', id: 'two', path: '/Users/me/shop', name: 'shop', git: false, connects: true },
  author: null,
}
const CLONE: Chosen = {
  ...{ kind: 'clone', id: 'three', url: 'https://github.com/me/shop.git', parent: '/Users/me/Projects', name: 'shop' },
}

test('a setup that was closed half way comes back as it was, and is gone once it is finished', () => {
  expect(readSetup()).toBeNull()
  for (const chosen of [null, NEW, HERE, CLONE]) {
    keepSetup({ step: 'permission', chosen, way: 'ask' })
    expect(readSetup()).toEqual({ step: 'permission', chosen, way: 'ask' })
  }
  forgetSetup()
  expect(readSetup()).toBeNull()
})

test('what this version does not write itself is not taken from there, and the setup begins anew', () => {
  const kept = (text: string) => {
    localStorage.setItem('vecdo.setup', text)
    return readSetup()
  }
  const fresh = { step: 'account', chosen: null, way: null }
  // It was begun, so whoever opens the app is still in it.
  expect(kept('{')).toEqual(fresh)
  expect(kept('null')).toEqual(fresh)
  expect(kept(JSON.stringify({ step: 'pay', chosen: { kind: 'new' }, way: 'everything' }))).toEqual(fresh)
  for (const chosen of [NEW, HERE, CLONE])
    expect(kept(JSON.stringify({ step: 'permission', chosen: { ...chosen, id: undefined } }))?.chosen).toBeNull()
  expect(kept(JSON.stringify({ chosen: { ...NEW, git: 'yes', author: 'me' } }))?.chosen).toEqual({
    ...NEW,
    git: false,
    author: null,
  })
})

test('nobody comes to a later question without what the ones before it asked for', () => {
  expect(stepNow('permission', { account: true, chosen: true })).toBe('permission')
  expect(stepNow('permission', { account: true, chosen: false })).toBe('project')
  expect(stepNow('permission', { account: false, chosen: true })).toBe('account')
  expect(stepNow('project', { account: false, chosen: false })).toBe('account')
  expect(stepNow('project', { account: true, chosen: false })).toBe('project')
})

test('who works has the name that people know, while it is one', () => {
  expect(whoWorks(['claude'])).toEqual({ at: 'Claude', in: 'Claude' })
  expect(whoWorks(['codex', 'codex']).at).toBe('ChatGPT')
  expect(whoWorks(['antigravity']).at).toBe('Gemini')
  expect(whoWorks(['claude', 'codex'])).toEqual({ at: 'The AI', in: 'the AI' })
  expect(whoWorks([]).in).toBe('the AI')
})

test('what was chosen says where it is, whether it gets git, and on which screen it is put right', () => {
  expect([NEW, HERE, CLONE].map(pathOf)).toEqual([
    '/Users/me/Projects/my-first-project',
    '/Users/me/shop',
    '/Users/me/Projects/shop',
  ])
  expect([NEW, { ...NEW, git: true }, HERE, { ...HERE, connects: false }, CLONE].map(getsItsGit)).toEqual([
    ...[false, true, true, false, false],
  ])
  expect(pageOf(NEW)).toEqual({ is: 'folder' })
  expect(pageOf({ ...NEW, git: true })).toEqual({ is: 'new', parent: '/Users/me/Projects' })
  expect(pageOf(HERE)).toEqual({ is: 'no-git', look: { path: '/Users/me/shop', name: 'shop' } })
  expect(pageOf({ ...HERE, connects: false })).toEqual({ is: 'how' })
  expect(pageOf(CLONE)).toEqual({ is: 'repos' })
})

test('a new folder goes beside the last project, but never into a place for all kinds of things', () => {
  const used = (path: string, lastUsedAt: number) => ({ path, lastUsedAt })
  expect(placeForNew([], HOME)).toBe('/Users/me/Projects')
  expect(placeForNew([used('/Users/me/Code/old', 1), used('/Users/me/Work/shop', 2)], HOME)).toBe('/Users/me/Work')
  for (const path of [
    ...['/Users/me/Downloads/shop', '/Users/me/Desktop/a/shop', '/Users/me/Documents/shop', '/Users/me/.config/shop'],
    // Straight in the home folder, or outside of it.
    ...['/Users/me/shop', '/Volumes/disk/shop', '/tmp/shop'],
  ])
    expect(placeForNew([used(path, 3)], HOME), path).toBe('/Users/me/Projects')
  expect(placeForNew([used('C:\\Users\\me\\Code\\shop', 1)], 'C:\\Users\\me')).toBe('C:\\Users\\me\\Code')
  expect(placeForNew([used('C:\\Users\\me\\OneDrive - Work\\shop', 1)], 'C:\\Users\\me')).toBe(
    'C:\\Users\\me\\Projects',
  )
})

test('a name that no system can keep is told before anything is made', () => {
  for (const good of ['my-first-project', 'ပထမဆုံး', 'My page 2', 'console', 'a.b'])
    expect(nameProblem(good), good).toBeNull()
  for (const bad of [
    '',
    '  ',
    'a/b',
    'a\\b',
    'what?',
    '.hidden',
    'end.',
    'con',
    'NUL.txt',
    'a\u0007b',
    'x'.repeat(101),
  ])
    expect(nameProblem(bad), bad).toEqual(expect.any(String))
})

const inside = (name: string, more: Partial<FolderInside> = {}): FolderInside => ({
  ...{ path: `/Users/me/Downloads/${name}`, name, git: false, hasCode: false, changedAt: 0 },
  ...more,
})
const look = (more: Partial<LookedFolder> = {}): LookedFolder => ({
  ...{ path: '/Users/me/shop', name: 'shop', git: false, hasCode: true, empty: false, closed: null, holds: null },
  ...{ folders: [], more: 0 },
  ...more,
})

test('a proposed name is one that is free there', async () => {
  const there: Record<string, LookedFolder | null> = {
    '/p/taken': look({ empty: false }),
    '/p/taken-2': look({ empty: true, git: true }),
    '/p/taken-3': look({ empty: true }),
  }
  const client = {
    request: async (_: string, { path }: { path: string }) => there[path] ?? null,
  } as unknown as EngineClient
  expect(await freeName(client, '/p', 'free')).toBe('free')
  // An empty one is as good as a new one, but git clones into none.
  expect(await freeName(client, '/p', 'taken')).toBe('taken-3')
  expect(await freeName(client, '/p', 'taken', false)).toBe('taken-4')
  // An engine that does not answer keeps nobody here: Start says what is wrong.
  const silent = { request: async () => Promise.reject(new Error('gone')) } as unknown as EngineClient
  expect(await freeName(silent, '/p', 'taken')).toBe('taken')
})

test('a folder is taken as it is, or the one question comes that it needs', () => {
  const next = (folder: LookedFolder, git = false) => afterLook(folder, git)
  expect(next(look())).toMatchObject({ is: 'chosen', chosen: { kind: 'here', git: false, connects: false } })
  expect(next(look({ git: true }), true)).toMatchObject({ is: 'chosen', chosen: { git: true, connects: false } })
  expect(next(look(), true)).toMatchObject({ is: 'page', page: { is: 'no-git' } })
  // Downloads and a home folder show the folders in them, whatever they want.
  for (const holds of ['many', 'all'] as const)
    expect(next(look({ holds }))).toMatchObject({ is: 'page', page: { is: 'inside' } })
  expect(next(look({ closed: 'it is Vecdo’s own' }))).toEqual({
    is: 'closed',
    why: 'shop cannot be a project: it is Vecdo’s own. Choose another one.',
  })
})

test('of the folders in Downloads the newest one with code is ticked, never one with something else', () => {
  const [photos, page, repo] = [inside('photos'), inside('page', { hasCode: true }), inside('repo', { git: true })]
  expect(likely([photos, page, repo], false)).toBe(page)
  expect(likely([photos, page, repo], true)).toBe(repo)
  expect(likely([photos, page], true)).toBe(page)
  expect(likely([photos], false)).toBeNull()
})

test('an address is known as people paste it, and nothing else is taken for one', () => {
  for (const [words, url, name] of [
    ['https://github.com/me/shop', 'https://github.com/me/shop', 'shop'],
    [' https://github.com/me/shop.git ', 'https://github.com/me/shop.git', 'shop'],
    ['github.com/me/shop', 'https://github.com/me/shop', 'shop'],
    ['git@github.com:me/shop.git', 'git@github.com:me/shop.git', 'shop'],
    ['ssh://git@git.example.com:2222/team/shop.git', 'ssh://git@git.example.com:2222/team/shop.git', 'shop'],
    ['gitlab.com/group/sub/shop/', 'https://gitlab.com/group/sub/shop/', 'shop'],
    ['http://localhost:3000/me/shop', 'http://localhost:3000/me/shop', 'shop'],
    ['git.example.com/shop', 'https://git.example.com/shop', 'shop'],
  ])
    expect(typedAddress(words ?? ''), words).toMatchObject({ url, name })
  // A person or a team has no code to take, and words are words.
  for (const words of [
    'shop',
    'my shop',
    'github.com',
    'github.com/vercel',
    'https://github.com/vercel',
    'me/shop',
    '',
  ])
    expect(typedAddress(words), words).toBeNull()
})

test('an address with a password in it is not taken, because the setup keeps what is chosen', () => {
  const token = ['ghp', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('_')
  for (const words of [
    'https://me:secret@github.com/me/shop.git',
    `https://${token}@github.com/me/shop.git`,
    `https://x-access-token:${token}@github.com/me/shop`,
  ]) {
    expect(hasPassword(words)).toBe(true)
    expect(typedAddress(words)).toBeNull()
    expect(repoRows([], [], words)).toEqual([])
  }
  // The user of ssh is no password.
  expect(hasPassword('ssh://git@github.com/me/shop.git')).toBe(false)
  expect(hasPassword('git@github.com:me/shop.git')).toBe(false)
})

test('one search finds what is here and what is on GitHub, the last used first', () => {
  const found = (name: string, lastUsedAt: number): FoundProject => ({
    ...{ name, path: `/Users/me/Code/${name}`, worktrees: 0, families: ['claude'], chats: 1, lastUsedAt },
    projectId: null,
  })
  const repo = (name: string, pushedAt: number, isPrivate = false): GithubRepo => ({
    ...{ name, url: `https://github.com/${name}.git`, private: isPrivate, description: null, pushedAt },
  })
  const here = [found('shop-web', 30), found('blog', 10)]
  const there = [repo('me/shop-web', 40, true), repo('me/recipes', 20)]
  expect(repoRows(here, there, '').map(({ name, where }) => [name, where])).toEqual([
    ['me/shop-web', 'private'],
    ['shop-web', 'here'],
    ['me/recipes', 'github'],
    ['blog', 'here'],
  ])
  expect(repoRows(here, there, ' WEB shop').map(({ where }) => where)).toEqual(['private', 'here'])
  expect(repoRows(here, there, 'nothing')).toEqual([])
  // An address of one that GitHub said is that one, however it is written, and any other is itself.
  for (const words of ['github.com/me/recipes', 'git@github.com:me/recipes.git', 'https://GitHub.com/me/recipes/'])
    expect(repoRows(here, there, words), words).toMatchObject([{ name: 'me/recipes', where: 'github' }])
  expect(repoRows(here, there, 'https://gitlab.com/team/app.git')).toEqual([
    {
      ...{ key: 'https://gitlab.com/team/app.git', name: 'app', where: 'address', at: 0 },
      ...{ url: 'https://gitlab.com/team/app.git', title: 'gitlab.com' },
    },
  ])
})
