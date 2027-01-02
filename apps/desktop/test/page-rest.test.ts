import type { BrowserCommand } from '@vecdo/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

// Pages of the browser that nobody uses rest: their programs end, so that they give their memory back, and they load
// again when somebody comes back to them. With an Electron of its own, because these are hours; the same pages in
// Electron itself are in scripts/browser-test.mjs.

const fake = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events')
  /** What each program is, as the system knows them: ending one ends its page, a moment later. */
  const programs = new Map<number, () => void>()
  const computer = { online: true }
  class Contents extends EventEmitter {
    static next = 1
    readonly id = Contents.next++
    program = 1_000 + this.id
    url = ''
    /** What was loaded into it, and what its scripts were. */
    loads: string[] = []
    scripts: string[] = []
    audible = false
    loading = false
    tools = false
    workers: { url: string }[] = []
    /** What it says before it rests, and whether it says that leaving it would lose something. */
    says: unknown = { pressed: false, holds: false, x: 0, y: 0 }
    loses: unknown = false
    /** What it says of the field into which an agent wants to type. */
    field: unknown = { ready: true }
    /** What it says of an element that an agent names. */
    point: unknown = ''
    frames: { osProcessId: number; frameTreeNodeId: number }[] = []
    /** The frame that opened it, while that is there and the two can talk to each other. */
    opener: { frameTreeNodeId: number } | null = null
    readonly mainFrame = (() => {
      const contents = this
      return {
        frameTreeNodeId: contents.id,
        get frames() {
          return contents.frames
        },
        get framesInSubtree() {
          return [{ osProcessId: contents.program, frameTreeNodeId: contents.id }, ...contents.frames]
        },
      }
    })()
    readonly debugger = { isAttached: () => true, attach() {}, sendCommand: async () => ({}) }
    readonly navigationHistory = {
      canGoBack: () => this.loads.length > 1,
      canGoForward: () => false,
      goBack: () => this.arrives(this.loads[0] ?? ''),
      goForward() {},
      getActiveIndex: () => 0,
      getEntryAtIndex: () => undefined,
      removeEntryAtIndex: () => false,
    }
    capturePage = async () => ({ isEmpty: () => true })
    getURL = () => this.url
    getTitle = () => `Title of ${this.url}`
    isLoading = () => this.loading
    isDestroyed = () => false
    isCrashed = () => this.program === 0
    isCurrentlyAudible = () => this.audible
    isDevToolsOpened = () => this.tools
    getOSProcessId = () => this.program
    getAllSharedWorkers = () => this.workers
    setWindowOpenHandler() {}
    focus() {}
    close() {
      programs.delete(this.program)
    }
    async executeJavaScriptInIsolatedWorld(_world: number, scripts: { code: string }[] = []) {
      const code = scripts[0]?.code ?? ''
      if (this.program === 0) throw new Error('No program runs this page')
      this.scripts.push(code)
      if (code.includes('hasBeenActive')) return typeof this.says === 'function' ? this.says() : this.says
      if (code.includes('initEvent')) return typeof this.loses === 'function' ? this.loses() : this.loses
      if (code.includes('not a field to type into')) return this.field
      if (code.includes('const about = (element)')) return this.point
      return ''
    }
    async executeJavaScript(code: string) {
      this.scripts.push(code)
      return null
    }
    arrives(url: string) {
      if (this.program === 0) this.program = 2_000 + this.id + this.loads.length
      programs.set(this.program, () => {
        this.program = 0
        this.emit('render-process-gone', {}, { reason: 'killed', exitCode: 9 })
      })
      this.url = url
      this.loads.push(url)
      this.emit('did-navigate', {}, url)
      this.emit('did-finish-load')
      this.emit('did-stop-loading')
    }
    async loadURL(url: string) {
      this.arrives(url)
    }
    reload() {
      this.arrives(this.url)
    }
  }
  class View {
    static made: View[] = []
    visible = true
    readonly webContents = new Contents()
    constructor() {
      View.made.push(this)
    }
    setBackgroundColor() {}
    setBorderRadius() {}
    setVisible(visible: boolean) {
      this.visible = visible
    }
    getVisible = () => this.visible
    setBounds() {}
    getBounds = () => ({ x: 0, y: 0, width: 500, height: 400 })
  }
  /** The one listener of each kind that the storage of the browser has. */
  const requests: Record<string, (details: Record<string, unknown>) => void> = {}
  return { View, programs, computer, requests }
})

