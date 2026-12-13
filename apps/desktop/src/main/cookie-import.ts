import { createDecipheriv, createHash, pbkdf2Sync } from 'node:crypto'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { execFile } from '@vecdo/engine/processes'
import { type ImportProfile, type ImportSite, kindOf, orderSites, siteOf } from '../shared/cookies.ts'

// The cookies of the user's own Chromium browsers on a Mac, read from a copy of their database and opened with the key
// that the browser keeps in the keychain, which macOS asks the user for. Without Electron, so that tests can run it.
// Nothing of it is kept: the cookies go into the browser of Vecdo, and the key is forgotten.

/** The browsers of Chromium on a Mac: their folder in Application Support and the keychain item of their key. */
const BROWSERS = [
  { id: 'chrome', name: 'Chrome', folder: 'Google/Chrome', key: 'Chrome Safe Storage' },
  { id: 'brave', name: 'Brave', folder: 'BraveSoftware/Brave-Browser', key: 'Brave Safe Storage' },
  { id: 'edge', name: 'Edge', folder: 'Microsoft Edge', key: 'Microsoft Edge Safe Storage' },
  { id: 'arc', name: 'Arc', folder: 'Arc/User Data', key: 'Arc Safe Storage' },
  { id: 'vivaldi', name: 'Vivaldi', folder: 'Vivaldi', key: 'Vivaldi Safe Storage' },
  { id: 'chromium', name: 'Chromium', folder: 'Chromium', key: 'Chromium Safe Storage' },
]

/** How long an imported cookie lives at most, like in Claude's browser: a month, then the site asks again. */
const KEPT_DAYS = 30
/** Microseconds from 1601, when Chromium counts its times from, to 1970. */
const FROM_1601 = 11_644_473_600

/** A cookie as Electron's `session.cookies.set` takes it. */
export interface CookieToSet {
  url: string
  name: string
  value: string
  domain?: string
  path: string
  secure: boolean
  httpOnly: boolean
  sameSite: 'unspecified' | 'no_restriction' | 'lax' | 'strict'
  expirationDate?: number
}

interface Found extends ImportProfile {
  cookies: string
  key: string
}

/** The profiles of the browsers on this computer that have cookies, like "Chrome · Work". */
export function findProfiles(support: string): Found[] {
  const found: Found[] = []
  for (const browser of BROWSERS) {
    const root = join(support, browser.folder)
    let names: Record<string, { name?: string }> = {}
    try {
      const state = JSON.parse(readFileSync(join(root, 'Local State'), 'utf8')) as {
        profile?: { info_cache?: Record<string, { name?: string }> }
      }
      names = state.profile?.info_cache ?? {}
    } catch {
      continue
    }
    for (const [folder, info] of Object.entries(names)) {
      const cookies = [join(root, folder, 'Network', 'Cookies'), join(root, folder, 'Cookies')].find(existsSync)
      if (!cookies || !/^(Default|Profile \d+)$/.test(folder)) continue
      found.push({
        id: `${browser.id}/${folder}`,
        browser: browser.name,
        name: info.name || folder,
        cookies,
        key: browser.key,
      })
    }
  }
  return found
}

/** Opens a copy of a database of cookies, which the browser keeps locked while it runs. */
function withCopy<T>(path: string, read: (database: DatabaseSync) => T): T {
  const folder = mkdtempSync(join(tmpdir(), 'vecdo-cookies-'))
  try {
    const copy = join(folder, 'Cookies')
    copyFileSync(path, copy)
    for (const extra of ['-wal', '-journal']) if (existsSync(path + extra)) copyFileSync(path + extra, copy + extra)
    const database = new DatabaseSync(copy, { readOnly: true })
    try {
      return read(database)
    } finally {
      database.close()
    }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

/** The rows of a query, with large numbers as bigints: the times of Chromium do not fit into a number exactly. */
function allBig(database: DatabaseSync, query: string) {
  const statement = database.prepare(query)
  statement.setReadBigInts(true)
  return statement.all()
}

const unixOf = (chromium: number | bigint) => Number(chromium) / 1_000_000 - FROM_1601

/** The sites of a profile, with how many cookies each has. Reads no value, so the keychain is not asked yet. */
export function readSites(profile: Found, now = Date.now()): ImportSite[] {
  const rows = withCopy(profile.cookies, (database) => {
    const query =
      'SELECT host_key AS host, COUNT(*) AS count, MAX(last_access_utc) AS used FROM cookies GROUP BY host_key'
    return allBig(database, query)
  }) as { host: string; count: number | bigint; used: number | bigint | null }[]
  const sites = new Map<string, ImportSite>()
  for (const { host, count, used } of rows) {
    const site = siteOf(host)
    const usedAt = used ? Math.min(now, Math.max(0, unixOf(used) * 1000)) : 0
    const known = sites.get(site) ?? { site, cookies: 0, ...kindOf(site), usedAt: 0 }
    known.cookies += Number(count)
    known.usedAt = Math.max(known.usedAt, usedAt)
    sites.set(site, known)
  }
  return orderSites([...sites.values()])
}

/** The key of a browser's cookies, which macOS asks the user to give. Says why when it could not. */
export function keyFromKeychain(service: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('/usr/bin/security', ['find-generic-password', '-w', '-s', service], (error, stdout, stderr) => {
      if (!error) return resolve(stdout.trim())
      const said = `${stderr}`.toLowerCase()
      if (said.includes('could not be found')) reject(new Error(`The keychain has no key named ${service}.`))
      else reject(new Error('macOS did not give Vecdo the key of the cookies. Choose Allow when it asks.'))
    })
  })
}

