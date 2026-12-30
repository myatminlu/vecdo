import type { BrowserMessage, EngineClient, TerminalMessage } from '@vecdo/client'
import type {
  Account,
  Automation,
  Backup,
  BotCard,
  Change,
  Chat,
  ChatEvent,
  Confirmation,
  DeciderRun,
  Decision,
  Device,
  FollowUp,
  Idea,
  Level,
  McpServer,
  PauseState,
  Preference,
  Project,
  Settings,
  Skill,
  VecdoBot,
  Workspace,
} from '@vecdo/protocol'
import { useCallback, useRef, useSyncExternalStore } from 'react'
import { bridge } from '../engine.ts'
import { Browsed } from '../panel/browsed.ts'
import { KnownPulls } from './pulls.ts'

/** What the screens show of the engine. Its changes keep it up to date, so nothing is asked twice. */
export interface EngineData {
  /** `false` until the first lists have come. */
  loaded: boolean
  settings: Settings | null
  /** The accounts that are not removed, in the order they were added. */
  accounts: Account[]
  /** Also those that were removed, which old turns still name. */
  allAccounts: Account[]
  projects: Project[]
  workspaces: Workspace[]
  chats: Chat[]
  /** The decisions that wait for the user, oldest first. */
  waiting: Decision[]
  /** What every agent gets, `null` until known. */
  skills: Skill[] | null
  servers: McpServer[]
  /** What the Decider thought lately, in no order. */
  deciderRuns: DeciderRun[]
  /** The tasks that Vecdo starts by itself at the times the user set, the first made first. */
  automations: Automation[]
  /** What agents look at again later, also those that ran or were cancelled. */
  followUps: FollowUp[]
  /** What the user keeps for later, the newest first. */
  ideas: Idea[]
  /** How the user likes to work, also what was noticed once and what they took out. */
  preferences: Preference[]
  /** The devices that the engine knows, the first added first: what proves that an answer comes from the user. */
  devices: Device[]
  /** What `vecdo` in a terminal asked that grants something, which waits for a yes in an app. */
  confirmations: Confirmation[]
  /** The decisions that were answered with `vecdo` in a terminal, which the chat marks. */
  fromTerminal: Decision[]
  /** What Vecdo Bot answered in the user's place, which the chat marks, with why. */
  byBot: Decision[]
  /** What was set aside for the user in tasks that they lead themselves, with how each stands now. */
  setAside: Decision[]
  /** What the user paused: since when everything is held, which tasks are pausing, and how many questions are kept. */
  pause: PauseState
  /** What Vecdo kept before a command took it away, for Undo, the newest first. `null` until known. */
  backups: Backup[] | null
  /** How often the local setup of each project changed since the app began, so that what shows it asks for it again. */
  localChanges: Record<string, number>
  /** Vecdo Bot with its board. `null` for an engine from before it, which knows none. */
  bot: VecdoBot | null
  /** How the cards stand that Vecdo Bot prepared for the user, the newest first. `null` until known. */
  cards: BotCard[] | null
}

export const NO_DATA: EngineData = {
  loaded: false,
  settings: null,
  accounts: [],
  allAccounts: [],
  projects: [],
  workspaces: [],
  chats: [],
  waiting: [],
  skills: null,
  servers: [],
  deciderRuns: [],
  automations: [],
  followUps: [],
  ideas: [],
  preferences: [],
  devices: [],
  confirmations: [],
  fromTerminal: [],
  byBot: [],
  setAside: [],
  pause: { all: null, pausing: [], kept: 0 },
  backups: null,
  localChanges: {},
  bot: null,
  cards: null,
}

/** Puts `item` in place of the one with its id, or adds it at the end. */
export function upsert<T extends { id: string }>(list: T[], item: T): T[] {
  const at = list.findIndex((other) => other.id === item.id)
  return at === -1 ? [...list, item] : list.with(at, item)
}

const without = <T extends { id: string }>(list: T[], id: string) => list.filter((item) => item.id !== id)

