import type { InstallNow } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { agoText, pageVersion, restartQuestion, updateCard, updateRow } from '../src/renderer/shell/update-plan.ts'
import { canScheduleAuto, createUpdateMachine, type Updater, type UpdaterEvent } from '../src/shared/update-machine.ts'
import {
  deltaName,
  feedName,
  feedOf,
  feedUrl,
  isMacArch,
  isNewer,
  isReleaseVersion,
  notInstalledOf,
  releasePage,
  type UpdateStatus,
  versionInFeed,
  versionInName,
  zipName,
} from '../src/shared/updates.ts'

const sha = (digit: string) => digit.repeat(64)
const base = 'https://github.com/myatminlu/vecdo/releases/download/v0.2.0'

test('the app reads the feed of the newest release for its kind of Mac, and the files are named by version', () => {
  expect(feedName('arm64')).toBe('RELEASES-darwin-arm64.json')
  expect(feedUrl('x64')).toBe('https://github.com/myatminlu/vecdo/releases/latest/download/RELEASES-darwin-x64.json')
  expect(zipName('0.2.0', 'arm64')).toBe('Vecdo-0.2.0-arm64-mac.zip')
  expect(deltaName('0.1.0', '0.2.0', 'x64')).toBe('Vecdo-0.1.0-to-0.2.0-x64.delta')
  expect(releasePage('0.2.0')).toBe('https://github.com/myatminlu/vecdo/releases/tag/v0.2.0')
  expect([isMacArch('arm64'), isMacArch('x64'), isMacArch('ia32')]).toEqual([true, true, false])
})

test('the feed offers one release in the format of Squirrel.Mac, with the delta from the version before', () => {
  const date = new Date('2026-12-10T08:00:00Z')
  const zip = { url: `${base}/Vecdo-0.2.0-arm64-mac.zip`, sha256: sha('a'), size: 209_313_202 }
  const delta = { from: '0.1.0', url: `${base}/Vecdo-0.1.0-to-0.2.0-arm64.delta`, sha256: sha('b'), size: 4_200_000 }
  expect(feedOf({ version: '0.2.0', date, zip, delta })).toEqual({
    currentRelease: '0.2.0',
    releases: [
      {
        version: '0.2.0',
        updateTo: {
          version: '0.2.0',
          name: 'Vecdo 0.2.0',
          pub_date: '2026-12-10T08:00:00.000Z',
          ...zip,
          delta: { from_version: '0.1.0', url: delta.url, sha256: sha('b'), size: 4_200_000 },
        },
      },
    ],
  })
  // The first release has no version before it, so every Mac downloads the whole app.
  expect(feedOf({ version: '0.1.0', date, zip }).releases[0]?.updateTo).not.toHaveProperty('delta')
})

test('a feed that Squirrel.Mac would read in another way, or would ignore in part, is not made', () => {
  const date = new Date()
  const zip = { url: `${base}/Vecdo-0.2.0-arm64-mac.zip`, sha256: sha('a'), size: 10 }
  expect(isReleaseVersion('0.2.0')).toBe(true)
  for (const version of ['0.2', 'v0.2.0', '0.2.0-beta.1', '0.2.0 ']) {
    expect(isReleaseVersion(version)).toBe(false)
    expect(() => feedOf({ version, date, zip })).toThrow('like 0.2.0')
  }
  // Squirrel.Mac ignores a digest that is not 64 hex digits, and would install without checking.
  expect(() => feedOf({ version: '0.2.0', date, zip: { ...zip, sha256: 'A'.repeat(64) } })).toThrow('SHA-256')
  expect(() => feedOf({ version: '0.2.0', date, zip: { ...zip, size: 0 } })).toThrow('size')
  expect(() => feedOf({ version: '0.2.0', date, zip, delta: { ...zip, from: '0.2.0' } })).toThrow('to itself')
})

