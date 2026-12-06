import type { EngineClient } from '@vecdo/client'
import type { Account, Change, Chat, Decision, McpServer, Project, Settings, Skill, Workspace } from '@vecdo/protocol'
import { useSyncExternalStore } from 'react'

/** What the screens show of the engine. Its changes keep it up to date, so nothing is asked twice. */
export interface EngineData {
  /** `false` until the first lists have come. */
  loaded: boolean
  settings: Settings | null
  /** The accounts that are not removed, in the order they were added. */
  accounts: Account[]
  projects: Project[]
  workspaces: Workspace[]
  chats: Chat[]
  /** The decisions that wait for the user, oldest first. */
  waiting: Decision[]
  /** What every agent gets, `null` until known. */
  skills: Skill[] | null
  servers: McpServer[]
}

export const NO_DATA: EngineData = {
  loaded: false,
  settings: null,
  accounts: [],
  projects: [],
  workspaces: [],
  chats: [],
  waiting: [],
  skills: null,
  servers: [],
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
      return { ...data, accounts }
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
      return data
    case 'allowed':
      return data
  }
}

/** A decision that is asked stays until it is answered or dropped. */
export function applyDecision(data: EngineData, decision: Decision): EngineData {
  const others = without(data.waiting, decision.id)
  if (decision.status !== 'waiting') return { ...data, waiting: others }
  return { ...data, waiting: [...others, decision].sort((a, b) => a.createdAt - b.createdAt) }
}

/** How often the logins are asked what they have left, while the app is open. It uses nothing of a plan. */
const CHECK_EVERY_MS = 10 * 60_000

/** The data of one connection to the engine, for `useEngineData`. */
export class EngineState {
  readonly client: EngineClient
  #data = NO_DATA
  readonly #listeners = new Set<() => void>()
  #timer: ReturnType<typeof setInterval> | undefined
  #started: Promise<void> | null = null

  constructor(client: EngineClient) {
    this.client = client
  }

  get = (): EngineData => this.#data

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  /** Follows the engine, once however often it is called, and asks the logins what they have left now and then. */
  start(): Promise<void> {
    this.#timer ??= setInterval(() => this.#checkLogins(), CHECK_EVERY_MS)
    this.#started ??= this.#follow()
    return this.#started
  }

  stop(): void {
    clearInterval(this.#timer)
    this.#timer = undefined
  }

  /**
   * The changes come first and the lists after them. Each list takes the place of what was there the moment it comes,
   * and a change that comes after it is newer, because both come over the same connection in order.
   */
  async #follow(): Promise<void> {
    const { client } = this
    client.onDecision((decision) => this.#change((data) => applyDecision(data, decision)))
    await client.watchEngine((change) => this.#change((data) => applyChange(data, change)))
    const load = <K extends keyof EngineData>(key: K, list: Promise<EngineData[K]>) =>
      list.then((value) => this.#change((data) => ({ ...data, [key]: value })))
    await Promise.all([
      load('settings', client.request('settings.get', {})),
      load('accounts', client.request('account.list', {})),
      load('projects', client.request('project.list', {})),
      load('workspaces', client.request('workspace.list', {})),
      load('chats', client.request('chat.list', {})),
      load('waiting', client.request('decision.list', { status: 'waiting' })),
    ])
    this.#change((data) => ({ ...data, loaded: true }))
    // Not needed for the first picture.
    void load('skills', client.request('skill.list', {})).catch(() => {})
    void load('servers', client.request('mcp.list', {})).catch(() => {})
    this.#checkLogins()
  }

  /** Asks the CLIs what the logins have left now. The answers come back as changes of the accounts. */
  #checkLogins(): void {
    for (const account of this.#data.accounts) {
      if (account.kind === 'login') this.client.request('account.check', { id: account.id }).catch(() => {})
    }
  }

  #change(update: (data: EngineData) => EngineData): void {
    this.#data = update(this.#data)
    for (const listener of this.#listeners) listener()
  }
}

/** The data of the engine, drawn again whenever it changes. */
export function useEngineData(state: EngineState): EngineData {
  return useSyncExternalStore(state.subscribe, state.get)
}
