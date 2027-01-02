import { isLocalPage, isWebPage } from '@vecdo/protocol'

// The browser of the panel, without Electron, so that the window, the app and the tests share it.

/**
 * Where the browser keeps its cookies and what sites store: one place for every task, kept when Vecdo quits, apart from
 * the window of Vecdo and from the browsers of the user, as the owner chose on 2026-12-09.
 */
export const BROWSER_PARTITION = 'persist:vecdo-browser'

/** Where the page of the browser is in the window, in the pixels of the page of the window. */
export interface Bounds {
  x: number
  y: number
  width: number
  height: number
}

/** What the browser of a task shows now, for its bar. */
export interface BrowserState {
  url: string
  title: string
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  /** Why the page did not load, like "This site can't be reached", `null` when it did. */
  problem: string | null
}

export type BrowserAction = 'back' | 'forward' | 'reload' | 'stop'

export const isBrowserAction = (action: unknown): action is BrowserAction =>
  action === 'back' || action === 'forward' || action === 'reload' || action === 'stop'

/** Bounds that the window sent, or `null` for anything else. */
export function boundsOf(value: unknown): Bounds | null {
  if (typeof value !== 'object' || value === null) return null
  const { x, y, width, height } = value as Record<string, unknown>
  const numbers = [x, y, width, height]
  if (!numbers.every((number) => typeof number === 'number' && Number.isFinite(number) && number >= 0)) return null
  return { x: x as number, y: y as number, width: width as number, height: height as number }
}

/** The names of the browser of a task: like the ids of tasks, nothing that could be a path. */
export const isBrowserTab = (tab: unknown): tab is string => typeof tab === 'string' && /^[\w-]{1,100}$/.test(tab)

/** Pages of the web, and the empty page. Never files, scripts or the pages of Chromium and of Vecdo itself. */
export const opensInBrowser = isWebPage

/** Whether a page runs on this computer, like the app of a task on localhost:3000. */
export const isLocal = isLocalPage

/** Where the search of the address field goes, for words that are not an address. */
const SEARCH = 'https://www.google.com/search?q='

/**
 * What the user typed into the address field, as an address: a whole one as it is, `localhost:3000` and the like on
 * http, something with a dot and without spaces on https, and other words as a search.
 */