test('versions compare number by number, and the version of an update is in the name of its release', () => {
  expect(isNewer('0.10.0', '0.9.0')).toBe(true)
  expect(isNewer('0.2.0', '0.2.0')).toBe(false)
  expect(isNewer('0.1.9', '0.2.0')).toBe(false)
  expect(isNewer('0.1.10', '0.1.9')).toBe(true)
  expect(isNewer('0.1.9', '0.1.10')).toBe(false)
  expect(isNewer('1.0.0', '0.99.99')).toBe(true)
  expect(versionInName('Vecdo 0.2.0')).toBe('0.2.0')
  expect(versionInName('Vecdo 0.1.10')).toBe('0.1.10')
  expect(versionInName('Vecdo')).toBeNull()
})

const status = (state: UpdateStatus['state'], more: Partial<UpdateStatus> = {}): UpdateStatus => ({
  version: '0.1.0',
  auto: true,
  checkedAt: null,
  state,
  updatedFrom: null,
  notInstalled: null,
  waitingFor: null,
  ...more,
})

test('the card above Settings says that a new version is ready, then whom a restart waits for, and once that it came', () => {
  const ready = status({ kind: 'ready', version: '0.2.0' })
  expect(updateCard(ready)).toEqual({
    title: 'Vecdo 0.2.0 is ready',
    detail: "What's new",
    whatsNew: true,
    button: 'Restart',
    close: false,
  })
  expect(updateCard({ ...ready, waitingFor: 2 })).toMatchObject({ title: 'Restarts after 2 tasks', button: 'Now' })
  expect(updateCard({ ...ready, waitingFor: 1 })).toMatchObject({ title: 'Restarts after 1 task' })
  expect(updateCard(status({ kind: 'idle' }, { version: '0.2.0', updatedFrom: '0.1.0' }))).toMatchObject({
    title: 'Vecdo is now 0.2.0',
    whatsNew: true,
    button: null,
    close: true,
  })
  expect(updateCard(status({ kind: 'elsewhere' }))).toMatchObject({ title: 'Move to Applications', button: 'Move' })
  // Looking, downloading and a problem stay out of the way, in Settings.
  for (const state of [{ kind: 'idle' }, { kind: 'checking' }, { kind: 'downloading' }] as const) {
    expect(updateCard(status(state))).toBeNull()
  }
  expect(updateCard(status({ kind: 'failed', message: 'offline' }))).toBeNull()
  expect(updateCard(null)).toBeNull()
})

test('a restart that waits says that it waits for what is installed or updated too', () => {
  const codex = { what: 'codex', update: true } as const
  const waits = (waitingFor: number, ...installing: InstallNow[]) =>
    status({ kind: 'ready', version: '0.2.0' }, { waitingFor, installing })
  // The tasks are done, and an update that waited for them runs now.
  expect(updateCard(waits(0, codex))).toMatchObject({ title: 'Restarts after the update of Codex', button: 'Now' })
  expect(updateRow(waits(0, codex), 0)).toMatchObject({
    ...{ detail: 'It restarts after the update of Codex.', whatsNew: false, button: { label: 'Restart now' } },
  })
  expect(updateCard(waits(2, codex))).toMatchObject({ title: 'Restarts after 2 tasks and the update of Codex' })
  const more = waits(0, codex, { what: 'git', update: false }, { what: 'claude', update: true })
  expect(updateCard(more)).toMatchObject({
    title: 'Restarts after the installation of Git and the updates of Codex and Claude Code',
  })
  const moves = status({ kind: 'elsewhere' }, { waitingFor: 0, installing: [codex] })
  expect(updateCard(moves)).toMatchObject({ title: 'Moves after the update of Codex', button: 'Now' })
  expect(updateRow(moves, 0)).toMatchObject({
    ...{ detail: 'It moves to Applications after the update of Codex.', button: { label: 'Move now' } },
  })
})

test('a restart while tasks work asks, and says how they go on, by the setting "Go on after a restart"', () => {
  expect(restartQuestion(2, { move: false, goOnAfterRestart: true })).toEqual({
    title: '2 tasks are in the middle of their work',
    text: 'Restarting now stops them. They go on by themselves where they stopped when Vecdo is back.',
    later: 'When they are done',
    now: 'Restart now',
  })
  expect(restartQuestion(1, { move: false, goOnAfterRestart: false })).toEqual({
    title: '1 task is in the middle of its work',
    text: 'Restarting now stops it. It goes on where it stopped with Continue.',
    later: 'When it is done',
    now: 'Restart now',
  })
  expect(restartQuestion(3, { move: true, goOnAfterRestart: true })).toMatchObject({
    text: expect.stringMatching(/^Moving Vecdo now stops them\./),
    now: 'Move now',
  })
})

