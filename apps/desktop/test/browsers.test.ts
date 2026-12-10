import { beforeEach, expect, test, vi } from 'vitest'

// The sizes that the browser of the tasks gives its pages, with an Electron of its own: when the commands of the
// DevTools protocol go out, also when Chromium answers late or not at all. scripts/browser-test.mjs checks the same
// pages in Electron itself.

const fake = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events')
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
    readonly navigationHistory = {
      canGoBack: () => this.active > 0,
      canGoForward: () => this.active < this.entries.length - 1,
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
    setWindowOpenHandler() {}
    async loadURL(url: string) {
      this.url = url
      this.entries = [...this.entries.slice(0, this.active + 1), url]
      this.active = this.entries.length - 1
      this.emit('did-navigate', {}, url)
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
    readonly webContents = new Contents()
    constructor() {
      View.made.push(this)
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
  return { View }
})

vi.mock('electron', () => ({
  WebContentsView: fake.View,
  clipboard: {},
  Menu: { buildFromTemplate: () => ({ popup() {} }) },
  nativeImage: { createEmpty: () => ({ isEmpty: () => true }) },
  session: { fromPartition: () => ({}) },
  shell: { openExternal() {} },
}))

const { Browsers } = await import('../src/main/browser.ts')

const window = {
  contentView: { addChildView() {}, removeChildView() {} },
  webContents: { send() {}, getZoomFactor: () => 1, focus() {} },
  getContentSize: () => [1440, 900],
  isDestroyed: () => false,
}
const LAPTOP = { width: 1280, height: 800, deviceScaleFactor: 0, mobile: false }
const PANEL = { x: 10, y: 10, width: 500, height: 400 }

let browsers: InstanceType<typeof Browsers>
beforeEach(() => {
  fake.View.made = []
  browsers = new Browsers(window as never, { devtoolsMs: 30 })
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
  // Once the panel shows it, it takes the size of the panel, and keeps it while hidden.
  browsers.place('shop', PANEL)
  await browsers.drive('shop')
  browsers.place(null, null)
  await browsers.drive('shop')
  expect(sizes()).toEqual([LAPTOP, 'own size'])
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
  // Answered now: nothing more goes out.
  const count = sizes().length
  await browsers.drive('busy')
  browsers.place(null, null)
  await browsers.drive('busy')
  expect(sizes().length).toBe(count)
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

test('a panel that slides in and closes at once leaves a page the size it had', async () => {
  await browsers.open('quick', 'http://localhost:3000/')
  const { sizes } = pageOf('quick')
  browsers.place('quick', PANEL)
  browsers.place(null, null)
  await browsers.drive('quick')
  expect(sizes()).toEqual([LAPTOP, 'own size'])
  // The panel opens again from no width, and closes before it has any.
  browsers.place('quick', { ...PANEL, width: 0 })
  browsers.place(null, null)
  await browsers.drive('quick')
  expect(sizes()).toEqual([LAPTOP, 'own size'])
})

test('a hidden page whose picture does not come draws again at its own size, which goes after the picture', async () => {
  await browsers.open('shot', 'http://localhost:3000/')
  const { contents, sizes } = pageOf('shot')
  browsers.place('shot', PANEL)
  browsers.place(null, null)
  await browsers.drive('shot')
  const failing = async () => {
    throw new Error('Current display surface not available for capture')
  }
  contents.pictures = [failing, failing, failing]
  const picture = await browsers.picture('shot', Date.now() + 5_000)
  expect(picture?.isEmpty()).toBe(false)
  await browsers.drive('shot')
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
