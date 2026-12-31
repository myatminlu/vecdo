// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import type { Account, Change, Chat, Project, Workspace } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, onTestFinished, test, vi } from 'vitest'
import type { Task } from '../src/renderer/shell/plan.ts'
import { type EngineData, EngineState, NO_DATA } from '../src/renderer/state/engine-state.ts'
import { keepSame, listsOf, sameDeep, sameInLists } from '../src/renderer/state/same.ts'

// While agents work, the engine says several times a second that a chat or an account changed. Before, each of them
// drew the whole window again under the keys of the user: the sidebar with all its rows, and the composer.

/** How often the sidebar and "New conversation" were drawn, by what each of them calls once while it is drawn. */
const drawn = vi.hoisted(() => ({ sidebar: 0, start: 0 }))
vi.mock('../src/renderer/shell/plan.ts', async (original) => {
  const plan = await original<typeof import('../src/renderer/shell/plan.ts')>()
  const sidebarOf: typeof plan.sidebarOf = (...all) => {
    drawn.sidebar += 1
    return plan.sidebarOf(...all)
  }
  return { ...plan, sidebarOf }
})
vi.mock('../src/renderer/new-conversation/plan.ts', async (original) => {
  const plan = await original<typeof import('../src/renderer/new-conversation/plan.ts')>()
  const defaultProject: typeof plan.defaultProject = (...all) => {
    drawn.start += 1
    return plan.defaultProject(...all)
  }
  return { ...plan, defaultProject }
})

let Shell: typeof import('../src/renderer/shell/Shell.tsx').Shell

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
  Shell = (await import('../src/renderer/shell/Shell.tsx')).Shell
}, 60_000)

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  localStorage.clear()
})

const project: Project = {
  ...{ id: crypto.randomUUID(), name: 'vecdo', path: '/Users/me/vecdo', git: true, branch: 'main' },
  ...{ usedAt: 200, createdAt: 0, repositories: [], hiddenAt: null, access: 'guarded', computer: false },
}

const account = {
  ...{ id: crypto.randomUUID(), family: 'claude', kind: 'login', label: 'Work', createdAt: 1, removedAt: null },
  ...{ spent: 0, checkedAt: Date.now(), keyHint: null },
  info: { signedIn: true, email: 'me@example.com', plan: 'Max', models: [], limits: [], limitsAt: Date.now() },
} as unknown as Account

function task(title: string, status: Chat['status'], more: Partial<Chat> = {}): Task {
  const workspace: Workspace = {
    ...{ id: crypto.randomUUID(), projectId: project.id, name: title, branch: `vecdo/${title}`, path: `/tmp/${title}` },
    ...{ base: null, copy: false, repositories: [], leadChatId: null, automationId: null, createdAt: 1 },
    archivedAt: null,
  }
  const chat: Chat = {
    ...{ id: crypto.randomUUID(), workspaceId: workspace.id, title, createdAt: 1, lastTurn: null, lastSeq: 5 },
    ...{ readSeq: 5, status, waitingFor: null, updatedAt: 100, context: null, continues: null },
    ...more,
  }
  return { workspace, chat }
}

const SETTINGS = {
  ...{ autoSwitch: false, review: false, goOnAtReset: false, goOnAfterRestart: true, keepAwake: false },
  ...{ learnPreferences: true, skillsOff: [], reviewer: null, cliPaths: {}, answerAfter: null, lastUsed: {} },
  ...{ modelOrder: [], menuModels: [], defaults: {}, askBefore: { push: true, publish: true, branch: false } },
  decider: { on: false, model: null, pauseOnUnknown: true, maxRunsPerDay: 20 },
}

