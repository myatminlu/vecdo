// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import {
  type Account,
  type Change,
  type Chat,
  type ChatEvent,
  DECIDER_DEFAULTS,
  type Model,
  type Project,
  type ProjectBranch,
  type Settings,
  type Workspace,
} from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test } from 'vitest'
import { readDraft, readPick, saveDraft } from '../src/renderer/composer/drafts.ts'

let Shell: typeof import('../src/renderer/shell/Shell.tsx').Shell
let NewConversation: typeof import('../src/renderer/new-conversation/NewConversation.tsx').NewConversation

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
  const [shell, newConv] = await Promise.all([
    import('../src/renderer/shell/Shell.tsx'),
    import('../src/renderer/new-conversation/NewConversation.tsx'),
  ])
  Shell = shell.Shell
  NewConversation = newConv.NewConversation
}, 60_000)

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  localStorage.clear()
})

const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 15))))

const model = (id: string, name: string, extra: Partial<Model> = {}): Model => ({
  ...{ id, name, isDefault: false, efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' },
  ...extra,
})

const opus = model('opus', 'Opus 5.5', { isDefault: true })

const claude: Account = {
  ...{ id: 'acc-claude', family: 'claude', label: 'Claude Work', home: null, kind: 'login', budget: null, spent: 0 },
  ...{ keyHint: null, createdAt: 0, checkedAt: 0, removedAt: null },
  info: {
    signedIn: true,
    email: 'claude@example.com',
    plan: 'Max',
    models: [opus],
    limits: [{ period: 'week', model: null, usedPercent: 10, resetsAt: null, minutes: null }],
  },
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

const makeProject = (name = 'Shop', git = true): Project => ({
  id: crypto.randomUUID(),
  name,
  path: `/Users/me/${name.toLowerCase()}`,
  git,
  branch: git ? 'main' : null,
  usedAt: 200,
  createdAt: 100,
  repositories: [],
  hiddenAt: null,
  access: 'guarded',
  computer: false,
})

function mockEngine(
  projects: Project[],
  initialWorkspaces: Workspace[] = [],
  initialChats: Chat[] = [],
  handlers: {
    onCreateWorkspace?: (params: Record<string, unknown>) => Promise<Workspace> | Workspace
    onStartTurn?: (params: Record<string, unknown>) => Promise<void> | void
    branches?: ProjectBranch[]
  } = {},
) {
  let changeListener: ((change: Change) => void) | null = null
  const workspaces = [...initialWorkspaces]
  const chats = [...initialChats]
  const eventsByChat = new Map<string, ChatEvent[]>()
  const requests: { method: string; params: Record<string, unknown> }[] = []

  const emitWorkspace = (workspace: Workspace) => {
    const idx = workspaces.findIndex((w) => w.id === workspace.id)
    if (idx === -1) workspaces.push(workspace)
    else workspaces[idx] = workspace
    changeListener?.({ kind: 'workspace', workspace })
  }

  const emitChat = (chat: Chat) => {
    const idx = chats.findIndex((c) => c.id === chat.id)
    if (idx === -1) chats.push(chat)
    else chats[idx] = chat
    changeListener?.({ kind: 'chat', chat })
  }

  const client = {
    onTerminal: () => {},
    onDecision: () => {},
    onBrowser: () => () => {},
    watch: async (chatId: string, _after: number, onEvent: (event: ChatEvent) => void) => {
      for (const ev of eventsByChat.get(chatId) ?? []) onEvent(ev)
    },
    // A chat that is not shown any more is not followed, a moment after it was left.
    unwatch: async () => {},
    watchEngine: async (fn: (change: Change) => void) => {
      changeListener = fn
    },
    write: (params: Record<string, unknown>): unknown => client.request('turn.start', params as never),
    request: async (method: string, params: Record<string, unknown>) => {
      requests.push({ method, params })
      if (method === 'settings.get') return settings
      if (method === 'account.list') return [claude]
      if (method === 'project.list') return projects
      if (method === 'workspace.list') return workspaces
      if (method === 'chat.list') return chats
      if (method === 'project.branches') return handlers.branches ?? []
      if (
        method === 'decision.list' ||
        method === 'automation.list' ||
        method === 'followup.list' ||
        method === 'idea.list' ||
        method === 'preference.list' ||
        method === 'skill.list' ||
        method === 'mcp.list' ||
        method === 'decider.list' ||
        method === 'device.list' ||
        method === 'confirmation.list'
      ) {
        return []
      }
      if (method === 'workspace.changes') return { files: [], from: null, to: null }
      if (method === 'workspace.behind') return null
      if (method === 'project.prefetch') return {}
      if (method === 'workspace.create') {
        const ws = handlers.onCreateWorkspace
          ? await handlers.onCreateWorkspace(params)
          : ({
              id: String(params.id),
              projectId: String(params.projectId),
              name: String(params.name),
              branch: typeof params.branch === 'string' ? params.branch : 'vecdo/task',
              path: `/tmp/${String(params.id)}`,
              base: 'abc123',
              copy: false,
              repositories: [],
              leadChatId: null,
              automationId: null,
              createdAt: Date.now(),
              archivedAt: null,
            } satisfies Workspace)
        emitWorkspace(ws)
        return ws
      }
      if (method === 'chat.create') {
        const chat: Chat = {
          id: String(params.id),
          workspaceId: String(params.workspaceId),
          title: String(params.title),
          createdAt: Date.now(),
          lastTurn: null,
          lastSeq: 0,
          readSeq: 0,
          status: 'new',
          waitingFor: null,
          updatedAt: Date.now(),
          context: null,
          continues: null,
        }
        emitChat(chat)
        return chat
      }
      if (method === 'turn.start') {
        await handlers.onStartTurn?.(params)
        const chatId = String(params.chatId)
        const existing = chats.find((c) => c.id === chatId)
        const turnId = String(params.id)
        const at = Date.now()
        eventsByChat.set(chatId, [
          {
            chatId,
            turnId,
            seq: 1,
            at,
            event: {
              type: 'turn.started',
              accountId: String(params.accountId),
              model: String(params.model),
              effort: (params.effort as 'low' | 'medium' | 'high' | null) ?? null,
              text: String(params.text),
              about: null,
              attachments: [],
              folders: [],
              chips: [],
              news: [],
            },
          },
        ])
        if (existing) {
          emitChat({
            ...existing,
            status: 'running',
            lastSeq: 1,
            readSeq: 1,
            lastTurn: {
              id: turnId,
              chatId,
              accountId: String(params.accountId),
              model: String(params.model),
              effort: null,
              text: String(params.text),
              about: null,
              status: 'running',
              createdAt: at,
              endedAt: null,
              head: null,
              result: null,
              failure: null,
              byDecider: false,
            },
          })
        }
        return { id: turnId }
      }
      return {}
    },
  } as unknown as EngineClient

  return { client, requests, workspaces, chats }
}

function typeAndSend(holder: HTMLElement, text: string) {
  const editor = holder.querySelector<HTMLElement>('[contenteditable="true"]')
  if (!editor) throw new Error('Composer editor not found')
  act(() => {
    editor.textContent = text
    editor.dispatchEvent(new InputEvent('input', { bubbles: true }))
  })
  const sendBtn = holder.querySelector<HTMLButtonElement>('button[aria-label="Send"]')
  if (!sendBtn) throw new Error('Send button not found')
  act(() => {
    sendBtn.click()
  })
}

test('New conversation Send shows message immediately in optimistic view while workspace creates, then hands off seamlessly', async () => {
  const project = makeProject('Shop', true)
  const gate = Promise.withResolvers<void>()
  const { client, requests } = mockEngine([project], [], [], {
    onCreateWorkspace: async (params) => {
      await gate.promise
      return {
        id: String(params.id),
        projectId: project.id,
        name: String(params.name),
        branch: 'vecdo/build-login',
        path: '/tmp/ws-1',
        base: 'abc123',
        copy: false,
        repositories: [],
        leadChatId: null,
        automationId: null,
        createdAt: Date.now(),
        archivedAt: null,
      }
    },
  })

  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  act(() => {
    root.render(createElement(Shell, { client }))
  })
  await flush()

  typeAndSend(holder, 'Build login page')
  await flush()

  // Immediately visible BEFORE workspace.create resolves: user bubble, Preparing status, and sidebar task row.
  expect(holder.textContent).toContain('Build login page')
  expect(holder.textContent).toContain('Preparing workspace & branch…')
  expect(readDraft('new')).toBe('')
  expect(holder.querySelector('[role="tablist"]')?.textContent).toContain('Build login page')

  // Complete workspace.create + chat.create + turn.start -> seamlessly transitions into real TaskView.
  await act(async () => {
    gate.resolve()
    await new Promise((resolve) => setTimeout(resolve, 40))
  })
  await flush()

  expect(holder.textContent).toContain('Build login page')
  expect(holder.textContent).not.toContain('Preparing workspace & branch…')
  // Real TaskView composer + branch button now appear.
  expect(holder.querySelector('button[title="Switch to another branch"]')?.textContent).toBe('vecdo/build-login')
  expect(requests.map((r) => r.method)).toContain('turn.start')
})

test('navigating to another task while workspace creates does not pull navigation back when creation finishes', async () => {
  const project = makeProject('Shop', true)
  const otherWs: Workspace = {
    id: 'ws-existing',
    projectId: project.id,
    name: 'Existing Task',
    branch: 'vecdo/existing',
    path: '/tmp/existing',
    base: 'abc',
    copy: false,
    repositories: [],
    leadChatId: null,
    automationId: null,
    createdAt: 150,
    archivedAt: null,
  }
  const otherChat: Chat = {
    id: 'chat-existing',
    workspaceId: otherWs.id,
    title: 'Existing Task',
    createdAt: 150,
    lastTurn: null,
    lastSeq: 1,
    readSeq: 1,
    status: 'finished',
    waitingFor: null,
    updatedAt: 150,
    context: null,
    continues: null,
  }
  const gate = Promise.withResolvers<void>()
  const { client } = mockEngine([project], [otherWs], [otherChat], {
    onCreateWorkspace: async (params) => {
      await gate.promise
      return {
        id: String(params.id),
        projectId: project.id,
        name: String(params.name),
        branch: 'vecdo/background',
        path: '/tmp/ws-bg',
        base: 'abc',
        copy: false,
        repositories: [],
        leadChatId: null,
        automationId: null,
        createdAt: Date.now(),
        archivedAt: null,
      }
    },
  })

  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  act(() => {
    root.render(createElement(Shell, { client }))
  })
  await flush()

  typeAndSend(holder, 'Background new task')
  await flush()
  expect(holder.textContent).toContain('Preparing workspace & branch…')

  // Switch away to the existing task while creation is still running.
  const existingBtn = [...holder.querySelectorAll('button')].find((b) => b.textContent?.includes('Existing Task'))
  expect(existingBtn).toBeTruthy()
  act(() => {
    existingBtn?.click()
  })
  await flush()
  expect(holder.querySelector('button[title="Switch to another branch"]')?.textContent).toBe('vecdo/existing')

  // Finish background creation: user must remain on Existing Task.
  await act(async () => {
    gate.resolve()
    await new Promise((resolve) => setTimeout(resolve, 40))
  })
  await flush()
  expect(holder.querySelector('button[title="Switch to another branch"]')?.textContent).toBe('vecdo/existing')
})

test('workspace.create failure allows Try again with same IDs and Back to edit restoring draft & pick', async () => {
  const project = makeProject('Shop', true)
  let attempts = 0
  const { client, requests } = mockEngine([project], [], [], {
    onCreateWorkspace: (params) => {
      attempts++
      if (attempts === 1) throw new Error('git worktree failed: branch locked')
      return {
        id: String(params.id),
        projectId: project.id,
        name: String(params.name),
        branch: 'vecdo/retry-task',
        path: '/tmp/ws-retry',
        base: 'abc',
        copy: false,
        repositories: [],
        leadChatId: null,
        automationId: null,
        createdAt: Date.now(),
        archivedAt: null,
      }
    },
    branches: [
      {
        name: 'main',
        current: true,
        merged: false,
        updatedAt: 200,
        checkedOutIn: '/Users/me/shop',
        workspaceId: null,
        remote: null,
        behind: 0,
        ahead: 0,
        catchUp: null,
      },
      {
        name: 'feature/base',
        current: false,
        merged: false,
        updatedAt: 100,
        checkedOutIn: null,
        workspaceId: null,
        remote: null,
        behind: 0,
        ahead: 0,
        catchUp: null,
      },
    ],
  })

  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  act(() => {
    root.render(createElement(Shell, { client }))
  })
  await flush()

  typeAndSend(holder, 'Retry task')
  await flush()

  const alert = holder.querySelector('[role="alert"]')
  expect(alert?.textContent).toContain('git worktree failed: branch locked')

  // Clicking Try again reuses the exact same workspaceId.
  const firstId = requests.find((r) => r.method === 'workspace.create')?.params.id
  const retryBtn = [...holder.querySelectorAll('button')].find((b) => b.textContent === 'Try again')
  await act(async () => {
    retryBtn?.click()
    await new Promise((resolve) => setTimeout(resolve, 40))
  })
  await flush()
  const createIds = requests.filter((r) => r.method === 'workspace.create').map((r) => r.params.id)
  expect(createIds).toEqual([firstId, firstId])
  expect(holder.querySelector('button[title="Switch to another branch"]')?.textContent).toBe('vecdo/retry-task')

  // Test Back to edit on a second failure: restores message text, non-default branch place, and model pick cleanly.
  attempts = 0
  const newBtn = [...holder.querySelectorAll('button')].find((b) => b.textContent?.includes('New conversation'))
  act(() => {
    newBtn?.click()
  })
  await flush()
  const branchBtn = holder.querySelector<HTMLButtonElement>('button[aria-label^="Branch:"]')
  act(() => {
    branchBtn?.click()
  })
  await flush()
  const featureBtn = [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) =>
    b.textContent?.includes('feature/base'),
  )
  expect(featureBtn).toBeTruthy()
  act(() => {
    featureBtn?.click()
  })
  await flush()
  expect(holder.querySelector('button[aria-label="Branch: New branch from feature/base"]')).toBeTruthy()

  typeAndSend(holder, 'Edit me back')
  await flush()
  const backBtn = [...holder.querySelectorAll('button')].find((b) => b.textContent === 'Back to edit')
  expect(backBtn).toBeTruthy()
  act(() => {
    backBtn?.click()
  })
  await flush()

  expect(readDraft('new')).toBe('Edit me back')
  expect(readPick('new')?.accountId).toBe(claude.id)
  expect(holder.querySelector('button[aria-label="Branch: New branch from feature/base"]')).toBeTruthy()
  expect(holder.querySelector('h1')?.textContent).toBe('What should we work on?')
})

test('turn.start failure after workspace.create shows Open task and preserves draft inside created chat', async () => {
  const project = makeProject('Shop', false)
  const { client, chats } = mockEngine([project], [], [], {
    onStartTurn: () => {
      throw new Error('Codex CLI is updating')
    },
  })

  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  act(() => {
    root.render(createElement(Shell, { client }))
  })
  await flush()

  typeAndSend(holder, 'Keep draft in created chat')
  await flush()

  expect(holder.querySelector('[role="alert"]')?.textContent).toContain('Codex CLI is updating')
  const openBtn = [...holder.querySelectorAll('button')].find((b) => b.textContent === 'Open task')
  expect(openBtn).toBeTruthy()
  act(() => {
    openBtn?.click()
  })
  await flush()

  const createdChat = chats[0]
  expect(createdChat).toBeTruthy()
  expect(readDraft(`chat:${createdChat?.id}`)).toBe('Keep draft in created chat')
  expect(holder.querySelector('[contenteditable="true"]')?.textContent).toBe('Keep draft in created chat')
})

test('NewConversation triggers project.prefetch on mount and window focus only for git projects', async () => {
  const gitProject = makeProject('GitRepo', true)
  const plainProject = makeProject('PlainFolder', false)
  const requests: { method: string; params: Record<string, unknown> }[] = []
  const fakeClient = {
    request: async (method: string, params: Record<string, unknown>) => {
      requests.push({ method, params })
      return method === 'project.branches' ? [] : {}
    },
  } as unknown as EngineClient

  const baseData = {
    loaded: true,
    settings,
    accounts: [claude],
    allAccounts: [claude],
    projects: [gitProject, plainProject],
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
    pause: { all: null, pausing: [], kept: 0 },
    backups: [],
  }

  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))

  // Non-git project: never calls project.prefetch.
  act(() => {
    root.render(
      createElement(NewConversation, {
        state: { client: fakeClient } as never,
        data: baseData,
        projectId: plainProject.id,
        onOpen: () => {},
        onAddAccount: () => {},
        onOpenAccounts: () => {},
        onCommand: () => {},
      }),
    )
  })
  await flush()
  expect(requests.filter((r) => r.method === 'project.prefetch')).toEqual([])

  // Git project: calls project.prefetch on mount and again on window focus.
  act(() => {
    root.render(
      createElement(NewConversation, {
        state: { client: fakeClient } as never,
        data: baseData,
        projectId: gitProject.id,
        onOpen: () => {},
        onAddAccount: () => {},
        onOpenAccounts: () => {},
        onCommand: () => {},
      }),
    )
  })
  await flush()
  act(() => {
    window.dispatchEvent(new Event('focus'))
  })
  await flush()

  const prefetches = requests.filter((r) => r.method === 'project.prefetch')
  expect(prefetches).toEqual([
    { method: 'project.prefetch', params: { projectId: gitProject.id, from: null } },
    { method: 'project.prefetch', params: { projectId: gitProject.id, from: null } },
  ])
})

