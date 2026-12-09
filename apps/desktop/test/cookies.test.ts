import { createCipheriv, createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, test } from 'vitest'
import { decryptValue, findProfiles, keyOf, readCookies, readSites } from '../src/main/cookie-import.ts'
import { kindOf, siteOf } from '../src/shared/cookies.ts'

// The sign-ins of the user's own browser come into Vecdo's browser site by site, from a copy of the database of Chrome,
// opened with the key of the keychain. These tests make a profile of Chrome of their own, never read the user's.

const PASSWORD = 'a password from the keychain'
const NOW = Date.UTC(2026, 11, 9)
/** Seconds from 1601 to 1970, in which Chromium counts its times. */
const FROM_1601 = 11_644_473_600
const chromium = (ms: number) => BigInt(Math.round((ms / 1000 + FROM_1601) * 1_000_000))
const DAY = 86_400_000

const folders: string[] = []
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

/** What Chrome on a Mac writes: v10, then the value after the hash of its host, encrypted with AES. */
function encrypt(value: string, host: string): Buffer {
  const cipher = createCipheriv('aes-128-cbc', keyOf(PASSWORD), Buffer.alloc(16, ' '))
  const plain = Buffer.concat([createHash('sha256').update(host).digest(), Buffer.from(value)])
  return Buffer.concat([Buffer.from('v10'), cipher.update(plain), cipher.final()])
}

interface Cookie {
  host: string
  name: string
  value: string
  expires?: number
  secure?: boolean
  sameSite?: number
  partitioned?: boolean
}

