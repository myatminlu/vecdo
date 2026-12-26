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
  expect(variables.HTTPS_PROXY).toBe('http://127.0.0.1:1')
  // A repository that keeps the packages of Yarn in itself goes on doing so.
  expect(Object.keys(variables)).toContain('YARN_GLOBAL_FOLDER')
  expect(Object.keys(variables)).not.toContain('YARN_CACHE_FOLDER')
  const without = networkEnvironment({ proxy: '127.0.0.1:1', bin: null }, 'vecdo-windows.exe', {})
  expect(Object.keys(without)).not.toContain('npm_config_cache')
})

test('pnpm keeps what it knows of the packages there too, by the name that each of its versions reads', () => {
  const root = join(temporaryFolder(), 'caches')
  const task = temporaryFolder()
  const folder = cachesOf(root, task) as string
  const kept = join(folder, 'pnpm-cache')
  // Of the name for pnpm 10 and before, npm says each time that it does not know it.
  expect(cachesIn(folder)).toMatchObject({ pnpm_config_cache_dir: kept })
  expect(cachesIn(folder)).not.toHaveProperty('npm_config_cache_dir')
  writeFileSync(join(task, 'pnpm-lock.yaml'), '')
  expect(cachesIn(folder)).toMatchObject({ pnpm_config_cache_dir: kept, npm_config_cache_dir: kept })
})