/** The window on "New conversation", with an engine of which the test says what changes. */
async function shown(tasks: Task[]) {
  let change: (change: Change) => void = () => {}
  const lists: Record<string, unknown> = {
    'settings.get': SETTINGS,
    'account.list': [account],
    'project.list': [project],
    'workspace.list': tasks.map(({ workspace }) => workspace),
    'chat.list': tasks.map(({ chat }) => chat),
  }
  const client = {
    onTerminal: () => {},
    onDecision: () => {},
    onBrowser: () => () => {},
    watch: async () => {},
    unwatch: async () => {},
    watchEngine: async (listener: (change: Change) => void) => {
      change = listener
    },
    request: async (method: string) => lists[method] ?? (method.endsWith('.list') ? [] : {}),
  } as unknown as EngineClient
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  act(() => root.render(createElement(Shell, { client })))
  const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 10))))
  await flush()
  await flush()
  const says = async (...changes: Change[]) => {
    drawn.sidebar = 0
    drawn.start = 0
    for (const one of changes) act(() => change(one))
    await flush()
    return { ...drawn }
  }
  /** The row of a task, whose tooltip begins with its title and says below that how it stands. */
  const row = (title: string) =>
    [...holder.querySelectorAll('button')].find((button) => button.title.split('\n')[0] === title)
  /** One change, without waiting and without counting from nothing again. */
  const tells = (one: Change) => act(() => change(one))
  return { holder, says, tells, flush, row }
}

test('what the engine says while agents work draws neither the sidebar nor the composer again', async () => {
  const running = task('Running', 'running', { lastSeq: 40, readSeq: 2 })
  const done = task('Done', 'finished')
  const { holder, says, row } = await shown([running, done])
  expect(row('Running')).toBeTruthy()
  expect(holder.querySelector('[contenteditable="true"]')).toBeTruthy()

  // After every request of a model: how full the context of its chat is, with the number of its newest event, and what
  // its account has spent, which is nothing new for a login.
  const context = (usedTokens: number) => ({ usedTokens, windowTokens: 200_000, at: Date.now() })
  expect(
    await says(
      { kind: 'chat', chat: { ...running.chat, context: context(52_000), lastSeq: 61 } },
      { kind: 'account', account: { ...account } },
      { kind: 'chat', chat: { ...running.chat, context: context(57_000), lastSeq: 93 } },
      { kind: 'account', account: structuredClone(account) },
    ),
  ).toEqual({ sidebar: 0, start: 0 })

  // What a list shows draws it: the task has finished, with an answer that was not read.
  const finished: Chat = { ...running.chat, status: 'finished', lastSeq: 120, updatedAt: 300 }
  expect(await says({ kind: 'chat', chat: finished })).toEqual({ sidebar: 1, start: 0 })
  expect(row('Running')?.querySelector('[aria-label="Unread"]')).toBeTruthy()
  // Read in another app: the dot goes.
  expect((await says({ kind: 'chat', chat: { ...finished, readSeq: 120 } })).sidebar).toBe(1)
  expect(row('Running')?.querySelector('[aria-label="Unread"]')).toBeFalsy()
  // Another name, and what an account has left, which the composer shows.
  expect((await says({ kind: 'chat', chat: { ...finished, readSeq: 120, title: 'Renamed' } })).sidebar).toBe(1)
  expect(row('Renamed')).toBeTruthy()
  const limited = { ...account, info: { ...account.info, limitsAt: Date.now() + 1 } } as Account
  const both = await says({ kind: 'account', account: limited })
  expect(both.sidebar).toBe(1)
  expect(both.start).toBeGreaterThanOrEqual(1)
})