test('Sending from a + NewTab replaces the draft tab immediately with the optimistic task and hands off cleanly', async () => {
  const project = makeProject('Shop', true)
  const existingWs: Workspace = {
    id: 'ws-tab-1',
    projectId: project.id,
    name: 'First Tab',
    branch: 'vecdo/first-tab',
    path: '/tmp/ws-tab-1',
    base: 'abc',
    copy: false,
    repositories: [],
    leadChatId: null,
    automationId: null,
    createdAt: 100,
    archivedAt: null,
  }
  const existingChat: Chat = {
    id: 'chat-tab-1',
    workspaceId: existingWs.id,
    title: 'First Tab',
    createdAt: 100,
    lastTurn: null,
    lastSeq: 1,
    readSeq: 1,
    status: 'finished',
    waitingFor: null,
    updatedAt: 100,
    context: null,
    continues: null,
  }
  const gate = Promise.withResolvers<void>()
  const { client } = mockEngine([project], [existingWs], [existingChat], {
    onCreateWorkspace: async (params) => {
      await gate.promise
      return {
        id: String(params.id),
        projectId: project.id,
        name: String(params.name),
        branch: 'vecdo/second-tab',
        path: '/tmp/ws-tab-2',
        base: 'abc',
        copy: false,
        repositories: [],
        leadChatId: null,
        automationId: null,
        createdAt: Date.now(),
        archivedAt: null,
      }
    },
  })

  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  act(() => {
    root.render(createElement(Shell, { client }))
  })
  await flush()

  // Open existing task so the tab bar renders, then open a + draft tab via ⌘N.
  const firstBtn = [...holder.querySelectorAll('button')].find((b) => b.textContent?.includes('First Tab'))
  act(() => {
    firstBtn?.click()
  })
  await flush()
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', metaKey: true, bubbles: true }))
  })
  await flush()
  expect(holder.querySelector('[role="tablist"]')?.textContent).toContain('New conversation')

  saveDraft(`new:${project.id}`, '')
  typeAndSend(holder, 'Second tab prompt')
  await flush()

  const tabsText = holder.querySelector('[role="tablist"]')?.textContent ?? ''
  expect(tabsText).toContain('First Tab')
  expect(tabsText).toContain('Second tab prompt')
  expect(tabsText).not.toContain('New conversation')
  expect(holder.textContent).toContain('Preparing workspace & branch…')

  await act(async () => {
    gate.resolve()
    await new Promise((resolve) => setTimeout(resolve, 40))
  })
  await flush()
  expect(holder.querySelector('button[title="Switch to another branch"]')?.textContent).toBe('vecdo/second-tab')
})

