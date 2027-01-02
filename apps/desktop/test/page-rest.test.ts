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
  /** The views in the window, and who has its keys. */
  const views = new Set<unknown>()
  const keys: { of: unknown } = { of: 'the window' }
  interface Frame {
    osProcessId: number
    frameTreeNodeId: number
    origin: string
  }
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
    /** Where the address leads now, when that is another one, why it does not load any more, and whether that takes long. */
    leadsTo: string | null = null
    fails: number | null = null
    isSlow = false
    frames: Frame[] = []
    /** The service workers that run, of whatever page. */
    answering: Record<number, { renderProcessId: number; scope: string }> = {}
    readonly session = { serviceWorkers: { getAllRunning: () => this.answering } }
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
          const origin = URL.canParse(contents.url) ? new URL(contents.url).origin : 'null'
          return [{ osProcessId: contents.program, frameTreeNodeId: contents.id, origin }, ...contents.frames]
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
    getProcessId = () => this.id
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
      return ''
    }
    async executeJavaScript(code: string) {
      this.scripts.push(code)
      return null
    }
    /** Its program begins as soon as something is loaded, and Chromium gives it the keys of the window that it is in. */
    begins() {
      if (this.program !== 0) return
      this.program = 2_000 + this.id + this.loads.length
      if ([...views].some((view) => (view as View).webContents === this)) keys.of = this
    }
    /** A frame comes into the page, which may close again. */
    gets(frame: Frame = { osProcessId: 7, frameTreeNodeId: 700, origin: 'https://files.example.com' }) {
      this.frames = [frame]
      this.emit('frame-created', {}, { frame: { ...frame, parent: this.mainFrame } })
    }
    arrives(url: string) {
      this.begins()
      programs.set(this.program, () => {
        this.program = 0
        this.emit('render-process-gone', {}, { reason: 'killed', exitCode: 9 })
      })
      this.url = url
      this.loads.push(url)
      this.frames = []
      this.emit('frame-created', {}, { frame: { ...this.mainFrame, parent: null } })
      this.emit('did-navigate', {}, url)
      this.emit('did-finish-load')
      this.emit('did-stop-loading')
    }
    async loadURL(url: string) {
      this.arrives(url)
    }
    reload() {
      this.begins()
      if (this.isSlow) return
      if (this.fails === null) this.arrives(this.leadsTo ?? this.url)
      else this.emit('did-fail-load', {}, this.fails, '', this.url, true)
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
  return { View, programs, computer, requests, views, keys }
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
  contentView: {
    addChildView: (view: unknown) => fake.views.add(view),
    removeChildView: (view: unknown) => fake.views.delete(view),
  },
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
  fake.views.clear()
  fake.keys.of = 'the window'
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

/** What an agent gets for a command, once it has been answered. */
async function answer(command: BrowserCommand, within = MINUTE) {
  const reply = runForAgent(browsers, 'shop', command)
  await pass(within)
  return reply
}
const LOOK: BrowserCommand = { action: 'look' }
const CAME_BACK = {
  ok: false,
  error: expect.stringMatching(/^Nothing was done .* so it loaded again .* browser_look first\.$/),
}

test.each<BrowserCommand>([
  LOOK,
  { action: 'screenshot' },
  { action: 'click', ref: 'e1' },
  { action: 'about', ref: 'e1' },
  { action: 'type', ref: 'e1', text: 'Blue', submit: true },
  { action: 'press', key: 'Enter' },
  { action: 'run', script: 'its own' },
  { action: 'history', to: 'reload' },
  { action: 'wait', text: null, seconds: 0 },
])(
  'the first command of its agent, like $action, only brings a page back that rested, and says so',
  async (command) => {
    const page = open('shop')
    await pass(5 * HOUR)
    const { length } = page.scripts
    expect(await answer(command)).toEqual(CAME_BACK)
    expect(page.loads).toEqual([SHOP, SHOP])
    // Nothing of the agent ran in it: only what watches what is typed, and what scrolls it back.
    expect(page.scripts.slice(length).every((code) => /vecdo\.escape|\[left, top\]/.test(code))).toBe(true)
    // The next one is done, and hears nothing more of it.
    expect(await answer(LOOK)).toMatchObject({ ok: true, text: '' })
  },
)

test('a page that comes back as another one, like a sign-in elsewhere, gets nothing that was meant for the one before', async () => {
  const page = open('shop')
  await pass(5 * HOUR)
  page.leadsTo = 'https://login.example.com/authorize'
  // The engine judges a command by this address, so it has to be the one on which the command works.
  expect(await answer({ action: 'where' })).toMatchObject({ url: SHOP })
  expect(await answer({ action: 'run', script: 'its own' })).toEqual(CAME_BACK)
  expect(page.scripts).not.toContain('its own')
  expect(await answer({ action: 'where' })).toMatchObject({ url: 'https://login.example.com/authorize' })
})

test('a page that is slow to come back gets nothing either, and its agent hears that in good time', async () => {
  const page = open('shop')
  await pass(5 * HOUR)
  page.isSlow = true
  for (const seconds of [10, 10]) {
    const said = await answer({ action: 'run', script: 'its own' }, seconds * 1_000 - 1)
    expect(said).toMatchObject({ ok: false, error: expect.stringContaining('It still loads') })
  }
  expect(page.scripts).not.toContain('its own')
  page.isSlow = false
  page.arrives(SHOP)
  expect(await answer({ action: 'run', script: 'its own' })).toEqual(CAME_BACK)
  expect(page.scripts).not.toContain('its own')
  expect(await answer({ action: 'run', script: 'its own' })).toMatchObject({ ok: true })
  expect(page.scripts).toContain('its own')
})

test('its agent hears it also when the user looked at the page first, and not once they went to another address', async () => {
  const page = open('shop')
  await pass(5 * HOUR)
  browsers.place('shop', PANEL)
  browsers.place(null, null)
  expect(page.loads).toHaveLength(2)
  expect(await answer(LOOK)).toEqual(CAME_BACK)
  expect(page.loads).toHaveLength(2)
  await pass(5 * HOUR)
  browsers.place('shop', PANEL)
  browsers.go('shop', 'http://localhost:3000/cart')
  expect(await answer(LOOK)).toMatchObject({ ok: true, url: 'http://localhost:3000/cart' })
})

test('a page that cannot come back says why', async () => {
  const page = open('shop')
  await pass(5 * HOUR)
  page.fails = -102
  const said = await answer(LOOK)
  expect(said).toMatchObject({ ok: false, error: expect.stringContaining('Nothing answers at localhost:3000.') })
  // Stopped by the user while it loads, or with a server that has nothing there any more, it is as one that stopped by
  // itself, though Electron says that its program runs.
  page.fails = null
  page.arrives(SHOP)
  await pass(5 * HOUR)
  page.isSlow = true
  browsers.place('shop', PANEL)
  page.emit('did-stop-loading')
  expect(page.isCrashed()).toBe(false)
  expect(browsers.problem('shop')).toContain('The page stopped')
  // What is stopped later in a page that is there is nothing of that.
  page.arrives(SHOP)
  browsers.act('shop', 'reload')
  page.emit('did-start-loading')
  page.emit('did-stop-loading')
  expect(browsers.problem('shop')).toBeNull()
})

test.each<[string, () => unknown]>([
  ['the user looks at it', () => browsers.place('shop', PANEL)],
  ['the user goes back in it', () => browsers.act('shop', 'back')],
  ['its agent looks at it', () => answer(LOOK)],
  ['its agent opens an address in it', () => answer({ action: 'open', url: 'http://localhost:3000/cart' })],
])('a page takes no keys from what the user writes when it comes back because %s', async (_why, comesBack) => {
  const page = open('shop')
  browsers.go('shop', SHOP)
  await pass(5 * HOUR)
  expect(page.isCrashed()).toBe(true)
  await comesBack()
  await pass(MINUTE)
  expect(page.isCrashed()).toBe(false)
  expect(fake.keys.of).toBe('the window')
  // It is in the window again.
  expect(fake.views.size).toBe(1)
})

test('what is opened in the moment in which its program ends is what comes, also when it is shown meanwhile', async () => {
  const page = open('shop')
  ends = 10 * MINUTE
  await pass(4 * HOUR + MINUTE)
  expect(ended).toHaveLength(1)
  browsers.go('shop', 'http://localhost:3000/cart')
  browsers.place('shop', PANEL)
  await pass(20 * MINUTE)
  expect(page.loads).toEqual([SHOP, 'http://localhost:3000/cart'])
  expect(fake.keys.of).toBe('the window')
  // Its agent asked for none of the page before, so nothing of it is told.
  expect(await answer(LOOK)).toMatchObject({ ok: true, url: 'http://localhost:3000/cart' })
})

test('a page that was closed while its agent waits for it is not there any more', async () => {
  const page = open('shop')
  await pass(5 * HOUR)
  page.isSlow = true
  const look = runForAgent(browsers, 'shop', LOOK)
  await pass(1_000)
  browsers.close('shop')
  await pass(MINUTE)
  expect(await look).toMatchObject({ ok: false, error: expect.stringContaining('The user closed the browser') })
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
/** What the mouse does, each at a place from the left, as Electron tells it: without `modifiers`. */
const mouse = (page: Page, ...does: [type: string, x: number, button?: string][]) => {
  for (const [type, x, button = 'left'] of does) page.emit('input-event', {}, { type, x, y: 10, button, clickCount: 1 })
}
/** A finger comes down in the page, and then this. */
const touches = (page: Page, ...then: string[]) => {
  for (const type of ['touchStart', ...then]) page.emit('input-event', {}, { type })
}
const PRESSED = { pressed: true, holds: false, x: 0, y: 0 }
const STAYS: [string, (page: Page) => void][] = [
  ['the panel shows it', () => browsers.place('shop', PANEL)],
  ['a menu covers it in the panel', () => browsers.place('shop', null)],
  ['its agent works, or waits for an answer', () => browsers.atWork(['shop'])],
  ['it still loads', (page) => Object.assign(page, { loading: true })],
  ['it plays something', (page) => Object.assign(page, { audible: true })],
  ['its DevTools are open', (page) => Object.assign(page, { tools: true })],
  ['the user wrote in it', (page) => page.emit('before-input-event', ...key({ key: 'a' }))],
  ['the user drew in it', (page) => mouse(page, ['mouseDown', 10], ['mouseMove', 30], ['mouseUp', 30])],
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
      mouse(page, ['mouseDown', 10])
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
      page.says = PRESSED
      page.gets()
    },
  ],
  [
    'somebody picked something in a frame of it that has closed since',
    (page) => {
      page.says = PRESSED
      page.gets()
      page.frames = []
    },
  ],
  [
    'somebody pressed something in it, and Electron did not say which frame came',
    (page) => {
      page.says = PRESSED
      page.emit('frame-created', {}, { frame: null })
    },
  ],
  ['pages of its site work together', (page) => (page.workers = [{ url: 'http://localhost:3000/worker.js' }])],
  [
    'a frame of another page is in its program',
    (page) => {
      open('other').gets({ osProcessId: page.program, frameTreeNodeId: 700, origin: 'http://localhost:3000' })
      browsers.place('other', PANEL)
    },
  ],
  [
    'a service worker runs in its program that answers the requests of another page',
    (page) => {
      open('other', 'http://localhost:5174/')
      browsers.place('other', PANEL)
      page.answering = { 3: { renderProcessId: page.id, scope: 'http://localhost:5174/' } }
    },
  ],
  [
    'a service worker runs in its program that answers those of a frame of another page',
    (page) => {
      const other = open('other', 'http://localhost:5174/')
      browsers.place('other', PANEL)
      other.gets({ osProcessId: 7, frameTreeNodeId: 700, origin: 'http://localhost:6006' })
      page.answering = { 3: { renderProcessId: page.id, scope: 'http://localhost:6006/app/' } }
    },
  ],
  ['the window of a sign-in that it opened is still there', (page) => (open('sign-in').opener = page.mainFrame)],
  [
    'one that a frame of it opened is still there',
    (page) => {
      page.gets()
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

test('a page that somebody pressed rests, and so does one with a frame that nobody pressed', async () => {
  open('pressed').says = PRESSED
  open('framed').gets()
  // And one that had a frame before the page that is there now.
  const later = open('later')
  later.says = PRESSED
  later.gets()
  later.arrives('http://localhost:3000/cart')
  // Electron tells of the page itself as of a frame too.
  later.emit('frame-created', {}, { frame: { ...later.mainFrame, parent: null } })
  await pass(5 * HOUR)
  expect(ended).toHaveLength(3)
})

test('a service worker holds its page only while it runs there and answers another page that is there', async () => {
  const shown = open('shown')
  const own = open('own', 'http://localhost:4000/')
  own.answering = { 3: { renderProcessId: own.id, scope: 'http://localhost:4000/' } }
  const elsewhere = open('elsewhere', 'http://localhost:5000/')
  elsewhere.answering = { 3: { renderProcessId: shown.id, scope: SHOP } }
  // That of a page that rests itself by then.
  open('before', 'http://localhost:6000/')
  const last = open('last', 'http://localhost:7000/')
  last.answering = { 3: { renderProcessId: last.id, scope: 'http://localhost:6000/' } }
  browsers.place('shown', PANEL)
  await pass(5 * HOUR)
  expect(ended).toHaveLength(4)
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
  mouse(page, ['mouseDown', 10], ['mouseMove', 14], ['mouseUp', 14], ['mouseMove', 300, 'none'])
  // One of which nobody heard that the button came up, like after something was dragged out of the page.
  mouse(page, ['mouseDown', 10], ['mouseMove', 14, 'none'], ['mouseMove', 300, 'none'])
  mouse(page, ['mouseDown', 10, 'right'], ['mouseMove', 300, 'right'], ['mouseUp', 300, 'right'])
  // And one that says nothing of a button.
  mouse(page, ['mouseDown', 10], ['mouseUp', 10])
  page.emit('input-event', {}, { type: 'mouseMove', x: 300, y: 10 })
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

test('a page that answers late, as on a busy computer, rests all the same', async () => {
  const page = open('shop')
  const late = (answer: unknown) => () => new Promise((resolve) => setTimeout(() => resolve(answer), 20_000))
  page.says = late({ pressed: false, holds: false, x: 0, y: 0 })
  page.loses = late(false)
  await pass(4 * HOUR + 6 * MINUTE)
  expect(ended).toHaveLength(1)
})

test('what the page before it said does not hold the one that came meanwhile', async () => {
  const page = open('shop')
  page.loses = () => new Promise((resolve) => setTimeout(() => resolve(true), 20_000))
  await pass(4 * HOUR + 5_000)
  page.loses = false
  page.arrives('http://localhost:3000/cart')
  await pass(HOUR)
  expect(ended).toHaveLength(1)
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
