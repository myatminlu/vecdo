import { randomUUID } from 'node:crypto'
import type { CallToolResult, Tool } from '@modelcontextprotocol/server'
import { BrowserCommand, type BrowserReply, isLocalPage, isWebPage, PressedElement, type Turn } from '@vecdo/protocol'
import type { Attachments } from './attachments.ts'
import { type Authority, SITE_ACTS, SITE_LOOKS } from './authority.ts'
import type { Decisions } from './decisions.ts'
import { pressFate } from './full-permission.ts'
import { BROWSER_TOOLS } from './instructions.ts'
import { EVERY, staysTheirs } from './stays-yours.ts'
import type { Store } from './store.ts'

// The browser of the tasks: the app shows a page for each task in its panel, and agents use the same page through tools
// of the hub. The engine has no browser of its own; it sends what agents do to the client that hosts the pages.

/** A client that shows the pages of the browser, like the desktop app. */
export interface BrowserHost {
  browse(id: string, tab: string, command: BrowserCommand): void
}

// The tools of chrome-devtools come back when the app is closed (see `Hub`), but a CLI lists its tools when it starts on
// a message: one that started while the app was open has them from its next message.
const NO_APP =
  'The browser of Vecdo is in its desktop app, which is not open now. Use a script of Playwright or Puppeteer instead, with --no-sandbox for Chrome, or the tools of chrome-devtools when you have them, and show_file for the screenshots.'

interface Waiting {
  host: BrowserHost
  resolve: (reply: BrowserReply) => void
  timer: ReturnType<typeof setTimeout>
}

/** Sends what agents do to the client that hosts the pages, and waits for its answer. */
export class Browser {
  #host: BrowserHost | null = null
  readonly #waiting = new Map<string, Waiting>()

  /** The client that shows the pages from now on. */
  host(client: BrowserHost): void {
    this.#host = client
  }

  /** Whether a client shows the pages now: the app of Vecdo is open. */
  get hosted(): boolean {
    return this.#host !== null
  }

  /** A client that went away, like the app that was quit. What it still had to answer fails. */
  leave(client: BrowserHost): void {
    if (this.#host === client) this.#host = null
    for (const [id, waiting] of this.#waiting) {
      if (waiting.host === client) this.#finish(id, { ok: false, error: 'The app of Vecdo closed before it answered.' })
    }
  }

  answer(id: string, reply: BrowserReply): void {
    this.#finish(id, reply)
  }

  run(tab: string, command: BrowserCommand, timeoutMs: number): Promise<BrowserReply> {
    const host = this.#host
    if (!host) return Promise.resolve({ ok: false, error: NO_APP })
    const id = randomUUID()
    return new Promise((resolve) => {
      const seconds = Math.round(timeoutMs / 1000)
      const timer = setTimeout(
        () => this.#finish(id, { ok: false, error: `The browser did not answer within ${seconds} seconds.` }),
        timeoutMs,
      )
      this.#waiting.set(id, { host, resolve, timer })
      host.browse(id, tab, command)
    })
  }

  #finish(id: string, reply: BrowserReply): void {
    const waiting = this.#waiting.get(id)
    if (!waiting) return
    this.#waiting.delete(id)
    clearTimeout(waiting.timer)
    waiting.resolve(reply)
  }
}

const READS = { readOnlyHint: true, openWorldHint: true }
const ACTS = { readOnlyHint: false, destructiveHint: false, openWorldHint: true }
const words = (description: string) => ({ type: 'string', description })
const ELEMENT = words('The element, named like e12 by browser_look')
const NOTHING = { type: 'object' as const, properties: {} }

