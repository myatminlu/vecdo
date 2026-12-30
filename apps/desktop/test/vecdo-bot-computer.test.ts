// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import {
  BOT_DEFAULTS,
  type Chat,
  type ComputerLook,
  type ComputerNow,
  type ComputerTask,
  type Project,
  type Settings,
  type VecdoBot,
  type Workspace,
} from '@vecdo/protocol'
import { act, type ComponentProps, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { DEFAULT_SIDE, setSideView } from '../src/renderer/board/side-view.ts'
import {
  appRows,
  factsText,
  leftRows,
  machineRows,
  partsOf,
  sortedBy,
  taskRows,
  UNKNOWN,
} from '../src/renderer/bot/computer.ts'
import type { BotPages } from '../src/renderer/bot/panel.ts'
import { NO_PAGES } from '../src/renderer/panel/pages.ts'
import { type EngineData, EngineState, NO_DATA } from '../src/renderer/state/engine-state.ts'

// How this computer is, beside the chat of Vecdo Bot and in its tab Computer, as the owner chose on 2026-12-23 (B1): the
// numbers first in what is about the bot itself, what uses the computer behind a click, and measured only while somebody
// looks. All that is about the bot is one line until the user opens it, so here it is open.

let BotPage: typeof import('../src/renderer/bot/BotPage.tsx').BotPage
let visible: DocumentVisibilityState = 'visible'

beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  Element.prototype.scrollIntoView = () => {}
  HTMLElement.prototype.scrollTo ??= () => {}
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visible })
  BotPage = (await import('../src/renderer/bot/BotPage.tsx')).BotPage
}, 60_000)

beforeEach(() => {
  visible = 'visible'
  setSideView({ open: ['bot'], groups: {} })
  vi.useFakeTimers()
})

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  vi.useRealTimers()
  document.body.replaceChildren()
  setSideView(DEFAULT_SIDE)
  localStorage.clear()
})

const GB = 1024 ** 3
const NOW: ComputerNow = {
  ...{ at: 1, system: 'macos', cpu: { cores: 18, busy: 95.2, load: 75.4 } },
  memory: { total: 48 * GB, used: 42 * GB, swapped: 13.6 * GB, short: false },
  ...{ disk: { total: 1000e9, free: 35e9 }, heat: { level: 'high', celsius: null } },
}
const use = (names: Record<string, number>, cores: number, memory: number, ports: number[] = []) => ({
  programs: Object.entries(names).map(([name, count]) => ({ name, count })),
  count: Object.values(names).reduce((sum, count) => sum + count, 0),
  ...{ cores, memory: memory * GB, ports },
})
const task = (name: string, used: ReturnType<typeof use>): ComputerTask => ({
  ...{ workspaceId: crypto.randomUUID(), name, project: 'ဆိုင်' },
  ...used,
})
const [checkout, phone] = [
  task('Checkout', use({ node: 7, 'sandbox-exec': 1 }, 2.12, 1.9, [5173])),
  task('ဖုန်း', use({ 'Android emulator': 1, node: 2 }, 1.04, 9.6)),
]
const LOOK: ComputerLook = {
  ...NOW,
  ...{ tookMs: 3_000, upMs: 6 * 24 * 60 * 60_000, battery: { percent: 95, plugged: true }, online: true, graphics: 22 },
  tasks: [checkout, phone],
  apps: [
    { name: 'Google Chrome', ...use({ 'Google Chrome Helper': 60, 'Google Chrome': 1 }, 0.4, 9.2) },
    { name: 'WindowServer', ...use({ WindowServer: 1 }, 0.5, 0.1) },
    { name: 'node', ...use({ node: 23 }, 0.1, 2.2, [4000]) },
  ],
  left: [{ ...task('Old', use({ adb: 1 }, 0, 0.01, [5037])), since: NOW.at - 4 * 24 * 60 * 60_000 }],
  simulators: [
    { device: 'iPhone', name: 'audio', system: 'iOS 26.5', memory: 3.4 * GB, task: null },
    {
      device: 'Android',
      name: '',
      system: null,
      memory: 8 * GB,
      task: { workspaceId: phone.workspaceId, name: 'ဖုန်း' },
    },
  ],
  docker: {
    memory: 8 * GB,
    containers: [
      { name: 'shop-db', cores: 0.5, memory: GB, task: { workspaceId: checkout.workspaceId, name: 'Checkout' } },
      { name: 'redis', cores: null, memory: null, task: null },
    ],
  },
}

