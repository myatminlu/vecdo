import { expect, test } from 'vitest'
import { agoText, restartQuestion, updateCard, updateRow } from '../src/renderer/shell/update-plan.ts'
import {
  deltaName,
  feedName,
  feedOf,
  feedUrl,
  isMacArch,
  isNewer,
  isReleaseVersion,
  releasePage,
  type UpdateStatus,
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
  expect(isNewer('1.0.0', '0.99.99')).toBe(true)
  expect(versionInName('Vecdo 0.2.0')).toBe('0.2.0')
  expect(versionInName('Vecdo')).toBeNull()
})

const status = (state: UpdateStatus['state'], more: Partial<UpdateStatus> = {}): UpdateStatus => ({
  version: '0.1.0',
  auto: true,
  checkedAt: null,
  state,
  updatedFrom: null,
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

test('a restart while tasks work asks, and says how they go on, by the setting "Go on after a restart"', () => {
  expect(restartQuestion(2, { move: false, goOnAfterRestart: true })).toEqual({
    title: '2 tasks are working',
    text: 'Restarting now stops them. They go on by themselves where they stopped when Vecdo is back.',
    later: 'When they are done',
    now: 'Restart now',
  })
  expect(restartQuestion(1, { move: false, goOnAfterRestart: false })).toEqual({
    title: '1 task is working',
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
  expect(updateRow(status({ kind: 'checking' }), now).button).toMatchObject({ disabled: true })
  expect(updateRow(status({ kind: 'downloading' }), now).detail).toBe('Downloading the new version…')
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