const DEFINED: (Omit<Tool, 'description'> & { name: keyof typeof BROWSER_TOOLS })[] = [
  {
    name: 'browser_open',
    inputSchema: {
      type: 'object',
      properties: { url: words('The whole address, like http://localhost:3000/settings or https://example.com') },
      required: ['url'],
    },
    annotations: ACTS,
  },
  { name: 'browser_look', inputSchema: NOTHING, annotations: READS },
  {
    name: 'browser_click',
    inputSchema: { type: 'object', properties: { element: ELEMENT }, required: ['element'] },
    annotations: ACTS,
  },
  {
    name: 'browser_type',
    inputSchema: {
      type: 'object',
      properties: {
        element: ELEMENT,
        text: words('What the field should say'),
        submit: { type: 'boolean', description: 'Press Enter after it, like to send a search' },
      },
      required: ['element', 'text'],
    },
    annotations: ACTS,
  },
  {
    name: 'browser_press',
    inputSchema: {
      type: 'object',
      properties: { key: words('Like Enter, Escape, Tab, ArrowDown, Backspace or a letter') },
      required: ['key'],
    },
    annotations: ACTS,
  },
  {
    name: 'browser_scroll',
    inputSchema: {
      type: 'object',
      properties: {
        direction: { type: 'string', enum: ['down', 'up'] },
        element: words('Or an element to scroll to, named like e12 by browser_look'),
      },
    },
    annotations: READS,
  },
  {
    name: 'browser_history',
    inputSchema: {
      type: 'object',
      properties: { to: { type: 'string', enum: ['back', 'forward', 'reload'] } },
      required: ['to'],
    },
    annotations: ACTS,
  },
  {
    name: 'browser_screenshot',
    inputSchema: {
      type: 'object',
      properties: {
        show_user: { type: 'boolean', description: 'Show it to the user in the chat too' },
        title: words('What it shows, for the user, like "The new login page, after the fix"'),
      },
    },
    annotations: READS,
  },
  { name: 'browser_logs', inputSchema: NOTHING, annotations: READS },
  {
    name: 'browser_run',
    inputSchema: {
      type: 'object',
      properties: { script: words('JavaScript whose last value is the result, like document.title') },
      required: ['script'],
    },
    annotations: ACTS,
  },
  {
    name: 'browser_wait',
    inputSchema: {
      type: 'object',
      properties: {
        text: words('The text to wait for'),
        seconds: { type: 'number', description: 'At most this long, up to 30. 10 when not given' },
      },
    },
    annotations: READS,
  },
]

const TOOLS: Tool[] = DEFINED.map((tool) => ({ ...tool, description: BROWSER_TOOLS[tool.name] }))

/** What an agent wrote as an address, as a whole one: `localhost:3000` on http, `example.com` on https. */
export function webAddress(written: string): string {
  const text = written.trim()
  if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !/^(localhost|[\w.-]+):\d+/i.test(text)) return text
  const local = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|[\w-]+\.localhost)(:\d+)?(\/|$)/i.test(text)
  return `${local ? 'http' : 'https'}://${text}`
}

/** The command of a tool, or why its arguments do not make one. */
export function commandOf(name: string, args: Record<string, unknown>): BrowserCommand | string {
  const text = (key: string) => (typeof args[key] === 'string' ? (args[key] as string).trim() : '')
  const command = (() => {
    switch (name) {
      case 'browser_open':
        return { action: 'open', url: webAddress(text('url')) }
      case 'browser_look':
        return { action: 'look' }
      case 'browser_click':
        return { action: 'click', ref: text('element') }
      case 'browser_type':
        return {
          action: 'type',
          ref: text('element'),
          text: typeof args.text === 'string' ? args.text : '',
          submit: args.submit === true,
        }
      case 'browser_press':
        return { action: 'press', key: text('key') }
      case 'browser_scroll':
        return { action: 'scroll', ref: text('element') || null, down: text('direction') !== 'up' }
      case 'browser_history':
        return { action: 'history', to: text('to') }
      case 'browser_screenshot':
        return { action: 'screenshot' }
      case 'browser_logs':
        return { action: 'logs' }
      case 'browser_run':
        return { action: 'run', script: text('script') }
      case 'browser_wait': {
        const seconds = typeof args.seconds === 'number' ? Math.min(30, Math.max(0, args.seconds)) : 10
        return { action: 'wait', text: text('text') || null, seconds }
      }
    }
    return null
  })()
  if (command === null) return `There is no tool ${name}`
  const parsed = BrowserCommand.safeParse(command)
  if (!parsed.success) return parsed.error.issues.map((issue) => issue.message).join('; ')
  return parsed.data
}

