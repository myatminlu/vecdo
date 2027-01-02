import { beforeEach, expect, test } from 'vitest'
import { Browsed } from '../src/renderer/panel/browsed.ts'
import {
  answerImportOffer,
  forgetAddress,
  keepAddress,
  lastAddress,
  offersImport,
} from '../src/renderer/panel/browser.ts'
import { browserWidth } from '../src/renderer/panel/tools.ts'
import {
  addressOf,
  boundsOf,
  browserUserAgent,
  isAppKey,
  isBrowserTab,
  isEscapeKey,
  isLocal,
  opensIn,
  opensInBrowser,
  overlaps,
  PRESS_MS,
  type PressedKey,
  pageKey,
  problemOf,
  shownAddress,
} from '../src/shared/browser.ts'

test('the address field takes an address, a server on this computer, a port alone, or else searches', () => {
  expect(addressOf('https://example.com/a?b=1')).toBe('https://example.com/a?b=1')
  expect(addressOf('  http://localhost:3000/settings ')).toBe('http://localhost:3000/settings')
  expect(addressOf('localhost:3000')).toBe('http://localhost:3000')
  expect(addressOf('localhost:5173/admin')).toBe('http://localhost:5173/admin')
  expect(addressOf('127.0.0.1:8080')).toBe('http://127.0.0.1:8080')
  expect(addressOf('shop.localhost:3000')).toBe('http://shop.localhost:3000')
  expect(addressOf('3000')).toBe('http://localhost:3000/')
  expect(addressOf('example.com')).toBe('https://example.com')
  expect(addressOf('docs.example.com/guide#start')).toBe('https://docs.example.com/guide#start')
  expect(addressOf('how to center a div')).toBe('https://www.google.com/search?q=how%20to%20center%20a%20div')
  expect(addressOf('react')).toBe('https://www.google.com/search?q=react')
  expect(addressOf('   ')).toBeNull()
  // Never a file, a script or a page of Chromium or of Vecdo.
  expect(addressOf('file:///etc/passwd')).toBe('https://www.google.com/search?q=file%3A%2F%2F%2Fetc%2Fpasswd')
  expect(addressOf('javascript:alert(1)')).toBe('https://www.google.com/search?q=javascript%3Aalert(1)')
})

test('only pages of the web open in the browser, and the bar shows their address short', () => {
  expect(opensInBrowser('https://example.com')).toBe(true)
  expect(opensInBrowser('http://localhost:3000')).toBe(true)
  expect(opensInBrowser('about:blank')).toBe(true)
  for (const url of ['file:///tmp/a.html', 'javascript:alert(1)', 'chrome://settings', 'vecdo-page://page/1', 'nope']) {
    expect(opensInBrowser(url)).toBe(false)
  }
  expect(shownAddress('http://localhost:3000/')).toBe('localhost:3000')
  expect(shownAddress('https://example.com/a/')).toBe('example.com/a/')
  expect(shownAddress('about:blank')).toBe('')
  expect(isLocal('http://localhost:3000/a')).toBe(true)
  expect(isLocal('http://127.0.0.1:8080')).toBe(true)
  expect(isLocal('http://[::1]:4000')).toBe(true)
  expect(isLocal('http://shop.localhost')).toBe(true)
  expect(isLocal('https://localhost.example.com')).toBe(false)
})

test('a page that did not load says why in words, and a load that another one replaced says nothing', () => {
  expect(problemOf(-3, 'ERR_ABORTED', 'https://example.com')).toBeNull()
  expect(problemOf(-102, 'ERR_CONNECTION_REFUSED', 'http://localhost:3000/')).toBe(
    'Nothing answers at localhost:3000. Is its server running?',
  )
  expect(problemOf(-102, 'ERR_CONNECTION_REFUSED', 'https://example.com/')).toBe('example.com refused to connect.')
  expect(problemOf(-105, 'ERR_NAME_NOT_RESOLVED', 'https://nowhere.example/')).toBe(
    'nowhere.example was not found. Check the address.',
  )
  expect(problemOf(-202, 'ERR_CERT_AUTHORITY_INVALID', 'https://self.example/')).toBe(
    'The certificate of self.example is not valid, so the page was not opened.',
  )
  expect(problemOf(-324, 'ERR_EMPTY_RESPONSE', 'https://example.com/')).toBe(
    'The page could not be loaded (ERR_EMPTY_RESPONSE).',
  )
})