/** What a change of the engine does. A change always has the whole object as it is now. */
export function applyChange(data: EngineData, change: Change): EngineData {
  switch (change.kind) {
    case 'settings':
      return { ...data, settings: change.settings }
    case 'account': {
      const { account } = change
      const accounts = account.removedAt === null ? upsert(data.accounts, account) : without(data.accounts, account.id)
      return { ...data, accounts, allAccounts: upsert(data.allAccounts, account) }
    }
    case 'project':
      return { ...data, projects: upsert(data.projects, change.project) }
    case 'workspace':
      return { ...data, workspaces: upsert(data.workspaces, change.workspace) }
    case 'chat':
      return { ...data, chats: upsert(data.chats, change.chat) }
    case 'mcp':
      return { ...data, servers: upsert(data.servers, change.server) }
    case 'removed':
      if (change.what === 'account') return { ...data, accounts: without(data.accounts, change.id) }
      if (change.what === 'mcp') return { ...data, servers: without(data.servers, change.id) }
      if (change.what === 'idea') return { ...data, ideas: without(data.ideas, change.id) }
      if (change.what === 'backup') return { ...data, backups: data.backups && without(data.backups, change.id) }
      if (change.what === 'automation') return { ...data, automations: without(data.automations, change.id) }
      if (change.what === 'project') {
        // Its tasks were deleted before it, each with a change of its own.
        return { ...data, projects: without(data.projects, change.id) }
      }
      if (change.what === 'workspace') {
        const gone = new Set(data.chats.filter(({ workspaceId }) => workspaceId === change.id).map(({ id }) => id))
        return {
          ...data,
          workspaces: without(data.workspaces, change.id),
          chats: data.chats.filter(({ id }) => !gone.has(id)),
          waiting: data.waiting.filter(({ chatId }) => !gone.has(chatId)),
          followUps: data.followUps.filter(({ chatId }) => !gone.has(chatId)),
        }
      }
      return data
    case 'allowed':
      return data
    case 'decider':
      return { ...data, deciderRuns: upsert(data.deciderRuns, change.run) }
    case 'automation':
      return { ...data, automations: upsert(data.automations, change.automation) }
    case 'idea': {
      const known = data.ideas.some(({ id }) => id === change.idea.id)
      return { ...data, ideas: known ? upsert(data.ideas, change.idea) : [change.idea, ...data.ideas] }
    }
    case 'preference':
      return { ...data, preferences: upsert(data.preferences, change.preference) }
    case 'followup':
      return { ...data, followUps: upsert(data.followUps, change.followUp) }
    // Both always come as the whole list, as it is now.
    case 'devices':
      return { ...data, devices: change.devices }
    case 'confirmations':
      return { ...data, confirmations: change.confirmations }
    case 'pause':
      return { ...data, pause: change.pause }
    case 'bot':
      return { ...data, bot: change.bot }
    case 'card': {
      // Until the list has come, which will have it.
      if (!data.cards) return data
      const known = data.cards.some(({ id }) => id === change.card.id)
      return { ...data, cards: known ? upsert(data.cards, change.card) : [change.card, ...data.cards] }
    }
    case 'local': {
      const { projectId } = change
      return { ...data, localChanges: { ...data.localChanges, [projectId]: (data.localChanges[projectId] ?? 0) + 1 } }
    }
    case 'backup': {
      // Until the list has come, which will have it.
      if (!data.backups) return data
      const known = data.backups.some(({ id }) => id === change.backup.id)
      return { ...data, backups: known ? upsert(data.backups, change.backup) : [change.backup, ...data.backups] }
    }
  }
}

/** Whether Vecdo itself set it aside for the user. What the bot answered or set aside is with the rest of its answers. */
const isSetAside = ({ aside, byBot }: Decision): boolean => Boolean(aside) && !byBot

