import type { EngineClient } from '@vecdo/client'
import {
  type Account,
  type Change,
  type Chat,
  type ChatEvent,
  type ChatPart,
  type Decision,
  newestPart,
  onlyLines,
  PartWanted,
  type Project,
  type TurnEvent,
  type VecdoBot,
  type Wanted,
  type Workspace,
  withTextsJoined,
} from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { onTestFinished, vi } from 'vitest'
import type { Task } from '../src/renderer/shell/plan.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'

// The whole window over an engine that a test plays, with chats as long as it likes: the shell, the data of the window
// and how it reads chats are the real ones. For what no single part of it shows, like what a letter in the composer of a
// long chat costs, and what the user sees between their press and the answer of the engine.

/** What the engine gives for a part of a chat that ends with `until` (`chat.part`), from all of its events. */
export function partOf(stored: readonly ChatEvent[], until: number, wanted: Wanted): ChatPart {
  const events = stored.filter(({ seq }) => seq <= until)
  const part = newestPart({ events, before: [] }, wanted) ?? { start: 0, events: withTextsJoined(events), before: [] }
  return wanted.lines ? { ...part, events: onlyLines(part.events) } : part
}

/** The clock of the computer. The one of the window goes by it (`fillPage`). */
const clock = performance.now.bind(performance)
/** So much later it is than the clock says, so that the tests need not wait for the user to read. */
let later = 0
/** When it is, where a test says itself how the time goes by (`stopsClock`). */
let stopped: number | null = null
/** The user had the time to read what is there, so that their next press, tick or key is meant for it. */
export const reads = (): void => {
  later += MEANT_MS + 1
}
/** However long a busy computer takes for a test, the user is as fast as it says: the clock goes on only with this. */
export const stopsClock = (): ((ms: number) => void) => {
  let now = performance.now()
  stopped = now
  onTestFinished(() => {
    // It never goes back: what the window did a moment ago would be of a time to come.
    later = Math.max(later, now - clock())
    stopped = null
  })
  return (ms) => {
    now += ms
    stopped = now
  }
}

/** How wide the frame of the window is, in which the page stands and the chat that came in beside it. */
let frame = 600
/**
 * Nothing is laid out here, so a test says it before it opens something. At first there is room for only one of the two: the
 * chat has all of it then, and the page waits under it.
 */
export const frameIs = (width: number): void => {
  const before = frame
  frame = width
  onTestFinished(() => {
    frame = before
  })
}

/** What jsdom has not, for the window to be drawn in it, and a clock for which the user reads before they press. */
export function fillPage(): void {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  globalThis.IntersectionObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof IntersectionObserver
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return this.querySelector(':scope > [data-view]') ? frame : 0
    },
  })
  Element.prototype.scrollIntoView = () => {}
  HTMLElement.prototype.scrollTo ??= () => {}
  vi.spyOn(performance, 'now').mockImplementation(() => stopped ?? clock() + later)
}

export const project: Project = {
  ...{ id: 'project', name: 'shop', path: '/Users/me/shop', git: true, branch: 'main', usedAt: 200, createdAt: 0 },
  ...{ repositories: [], hiddenAt: null, access: 'guarded', computer: false },
}

export const account = {
  ...{ id: 'account', family: 'claude', kind: 'login', label: 'Work', createdAt: 1, removedAt: null },
  ...{ spent: 0, checkedAt: Date.now(), keyHint: null, home: null, budget: null },
  info: {
    ...{ signedIn: true, email: 'me@example.com', plan: 'Max', limits: [], limitsAt: Date.now() },
    models: [{ id: 'opus', name: 'Opus', isDefault: true, efforts: [], defaultEffort: null }],
  },
} as unknown as Account

const computer: Project = {
  ...project,
  id: 'computer',
  name: 'This computer',
  git: false,
  branch: null,
  computer: true,
}

/** A task with one chat, whose last turn has ended. `lead`: the task whose main chat split it off. */
export function taskOf(
  id: string,
  title: string,
  more: Partial<Chat> = {},
  lead: string | null = null,
  projectId = project.id,
): Task {
  const workspace: Workspace = {
    ...{ id: `w-${id}`, projectId, name: title, branch: `vecdo/${id}`, path: `/tmp/${id}`, base: null },
    ...{ copy: false, repositories: [], leadChatId: lead, automationId: null, createdAt: 1, archivedAt: null },
  }
  const lastTurn = { id: `turn-${id}`, accountId: account.id, model: 'opus', effort: null, status: 'finished' }
  const chat: Chat = {
    ...{ id, workspaceId: workspace.id, title, createdAt: 1, lastSeq: 0, readSeq: 0, status: 'finished' },
    ...{ lastTurn: { ...lastTurn, createdAt: 1 } as unknown as Chat['lastTurn'], waitingFor: null, updatedAt: 100 },
    ...{ context: null, continues: null },
    ...more,
  }
  return { workspace, chat }
}