const project = (name: string, computer = false): Project => ({
  ...{ id: crypto.randomUUID(), name, path: `/Users/me/${name}`, git: !computer, branch: 'main', usedAt: 0 },
  ...{ createdAt: 0, repositories: [], hiddenAt: null, access: 'guarded', computer },
})

/** The page as the window has it, which keeps what is opened beside the chat. `set` shows and hides the board. */
function Window({
  page,
  set,
}: {
  page: Pick<ComponentProps<typeof BotPage>, 'state' | 'data' | 'bot' | 'onOpenTask'>
  set: { board: (board: boolean) => void }
}) {
  const [board, setBoard] = useState(true)
  const [pages, setPages] = useState<BotPages>(NO_PAGES)
  set.board = setBoard
  return createElement(BotPage, {
    ...{ ...page, board, room: true, onRoom: () => {}, onBoard: (is: boolean | null) => setBoard(is ?? true) },
    ...{ pages, onPages: setPages, busy: false, onResume: () => {}, onSettings: () => {}, onOpenSkill: () => {} },
    ...{ onOpenProject: () => {}, onManage: () => {} },
  })
}

/**
 * The page of the bot in a window that has room for the board, with what the engine is asked for. `held`: why the bot
 * does not work on what the user chose, which is told with the choice. `handed`: a project that they handed over to it.
 */
async function shown(
  answers: { now?: ComputerNow | Error; look?: ComputerLook | Error; held?: string; handed?: Project } = {},
) {
  const computer = project('This computer', true)
  const workspace: Workspace = {
    ...{
      id: crypto.randomUUID(),
      projectId: computer.id,
      name: 'Vecdo Bot',
      branch: 'x',
      path: '/tmp/bot',
      base: null,
    },
    ...{ copy: false, repositories: [], leadChatId: null, automationId: null, createdAt: 0, archivedAt: null },
  }
  const chat: Chat = {
    ...{ id: crypto.randomUUID(), workspaceId: workspace.id, title: 'Vecdo Bot', createdAt: 0, lastTurn: null },
    ...{ lastSeq: 0, readSeq: 0, status: 'finished', waitingFor: null, updatedAt: 0, context: null, continues: null },
  }
  const bot = {
    ...{ on: true, projectId: computer.id, workspaceId: workspace.id, chatId: chat.id, stopped: null },
    ...{ worksOn: { accountId: 'a', model: 'opus' }, problem: null, instead: answers.held ?? null },
    board: {
      ...{ at: 0, tasks: 2, projects: 1, working: [], paused: [], waiting: [], finished: [], failed: [], pulls: [] },
      ...{ logins: [], goals: [] },
      brakes: { agents: { used: 0, of: 6 }, tasks: { used: 0, of: 40 }, wakes: { used: 0, of: null } },
    },
  } as unknown as VecdoBot
  const { now = NOW, look = LOOK } = answers
  const asked: string[] = []
  const client = {
    ...{ onTerminal: () => {}, watch: async () => {}, unwatch: async () => {} },
    request: async (method: string) => {
      if (method.startsWith('computer.')) asked.push(method)
      const answer = { 'computer.now': now, 'computer.look': look }[method] ?? null
      if (answer instanceof Error) throw answer
      return answer
    },
  } as unknown as EngineClient
  const data: EngineData = {
    ...NO_DATA,
    ...{ loaded: true, workspaces: [workspace], chats: [chat], bot },
    projects: answers.handed ? [computer, answers.handed] : [computer],
    // Before its settings are here the board does not say what the bot itself works on.
    ...(answers.held ? { settings: { vecdoBot: BOT_DEFAULTS, skillsOff: [] } as unknown as Settings } : {}),
  }
  const state = new EngineState(client)
  const opened: string[] = []
  const set = { board: (_: boolean) => {} }
  const page = { state, data, bot, onOpenTask: (id: string) => void opened.push(id) }
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  act(() => root.render(createElement(Window, { page, set })))
  /** Lets this much time go by. */
  const after = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
  await after(0)
  const button = (words: string) => {
    const found = [...holder.querySelectorAll('button')].find((one) => one.textContent?.startsWith(words))
    if (!found) throw new Error(`There is no button "${words}"`)
    return found
  }
  const click = async (one: HTMLElement) => {
    await act(async () => one.click())
    await after(0)
  }
  /** The rows of a list of the tab, by the words over it. */
  const rows = (of: string) =>
    [...holder.querySelectorAll(`section[aria-label="${of}"] [title]`)].flatMap((row) =>
      row.getAttribute('title')?.startsWith('The most') ? [] : (row.textContent ?? ''),
    )
  const tabs = () =>
    [...holder.querySelectorAll('[role="tab"]')].map((tab) =>
      tab.getAttribute('aria-selected') === 'true' ? `[${tab.textContent}]` : tab.textContent,
    )
  return {
    holder,
    button,
    click,
    rows,
    tabs,
    after,
    asked,
    opened,
    setBoard: (is: boolean) => act(async () => set.board(is)),
  }
}