export function addressOf(typed: string): string | null {
  const text = typed.trim()
  if (text === '') return null
  if (/^https?:\/\//i.test(text)) return opensInBrowser(text) ? text : null
  if (text === 'about:blank') return text
  const host = /^([^/?#\s]+)/.exec(text)?.[1] ?? ''
  const local = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|[\w-]+\.localhost)(:\d+)?$/i.test(host)
  if (!/\s/.test(text) && (local || /^\d{1,5}$/.test(text))) {
    // A port alone, like "3000", is a server on this computer.
    return /^\d{1,5}$/.test(text) ? `http://localhost:${text}/` : `http://${text}`
  }
  if (!/\s/.test(text) && /^[\w-]+(\.[\w-]+)+(:\d+)?$/.test(host)) return `https://${text}`
  return `${SEARCH}${encodeURIComponent(text)}`
}

/** The address as the bar shows it while it is not edited: without `http://` and a lone slash at the end. */
export function shownAddress(url: string): string {
  if (url === '' || url === 'about:blank') return ''
  return url.replace(/^https?:\/\//, '').replace(/^([^/?#]+)\/$/, '$1')
}

/** What a key press needs for the keys of the app, like Electron's `Input` and a `KeyboardEvent` have it. */
export interface PressedKey {
  key: string
  code: string
  meta: boolean
  control: boolean
  shift: boolean
  alt: boolean
}

/**
 * Whether a key pressed in a page belongs to the app, like ⌘K for search and ⇧⌘D for Changes: the page never gets it, the
 * window does, so that the keys of Vecdo work while the page has them. Copy, paste, undo, select all and the arrows stay
 * with the page.
 */
export function isAppKey(press: PressedKey, mac: boolean): boolean {
  const command = mac ? press.meta && !press.control : press.control && !press.meta
  if (!command || press.alt) return false
  const letter = /^Key([A-Z])$/.exec(press.code)?.[1]?.toLowerCase() ?? press.key.toLowerCase()
  if (press.shift)
    return (
      ['d', 'f', 'b', 'm', 'l'].includes(letter) ||
      ['BracketLeft', 'BracketRight', 'Enter', 'NumpadEnter'].includes(press.code) ||
      press.key === 'Enter'
    )
  if (['n', 'k', 'i', 'b', 'l', 'j'].includes(letter)) return true
  if (['Comma', 'Slash', 'Period'].includes(press.code)) return true
  return /^Digit[1-9]$/.test(press.code)
}

/** Plain Escape without modifiers, which leaves the whole-window panel unless the page uses it. */
export const isEscapeKey = (press: PressedKey): boolean =>
  press.key === 'Escape' && !press.meta && !press.control && !press.alt && !press.shift

/**
 * The keys of a browser in a page, like in Chrome: ⌘R reloads it, ⌘[ and ⌘] go back and forward, and Ctrl+R, F5 and
 * Alt with the arrows elsewhere. Otherwise the menu of the app would reload the window of Vecdo instead.
 */
export function pageKey(press: PressedKey, mac: boolean): BrowserAction | null {
  if (press.code === 'F5' && !press.meta && !press.control && !press.alt) return 'reload'
  const command = mac ? press.meta && !press.control : press.control && !press.meta
  if (command && !press.alt && !press.shift) {
    if (press.code === 'KeyR') return 'reload'
    if (press.code === 'BracketLeft') return 'back'
    if (press.code === 'BracketRight') return 'forward'
  }
  if (!mac && press.alt && !press.control && !press.meta && !press.shift) {
    if (press.code === 'ArrowLeft') return 'back'
    if (press.code === 'ArrowRight') return 'forward'
  }
  return null
}

/**
 * What the browser says that it is, made from what Electron says: Chromium with the name of Vecdo at the end, as Edge
 * and Opera do it, like `Chrome/156.0.0.0 Safari/537.36 Vecdo/0.1`. Never only Chrome: Google lets nobody sign in to a
 * browser that says so and is not ("This browser or app may not be secure"), and takes this one (tried on 2027-01-01).
 * Without Electron, which some sites refuse, and of the versions only what Chrome itself tells, and ours to the second
 * number, so that a site learns little.
 */
export function browserUserAgent(agent: string, version: string): string {
  const parts = agent
    .split(' ')
    .filter((part) => !part.includes('/') || /^(Mozilla|AppleWebKit|Chrome|Safari)\//.test(part))
  const own = `Vecdo/${version.split('.').slice(0, 2).join('.')}`
  return [...parts, own].join(' ').replace(/\bChrome\/(\d+)[\d.]*/, 'Chrome/$1.0.0.0')
}

/** How long after a press in a page what it opens counts as opened by that press, as in Chrome. */
export const PRESS_MS = 5_000

/** The last press in a page: when it was, and whether an agent made it. */
export interface PagePress {
  at: number
  byAgent: boolean
}

/**
 * What becomes of a page that a page opens, like the window of "Sign in with Google" or a link for a new tab. After a
 * press of the user it gets a `tab` of its own, which the site can talk to, so that it hears of the sign-in. What an
 * agent pressed stays in its `same` tab, the only one that it sees. Without a press, like for an advertisement, nothing
 * opens: Electron has no blocker of popups of its own.
 */
export function opensIn(url: string, press: PagePress | undefined, now: number): 'tab' | 'same' | null {
  // `window.open()` without an address: the site sends it to one a moment later.
  if (url !== '' && !opensInBrowser(url)) return null
  if (!press || now - press.at > PRESS_MS) return null
  return press.byAgent ? 'same' : 'tab'
}

/**
 * Why a page did not load, in words, from the error of Chromium. `null` when it did not fail, like a load that was stopped
 * because another one began.
 */
export function problemOf(code: number, description: string, url: string): string | null {
  if (code === -3 || code === 0) return null // ERR_ABORTED: another load took its place
  let host = url
  try {
    host = new URL(url).host
  } catch {}
  if (code === -102) {
    return isLocal(url) ? `Nothing answers at ${host}. Is its server running?` : `${host} refused to connect.`
  }
  if (code === -105 || code === -137) return `${host} was not found. Check the address.`
  if (code === -106) return 'This computer is not connected to the internet.'
  if (code === -7 || code === -118) return `${host} took too long to answer.`
  if (code <= -200 && code > -300) return `The certificate of ${host} is not valid, so the page was not opened.`
  return `The page could not be loaded (${description || code}).`
}

/**
 * What the window takes as a cover of the page: menus, lists and dialogs, and the dimmed window behind a dialog, which
 * the page would hide.
 */
export const COVERS = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-dim]'

/** Whether two boxes share some of their room, so that one covers the other. */
export function overlaps(a: Bounds, b: Bounds): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

/**
 * The size of a page that an agent uses while the panel does not show it, like the screen of a laptop. A page that the
 * panel never showed has no size of its own in Electron, 0 by 0, so an agent would read and click a page without room
 * and every picture of it would be empty; one that it showed keeps the size of the panel, which most apps draw like a
 * phone or a tablet. While the user looks at it in the panel, it has the size of the panel, as decided on 2026-12-10.
 */
export const UNSHOWN_SIZE = { width: 1280, height: 800 } as const

/** What a page needs now: the size that Vecdo gives it, or `null` for its own, the size of the panel that shows it. */
export function hiddenSize(page: { driven: boolean; visible: boolean }): typeof UNSHOWN_SIZE | null {
  return page.driven && !page.visible ? UNSHOWN_SIZE : null
}

/**
 * Takes a picture with `take` again while it fails, is empty or takes longer than `wait`, like the first picture after a
 * page has changed, which Chromium refuses now and then ("UnknownVizError"). After `nudgeAfter` failed tries, `nudge`
 * runs once, to make the page draw again. No try starts after `until`. `null` when no try gave a picture.
 */
export async function pictureWithTries<T extends { isEmpty(): boolean }>(
  take: () => Promise<T>,
  options: {
    tries: number
    pause: number
    wait: number
    nudgeAfter?: number
    nudge?: () => Promise<void>
    until?: number
  },
): Promise<T | null> {
  const left = () => (options.until === undefined ? options.wait : options.until - Date.now())
  for (let attempt = 1; attempt <= options.tries && left() > 0; attempt++) {
    try {
      const picture = await withinTime(take(), Math.min(options.wait, left()))
      if (!picture.isEmpty()) return picture
    } catch {}
    if (attempt === options.nudgeAfter && options.nudge && left() > 0) {
      await withinTime(options.nudge(), left()).catch(() => {})
    }
    if (attempt < options.tries) await new Promise((resolve) => setTimeout(resolve, options.pause))
  }
  return null
}

/** What `work` gives, or an error after `ms`, like a command of the DevTools protocol to a page that never answers. */
export async function withinTime<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`No answer within ${ms} ms`)), ms)
  })
  try {
    return await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
  }
}
