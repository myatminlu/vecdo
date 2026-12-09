import {
  type BrowserWindow,
  type ContextMenuParams,
  clipboard,
  Menu,
  type MenuItemConstructorOptions,
  type NativeImage,
  nativeImage,
  session,
  shell,
  type WebContents,
  WebContentsView,
} from 'electron'
import {
  type Bounds,
  BROWSER_PARTITION,
  type BrowserAction,
  type BrowserState,
  isAppKey,
  opensInBrowser,
  pageKey,
  plainUserAgent,
  problemOf,
} from '../shared/browser.ts'

const mac = process.platform === 'darwin'

/** How many lines of the console and of failed requests are kept for each page. */
const LOG_LINES = 100

/** Who hears of the requests of pages that failed: one listener of the storage for all pages. */
const failedListeners = new Set<(contentsId: number, line: string) => void>()
const failed = (contentsId: number | undefined, line: string) => {
  if (contentsId === undefined) return
  for (const listener of failedListeners) listener(contentsId, line)
}

/** What a page of the browser may use without asking: writing to the clipboard, like a button that copies a code. */
const ALLOWED = new Set(['clipboard-sanitized-write'])

/**
 * The storage of the browser, once, before its first page: a user agent like that of Chrome, without the names of
 * Electron and Vecdo, which some sites refuse, and no camera, microphone, location or notifications.
 */
export function setUpBrowserSession(appToken: string): void {
  const storage = session.fromPartition(BROWSER_PARTITION)
  storage.setUserAgent(plainUserAgent(storage.getUserAgent(), appToken))
  storage.setPermissionRequestHandler((_contents, permission, callback) => callback(ALLOWED.has(permission)))
  storage.setPermissionCheckHandler((_contents, permission) => ALLOWED.has(permission))
  // For the logs that agents read, like an API that answered 500.
  storage.webRequest.onCompleted(({ webContentsId, method, url, statusCode }) => {
    if (statusCode >= 400) failed(webContentsId, `${method} ${url} answered ${statusCode}`)
  })
  storage.webRequest.onErrorOccurred(({ webContentsId, method, url, error }) => {
    if (error !== 'net::ERR_ABORTED') failed(webContentsId, `${method} ${url} failed: ${error}`)
  })
}

/**
 * A picture of a page, also of one that is hidden. The first picture of a page fails now and then ("UnknownVizError"),
 * and the next one works.
 */
export async function pictureOf(view: WebContentsView): Promise<NativeImage | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const picture = await view.webContents.capturePage(undefined, view.getVisible() ? {} : { stayHidden: true })
      if (!picture.isEmpty()) return picture
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 80))
  }
  return null
}

/** Forgets what the sites of the browser stored: cookies, sign-ins, caches. */
export async function clearBrowsingData(): Promise<void> {
  const storage = session.fromPartition(BROWSER_PARTITION)
  await Promise.all([storage.clearStorageData(), storage.clearCache(), storage.clearAuthCache()])
}

/** Writes the cookies to the disk, like before Vecdo quits, so that a sign-in of the last seconds is kept. */
export function keepBrowsingData(): Promise<void> {
  return session.fromPartition(BROWSER_PARTITION).cookies.flushStore()
}

/**
 * The pages of the browser of the panel in a window: one for each task, which goes on in the background while another
 * task or tool is shown, and ends when its tab is closed or the task is gone. A page is a view of its own over the
 * window, so the window says where it is, and hides it while a menu or dialog would be under it.
 */
export class Browsers {
  readonly #window: BrowserWindow
  readonly #pages = new Map<string, WebContentsView>()
  /** Why the last page of a tab did not load. */
  readonly #problems = new Map<string, string>()
  /** What the console of each page said, and its requests that failed, since it was opened. */
  readonly #logs = new Map<string, string[]>()
  readonly #failed = (contentsId: number, line: string) => {
    for (const [tab, view] of this.#pages) if (view.webContents.id === contentsId) this.#log(tab, `[request] ${line}`)
  }

  constructor(window: BrowserWindow) {
    this.#window = window
    failedListeners.add(this.#failed)
  }

  /** The page of a task, made when it has none, for what an agent does in it. */
  page(tab: string): WebContents {
    return this.#page(tab).webContents
  }

  /** The page of a task, `null` when it has none. */
  existing(tab: string): WebContents | null {
    return this.#pages.get(tab)?.webContents ?? null
  }

  /** Whether the page of a task is shown in the panel now. */
  visible(tab: string): boolean {
    return this.#pages.get(tab)?.getVisible() ?? false
  }

  problem(tab: string): string | null {
    return this.#problems.get(tab) ?? null
  }

  logs(tab: string): string[] {
    return this.#logs.get(tab) ?? []
  }

  #log(tab: string, line: string): void {
    const lines = this.#logs.get(tab) ?? []
    lines.push(line.length > 500 ? `${line.slice(0, 499)}…` : line)
    this.#logs.set(tab, lines.slice(-LOG_LINES))
  }

