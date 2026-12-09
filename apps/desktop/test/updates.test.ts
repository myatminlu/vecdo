import { expect, test } from 'vitest'
import {
  deltaName,
  feedName,
  feedOf,
  feedUrl,
  isMacArch,
  isReleaseVersion,
  releasePage,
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
