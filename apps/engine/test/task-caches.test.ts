import { existsSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { networkEnvironment } from '../src/guard.ts'
import { cachesIn, cachesOf, sweepCaches } from '../src/task-caches.ts'
import { temporaryFolder } from './helpers.ts'

test('each task has a folder of its own for what npm and the like download, which goes with the task', async () => {
  const root = join(temporaryFolder(), 'caches')
  const [first, second] = [temporaryFolder(), temporaryFolder()]
  const mine = cachesOf(root, first) as string
  expect(cachesOf(root, first)).toBe(mine)
  const other = cachesOf(root, second) as string
  expect(other).not.toBe(mine)
  mkdirSync(join(mine, 'npm'))
  writeFileSync(join(mine, 'npm', 'package'), 'x')
  await sweepCaches(root)
  expect([mine, other].map((folder) => existsSync(folder))).toEqual([true, true])
  rmSync(first, { recursive: true })
  await sweepCaches(root)
  expect([mine, other].map((folder) => existsSync(folder))).toEqual([false, true])
  expect(readdirSync(root)).toHaveLength(2)
})

test('a link in the place of the caches of a task is never opened for it', () => {
  const root = join(temporaryFolder(), 'caches')
  const [task, elsewhere] = [temporaryFolder(), temporaryFolder()]
  const folder = cachesOf(root, task) as string
  rmSync(folder, { recursive: true })
  symlinkSync(elsewhere, folder, 'junction')
  expect(cachesOf(root, task)).toBeNull()
})

test('the tools hear of the folder by their own variables, in the guard of Windows alone', () => {
  const more = cachesIn(join('data', 'caches', 'one'))
  const variables = networkEnvironment({ proxy: '127.0.0.1:1', bin: null, more }, 'vecdo-windows.exe', {})
  expect(variables.npm_config_cache).toBe(join('data', 'caches', 'one', 'npm'))
  // Where pnpm renames files, which Windows refuses in the AppData of the guard.
  expect(variables.pnpm_config_cache_dir).toBe(join('data', 'caches', 'one', 'pnpm-cache'))
  expect(variables.HTTPS_PROXY).toBe('http://127.0.0.1:1')
  // A repository that keeps the packages of Yarn in itself goes on doing so.
  expect(Object.keys(variables)).toContain('YARN_GLOBAL_FOLDER')
  expect(Object.keys(variables)).not.toContain('YARN_CACHE_FOLDER')
  const without = networkEnvironment({ proxy: '127.0.0.1:1', bin: null }, 'vecdo-windows.exe', {})
  expect(Object.keys(without)).not.toContain('npm_config_cache')
})