/** Opens the value of a cookie that Chromium encrypted on a Mac, `null` when it cannot. */
export function decryptValue(encrypted: Uint8Array, host: string, key: Buffer, version: number): string | null {
  const bytes = Buffer.from(encrypted)
  if (bytes.length <= 3 || bytes.toString('latin1', 0, 3) !== 'v10') return null
  try {
    const decipher = createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '))
    let plain = Buffer.concat([decipher.update(bytes.subarray(3)), decipher.final()])
    // Since version 24 the value begins with the hash of its host, against cookies moved to another site.
    if (version >= 24 && plain.length >= 32) {
      const hash = createHash('sha256').update(host).digest()
      if (!plain.subarray(0, 32).equals(hash)) return null
      plain = plain.subarray(32)
    }
    return plain.toString('utf8')
  } catch {
    return null
  }
}

/** The key that opens the values, from the password of the keychain item. */
export const keyOf = (password: string) => pbkdf2Sync(password, 'saltysalt', 1003, 16, 'sha1')

const SAME_SITE = { [-1]: 'unspecified', 0: 'no_restriction', 1: 'lax', 2: 'strict' } as const

interface Row {
  host_key: string
  name: string
  value: string
  encrypted_value: Uint8Array
  path: string
  expires_utc: number | bigint
  is_secure: number | bigint
  is_httponly: number | bigint
  samesite: number | bigint
  is_persistent?: number | bigint
  has_expires?: number | bigint
  top_frame_site_key?: string
}

/**
 * The cookies of the chosen sites, ready for the browser of Vecdo: open, not expired, and living at most a month. Never
 * those of a site that Vecdo never takes, whatever was chosen.
 */
export function readCookies(
  profile: Found,
  sites: string[],
  password: string,
  now = Date.now(),
): { cookies: CookieToSet[]; failed: number } {
  const chosen = new Set(sites.filter((site) => kindOf(site).kind !== 'never'))
  const key = keyOf(password)
  const latest = now / 1000 + KEPT_DAYS * 86_400
  return withCopy(profile.cookies, (database) => {
    const meta = database.prepare("SELECT value FROM meta WHERE key = 'version'").get() as
      | { value?: string }
      | undefined
    const version = Number(meta?.value ?? 0)
    const rows = allBig(database, 'SELECT * FROM cookies') as unknown as Row[]
    const cookies: CookieToSet[] = []
    let failed = 0
    for (const row of rows) {
      if (!chosen.has(siteOf(row.host_key))) continue
      // Cookies of a site inside another (CHIPS) belong to that pair of sites, which Electron cannot set.
      if (row.top_frame_site_key) continue
      const persistent = Number(row.is_persistent ?? row.has_expires ?? 0) === 1
      const expires = unixOf(row.expires_utc)
      if (persistent && expires <= now / 1000) continue
      const encrypted = row.encrypted_value ?? new Uint8Array()
      const value = row.value || (encrypted.length > 0 ? decryptValue(encrypted, row.host_key, key, version) : '')
      if (value === null) {
        failed++
        continue
      }
      const secure = Number(row.is_secure) === 1
      const host = row.host_key.replace(/^\./, '')
      const sameSite = SAME_SITE[Number(row.samesite) as keyof typeof SAME_SITE] ?? 'unspecified'
      cookies.push({
        url: `${secure ? 'https' : 'http'}://${host}${row.path || '/'}`,
        name: row.name,
        value,
        ...(row.host_key.startsWith('.') ? { domain: row.host_key } : {}),
        path: row.path || '/',
        secure,
        httpOnly: Number(row.is_httponly) === 1,
        // A cookie for every site has to be secure, so one that is not counts as unspecified.
        sameSite: sameSite === 'no_restriction' && !secure ? 'unspecified' : sameSite,
        ...(persistent ? { expirationDate: Math.min(expires, latest) } : {}),
      })
    }
    return { cookies, failed }
  })
}