vi.mock('electron', () => {
  const hear = (name: string) => (first: unknown, second?: unknown) => {
    fake.requests[name] = (second ?? first) as (details: Record<string, unknown>) => void
  }
  return {
    app: { isReady: () => true },
    WebContentsView: fake.View,
    clipboard: {},
    Menu: { buildFromTemplate: () => ({ popup() {} }) },
    nativeImage: { createEmpty: () => ({ isEmpty: () => true }) },
    net: { isOnline: () => fake.computer.online },
    session: {
      fromPartition: () => ({
        on() {},
        setPermissionRequestHandler() {},
        setPermissionCheckHandler() {},
        getUserAgent: () => '',
        setUserAgent() {},
        webRequest: {
          onBeforeSendHeaders: hear('before'),
          onCompleted: hear('completed'),
          onErrorOccurred: hear('error'),
          onResponseStarted: hear('response'),
        },
      }),
    },
    shell: { openExternal() {} },
  }
})

const { runForAgent } = await import('../src/main/agent-browser.ts')
const { Browsers, setUpBrowserSession } = await import('../src/main/browser.ts')
const { mayWrite } = await import('../src/main/page-rest.ts')
const { filledScript } = await import('../src/main/page-scripts.ts')

const window = {
  contentView: { addChildView() {}, removeChildView() {} },
  webContents: { send() {}, getZoomFactor: () => 1, focus() {} },
  getContentSize: () => [1440, 900],
  isDestroyed: () => false,
  isFocused: () => true,
}
const PANEL = { x: 10, y: 10, width: 500, height: 400 }
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const SHOP = 'http://localhost:3000/shop'

