/// <reference path="../src/main/test-build.d.ts" />
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { WINDOWS_FEED } from '../src/shared/updates.ts'

// What Vecdo for Windows asks GitHub itself, beside electron-updater (update-requests.test.ts): without the cookies in
// which GitHub gives each installation a number. And what earlier versions kept of such numbers goes away.

const fake = vi.hoisted(() => ({
  userData: '',
  asked: [] as [string, RequestInit][],
  cleared: [] as unknown[],
  updater: null as unknown,
}))
vi.mock('electron', () => ({
  app: { isPackaged: true, getVersion: () => '0.2.0', getPath: () => fake.userData },
  net: {
    fetch: async (url: string, init: RequestInit) => {
      fake.asked.push([url, init])
      return new Response('version: 0.3.0\n')
    },
  },
  session: {
    defaultSession: {
      clearStorageData: async (what: unknown) => {
        fake.cleared.push(what)
        throw new Error('The cookies are in use')
      },
    },
  },
  ...{ autoUpdater: {}, powerMonitor: { on: () => {} } },
}))
vi.mock('electron-updater', () => ({
  default: {
    get autoUpdater() {
      return fake.updater
    },
  },
}))
vi.mock('@vecdo/client', () => ({ EngineClient: {} }))
vi.mock('@vecdo/engine/launch', () => ({ readInfo: () => null, stopEngine: async () => {} }))
vi.mock('../src/main/device.ts', () => ({ ownSigner: () => undefined }))

const { checkForUpdate, lookForUpdates, startUpdates, updateStatus } = await import('../src/main/updates.ts')

let updater: EventEmitter
beforeEach(() => {
  vi.stubGlobal('__VECDO_TEST_FEED__', '')
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  updater = Object.assign(new EventEmitter(), { checkForUpdates: async () => null })
  const userData = mkdtempSync(join(tmpdir(), 'vecdo-numbers-'))
  Object.assign(fake, { userData, updater, asked: [], cleared: [] })
})
afterEach(() => {
  lookForUpdates(false)
  rmSync(fake.userData, { recursive: true, force: true })
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

test('each look of its own at the feed keeps no cookie and sends none', async () => {
  await startUpdates()
  // An error of the updater: Vecdo asks whether there is a release for Windows at all.
  updater.emit('error', new Error('net::ERR_FAILED'))
  await vi.waitFor(() => expect(updateStatus()?.state.kind).toBe('failed'))
  // A version that waits for the restart: Vecdo asks whether there is a newer one.
  updater.emit('update-downloaded', { version: '0.3.0', downloadedFile: 'Vecdo-Setup-0.3.0.exe' })
  checkForUpdate()
  await vi.waitFor(() => expect(fake.asked).toHaveLength(2))
  expect(fake.asked.map(([url, { method }]) => [url, method])).toEqual([
    [WINDOWS_FEED, 'HEAD'],
    [WINDOWS_FEED, 'GET'],
  ])
  for (const [, { credentials, cache, headers }] of fake.asked)
    expect({ credentials, cache, headers }).toEqual({ credentials: 'omit', cache: 'no-store', headers: undefined })
})

test('the numbers that earlier versions kept go when Vecdo starts, and nothing else of the user does', async () => {
  for (const file of ['.updaterId', 'Preferences', '.updaterId.txt']) writeFileSync(join(fake.userData, file), 'x')
  await startUpdates()
  expect(readdirSync(fake.userData).sort()).toEqual(['.updaterId.txt', 'Preferences', 'updates.json'])
  expect(fake.cleared).toEqual([{ storages: ['cookies'] }])
  expect(updateStatus()?.state).toEqual({ kind: 'checking' })
})

test('updates start also where there is no such number, and where it cannot be removed', async () => {
  await startUpdates()
  expect(updateStatus()?.state).toEqual({ kind: 'checking' })
  // A folder in its place stays as it is.
  mkdirSync(join(fake.userData, '.updaterId'))
  await startUpdates()
  expect(readdirSync(fake.userData)).toContain('.updaterId')
  expect(updateStatus()?.state).toEqual({ kind: 'checking' })
})