function typeOnly(holder: HTMLElement, text: string) {
  const editor = holder.querySelector<HTMLElement>('[contenteditable="true"]')
  if (!editor) throw new Error('Composer editor not found')
  act(() => {
    editor.textContent = text
    editor.dispatchEvent(new InputEvent('input', { bubbles: true }))
  })
}

const failingCreate = () => {
  throw new Error('git worktree failed: branch locked')
}

test('pressing Send twice before the screen changes starts the task once', async () => {
  const project = makeProject('Shop', true)
  const gate = Promise.withResolvers<void>()
  const { client, requests } = mockEngine([project], [], [], {
    onCreateWorkspace: async (params) => {
      await gate.promise
      return {
        ...{ id: String(params.id), projectId: project.id, name: String(params.name), branch: 'vecdo/once' },
        ...{ path: '/tmp/ws-once', base: 'abc', copy: false, repositories: [], leadChatId: null },
        ...{ automationId: null, createdAt: Date.now(), archivedAt: null },
      }
    },
  })
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  act(() => {
    root.render(createElement(Shell, { client }))
  })
  await flush()

  typeOnly(holder, 'Only once please')
  const sendBtn = holder.querySelector<HTMLButtonElement>('button[aria-label="Send"]')
  // Both presses land before React shows the started task, like Enter and a click together.
  act(() => {
    sendBtn?.click()
    sendBtn?.click()
  })
  await act(async () => {
    gate.resolve()
    await new Promise((resolve) => setTimeout(resolve, 40))
  })
  await flush()
  expect(requests.filter((r) => r.method === 'workspace.create')).toHaveLength(1)
  expect(requests.filter((r) => r.method === 'turn.start')).toHaveLength(1)
})

