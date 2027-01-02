import { randomUUID } from 'node:crypto'
import {
  app,
  type BrowserWindow,
  type ContextMenuParams,
  clipboard,
  type HandlerDetails,
  Menu,
  type MenuItemConstructorOptions,
  type NativeImage,
  nativeImage,
  session,
  shell,
  type WebContents,
  WebContentsView,
  type WindowOpenHandlerResponse,
} from 'electron'
import {
  type Bounds,
  BROWSER_PARTITION,
  type BrowserAction,
  type BrowserState,
  browserUserAgent,
  hiddenSize,
  isAppKey,
  isEscapeKey,
  opensIn,
  opensInBrowser,
  type PagePress,
  pageKey,
  pictureWithTries,
  problemOf,
  UNSHOWN_SIZE,
  withinTime,
} from '../shared/browser.ts'
import {
  ANSWER_MS,
  couldRest,
  drawing,
  mayWrite,
  othersNeed,
  REST_LOOK_MS,
  REST_MS,
  type Rest,
  type RestSays,
} from './page-rest.ts'
import {
  AGENT_WORLD,
  escapeCheckScript,
  escapeWatchScript,
  leaveScript,
  restScript,
  scrollBackScript,
  typedWatchScript,
} from './page-scripts.ts'

const mac = process.platform === 'darwin'

/** How many lines of the console and of failed requests are kept for each page. */
const LOG_LINES = 100

/** How long a command of the DevTools protocol may take, like one to a page whose renderer does not answer. */
const DEVTOOLS_MS = 3_000
/**
 * How long a page that the panel hid keeps the size of the panel, before it gets that of a laptop again, unless an agent
 * acts in it first: a menu over the page, or a panel that comes back at once, does not resize it.
 */
const HIDDEN_SETTLE_MS = 1_500
/** What is said of a page whose program is not there any more. */
const STOPPED = 'The page stopped. Reload it to start it again.'

/**
 * The DevTools protocol of a page, attached once: agents act in the page through it, and Vecdo gives a hidden page its
 * size. The page behaves as if it had the focus, also while the window has not. `null` when it cannot be attached.
 */
export async function devtools(contents: WebContents, ms = DEVTOOLS_MS): Promise<WebContents['debugger'] | null> {
  const tools = contents.debugger
  if (tools.isAttached()) return tools
  try {
    tools.attach('1.3')
  } catch {
    return null
  }
  try {
    await withinTime(tools.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true }), ms)
  } catch {
    // Attached without the focus, it would stay so: the next time tries again.
    try {
      tools.detach()
    } catch {}
    return null
  }
  return tools
}

/** A size for the DevTools protocol, with the pixels of the screen as they are, as on a computer and not a phone. */
const metrics = ({ width, height }: { width: number; height: number }) => ({
  width: Math.round(width),
  height: Math.round(height),
  deviceScaleFactor: 0,
  mobile: false,
})

/** Who hears that a page comes as the answer to a request with this method, or the one that says why it did not. */
const comingListeners = new Set<(contentsId: number, method: string) => void>()
const coming = (contentsId: number | undefined, method: string) => {
  if (contentsId === undefined) return
  for (const listener of comingListeners) listener(contentsId, method)
}

/** Who hears of the requests of pages that failed: one listener of the storage for all pages. */
const failedListeners = new Set<(contentsId: number, line: string) => void>()
const failed = (contentsId: number | undefined, line: string) => {
  if (contentsId === undefined) return
  for (const listener of failedListeners) listener(contentsId, line)
}

/** Who hears of a file that a page sends instead of a page. */
const downloadListeners = new Set<(contentsId: number) => void>()

/** What a page of the browser may use without asking: writing to the clipboard, like a button that copies a code. */
const ALLOWED = new Set(['clipboard-sanitized-write'])

/**
 * What every page of the browser is, also one that a page opened itself: apart from Vecdo and from the computer, whatever
 * that page asked for.
 */
const PAGE_PREFERENCES = {
  partition: BROWSER_PARTITION,
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  // The agent of a task works in its page also while another task is shown.
  backgroundThrottling: false,
  safeDialogs: true,
  navigateOnDragDrop: false,
  spellcheck: true,
  // Else Electron gives the keys of the window to each page that opens, also to a hidden one of an agent, while the user
  // writes a message: the cursor is gone, and what they type goes into that page.
  focusOnNavigation: false,
} as const

/**
 * Says what the browser is, before the app is ready and so before any page. For the whole app and not for the storage of
 * the browser alone: there, Electron 45 gives the name to the page and to what it loads, while a frame of another site
 * and a shared worker still say Electron. Cloudflare checks the browser in such a frame, saw two names, and let nobody in
 * (600010; measured on 2027-01-01).
 *
 * And no FedCM, the sign-in of Chrome with a window of its own: Electron says that it has it and never answers, so
 * "Sign in with Google" did nothing. A site that does not find it opens the page of Google instead.
 */
