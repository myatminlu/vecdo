import { execFileSync } from 'node:child_process'
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { notCommitted } from '../src/not-committed.ts'
import { temporaryFolder, temporaryRepository } from './helpers.ts'

// What the engine takes as not committed (not-committed.ts). That it never goes into a submodule is in no-links.test.ts.

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'protocol.file.allow=always', '-C', cwd, ...args], { stdio: 'pipe', encoding: 'utf8' })
const told = async (folder: string, untracked?: 'all' | 'no') =>
  (await notCommitted(folder, untracked)).map(({ state, path, from }) => [state, path, ...(from ? [from] : [])])

test('each file with its state and its whole name, also the first one, and a renamed one with both', async () => {
  const shop = temporaryRepository()
  expect(await told(shop)).toEqual([])
  for (const name of ['ဈေး နှုန်း.md', 'z.md']) writeFileSync(join(shop, name), 'a file with some words in it\n')
  mkdirSync(join(shop, 'new'))
  for (const name of ['one', 'two']) writeFileSync(join(shop, 'new', name), '')
  git(shop, 'add', '*.md')
  git(shop, 'commit', '--quiet', '-m', 'Second')
  git(shop, 'mv', 'z.md', 'a b.md')
  writeFileSync(join(shop, 'README.md'), 'changed\n')
  rmSync(join(shop, 'ဈေး နှုန်း.md'))
  const changed = [
    [' M', 'README.md'],
    ['R ', 'a b.md', 'z.md'],
    [' D', 'ဈေး နှုန်း.md'],
  ]
  expect(await told(shop, 'no')).toEqual(changed)
  expect(await told(shop)).toEqual([...changed, ['??', 'new/']])
  expect(await told(shop, 'all')).toEqual([...changed, ['??', 'new/one'], ['??', 'new/two']])
  await expect(notCommitted(temporaryFolder())).rejects.toThrow('not a git repository')
})

test('a submodule that its repository wants git to say nothing of is told as git itself does it', async () => {
  const [shop, lib] = [temporaryRepository(), temporaryRepository()]
  git(shop, 'submodule', '--quiet', 'add', lib, 'my lib')
  git(shop, 'commit', '--quiet', '-m', 'With a submodule')
  const sub = join(shop, 'my lib')
  const next = () =>
    git(sub, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '--quiet', '--allow-empty', '-m', 'Next')
  const plain = () =>
    git(shop, 'status', '--porcelain', '-z')
      .split('\0')
      .filter(Boolean)
      .map((line) => [line.slice(0, 2), line.slice(3)])
  next()
  expect(await told(shop)).toEqual([[' M', 'my lib']])

  git(shop, 'config', '--file', '.gitmodules', 'submodule.my lib.ignore', 'all')
  git(shop, 'commit', '--quiet', '-m', 'Say nothing of it', '.gitmodules')
  expect(await told(shop)).toEqual([])
  expect(plain()).toEqual([])
  // One that a commit would take along is told, and nothing of it that comes after.
  git(shop, 'add', '--force', 'my lib')
  next()
  expect(await told(shop)).toEqual([['M ', 'my lib']])
  expect(plain()).toEqual([['M ', 'my lib']])
  git(shop, 'reset', '--quiet')
  renameSync(sub, join(shop, 'away'))
  expect(await told(shop, 'no')).toEqual([])
  renameSync(join(shop, 'away'), sub)
  // The settings of the repository count more than the file, both ways.
  git(shop, 'config', 'submodule.my lib.ignore', 'dirty')
  expect(await told(shop)).toEqual([[' M', 'my lib']])
  git(shop, 'config', 'submodule.my lib.ignore', 'all')
  git(shop, 'config', '--file', '.gitmodules', 'submodule.my lib.ignore', 'none')
  expect(await told(shop)).toEqual([[' M', '.gitmodules']])
  expect(plain()).toEqual([[' M', '.gitmodules']])
})

test('a file that is no submodule is told, whatever .gitmodules says of it', async () => {
  const shop = temporaryRepository()
  writeFileSync(join(shop, 'notes.md'), 'notes\n')
  const lines = ['README.md', 'notes.md'].map((name) => `[submodule "${name}"]\n\tpath = ${name}\n\tignore = all\n`)
  writeFileSync(join(shop, '.gitmodules'), lines.join(''))
  git(shop, 'add', '-A')
  git(shop, 'commit', '--quiet', '-m', 'Names files')
  writeFileSync(join(shop, 'README.md'), 'changed\n')
  rmSync(join(shop, 'notes.md'))
  expect(await told(shop)).toEqual([
    [' M', 'README.md'],
    [' D', 'notes.md'],
  ])
})