/** A decision that is asked stays until it is answered or dropped. */
export function applyDecision(data: EngineData, decision: Decision): EngineData {
  const others = without(data.waiting, decision.id)
  if (decision.status !== 'waiting') {
    // An answer from the terminal is kept, so that the chat can say where it came from.
    const fromTerminal = decision.fromTerminal ? upsert(data.fromTerminal, decision) : data.fromTerminal
    const byBot = decision.byBot ? upsert(data.byBot, decision) : data.byBot
    const setAside = isSetAside(decision) ? upsert(data.setAside, decision) : data.setAside
    return { ...data, waiting: others, fromTerminal, byBot, setAside }
  }
  return { ...data, waiting: [...others, decision].sort((a, b) => a.createdAt - b.createdAt) }
}

/** How often the logins are asked what they have left, while the app is open. It uses nothing of a plan. */
const CHECK_EVERY_MS = 10 * 60_000
/** A login that was asked this short ago is not asked again by itself, only by the user. */
const CHECKED_MS = 60_000
/** Coming back to the window asks again after this long. */
const BACK_MS = 2 * 60_000
/** Events that come close together are drawn together, so that a long chat is not copied for each of them. */
const DRAW_EVERY_MS = 16
/**
 * A chat that nothing shows any more is followed this much longer, so that going to another tab and back, or the moment
 * between reading a chat early and showing it, does not stop and start it.
 */
export const REST_AFTER_MS = 3_000

/** The events of one chat that this window follows, or followed. */
interface Feed {
  events: ChatEvent[]
  waiting: ChatEvent[]
  listeners: Set<() => void>
  timer: ReturnType<typeof setTimeout> | undefined
  problem: string | null
  ready: Promise<void>
  /**
   * Whether the engine sends its events now. A chat that nothing shows rests: its events so far are kept, the engine
   * sends no more, and showing it again goes on after the last one. Before, every chat that was opened once kept
   * streaming every letter of its agent into the window until the app closed.
   */
  live: boolean
  rest: ReturnType<typeof setTimeout> | undefined
  /** The chat is read after this event, which is 0 for all of it. */
  start: number
  /**
   * While it is read anew from `start`: the events before stay until all of it has come, so that the chat does not jump.
   * `begun`: whether its first event has come. What was on its way from the reading before is not taken.
   */
  anew: { begun: boolean } | null
  /** Takes the events that came, and tells those who show the chat. */
  draw: () => void
}

const NO_EVENTS: ChatEvent[] = []

/** The data of one connection to the engine, for `useEngineData`. */
export class EngineState {
  readonly client: EngineClient
  #data = NO_DATA
  readonly #listeners = new Set<() => void>()
  readonly #decisionListeners = new Set<(decision: Decision) => void>()
  #timer: ReturnType<typeof setInterval> | undefined
  #started: Promise<void> | null = null
  readonly #feeds = new Map<string, Feed>()
  /** Where the reading of a chat begins that is not read from its first event, see `readFrom`. */
  readonly #starts = new Map<string, number>()
  /** The terminal of each task in this window, so that a task gets its shell back after another task was shown. */
  readonly #terminals = new Map<string, string>()
  readonly #terminalListeners = new Map<string, Set<(message: TerminalMessage) => void>>()
  /** The tasks whose browser an agent used while the user did not see it, for a dot on the tab Browser of their panel. */
  readonly browsed = new Browsed()
  /** How the pull requests of the tasks stand, for whatever links to one. */
  readonly pulls = new KnownPulls()

  /** How long a chat that nothing shows is still followed. */
  readonly #restAfterMs: number