export function nameBrowser(): void {
  app.userAgentFallback = browserUserAgent(app.userAgentFallback, app.getVersion())
  app.commandLine.appendSwitch('disable-blink-features', 'FedCm')
}

/** The storage of the browser, once, before its first page: no camera, microphone, location or notifications. */
export function setUpBrowserSession(): void {
  const storage = session.fromPartition(BROWSER_PARTITION)
  storage.on('will-download', (_event, _item, contents) => {
    for (const listener of downloadListeners) listener(contents.id)
  })
  storage.setPermissionRequestHandler((_contents, permission, callback) => callback(ALLOWED.has(permission)))
  storage.setPermissionCheckHandler((_contents, permission) => ALLOWED.has(permission))
  // For the logs that agents read, like an API that answered 500.
  storage.webRequest.onCompleted(({ webContentsId, method, url, statusCode }) => {
    if (statusCode >= 400) failed(webContentsId, `${method} ${url} answered ${statusCode}`)
  })
  storage.webRequest.onErrorOccurred(({ webContentsId, method, url, error, resourceType }) => {
    if (error === 'net::ERR_ABORTED') return
    if (resourceType === 'mainFrame') coming(webContentsId, method)
    failed(webContentsId, `${method} ${url} failed: ${error}`)
  })
  storage.webRequest.onResponseStarted({ urls: ['<all_urls>'], types: ['mainFrame'] }, ({ webContentsId, method }) =>
    coming(webContentsId, method),
  )
}

/**
 * A picture of a page as it is drawn, also of one that is hidden. It copies what Chromium drew last, which works for a
 * hidden page too, unlike `Page.captureScreenshot` of the DevTools protocol, which waits for ever for a page that is not
 * on the screen (tried in Electron 45). The first picture after a page has changed fails now and then
 * ("UnknownVizError"), and one 150 ms later works. `nudge` makes the page draw again, when the tries alone do not help.
 */
export function pictureOf(
  view: WebContentsView,
  nudge?: () => Promise<void>,
  until?: number,
): Promise<NativeImage | null> {
  const take = () => view.webContents.capturePage(undefined, view.getVisible() ? {} : { stayHidden: true })
  return pictureWithTries(take, { tries: nudge ? 8 : 4, pause: 150, wait: 2_000, nudgeAfter: 3, nudge, until })
}

/**
 * Forgets what the sites of the browser stored: cookies, sign-ins, caches. Nothing before the app is ready, which has no
 * storage of the browser to reach then: Electron throws for it.
 */
export async function clearBrowsingData(): Promise<void> {
  if (!app.isReady()) return
  const storage = session.fromPartition(BROWSER_PARTITION)
  await Promise.all([storage.clearStorageData(), storage.clearCache(), storage.clearAuthCache()])
}

/**
 * Writes the cookies to the disk, like before Vecdo quits, so that a sign-in of the last seconds is kept. Nothing before
 * the app is ready, like when it quits that early: no page had cookies then, and Electron throws for the storage.
 */
export async function keepBrowsingData(): Promise<void> {
  if (!app.isReady()) return
  await session.fromPartition(BROWSER_PARTITION).cookies.flushStore()
}

/**
 * The pages of the browser of the panel in a window: one for each tab, which goes on in the background while another
 * task or tool is shown, rests when nobody uses it for long (page-rest.ts), and ends when its tab is closed or the task
 * is gone. A page is a view of its own over the window, so the window says where it is, and hides it while a menu or
 * dialog would be under it.
 */