test('beside the chat stands how the computer is, first of all about the bot, in the colour of what needs a look', async () => {
  const { holder, asked, after } = await shown()
  const parts = [...holder.querySelectorAll('[data-part="bot"] section')].map((part) => part.getAttribute('aria-label'))
  expect(parts).toEqual(['Computer · 18 cores, 48 GB', 'Accounts · kept for you 20%', 'Today'])
  const part = holder.querySelector('section[aria-label^="Computer"]')
  const lines = [...(part?.querySelectorAll('button') ?? [])]
  expect(lines.map((line) => line.textContent)).toEqual([
    ...['CPU95% · load 75', 'Memory42 of 48 GB', 'Disk35 GB free', 'HeatHigh'],
  ])
  expect(lines.map((line) => line.querySelector('[data-tone]')?.getAttribute('data-tone'))).toEqual([
    ...['warn', 'warn', 'warn', 'warn'],
  ])
  // What uses it takes a look at all programs, which nobody asked for yet.
  expect(asked).toEqual(['computer.now'])
  // Folded, it is not looked at any more.
  await act(async () => setSideView(DEFAULT_SIDE))
  await after(60_000)
  expect(holder.querySelector('section[aria-label^="Computer"]')).toBeNull()
  expect(asked).toEqual(['computer.now'])
})

test('a click opens its tab beside the chat, with what uses it by task and by app, and a task opens from there', async () => {
  const { holder, button, click, rows, tabs, opened, asked } = await shown()
  await click(button('Memory'))
  expect(tabs()).toEqual(['Tasks', '[Computer]'])
  expect(asked).toEqual(['computer.now', 'computer.look'])
  const text = holder.textContent
  expect(text).toContain('Very busy. The processors are 95% busy, and macOS slows them down because the Mac is hot.')
  expect(text).toContain('CPU95%load 75 on 18 coresMemory42 GBof 48 · swap 13.6 GBDisk35 GBfree · 97% full')
  expect(text).toContain('HeatHighslowed down by macOS')
  expect(text).toContain('Plugged in, battery 95% · up 6 days · internet works · graphics 22%')

  const uses = 'What uses it'
  const [first, second] = [
    'Checkoutဆိုင် · node ×7, sandbox-exec · port 51732.1 cores1.9 GB',
    'ဖုန်းဆိုင် · Android emulator, node ×21.0 cores9.6 GB',
  ]
  expect(rows(uses)).toEqual([first, second])
  await click(holder.querySelector('button[title="The most Memory first"]') as HTMLButtonElement)
  expect(rows(uses)).toEqual([second, first])
  const apps = holder.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1]
  await act(async () => apps?.click())
  // Still by memory. What is only itself has no second line, and an app is nothing to open.
  expect(rows(uses)).toEqual([
    'Google ChromeGoogle Chrome Helper ×60, Google Chrome0.4 cores9.2 GB',
    'node23 programs · port 40000.1 cores2.2 GB',
    'WindowServer0.5 cores102 MB',
  ])
  expect(holder.querySelector(`section[aria-label="${uses}"] button[title^="WindowServer"]`)).toBeNull()

  expect(rows('Left behind by finished tasks')).toEqual(['Oldဆိုင် · adb · port 50374 days'])
  expect(rows('Simulators and containers')).toEqual([
    ...['iPhone simulator · audioiOS 26.53.4 GB', 'Android emulatorဖုန်း8 GB', 'Docker · 2 containersshop-db, redis8 GB'],
  ])
  // What each container takes, and which task made it, is told where the pointer rests on them.
  const each = 'shop-db · 0.5 cores · 1 GB · of Checkout\nredis'
  expect(holder.querySelector('section[aria-label="Simulators and containers"] > div:last-child')).toMatchObject({
    title: each,
  })
  await click(button('Old'))
  expect(opened).toEqual([LOOK.left?.[0]?.workspaceId])
})

