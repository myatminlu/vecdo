// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import { type Account, DECIDER_DEFAULTS, type Model, type Project, type Settings } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test } from 'vitest'
import { saveDraft, savePick } from '../src/renderer/composer/drafts.ts'
import { ModelMenu } from '../src/renderer/composer/ModelMenu.tsx'
import { NO_PAGES } from '../src/renderer/panel/pages.ts'
import { PANEL_START } from '../src/renderer/panel/tools.ts'
import type { Task } from '../src/renderer/shell/plan.ts'
import type { EngineData, EngineState } from '../src/renderer/state/engine-state.ts'
import { NOT_READ } from '../src/renderer/state/feed.ts'

let NewConversation: typeof import('../src/renderer/new-conversation/NewConversation.tsx').NewConversation
let TaskView: typeof import('../src/renderer/task/TaskView.tsx').TaskView
let taskChoice: typeof import('../src/renderer/task/TaskView.tsx').taskChoice

beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  ;(window as unknown as { vecdo: unknown }).vecdo = { platform: 'darwin', home: '/Users/me' }
  Element.prototype.scrollIntoView = () => {}
  const [newConv, taskView] = await Promise.all([
    import('../src/renderer/new-conversation/NewConversation.tsx'),
    import('../src/renderer/task/TaskView.tsx'),
  ])
  NewConversation = newConv.NewConversation
  TaskView = taskView.TaskView
  taskChoice = taskView.taskChoice
}, 60_000)

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  localStorage.clear()
})