export class Browsers {
  readonly #window: BrowserWindow
  readonly #pages = new Map<string, WebContentsView>()
  /** Why the last page of a tab did not load. */
  readonly #problems = new Map<string, string>()
  /** What the console of each page said, and its requests that failed, since it was opened. */
  readonly #logs = new Map<string, string[]>()
  /** The pages that an agent has used: while hidden, they have the size of a laptop. */
  readonly #driven = new Set<string>()
  /** The pages that the panel hid a moment ago, until they get the size of a laptop again. */
  readonly #settling = new Map<string, ReturnType<typeof setTimeout>>()
  /** The page under a menu or a dialog of the window: hidden under its picture, while the user still looks at it. */
  readonly #covered = new Set<string>()
  /**
   * The pages that are drawn at a size that Vecdo asked for through the DevTools protocol, not at their own. What was
   * asked counts, also before Chromium answers: a page that is busy takes it late, but in the order it was asked.
   */
  readonly #emulated = new Set<string>()
  /** The pages whose last size was not answered in time, or failed: the next fit asks again. */
  readonly #unsure = new Set<string>()
  /** What changes the size of each page, one after another, so that the last word counts. */
  readonly #fitting = new Map<string, Promise<void>>()
  /** The pages that began with an empty page for their size, which leaves their history once the first one came. */
  readonly #blankFirst = new Set<string>()
  /** The last press in each page, for what it opens then. */
  readonly #presses = new Map<string, PagePress>()
  /** The pages in which an agent presses something now. */
  readonly #pressing = new Set<string>()
  /** The pages that a page opened, with that one, and since when. */
  readonly #openers = new Map<string, { opener: string; since: number }>()
  /** The page that gets the keys once the panel shows it: what the user opened in the page that had them. */
  #getsKeys: string | null = null
  /** How long a command of the DevTools protocol may take. */
  readonly #devtoolsMs: number
  readonly #settleMs: number
  /** The pages whose program Vecdo ended, or ends now, until somebody uses them again. */
  readonly #resting = new Map<string, Rest>()
  /** The pages that load again after they rested, until they are there, or something said why not. */
  readonly #returning = new Set<string>()
  /** The pages that loaded again after they rested, until their agents hear it. */
  readonly #cameBack = new Set<string>()
  /** When somebody used each page last: looked at it, opened an address in it, or its agent did something in it. */
  readonly #usedAt = new Map<string, number>()
  /** The clock of `#usedAt`, which stands still while the computer sleeps, and when it was looked at last. */
  #clock = 0
  #clockAt = Date.now()
  /**
   * The pages that hold something which would be lost: somebody wrote or drew something in them since they came, or they
   * said so themselves.
   */
  readonly #holding = new Set<string>()
  /** The pages that came as the answer to something that was sent, which loading them again would send once more. */
  readonly #sent = new Set<string>()
  /** The pages that have a frame, or had one since they came. */
  readonly #framed = new Set<string>()
  /** With which method each page that comes next was asked for. */
  readonly #coming = new Map<string, string>()
  /** The pages of tasks whose agents work now, as the window said last. */
  #working: ReadonlySet<string> = new Set()
  #looksForRest = false
  readonly #restTimer: ReturnType<typeof setInterval>
  readonly #restMs: number
  readonly #restLookMs: number
  readonly #comes = (contentsId: number, method: string) => {
    for (const [tab, view] of this.#pages) if (view.webContents.id === contentsId) this.#coming.set(tab, method)
  }
  readonly #failed = (contentsId: number, line: string) => {
    for (const [tab, view] of this.#pages) if (view.webContents.id === contentsId) this.#log(tab, `[request] ${line}`)
  }
  /** A link for a new tab that gave a file leaves no empty tab behind. */
  readonly #downloaded = (contentsId: number) => {
    for (const [tab, { webContents }] of this.#pages) {
      if (webContents.id !== contentsId || !this.#openers.has(tab) || webContents.getURL() !== '') continue
      // Not within the event, in which Electron still asks where the file goes.
      setImmediate(() => this.#closedItself(tab))
    }
  }

  constructor(
    window: BrowserWindow,
    {
      devtoolsMs = DEVTOOLS_MS,
      settleMs = HIDDEN_SETTLE_MS,
      restMs = REST_MS,
      restLookMs = REST_LOOK_MS,
    }: { devtoolsMs?: number; settleMs?: number; restMs?: number; restLookMs?: number } = {},
  ) {
    this.#window = window
    this.#restMs = restMs
    this.#restLookMs = restLookMs
    this.#restTimer = setInterval(() => void this.#letRest(), restLookMs)
    this.#restTimer.unref()
    comingListeners.add(this.#comes)
    this.#devtoolsMs = devtoolsMs
    this.#settleMs = settleMs
    failedListeners.add(this.#failed)
    downloadListeners.add(this.#downloaded)
  }

  /** The page of a task, made when it has none, for what an agent does in it. */
  page(tab: string): WebContents {
    return this.#page(tab).webContents
  }

  /** The page of a task, `null` when it has none. */
  existing(tab: string): WebContents | null {
    return this.#pages.get(tab)?.webContents ?? null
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
    const { webContents } = this.#page(tab)
    // A page that cannot be reached says so with did-fail-load.
    this.#loads(tab, () => void webContents.loadURL(url).catch(() => {}))
  }

  /** Somebody uses a page. One that rests loads again, where it was scrolled to. */
  wake(tab: string): void {
    const rest = this.#resting.get(tab)
    const contents = this.existing(tab)
    if (!contents) return
    if (!rest || rest.next) {
      this.#usedAt.set(tab, this.#now())
      return
    }
    this.#loads(tab, () => {
      contents.once('did-finish-load', () => {
        if (contents.getURL() !== rest.url) return
        void contents.executeJavaScriptInIsolatedWorld(AGENT_WORLD, [{ code: scrollBackScript(rest) }]).catch(() => {})
      })
      this.#returning.add(tab)
      contents.reload()
    })
    this.#cameBack.add(tab)
  }

  /**
   * Whether a page rested and loads again since its agent used it last, which the agent has not heard yet (`heard`), and
   * whether it is there by now. It may come back as another one, like the sign-in of its site.
   */
  cameBack(tab: string): 'loads' | 'there' | null {
    if (!this.#cameBack.has(tab)) return null
    return this.#resting.has(tab) || this.#returning.has(tab) ? 'loads' : 'there'
  }

  heard(tab: string): void {
    this.#cameBack.delete(tab)
  }

  /** An agent types, chooses or presses a key in a page, which holds that like what the user writes there. */
  wrote(tab: string): void {
    this.#holding.add(tab)
  }

  /** The pages of tasks whose agents work now, none of which rests meanwhile. */
  atWork(tabs: string[]): void {
    this.#working = new Set(tabs)
  }

  /** Loads something into a page that somebody uses. One whose program is just ending, to rest, takes it after that. */
  #loads(tab: string, load: () => void): void {
    this.#usedAt.set(tab, this.#now())
    this.#cameBack.delete(tab)
    const rest = this.#resting.get(tab)
    const now = () => {
      this.#resting.delete(tab)
      this.#returning.delete(tab)
      this.#withoutKeys(tab, load)
    }
    if (rest && !rest.ended) rest.next = now
    else now()
  }

  /**
   * Chromium gives the keys of the window to a page whose program begins anew, also to a hidden one, while the user writes
   * a message (`focusOnNavigation` is not asked for that). A page that is out of the window in that moment gets none.
   */
  #withoutKeys(tab: string, load: () => void): void {
    const view = this.#pages.get(tab)
    const begins = view?.webContents.isCrashed() && !this.#window.isDestroyed() ? view : null
    if (begins) this.#window.contentView.removeChildView(begins)
    load()
    if (begins) this.#window.contentView.addChildView(begins)
  }

  /**
   * The time for which the computer was awake. Vecdo looks at it every few minutes, so a longer gap was sleep, and who
   * opens the computer in the morning finds the pages that they left open in the evening.
   */
  #now(): number {
    const now = Date.now()
    this.#clock += Math.min(Math.max(now - this.#clockAt, 0), 2 * this.#restLookMs)
    this.#clockAt = now
    return this.#clock
  }