test('Settings › General says where the updates are, with the button that fits', () => {
  const now = Date.parse('2026-12-10T12:00:00Z')
  const minutes = (count: number) => now - count * 60_000
  expect(updateRow(status({ kind: 'idle' }, { checkedAt: minutes(12) }), now)).toMatchObject({
    name: 'Vecdo 0.1.0',
    detail: 'Up to date. Checked 12 minutes ago.',
    button: { label: 'Check now', disabled: false, does: 'check' },
  })
  expect(updateRow(status({ kind: 'idle' }), now).detail).toBe('Not checked yet.')
  // The button itself says what goes on, where the user just clicked.
  expect(updateRow(status({ kind: 'checking' }), now).button).toMatchObject({ label: 'Checking…', disabled: true })
  expect(updateRow(status({ kind: 'downloading' }), now)).toMatchObject({
    ...{ detail: 'Downloading the new version…', button: { label: 'Downloading…', disabled: true } },
  })
  const progress = { version: '0.2.0', received: 12_400_000, total: 210_605_184 }
  expect(updateRow(status({ kind: 'downloading', progress }), now)).toMatchObject({
    detail: 'Downloading Vecdo 0.2.0 · 12 MB of 211 MB',
    button: { label: 'Downloading 5%', disabled: true },
    done: 12_400_000 / 210_605_184,
  })
  // Never 100% before all of it is there, and then it is still checked.
  const almost = { ...progress, version: null, received: 210_605_183 }
  expect(updateRow(status({ kind: 'downloading', progress: almost }), now)).toMatchObject({
    ...{ detail: 'Downloading the new version · 211 MB of 211 MB', button: { label: 'Downloading 99%' } },
  })
  expect(
    updateRow(status({ kind: 'downloading', progress: { ...progress, received: progress.total } }), now),
  ).toMatchObject({
    ...{ detail: 'Downloaded 211 MB. Checking and unpacking Vecdo 0.2.0…', button: { label: 'Preparing…' }, done: 1 },
  })
  expect(updateRow(status({ kind: 'ready', version: '0.2.0' }), now)).toMatchObject({
    name: 'Vecdo 0.2.0 is ready',
    detail: 'You use 0.1.0.',
    whatsNew: true,
    button: { label: 'Restart', does: 'restart' },
  })
  expect(updateRow(status({ kind: 'ready', version: '0.2.0' }, { waitingFor: 2 }), now)).toMatchObject({
    detail: 'It restarts after 2 tasks.',
    button: { label: 'Restart now' },
  })
  expect(updateRow(status({ kind: 'failed', message: 'The network is offline.' }), now)).toMatchObject({
    detail: 'Could not look for a new version: The network is offline.',
    wrap: true,
  })
  expect(updateRow(status({ kind: 'elsewhere' }), now).button).toMatchObject({ label: 'Move to Applications' })
  expect(updateRow(status({ kind: 'unsupported', why: 'built-here' }), now)).toMatchObject({
    detail: 'This copy was built on this computer, so it does not update itself.',
    button: null,
  })
  expect(agoText(minutes(0.5), now)).toBe('just now')
  expect(agoText(minutes(1), now)).toBe('1 minute ago')
  expect(agoText(minutes(60 * 5), now)).toBe('5 hours ago')
  expect(agoText(minutes(60 * 24 * 2), now)).toBe('2 days ago')
})

test('versionInFeed reads Squirrel.Mac JSON and electron-updater latest.yml feeds', () => {
  expect(versionInFeed(JSON.stringify({ currentRelease: '0.1.3', releases: [] }), 'darwin')).toBe('0.1.3')
  expect(versionInFeed(JSON.stringify({ currentRelease: 'bad' }), 'darwin')).toBeNull()
  expect(versionInFeed('{not json', 'darwin')).toBeNull()
  expect(versionInFeed("version: '0.1.3'\nfiles:\n  - url: Vecdo-Setup-0.1.3.exe\n", 'win32')).toBe('0.1.3')
  expect(versionInFeed('version: 0.1.2\n', 'win32')).toBe('0.1.2')
  expect(versionInFeed('version: 0.1.2-beta.1\n', 'win32')).toBeNull()
})