const model = (id: string, name: string, extra: Partial<Model> = {}): Model => ({
  ...{ id, name, isDefault: false, efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' },
  ...extra,
})

const opus = model('opus', 'Opus 5.5', { isDefault: true })
const gpt = model('gpt', 'GPT-6.2 Sol', { isDefault: true })

function account(id: string, label: string, family: Account['family'], models: Model[], signedIn = true): Account {
  return {
    ...{ id, family, label, home: null, kind: 'login', budget: null, spent: 0, keyHint: null },
    ...{ createdAt: 0, checkedAt: 0, removedAt: null },
    info: {
      ...{ signedIn, email: signedIn ? `${label.toLowerCase().replace(/\s+/g, '')}@example.com` : null, plan: 'Max' },
      models,
      limits: [{ period: 'week', model: null, usedPercent: 10, resetsAt: null, minutes: null }],
    },
  }
}

const project: Project = {
  ...{ id: crypto.randomUUID(), name: 'Shop', path: '/Users/me/shop', git: false, branch: null },
  ...{ usedAt: null, createdAt: 0, repositories: [], hiddenAt: null, access: 'guarded', computer: false },
}

const settings: Settings = {
  ...{ skillsOff: [], reviewer: null, cliPaths: {}, cliAutoUpdate: true, cliSetupDone: true },
  ...{ askBefore: { push: true, publish: true, branch: false }, answerAfter: null },
  ...{ lastUsed: {}, defaults: {}, splitDefaults: {}, autoSwitch: false, modelOrder: [], menuModels: [] },
  ...{
    review: true,
    goOnAtReset: false,
    goOnAfterRestart: true,
    keepAwake: false,
    learnPreferences: true,
    decider: DECIDER_DEFAULTS,
  },
}

function fakeState() {
  const requests: { method: string; params: unknown }[] = []
  const client = {
    request: (method: string, params: unknown) => {
      requests.push({ method, params })
      return Promise.resolve([])
    },
  } as unknown as EngineClient
  return { state: { client } as EngineState, requests }
}

function renderNewConversation(accounts: Account[]) {
  const { state, requests } = fakeState()
  const data: EngineData = {
    ...{ loaded: true, settings, accounts, allAccounts: accounts, projects: [project] },
    ...{
      workspaces: [],
      chats: [],
      waiting: [],
      skills: [],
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
      backups: [],
      localChanges: {},
      bot: null,
      cards: null,
    },
  }
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  act(() => {
    root.render(
      createElement(NewConversation, {
        state,
        data,
        projectId: project.id,
        onOpen: () => {},
        onAddAccount: () => {},
        onOpenAccounts: () => {},
        onCommand: () => {},
      }),
    )
  })
  return { holder, requests }
}

test('unavailable saved pick in NewConversation never silently substitutes another provider and keeps picker accessible', async () => {
  const codex = account(crypto.randomUUID(), 'Codex Work', 'codex', [gpt], false)
  const claude = account(crypto.randomUUID(), 'Claude Work', 'claude', [opus], true)
  saveDraft('new', 'Ship it')
  savePick('new', { accountId: codex.id, model: 'gpt', effort: null })

  const { holder, requests } = renderNewConversation([codex, claude])
  const pickerButton = holder.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"][aria-expanded]')
  expect(pickerButton?.textContent).toContain('Choose account')
  expect(pickerButton?.textContent).not.toContain('Claude Work')
  expect(holder.textContent).not.toContain('Open Accounts')

  const send = holder.querySelector<HTMLButtonElement>('button[aria-label="Send"]')
  expect(send).toBeTruthy()
  await act(async () => send?.click())

  expect(requests.some((r) => r.method === 'workspace.create' || r.method === 'turn.start')).toBe(false)
  expect(holder.textContent).toContain(
    'The chosen account or model is no longer available. Choose another account or model.',
  )
  expect(holder.querySelector('[data-composer]')?.textContent).toBe('Ship it')

  await act(async () => pickerButton?.click())
  const menu = document.body.querySelector('[data-model-menu]')
  expect(menu?.textContent).toContain('Opus 5.5')
})

test('disappeared model on signed-in account never silently substitutes another provider', async () => {
  const codex = account(crypto.randomUUID(), 'Codex Work', 'codex', [], true)
  const claude = account(crypto.randomUUID(), 'Claude Work', 'claude', [opus], true)
  saveDraft('new', 'Ship it')
  savePick('new', { accountId: codex.id, model: 'gpt', effort: null })

  const { holder, requests } = renderNewConversation([codex, claude])
  const pickerButton = holder.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"][aria-expanded]')
  expect(pickerButton?.textContent).toContain('Choose account')
  expect(pickerButton?.textContent).not.toContain('Claude Work')

  const send = holder.querySelector<HTMLButtonElement>('button[aria-label="Send"]')
  await act(async () => send?.click())
  expect(requests.some((r) => r.method === 'turn.start')).toBe(false)
  expect(holder.textContent).toContain(
    'The chosen account or model is no longer available. Choose another account or model.',
  )
})

test('zero selectable accounts shows Open Accounts button', () => {
  const codex = account(crypto.randomUUID(), 'Codex Work', 'codex', [gpt], false)
  const { holder } = renderNewConversation([codex])
  expect(holder.textContent).toContain('Open Accounts')
})

test('without a login that works the screen says so before anything is sent, with the way to one', () => {
  const out = renderNewConversation([account(crypto.randomUUID(), 'Codex Work', 'codex', [gpt], false)])
  expect(out.holder.textContent).toContain('No agent is signed in yet. Sign in to one, and your task can start.')
  expect([...out.holder.querySelectorAll('button')].some((button) => button.textContent === 'Sign in')).toBe(true)
  const signed = renderNewConversation([account(crypto.randomUUID(), 'Codex Work', 'codex', [gpt], true)])
  expect(signed.holder.textContent).not.toContain('No agent is signed in yet')
})

test('ModelMenu keeps signed-out and loginChanged accounts with cached models disabled and non-selectable', async () => {
  const claude = account(crypto.randomUUID(), 'Claude Work', 'claude', [opus], true)
  const signedOutCodex = account(crypto.randomUUID(), 'Codex Out', 'codex', [gpt], false)
  const changedClaude: Account = {
    ...account(crypto.randomUUID(), 'Claude Stale', 'claude', [opus], true),
    email: 'first@example.com',
    info: { signedIn: true, email: 'second@example.com', plan: 'Max', models: [opus], limits: [] },
  }
  const chosen: unknown[] = []
  const anchorEl = document.createElement('button')
  document.body.append(anchorEl)
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))

  act(() => {
    root.render(
      createElement(ModelMenu, {
        anchor: { current: anchorEl },
        accounts: [claude, signedOutCodex, changedClaude],
        settings,
        choice: { account: claude, model: 'opus', effort: 'medium' },
        onChoose: (next) => chosen.push(next),
        onOrder: () => {},
        onAddAccount: () => {},
        onClose: () => {},
      }),
    )
  })

  // Open the Account submenu.
  const accountOpener = [...document.body.querySelectorAll('button')].find((b) => b.textContent?.includes('Account'))
  expect(accountOpener).toBeTruthy()
  await act(async () => accountOpener?.click())

  const outButton = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) =>
    b.textContent?.includes('Codex Out'),
  )
  const changedButton = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) =>
    b.textContent?.includes('Claude Stale'),
  )
  expect(outButton?.disabled).toBe(true)
  expect(changedButton?.disabled).toBe(true)
  await act(async () => outButton?.click())
  await act(async () => changedButton?.click())
  expect(chosen).toEqual([])

  // Search also disables unavailable accounts with cached models.
  const search = document.body.querySelector<HTMLInputElement>('input[placeholder="Search models and accounts"]')
  expect(search).toBeTruthy()
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(search, 'Codex')
    search?.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const foundCodex = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) =>
    b.textContent?.includes('Codex Out'),
  )
  expect(foundCodex?.disabled).toBe(true)
  await act(async () => foundCodex?.click())
  expect(chosen).toEqual([])
})