  /**
   * Lets the pages rest that nobody used for long, one after the other. Each is asked first whether something in it would
   * be lost, and one that does not answer stays as it is, like one at a question of its own.
   */
  async #letRest(): Promise<void> {
    this.#now()
    if (this.#looksForRest) return
    this.#looksForRest = true
    try {
      for (const [tab, view] of [...this.#pages]) {
        // A page that Electron says nothing of in this moment, like one that loads, is looked at the next time.
        await this.#rests(tab, view).catch(() => {})
      }
    } finally {
      this.#looksForRest = false
    }
  }

  async #rests(tab: string, view: WebContentsView): Promise<void> {
    const contents = view.webContents
    const url = contents.getURL()
    const used = this.#usedAt.get(tab) ?? this.#now()
    // Looked at anew after each answer, because somebody may have used it meanwhile.
    const mayRest = () => this.#usedAt.get(tab) === used && contents.getURL() === url && this.#mayRest(tab, view)
    if (this.#now() - used < this.#restMs || !mayRest()) return
    const ask = (code: string): Promise<unknown> =>
      withinTime(contents.executeJavaScriptInIsolatedWorld(AGENT_WORLD, [{ code }]), ANSWER_MS)
    const { pressed, holds, x, y } = (await ask(restScript())) as RestSays
    // What somebody does in a frame no script of Vecdo sees, nor what is left of it in the page once that has closed.
    if (holds || !mayRest() || (pressed && this.#framed.has(tab))) return
    // Asked once: one that says so, or that stands still at it, like at a question to the user, is left alone.
    const isLost = await ask(leaveScript()).catch(() => true)
    if (!mayRest()) return
    if (isLost) {
      this.#holding.add(tab)
      return
    }
    const program = contents.getOSProcessId()
    // Never 0, which a page without a program has: that would end Vecdo itself.
    if (!Number.isInteger(program) || program <= 0) return
    this.#resting.set(tab, { url, x, y, ended: false, next: null })
    try {
      process.kill(program, 'SIGKILL')
    } catch {
      this.#resting.delete(tab)
    }
  }

  #mayRest(tab: string, view: WebContentsView): boolean {
    if (this.#pages.get(tab) !== view || this.#looked(tab, view)) return false
    if ([this.#resting, this.#holding, this.#sent, this.#working].some((pages) => pages.has(tab))) return false
    const others = [...this.#pages.values()].filter((other) => other !== view).map(({ webContents }) => webContents)
    return couldRest(view.webContents) && !othersNeed(view.webContents, others)
  }

  /**
   * Gives the keys to the page of a task, like after the user opened an address in it: only while the panel shows it and
   * the window has them. A page never takes them by itself (`focusOnNavigation`).
   */
  focus(tab: string): void {
    const view = this.#pages.get(tab)
    if (view?.getVisible() && this.#window.isFocused()) view.webContents.focus()
  }

  act(tab: string, action: BrowserAction): void {
    const contents = this.#pages.get(tab)?.webContents
    if (!contents) return
    if (action === 'stop') contents.stop()
    const history = contents.navigationHistory
    if (action === 'back' && history.canGoBack()) this.#loads(tab, () => history.goBack())
    if (action === 'forward' && history.canGoForward()) this.#loads(tab, () => history.goForward())
    if (action === 'reload') this.#loads(tab, () => contents.reload())
  }

  /**
   * Shows the page of a task at `bounds`, and hides the others. `null` hides them all; a tab without bounds is covered by
   * a menu or a dialog of the window, which shows its picture in its place: hidden, while the user still looks at it, so
   * that it keeps the size of the panel. A page that an agent uses takes the size of the panel while shown, also of each
   * frame of a panel that slides in, and that of a laptop again a moment after it was hidden, or at once when the agent
   * acts in it.
   */
  place(tab: string | null, bounds: Bounds | null): void {
    for (const [name, view] of this.#pages) {
      const shown = name === tab && bounds !== null
      const was = view.getVisible()
      // Seen until this moment, or from now on: then one that rests loads again.
      if (name === tab || was) this.wake(name)
      if (shown) view.setBounds(this.#pixels(bounds))
      view.setVisible(shown)
      if (shown && this.#getsKeys === name) {
        this.#getsKeys = null
        this.focus(name)
      }
      if (name === tab && bounds === null) {
        this.#covered.add(name)
        clearTimeout(this.#settling.get(name))
        this.#settling.delete(name)
        continue
      }
      const uncovered = this.#covered.delete(name)
      if (shown === was && !uncovered) continue
      clearTimeout(this.#settling.get(name))
      this.#settling.delete(name)
      if (shown) void this.#fit(name)
      else if (this.#driven.has(name)) {
        this.#settling.set(
          name,
          setTimeout(() => {
            this.#settling.delete(name)
            void this.#fit(name)
          }, this.#settleMs),
        )
      }
    }
  }

  /**
   * An agent uses the page of a task. While the panel does not show the page, it has the size of a laptop's screen, so
   * that the agent reads, clicks and sees a page with room, also when the user never looked at it.
   */
  drive(tab: string): Promise<void> {
    if (!this.#pages.has(tab)) return Promise.resolve()
    this.#driven.add(tab)
    this.#usedAt.set(tab, this.#now())
    clearTimeout(this.#settling.get(tab))
    this.#settling.delete(tab)
    return this.#fit(tab)
  }

  /**
   * Opens an address for an agent. A page that has had no page yet and is hidden gets its size first, on an empty page,
   * so that already the first script of the address sees room: one that came before the size saw 0 by 0 (tried). The
   * empty page leaves the history once the address came, so that Back does not lead to it.
   */
  async open(tab: string, url: string): Promise<void> {
    if (!opensInBrowser(url)) return
    const view = this.#page(tab)
    this.#driven.add(tab)
    const contents = view.webContents
    if (contents.getURL() === '' && !view.getVisible()) {
      this.#blankFirst.add(tab)
      await withinTime(contents.loadURL('about:blank'), this.#devtoolsMs).catch(() => {})
    }
    // Also a page that has one already, like the last address of the user, or one that the panel showed a moment ago.
    await this.drive(tab)
    // Closed meanwhile, like its tab: the agent's address does not bring it back.
    if (this.#pages.get(tab) !== view) return
    this.go(tab, url)
  }

  /**
   * A picture of the page of a task as the agent and the user see it, also while it is hidden, never shown, or the window
   * is closed, until `until`. `null` when Chromium gives none.
   */
  async picture(tab: string, until?: number): Promise<NativeImage | null> {
    const view = this.#pages.get(tab)
    if (!view) return null
    const picture = await pictureOf(view, () => this.#redraw(tab), until)
    // The size that only made it draw again goes, when the page has one of its own.
    void this.#fit(tab)
    return picture
  }

  /** Changes the size of a page to what it needs now, after what changed it before. */
  #fit(tab: string): Promise<void> {
    return this.#serially(tab, () => this.#fitNow(tab))
  }

  /** Runs what changes the size of a page after what changed it before, so that the last word counts. */
  #serially(tab: string, work: () => Promise<void>): Promise<void> {
    if (!this.#pages.has(tab)) return Promise.resolve()
    const next = (this.#fitting.get(tab) ?? Promise.resolve()).then(work).catch(() => {})
    this.#fitting.set(tab, next)
    return next
  }

  /**
   * A page that an agent uses gets the size of a laptop while hidden, and loses it when the panel shows it, which gives it
   * the size of the panel. Done with the DevTools protocol: in Electron 45 a hidden page takes no size from its bounds
   * (tried: still 0 wide), and one that takes a size this way draws while it is hidden. A page that the panel hid a moment
   * ago waits for the settling, unless an agent acts in it.
   */
  async #fitNow(tab: string): Promise<void> {
    const view = this.#pages.get(tab)
    if (!view || view.webContents.isDestroyed()) return
    const contents = view.webContents
    // Before its first page has come, there is no renderer to take a size, and the command would wait for ever. The
    // first page calls this again.
    if (contents.getURL() === '') return
    // Nor while it rests. The page that comes next calls this again.
    if (this.#resting.has(tab)) return
    if (this.#settling.has(tab)) return
    const size = hiddenSize({ driven: this.#driven.has(tab), visible: this.#looked(tab, view) })
    if ((size !== null) === this.#emulated.has(tab) && !this.#unsure.has(tab)) return
    const tools = await devtools(contents, this.#devtoolsMs)
    // Closed meanwhile: what is kept for the task belongs to its next page, which is not this one.
    if (!tools || this.#pages.get(tab) !== view) return
    if (size) this.#emulated.add(tab)
    else this.#emulated.delete(tab)
    const command = size
      ? tools.sendCommand('Emulation.setDeviceMetricsOverride', metrics(size))
      : tools.sendCommand('Emulation.clearDeviceMetricsOverride')
    await this.#answered(tab, view, command)
  }

  /**
   * Waits for the answer to a size, for a while. Without one, the size may still come, late, or never: the next fit asks
   * again, which changes nothing when it came.
   */
  async #answered(tab: string, view: WebContentsView, command: Promise<unknown>): Promise<void> {
    let answered = true
    try {
      await withinTime(command, this.#devtoolsMs)
    } catch {
      answered = false
    }
    // A page closed meanwhile keeps nothing.
    if (this.#pages.get(tab) !== view) return
    if (answered) this.#unsure.delete(tab)
    else this.#unsure.add(tab)
  }

  /**
   * Makes a page draw again at the size it has, like a hidden page whose window is closed, which Chromium has no drawing
   * of to copy. The same size again changes nothing for the page; `#fit` takes it away after the picture.
   */
  #redraw(tab: string): Promise<void> {
    return this.#serially(tab, async () => {
      const view = this.#pages.get(tab)
      if (!view || view.webContents.isDestroyed() || view.webContents.getURL() === '') return
      const tools = await devtools(view.webContents, this.#devtoolsMs)
      if (!tools || this.#pages.get(tab) !== view) return
      // Looked at, at the size of the panel; hidden, at that of a laptop, which the next fit keeps.
      const own = view.getBounds()
      const { width, height } = this.#looked(tab, view) && own.width > 0 && own.height > 0 ? own : UNSHOWN_SIZE
      this.#emulated.add(tab)
      await this.#answered(
        tab,
        view,
        tools.sendCommand('Emulation.setDeviceMetricsOverride', metrics({ width, height })),
      )
    })
  }

  /** Whether the user looks at the page of a task: shown in the panel, or only covered by a menu or a dialog. */
  #looked(tab: string, view: WebContentsView): boolean {
    return view.getVisible() || this.#covered.has(tab)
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

  /** A picture of the page, a JPEG, to stand in for it while a menu covers it. Also of a page that is hidden. */
  async still(tab: string): Promise<Buffer | null> {
    const view = this.#pages.get(tab)
    if (!view) return null
    const picture = await pictureOf(view)
    return picture?.toJPEG(85) ?? null
  }

  /** Opens what the page of a task shows in the browser of the user. */
  openOutside(tab: string): void {
    const url = this.#pages.get(tab)?.webContents.getURL()
    if (url && opensInBrowser(url) && url !== 'about:blank') void shell.openExternal(url)
  }

  /** An agent presses something in the page of a task: what that opens stays in the one page that the agent sees. */
  async pressedByAgent<T>(tab: string, work: () => Promise<T>): Promise<T> {
    this.#pressing.add(tab)
    this.#presses.set(tab, { at: Date.now(), byAgent: true })
    try {
      return await work()
    } finally {
      this.#pressing.delete(tab)
    }
  }

  #pressed(tab: string): void {
    this.#presses.set(tab, { at: Date.now(), byAgent: this.#pressing.has(tab) })
  }

  /** What a page opens, like the window of "Sign in with Google" or a link for a new tab (`opensIn`). */
  #opens(tab: string, contents: WebContents, { url, disposition }: HandlerDetails): WindowOpenHandlerResponse {
    const where = opensIn(url, this.#presses.get(tab), Date.now())
    if (where === 'same' && url !== '') void contents.loadURL(url).catch(() => {})
    if (where !== 'tab') return { action: 'deny' }
    // One press opens one page.
    this.#presses.delete(tab)
    return {
      action: 'allow',
      // As in Chrome: the page goes on when the one that opened it is closed.
      outlivesOpener: true,
      overrideBrowserWindowOptions: { webPreferences: PAGE_PREFERENCES },
      createWindow: (options) => {
        // The page that Chromium made for it, which the types of Electron leave out.
        const { webContents } = options as { webContents?: WebContents }
        const opened = `page-${randomUUID()}`
        // Without a page from Chromium, like for some links, nothing has loaded the address yet.
        const view = this.#add(opened, webContents)
        if (!webContents) this.go(opened, url)
        this.#openers.set(opened, { opener: tab, since: Date.now() })
        const front = disposition !== 'background-tab'
        if (front && this.#window.isFocused() && contents.isFocused()) this.#getsKeys = opened
        this.#window.webContents.send('vecdo:browser-opened', tab, opened, front)
        return view.webContents
      },
    }
  }

  /** A page that closed itself, like the window of a sign-in that is done: the one that opened it has the keys again. */
  #closedItself(tab: string): void {
    const opener = this.#openers.get(tab)?.opener
    if (opener !== undefined && this.#pages.get(tab)?.getVisible() && this.#window.isFocused()) this.#getsKeys = opener
    this.close(tab)
    if (!this.#window.isDestroyed()) this.#window.webContents.send('vecdo:browser-closed', tab)
  }

  close(tab: string): void {
    const view = this.#pages.get(tab)
    if (!view) return
    this.#pages.delete(tab)
    this.#presses.delete(tab)
    this.#openers.delete(tab)
    this.#problems.delete(tab)
    this.#logs.delete(tab)
    for (const pages of [this.#driven, this.#emulated, this.#unsure, this.#blankFirst, this.#covered]) pages.delete(tab)
    for (const pages of [this.#resting, this.#usedAt, this.#holding, this.#sent, this.#coming]) pages.delete(tab)
    for (const pages of [this.#returning, this.#cameBack, this.#framed]) pages.delete(tab)
    this.#fitting.delete(tab)
    clearTimeout(this.#settling.get(tab))
    this.#settling.delete(tab)
    if (!this.#window.isDestroyed()) this.#window.contentView.removeChildView(view)
    // A page that closed itself is not there any more, whatever the types of Electron say.
    const contents = view.webContents as WebContents | undefined
    if (contents && !contents.isDestroyed()) contents.close()
  }

  /** Closes the pages of tasks that are gone or archived. Not one of a moment ago, of which the window has not heard yet. */
  keep(tabs: string[]): void {
    const kept = new Set(tabs)
    const isNew = (tab: string) => Date.now() - (this.#openers.get(tab)?.since ?? 0) < 5_000
    for (const tab of [...this.#pages.keys()]) if (!kept.has(tab) && !isNew(tab)) this.close(tab)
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
    downloadListeners.delete(this.#downloaded)
    for (const tab of [...this.#pages.keys()]) this.close(tab)
    comingListeners.delete(this.#comes)
    clearInterval(this.#restTimer)
  }

  #page(tab: string): WebContentsView {
    return this.#pages.get(tab) ?? this.#add(tab)
  }

  /** Makes the page of `tab`, or takes `webContents`, one that Chromium made for a page that opened it. */
  #add(tab: string, webContents?: WebContents): WebContentsView {
    const view = new WebContentsView(webContents ? { webContents } : { webPreferences: PAGE_PREFERENCES })
    view.setBackgroundColor('#ffffff')
    // Like the card around it in the panel.
    view.setBorderRadius(7)
    view.setVisible(false)
    this.#window.contentView.addChildView(view)
    const contents = view.webContents
    contents.setWindowOpenHandler((details) => this.#opens(tab, contents, details))
    // Also a press in a frame of another site, like the button of Google.
    contents.on('before-mouse-event', (_event, mouse) => {
      if (mouse.type === 'mouseDown') this.#pressed(tab)
    })
    // `window.close()` of the page. One that the user closed is not among the pages any more.
    contents.on('destroyed', () => {
      if (this.#pages.get(tab) === view) this.#closedItself(tab)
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
    contents.on('did-stop-loading', () => {
      // Nothing came, like when the user stopped it or its server has no page there any more: then it is as one that
      // stopped by itself, and Electron says nothing of that.
      if (this.#returning.delete(tab)) this.#problems.set(tab, STOPPED)
    })
    for (const name of ['did-stop-loading', 'did-navigate', 'did-navigate-in-page', 'page-title-updated'] as const) {
      contents.on(name as 'did-stop-loading', tell)
    }
    /** Another page stands there now: what was written in the one before is gone with it. */
    const came = () => {
      for (const pages of [this.#returning, this.#holding, this.#framed]) pages.delete(tab)
      if ((this.#coming.get(tab) ?? 'GET') === 'GET') this.#sent.delete(tab)
      else this.#sent.add(tab)
      this.#coming.delete(tab)
    }
    contents.on('did-fail-load', (_event, code, description, url, mainFrame) => {
      const problem = mainFrame ? problemOf(code, description, url) : null
      if (problem === null) return
      came()
      this.#problems.set(tab, problem)
      tell()
    })
    // A new page starts with empty logs. The first page of an agent gets its size as soon as it has a renderer, and the
    // empty page that it may have begun with leaves the history.
    contents.on('did-navigate', (_event, url) => {
      this.#logs.delete(tab)
      // What was pressed in the page before says nothing about this one, which may open an advertisement as it loads.
      this.#presses.delete(tab)
      void this.#fit(tab)
      came()
      if (url === 'about:blank' || !this.#blankFirst.delete(tab)) return
      const history = contents.navigationHistory
      if (history.getActiveIndex() > 0 && history.getEntryAtIndex(0)?.url === 'about:blank')
        history.removeEntryAtIndex(0)
    })
    contents.on('console-message', ({ level, message, sourceId, lineNumber }) => {
      // Electron says this of every page while Vecdo is developed; it is not about the page.
      if (message.startsWith('Electron Security Warning')) return
      const source = sourceId ? ` (${sourceId.split('/').pop()}:${lineNumber})` : ''
      this.#log(tab, `[${level}] ${message}${source}`)
    })
    contents.on('render-process-gone', () => {
      // Chromium keeps the size it was asked for through the crash; the next fit asks again, for the renderer that
      // comes next.
      this.#unsure.add(tab)
      const rest = this.#resting.get(tab)
      if (rest) {
        rest.ended = true
        rest.next?.()
        return
      }
      this.#problems.set(tab, STOPPED)
      tell()
    })
    // The keys of Vecdo, like ⌘K, belong to the window also while the page has the keys. Plain Esc stays with fields,
    // modals or page listeners inside the page when used, and otherwise notifies the window without stealing focus unless
    // the window consumes it. Only inject the watcher into the isolated world of the top frame, never untrusted subframes.
    contents.on('did-frame-finish-load', (_event, isMainFrame) => {
      if (!isMainFrame) return
      const watches = [{ code: escapeWatchScript() }, { code: typedWatchScript() }]
      void contents.executeJavaScriptInIsolatedWorld(AGENT_WORLD, watches).catch(() => {})
    })
    contents.on('frame-created', (_event, { frame }) => {
      if (frame?.parent !== null) this.#framed.add(tab)
    })
    // What somebody draws counts as written too, and so does each press while the page loads, because nothing hears yet
    // what it chose there.
    const draws = drawing()
    contents.on('input-event', (_event, input) => {
      const isPress = input.type === 'mouseDown' || input.type === 'gestureTap'
      if (draws(input) || (isPress && contents.isLoading())) this.#holding.add(tab)
    })
    contents.on('before-input-event', (event, input) => {
      const press = {
        ...{ key: input.key, code: input.code, meta: input.meta, control: input.control },
        ...{ shift: input.shift, alt: input.alt },
      }
      if (input.type !== 'keyDown') return
      if (!isAppKey(press, mac) && (mayWrite(press) || contents.isLoading())) this.#holding.add(tab)
      // A key of the app that is held acts once, like ⇧⌘B, which would open and close the panel while it repeats.
      if (input.isAutoRepeat && isAppKey(press, mac)) return event.preventDefault()
      const action = pageKey(press, mac)
      if (action) {
        event.preventDefault()
        this.act(tab, action)
        return
      }
      if (isEscapeKey(press)) {
        if (input.isAutoRepeat) return
        const frame = contents.focusedFrame
        if (frame && frame !== contents.mainFrame) return
        const forward = () => {
          if (!this.#window.isDestroyed()) this.#window.webContents.send('vecdo:browser-key', press)
        }
        void contents
          .executeJavaScriptInIsolatedWorld(AGENT_WORLD, [{ code: escapeCheckScript() }])
          .then((kept) => !kept && forward(), forward)
        return
      }
      if (!isAppKey(press, mac)) return this.#pressed(tab)
      event.preventDefault()
      this.#window.webContents.focus()
      this.#window.webContents.send('vecdo:browser-key', press)
    })
    contents.on('context-menu', (_event, params) => this.#menu(tab, params))
    this.#pages.set(tab, view)
    this.#usedAt.set(tab, this.#now())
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