test('typing in "New conversation" while agents work draws the composer for the keys only, and never the sidebar', async () => {
  const running = task('One', 'running', { lastSeq: 40, readSeq: 2 })
  const { holder, tells, flush } = await shown([running, task('Two', 'finished')])
  const editor = holder.querySelector<HTMLElement>('[contenteditable="true"]')
  if (!editor) throw new Error('No composer')
  /** Types the words key by key, with what happens after each key, and says what was drawn. */
  const typed = async (words: string[], afterKey: (key: number) => void) => {
    drawn.sidebar = 0
    drawn.start = 0
    for (const [key, text] of words.entries()) {
      act(() => {
        editor.textContent = text
        editor.dispatchEvent(new InputEvent('input', { bubbles: true }))
      })
      afterKey(key)
    }
    await flush()
    expect(editor.textContent).toBe(words.at(-1))
    return { ...drawn }
  }
  // The first key of all draws once more, for a composer that is not empty any more.
  await typed(['A'], () => {})
  const alone = await typed(['F', 'Fi', 'Fix', 'Fix the login'], () => {})
  expect(alone.start).toBeGreaterThanOrEqual(4)
  expect(alone.sidebar).toBe(0)

  // The same keys while an agent works: after each of them the engine says how full the context of its chat is and
  // what its account has spent. Before, each of those drew the sidebar and the composer once more under the keys.
  const busy = await typed(['A', 'Ad', 'Add', 'Add the tests'], (key) => {
    const context = { usedTokens: 50_000 + key * 4_000, windowTokens: 200_000, at: Date.now() }
    tells({ kind: 'chat', chat: { ...running.chat, context, lastSeq: 60 + key * 30 } })
    tells({ kind: 'account', account: structuredClone(account) })
  })
  expect(busy).toEqual(alone)
})

test('a list keeps its objects until it would show them differently', () => {
  expect(sameDeep({ a: [1, { b: null }], c: 'x' }, { c: 'x', a: [1, { b: null }] })).toBe(true)
  expect(sameDeep({ a: [1, 2] }, { a: [1, 3] })).toBe(false)
  expect(sameDeep({ a: 1 }, { a: 1, b: undefined })).toBe(false)
  expect(sameDeep([], {})).toBe(false)
  expect(sameDeep(null, {})).toBe(false)

  const { chat } = task('A', 'running', { lastSeq: 9, readSeq: 4 })
  const context = { usedTokens: 1, windowTokens: 2, at: 3 }
  expect(sameInLists(chat, { ...chat, context, lastSeq: 30 })).toBe(true)
  // Whether there is something that was not read, and whether there is anything at all, is shown.
  expect(sameInLists({ ...chat, lastSeq: 4 }, { ...chat, lastSeq: 5 })).toBe(false)
  expect(sameInLists({ ...chat, lastSeq: 0, readSeq: 0 }, { ...chat, lastSeq: 1, readSeq: 1 })).toBe(false)
  expect(sameInLists(chat, { ...chat, readSeq: undefined })).toBe(false)
  for (const other of [{ status: 'finished' }, { title: 'B' }, { updatedAt: 101 }] as Partial<Chat>[]) {
    expect(sameInLists(chat, { ...chat, ...other })).toBe(false)
  }
  expect(sameInLists(chat, { ...chat, waitingFor: { decisionId: 'd', title: 'Which?', category: 'question' } })).toBe(
    false,
  )

  const a = { id: 'a', n: 1 }
  const b = { id: 'b', n: 2 }
  const before = [a, b]
  expect(keepSame(before, [{ ...a }, { ...b }])).toBe(before)
  const changed = keepSame(before, [{ ...a }, { id: 'b', n: 3 }])
  expect(changed).not.toBe(before)
  expect(changed[0]).toBe(a)
  expect(changed[1]).toEqual({ id: 'b', n: 3 })
  expect(keepSame(before, [{ ...b }, { ...a }])).toEqual([b, a])
  expect(keepSame(before, [{ ...a }])).toEqual([a])
  expect(keepSame(undefined, before)).toBe(before)
})

