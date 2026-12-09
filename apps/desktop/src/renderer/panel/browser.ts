import { opensInBrowser } from '../../shared/browser.ts'

// The last address of the browser of each task, kept on this computer, so that the page of a task comes back after the
// app was quit. The cookies are kept by the browser itself.

const KEY = 'vecdo.browser'
/** At most this many are kept, the oldest go first. */
const MOST = 200

type Kept = Record<string, { url: string; at: number }>

function readAll(): Kept {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return typeof kept === 'object' && kept !== null ? (kept as Kept) : {}
  } catch {
    return {}
  }
}

/** The last page that the browser of `tab` showed, `null` for none. */
export function lastAddress(tab: string): string | null {
  const url = readAll()[tab]?.url
  return typeof url === 'string' && opensInBrowser(url) && url !== 'about:blank' ? url : null
}

export function keepAddress(tab: string, url: string, now = Date.now()): void {
  if (!opensInBrowser(url) || url === 'about:blank') return
  const kept = readAll()
  if (kept[tab]?.url === url) return
  kept[tab] = { url, at: now }
  const newest = Object.entries(kept)
    .sort(([, a], [, b]) => b.at - a.at)
    .slice(0, MOST)
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(newest)))
  } catch {
    // A full storage keeps what it had.
  }
}

/** Forgets the page of a task, like when its Browser tab is closed. */
export function forgetAddress(tab: string): void {
  const kept = readAll()
  if (!(tab in kept)) return
  delete kept[tab]
  try {
    localStorage.setItem(KEY, JSON.stringify(kept))
  } catch {}
}