function setupMachine({
  platform = 'darwin',
  initial = status({ kind: 'idle' }),
  feedBody = JSON.stringify({ currentRelease: '0.1.2' }),
  feedStatus = 200,
}: {
  platform?: 'darwin' | 'win32'
  initial?: UpdateStatus
  feedBody?: string
  feedStatus?: number
} = {}) {
  let current: UpdateStatus = initial
  let nowTick = 1_000
  const handlers: Record<UpdaterEvent, ((arg?: unknown) => void)[]> = {
    available: [],
    progress: [],
    none: [],
    downloaded: [],
    error: [],
  }
  const updater: Updater & {
    checkCalls: number
    emit: (event: UpdaterEvent, arg?: unknown) => void
  } = {
    checkCalls: 0,
    check() {
      this.checkCalls += 1
    },
    install: vi.fn(),
    on(event, listener) {
      handlers[event].push(listener as (arg?: unknown) => void)
    },
    emit(event, arg) {
      for (const listener of handlers[event]) listener(arg)
    },
  }
  let currentBody = feedBody
  let currentFeedStatus = feedStatus
  let restartingFlag = false
  let customFetchFeed:
    | ((url: string, method?: 'GET' | 'HEAD') => Promise<{ status: number; body: string } | null>)
    | null = null
  const fetched: { url: string; method: string }[] = []
  const onStopAuto = vi.fn()
  const onNotInstalled = vi.fn()
  const machine = createUpdateMachine({
    platform,
    url: 'https://example.com/feed',
    updater,
    fetchFeed: async (url, method = 'GET') => {
      fetched.push({ url, method })
      if (customFetchFeed) return customFetchFeed(url, method)
      return currentFeedStatus === 0 ? null : { status: currentFeedStatus, body: currentBody }
    },
    getStatus: () => current,
    onStatus: (next) => {
      current = { ...current, ...next }
    },
    onStopAuto,
    isRestarting: () => restartingFlag,
    onNotInstalled,
    now: () => ++nowTick,
  })
  return {
    machine,
    updater,
    fetched,
    onStopAuto,
    onNotInstalled,
    state: () => current,
    setFeed(status: number, body: string) {
      currentFeedStatus = status
      currentBody = body
    },
    setRestarting(value: boolean) {
      restartingFlag = value
    },
    setFetchFeed(
      fn: ((url: string, method?: 'GET' | 'HEAD') => Promise<{ status: number; body: string } | null>) | null,
    ) {
      customFetchFeed = fn
    },
  }
}

test('update machine keeps auto-checks alive when ready and jumps straight to newer releases', async () => {
  const ctx = setupMachine({ initial: status({ kind: 'idle' }, { version: '0.1.1' }) })
  await ctx.machine.check()
  expect(ctx.state().state).toEqual({ kind: 'checking' })
  expect(ctx.updater.checkCalls).toBe(1)

  ctx.updater.emit('available')
  expect(ctx.state().state).toEqual({ kind: 'downloading' })
  const progress = { version: '0.1.2', received: 1, total: 4 }
  ctx.updater.emit('progress', progress)
  // Said again after the first bytes came, it does not take them back.
  ctx.updater.emit('available')
  expect(ctx.state().state).toEqual({ kind: 'downloading', progress })

  ctx.updater.emit('downloaded', '0.1.2')
  expect(ctx.state().state).toEqual({ kind: 'ready', version: '0.1.2' })
  // A late word of the download changes nothing any more.
  ctx.updater.emit('progress', { ...progress, received: 4 })
  expect(ctx.state().state).toEqual({ kind: 'ready', version: '0.1.2' })
  expect(ctx.onStopAuto).not.toHaveBeenCalled()

  // Feed still serves 0.1.2: peeking refreshes checkedAt without calling updater.check() (so Squirrel stays intact).
  await ctx.machine.check()
  expect(ctx.fetched.at(-1)).toEqual({ url: 'https://example.com/feed', method: 'GET' })
  expect(ctx.updater.checkCalls).toBe(1)
  expect(ctx.state().state).toEqual({ kind: 'ready', version: '0.1.2' })
  expect(ctx.state().checkedAt).toBe(1002)

  // A newer release 0.1.3 arrives while 0.1.2 is still staged: downloads 0.1.3 directly without restarting into 0.1.2 first.
  ctx.setFeed(200, JSON.stringify({ currentRelease: '0.1.3' }))
  await ctx.machine.check()
  expect(ctx.updater.checkCalls).toBe(2)
  expect(ctx.state().state).toEqual({ kind: 'checking' })
  ctx.updater.emit('available')
  ctx.updater.emit('downloaded', '0.1.3')
  expect(ctx.state().state).toEqual({ kind: 'ready', version: '0.1.3' })
})