/** How long the browser may take for a command. */
function timeoutOf(command: BrowserCommand): number {
  if (command.action === 'open' || command.action === 'history') return 45_000
  if (command.action === 'wait') return (command.seconds + 10) * 1000
  return 30_000
}

/** What only looks at a page, or goes to one. The rest clicks, types or runs code there, with the user's sign-ins. */
const ONLY_LOOKS = new Set<BrowserCommand['action']>([
  ...(['where', 'open', 'look', 'about', 'screenshot', 'scroll', 'history', 'logs', 'wait'] as const),
])

/** What the agent wants to do, for the question to the user. */
function doing(command: BrowserCommand, url: string): string {
  if (command.action === 'open') return `Open ${url}`
  const what: Record<BrowserCommand['action'], string> = {
    where: 'See the address of',
    open: 'Open',
    look: 'Read',
    about: 'Read',
    screenshot: 'Take a picture of',
    click: 'Click in',
    type: 'Type into',
    press: 'Press a key in',
    scroll: 'Scroll',
    history: 'Go back, forward or reload',
    logs: 'Read the console of',
    run: 'Run JavaScript in',
    read: 'Read by JavaScript',
    wait: 'Wait for',
  }
  return `${what[command.action]} ${url}`
}

/** What the app told of an element (`about`), `null` when it is not that. */
export function pressedElement(told: string): PressedElement | null {
  try {
    return PressedElement.parse(JSON.parse(told))
  } catch {
    return null
  }
}

/** The words by which a press is judged: what has none has the empty ones, which say nothing of what it does. */
export function judgedWords({ field, says }: PressedElement): string[] {
  return says.length > 0 || field ? says : ['']
}

/** Whether Enter in a field only looks for something, by its name, and not by a hint in it, like "Search people". */
export function isSearch({ role, says: [name = ''] }: PressedElement): boolean {
  if (role === 'searchbox') return true
  const isWritten = role === 'textbox' || role === 'combobox'
  return isWritten && /^(?:search|find|filter|look up|go to|jump to)\b|\bsearch\b/i.test(name)
}

// On a site that only full permission lets an agent use, Vecdo judges what is pressed by what the page says of it. What
// it cannot see that way does not go there: the agent is told how it can. A script there only reads, which the browser
// itself sees to (`read`).

/** For a key that may press what has the focus, or what the site made of it. */
const PRESS_BY_CLICK =
  'Nothing was pressed. On a site that is not on this computer, browser_press only moves around, with Tab, Escape, the arrows, Home, End, PageUp and PageDown. Press a button with browser_click and write with browser_type, so that Vecdo sees what it is.'
const SEND_BY_CLICK =
  'Nothing was typed. On a site that is not on this computer, submit only works in a field that searches, because Vecdo does not see what else Enter would send. Type it without submit, and then press the button with browser_click.'
/** For a link whose words may do more than lead somewhere: its address, opened by itself, only shows a page. */
const openInstead = (to: string) =>
  `Nothing was clicked. By what it says, this link may do something that nobody takes back, and Vecdo cannot see whether it only leads to a page. Open its address with browser_open instead: ${to}`
const TOO_MUCH =
  'Nothing was clicked. This says more than Vecdo reads before a click on a site that is not on this computer. Click something smaller in it.'
const ELSEWHERE_NOW = 'Nothing was clicked: the page is another one now. Look at it with browser_look first.'
/** Keys that press nothing, also with Shift. */
const MOVES = /^(?:Shift\+)?(?:Tab|Escape|Arrow(?:Up|Down|Left|Right)|Home|End|PageUp|PageDown)$/

interface Caller {
  turn: Turn
  projectId: string
}

