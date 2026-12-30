/// <reference path="../src/main/test-build.d.ts" />
import type { InstallNow } from '@vecdo/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { UpdateStatus } from '../src/shared/updates.ts'

// When a restart of Vecdo begins: what the main process asks the engine, and how long it waits, without an Electron. The
// app of these tests runs from the image of a disk, so that its restart moves it to Applications, which is only counted.

const fake = vi.hoisted(() => ({
  /** What the engine says that goes on, `null` for one that does not answer. */
  engine: { running: 0 } as { running: number; installing?: unknown[] } | null,
  restarts: 0,
}))
vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    getVersion: () => '0.1.0',
    getPath: (name: string) => (name === 'exe' ? '/Volumes/Vecdo/Vecdo.app/Contents/MacOS/Vecdo' : '/nowhere'),
    moveToApplicationsFolder: () => {
      fake.restarts++
      return false // it runs on, for the next test
    },
  },
  ...{ autoUpdater: {}, net: {}, powerMonitor: {} },
}))
vi.mock('electron-updater', () => ({ default: {} }))
vi.mock('@vecdo/client', () => ({
  EngineClient: {
    connect: async () => {
      if (!fake.engine) throw new Error('ECONNREFUSED')
      return { request: async () => fake.engine, close: () => {} }
    },
  },
}))
vi.mock('@vecdo/engine/launch', () => ({
  readInfo: () => ({ url: 'ws://127.0.0.1:1', token: '' }),
  stopEngine: async () => {},
}))
vi.mock('../src/main/device.ts', () => ({ ownSigner: () => undefined }))

const { onUpdateStatus, restartForUpdate, startUpdates } = await import('../src/main/updates.ts')

const update = (what: InstallNow['what']): InstallNow => ({ what, update: true })
let status: UpdateStatus | null = null
let stop = () => {}
/** The engine is asked again. */
const later = () => vi.advanceTimersByTimeAsync(5_000)

beforeEach(async () => {
  vi.useFakeTimers()
  vi.stubGlobal('__VECDO_TEST_FEED__', '')
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
  Object.assign(fake, { engine: { running: 0 }, restarts: 0 })
  stop = onUpdateStatus((now) => {
    status = now
  })
  await startUpdates()
  expect(status?.state).toEqual({ kind: 'elsewhere' })
})
afterEach(() => {
  stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

test('a restart that waits for the tasks waits for an update of a CLI too, which often begins when the last one ends', async () => {
  fake.engine = { running: 2 }
  expect(await restartForUpdate('ask')).toBe(2)
  expect(await restartForUpdate('idle')).toBe(2)
  expect(status).toMatchObject({ waitingFor: 2, installing: [] })
  // The update had waited for these tasks.
  fake.engine = { running: 0, installing: [update('codex')] }
  await later()
  expect(status).toMatchObject({ waitingFor: 0, installing: [update('codex')] })
  await later()
  expect(fake.restarts).toBe(0)
  fake.engine = { running: 0 }
  await later()
  expect(fake.restarts).toBe(1)
  expect(status).toMatchObject({ waitingFor: null })
  await later()
  expect(fake.restarts).toBe(1)
})

test('it waits for an update alone, until the user restarts now', async () => {
  fake.engine = { running: 0, installing: [update('claude'), { what: 'git', update: false }] }
  await restartForUpdate('idle')
  expect(status).toMatchObject({ waitingFor: 0, installing: [update('claude'), { what: 'git', update: false }] })
  await later()
  expect(fake.restarts).toBe(0)
  await restartForUpdate('now')
  expect(fake.restarts).toBe(1)
  // It waits no more.
  fake.engine = { running: 0 }
  await later()
  expect(fake.restarts).toBe(1)
})

test('what the window asked about before does not hold a restart back, nor does an engine that is gone', async () => {
  fake.engine = { running: 0, installing: [update('codex')] }
  expect(await restartForUpdate('ask')).toBe(0)
  expect(fake.restarts).toBe(1)
  await restartForUpdate('idle')
  expect(status).toMatchObject({ waitingFor: 0 })
  fake.engine = null
  await later()
  expect(fake.restarts).toBe(2)
})