test('the lists of the window stay the same for what no list shows, and the tasks that only the window knows stay', () => {
  const one = task('One', 'running', { lastSeq: 9, readSeq: 4 })
  const two = task('Two', 'finished')
  /** A task that is being started: the engine does not have its chat yet. */
  const starting = task('Starting', 'new')
  /** The engine keeps the lists that a change does not touch as the same objects. */
  const untouched = { ...NO_DATA, loaded: true, projects: [project], workspaces: [one.workspace, two.workspace] }
  const accounts = [account]
  const data = (chats: Chat[]): EngineData => ({ ...untouched, accounts, chats })
  const tasksOf = (chats: Chat[]): Task[] => [
    { workspace: one.workspace, chat: chats[0] as Chat },
    { workspace: two.workspace, chat: chats[1] as Chat },
    { ...starting },
  ]
  const first = listsOf(undefined, data([one.chat, two.chat]), tasksOf([one.chat, two.chat]))
  expect(first.tasks.map(({ chat }) => chat.title)).toEqual(['One', 'Two', 'Starting'])

  const fuller = { ...one.chat, lastSeq: 50, context: { usedTokens: 9, windowTokens: 10, at: 1 } }
  const second = listsOf(
    first,
    { ...data([fuller, two.chat]), accounts: [structuredClone(account)] },
    tasksOf([fuller, two.chat]),
  )
  expect(second.sidebar).toBe(first.sidebar)
  expect(second.start).toBe(first.start)
  expect(second.tasks).toBe(first.tasks)

  // One task finishes: only it is another object, and "New conversation", which shows no tasks, stays.
  const done: Chat = { ...fuller, status: 'finished' }
  const third = listsOf(second, data([done, two.chat]), tasksOf([done, two.chat]))
  expect(third.sidebar).not.toBe(second.sidebar)
  expect(third.start).toBe(second.start)
  expect(third.tasks[0]?.chat).toBe(done)
  expect(third.tasks[1]).toBe(second.tasks[1])
  expect(third.tasks[2]).toBe(second.tasks[2])
  expect(third.sidebar.chats[1]).toBe(two.chat)
  // The settings are shown by "New conversation" and not by the sidebar.
  const settings = { ...SETTINGS, review: true } as unknown as EngineData['settings']
  const fourth = listsOf(third, { ...data([done, two.chat]), settings }, tasksOf([done, two.chat]))
  expect(fourth.sidebar).toBe(third.sidebar)
  expect(fourth.start).not.toBe(third.start)
})

test('what is done to hundreds of tasks at once is drawn a few times, however long that takes, and one change at once', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] })
  onTestFinished(() => void vi.useRealTimers())
  let change: (change: Change) => void = () => {}
  const tasks = Array.from({ length: 300 }, (_, n) => task(`Task ${n}`, 'finished'))
  const lists: Record<string, unknown> = { 'workspace.list': tasks.map(({ workspace }) => workspace) }
  const client = {
    ...{ onTerminal: () => {}, onDecision: () => {}, onBrowser: () => {} },
    watchEngine: async (listener: (change: Change) => void) => {
      change = listener
    },
    request: async (method: string) => lists[method] ?? [],
  } as unknown as EngineClient
  const state = new EngineState(client)
  await state.start()
  onTestFinished(() => state.stop())
  /** How many tasks each drawing showed as hidden. */
  const drawings: number[] = []
  /** Like React, which draws once the listeners were called. A window with many tasks takes long for it. */
  let takes = 0
  state.subscribe(() =>
    queueMicrotask(() => {
      drawings.push(state.get().workspaces.filter(({ hiddenAt }) => hiddenAt).length)
      vi.advanceTimersByTime(takes)
    }),
  )
  const hide = async (some: Task[], hiddenAt: number | null) => {
    const from = performance.now()
    for (const [n, { workspace }] of some.entries()) {
      // The engine says one each millisecond, also while the window draws: then they wait until it has.
      await vi.advanceTimersByTimeAsync(Math.max(0, from + n - performance.now()))
      change({ kind: 'workspace', workspace: { ...workspace, hiddenAt } })
      await Promise.resolve()
    }
  }
  for (takes of [0, 12, 200]) {
    vi.advanceTimersByTime(1_000)
    drawings.length = 0
    await hide(tasks, 5)
    // Whoever asks has all of it at once.
    expect(state.get().workspaces.every(({ hiddenAt }) => hiddenAt === 5)).toBe(true)
    await vi.advanceTimersByTimeAsync(100)
    expect(drawings.at(-1), `${takes}`).toBe(300)
    expect(drawings.length, `${takes}`).toBeLessThan(20)
    // After a moment one is drawn at once, and so are a few.
    vi.advanceTimersByTime(1_000)
    drawings.length = 0
    await hide(tasks.slice(0, 3), null)
    expect(drawings).toEqual([299, 298, 297])
  }
})
