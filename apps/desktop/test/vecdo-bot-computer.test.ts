// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import {
  BOT_DEFAULTS,
  type Chat,
  type ComputerLook,
  type ComputerMoment,
  type ComputerNow,
  type ComputerTask,
  type Project,
  type Settings,
  type VecdoBot,
  type Workspace,
} from '@vecdo/protocol'
import { act, type ComponentProps, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { DEFAULT_SIDE, setSideView } from '../src/renderer/board/side-view.ts'
import {
  appRows,
  factsText,
  leftRows,
  machineRows,
  partsOf,
  shareText,
  sortedBy,
  swapText,
  taskRows,
  UNKNOWN,
} from '../src/renderer/bot/computer.ts'
import { type BotPages, tabOfPage } from '../src/renderer/bot/panel.ts'
import { NO_PAGES, openPage } from '../src/renderer/panel/pages.ts'
import { type EngineData, EngineState, NO_DATA } from '../src/renderer/state/engine-state.ts'

// How this computer is, beside the chat of Vecdo Bot and in its tab Computer, as the owner chose on 2026-12-23 (B1): the
// numbers in one line over all tasks, as they asked on 2027-01-01, because nobody saw them in what is about the bot itself,
// which is folded at first. What uses the computer is behind a click, and it is measured only while somebody looks.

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
const AT = 1_000_000_000
/** A moment so many seconds ago. */
const was = (ago: number, user: number, system: number, memory: number, graphics: number): ComputerMoment => ({
  ...{ at: AT - ago * 1000, user, system, memory: memory * GB, graphics },
})
const NOW: ComputerNow = {
  ...{ at: AT, system: 'macos', cpu: { cores: 18, busy: 95.2, user: 70.1, name: 'Apple M5 Pro', load: 75.4 } },
  memory: { total: 48 * GB, used: 42 * GB, swapped: 13.6 * GB, short: false },
  ...{ disk: { total: 1000e9, free: 35e9 }, heat: { level: 'high', celsius: null }, graphics: 22 },
  history: [was(30, 20, 10, 24, 5), was(15, 40, 20, 36, 10), was(0, 70.1, 25.1, 42, 22)],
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
  ...{ holds: { tasks: 11.5 * GB, others: 19.5 * GB }, tasks: [checkout, phone] },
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

/** What a test does to the window: show and hide the board, and open a page beside the chat. */
interface Sets {
  board: (board: boolean) => void
  pages: (change: (now: BotPages) => BotPages) => void
}

/** The page as the window has it, which keeps what is opened beside the chat. */
function Window({
  page,
  set,
}: {
  page: Pick<ComponentProps<typeof BotPage>, 'state' | 'data' | 'bot' | 'onOpenTask'>
  set: Sets
}) {
  const [board, setBoard] = useState(true)
  const [pages, setPages] = useState<BotPages>(NO_PAGES)
  set.board = setBoard
  set.pages = setPages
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
  const stopped: unknown[] = []
  const client = {
    ...{ onTerminal: () => {}, watch: async () => {}, unwatch: async () => {} },
    request: async (method: string, params: unknown) => {
      if (method.startsWith('computer.')) asked.push(method)
      if (method === 'leftRunning.stop') {
        stopped.push(params)
        return { programs: [] }
      }
      const read = { kind: 'markdown', text: '# ပုံ ၃ မျိုး' }
      const answer = { 'computer.now': now, 'computer.look': look, 'artifact.read': read }[method] ?? null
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
  const set: Sets = { board: () => {}, pages: () => {} }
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
  /** The cards of the tab that are there, each with all that stands on it. */
  const cards = () =>
    ['Processors', 'Memory', 'Graphics', 'Disk', 'Heat', 'Battery'].flatMap(
      (name) => holder.querySelector(`section[aria-label="${name}"]`)?.textContent ?? [],
    )
  const tabs = () =>
    [...holder.querySelectorAll('[role="tab"]')].map((tab) =>
      tab.getAttribute('aria-selected') === 'true' ? `[${tab.textContent}]` : tab.textContent,
    )
  /** The line over all tasks, and what each part of the computer shows in it, with the colour of what needs a look. */
  const line = () => holder.querySelector<HTMLButtonElement>('button[aria-label^="Computer."]')
  const measures = () =>
    [...(line()?.querySelectorAll<HTMLElement>('[data-measure]') ?? [])].map(({ dataset, textContent }) => [
      ...[dataset.measure, textContent, dataset.tone ?? null],
    ])
  /** Opens its tab, by a press on that line. */
  const openTab = () => click(line() as HTMLButtonElement)
  return {
    holder,
    ...{ line, measures, openTab },
    button,
    click,
    ...{ rows, cards, tabs },
    after,
    asked,
    opened,
    stopped,
    setBoard: (is: boolean) => act(async () => set.board(is)),
    /** Opens a page that a task showed for its question. */
    openPage: () =>
      act(async () =>
        set.pages((now) => openPage(now, tabOfPage({ name: 'options', title: 'ပုံ', kind: 'markdown' }, 'shop'))),
      ),
  }
}

test('over all tasks stands how the computer is, by an icon and a number each, in the colour of what needs a look', async () => {
  const { holder, line, measures, asked, after } = await shown()
  expect(measures()).toEqual([
    ['cpu', '95%', 'warn'],
    ['memory', '88%', 'warn'],
    // How full it is, like the others: what is free is a word for the pointer.
    ['disk', '97%', 'warn'],
    // A Mac says how hot it is only in words, so here the colour does.
    ['heat', '', 'warn'],
  ])
  expect(line()?.querySelectorAll('[data-measure] > span:first-child')).toHaveLength(4)
  // In words it is there for who hears the screen and for the pointer, first what needs a look.
  const says =
    'Very busy. The processors are 95% busy, and macOS slows them down because the Mac is hot. 13.6 GB of the memory had to go to the disk.'
  const words = ['CPU: 95% · load 75', 'Memory: 42 of 48 GB', 'Disk: 35 GB free', 'Heat: High']
  expect(line()?.getAttribute('aria-label')).toBe(`Computer. ${says} ${words.join('. ')}.`)
  expect(line()?.title.split('\n')).toEqual([says, ...words, 'Shows what uses this computer'])
  // It stands still over the list, which scrolls under it, and nowhere a second time.
  const list = holder.querySelector('aside') as HTMLElement
  expect(list.contains(line())).toBe(false)
  expect(line() && list.compareDocumentPosition(line() as Node)).toBe(Node.DOCUMENT_POSITION_PRECEDING)
  const parts = [...holder.querySelectorAll('[data-part="bot"] section')].map((part) => part.getAttribute('aria-label'))
  expect(parts).toEqual(['Accounts · kept for you 20%', 'Today'])
  // What uses it takes a look at all programs, which nobody asked for yet.
  expect(asked).toEqual(['computer.now'])
  // Also while all that is about the bot is folded, as it is at first.
  await act(async () => setSideView(DEFAULT_SIDE))
  await after(15_000)
  expect(measures()).toHaveLength(4)
  expect(asked).toEqual(['computer.now', 'computer.now'])
})

test('with nothing that needs a look it is quiet, and says only the numbers', async () => {
  const calm: ComputerNow = {
    ...{ at: AT, system: 'linux', cpu: { cores: 18, busy: 12, load: 2 } },
    memory: { total: 48 * GB, used: 20 * GB, swapped: 0, short: false },
    ...{ disk: { total: 1000e9, free: 400e9 }, heat: { level: 'normal', celsius: 51 } },
  }
  const { line, measures } = await shown({ now: calm })
  expect(measures()).toEqual([
    ...[
      ['cpu', '12%', null],
      ['memory', '42%', null],
    ],
    ...[
      ['disk', '60%', null],
      ['heat', '51 °C', null],
    ],
  ])
  expect(line()?.getAttribute('aria-label')).toMatch(/^Computer\. CPU: 12% · load 2\. /)
})

test('a click opens its tab beside the chat, with what uses it by task and by app, and a task opens from there', async () => {
  const { holder, button, click, rows, cards, tabs, opened, asked, openTab } = await shown()
  await openTab()
  expect(tabs()).toEqual(['Tasks', '[Computer]'])
  expect(asked).toEqual(['computer.now', 'computer.look'])
  const text = holder.textContent
  expect(text).toContain('Very busy. The processors are 95% busy, and macOS slows them down because the Mac is hot.')
  // Each in a card of its own, of which the charts are in computer-charts.test.ts.
  expect(cards()).toEqual([
    'Apple M5 Pro18 cores · load 7530 s agonowAvailable4.8%User70.1%System25.1%',
    'Memoryswap 13.6 GB42 GB of 48 GBTasks 11.5 GBOther apps 11.5 GBDocker 8 GBSystem 11 GB',
    ...['Graphics22%', '35 GB freeDisk · 97% full', 'HighHeat · slowed down by macOS', '95%Battery · plugged in'],
  ])
  expect(text).toContain('Up 6 days · internet works')

  const uses = 'What uses it'
  const [first, second] = [
    'Checkoutဆိုင် · node ×7, sandbox-exec · port 51732.1 cores1.9 GB',
    'ဖုန်းဆိုင် · Android emulator, node ×21.0 cores9.6 GB',
  ]
  expect(rows(uses)).toEqual([first, second])
  // How much of the whole computer each takes, by what they are sorted by: a bar, and in words for the pointer.
  const shares = () =>
    [...holder.querySelectorAll(`section[aria-label="${uses}"] button[title*="%"]`)].map((row) => [
      ...[row.getAttribute('title')?.split('\n').at(-1), row.querySelector<HTMLElement>('[data-of] span')?.style.width],
    ])
  expect(shares()).toEqual([
    ['12% of all processors', expect.stringMatching(/^11\.77/)],
    ['6% of all processors', expect.stringMatching(/^5\.77/)],
  ])
  await click(holder.querySelector('button[title="The most Memory first"]') as HTMLButtonElement)
  expect(rows(uses)).toEqual([second, first])
  expect(shares()).toEqual([
    ['20% of the memory', '20%'],
    ['4% of the memory', expect.stringMatching(/^3\.95/)],
  ])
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

test('what a finished task left can be stopped there, where its task surely started it', async () => {
  const own = [
    { name: 'node', ports: [5174], ended: false, id: 'program 7 100' },
    { name: 'the container mine-db', ports: [5433], ended: false, id: 'container a1 200' },
  ]
  const [mine, unknown] = [
    { ...task('Mine', use({ node: 1 }, 0, 0.2, [5174])), since: 0, own },
    { ...task('Of nobody', use({ vim: 1 }, 0, 0.1)), since: 0, own: [] },
  ]
  const { holder, openTab, click, opened, stopped } = await shown({ look: { ...LOOK, left: [mine, unknown] } })
  await openTab()
  const section = holder.querySelector('section[aria-label="Left behind by finished tasks"]') as HTMLElement
  const buttons = () => [...section.querySelectorAll('button')].map((one) => one.textContent)
  // All that the button ends stands in its row, also what is no program of it, and for the pointer on the button itself.
  const ends = 'node on port 5174 and the container mine-db on port 5433'
  expect(section.querySelector('[title^="Mine"] span span:last-child')?.textContent).toBe(
    'ဆိုင် · node · port 5174 · the container mine-db on port 5433',
  )
  expect(section.querySelector('[title^="Of nobody"] span span:last-child')?.textContent).toBe('ဆိုင် · vim')
  expect(buttons().filter((one) => one === 'Stop')).toHaveLength(1)
  const button = section.querySelector(`button[aria-label="Stop ${ends}"]`) as HTMLButtonElement
  expect(button.title).toBe(`Stops ${ends}`)
  await click(button)
  expect(stopped).toEqual([{ ids: ['program 7 100', 'container a1 200'] }])
  expect(buttons()).toContain('Stopped')
  // That is no press on its row, which opens the task.
  expect(opened).toEqual([])
})

test('a task that left only containers or simulators has its row and its Stop as well', async () => {
  const own = [
    { name: 'the container shop-db', ports: [5433], ended: false, id: 'container a1 200', loses: true },
    { name: 'a simulator of Apple', ports: [], ended: false, id: 'simulator B-2 200' },
  ]
  const shop = { ...task('Shop', use({}, 0, 0)), since: NOW.at - 3 * 60 * 60_000, own }
  const words = 'the container shop-db on port 5433 and a simulator of Apple'
  expect(leftRows({ ...LOOK, left: [shop] })).toEqual([
    { key: shop.workspaceId, name: 'Shop', about: `ဆိုင် · ${words}`, word: '3 hours', own },
  ])
  const { holder, openTab, click, stopped } = await shown({ look: { ...LOOK, left: [shop] } })
  await openTab()
  const section = holder.querySelector('section[aria-label="Left behind by finished tasks"]') as HTMLElement
  const press = async (name: string) =>
    click(section.querySelector(`button[aria-label="${name}"]`) as HTMLButtonElement)
  // What may lose its data asks once more.
  await press(`Stop ${words}`)
  expect(stopped).toEqual([])
  await press(`Stop ${words}, its data may be gone then`)
  expect(stopped).toEqual([{ ids: ['container a1 200', 'simulator B-2 200'], data: true }])
})

test('with the keys alone its tab opens, closes and gives them back to the line that opened it', async () => {
  const { holder, line, tabs, openTab, click } = await shown()
  // The line goes while the tab is there, and would take the keys along.
  line()?.focus()
  await openTab()
  expect(tabs()).toEqual(['Tasks', '[Computer]'])
  expect(document.activeElement?.textContent).toBe('Computer')
  const close = holder.querySelector('button[aria-label="Close Computer"]') as HTMLButtonElement
  close.focus()
  await click(close)
  expect(tabs()).toEqual([])
  expect(document.activeElement).toBe(line())
  // Who has the keys elsewhere meanwhile, like in the message box, keeps them.
  const box = holder.querySelector('[contenteditable], textarea') as HTMLElement
  box.focus()
  await openTab()
  expect(document.activeElement).toBe(box)
})

test('it is as wide as the tasks, whose edge the user drags also without it, and a page keeps a width of its own', async () => {
  // As wide as a page it was too wide, as the owner said on 2027-01-02. jsdom draws nothing, so the window is this wide.
  const wide = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1400)
  onTestFinished(() => wide.mockRestore())
  localStorage.setItem('vecdo.panelWidth', '600')
  const { holder, button, click, openTab, openPage } = await shown()
  const edge = () => holder.querySelector('hr[aria-label="Width of the panel"]') as HTMLElement
  const press = (key: string) =>
    act(async () => void edge().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })))
  /** How wide it is now, and what is kept: for the tasks and the computer, and for pages. */
  const widths = () => [
    holder.querySelector<HTMLElement>('[style*="--panel-width"]')?.style.getPropertyValue('--panel-width'),
    ...['vecdo.listWidth', 'vecdo.panelWidth'].map((key) => localStorage.getItem(key)),
  ]
  expect(widths()).toEqual(['380px', null, '600'])
  await openTab()
  expect(widths()).toEqual(['380px', null, '600'])
  await press('ArrowRight')
  expect(widths()).toEqual(['364px', '364', '600'])
  expect(edge().getAttribute('aria-valuenow')).toBe('364')

  await openPage()
  expect(widths()).toEqual(['600px', '364', '600'])
  await press('ArrowLeft')
  expect(widths()).toEqual(['616px', '364', '616'])
  await click(button('Computer'))
  expect(widths()).toEqual(['364px', '364', '616'])

  // The tasks alone are as the user left them, and get their first width back with a double click.
  await click(holder.querySelector('button[aria-label="Close ပုံ"]') as HTMLButtonElement)
  await click(holder.querySelector('button[aria-label="Close Computer"]') as HTMLButtonElement)
  expect(holder.querySelectorAll('[role="tab"]')).toHaveLength(0)
  expect(widths()).toEqual(['364px', '364', '616'])
  await press('ArrowLeft')
  await press('ArrowLeft')
  expect(widths()).toEqual(['396px', '396', '616'])
  await act(async () => void edge().dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
  expect(widths()).toEqual(['380px', null, '616'])
})

test('what the bot itself works on stands beside it, and what there is to know of that is never out of sight', async () => {
  const handed = { ...project('ဆိုင်'), handedAt: 1 }
  const { holder, button, click, openTab } = await shown({ held: 'Saya is paused.', handed })
  const parts = [...holder.querySelectorAll('[data-part="bot"] section')].map((part) => part.getAttribute('aria-label'))
  expect(parts.slice(0, 2)).toEqual(['Handed over', 'Works on'])
  expect(holder.querySelector('aside')?.textContent).toContain('Saya is paused.')
  const atMessageBox = () =>
    [...holder.querySelectorAll('[role="status"]')].some(
      (note) => note.textContent === 'Saya is paused.' && !note.closest('aside'),
    )
  expect(atMessageBox()).toBe(false)
  // Behind another tab, and when the user folds all that is about the bot.
  await openTab()
  expect(atMessageBox()).toBe(true)
  await click(holder.querySelector('[role="tab"]') as HTMLElement)
  expect(atMessageBox()).toBe(false)
  await click(button('Vecdo Bot'))
  expect(atMessageBox()).toBe(true)
})

test('it is measured again only while it is shown, and a look at all programs takes a tenth of the time at most', async () => {
  const { button, click, after, asked, setBoard, openTab } = await shown()
  const count = (method: string) => asked.filter((one) => one === method).length
  // It shows as long as the tasks do, so four times a minute is enough.
  await after(30_000)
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
  // With the tab before it all programs are looked at too: that took three seconds, so the next time is 30 s later. The
  // numbers for its charts come as often as before.
  await openTab()
  await after(29_000)
  expect([count('computer.now'), count('computer.look')]).toEqual([6, 1])
  await after(1_000)
  expect([count('computer.now'), count('computer.look')]).toEqual([7, 2])
  await click(button('Tasks'))
  await after(60_000)
  expect([count('computer.now'), count('computer.look')]).toEqual([11, 2])
})

test('an engine that does not look has no such line, and what fails later leaves the last numbers with why', async () => {
  const none = await shown({ now: new Error('This engine does not look at its computer') })
  expect(none.line()).toBeNull()
  expect(none.holder.textContent).toContain('Accounts')

  const { holder, openTab } = await shown({ look: new Error('The disk is gone') })
  await openTab()
  // The numbers from beside the chat are there, and why the rest is not.
  expect(holder.textContent).toContain('18 cores · load 75')
  expect(holder.textContent).toContain('The disk is gone')
  expect(holder.textContent).not.toContain('WHAT USES IT')
})

test('before the first numbers their places are there already, so that nothing under them jumps', async () => {
  const { line, measures } = await shown({ now: new Promise(() => {}) as never })
  expect(measures().map(([is, words]) => [is, words])).toEqual([
    ...[
      ['cpu', '…'],
      ['memory', '…'],
    ],
    ...[
      ['disk', '…'],
      ['heat', ''],
    ],
  ])
  expect(line()?.getAttribute('aria-label')).toBe('Computer. Looking at this computer.')
})

test('of many rows the first ones show, until the user asks for all', async () => {
  const tasks = Array.from({ length: 30 }, (_, n) => task(`Task ${n}`, use({ node: 1 }, 30 - n, 1)))
  const { button, click, rows, openTab } = await shown({ look: { ...LOOK, tasks } })
  await openTab()
  expect(rows('What uses it')).toHaveLength(12)
  await click(button('Show all 30'))
  expect(rows('What uses it')).toHaveLength(30)
  await click(button('Show fewer'))
  expect(rows('What uses it')).toHaveLength(12)
})

test('what a system does not say is left out or told, and never shown as nothing', async () => {
  const windows: ComputerNow = {
    ...{ at: AT, system: 'windows', cpu: { cores: 8, busy: 12, load: null }, disk: null, heat: null },
    memory: { total: 16 * GB, used: 6.4 * GB, swapped: null, short: false },
  }
  expect(partsOf(windows).map(({ name, short, word, note, tone }) => [name, short, word, note, tone])).toEqual([
    ['CPU', '12%', '12%', '8 cores', null],
    ['Memory', '40%', '6.4 of 16 GB', 'of 16 GB', null],
  ])
  const linux: ComputerNow = { ...NOW, system: 'linux', heat: { level: 'high', celsius: 88 } }
  expect(partsOf(linux).at(-1)).toMatchObject({
    ...{ short: '88 °C', word: '88 °C', value: '88 °C', note: 'runs slower', tone: 'warn' },
  })
  // A little that went to the disk long ago is no news, and a disk with room for something is not full.
  const calm: ComputerNow = { ...NOW, memory: { ...NOW.memory, swapped: 0.1 * GB }, disk: { total: 1000e9, free: 1e9 } }
  expect(partsOf(calm).map(({ note }) => note)).toEqual([
    ...['18 cores · load 75', 'of 48 GB', '99% full', 'slowed down by macOS'],
  ])
  expect(partsOf(calm)[2]?.short).toBe('99%')
  expect([NOW, calm, windows].map(({ memory }) => swapText(memory))).toEqual(['swap 13.6 GB', null, null])

  const quiet = {
    ...{ ...LOOK, battery: null, online: null, graphics: null },
    ...{ holds: null, tasks: null, apps: null, left: null },
  }
  expect([quiet, { ...LOOK, online: false }].map(factsText)).toEqual(['Up 6 days', 'Up 6 days · no internet'])
  expect([taskRows(quiet), appRows(quiet), leftRows(quiet)]).toEqual([null, null, null])
  expect(sortedBy(taskRows(LOOK) ?? [], 'memory').map(({ name }) => name)).toEqual(['ဖုန်း', 'Checkout'])

  const { holder, rows, cards, openTab } = await shown({
    look: { ...quiet, simulators: null, docker: { memory: null, containers: null } },
  })
  await openTab()
  // The tasks and what they left behind, and which simulators run.
  expect(holder.textContent?.split(UNKNOWN)).toHaveLength(4)
  expect(cards()).toEqual([
    'Apple M5 Pro18 cores · load 7530 s agonowAvailable4.8%User70.1%System25.1%',
    ...['Memoryswap 13.6 GB42 GB of 48 GB', '35 GB freeDisk · 97% full', 'HighHeat · slowed down by macOS'],
  ])
  const machines = 'Simulators and containers'
  const containers = 'ContainersNot known: Docker did not say it, or may be asleep.'
  expect(rows(machines)).toEqual([`Simulators${UNKNOWN}`, containers])
  expect(holder.textContent).not.toContain('None run now.')
})

test('that no simulator and no container runs is said only when both are known', async () => {
  const none = { memory: 0, containers: [] }
  expect(machineRows({ ...LOOK, simulators: [], docker: none })).toEqual([])
  const { holder, openTab } = await shown({ look: { ...LOOK, simulators: [], docker: none } })
  await openTab()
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

test('numbers that did not come are told as not known, over the tasks and in the tab', async () => {
  const memory = { total: 48 * GB, used: null, swapped: null, short: null }
  const tasks = [checkout, phone].map((one) => ({ ...one, cores: null, ports: null }))
  const { holder, line, measures, rows, openTab } = await shown({
    now: { ...NOW, memory },
    look: { ...LOOK, memory, tasks },
  })
  expect(measures()[1]).toEqual(['memory', '–', null])
  expect(line()?.title).toContain('Memory: not known')
  await openTab()
  // Without a number there is no chart and no bar, which would say that nothing is used.
  const card = holder.querySelector('section[aria-label="Memory"]')
  expect([card?.textContent, card?.querySelector('[role="slider"], [class*="bar"]')]).toEqual([
    ...['Memory– not known, of 48 GB', null],
  ])
  const uses = holder.querySelector('section[aria-label="What uses it"]')
  expect(uses?.querySelectorAll('[data-of]')).toHaveLength(0)
  const row = taskRows({ ...LOOK, tasks })?.[0]
  expect(row && shareText(row, 'cores', NOW)).toBe('Checkout\nဆိုင် · node ×7, sandbox-exec')
  // By memory then, because that is known.
  expect(rows('What uses it')).toEqual([
    'ဖုန်းဆိုင် · Android emulator, node ×2not known9.6 GB',
    'Checkoutဆိုင် · node ×7, sandbox-execnot known1.9 GB',
  ])
  expect(holder.textContent).toContain('Which ports they listen on is not known now.')
  await act(async () => holder.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1]?.click())
  expect(holder.textContent).not.toContain('Which ports they listen on is not known now.')
})