test('update machine guards ready restarts, preserves macOS staged build on error, and handles offline peeks', async () => {
  const waiting = setupMachine({
    initial: status({ kind: 'ready', version: '0.1.2' }, { version: '0.1.1', waitingFor: 1 }),
  })
  await waiting.machine.check()
  expect(waiting.fetched).toEqual([])
  expect(waiting.updater.checkCalls).toBe(0)

  const mac = setupMachine({
    platform: 'darwin',
    initial: status({ kind: 'ready', version: '0.1.2' }, { version: '0.1.1' }),
    feedBody: JSON.stringify({ currentRelease: '0.1.3' }),
  })
  // Network offline while peeking keeps 0.1.2 ready silently.
  mac.setFeed(0, '')
  await mac.machine.check()
  expect(mac.state().state).toEqual({ kind: 'ready', version: '0.1.2' })
  expect(mac.updater.checkCalls).toBe(0)

  // Feed has 0.1.3, download fails: macOS restores 0.1.2 ready so the user can still restart into 0.1.2.
  mac.setFeed(200, JSON.stringify({ currentRelease: '0.1.3' }))
  await mac.machine.check()
  expect(mac.state().state).toEqual({ kind: 'checking' })
  mac.updater.emit('error', new Error('network dropped'))
  expect(mac.state().state).toEqual({ kind: 'ready', version: '0.1.2' })

  // On Windows, a failed upgrade clears pending cache and surfaces failed so the user can retry.
  const win = setupMachine({
    platform: 'win32',
    initial: status({ kind: 'ready', version: '0.1.2' }, { version: '0.1.1' }),
    feedBody: "version: '0.1.3'\n",
  })
  await win.machine.check()
  expect(win.updater.checkCalls).toBe(1)
  win.updater.emit('error', new Error('timeout'))
  await vi.waitFor(() => expect(win.state().state).toEqual({ kind: 'failed', message: 'timeout' }))
})

test('canScheduleAuto allows toggling auto-checks during checking and downloading and update machine respects restart in progress', async () => {
  for (const kind of ['idle', 'checking', 'downloading', 'ready', 'failed'] as const) {
    expect(canScheduleAuto(kind, false)).toBe(true)
    expect(canScheduleAuto(kind, true)).toBe(false)
  }
  for (const kind of ['unsupported', 'elsewhere'] as const) {
    expect(canScheduleAuto(kind, false)).toBe(false)
    expect(canScheduleAuto(kind, true)).toBe(false)
  }

  // When already restarting, check() exits without fetching or invoking updater.check().
  const already = setupMachine({
    initial: status({ kind: 'ready', version: '0.1.2' }, { version: '0.1.1' }),
    feedBody: JSON.stringify({ currentRelease: '0.1.3' }),
  })
  already.setRestarting(true)
  await already.machine.check()
  expect(already.fetched).toEqual([])
  expect(already.updater.checkCalls).toBe(0)

  // If restart begins while fetchFeed is in-flight, resolving with 0.1.3 does not start updater.check().
  const race = setupMachine({
    initial: status({ kind: 'ready', version: '0.1.2' }, { version: '0.1.1' }),
  })
  let releaseFeed: (value: { status: number; body: string } | null) => void = () => {}
  race.setFetchFeed(
    () =>
      new Promise((resolve) => {
        releaseFeed = resolve
      }),
  )
  const pendingCheck = race.machine.check()
  expect(race.fetched).toHaveLength(1)
  race.setRestarting(true)
  releaseFeed({ status: 200, body: JSON.stringify({ currentRelease: '0.1.3' }) })
  await pendingCheck
  expect(race.updater.checkCalls).toBe(0)
  expect(race.state().state).toEqual({ kind: 'ready', version: '0.1.2' })
})