let browsers: InstanceType<typeof Browsers>
/** The programs that Vecdo ended, in the order in which it did. */
let ended: number[]
/** How long the system needs to end one. */
let ends: number
beforeEach(() => {
  vi.useFakeTimers()
  fake.View.made = []
  fake.programs.clear()
  fake.computer.online = true
  ended = []
  ends = 20
  vi.spyOn(process, 'kill').mockImplementation((program, signal) => {
    expect(signal).toBe('SIGKILL')
    const end = fake.programs.get(program)
    if (!end) throw new Error(`Vecdo would have ended ${program}, which is no page`)
    ended.push(program)
    setTimeout(end, ends)
    return true
  })
  browsers = new Browsers(window as never)
})
afterEach(() => {
  browsers.closeAll()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

/** A page that an address was opened in, which nobody sees. */
function open(tab: string, url = SHOP) {
  browsers.go(tab, url)
  const contents: unknown = browsers.existing(tab)
  const view = fake.View.made.find(({ webContents }) => webContents === contents)
  if (!view) throw new Error(`No page for ${tab}`)
  browsers.place(null, null)
  return view.webContents
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

test('a page that nobody used for 4 hours gives its program back, and keeps its tab without a word of a problem', async () => {
  const page = open('shop')
  const { program } = page
  await pass(4 * HOUR - MINUTE)
  expect(ended).toEqual([])
  await pass(6 * MINUTE)
  expect(ended).toEqual([program])
  expect(page.isCrashed()).toBe(true)
  expect(browsers.state('shop')).toMatchObject({ url: SHOP, title: `Title of ${SHOP}`, problem: null })
  // It rests once, and nothing loads it again by itself.
  await pass(24 * HOUR)
  expect(ended).toHaveLength(1)
  expect(page.loads).toEqual([SHOP])
})

test('it loads again, where it was scrolled to, once somebody looks at it', async () => {
  const page = open('shop')
  page.says = { pressed: true, holds: false, x: 0, y: 1_250 }
  await pass(5 * HOUR)
  expect(ended).toHaveLength(1)
  browsers.place('shop', PANEL)
  await pass(0)
  expect(page.loads).toEqual([SHOP, SHOP])
  expect(page.scripts.at(-1)).toContain('[left, top] = [0, 1250]')
  // From then on it is a page like any other: it stays while it is seen, and rests again 4 hours after that.
  await pass(9 * HOUR)
  expect(ended).toHaveLength(1)
  browsers.place(null, null)
  await pass(4 * HOUR - MINUTE)
  expect(ended).toHaveLength(1)
  await pass(6 * MINUTE)
  expect(ended).toHaveLength(2)
})

test('a menu over the place where it would be shown loads it again too', async () => {
  const page = open('shop')
  await pass(5 * HOUR)
  browsers.place('shop', null)
  await pass(0)
  expect(page.loads).toHaveLength(2)
})

test('Back, Forward and Reload of the page that rests go where they lead, and so does another address', async () => {
  const page = open('shop', 'http://localhost:3000/')
  browsers.go('shop', SHOP)
  await pass(5 * HOUR)
  expect(ended).toHaveLength(1)
  browsers.act('shop', 'back')
  await pass(0)
  expect(page.loads.slice(2)).toEqual(['http://localhost:3000/'])
  await pass(5 * HOUR)
  expect(ended).toHaveLength(2)
  browsers.go('shop', 'http://localhost:3000/cart')
  await pass(0)
  // Not first the one that was there.
  expect(page.loads.slice(3)).toEqual(['http://localhost:3000/cart'])
})

test('its agent finds the page loaded again, and hears that what was open in it is gone', async () => {
  const page = open('shop')
  await pass(5 * HOUR)
  const look = runForAgent(browsers, 'shop', { action: 'look' })
  await pass(MINUTE)
  expect(await look).toMatchObject({ ok: true, url: SHOP, text: expect.stringContaining('so it loaded again') })
  expect(page.loads).toHaveLength(2)
  // Only once: the next answer is about the page alone.
  const next = runForAgent(browsers, 'shop', { action: 'look' })
  await pass(MINUTE)
  expect(await next).toMatchObject({ ok: true, text: '' })
})

test.each<[string, BrowserCommand, string]>([
  ['a script gives its result', { action: 'run', script: 'its own' }, 'null'],
  ['a click finds its element no more', { action: 'click', ref: 'e1' }, 'There is no such element'],
  ['what the engine asks before a click finds it no more', { action: 'about', ref: 'e1' }, 'There is no such element'],
])('its agent hears it also when %s', async (_what, command, answer) => {
  const page = open('shop')
  page.point = { missing: true }
  await pass(5 * HOUR)
  const reply = runForAgent(browsers, 'shop', command)
  await pass(MINUTE)
  const said = await reply
  expect(said.ok ? said.text : said.error).toMatch(new RegExp(`so it loaded again.*\n\n${answer}`))
})

test('its agent hears it with what it reads itself, also when the user looked at the page first', async () => {
  const page = open('shop')
  page.point = { about: '{}' }
  await pass(5 * HOUR)
  browsers.place('shop', PANEL)
  browsers.place(null, null)
  // These two only the engine reads.
  expect(await runForAgent(browsers, 'shop', { action: 'where' })).toMatchObject({ text: '' })
  const about = runForAgent(browsers, 'shop', { action: 'about', ref: 'e1' })
  await pass(MINUTE)
  expect(await about).toMatchObject({ ok: true, text: '{}' })
  const logs = runForAgent(browsers, 'shop', { action: 'logs' })
  await pass(MINUTE)
  expect(await logs).toMatchObject({ ok: true, text: expect.stringContaining('so it loaded again') })
  // Where the user went to another address meanwhile, nothing of it is left to tell.
  await pass(5 * HOUR)
  browsers.place('shop', PANEL)
  browsers.go('shop', 'http://localhost:3000/cart')
  const look = runForAgent(browsers, 'shop', { action: 'look' })
  await pass(MINUTE)
  expect(await look).toMatchObject({ ok: true, url: 'http://localhost:3000/cart', text: '' })
})

test('to ask where the page is, or what its console said, loads nothing', async () => {
  const page = open('shop')
  page.emit('console-message', { level: 'error', message: 'No stock', lineNumber: 1, sourceId: '' })
  await pass(5 * HOUR)
  const where = await runForAgent(browsers, 'shop', { action: 'where' })
  expect(where).toMatchObject({ ok: true, url: SHOP })
  const logs = runForAgent(browsers, 'shop', { action: 'logs' })
  await pass(MINUTE)
  expect(await logs).toMatchObject({ ok: true, text: expect.stringContaining('No stock') })
  expect(page.loads).toHaveLength(1)
})

test('an agent that opens an address in it gets that one, and not the one before it first', async () => {
  const page = open('shop')
  await pass(5 * HOUR)
  const opened = runForAgent(browsers, 'shop', { action: 'open', url: 'http://localhost:3000/cart' })
  await pass(MINUTE)
  expect(await opened).toMatchObject({ ok: true, url: 'http://localhost:3000/cart', text: '' })
  expect(page.loads).toEqual([SHOP, 'http://localhost:3000/cart'])
})

type Page = ReturnType<typeof open>
const agent = (command: BrowserCommand) => runForAgent(browsers, 'shop', command)
const key = (press: Record<string, unknown>) => [
  { preventDefault() {} },
  { type: 'keyDown', code: '', meta: false, control: false, shift: false, alt: false, ...press },
]
/** A finger comes down in the page, and then this. */
const touches = (page: Page, ...then: string[]) => {
  for (const type of ['touchStart', ...then]) page.emit('input-event', {}, { type })
}
const STAYS: [string, (page: Page) => void][] = [
  ['the panel shows it', () => browsers.place('shop', PANEL)],
  ['a menu covers it in the panel', () => browsers.place('shop', null)],
  ['its agent works, or waits for an answer', () => browsers.atWork(['shop'])],
  ['it still loads', (page) => Object.assign(page, { loading: true })],
  ['it plays something', (page) => Object.assign(page, { audible: true })],
  ['its DevTools are open', (page) => Object.assign(page, { tools: true })],
  ['the user wrote in it', (page) => page.emit('before-input-event', ...key({ key: 'a' }))],
  [
    'the user drew in it',
    (page) => {
      page.emit('input-event', {}, { type: 'mouseDown', x: 10, y: 10, modifiers: ['leftbuttondown'] })
      page.emit('input-event', {}, { type: 'mouseMove', x: 30, y: 10, modifiers: ['leftbuttondown'] })
    },
  ],
  [
    'the user scrolled in it with a finger, and then drew with one',
    (page) => {
      touches(page, 'touchMove', 'touchScrollStarted', 'touchMove', 'touchEnd')
      touches(page, 'touchMove', 'touchMove', 'touchEnd')
    },
  ],
  ['something was typed or chosen in it', (page) => (page.says = { pressed: true, holds: true, x: 0, y: 0 })],
  ['its agent typed something in it', () => void agent({ action: 'type', ref: 'e1', text: 'Blue', submit: false })],
  [
    'its agent chose something in it',
    (page) => {
      page.field = { chosen: true }
      void agent({ action: 'type', ref: 'e1', text: 'Blue', submit: false })
    },
  ],
  ['its agent pressed a key in it', () => void agent({ action: 'press', key: 'b' })],
  [
    'somebody pressed something in it before it had loaded, which nobody heard',
    (page) => {
      page.loading = true
      page.emit('input-event', {}, { type: 'mouseDown', x: 10, y: 10, modifiers: ['leftbuttondown'] })
      page.loading = false
    },
  ],
  [
    'a finger pressed something in it before it had loaded',
    (page) => {
      page.loading = true
      touches(page, 'touchEnd', 'gestureTap')
      page.loading = false
    },
  ],
  [
    'somebody chose with a key in it before it had loaded',
    (page) => {
      page.loading = true
      page.emit('before-input-event', ...key({ key: 'ArrowDown' }))
      page.loading = false
    },
  ],
  ['it says that something would be lost', (page) => (page.loses = true)],
  ['it does not answer, like at a question of its own', (page) => (page.says = () => new Promise(() => {}))],
  ['it stands still once it is asked whether it may go', (page) => (page.loses = () => new Promise(() => {}))],
  [
    'somebody pressed something in it and it has a frame, in which nobody sees what was put there',
    (page) => {
      page.says = { pressed: true, holds: false, x: 0, y: 0 }
      page.frames = [{ osProcessId: 7, frameTreeNodeId: 700 }]
    },
  ],
  ['pages of its site work together', (page) => (page.workers = [{ url: 'http://localhost:3000/worker.js' }])],
  [
    'a frame of another page is in its program',
    (page) => {
      open('other').frames = [{ osProcessId: page.program, frameTreeNodeId: 700 }]
      browsers.place('other', PANEL)
    },
  ],
  ['the window of a sign-in that it opened is still there', (page) => (open('sign-in').opener = page.mainFrame)],
  [
    'one that a frame of it opened is still there',
    (page) => {
      page.frames = [{ osProcessId: 7, frameTreeNodeId: 700 }]
      open('sign-in').opener = { frameTreeNodeId: 700 }
    },
  ],
  ['the page that opened it is still there', (page) => (page.opener = open('site').mainFrame)],
]
test.each(STAYS)('a page stays as it is while %s', async (_why, given) => {
  const page = open('shop')
  const { program } = page
  given(page)
  await pass(24 * HOUR)
  expect(ended).not.toContain(program)
  expect(page.loads).toHaveLength(1)
})

test('once the window of a sign-in is closed, the page that opened it rests, and it held no other one', async () => {
  const site = open('site')
  const signIn = open('sign-in')
  const other = open('other')
  signIn.opener = site.mainFrame
  const { program } = other
  await pass(5 * HOUR)
  expect(ended).toEqual([program])
  browsers.close('sign-in')
  await pass(6 * MINUTE)
  expect(ended).toEqual([program, 1_000 + site.id])
})

test('a click, and a finger or keys with which somebody reads, do not hold a page', async () => {
  const page = open('shop')
  touches(page, 'touchEnd', 'gestureTap')
  // Chromium says that it scrolls once the finger has moved a little, and the page hears of it until the end.
  touches(page, 'touchMove', 'touchScrollStarted', 'touchMove', 'touchMove', 'touchEnd')
  touches(page, 'touchMove', 'touchCancel')
  touches(page, 'touchEnd', 'gestureTap')
  page.emit('input-event', {}, { type: 'mouseDown', x: 10, y: 10, modifiers: ['leftbuttondown'] })
  page.emit('input-event', {}, { type: 'mouseMove', x: 13, y: 12, modifiers: ['leftbuttondown'] })
  page.emit('input-event', {}, { type: 'mouseMove', x: 300, y: 300 })
  for (const pressed of ['ArrowDown', 'PageDown', ' ', 'Enter', 'Tab']) {
    page.emit('before-input-event', ...key({ key: pressed }))
  }
  await pass(5 * HOUR)
  expect(ended).toHaveLength(1)
})

test.each([
  ['the user', (page: Page) => page.emit('before-input-event', ...key({ key: 'a' }))],
  ['an agent', () => agent({ action: 'type', ref: 'e1', text: 'Blue', submit: false })],
])('what %s wrote in a page holds it only until the next page comes', async (_who, write) => {
  const page = open('shop')
  void write(page)
  await pass(5 * HOUR)
  expect(ended).toEqual([])
  page.arrives('http://localhost:3000/thanks')
  await pass(5 * HOUR)
  expect(ended).toHaveLength(1)
})

test('what the fields say is looked at right before a script of an agent and right after it', async () => {
  const page = open('shop')
  void agent({ action: 'run', script: 'its own' })
  await pass(0)
  expect(page.scripts.slice(-3)).toEqual([filledScript(false), 'its own', filledScript(true)])
})

test('into a field that its agent may not fill nothing was typed, so it does not hold the page', async () => {
  const page = open('shop')
  page.field = { secret: true }
  void agent({ action: 'type', ref: 'e1', text: 'Blue', submit: false })
  await pass(5 * HOUR)
  expect(ended).toHaveLength(1)
})

test('a page that came as the answer to something that was sent is not loaded again, which would send it twice', async () => {
  // Only its listeners count here, and not how it is called.
  ;(setUpBrowserSession as (...more: string[]) => void)('app')
  const page = open('shop')
  const answer = (method: string, url: string) => {
    fake.requests.response?.({ webContentsId: page.id, method, url, resourceType: 'mainFrame' })
    page.arrives(url)
  }
  answer('POST', 'http://localhost:3000/order')
  await pass(24 * HOUR)
  expect(ended).toEqual([])
  answer('GET', 'http://localhost:3000/order/7')
  await pass(5 * HOUR)
  expect(ended).toHaveLength(1)
})

test('without a network a site stays, because it could not come back, and a page of this computer rests', async () => {
  fake.computer.online = false
  const site = open('site', 'https://example.com/')
  const own = open('shop')
  const { program } = own
  await pass(5 * HOUR)
  expect(ended).toEqual([program])
  fake.computer.online = true
  await pass(6 * MINUTE)
  expect(ended).toHaveLength(2)
  expect(site.isCrashed()).toBe(true)
})

test('used while it is asked, it stays', async () => {
  const page = open('shop')
  let answer: (says: unknown) => void = () => {}
  page.says = () => new Promise((resolve) => (answer = resolve))
  await pass(4 * HOUR + MINUTE)
  browsers.place('shop', PANEL)
  browsers.place(null, null)
  answer({ pressed: false, holds: false, x: 0, y: 0 })
  await pass(HOUR)
  expect(ended).toEqual([])
})

test('looked at while its program ends, it loads again right after that, and only once', async () => {
  const page = open('shop')
  ends = 10 * MINUTE
  await pass(4 * HOUR + MINUTE)
  expect(ended).toHaveLength(1)
  browsers.place('shop', PANEL)
  await pass(MINUTE)
  // Its program has not ended yet, so it would end with the page that came into it.
  expect(page.loads).toHaveLength(1)
  await pass(10 * MINUTE)
  expect(page.loads).toHaveLength(2)
  expect(page.isCrashed()).toBe(false)
  expect(browsers.problem('shop')).toBeNull()
})

test('a page without a program is no reason to end one: 0 would be Vecdo itself', async () => {
  const page = open('shop')
  page.getOSProcessId = () => 0
  await pass(24 * HOUR)
  expect(process.kill).not.toHaveBeenCalled()
})

test('a program that could not be ended leaves its page as it is', async () => {
  const page = open('shop')
  vi.mocked(process.kill).mockImplementation(() => {
    throw new Error('EPERM')
  })
  await pass(5 * HOUR)
  browsers.place('shop', PANEL)
  await pass(0)
  expect(page.loads).toHaveLength(1)
})

test('a page whose program stopped by itself still says so', async () => {
  const page = open('shop')
  fake.programs.get(page.program)?.()
  expect(browsers.problem('shop')).toContain('The page stopped')
  await pass(24 * HOUR)
  expect(ended).toEqual([])
})

test('the sleep of the computer does not count: who opens it in the morning finds the pages of the evening', async () => {
  open('shop')
  await pass(HOUR)
  vi.setSystemTime(Date.now() + 12 * HOUR)
  await pass(2 * HOUR)
  expect(ended).toEqual([])
  await pass(HOUR)
  expect(ended).toHaveLength(1)
})

test('a closed page is not looked at any more, nor is one of a window that closed', async () => {
  open('shop')
  open('other')
  browsers.close('shop')
  browsers.closeAll()
  await pass(24 * HOUR)
  expect(process.kill).not.toHaveBeenCalled()
})

test('which keys may have written something', () => {
  const press = { key: 'a', code: '', meta: false, control: false, shift: false, alt: false }
  const writes = (key: string, more = {}) => mayWrite({ ...press, key, ...more })
  for (const written of ['a', 'က', '/', '🙂', 'Backspace', 'Delete', 'Dead', 'Process'])
    expect(writes(written)).toBe(true)
  for (const read of [' ', 'Enter', 'Tab', 'Escape', 'ArrowDown', 'End', 'F5', 'Shift'])
    expect(writes(read)).toBe(false)
  for (const held of [{ meta: true }, { control: true }]) {
    for (const written of ['v', 'X', 'z', 'y']) expect(writes(written, held)).toBe(true)
    for (const read of ['c', 'a', 'f', 'r']) expect(writes(read, held)).toBe(false)
  }
  // AltGr, as Windows says it.
  expect(writes('@', { control: true, alt: true })).toBe(true)
})