/** A folder like ~/Library/Application Support with a profile of Chrome, "Work", that has these cookies. */
function chrome(cookies: Cookie[]): string {
  const support = mkdtempSync(join(tmpdir(), 'vecdo-support-'))
  folders.push(support)
  const root = join(support, 'Google', 'Chrome')
  mkdirSync(join(root, 'Profile 1'), { recursive: true })
  mkdirSync(join(root, 'Guest Profile'), { recursive: true })
  writeFileSync(
    join(root, 'Local State'),
    JSON.stringify({ profile: { info_cache: { 'Profile 1': { name: 'Work' }, Default: { name: 'Gone' } } } }),
  )
  const database = new DatabaseSync(join(root, 'Profile 1', 'Cookies'))
  database.exec(`CREATE TABLE meta (key TEXT, value TEXT); INSERT INTO meta VALUES ('version', '24');
    CREATE TABLE cookies (host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT, expires_utc INTEGER,
      is_secure INTEGER, is_httponly INTEGER, samesite INTEGER, is_persistent INTEGER, has_expires INTEGER,
      last_access_utc INTEGER, top_frame_site_key TEXT)`)
  const insert = database.prepare('INSERT INTO cookies VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
  for (const cookie of cookies) {
    const expires = cookie.expires ?? NOW + 400 * DAY
    insert.run(
      ...[cookie.host, cookie.name, '', encrypt(cookie.value, cookie.host), '/', chromium(expires)],
      ...[cookie.secure === false ? 0 : 1, 1, cookie.sameSite ?? 1, 1, 1, chromium(NOW - DAY)],
      cookie.partitioned ? 'https://other.example' : '',
    )
  }
  database.close()
  return support
}

test('cookies are grouped by site, like the subdomains of github.com, and some sites of their own under a shared ending', () => {
  expect(siteOf('.github.com')).toBe('github.com')
  expect(siteOf('api.github.com')).toBe('github.com')
  expect(siteOf('shop.co.uk')).toBe('shop.co.uk')
  expect(siteOf('.www.shop.co.uk')).toBe('shop.co.uk')
  expect(siteOf('my-app.vercel.app')).toBe('my-app.vercel.app')
  expect(siteOf('kbzbank.com.mm')).toBe('kbzbank.com.mm')
  expect(siteOf('localhost')).toBe('localhost')
  expect(siteOf('127.0.0.1')).toBe('127.0.0.1')
})

test('the sign-ins of Claude, ChatGPT and Google are never offered, and email, passwords, sign-in and money are unticked', () => {
  for (const site of ['claude.ai', 'anthropic.com', 'chatgpt.com', 'openai.com', 'google.com', 'google.com.mm']) {
    expect(kindOf(site).kind).toBe('never')
  }
  expect(kindOf('youtube.com').kind).toBe('never')
  expect(kindOf('outlook.com')).toEqual({ kind: 'sensitive', why: 'Email' })
  expect(kindOf('1password.com')).toEqual({ kind: 'sensitive', why: 'Passwords' })
  expect(kindOf('okta.com')).toEqual({ kind: 'sensitive', why: 'Sign-in' })
  expect(kindOf('paypal.com')).toEqual({ kind: 'sensitive', why: 'Money' })
  expect(kindOf('kbzbank.com.mm')).toEqual({ kind: 'sensitive', why: 'Money' })
  expect(kindOf('github.com')).toEqual({ kind: 'usual', why: null })
  expect(kindOf('vercel.com')).toEqual({ kind: 'usual', why: null })
})

test('the profiles of a browser are found with their names, and only those with cookies', () => {
  const support = chrome([])
  expect(findProfiles(support).map(({ id, browser, name }) => ({ id, browser, name }))).toEqual([
    { id: 'chrome/Profile 1', browser: 'Chrome', name: 'Work' },
  ])
  expect(findProfiles(join(support, 'nothing'))).toEqual([])
})

test('the sites of a profile come with how many cookies they have, the unticked ones first, without reading a value', () => {
  const support = chrome([
    { host: '.github.com', name: 'logged_in', value: 'yes' },
    { host: 'github.com', name: 'user_session', value: 'abc' },
    { host: '.paypal.com', name: 'session', value: 'pp' },
    { host: '.claude.ai', name: 'sessionKey', value: 'secret' },
  ])
  const [profile] = findProfiles(support)
  if (!profile) throw new Error('No profile')
  expect(readSites(profile, NOW)).toEqual([
    { site: 'paypal.com', cookies: 1, kind: 'sensitive', why: 'Money', usedAt: NOW - DAY },
    { site: 'github.com', cookies: 2, kind: 'usual', why: null, usedAt: NOW - DAY },
    {
      site: 'claude.ai',
      cookies: 1,
      kind: 'never',
      why: 'Vecdo never takes the sign-ins of Claude, ChatGPT and Google',
      usedAt: NOW - DAY,
    },
  ])
})

test('the chosen sites come in opened, living at most a month, and never a site that Vecdo never takes', () => {
  const support = chrome([
    { host: '.github.com', name: 'logged_in', value: 'yes', sameSite: 0 },
    { host: 'github.com', name: '__Host-user_session', value: 'abc', expires: NOW + 2 * DAY },
    { host: 'github.com', name: 'old', value: 'gone', expires: NOW - DAY },
    { host: 'github.com', name: 'embedded', value: 'x', partitioned: true },
    { host: 'insecure.example', name: 'everywhere', value: 'y', secure: false, sameSite: 0 },
    { host: '.vercel.com', name: 'authorization', value: 'not chosen' },
    { host: '.claude.ai', name: 'sessionKey', value: 'secret' },
  ])
  const [profile] = findProfiles(support)
  if (!profile) throw new Error('No profile')
  const { cookies, failed } = readCookies(profile, ['github.com', 'insecure.example', 'claude.ai'], PASSWORD, NOW)
  expect(failed).toBe(0)
  expect(cookies).toEqual([
    {
      url: 'https://github.com/',
      name: 'logged_in',
      value: 'yes',
      domain: '.github.com',
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'no_restriction',
      expirationDate: NOW / 1000 + 30 * 86_400,
    },
    {
      url: 'https://github.com/',
      name: '__Host-user_session',
      value: 'abc',
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
      expirationDate: (NOW + 2 * DAY) / 1000,
    },
    {
      url: 'http://insecure.example/',
      name: 'everywhere',
      value: 'y',
      path: '/',
      secure: false,
      httpOnly: true,
      sameSite: 'unspecified',
      expirationDate: NOW / 1000 + 30 * 86_400,
    },
  ])
})

test('a value that another key or another site encrypted is not opened', () => {
  const value = encrypt('abc', 'github.com')
  expect(decryptValue(value, 'github.com', keyOf(PASSWORD), 24)).toBe('abc')
  expect(decryptValue(value, 'evil.example', keyOf(PASSWORD), 24)).toBeNull()
  expect(decryptValue(value, 'github.com', keyOf('another password'), 24)).toBeNull()
  expect(decryptValue(Buffer.from('v11abc'), 'github.com', keyOf(PASSWORD), 24)).toBeNull()
})

test('the list ticks the usual sites at first, and neither those worth a look nor those that never come', async () => {
  const { ticked } = await import('../src/renderer/panel/ImportDialog.tsx')
  const site = (name: string) => ({ site: name, cookies: 1, ...kindOf(name), usedAt: 0 })
  expect([...ticked(['github.com', 'paypal.com', 'claude.ai', 'vercel.com'].map(site))]).toEqual([
    'github.com',
    'vercel.com',
  ])
})

test('Select all ticks every site that can come, also email and banks, and with a search only those it shows', async () => {
  const { allChosen, chooseAll } = await import('../src/renderer/panel/ImportDialog.tsx')
  const site = (name: string) => ({ site: name, cookies: 1, ...kindOf(name), usedAt: 0 })
  const all = ['github.com', 'paypal.com', 'claude.ai', 'vercel.com'].map(site)
  expect(allChosen(all, new Set())).toBe('none')
  expect(allChosen(all, new Set(['github.com']))).toBe('some')
  const every = chooseAll(all, new Set(['github.com']), true)
  expect([...every].sort()).toEqual(['github.com', 'paypal.com', 'vercel.com'])
  expect(allChosen(all, every)).toBe('all')
  expect([...chooseAll(all, every, false)]).toEqual([])
  // A search for "pay" shows only PayPal: Select all leaves the others as they are.
  const shown = all.filter(({ site: name }) => name.includes('pay'))
  expect([...chooseAll(shown, new Set(['github.com']), true)].sort()).toEqual(['github.com', 'paypal.com'])
  expect(allChosen([site('claude.ai')], new Set())).toBe('none')
})