test('a start that is still of the old version after a restart into a new one says so, and how to get it', () => {
  expect(notInstalledOf('0.2.0', '0.1.0')).toBe('0.2.0')
  // It worked, or the user installed a newer one by hand.
  for (const version of ['0.2.0', '0.3.0']) expect(notInstalledOf('0.2.0', version)).toBeNull()
  // The file of the app is not trusted with an address: only the version of a release goes into one.
  for (const saved of [null, undefined, 2, '', '9.9.9/../x', '0.2']) expect(notInstalledOf(saved, '0.1.0')).toBeNull()

  const missed = status({ kind: 'idle' }, { notInstalled: '0.2.0', checkedAt: 0 })
  expect(updateCard(missed)).toEqual({
    title: 'Vecdo 0.2.0 was not installed',
    detail: 'Download it yourself',
    whatsNew: true,
    button: null,
    close: true,
  })
  expect(pageVersion(missed)).toBe('0.2.0')
  expect(updateRow(missed, 0)).toMatchObject({
    name: 'Vecdo 0.1.0',
    detail: expect.stringMatching(/^Vecdo 0\.2\.0 was not installed\. You still use 0\.1\.0, and nothing is lost\./),
    link: 'Download it yourself',
    button: { does: 'check' },
  })

  const again = status({ kind: 'ready', version: '0.2.0' }, { notInstalled: '0.2.0' })
  expect(updateCard(again)).toMatchObject({ title: 'Vecdo 0.2.0 was not installed', button: 'Try again' })
  expect(updateRow(again, 0)).toMatchObject({
    name: 'Vecdo 0.2.0 was not installed',
    button: { label: 'Try again', does: 'restart' },
  })
  // Waiting for tasks, it says that, and a version after the one that failed is a new one.
  expect(updateCard({ ...again, waitingFor: 1 })).toMatchObject({ title: 'Restarts after 1 task' })
  const newer = status({ kind: 'ready', version: '0.3.0' }, { notInstalled: '0.2.0' })
  expect(updateCard(newer)).toMatchObject({ title: 'Vecdo 0.3.0 is ready', button: 'Restart' })
  expect(pageVersion(newer)).toBe('0.3.0')
})

test('a download that breaks off is not told as a look that failed, and the second one in a row is told in the sidebar', async () => {
  const ctx = setupMachine({ platform: 'win32', initial: status({ kind: 'idle' }) })
  const breakOff = async () => {
    await ctx.machine.check()
    ctx.updater.emit('available')
    ctx.updater.emit('error', new Error('ENOSPC'))
  }
  await breakOff()
  expect(ctx.state().state).toEqual({ kind: 'failed', message: 'ENOSPC', brokeOff: 1 })
  expect(updateRow(ctx.state(), 0).detail).toBe('Could not download the new version: ENOSPC')
  expect(updateCard(ctx.state())).toBeNull()
  await breakOff()
  expect(updateCard(ctx.state())).toMatchObject({ title: 'Vecdo could not update', button: 'Try again', again: true })
  // One that comes through starts the count again.
  await ctx.machine.check()
  ctx.updater.emit('available')
  ctx.updater.emit('downloaded', '0.2.0')
  expect(ctx.state().state).toEqual({ kind: 'ready', version: '0.2.0' })
})

test('an installer that does not start leaves the new version ready, and says that it was not installed', () => {
  const ctx = setupMachine({ platform: 'win32', initial: status({ kind: 'ready', version: '0.2.0' }) })
  ctx.setRestarting(true)
  ctx.updater.emit('error', new Error('spawn EPERM'))
  expect(ctx.onNotInstalled).toHaveBeenCalledOnce()
  expect(ctx.state().state).toEqual({ kind: 'ready', version: '0.2.0' })
})