const text = (words: string): CallToolResult => ({ content: [{ type: 'text', text: words }] })
const failure = (words: string): CallToolResult => ({ ...text(words), isError: true })

/**
 * The tools of the hub for the browser of a task. Pages on this computer need no permission, like the app of the task;
 * every other site is asked once, as the owner chose on 2026-12-09, with the usual answers: once, for the task, or
 * always in the project.
 */
export class BrowserTools {
  readonly #store: Store
  readonly #decisions: Decisions
  readonly #attachments: Attachments
  readonly #browser: Browser
  /**
   * The sites that each turn may use, once the user has said so, so that one answer covers what follows in the turn.
   * `looks`: only to look at, because Vecdo Bot said so: a click or a text there is asked by itself. `watched`: nobody
   * said so, only full permission lets the agent use it, so what it presses there is looked at by itself (`#watched`).
   */
  readonly #allowed = new Map<string, Map<string, 'all' | 'looks' | 'watched'>>()
  #gate: Pick<Authority, 'readOutside'> | null = null

  constructor(parts: { store: Store; decisions: Decisions; attachments: Attachments; browser: Browser }) {
    this.#store = parts.store
    this.#decisions = parts.decisions
    this.#attachments = parts.attachments
    this.#browser = parts.browser
  }

  /** A task that looks at a page of the web is marked, because the page may want something of it (authority.ts). */
  useGate(gate: Pick<Authority, 'readOutside'>): void {
    this.#gate = gate
  }

  get tools(): Tool[] {
    return TOOLS
  }

  has(name: string): boolean {
    return TOOLS.some((tool) => tool.name === name)
  }

  /** Whether the app of Vecdo is open, which shows the browser of the tasks. */
  get appOpen(): boolean {
    return this.#browser.hosted
  }