  constructor(client: EngineClient, restAfterMs = REST_AFTER_MS) {
    this.client = client
    this.#restAfterMs = restAfterMs
    client.onTerminal((message) => {
      for (const listener of this.#terminalListeners.get(message.id) ?? []) listener(message)
    })
  }

  get = (): EngineData => this.#data

  /** Every decision that is asked, answered or dropped from now on, also those that no longer wait. */
  onDecision = (listener: (decision: Decision) => void): (() => void) => {
    this.#decisionListeners.add(listener)
    return () => this.#decisionListeners.delete(listener)
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  /**
   * Does what an agent asked in the browser, in the page of its task, and tells the engine how it went. The panel stays as
   * the user left it: its tab Browser gets a dot, unless the user sees that browser now.
   */
  async #browse(message: BrowserMessage): Promise<void> {
    if (!bridge) return
    this.browsed.used(message.tab, message.command)
    const reply = await bridge.browser.run(message.tab, message.command).catch((error: unknown) => ({
      ok: false as const,
      error: error instanceof Error ? error.message : String(error),
    }))
    await this.client.request('browser.result', { id: message.id, reply }).catch(() => {})
  }

  /** Follows the engine, once however often it is called, and asks the logins what they have left now and then. */
  start(): Promise<void> {
    if (!this.#timer) {
      this.#timer = setInterval(() => this.#checkOld(CHECKED_MS), CHECK_EVERY_MS)
      // The engine asks by itself after a sleep and a reset. These are what only the window knows.
      globalThis.addEventListener?.('online', this.#online)
      globalThis.addEventListener?.('focus', this.#back)
    }
    this.#started ??= this.#follow()
    return this.#started
  }

  stop(): void {
    clearInterval(this.#timer)
    this.#timer = undefined
    globalThis.removeEventListener?.('online', this.#online)
    globalThis.removeEventListener?.('focus', this.#back)
    for (const feed of this.#feeds.values()) clearTimeout(feed.rest)
  }

  readonly #online = () => this.#checkOld(CHECKED_MS)
  readonly #back = () => this.#checkOld(BACK_MS)

  /**
   * The changes come first and the lists after them. Each list takes the place of what was there the moment it comes,
   * and a change that comes after it is newer, because both come over the same connection in order.
   */
  async #follow(): Promise<void> {
    const { client } = this
    client.onDecision((decision) => {
      this.#change((data) => applyDecision(data, decision))
      for (const listener of this.#decisionListeners) listener(decision)
    })
    await client.watchEngine((change) => this.#change((data) => applyChange(data, change)))
    // The app shows the pages of the browser, also for what agents do in them. An engine before it does not know this.
    if (bridge) {
      client.onBrowser((message) => void this.#browse(message))
      void client.request('browser.host', {}).catch(() => {})
    }
    const load = <K extends keyof EngineData>(key: K, list: Promise<EngineData[K]>) =>
      list.then((value) => this.#change((data) => ({ ...data, [key]: value })))
    await Promise.all([
      load('settings', client.request('settings.get', {})),
      load('accounts', client.request('account.list', {})),
      load('allAccounts', client.request('account.list', { removed: true })),
      load('projects', client.request('project.list', {})),
      load('workspaces', client.request('workspace.list', {})),
      load('chats', client.request('chat.list', {})),
      load('waiting', client.request('decision.list', { status: 'waiting' })),
      load('automations', client.request('automation.list', {})),
      load('followUps', client.request('followup.list', {})),
      load('ideas', client.request('idea.list', {})),
      // An engine before the devices had keys knows none.
      load(
        'devices',
        client.request('device.list', {}).catch(() => []),
      ),
      // A connection that only reads is told nothing of what the terminal asked.
      ...(client.level === 'read'
        ? []
        : [
            load(
              'confirmations',
              client.request('confirmation.list', {}).catch(() => []),
            ),
          ]),
      // With the first picture, so that its chat is never shown as a task. An older engine knows no Vecdo Bot.
      load(
        'bot',
        client.request('bot.get', {}).catch(() => null),
      ),
    ])
    this.#change((data) => ({ ...data, loaded: true }))
    // Not needed for the first picture.
    void load('skills', client.request('skill.list', {})).catch(() => {})
    void load('preferences', client.request('preference.list', {})).catch(() => {})
    void load('backups', client.request('backup.list', {})).catch(() => {})
    void load('cards', client.request('bot.cards', {})).catch(() => {})
    void load('servers', client.request('mcp.list', {})).catch(() => {})
    // The MCP servers of the user's other agents come in by themselves as soon as the app opens. They come as changes.
    // Only as the user: an app that is not accepted asks for nothing by itself.
    if (client.level === 'app') void client.request('mcp.importFound', {}).catch(() => {})
    void load('deciderRuns', client.request('decider.list', { limit: 300 })).catch(() => {})
    // Read once for both.
    const answered = client.request('decision.list', { status: 'answered' })
    void load(
      'fromTerminal',
      answered.then((all) => all.filter((each) => each.fromTerminal)),
    ).catch(() => {})
    void load(
      'byBot',
      answered.then((all) => all.filter((each) => each.byBot)),
    ).catch(() => {})
    void load(
      'setAside',
      answered.then((all) => all.filter(isSetAside)),
    ).catch(() => {})
    // An engine that is older than this app, like one on another computer, knows no pausing: then nothing is paused.
    const paused = client
      .request('pause.get', {})
      .then((state) => (Array.isArray(state?.pausing) ? state : NO_DATA.pause))
    void load('pause', paused).catch(() => {})
    this.#checkOld(CHECKED_MS)
  }

  /** What this connection may do: only an `app` changes settings and grants something (`devices.ts` of the protocol). */
  get level(): Level {
    return this.client.level
  }

  /** The device of this app as the engine knew it when it connected, `null` without one, like in a browser. */
  get device(): Device | null {
    return this.client.device
  }

  /**
   * Connects again, so that the engine says anew what this app may do, like after it was accepted or started over. The
   * app connects again by itself when its connection closes, with what is open kept.
   */
  reconnect(): void {
    this.client.close()
  }

  /** Asks for the devices again, after one was accepted or removed: their change comes only to a proven connection. */
  async refreshDevices(): Promise<void> {
    const devices = await this.client.request('device.list', {})
    this.#change((data) => ({ ...data, devices }))
  }

  /** Asks for the skills again, after one was added, written, taken away or updated, which come as no change. */
  async refreshSkills(): Promise<void> {
    const skills = await this.client.request('skill.list', {})
    this.#change((data) => ({ ...data, skills }))
  }

  /** The events of a chat so far, oldest first. The first call starts to follow the chat, old events and new. */
  events = (chatId: string): ChatEvent[] => this.#feeds.get(chatId)?.events ?? NO_EVENTS

  /** Why the events of a chat could not be read, `null` while nothing went wrong. */
  eventsProblem = (chatId: string): string | null => this.#feeds.get(chatId)?.problem ?? null

  /**
   * Reads a chat only after `seq`, for one that goes on for months, like that of Vecdo Bot: nothing when that much of
   * it is read already, else all after it anew. Call it before the chat is shown, and again for more of its beginning.
   */
  readFrom = (chatId: string, seq: number): void => {
    const feed = this.#feeds.get(chatId)
    if (!feed) {
      this.#starts.set(chatId, seq)
      return
    }
    // Read from there or before, and without a gap to it, like after the chat went on for days while nothing showed it.
    if (feed.start <= seq && seq <= Math.max(feed.start, feed.events.at(-1)?.seq ?? 0)) return
    clearTimeout(feed.timer)
    feed.timer = undefined
    feed.waiting = []
    feed.start = seq
    feed.anew = { begun: false }
    this.#followChat(chatId, feed)
  }

  /** Starts watching `chatId` early and resolves once its existing events are flushed into `events(chatId)`. */
  preload = (chatId: string): Promise<void> => this.#feed(chatId).ready

  subscribeEvents = (chatId: string, listener: () => void): (() => void) => {
    const feed = this.#feed(chatId)
    feed.listeners.add(listener)
    clearTimeout(feed.rest)
    feed.rest = undefined
    return () => {
      feed.listeners.delete(listener)
      this.#restLater(chatId, feed)
    }
  }

  /** The feed of a chat, followed: a new one from its first event, one that rested from where it stopped. */
  #feed(chatId: string): Feed {
    const known = this.#feeds.get(chatId)
    if (known) {
      if (!known.live) this.#followChat(chatId, known)
      return known
    }
    const feed: Feed = {
      events: NO_EVENTS,
      waiting: [],
      listeners: new Set(),
      timer: undefined,
      problem: null,
      ready: Promise.resolve(),
      live: false,
      rest: undefined,
      start: this.#starts.get(chatId) ?? 0,
      anew: null,
      draw: () => {
        feed.timer = undefined
        const before = feed.anew ? NO_EVENTS : feed.events
        feed.anew = null
        let newest = before.at(-1)?.seq ?? feed.start
        // An event is never shown twice, also not one that was on its way when the chat was followed again.
        const fresh = feed.waiting.filter((event) => {
          if (event.seq <= newest) return false
          newest = event.seq
          return true
        })
        feed.waiting = []
        if (fresh.length === 0) return
        feed.events = [...before, ...fresh]
        for (const listener of feed.listeners) listener()
      },
    }
    this.#feeds.set(chatId, feed)
    this.#followChat(chatId, feed)
    return feed
  }

  /** Asks the engine for the events of a chat after the last one that came, and for the new ones. */
  #followChat(chatId: string, feed: Feed): void {
    feed.live = true
    if (feed.problem !== null) {
      // Tried again: what went wrong before is not said any more.
      feed.problem = null
      for (const listener of feed.listeners) listener()
    }
    const known = feed.anew ? feed.start : (feed.events.at(-1)?.seq ?? feed.start)
    const after = Math.max(known, feed.waiting.at(-1)?.seq ?? feed.start)
    feed.ready = this.client
      .watch(chatId, after, (event) => {
        if (feed.anew) {
          if (!feed.anew.begun && event.seq !== feed.start + 1) return
          feed.anew.begun = true
          feed.waiting.push(event)
          return
        }
        feed.waiting.push(event)
        feed.timer ??= setTimeout(feed.draw, DRAW_EVERY_MS)
      })
      .then(() => {
        clearTimeout(feed.timer)
        feed.draw()
      })
      .catch((error: unknown) => {
        feed.problem = error instanceof Error ? error.message : String(error)
        for (const listener of feed.listeners) listener()
      })
      // A chat that was only read early, and then never shown, rests too.
      .finally(() => this.#restLater(chatId, feed))
  }

  /** Lets a chat that nothing shows rest after a moment: the engine stops sending its events, and those so far stay. */
  #restLater(chatId: string, feed: Feed): void {
    if (feed.listeners.size > 0 || !feed.live) return
    clearTimeout(feed.rest)
    feed.rest = setTimeout(() => {
      feed.rest = undefined
      if (feed.listeners.size > 0 || !feed.live) return
      feed.live = false
      // What is on its way is not needed: following again asks for all after the last event that was taken.
      this.client.unwatch(chatId).catch(() => {})
    }, this.#restAfterMs)
  }

  /** The id of the terminal of a task in this window. A task gets a new one after its shell has ended or was closed. */
  terminalOf(workspaceId: string, fresh = false): string {
    const known = this.#terminals.get(workspaceId)
    if (known && !fresh) return known
    const id = crypto.randomUUID()
    this.#terminals.set(workspaceId, id)
    return id
  }

  /** Ends the shell of a task, whose terminal the user has closed. */
  closeTerminal(workspaceId: string): void {
    const id = this.#terminals.get(workspaceId)
    if (!id) return
    this.#terminals.delete(workspaceId)
    this.client.request('terminal.close', { id }).catch(() => {})
  }

  /**
   * What runs in the terminal of a task now, like `node` for `pnpm dev`, before the user closes it with other tabs.
   * `null` while its shell waits, without a terminal, and when the engine cannot say, like an older one.
   */
  async terminalRunning(workspaceId: string): Promise<string | null> {
    const id = this.#terminals.get(workspaceId)
    if (!id) return null
    try {
      return (await this.client.request('terminal.running', { id })).command
    } catch {
      return null
    }
  }

  /** Calls `listener` with what the terminal shows and the end of its shell, once it has been opened. */
  subscribeTerminal = (id: string, listener: (message: TerminalMessage) => void): (() => void) => {
    const listeners = this.#terminalListeners.get(id) ?? new Set()
    this.#terminalListeners.set(id, listeners.add(listener))
    return () => {
      listeners.delete(listener)
      if (listeners.size === 0) this.#terminalListeners.delete(id)
    }
  }

  /** Asks the CLIs what the logins have left now. The answers come back as changes of the accounts. */
  async checkLogins(logins = this.#data.accounts.filter(({ kind }) => kind === 'login')): Promise<void> {
    await Promise.all(logins.map(({ id }) => this.client.request('account.check', { id }).catch(() => {})))
  }

  /** The same by itself, only for the logins whose limits were last said longer ago than `age`. */
  #checkOld(age: number): void {
    const now = Date.now()
    const old = ({ kind, info, checkedAt }: Account) =>
      kind === 'login' && now - Math.min(checkedAt ?? 0, info?.limitsAt ?? checkedAt ?? 0) > age
    const logins = this.#data.accounts.filter(old)
    if (logins.length === 0) return
    // Drawn again also when nobody could say it, like without the internet: what is known gets too old to be shown.
    void this.checkLogins(logins).then(() => this.#change((data) => ({ ...data })))
  }

  #change(update: (data: EngineData) => EngineData): void {
    this.#data = update(this.#data)
    this.pulls.take(this.#data.chats)
    for (const listener of this.#listeners) listener()
  }
}

/** The data of the engine, drawn again whenever it changes. */
export function useEngineData(state: EngineState): EngineData {
  return useSyncExternalStore(state.subscribe, state.get)
}

/** Whether an agent used the browser of a task since the user last saw it in the panel. */
export function useBrowsed(state: EngineState, tab: string): boolean {
  return useSyncExternalStore(state.browsed.subscribe, () => state.browsed.tabs().has(tab))
}

/** The events of a chat, drawn again when new ones come. */
/**
 * The events of several chats, like those of the tasks of a main chat, by chat. They are followed like the events of the
 * chat that is shown, and the map stays the same object until one of the chats gets an event.
 */
export function useChatsEvents(state: EngineState, chatIds: string[]): ReadonlyMap<string, ChatEvent[]> {
  const key = chatIds.join(',')
  // biome-ignore lint/correctness/useExhaustiveDependencies: the ids are in the key
  const subscribe = useCallback(
    (listener: () => void) => {
      const stops = chatIds.map((id) => state.subscribeEvents(id, listener))
      return () => {
        for (const stop of stops) stop()
      }
    },
    [state, key],
  )
  const last = useRef<{ key: string; lists: ChatEvent[][]; map: ReadonlyMap<string, ChatEvent[]> }>({
    ...{ key: '', lists: [] },
    map: new Map(),
  })
  const snapshot = () => {
    const lists = chatIds.map((id) => state.events(id))
    const before = last.current
    if (before.key === key && lists.every((list, n) => list === before.lists[n])) return before.map
    const map = new Map(chatIds.map((id, n) => [id, lists[n] ?? []]))
    last.current = { key, lists, map }
    return map
  }
  return useSyncExternalStore(subscribe, snapshot)
}

export function useChatEvents(state: EngineState, chatId: string): { events: ChatEvent[]; problem: string | null } {
  const subscribe = useCallback((listener: () => void) => state.subscribeEvents(chatId, listener), [state, chatId])
  const events = useSyncExternalStore(subscribe, () => state.events(chatId))
  const problem = useSyncExternalStore(subscribe, () => state.eventsProblem(chatId))
  return { events, problem }
}
