import { beforeEach, expect, test, vi } from 'vitest'

// The sizes that the browser of the tasks gives its pages, with an Electron of its own: when the commands of the
// DevTools protocol go out, also when Chromium answers late or not at all. scripts/browser-test.mjs checks the same
// pages in Electron itself.

const fake = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events')
  /** Who has the keys of the window: its own page, where the user writes, or one of the browser, by its id. */
  const keys = { inFront: true, at: 'the message box' as string | number }
  /** The views in the window. */
  const views = new Set<unknown>()
  /** The DevTools protocol of a page: what was sent, and how it answers. */
  class Debugger {
    attached = false
    sent: { method: string; params?: Record<string, unknown> }[] = []
    answer: (method: string) => Promise<unknown> = async () => ({})
    isAttached() {
      return this.attached
    }
    attach() {
      this.attached = true
    }
    detach() {
      this.attached = false
    }
    sendCommand(method: string, params?: Record<string, unknown>) {
      this.sent.push(params ? { method, params } : { method })
      return this.answer(method)
    }
  }
  /** A page of Electron that loads at once, with its history. */
  class Contents extends EventEmitter {
    static next = 1
    readonly id = Contents.next++
    url = ''
    destroyed = false
    readonly debugger = new Debugger()
    entries: string[] = []
    active = -1
    readonly #focusOnNavigation: boolean
    /** Whether its program has ended. */
    #crashed = false
    constructor({ focusOnNavigation = true }: { focusOnNavigation?: boolean } = {}) {
      super()
      this.#focusOnNavigation = focusOnNavigation
      this.on('render-process-gone', () => (this.#crashed = true))
    }
    isCrashed() {
      return this.#crashed
    }
    /**
     * Something is loaded. A program that had ended begins anew with that, and Chromium gives the page the keys of the
     * window in which it is, also of one behind others, whatever it was told of them (measured in 45.6.1).
     */
    #begins() {
      if (this.#crashed && [...views].some((view) => (view as View).webContents === this)) keys.at = this.id
      this.#crashed = false
    }
    readonly navigationHistory = {
      canGoBack: () => this.active > 0,
      canGoForward: () => this.active < this.entries.length - 1,
      goBack: () => this.#arrives(this.entries[--this.active] ?? ''),
      goForward: () => this.#arrives(this.entries[++this.active] ?? ''),
      getActiveIndex: () => this.active,
      getEntryAtIndex: (index: number) => (this.entries[index] ? { url: this.entries[index], title: '' } : undefined),
      removeEntryAtIndex: (index: number) => {
        if (index === this.active || !this.entries[index]) return false
        this.entries.splice(index, 1)
        if (index < this.active) this.active--
        return true
      },
    }
    pictures: (() => Promise<{ isEmpty(): boolean }>)[] = []
    capturePage = async () => (this.pictures.shift() ?? (async () => ({ isEmpty: () => false })))()
    getURL() {
      return this.url
    }
    getTitle() {
      return ''
    }
    isLoading() {
      return false
    }
    isDestroyed() {
      return this.destroyed
    }
    /** What becomes of a page that this one opens. */
    opens: (details: object) => {
      action: string
      createWindow?: (options: object) => unknown
      overrideBrowserWindowOptions?: { webPreferences?: object }
    } = () => ({ action: 'none' })
    setWindowOpenHandler(handler: typeof this.opens) {
      this.opens = handler
    }
    isFocused() {
      return keys.inFront && keys.at === this.id
    }
    /**
     * Another page has come. As Electron does it (`ReadyToCommitNavigation`, measured in 45.6.1), it takes the keys of a
     * window that has them, also while nobody sees it, unless it was told not to.
     */
    #arrives(url: string) {
      this.url = url
      if (keys.inFront && this.#focusOnNavigation) keys.at = this.id
      this.emit('did-navigate', {}, url)
    }
    async loadURL(url: string) {
      this.#begins()
      this.entries = [...this.entries.slice(0, this.active + 1), url]
      this.active = this.entries.length - 1
      this.#arrives(url)
    }
    reload() {
      this.#begins()
      this.#arrives(this.url)
    }
    focus() {
      keys.at = this.id
    }
    close() {
      this.destroyed = true
    }
  }
  /** A view of a page in the window, visible until it is hidden, without a size until it gets bounds. */
  class View {
    static made: View[] = []
    visible = true
    bounds = { x: 0, y: 0, width: 0, height: 0 }
    readonly #contents: Contents
    constructor({
      webPreferences,
      webContents,
    }: {
      webPreferences?: { focusOnNavigation?: boolean }
      webContents?: Contents
    } = {}) {
      this.#contents = webContents ?? new Contents(webPreferences)
      View.made.push(this)
    }
    /** Electron has none any more once the page is gone, whatever its types say (measured in 45.6.1). */
    get webContents(): Contents {
      return (this.#contents.destroyed ? undefined : this.#contents) as Contents
    }
    setBackgroundColor() {}
    setBorderRadius() {}
    setVisible(visible: boolean) {
      this.visible = visible
    }
    getVisible() {
      return this.visible
    }
    setBounds(bounds: { x: number; y: number; width: number; height: number }) {
      this.bounds = bounds
    }
    getBounds() {
      return this.bounds
    }
  }
  return { View, Contents, keys, views }
})

/** Whether the app is ready, and what reached the storage of the browser: Electron throws for it before ready. */
const electron = vi.hoisted(() => ({
  ...{ ready: true, asked: 0, flushed: 0, cleared: 0 },
  ...{ agent: 'Mozilla/5.0 (X) Vecdo/0.1.11 Chrome/156.0.8078.129 Electron/45.6.1 Safari/537.36', switches: [''] },
}))
vi.mock('electron', () => ({
  app: {
    isReady: () => electron.ready,
    getVersion: () => '0.1.11',
    get userAgentFallback() {
      return electron.agent
    },
    set userAgentFallback(agent: string) {
      electron.agent = agent
    },
    commandLine: { appendSwitch: (name: string, value: string) => void electron.switches.push(`${name}=${value}`) },
  },
  WebContentsView: fake.View,
  clipboard: {},
  Menu: { buildFromTemplate: () => ({ popup() {} }) },
  nativeImage: { createEmpty: () => ({ isEmpty: () => true }) },
  session: {
    fromPartition: () => {
      electron.asked++
      if (!electron.ready) throw new TypeError('Session can only be received when app is ready')
      return {
        cookies: { flushStore: async () => void electron.flushed++ },
        clearStorageData: async () => void electron.cleared++,
        clearCache: async () => {},
        clearAuthCache: async () => {},
      }
    },
  },
  shell: { openExternal() {} },
}))

const { Browsers, clearBrowsingData, keepBrowsingData, nameBrowser } = await import('../src/main/browser.ts')

/** What the window of Vecdo was told. */
const sent: unknown[][] = []
const window = {
  contentView: {
    addChildView: (view: unknown) => fake.views.add(view),
    removeChildView: (view: unknown) => fake.views.delete(view),
  },
  webContents: {
    send: (name: string, ...args: unknown[]) => void sent.push([name, ...args]),
    getZoomFactor: () => 1,
    focus() {
      fake.keys.at = 'the message box'
    },
  },
  getContentSize: () => [1440, 900],
  isDestroyed: () => false,
  isFocused: () => fake.keys.inFront,
}
const LAPTOP = { width: 1280, height: 800, deviceScaleFactor: 0, mobile: false }
const PANEL = { x: 10, y: 10, width: 500, height: 400 }
/** How long a hidden page keeps the size of the panel in these tests. */
const SETTLE = 40
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

let browsers: InstanceType<typeof Browsers>
beforeEach(() => {
  fake.View.made = []
  fake.views.clear()
  sent.length = 0
  Object.assign(fake.keys, { inFront: true, at: 'the message box' })
  browsers = new Browsers(window as never, { devtoolsMs: 30, settleMs: SETTLE })
})

/** The page of a task and what its DevTools protocol was sent, without the focus that every page gets first. */
function pageOf(tab: string) {
  const contents: unknown = browsers.existing(tab)
  const view = fake.View.made.find(({ webContents }) => webContents === contents)
  if (!view) throw new Error(`No page for ${tab}`)
  const sizes = () =>
    view.webContents.debugger.sent
      .filter(({ method }) => method !== 'Emulation.setFocusEmulationEnabled')
      .map(({ method, params }) => (method === 'Emulation.clearDeviceMetricsOverride' ? 'own size' : params))
  return { view, contents: view.webContents, sizes }
}

test('before the app is ready the data of the browser is neither kept nor cleared, as when a second Vecdo quits at once', async () => {
  electron.ready = false
  try {
    await expect(keepBrowsingData()).resolves.toBeUndefined()
    await expect(clearBrowsingData()).resolves.toBeUndefined()
    expect(electron.asked).toBe(0)
  } finally {
    electron.ready = true
  }
  // Once it is ready, both reach the storage.
  await keepBrowsingData()
  await clearBrowsingData()
  expect(electron).toMatchObject({ asked: 2, flushed: 1, cleared: 1 })
})

test('a page of the user alone is never sized: no DevTools protocol for it', async () => {
  browsers.go('mine', 'http://localhost:3000/')
  const { contents } = pageOf('mine')
  browsers.place('mine', PANEL)
  browsers.place(null, null)
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(contents.debugger.attached).toBe(false)
})

test('the first page that an agent opens hidden gets the size of a laptop before it loads, and Back skips the empty one', async () => {
  await browsers.open('shop', 'http://localhost:3000/cart')
  const { contents, sizes } = pageOf('shop')
  // The size went out on the empty page, before the address came.
  expect(sizes()).toEqual([LAPTOP])
  expect(contents.entries).toEqual(['http://localhost:3000/cart'])
  expect(contents.navigationHistory.canGoBack()).toBe(false)
  // Once the panel shows it, it takes the size of the panel; hidden again, that of a laptop, at once when the agent acts.
  browsers.place('shop', PANEL)
  await browsers.drive('shop')
  browsers.place(null, null)
  await browsers.drive('shop')
  expect(sizes()).toEqual([LAPTOP, 'own size', LAPTOP])
})

test('a size that Chromium answers late still counts: the panel takes it away when it shows the page', async () => {
  // The renderer is busy, like with a big first script, when the size of a laptop goes out: no answer in time. Chromium
  // takes it once the page is free, so it counts as asked.
  browsers.page('busy')
  const { contents, sizes } = pageOf('busy')
  contents.debugger.answer = (method) =>
    method === 'Emulation.setDeviceMetricsOverride' ? new Promise(() => {}) : Promise.resolve({})
  await browsers.open('busy', 'http://localhost:3000/')
  expect(sizes().every((size) => size !== 'own size')).toBe(true)
  // The user opens the panel: its size replaces the one that came late.
  browsers.place('busy', PANEL)
  await browsers.drive('busy')
  expect(sizes().at(-1)).toBe('own size')
  // Answered now: nothing more goes out while shown, and hidden again it gets the size of a laptop once.
  contents.debugger.answer = async () => ({})
  const count = sizes().length
  await browsers.drive('busy')
  expect(sizes().length).toBe(count)
  browsers.place(null, null)
  await browsers.drive('busy')
  await browsers.drive('busy')
  expect(sizes().slice(count)).toEqual([LAPTOP])
})

test('a size without an answer is asked again by the next fit, until it is answered', async () => {
  browsers.page('flaky')
  const { contents, sizes } = pageOf('flaky')
  let fail = true
  contents.debugger.answer = async (method) => {
    if (method === 'Emulation.setDeviceMetricsOverride' && fail) throw new Error('Target closed')
    return {}
  }
  await browsers.open('flaky', 'http://localhost:3000/')
  const failed = sizes().length
  expect(failed).toBeGreaterThan(0)
  fail = false
  await browsers.drive('flaky')
  expect(sizes()).toHaveLength(failed + 1)
  expect(sizes().at(-1)).toEqual(LAPTOP)
  await browsers.drive('flaky')
  expect(sizes()).toHaveLength(failed + 1)
})

test('a panel that closes while it slides in leaves the page the size of a laptop, not that of a frame', async () => {
  await browsers.open('quick', 'http://localhost:3000/')
  const { view, sizes } = pageOf('quick')
  // A frame of the panel 37 wide, then ⇧⌘B again at once: the size of the laptop never went.
  browsers.place('quick', { ...PANEL, width: 37 })
  browsers.place(null, null)
  expect(view.bounds.width).toBe(37)
  await pause(SETTLE * 4)
  expect(sizes()).toEqual([LAPTOP])
  // Shown long enough at 37 to take that width: hidden, by itself it gets the size of a laptop again.
  browsers.place('quick', { ...PANEL, width: 37 })
  await browsers.drive('quick')
  expect(sizes().at(-1)).toBe('own size')
  browsers.place(null, null)
  await pause(SETTLE * 4)
  expect(sizes()).toEqual([LAPTOP, 'own size', LAPTOP])
})

test('a page hidden only a moment, like under a menu, is not resized', async () => {
  await browsers.open('menu', 'http://localhost:3000/')
  const { sizes } = pageOf('menu')
  browsers.place('menu', PANEL)
  await browsers.drive('menu')
  expect(sizes()).toEqual([LAPTOP, 'own size'])
  browsers.place(null, null)
  await pause(SETTLE / 4)
  browsers.place('menu', PANEL)
  await pause(SETTLE * 4)
  await browsers.drive('menu')
  expect(sizes()).toEqual([LAPTOP, 'own size'])
})

const failing = async (): Promise<{ isEmpty(): boolean }> => {
  throw new Error('Current display surface not available for capture')
}

test('a hidden page whose picture does not come draws again at the size of a laptop, which it keeps', async () => {
  await browsers.open('shot', 'http://localhost:3000/')
  const { contents, sizes } = pageOf('shot')
  contents.pictures = [failing, failing, failing]
  const picture = await browsers.picture('shot', Date.now() + 5_000)
  expect(picture?.isEmpty()).toBe(false)
  await pause(SETTLE)
  expect(sizes()).toEqual([LAPTOP, LAPTOP])
})

test('a page in the panel whose picture does not come, like with the window closed, gets its own size back after it', async () => {
  await browsers.open('window', 'http://localhost:3000/')
  const { contents, sizes } = pageOf('window')
  browsers.place('window', PANEL)
  await pause(SETTLE)
  contents.pictures = [failing, failing, failing]
  expect((await browsers.picture('window', Date.now() + 5_000))?.isEmpty()).toBe(false)
  // No action of the agent after it: the picture itself puts the size of the panel back.
  await pause(SETTLE)
  expect(sizes()).toEqual([LAPTOP, 'own size', { ...LAPTOP, width: 500, height: 400 }, 'own size'])
})

test('a picture that never comes ends by its time', async () => {
  await browsers.open('never', 'http://localhost:3000/')
  const { contents } = pageOf('never')
  contents.capturePage = () => new Promise(() => {})
  const started = Date.now()
  expect(await browsers.picture('never', Date.now() + 400)).toBeNull()
  // Without the time, 8 tries of 2 seconds each.
  expect(Date.now() - started).toBeLessThan(6_000)
})

test('a page that stopped keeps the size it was asked for: the panel takes it away when it shows the page again', async () => {
  await browsers.open('crash', 'http://localhost:3000/')
  const { contents, sizes } = pageOf('crash')
  expect(sizes()).toEqual([LAPTOP])
  // The renderer crashes; the user opens Browser and clicks Try again, and the page shows while it starts loading.
  contents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
  browsers.place('crash', PANEL)
  await browsers.drive('crash')
  expect(sizes().at(-1)).toBe('own size')
})

test('a hidden page that stopped is asked for its size again when it loads again', async () => {
  await browsers.open('again', 'http://localhost:3000/')
  const { contents, sizes } = pageOf('again')
  contents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
  // Reload, still hidden: the renderer that comes next is told its size, in case it did not keep it.
  await contents.loadURL('http://localhost:3000/')
  await browsers.drive('again')
  expect(sizes()).toEqual([LAPTOP, LAPTOP])
})

test('a page whose DevTools never answer the focus do not hold its sizes up, and are tried again', async () => {
  browsers.page('stuck')
  const { contents } = pageOf('stuck')
  contents.debugger.answer = (method) =>
    method === 'Emulation.setFocusEmulationEnabled' ? new Promise(() => {}) : Promise.resolve({})
  const started = Date.now()
  await browsers.open('stuck', 'http://localhost:3000/')
  await browsers.drive('stuck')
  expect(Date.now() - started).toBeLessThan(2_000)
  expect(contents.debugger.attached).toBe(false)
  // Once it answers, the size goes out.
  contents.debugger.answer = async () => ({})
  await browsers.drive('stuck')
  expect(contents.debugger.sent.filter(({ method }) => method === 'Emulation.setDeviceMetricsOverride')).toHaveLength(1)
}, 5_000)

test('a page that has one already but never had a size gets the size of a laptop before the address of the agent', async () => {
  // The last address of the user, which did not load, so the panel never showed it.
  browsers.go('restored', 'http://localhost:3000/')
  const { contents, sizes } = pageOf('restored')
  const timeline: string[] = []
  const load = contents.loadURL.bind(contents)
  contents.loadURL = async (url: string) => {
    timeline.push(`load ${url}`)
    return load(url)
  }
  const send = contents.debugger.answer
  contents.debugger.answer = (method) => {
    if (method === 'Emulation.setDeviceMetricsOverride') timeline.push('size')
    return send(method)
  }
  await browsers.open('restored', 'http://localhost:3000/orders')
  expect(timeline).toEqual(['size', 'load http://localhost:3000/orders'])
  expect(sizes()).toEqual([LAPTOP])
})

test('a page closed while the agent opens it does not come back, and a later page of the user alone is left alone', async () => {
  // The user closes the tab Browser while the empty first page loads.
  browsers.page('gone')
  const { contents } = pageOf('gone')
  const load = contents.loadURL.bind(contents)
  contents.loadURL = async (url: string) => {
    await load(url)
    if (url === 'about:blank') browsers.close('gone')
  }
  await browsers.open('gone', 'http://localhost:3000/')
  expect(browsers.existing('gone')).toBeNull()
  // An action of the agent after it changes nothing, and the next page, only the user's, gets no DevTools.
  await browsers.drive('gone')
  expect(browsers.existing('gone')).toBeNull()
  browsers.go('gone', 'http://localhost:3000/')
  browsers.place('gone', PANEL)
  browsers.place(null, null)
  await pause(SETTLE * 4)
  expect(pageOf('gone').contents.debugger.attached).toBe(false)
})

test('a page under a menu or a dialog of the window keeps the size of the panel, however long they stay', async () => {
  await browsers.open('cover', 'http://localhost:3000/')
  const { sizes } = pageOf('cover')
  browsers.place('cover', PANEL)
  await browsers.drive('cover')
  expect(sizes()).toEqual([LAPTOP, 'own size'])
  // The window covers it with its picture, longer than the settling, while the agent acts in it.
  browsers.place('cover', null)
  await pause(SETTLE * 4)
  await browsers.drive('cover')
  browsers.place('cover', PANEL)
  await pause(SETTLE)
  expect(sizes()).toEqual([LAPTOP, 'own size'])
  // Covered, then hidden for good, like another task chosen in the menu: the size of a laptop again.
  browsers.place('cover', null)
  browsers.place(null, null)
  await pause(SETTLE * 4)
  expect(sizes()).toEqual([LAPTOP, 'own size', LAPTOP])
})

test('a page closed while a menu covers it leaves no cover for the next page of the task', async () => {
  await browsers.open('shut', 'http://localhost:3000/')
  browsers.place('shut', PANEL)
  await browsers.drive('shut')
  browsers.place('shut', null)
  browsers.close('shut')
  // The agent opens it again while nothing shows it: a hidden page that it uses has the size of a laptop, not 0 by 0.
  await browsers.open('shut', 'http://localhost:3000/')
  const { sizes } = pageOf('shut')
  await pause(SETTLE * 3)
  expect(sizes()).toEqual([LAPTOP])
  // A real hide of it later settles as usual.
  browsers.place('shut', PANEL)
  await browsers.drive('shut')
  browsers.place(null, null)
  await pause(SETTLE * 3)
  expect(sizes()).toEqual([LAPTOP, 'own size', LAPTOP])
})

test('a page hidden for a moment that loads another page by itself is not resized meanwhile', async () => {
  await browsers.open('nav', 'http://localhost:3000/')
  const { contents, sizes } = pageOf('nav')
  browsers.place('nav', PANEL)
  await browsers.drive('nav')
  browsers.place(null, null)
  await contents.loadURL('http://localhost:3000/next')
  await pause(SETTLE / 4)
  browsers.place('nav', PANEL)
  await pause(SETTLE * 2)
  expect(sizes()).toEqual([LAPTOP, 'own size'])
})

test('an answer that comes after the page closed does not mark the next page of the task', async () => {
  browsers.page('late')
  const { contents } = pageOf('late')
  let refuse: (error: Error) => void = () => {}
  contents.debugger.answer = (method) =>
    method === 'Emulation.setDeviceMetricsOverride'
      ? new Promise((_, no) => {
          refuse = no
        })
      : Promise.resolve({})
  const opening = browsers.open('late', 'http://localhost:3000/')
  await pause(5)
  browsers.close('late')
  browsers.go('late', 'http://localhost:3000/')
  refuse(new Error('Target closed'))
  await opening
  browsers.place('late', PANEL)
  browsers.place(null, null)
  await pause(SETTLE * 4)
  expect(pageOf('late').contents.debugger.attached).toBe(false)
})

test('a key of the app held down in a page acts once', () => {
  browsers.go('keys', 'http://localhost:3000/')
  const { contents } = pageOf('keys')
  const sent = vi.fn()
  const before = window.webContents.send
  window.webContents.send = sent
  try {
    const mac = process.platform === 'darwin'
    const press = (isAutoRepeat: boolean) => {
      const event = { preventDefault: vi.fn() }
      const keys = { key: 'b', code: 'KeyB', meta: mac, control: !mac, shift: true, alt: false }
      contents.emit('before-input-event', event, { type: 'keyDown', isAutoRepeat, ...keys })
      return event
    }
    press(false)
    const repeated = press(true)
    press(true)
    expect(sent.mock.calls.filter(([channel]) => channel === 'vecdo:browser-key')).toHaveLength(1)
    expect(repeated.preventDefault).toHaveBeenCalled()
  } finally {
    window.webContents.send = before
  }
})

test('a page of an agent takes no keys from the message box, whatever opens in it, seen or not', async () => {
  // As the owner had it: the cursor was gone while they wrote, and what they typed went into a page that nobody saw.
  await browsers.open('shop', 'http://localhost:3000/')
  await browsers.open('shop', 'http://localhost:3000/cart')
  const { contents } = pageOf('shop')
  contents.navigationHistory.goBack()
  contents.reload()
  // A link that the agent pressed, or the page itself.
  await contents.loadURL('http://localhost:3000/orders')
  expect(fake.keys.at).toBe('the message box')
  browsers.place('shop', PANEL)
  await browsers.open('shop', 'http://localhost:3000/cart')
  contents.reload()
  expect(fake.keys.at).toBe('the message box')
})

test('nor does a page whose program stopped, when it loads again in a window in front or behind others', async () => {
  await browsers.open('shop', 'http://localhost:3000/')
  const { view, contents } = pageOf('shop')
  const stops = () => contents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
  for (const inFront of [true, false]) {
    fake.keys.inFront = inFront
    stops()
    await browsers.open('shop', 'http://localhost:3000/cart')
    stops()
    browsers.act('shop', 'reload')
    expect(contents.isCrashed()).toBe(false)
    expect(fake.keys.at).toBe('the message box')
  }
  expect([...fake.views]).toEqual([view])
})

test('a page that the user opened gets the keys once the panel shows it, and only of a window in front', () => {
  browsers.go('mine', 'http://localhost:3000/')
  const { contents } = pageOf('mine')
  browsers.focus('mine')
  expect(fake.keys.at).toBe('the message box')
  browsers.place('mine', PANEL)
  // The user is in another app by then: it would come to the front of what they do there.
  fake.keys.inFront = false
  browsers.focus('mine')
  expect(fake.keys.at).toBe('the message box')
  fake.keys.inFront = true
  browsers.focus('mine')
  expect(fake.keys.at).toBe(contents.id)
})

test('the browser has one name for the whole app, and no sign-in that never answers', () => {
  nameBrowser()
  // The name of the storage alone would reach neither a frame of another site nor a shared worker.
  expect(electron.agent).toBe('Mozilla/5.0 (X) Chrome/156.0.0.0 Safari/537.36 Vecdo/0.1')
  expect(electron.switches).toContain('disable-blink-features=FedCm')
})

/** The user presses in a page, which opens another one then, as Chromium makes it: gives its tab and that page. */
function opensFrom(tab: string, url: string, disposition = 'new-window') {
  const { contents } = pageOf(tab)
  const answer = contents.opens({ url, disposition })
  if (!answer.createWindow) return { answer, tab: null, page: null }
  const page = new fake.Contents()
  expect(answer.createWindow({ webContents: page })).toBe(page)
  return { answer, tab: sent.find(([name]) => name === 'vecdo:browser-opened')?.[2] as string, page }
}
const mouseDown = (tab: string) => pageOf(tab).contents.emit('before-mouse-event', {}, { type: 'mouseDown' })

test('the window of a sign-in gets a tab and the keys, is closed off like every page, and gives the keys back', () => {
  browsers.go('shop', 'https://shop.example')
  browsers.place('shop', PANEL)
  browsers.focus('shop')
  const shop = pageOf('shop').contents
  // Nothing was pressed: an advertisement opens nothing.
  expect(opensFrom('shop', 'https://ads.example').answer).toEqual({ action: 'deny' })
  mouseDown('shop')
  const { answer, tab, page } = opensFrom('shop', 'https://accounts.google.com/')
  if (!tab || !page) throw new Error('No tab was opened')
  expect(sent).toContainEqual(['vecdo:browser-opened', 'shop', tab, true])
  expect(shop.url).toBe('https://shop.example')
  expect(answer.overrideBrowserWindowOptions?.webPreferences).toMatchObject({
    ...{ partition: 'persist:vecdo-browser', sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  // One press opens one page, and none of the page that comes after it.
  expect(opensFrom('shop', 'https://ads.example').answer).toEqual({ action: 'deny' })
  mouseDown(tab)
  browsers.go(tab, 'https://accounts.google.com/next')
  expect(opensFrom(tab, 'https://ads.example').answer).toEqual({ action: 'deny' })
  // The window of Vecdo may not know of it yet, when it says which pages are left.
  browsers.keep(['shop'])
  expect(browsers.existing(tab)).toBe(page)
  // It gets the keys once it shows, and the site has them again after it closed itself.
  browsers.place(tab, PANEL)
  expect(fake.keys.at).toBe(page.id)
  page.destroyed = true
  page.emit('destroyed')
  expect(sent.at(-1)).toEqual(['vecdo:browser-closed', tab])
  expect(browsers.state(tab)).toBeNull()
  browsers.place('shop', PANEL)
  expect(fake.keys.at).toBe(shop.id)
})

test('a key pressed in the page opens a page too, like Enter on a link, but not one of Vecdo, like that to reload', () => {
  browsers.go('shop', 'https://shop.example')
  const press = (key: string, code: string, meta = false) => {
    const input = { type: 'keyDown', key, code, meta, control: false, shift: false, alt: false, isAutoRepeat: false }
    pageOf('shop').contents.emit('before-input-event', { preventDefault() {} }, input)
  }
  press('F5', 'F5')
  expect(opensFrom('shop', 'https://ads.example').answer).toEqual({ action: 'deny' })
  press('Enter', 'Enter')
  expect(opensFrom('shop', 'https://accounts.google.com/').tab).not.toBeNull()
})

test('what opens while the user writes a message does not take their keys', () => {
  browsers.go('shop', 'https://shop.example')
  browsers.place('shop', PANEL)
  mouseDown('shop')
  const { tab } = opensFrom('shop', 'https://accounts.google.com/')
  browsers.place(tab, PANEL)
  expect(fake.keys.at).toBe('the message box')
})

test('what an agent presses opens in its own page, and a press of the user after that in a tab again', async () => {
  browsers.go('shop', 'https://shop.example')
  await browsers.pressedByAgent('shop', async () => {
    mouseDown('shop')
    expect(opensFrom('shop', 'https://shop.example/help').answer).toEqual({ action: 'deny' })
  })
  expect(pageOf('shop').contents.url).toBe('https://shop.example/help')
  expect(sent.some(([name]) => name === 'vecdo:browser-opened')).toBe(false)
  mouseDown('shop')
  expect(opensFrom('shop', 'https://accounts.google.com/').tab).not.toBeNull()
})

test('a page that closes itself, also the first one of a task, is gone without an error, and can be opened again', () => {
  browsers.go('shop', 'https://shop.example')
  const { contents } = pageOf('shop')
  contents.destroyed = true
  contents.emit('destroyed')
  expect(browsers.state('shop')).toBeNull()
  browsers.go('shop', 'https://shop.example/again')
  expect(browsers.state('shop')?.url).toBe('https://shop.example/again')
})