test('the keys of the app come out of a page, and copy, paste and the arrows stay in it', () => {
  const press = (code: string, keys: Partial<PressedKey> = {}): PressedKey => ({
    ...{ key: code.replace(/^Key/, '').toLowerCase(), code, meta: true, control: false, shift: false, alt: false },
    ...keys,
  })
  for (const code of ['KeyK', 'KeyN', 'KeyI', 'KeyB', 'KeyL', 'KeyJ', 'Comma', 'Slash', 'Period', 'Digit1', 'Digit9']) {
    expect(isAppKey(press(code), true)).toBe(true)
  }
  for (const code of ['KeyD', 'KeyF', 'KeyB', 'KeyM', 'KeyL', 'BracketLeft', 'BracketRight', 'Enter', 'NumpadEnter']) {
    expect(isAppKey(press(code, { shift: true }), true)).toBe(true)
  }
  // Return alone and ⌘Return stay with the page; ⇧⌘Return is the panel over the whole window.
  expect(isAppKey(press('Enter', { key: 'Enter' }), true)).toBe(false)
  expect(isAppKey(press('Enter', { key: 'Enter', meta: false, shift: true }), true)).toBe(false)
  for (const code of ['KeyC', 'KeyV', 'KeyX', 'KeyA', 'KeyZ', 'KeyF', 'KeyR', 'ArrowDown', 'Digit0']) {
    expect(isAppKey(press(code), true)).toBe(false)
  }
  // A Burmese keyboard: the place of the key counts.
  expect(isAppKey(press('KeyK', { key: 'ရ' }), true)).toBe(true)
  // Ctrl outside a Mac, and nothing without the key of commands or with Alt.
  expect(isAppKey(press('KeyK', { meta: false, control: true }), false)).toBe(true)
  expect(isAppKey(press('KeyK', { meta: false, control: true }), true)).toBe(false)
  expect(isAppKey(press('KeyK', { meta: false }), true)).toBe(false)
  expect(isAppKey(press('KeyK', { alt: true }), true)).toBe(false)
})

test('plain Escape alone leaves the panel when unused by the embedded page', () => {
  const esc = (keys: Partial<PressedKey> = {}): PressedKey => ({
    key: 'Escape',
    code: 'Escape',
    meta: false,
    control: false,
    shift: false,
    alt: false,
    ...keys,
  })
  expect(isEscapeKey(esc())).toBe(true)
  expect(isEscapeKey(esc({ meta: true }))).toBe(false)
  expect(isEscapeKey(esc({ control: true }))).toBe(false)
  expect(isEscapeKey(esc({ shift: true }))).toBe(false)
  expect(isEscapeKey(esc({ alt: true }))).toBe(false)
  expect(isEscapeKey(esc({ key: 'Enter', code: 'Enter' }))).toBe(false)
})