test('steering a running turn falls back from an unavailable saved pick while finished turns stay strict', async () => {
  const claude = account(crypto.randomUUID(), 'Claude Work', 'claude', [opus], true)
  const signedOutCodex = account(crypto.randomUUID(), 'Codex Out', 'codex', [gpt], false)
  const chatId = crypto.randomUUID()
  const workspaceId = crypto.randomUUID()
  const turnId = crypto.randomUUID()
  const baseTurn = {
    ...{ id: turnId, chatId, accountId: claude.id, model: 'opus', effort: 'medium' as const, text: 'Start' },
    ...{ about: null, createdAt: 0, endedAt: null, head: null, result: null, failure: null, byDecider: false },
  }
  const runningTask: Task = {
    workspace: {
      ...{ id: workspaceId, projectId: project.id, name: 'Run', branch: 'vecdo/run', path: '/Users/me/shop' },
      ...{
        base: null,
        copy: false,
        repositories: [],
        leadChatId: null,
        automationId: null,
        createdAt: 0,
        archivedAt: null,
      },
    },
    chat: {
      ...{ id: chatId, workspaceId, title: 'Run', createdAt: 0, lastSeq: 0, status: 'running' },
      ...{ updatedAt: 0, waitingFor: null, context: null, continues: null },
      lastTurn: { ...baseTurn, status: 'running' },
    },
  }
  const finishedTask: Task = {
    ...runningTask,
    chat: {
      ...runningTask.chat,
      status: 'finished',
      lastTurn: { ...baseTurn, status: 'finished', endedAt: 1 },
    },
  }
  const data: EngineData = {
    ...{ loaded: true, settings, accounts: [claude, signedOutCodex], allAccounts: [claude, signedOutCodex] },
    ...{ projects: [project], workspaces: [runningTask.workspace], chats: [runningTask.chat], waiting: [], skills: [] },
    ...{ servers: [], deciderRuns: [], automations: [], followUps: [], ideas: [], preferences: [], backups: [] },
    ...{ devices: [], confirmations: [], fromTerminal: [], byBot: [], setAside: [] },
    pause: { all: null, pausing: [], kept: 0 },
    localChanges: {},
    bot: null,
    cards: null,
  }
  const unavailablePick = { accountId: signedOutCodex.id, model: 'gpt', effort: null }
  expect(taskChoice(runningTask, data, unavailablePick)).toEqual({
    account: claude,
    model: 'opus',
    effort: 'medium',
  })
  expect(taskChoice(finishedTask, data, unavailablePick)).toBeNull()

  // Full TaskView steering test in jsdom with persisted unavailable pick and draft message.
  savePick(`chat:${chatId}`, unavailablePick)
  saveDraft(`chat:${chatId}`, 'Keep going with tests')
  const { state: baseState, requests } = fakeState()
  const emptyTabs = new Set<string>()
  const taskState = {
    ...baseState,
    client: {
      ...baseState.client,
      write(params: Record<string, unknown>) {
        return this.request('turn.start', params)
      },
      request: (method: string, params: unknown) => {
        requests.push({ method, params })
        if (method === 'skill.list') return Promise.resolve([])
        if (method === 'workspace.listFiles') return Promise.resolve({ files: [] })
        if (method === 'workspace.changes') return Promise.resolve({ files: [], from: null, to: null })
        if (method === 'workspace.behind') return Promise.resolve(null)
        if (method === 'decision.list') return Promise.resolve([])
        return Promise.resolve({})
      },
    },
    onDecision: () => () => {},
    browsed: { subscribe: () => () => {}, tabs: () => emptyTabs },
    subscribeEvents: () => () => {},
    read: () => NOT_READ,
    earlier: async () => {},
    cut: () => {},
  } as unknown as EngineState

  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  act(() => {
    root.render(
      createElement(TaskView, {
        state: taskState,
        data,
        task: runningTask,
        tabBar: null,
        onAddAccount: () => {},
        onCommand: () => {},
        panel: { ...PANEL_START, open: false },
        onPanel: () => {},
        pages: NO_PAGES,
        onPages: () => {},
        mac: true,
        onOpenTask: () => {},
        onOpenSkill: () => {},
      }),
    )
  })

  const send = holder.querySelector<HTMLButtonElement>('button[aria-label="Send"]')
  expect(send).toBeTruthy()
  await act(async () => send?.click())
  expect(requests.some((r) => r.method === 'turn.start')).toBe(true)
  expect(holder.textContent).not.toContain('no longer available')
})