  async call(caller: Caller, name: string, args: Record<string, unknown>): Promise<CallToolResult> {
    const command = commandOf(name, args)
    if (typeof command === 'string') return failure(command)
    const tab = this.#store.getChat(caller.turn.chatId).workspaceId
    // The site that the agent would use: where it goes, or where the page is now.
    let url: string
    if (command.action === 'open') {
      if (!isWebPage(command.url) || command.url === 'about:blank') {
        return failure('Only pages of the web open: an address with http or https.')
      }
      url = command.url
    } else {
      const where = await this.#browser.run(tab, { action: 'where' }, 10_000)
      if (!where.ok) return failure(where.error)
      if (where.url === '' || where.url === 'about:blank') {
        return failure('No page is open in the browser of this task. Open one with browser_open.')
      }
      url = where.url
    }
    const refused = await this.#allowSite(caller.turn, url, doing(command, url), !ONLY_LOOKS.has(command.action))
    if (refused) return failure(refused)
    this.#sees(caller.turn, url)
    const asked = await this.#watched(caller.turn, tab, url, command)
    if ('refused' in asked) return failure(asked.refused)
    const reply = await this.#browser.run(tab, asked, timeoutOf(command))
    if (!reply.ok) return failure(reply.error)
    // A page of this computer may lead to one elsewhere.
    this.#sees(caller.turn, reply.url)
    const words = [`${reply.title || 'A page without a title'} at ${reply.url}`, reply.text]
      .filter(Boolean)
      .join('\n\n')
    if (!reply.picture) return text(words)
    const picture = { type: 'image' as const, data: reply.picture.data, mimeType: reply.picture.mediaType }
    if (args.show_user !== true) return { content: [picture, { type: 'text', text: words }] }
    const title = typeof args.title === 'string' ? args.title.trim().slice(0, 200) : ''
    const fileName = `screenshot-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`
    const [kept] = this.#attachments.keep([
      { id: randomUUID(), name: fileName, mediaType: reply.picture.mediaType, data: reply.picture.data },
    ])
    if (kept) {
      const { path: _copy, ...file } = kept
      this.#store.append(caller.turn, { type: 'file.shown', file, title: title || null })
    }
    return { content: [picture, { type: 'text', text: `${words}\n\nThe user sees this picture in the chat now.` }] }
  }

  #sees({ chatId }: Turn, url: string): void {
    if (isWebPage(url) && url !== 'about:blank' && !isLocalPage(url)) this.#gate?.readOutside(chatId, 'the web')
  }

  /**
   * What of the presses on a page is looked at: `all` on a site that only full permission lets the agent use, and not the
   * user themselves; where they allowed it, only what they keep for themselves in this task, like merging, which a button
   * there does too (stays-yours.ts).
   */
  #looksAt({ id, chatId }: Turn, url: string): 'all' | 'kept' | null {
    if (isLocalPage(url)) return null
    const may = this.#allowed.get(id)?.get(new URL(url).host)
    if (may === 'watched') return 'all'
    return may !== undefined && staysTheirs(this.#store, chatId, EVERY, { text: url }) !== null ? 'kept' : null
  }

  /**
   * What the browser does of a command. On a site whose presses are looked at (`#looksAt`), a script only reads, and
   * before a click the app says what the element is and all that it says now: one like "Merge pull request" is the
   * user's, as the same is as a command. Then only that element is clicked, while it is what was judged. `refused`: why
   * nothing is done, or how the agent can do it so that Vecdo sees what it is.
   */
  async #watched(
    turn: Turn,
    tab: string,
    url: string,
    command: BrowserCommand,
  ): Promise<BrowserCommand | { refused: string }> {
    const looks = this.#looksAt(turn, url)
    if (!looks) return command
    if (command.action === 'run') return { action: 'read', script: command.script }
    if (command.action === 'press') return MOVES.test(command.key) ? command : { refused: PRESS_BY_CLICK }
    if (command.action !== 'click' && !(command.action === 'type' && command.submit)) return command
    const { ref } = command
    const told = await this.#browser.run(tab, { action: 'about', ref }, 30_000)
    if (!told.ok) return { refused: told.error }
    const { host } = new URL(url)
    const element = pressedElement(told.text)
    if (!element || !isWebPage(told.url) || new URL(told.url).host !== host) return { refused: ELSEWHERE_NOW }
    if (command.action === 'type') return isSearch(element) ? command : { refused: SEND_BY_CLICK }
    if (!element.whole) return { refused: TOO_MUCH }
    const judged = judgedWords(element)
    if (element.to !== null && judged.some((words) => pressFate(words).does === 'critical')) {
      return { refused: openInstead(element.to) }
    }
    // What only holds a value, like a field without a name, does nothing when it is clicked.
    if (judged.length > 0) {
      const permission = await this.#decisions.allowPress(turn, host, told.url, judged, looks === 'kept')
      if (!permission.allowed) return { refused: permission.message }
    }
    return { action: 'click', ref, about: told.text }
  }

  /** Why the agent may not use this site, or `null` when it may. `acts`: it would do more there than look. */
  async #allowSite(turn: Turn, url: string, detail: string, acts: boolean): Promise<string | null> {
    if (isLocalPage(url)) return null
    let site: string
    try {
      site = new URL(url).host
    } catch {
      return 'This is not an address of the web.'
    }
    const before = this.#allowed.get(turn.id)?.get(site)
    if (before === 'all' || (before === 'looks' && !acts)) return null
    // Turned off meanwhile, it is asked as always.
    if (before === 'watched' && this.#store.fullPermissionIn(turn.chatId)) return null
    const permission = await this.#decisions.allowSite(turn, site, detail, acts ? SITE_ACTS : SITE_LOOKS)
    if (!permission.allowed) return permission.message
    const sites = this.#allowed.get(turn.id) ?? new Map<string, 'all' | 'looks' | 'watched'>()
    this.#allowed.set(turn.id, sites.set(site, permission.byBot ? 'looks' : permission.watched ? 'watched' : 'all'))
    // Only the latest turns are remembered.
    for (const old of this.#allowed.keys()) {
      if (this.#allowed.size <= 200) break
      this.#allowed.delete(old)
    }
    return null
  }
}