test('what the window sends is checked: names of pages, and bounds', () => {
  expect(isBrowserTab('9f4c2a1e-7b3d-4c55-a8e0-1f2b3c4d5e6f')).toBe(true)
  for (const tab of ['', '../x', 'a/b', 'a b', 7, null, 'x'.repeat(101)]) expect(isBrowserTab(tab)).toBe(false)
  expect(boundsOf({ x: 1, y: 2, width: 300, height: 400 })).toEqual({ x: 1, y: 2, width: 300, height: 400 })
  expect(boundsOf({ x: -1, y: 2, width: 300, height: 400 })).toBeNull()
  expect(boundsOf({ x: 1, y: 2, width: Number.NaN, height: 400 })).toBeNull()
  expect(boundsOf('0,0,1,1')).toBeNull()
  expect(overlaps({ x: 0, y: 0, width: 10, height: 10 }, { x: 9, y: 9, width: 5, height: 5 })).toBe(true)
  expect(overlaps({ x: 0, y: 0, width: 10, height: 10 }, { x: 10, y: 0, width: 5, height: 5 })).toBe(false)
})

test('sites see Chromium with the name of Vecdo, never only Chrome, which Google refuses, and nothing of Electron', () => {
  const gecko = 'AppleWebKit/537.36 (KHTML, like Gecko)'
  for (const [system, app] of [
    ['(Macintosh; Intel Mac OS X 10_15_7)', 'Vecdo/0.1.11'],
    ['(Windows NT 10.0; Win64; x64)', 'Vecdo/0.1.11'],
    // While Vecdo is developed, the app has the name of its package.
    ['(Macintosh; Intel Mac OS X 10_15_7)', '@vecdo/desktop/0.0.0'],
  ]) {
    const agent = `Mozilla/5.0 ${system} ${gecko} ${app} Chrome/140.0.7339.0 Electron/45.6.1 Safari/537.36`
    expect(browserUserAgent(agent, '0.1.11')).toBe(
      `Mozilla/5.0 ${system} ${gecko} Chrome/140.0.0.0 Safari/537.36 Vecdo/0.1`,
    )
  }
})

test('a page opens another one only after a press: that of the user in a tab, that of an agent where it is', () => {
  const now = 100_000
  const user = { at: now - 300, byAgent: false }
  expect(opensIn('https://accounts.google.com/o/oauth2/auth', user, now)).toBe('tab')
  // `window.open()` first and the address a moment later, as many sign-ins do it.
  for (const url of ['', 'about:blank']) expect(opensIn(url, user, now)).toBe('tab')
  expect(opensIn('https://example.com', { at: now - 300, byAgent: true }, now)).toBe('same')
  // Like an advertisement, when the page loads or long after the press.
  expect(opensIn('https://example.com', undefined, now)).toBeNull()
  expect(opensIn('https://example.com', { at: now - PRESS_MS - 1, byAgent: false }, now)).toBeNull()
  for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'vecdo-page://page/1', 'chrome://settings'])
    expect(opensIn(url, user, now)).toBeNull()
})

test('the window of a sign-in is a tab beside the page that opened it, which shows again when it closes itself', () => {
  const pages = new Browsed()
  pages.opened('shop', 'sign-in', true)
  expect(pages.pages('shop')).toEqual({ extra: ['sign-in'], selected: 'sign-in' })
  // The page for the agent is the first one, also for what that window opens.
  pages.opened('sign-in', 'help', true)
  expect(pages.pages('shop')).toEqual({ extra: ['sign-in', 'help'], selected: 'help' })
  pages.closed('help')
  expect(pages.pages('shop').selected).toBe('sign-in')
  pages.closed('sign-in')
  expect(pages.pages('shop')).toEqual({ extra: [], selected: null })

  // Opened from another tab, it goes back to that one and not to its neighbour.
  const first = pages.add('shop')
  const second = pages.add('shop')
  pages.select('shop', first)
  pages.opened(first, 'sign-in', true)
  expect(pages.pages('shop')).toEqual({ extra: [first, 'sign-in', second], selected: 'sign-in' })
  pages.closed('sign-in')
  expect(pages.pages('shop')).toEqual({ extra: [first, second], selected: first })

  // What opens behind, or from a page that the user does not look at, takes nothing from the screen.
  pages.opened(first, 'behind', false)
  pages.opened(second, 'elsewhere', true)
  expect(pages.pages('shop').selected).toBe(first)
  // A page that is not there, like one that the user closed a moment before.
  pages.closed('gone')
  expect(pages.pages('shop').extra).toEqual([first, 'behind', second, 'elsewhere'])
})