test('closing the tab of a task that failed before it was created keeps its words in New conversation', async () => {
  const project = makeProject('Shop', true)
  const { client } = mockEngine([project], [], [], { onCreateWorkspace: failingCreate })
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  act(() => {
    root.render(createElement(Shell, { client }))
  })
  await flush()

  typeAndSend(holder, 'Words I must not lose')
  await flush()
  expect(holder.querySelector('[role="alert"]')?.textContent).toContain('branch locked')
  expect(readDraft('new')).toBe('')

  const closeBtn = [...holder.querySelectorAll<HTMLButtonElement>('button[aria-label^="Close "]')].find((b) =>
    b.getAttribute('aria-label')?.includes('Words I must not lose'),
  )
  expect(closeBtn).toBeTruthy()
  act(() => {
    closeBtn?.click()
  })
  await flush()

  expect(readDraft('new')).toBe('Words I must not lose')
  expect(readPick('new')?.accountId).toBe(claude.id)
  expect(holder.querySelector('[contenteditable="true"]')?.textContent).toBe('Words I must not lose')
})

test('Back to edit from a + tab never takes the draft of another new tab opened since', async () => {
  const project = makeProject('Shop', true)
  const existingWs: Workspace = {
    ...{ id: 'ws-open', projectId: project.id, name: 'Open Task', branch: 'vecdo/open', path: '/tmp/ws-open' },
    ...{ base: 'abc', copy: false, repositories: [], leadChatId: null, automationId: null, createdAt: 100 },
    archivedAt: null,
  }
  const existingChat: Chat = {
    ...{ id: 'chat-open', workspaceId: existingWs.id, title: 'Open Task', createdAt: 100, lastTurn: null },
    ...{ lastSeq: 1, readSeq: 1, status: 'finished', waitingFor: null, updatedAt: 100, context: null },
    continues: null,
  }
  const { client } = mockEngine([project], [existingWs], [existingChat], { onCreateWorkspace: failingCreate })
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  act(() => {
    root.render(createElement(Shell, { client }))
  })
  await flush()

  const openTask = [...holder.querySelectorAll('button')].find((b) => b.textContent?.includes('Open Task'))
  act(() => {
    openTask?.click()
  })
  await flush()
  const newTabKey = () =>
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', metaKey: true, bubbles: true }))
    })

  // The first + tab takes the project's own draft, and its start fails.
  newTabKey()
  await flush()
  typeAndSend(holder, 'Failed tab words')
  await flush()
  expect(holder.querySelector('[role="alert"]')?.textContent).toContain('branch locked')

  // Another + tab now takes that draft and gets words of its own.
  newTabKey()
  await flush()
  typeOnly(holder, 'Other tab words')
  await flush()
  expect(readDraft(`new:${project.id}`)).toBe('Other tab words')

  const failedTab = [...holder.querySelectorAll<HTMLElement>('[role="tablist"] [role="tab"], [role="tablist"] > *')]
    .flatMap((element) => [element, ...element.querySelectorAll<HTMLElement>('*')])
    .find((element) => element.textContent === 'Failed tab words')
  expect(failedTab).toBeTruthy()
  act(() => {
    failedTab?.click()
  })
  await flush()
  const backBtn = [...holder.querySelectorAll('button')].find((b) => b.textContent === 'Back to edit')
  expect(backBtn).toBeTruthy()
  act(() => {
    backBtn?.click()
  })
  await flush()

  // Both drafts are whole, each in its own tab.
  expect(readDraft(`new:${project.id}`)).toBe('Other tab words')
  expect(holder.querySelector('[contenteditable="true"]')?.textContent).toBe('Failed tab words')
  const tabs = holder.querySelector('[role="tablist"]')?.textContent ?? ''
  expect(tabs.match(/New conversation/g)).toHaveLength(2)
})

test('words put back while New conversation is open show in its composer and are not written over by the next letter', async () => {
  const project = makeProject('Shop', true)
  const { client } = mockEngine([project], [], [], {})
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  act(() => {
    root.render(createElement(Shell, { client }))
  })
  await flush()

  typeOnly(holder, 'Being typed')
  await flush()
  expect(readDraft('new')).toBe('Being typed')

  // Like the words of a failed task put back into New conversation while it is shown.
  act(() => {
    saveDraft('new', 'Being typed\n\nPut back')
  })
  await flush()
  const editor = holder.querySelector<HTMLElement>('[contenteditable="true"]')
  expect(editor?.textContent).toContain('Put back')

  // The next letter keeps them.
  typeOnly(holder, `${editor?.textContent ?? ''}!`)
  await flush()
  expect(readDraft('new')).toContain('Put back')
  expect(readDraft('new')).toContain('Being typed')
})