test('what the bot itself works on stands under it, and what there is to know of that is never out of sight', async () => {
  // However much is handed over, the computer keeps its place.
  const handed = { ...project('ဆိုင်'), handedAt: 1 }
  const { holder, button, click } = await shown({ held: 'Saya is paused.', handed })
  const parts = [...holder.querySelectorAll('[data-part="bot"] section')].map((part) => part.getAttribute('aria-label'))
  expect(parts.slice(0, 3)).toEqual(['Computer · 18 cores, 48 GB', 'Handed over', 'Works on'])
  expect(holder.querySelector('aside')?.textContent).toContain('Saya is paused.')
  const atMessageBox = () =>
    [...holder.querySelectorAll('[role="status"]')].some(
      (note) => note.textContent === 'Saya is paused.' && !note.closest('aside'),
    )
  expect(atMessageBox()).toBe(false)
  // Behind another tab, and when the user folds all that is about the bot.
  await click(button('CPU'))
  expect(atMessageBox()).toBe(true)
  await click(holder.querySelector('[role="tab"]') as HTMLElement)
  expect(atMessageBox()).toBe(false)
  await click(button('Vecdo Bot'))
  expect(atMessageBox()).toBe(true)
})

test('it is measured again only while it is shown, and a look at all programs takes a tenth of the time at most', async () => {
  const { button, click, after, asked, setBoard } = await shown()
  const count = (method: string) => asked.filter((one) => one === method).length
  await after(10_000)
  expect(count('computer.now')).toBe(3)
  // A window that nobody sees, and once it is seen again, at once.
  visible = 'hidden'
  await after(60_000)
  expect(count('computer.now')).toBe(3)
  visible = 'visible'
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
  expect(count('computer.now')).toBe(4)
  // What stands beside the chat is closed.
  await setBoard(false)
  await after(60_000)
  expect(count('computer.now')).toBe(4)
  await setBoard(true)
  expect(count('computer.now')).toBe(5)
  // With the tab before it only the tab is measured: that look took three seconds, so the next one is 30 s later.
  await click(button('CPU'))
  await after(29_000)
  expect([count('computer.now'), count('computer.look')]).toEqual([5, 1])
  await after(1_000)
  expect([count('computer.now'), count('computer.look')]).toEqual([5, 2])
  await click(button('Tasks'))
  await after(0)
  expect([count('computer.now'), count('computer.look')]).toEqual([6, 2])
})

test('an engine that does not look has no such part, and what fails later leaves the last numbers with why', async () => {
  const none = await shown({ now: new Error('This engine does not look at its computer') })
  expect(none.holder.textContent).not.toContain('Computer')
  expect(none.holder.textContent).toContain('Accounts')

  const { holder, button, click } = await shown({ look: new Error('The disk is gone') })
  await click(button('CPU'))
  // The numbers from beside the chat are there, and why the rest is not.
  expect(holder.textContent).toContain('load 75 on 18 cores')
  expect(holder.textContent).toContain('The disk is gone')
  expect(holder.textContent).not.toContain('WHAT USES IT')
})

test('before the first numbers its lines are there already, so that nothing under them jumps', async () => {
  const { holder } = await shown({ now: new Promise(() => {}) as never })
  const lines = [...holder.querySelectorAll('section[aria-label="Computer"] button')].map((line) => line.textContent)
  expect(lines).toEqual(['CPU…', 'Memory…', 'Disk…', 'Heat…'])
})

test('of many rows the first ones show, until the user asks for all', async () => {
  const tasks = Array.from({ length: 30 }, (_, n) => task(`Task ${n}`, use({ node: 1 }, 30 - n, 1)))
  const { button, click, rows } = await shown({ look: { ...LOOK, tasks } })
  await click(button('CPU'))
  expect(rows('What uses it')).toHaveLength(12)
  await click(button('Show all 30'))
  expect(rows('What uses it')).toHaveLength(30)
  await click(button('Show fewer'))
  expect(rows('What uses it')).toHaveLength(12)
})