  /** Loads an address into the page of a task, which is made first. Only pages of the web. */
  go(tab: string, url: string): void {
    if (!opensInBrowser(url)) return
    // A page that cannot be reached says so with did-fail-load.
    this.#page(tab)
      .webContents.loadURL(url)
      .catch(() => {})
  }

  act(tab: string, action: BrowserAction): void {
    const contents = this.#pages.get(tab)?.webContents
    if (!contents) return
    if (action === 'back' && contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack()
    if (action === 'forward' && contents.navigationHistory.canGoForward()) contents.navigationHistory.goForward()
    if (action === 'reload') contents.reload()
    if (action === 'stop') contents.stop()
  }

  /** Shows the page of a task at `bounds`, and hides the others. `null` hides them all. */
  place(tab: string | null, bounds: Bounds | null): void {
    for (const [name, view] of this.#pages) {
      const shown = name === tab && bounds !== null
      if (shown) view.setBounds(this.#pixels(bounds))
      view.setVisible(shown)
    }
  }

  /** What the page of a task shows, `null` before it has one. */
  state(tab: string): BrowserState | null {
    const view = this.#pages.get(tab)
    if (!view) return null
    const contents = view.webContents
    return {
      url: contents.getURL(),
      title: contents.getTitle(),
      loading: contents.isLoading(),
      canGoBack: contents.navigationHistory.canGoBack(),
      canGoForward: contents.navigationHistory.canGoForward(),
      problem: this.#problems.get(tab) ?? null,
    }
  }

  /** A picture of the page, to stand in for it while a menu covers it. Also of a page that is hidden. */
  async still(tab: string): Promise<string | null> {
    const view = this.#pages.get(tab)
    if (!view) return null
    const picture = await pictureOf(view)
    return picture ? `data:image/jpeg;base64,${picture.toJPEG(85).toString('base64')}` : null
  }

  /** Opens what the page of a task shows in the browser of the user. */
  openOutside(tab: string): void {
    const url = this.#pages.get(tab)?.webContents.getURL()
    if (url && opensInBrowser(url) && url !== 'about:blank') void shell.openExternal(url)
  }

  close(tab: string): void {
    const view = this.#pages.get(tab)
    if (!view) return
    this.#pages.delete(tab)
    this.#problems.delete(tab)
    this.#logs.delete(tab)
    if (!this.#window.isDestroyed()) this.#window.contentView.removeChildView(view)
    view.webContents.close()
  }

  /** Closes the pages of tasks that are gone or archived. */
  keep(tabs: string[]): void {
    const kept = new Set(tabs)
    for (const tab of [...this.#pages.keys()]) if (!kept.has(tab)) this.close(tab)
  }

  /** Pictures of the pages that are shown now, with where they are, for a capture of the window. */
  async shownPictures(): Promise<{ bounds: Bounds; picture: NativeImage }[]> {
    const shown = [...this.#pages.values()].filter((view) => view.getVisible())
    return Promise.all(
      shown.map(async (view) => ({
        bounds: view.getBounds(),
        picture: (await pictureOf(view)) ?? nativeImage.createEmpty(),
      })),
    )
  }

  closeAll(): void {
    failedListeners.delete(this.#failed)
    for (const tab of [...this.#pages.keys()]) this.close(tab)
  }

  #page(tab: string): WebContentsView {
    const known = this.#pages.get(tab)
    if (known) return known
    const view = new WebContentsView({
      webPreferences: {
        partition: BROWSER_PARTITION,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        // The agent of a task works in its page also while another task is shown.
        backgroundThrottling: false,
        safeDialogs: true,
        navigateOnDragDrop: false,
        spellcheck: true,
      },
    })
    view.setBackgroundColor('#ffffff')
    // Like the card around it in the panel.
    view.setBorderRadius(7)
    view.setVisible(false)
    this.#window.contentView.addChildView(view)
    const contents = view.webContents
    // A link that opens a new window opens in the same page: the panel has one page for each task.
    contents.setWindowOpenHandler(({ url }) => {
      if (opensInBrowser(url)) void contents.loadURL(url).catch(() => {})
      return { action: 'deny' }
    })
    contents.on('will-navigate', (event) => {
      if (!opensInBrowser(event.url)) event.preventDefault()
    })
    const tell = () => {
      const state = this.state(tab)
      if (state && !this.#window.isDestroyed()) this.#window.webContents.send('vecdo:browser-state', tab, state)
    }
    contents.on('did-start-loading', () => {
      this.#problems.delete(tab)
      tell()
    })
    for (const name of ['did-stop-loading', 'did-navigate', 'did-navigate-in-page', 'page-title-updated'] as const) {
      contents.on(name as 'did-stop-loading', tell)
    }
    contents.on('did-fail-load', (_event, code, description, url, mainFrame) => {
      const problem = mainFrame ? problemOf(code, description, url) : null
      if (problem === null) return
      this.#problems.set(tab, problem)
      tell()
    })
    // A new page starts with empty logs.
    contents.on('did-navigate', () => this.#logs.delete(tab))
    contents.on('console-message', ({ level, message, sourceId, lineNumber }) => {
      // Electron says this of every page while Vecdo is developed; it is not about the page.
      if (message.startsWith('Electron Security Warning')) return
      const source = sourceId ? ` (${sourceId.split('/').pop()}:${lineNumber})` : ''
      this.#log(tab, `[${level}] ${message}${source}`)
    })
    contents.on('render-process-gone', () => {
      this.#problems.set(tab, 'The page stopped. Reload it to start it again.')
      tell()
    })
    // The keys of Vecdo, like ⌘K, belong to the window also while the page has the keys.
    contents.on('before-input-event', (event, input) => {
      const press = {
        ...{ key: input.key, code: input.code, meta: input.meta, control: input.control },
        ...{ shift: input.shift, alt: input.alt },
      }
      if (input.type !== 'keyDown') return
      const action = pageKey(press, mac)
      if (action) {
        event.preventDefault()
        this.act(tab, action)
        return
      }
      if (!isAppKey(press, mac)) return
      event.preventDefault()
      this.#window.webContents.focus()
      this.#window.webContents.send('vecdo:browser-key', press)
    })
    contents.on('context-menu', (_event, params) => this.#menu(tab, params))
    this.#pages.set(tab, view)
    return view
  }

  /** The menu of a right click in the page, like that of Chrome but short. */
  #menu(tab: string, params: ContextMenuParams): void {
    const contents = this.#pages.get(tab)?.webContents
    if (!contents) return
    const items: MenuItemConstructorOptions[] = []
    const link = opensInBrowser(params.linkURL) ? params.linkURL : null
    if (link) {
      items.push(
        { label: 'Open link', click: () => this.go(tab, link) },
        { label: 'Open link in your browser', click: () => void shell.openExternal(link) },
        { label: 'Copy link address', click: () => clipboard.writeText(link) },
        { type: 'separator' },
      )
    }
    if (params.isEditable) {
      items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }, { type: 'separator' })
    } else if (params.selectionText.trim() !== '') {
      items.push({ role: 'copy' }, { type: 'separator' })
    }
    const history = contents.navigationHistory
    items.push(
      { label: 'Back', enabled: history.canGoBack(), click: () => this.act(tab, 'back') },
      { label: 'Forward', enabled: history.canGoForward(), click: () => this.act(tab, 'forward') },
      { label: 'Reload', click: () => this.act(tab, 'reload') },
      { type: 'separator' },
      { label: 'Inspect', click: () => contents.inspectElement(params.x, params.y) },
    )
    Menu.buildFromTemplate(items).popup({ window: this.#window })
  }

  /** From the pixels of the page of the window to those of the window, which differ when the window is zoomed. */
  #pixels(bounds: Bounds): Bounds {
    const zoom = this.#window.webContents.getZoomFactor()
    const [width, height] = this.#window.getContentSize()
    const x = Math.max(0, Math.round(bounds.x * zoom))
    const y = Math.max(0, Math.round(bounds.y * zoom))
    return {
      x,
      y,
      width: Math.max(0, Math.min(Math.round(bounds.width * zoom), (width ?? 0) - x)),
      height: Math.max(0, Math.min(Math.round(bounds.height * zoom), (height ?? 0) - y)),
    }
  }
}

/**
 * The picture of a window with the pictures of its pages drawn in, where they are: a capture of the window alone leaves
 * them out, because each is a view of its own.
 */
export function withPages(
  window: NativeImage,
  size: [number, number],
  pages: { bounds: Bounds; picture: NativeImage }[],
) {
  if (pages.length === 0) return window
  const { width, height } = window.getSize()
  const scale = width / size[0]
  const pixels = Buffer.from(window.toBitmap())
  for (const { bounds, picture } of pages) {
    if (picture.isEmpty()) continue
    const page = picture.resize({ width: Math.round(bounds.width * scale), height: Math.round(bounds.height * scale) })
    const { width: pageWidth, height: pageHeight } = page.getSize()
    const from = page.toBitmap()
    const left = Math.round(bounds.x * scale)
    const top = Math.round(bounds.y * scale)
    for (let row = 0; row < pageHeight && top + row < height; row++) {
      const count = Math.min(pageWidth, width - left) * 4
      if (count <= 0) break
      from.copy(pixels, ((top + row) * width + left) * 4, row * pageWidth * 4, row * pageWidth * 4 + count)
    }
  }
  return nativeImage.createFromBitmap(pixels, { width, height })
}