/** The chat of Vecdo Bot, for `engineOf` among the tasks. */
export const botTask = (): Task => taskOf('bot', 'Vecdo Bot', {}, null, computer.id)
export const botOf = ({ workspace, chat }: Task): VecdoBot =>
  ({
    ...{ on: true, projectId: computer.id, workspaceId: workspace.id, chatId: chat.id, stopped: null, problem: null },
    worksOn: { accountId: account.id, model: 'opus' },
    board: {
      ...{ at: 0, tasks: 0, projects: 0, working: [], paused: [], waiting: [], finished: [], failed: [], pulls: [] },
      ...{ logins: [], goals: [] },
      brakes: { agents: { used: 0, of: null }, tasks: { used: 0, of: null }, wakes: { used: 0, of: null } },
    },
  }) as unknown as VecdoBot

export const SETTINGS = {
  ...{ autoSwitch: false, review: false, goOnAtReset: false, goOnAfterRestart: true, keepAwake: false },
  ...{ learnPreferences: true, skillsOff: [], reviewer: null, cliPaths: {}, answerAfter: null, lastUsed: {} },
  ...{ modelOrder: [], menuModels: [], defaults: {}, splitDefaults: {}, cliSetupDone: true },
  askBefore: { push: true, publish: true, branch: false },
  decider: { on: false, model: null, pauseOnUnknown: true, maxRunsPerDay: 20 },
  vecdoBot: { on: true, logins: [account.id], keys: [], worksOn: null },
}

type Params = Record<string, unknown>

/**
 * An engine with these tasks and the events of their chats. `answers`: what it says to a request, else an empty list or
 * nothing. `parts: false`: it is from before the parts of a chat.
 */
export function engineOf({
  tasks,
  events = {},
  answers = {},
  parts = true,
}: {
  tasks: Task[]
  events?: Record<string, ChatEvent[]>
  answers?: Record<string, (params: Params) => unknown>
  parts?: boolean
}) {
  const bot = tasks.find(({ workspace }) => workspace.projectId === computer.id)
  const stored = new Map(tasks.map(({ chat }) => [chat.id, [...(events[chat.id] ?? [])]]))
  const chats = new Map<string, Chat>(
    tasks.map(({ chat }) => {
      const last = stored.get(chat.id)?.length ?? 0
      return [chat.id, { ...chat, lastSeq: last, readSeq: last }]
    }),
  )
  const watching = new Map<string, (event: ChatEvent) => void>()
  const onChange = new Set<(change: Change) => void>()
  const onDecision = new Set<(decision: Decision) => void>()
  /** All that the window asked for, in its order. */
  const asked: { method: string; params: Params }[] = []
  /** How many events the window got of each chat. */
  const sent = new Map<string, number>()
  const send = (chatId: string, count: number) => sent.set(chatId, (sent.get(chatId) ?? 0) + count)
  const lists: Record<string, (params: Params) => unknown> = {
    'settings.get': () => SETTINGS,
    'account.list': () => [account],
    'project.list': () => [project, computer],
    'workspace.list': () => tasks.map(({ workspace }) => workspace),
    'chat.list': () => [...chats.values()],
    'chat.search': () => [],
    'decision.list': () => [],
    'workspace.changes': () => ({ files: [], from: null, to: null }),
    'workspace.locate': () => ({ files: [] }),
    'workspace.behind': () => null,
    'files.find': () => [],
    'storage.finished': () => ({ tasks: [] }),
    'chat.pages': ({ chatId }) => (stored.get(String(chatId)) ?? []).filter(({ event }) => event.type === 'artifact'),
    'bot.get': () => (bot ? botOf(bot) : null),
  }
  const request = async (method: string, params: Params) => {
    asked.push({ method, params })
    // This engine does not look at its computer.
    if (method.startsWith('computer.')) throw new Error('unknown')
    const answer = answers[method] ?? lists[method]
    if (answer) return answer(params)
    return method.endsWith('.list') ? [] : {}
  }
  const { promise: closed, resolve: close } = Promise.withResolvers<void>()
  const client = {
    ...{ level: 'app', device: null, close, closed, wrote: () => true },
    onTerminal: () => {},
    onBrowser: () => () => {},
    onConfirming: () => {},
    onVoice: () => () => {},
    onDecision: (listener: (decision: Decision) => void) => onDecision.add(listener),
    watchEngine: async (listener: (change: Change) => void) => void onChange.add(listener),
    request,
    write: (params: Params) => request('turn.start', params),
    part: async (chatId: string, until: number, wanted: Wanted) => {
      if (!parts) return null
      // What the real one does not take it takes for older than the parts, and then reads each chat whole.
      const part = partOf(stored.get(chatId) ?? [], until, PartWanted.parse(wanted))
      send(chatId, part.events.length + part.before.length)
      return part
    },
    watch: async (chatId: string, after: number, listener: (event: ChatEvent) => void) => {
      watching.set(chatId, listener)
      const missed = (stored.get(chatId) ?? []).slice(after)
      send(chatId, missed.length)
      for (const event of missed) listener(event)
    },
    unwatch: async (chatId: string) => void watching.delete(chatId),
  } as unknown as EngineClient

  const tells = (change: Change) => {
    if (change.kind === 'chat') chats.set(change.chat.id, change.chat)
    for (const listener of onChange) listener(change)
  }
  return {
    ...{ client, asked, sent, stored, tells },
    /** The messages that the window sent. */
    turns: () => asked.filter(({ method }) => method === 'turn.start').map(({ params }) => params),
    /** Changes a chat, like when its turn begins. */
    chat: (chatId: string, change: Partial<Chat>) => {
      const chat = chats.get(chatId)
      if (chat) tells({ kind: 'chat', chat: { ...chat, ...change } })
    },
    /** What an agent does and says next in a chat, which only a window that follows it hears. */
    comes: (chatId: string, turnId: string, ...events: TurnEvent[]) => {
      const all = stored.get(chatId) ?? []
      for (const event of events) {
        const added = { chatId, seq: all.length + 1, turnId, at: Date.now(), event }
        all.push(added)
        if (watching.has(chatId)) send(chatId, 1)
        watching.get(chatId)?.(added)
      }
    },
    /** A question or a permission is asked, answered or dropped. */
    decides: (decision: Decision) => {
      for (const listener of onDecision) listener(decision)
    },
  }
}

