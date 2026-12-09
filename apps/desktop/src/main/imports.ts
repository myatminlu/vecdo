import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, session } from 'electron'
import { BROWSER_PARTITION } from '../shared/browser.ts'
import { type ImportedSite, type ImportProfile, type ImportResult, type ImportSite, siteOf } from '../shared/cookies.ts'
import { findProfiles, keyFromKeychain, readCookies, readSites } from './cookie-import.ts'

// The sign-ins of the user's own browsers, brought into the browser of Vecdo site by site, as the owner chose on
// 2026-12-09: on a Mac first. The cookies go straight into the storage of the browser; Vecdo keeps only which sites came
// in, so that they can be taken out again.

/** Whether this computer can bring in cookies: a Mac, for now. */
export const canImport = process.platform === 'darwin'

/**
 * Where the browsers keep their profiles: Application Support. A capture of the window uses a made-up one, with the key
 * of its cookies in VECDO_CAPTURE_BROWSER_KEY, so that it never reads the browsers or the keychain of the user.
 */
const capture = process.env.VECDO_CAPTURE ? process.env.VECDO_CAPTURE_BROWSERS : undefined
const profiles = () => (canImport ? findProfiles(capture ?? app.getPath('appData')) : [])
const keyOfBrowser = (service: string) =>
  capture ? Promise.resolve(process.env.VECDO_CAPTURE_BROWSER_KEY ?? '') : keyFromKeychain(service)

/** The list of sites that came in, without a cookie. */
const listFile = () => join(app.getPath('userData'), 'browser-imports.json')

export function importedSites(): ImportedSite[] {
  try {
    const kept: unknown = JSON.parse(readFileSync(listFile(), 'utf8'))
    return Array.isArray(kept) ? (kept as ImportedSite[]) : []
  } catch {
    return []
  }
}

function keepList(sites: ImportedSite[]): void {
  writeFileSync(listFile(), JSON.stringify(sites, null, 2), { mode: 0o600 })
}

export function importProfiles(): ImportProfile[] {
  return profiles().map(({ id, browser, name }) => ({ id, browser, name }))
}

export function importSites(id: string): ImportSite[] {
  const profile = profiles().find((found) => found.id === id)
  if (!profile) throw new Error('This profile is no longer there.')
  return readSites(profile)
}

/** Brings the cookies of the chosen sites in, after macOS has asked the user for the key of the browser. */
export async function importCookies(id: string, sites: string[]): Promise<ImportResult> {
  const profile = profiles().find((found) => found.id === id)
  if (!profile) throw new Error('This profile is no longer there.')
  const password = await keyOfBrowser(profile.key)
  const { cookies, failed } = readCookies(profile, sites, password)
  const storage = session.fromPartition(BROWSER_PARTITION)
  let kept = 0
  let notKept = failed
  const came = new Set<string>()
  for (const cookie of cookies) {
    try {
      await storage.cookies.set(cookie)
      kept++
      came.add(siteOf(cookie.domain ?? new URL(cookie.url).hostname))
    } catch {
      notKept++
    }
  }
  await storage.cookies.flushStore()
  const now = Date.now()
  const others = importedSites().filter(({ site }) => !came.has(site))
  keepList([...[...came].map((site) => ({ site, browser: profile.browser, at: now })), ...others])
  return { sites: came.size, cookies: kept, failed: notKept }
}

/** Takes the cookies of a site out of the browser of Vecdo, like after an import of the wrong one. */
export async function removeImported(site: string): Promise<void> {
  const storage = session.fromPartition(BROWSER_PARTITION)
  for (const cookie of await storage.cookies.get({ domain: site })) {
    const host = (cookie.domain ?? site).replace(/^\./, '')
    await storage.cookies.remove(`${cookie.secure ? 'https' : 'http'}://${host}${cookie.path ?? '/'}`, cookie.name)
  }
  await storage.cookies.flushStore()
  keepList(importedSites().filter((imported) => imported.site !== site))
}