test('what a system does not say is left out or told, and never shown as nothing', async () => {
  const windows: ComputerNow = {
    ...{ at: 1, system: 'windows', cpu: { cores: 8, busy: 12, load: null }, disk: null, heat: null },
    memory: { total: 16 * GB, used: 6.4 * GB, swapped: null, short: false },
  }
  expect(partsOf(windows).map(({ name, word, note, tone }) => [name, word, note, tone])).toEqual([
    ['CPU', '12%', '8 cores', null],
    ['Memory', '6.4 of 16 GB', 'of 16 GB', null],
  ])
  const linux: ComputerNow = { ...NOW, system: 'linux', heat: { level: 'high', celsius: 88 } }
  expect(partsOf(linux).at(-1)).toMatchObject({ word: '88 °C', value: '88 °C', note: 'runs slower', tone: 'warn' })
  // A little that went to the disk long ago is no news, and a disk with room for something is not full.
  const calm: ComputerNow = { ...NOW, memory: { ...NOW.memory, swapped: 0.1 * GB }, disk: { total: 1000e9, free: 1e9 } }
  expect(partsOf(calm).map(({ note }) => note)).toEqual([
    ...['load 75 on 18 cores', 'of 48 GB', 'free · 99% full', 'slowed down by macOS'],
  ])

  const quiet = { ...LOOK, battery: null, online: null, graphics: null, tasks: null, apps: null, left: null }
  expect(factsText(quiet)).toBe('Up 6 days')
  expect(factsText({ ...LOOK, battery: { percent: 41, plugged: false }, online: false, graphics: null })).toBe(
    'On battery, 41% left · up 6 days · no internet',
  )
  expect([taskRows(quiet), appRows(quiet), leftRows(quiet)]).toEqual([null, null, null])
  expect(sortedBy(taskRows(LOOK) ?? [], 'memory').map(({ name }) => name)).toEqual(['ဖုန်း', 'Checkout'])

  const { holder, button, click, rows } = await shown({
    look: { ...quiet, simulators: null, docker: { memory: null, containers: null } },
  })
  await click(button('CPU'))
  // The tasks and what they left behind, and which simulators run.
  expect(holder.textContent?.split(UNKNOWN)).toHaveLength(4)
  const machines = 'Simulators and containers'
  const containers = 'ContainersNot known: Docker did not say it, or may be asleep.'
  expect(rows(machines)).toEqual([`Simulators${UNKNOWN}`, containers])
  expect(holder.textContent).not.toContain('None run now.')
})

test('that no simulator and no container runs is said only when both are known', async () => {
  const none = { memory: 0, containers: [] }
  expect(machineRows({ ...LOOK, simulators: [], docker: none })).toEqual([])
  const { holder, button, click } = await shown({ look: { ...LOOK, simulators: [], docker: none } })
  await click(button('CPU'))
  expect(holder.textContent).toContain('None run now.')
  // One of them is known, and what the machine takes in which the containers run is there too.
  const wordsOf = (look: ComputerLook) => machineRows(look).map(({ name, word }) => [name, word])
  const unsaid = { memory: 8 * GB, containers: null }
  expect(wordsOf({ ...LOOK, simulators: [], docker: unsaid })).toEqual([['Containers', '8 GB']])
  expect(wordsOf({ ...LOOK, simulators: null, docker: none })).toEqual([['Simulators', '']])
  // One that runs is there also when nothing says which it is.
  const unnamed = { device: 'Apple', name: '', system: null, memory: null, task: null }
  expect(machineRows({ ...LOOK, simulators: [unnamed], docker: none })).toMatchObject([
    { name: 'Apple simulator', about: '', word: '' },
  ])
})

test('numbers that did not come are told as not known, on the board and in the tab', async () => {
  const memory = { total: 48 * GB, used: null, swapped: null, short: null }
  const tasks = [checkout, phone].map((one) => ({ ...one, cores: null, ports: null }))
  const { holder, button, click, rows } = await shown({
    now: { ...NOW, memory },
    look: { ...LOOK, memory, tasks },
  })
  expect(button('Memory').textContent).toBe('Memorynot known')
  // Without a number there is no bar, which would say that nothing is used.
  expect(button('Memory').querySelector('[aria-hidden]')).toBeNull()
  await click(button('Memory'))
  expect(holder.textContent).toContain('Memory–not known, of 48 GB')
  // By memory then, because that is known.
  expect(rows('What uses it')).toEqual([
    'ဖုန်းဆိုင် · Android emulator, node ×2not known9.6 GB',
    'Checkoutဆိုင် · node ×7, sandbox-execnot known1.9 GB',
  ])
  expect(holder.textContent).toContain('Which ports they listen on is not known now.')
  await act(async () => holder.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1]?.click())
  expect(holder.textContent).not.toContain('Which ports they listen on is not known now.')
})