export type PlayedEngine = ReturnType<typeof engineOf>

/** Until what was begun shows: what the window draws a moment later, and what waits for the next frame. */
export const settle = (ms = 40) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
    await new Promise((resolve) => requestAnimationFrame(resolve))
  })

/** Draws the window over this engine, and what a user does in it. End it with `close`. */
export async function openWindow(engine: PlayedEngine) {
  const { Shell } = await import('../src/renderer/shell/Shell.tsx')
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  const draw = async ({ client }: PlayedEngine) => {
    act(() => root.render(createElement(Shell, { client })))
    await settle()
  }
  await draw(engine)
  /** Nobody presses what lies under a chat that covers the page, or writes in it. */
  const inReach = (one: Element) => one.closest('[inert]') === null
  const button = (words: string, within: ParentNode = holder) => {
    const found = [...within.querySelectorAll('button')].find(
      (one) =>
        inReach(one) &&
        ([one.textContent?.trim(), one.getAttribute('aria-label'), one.title].includes(words) ||
          one.getAttribute('aria-label')?.startsWith(`${words}.`)),
    )
    if (!found) throw new Error(`There is no button "${words}"`)
    return found
  }
  const composer = () =>
    [...holder.querySelectorAll<HTMLElement>('section[aria-label="Message"]')].find(inReach) ?? null
  /** The name of the chat that came in beside the page, `null` while there is none. */
  const beside = () => holder.querySelector('[data-view="beside"]')?.getAttribute('aria-label') ?? null
  const editor = () => {
    const found = composer()?.querySelector<HTMLElement>('[contenteditable="true"]')
    if (!found) throw new Error('There is no composer')
    return found
  }
  return {
    ...{ holder, button, composer, editor, beside },
    /** The connection ended and is back: the same window over a new one, as the app does it. */
    connects: draw,
    /** Opens a task from the sidebar, also from the Decision Box there, or the chat of Vecdo Bot. */
    open: async (title: string) => {
      // The tooltip of a row begins with the title of its task, and says below that how it stands.
      const row = [...holder.querySelectorAll('button')].find((one) => one.title.split('\n')[0] === title)
      act(() => (row ?? button(title)).click())
      await settle()
    },
    /** Types into the composer: these words stand there then. */
    types: (words: string) =>
      act(() => {
        const box = editor()
        box.textContent = words
        box.dispatchEvent(new InputEvent('input', { bubbles: true }))
      }),
    /** What the user presses after they had the time to read it. */
    press: async (words: string, within?: ParentNode) => {
      reads()
      act(() => button(words, within).click())
      await act(async () => {})
    },
    /** The messages of the chat, by their keys. */
    messages: () => [...holder.querySelectorAll('[data-message]')].map((one) => one.getAttribute('data-message')),
    close: () => {
      act(() => root.unmount())
      holder.remove()
      // Who wrote in it is gone with it. Else the box of the next window takes the keys for them (composer/cursor.ts).
      document.dispatchEvent(new Event('pointerdown'))
    },
  }
}