test('the panel is wider for the browser, within bounds', () => {
  expect(browserWidth(960)).toBe(440)
  expect(browserWidth(1440)).toBe(605)
  expect(browserWidth(2560)).toBe(760)
})

const store = new Map<string, string>()
beforeEach(() => {
  store.clear()
  Object.assign(globalThis, {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    },
  })
})

test('the page of each task comes back after a restart, and closing its Browser tab forgets it', () => {
  expect(lastAddress('task-1')).toBeNull()
  keepAddress('task-1', 'http://localhost:3000/settings')
  keepAddress('task-2', 'https://example.com/')
  keepAddress('task-2', 'about:blank')
  keepAddress('task-3', 'file:///etc/hosts')
  expect(lastAddress('task-1')).toBe('http://localhost:3000/settings')
  expect(lastAddress('task-2')).toBe('https://example.com/')
  expect(lastAddress('task-3')).toBeNull()
  forgetAddress('task-1')
  expect(lastAddress('task-1')).toBeNull()
  expect(lastAddress('task-2')).toBe('https://example.com/')
})

test('⌘R reloads the page, ⌘[ and ⌘] go back and forward, and Ctrl, F5 and Alt with the arrows elsewhere', () => {
  const press = (code: string, keys: Partial<PressedKey> = {}): PressedKey => ({
    ...{ key: '', code, meta: true, control: false, shift: false, alt: false },
    ...keys,
  })
  expect(pageKey(press('KeyR'), true)).toBe('reload')
  expect(pageKey(press('BracketLeft'), true)).toBe('back')
  expect(pageKey(press('BracketRight'), true)).toBe('forward')
  expect(pageKey(press('F5', { meta: false }), true)).toBe('reload')
  expect(pageKey(press('KeyR', { meta: false, control: true }), false)).toBe('reload')
  expect(pageKey(press('ArrowLeft', { meta: false, alt: true }), false)).toBe('back')
  // ⇧⌘[ is the tab before, ⌘R with Shift is not a reload, and a page keeps its own keys.
  expect(pageKey(press('BracketLeft', { shift: true }), true)).toBeNull()
  expect(pageKey(press('KeyR', { shift: true }), true)).toBeNull()
  expect(pageKey(press('KeyC'), true)).toBeNull()
  expect(pageKey(press('ArrowLeft', { meta: false, alt: true }), true)).toBeNull()
})

test('the browser offers to bring in sign-ins until the user says Not now or brings some in', () => {
  expect(offersImport()).toBe(true)
  answerImportOffer('not now')
  expect(offersImport()).toBe(false)
  store.clear()
  answerImportOffer('brought in')
  expect(offersImport()).toBe(false)
})

test('extra browser tabs stay live per task without redirecting the agent or losing unread activity', () => {
  const pages = new Browsed()
  pages.watch('task')
  const a = pages.add('task')
  const b = pages.add('task')
  const c = pages.add('another')
  expect(isBrowserTab(a)).toBe(true)
  expect(pages.keep(['task', 'another'])).toEqual(['task', a, b, 'another', c])
  pages.select('task', c)
  expect(pages.pages('task').selected).toBe(b)
  pages.used('task', { action: 'look' })
  expect(pages.tabs().has('task')).toBe(true)
  pages.close('task', b)
  expect(pages.pages('task').selected).toBe(a)
  pages.select('task', 'task')
  expect(pages.tabs().has('task')).toBe(false)
  expect(pages.keep(['task'])).toEqual(['task', a])
  expect(pages.pages('another').extra).toEqual([])
  expect(pages.closeExtras('task')).toEqual([a])
  expect(pages.keep(['task'])).toEqual(['task'])
})
