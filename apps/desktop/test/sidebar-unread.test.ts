// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import type { Change, Chat, Project, Workspace } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import type { MenuRow } from '../src/renderer/parts/Menu.tsx'
import { DEFAULT_VIEW, type Task } from '../src/renderer/shell/plan.ts'
import { type EngineData, NO_DATA } from '../src/renderer/state/engine-state.ts'

let Shell: typeof import('../src/renderer/shell/Shell.tsx').Shell
let Sidebar: typeof import('../src/renderer/shell/Sidebar.tsx').Sidebar
let sidebarStyles: Record<string, string>
let useManage: typeof import('../src/renderer/shell/manage.tsx').useManage

interface ManageHarnessProps {
  projects: Project[]
  unreadTasks: Task[]
  onMarkRead: (chat: Chat) => void
  onMarkUnread: (chat: Chat) => void
  onMarkAllRead: (targets: readonly Task[]) => void
  onCapture: (taskRows: (target: Task) => MenuRow[], projectRows: (p: Project, count: number) => MenuRow[]) => void
}

function ManageHarness({
  projects,
  unreadTasks,
  onMarkRead,
  onMarkUnread,
  onMarkAllRead,
  onCapture,
}: ManageHarnessProps) {
  const manage = useManage({
    client: {} as EngineClient,
    projects,
    tasks: [],
    unreadTasks,
    seeing: [],
    onMarkRead,
    onMarkUnread,
    onMarkAllRead,
    onProblem: () => {},
    onNote: () => {},
    onTaskGone: () => {},
    onProjectGone: () => {},
    onCleanUp: () => {},
    onDelete: () => {},
  })
  onCapture(manage.taskRows, manage.projectRows)
  return null
}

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
  const [shell, sidebar, styles, manage] = await Promise.all([
    import('../src/renderer/shell/Shell.tsx'),
    import('../src/renderer/shell/Sidebar.tsx'),
    import('../src/renderer/shell/Sidebar.module.css'),
    import('../src/renderer/shell/manage.tsx'),
  ])
  Shell = shell.Shell
  Sidebar = sidebar.Sidebar
  sidebarStyles = styles.default
  useManage = manage.useManage
}, 60_000)

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  localStorage.clear()
})

const project = (name: string, usedAt: number): Project => ({
  id: crypto.randomUUID(),
  name,
  path: `/Users/me/${name}`,
  git: true,
  branch: 'main',
  usedAt,
  createdAt: 0,
  repositories: [],
  hiddenAt: null,
  access: 'guarded',
  computer: false,
})

function task(
  of: Project,
  title: string,
  status: Chat['status'],
  updatedAt: number,
  readSeq: number,
  lastSeq = 5,
): Task {
  const workspace: Workspace = {
    id: crypto.randomUUID(),
    projectId: of.id,
    name: title,
    branch: `vecdo/${title}`,
    path: `/tmp/${title}`,
    base: null,
    copy: false,
    repositories: [],
    leadChatId: null,
    automationId: null,
    createdAt: updatedAt,
    archivedAt: null,
  }
  const chat: Chat = {
    id: crypto.randomUUID(),
    workspaceId: workspace.id,
    title,
    createdAt: updatedAt,
    lastTurn: null,
    lastSeq,
    readSeq,
    status,
    waitingFor: null,
    updatedAt,
    context: null,
    continues: null,
  }
  return { workspace, chat }
}

function engineData(projects: Project[], tasks: Task[]): EngineData {
  return {
    ...NO_DATA,
    loaded: true,
    projects,
    workspaces: tasks.map(({ workspace }) => workspace),
    chats: tasks.map(({ chat }) => chat),
  }
}

const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 10))))

test('Sidebar marks unread finished tasks, shows collapsed project badges, and filters via Unread pill', async () => {
  const vecdo = project('vecdo', 200)
  const mobile = project('mobile-app', 100)
  const unreadVecdo = task(vecdo, 'Unread Vecdo', 'finished', 190, 2, 5)
  const seenWhileOpen = task(vecdo, 'Currently Open', 'finished', 180, 2, 5)
  const readVecdo = task(vecdo, 'Already Read', 'finished', 170, 5, 5)
  const runningVecdo = task(vecdo, 'Still Running', 'running', 195, 1, 5)
  const unreadMobile = task(mobile, 'Mobile OTP', 'finished', 160, 1, 5)
  const tasks = [unreadVecdo, seenWhileOpen, readVecdo, runningVecdo, unreadMobile]

  const onMarkAllRead = vi.fn<(targets: readonly Task[]) => void>()
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))

  act(() => {
    root.render(
      createElement(Sidebar, {
        data: { ...engineData([vecdo, mobile], tasks), bot: null },
        tasks,
        route: { kind: 'task', workspaceId: seenWhileOpen.workspace.id },
        macOS: true,
        seeing: [seenWhileOpen.chat.id],
        onMarkAllRead,
        onRoute: () => {},
        onOpenBeside: () => {},
        onAddProject: () => {},
        onSearch: () => {},
        onKeepIdea: () => {},
        onHide: () => {},
        taskActions: () => [],
        projectActions: () => [],
        onShowProject: () => {},
      }),
    )
  })
  await flush()

  const buttonFor = (title: string) =>
    [...holder.querySelectorAll('button')].find((btn) => btn.textContent?.includes(title))

  const unreadBtn = buttonFor('Unread Vecdo')
  expect(unreadBtn?.classList.contains(sidebarStyles.unreadTask ?? '')).toBe(true)
  expect(unreadBtn?.querySelector('[aria-label="Unread"]')).toBeTruthy()

  // Currently visible chat is treated as seen (neither bold nor unread dot).
  const openBtn = buttonFor('Currently Open')
  expect(openBtn?.classList.contains(sidebarStyles.unreadTask ?? '')).toBe(false)
  expect(openBtn?.classList.contains(sidebarStyles.readDone ?? '')).toBe(true)
  expect(openBtn?.querySelector('[aria-label="Unread"]')).toBeFalsy()

  // Read finished task has readDone styling and no unread dot.
  const readBtn = buttonFor('Already Read')
  expect(readBtn?.classList.contains(sidebarStyles.readDone ?? '')).toBe(true)
  expect(readBtn?.querySelector('[aria-label="Unread"]')).toBeFalsy()

  // Unfolded mobile-app shows no collapsed unread badge yet; folding reveals it.
  expect(holder.querySelector('[title="1 unread"]')).toBeFalsy()
  const foldMobile = holder.querySelector<HTMLButtonElement>('button[aria-label="Fold mobile-app"]')
  expect(foldMobile).toBeTruthy()
  await act(async () => foldMobile?.click())
  expect(holder.querySelector('[title="1 unread"]')?.textContent).toBe('1')
  // Unfolding hides the collapsed badge again.
  const unfoldMobile = holder.querySelector<HTMLButtonElement>('button[aria-label="Unfold mobile-app"]')
  await act(async () => unfoldMobile?.click())
  expect(holder.querySelector('[title="1 unread"]')).toBeFalsy()

  // Refold mobile-app, then click Unread pill: lists unread across all projects including folded ones.
  await act(async () => holder.querySelector<HTMLButtonElement>('button[aria-label="Fold mobile-app"]')?.click())
  const unreadPill = holder.querySelector<HTMLButtonElement>('button[aria-label="Show 2 unread tasks"]')
  expect(unreadPill?.textContent).toContain('Unread 2')
  await act(async () => unreadPill?.click())

  expect(buttonFor('Unread Vecdo')).toBeTruthy()
  expect(buttonFor('Mobile OTP')?.textContent).toContain('mobile-app')
  expect(buttonFor('Already Read')).toBeFalsy()
  expect(buttonFor('Currently Open')).toBeFalsy()
  expect(holder.querySelector(`.${sidebarStyles.unreadBar}`)?.textContent).toContain('2 unread')

  const markAllBtn = [...holder.querySelectorAll('button')].find((btn) => btn.textContent === 'Mark all read')
  expect(markAllBtn).toBeTruthy()
  await act(async () => markAllBtn?.click())
  expect(onMarkAllRead).toHaveBeenCalledTimes(1)
  expect(onMarkAllRead.mock.calls[0]?.[0].map(({ chat }) => chat.title)).toEqual(['Unread Vecdo', 'Mobile OTP'])

  const showAllBtn = [...holder.querySelectorAll('button')].find((btn) => btn.textContent === 'Show all')
  await act(async () => showAllBtn?.click())
  expect(buttonFor('Already Read')).toBeTruthy()
  expect(DEFAULT_VIEW.unreadOnly).toBe(false)

  // Collapsing the Projects section then clicking the header Unread pill auto-expands it and shows unread tasks.
  const sectionToggle = holder.querySelector<HTMLButtonElement>('button[aria-label="Projects"]')
  expect(sectionToggle?.getAttribute('aria-expanded')).toBe('true')
  await act(async () => sectionToggle?.click())
  expect(sectionToggle?.getAttribute('aria-expanded')).toBe('false')
  expect(buttonFor('Unread Vecdo')).toBeFalsy()
  await act(async () => holder.querySelector<HTMLButtonElement>('button[aria-label="Show 2 unread tasks"]')?.click())
  expect(holder.querySelector<HTMLButtonElement>('button[aria-label="Tasks"]')?.getAttribute('aria-expanded')).toBe(
    'true',
  )
  expect(buttonFor('Unread Vecdo')).toBeTruthy()
  expect(buttonFor('Mobile OTP')).toBeTruthy()

  // While Unread only is active, Group by is disabled (with None detail) and Sort by sorts the unread list.
  const filterBtn = holder.querySelector<HTMLButtonElement>('button[aria-label="Group, sort and filter"]')
  await act(async () => filterBtn?.click())
  const groupItem = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((el) =>
    el.textContent?.includes('Group by'),
  )
  expect(groupItem?.disabled).toBe(true)
  expect(groupItem?.textContent).toContain('None')

  const sortItem = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((el) =>
    el.textContent?.includes('Sort by'),
  )
  await act(async () => sortItem?.click())
  const nameItem = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
    (el) => el.textContent === 'Name',
  )
  expect(nameItem).toBeTruthy()
  await act(async () => nameItem?.click())
  // Close the view menu via Show all -> collapse -> re-enable via menu "Unread only" to test menu auto-expand too.
  await act(async () => {
    const showAll = [...holder.querySelectorAll('button')].find((btn) => btn.textContent === 'Show all')
    showAll?.click()
  })
  const toggleAgain = holder.querySelector<HTMLButtonElement>('button[aria-label="Projects"]')
  await act(async () => toggleAgain?.click())
  expect(toggleAgain?.getAttribute('aria-expanded')).toBe('false')
  await act(async () => holder.querySelector<HTMLButtonElement>('button[aria-label="Group, sort and filter"]')?.click())
  const unreadMenuRow = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((el) =>
    el.textContent?.includes('Unread only'),
  )
  await act(async () => unreadMenuRow?.click())
  expect(holder.querySelector<HTMLButtonElement>('button[aria-label="Tasks"]')?.getAttribute('aria-expanded')).toBe(
    'true',
  )
  // Ordered alphabetically by Name: "Mobile OTP" before "Unread Vecdo".
  const orderedTitles = [
    ...holder.querySelectorAll(`button.${sidebarStyles.unreadTask} .${sidebarStyles.taskTitle}`),
  ].map((el) => el.textContent)
  expect(orderedTitles).toEqual(['Mobile OTP', 'Unread Vecdo'])
})

test('Task context menu offers Mark as read, Mark as unread, Mark all read, and supports hidden projects', async () => {
  const vecdo = project('vecdo', 200)
  const hiddenProj: Project = { ...project('hidden-repo', 150), hiddenAt: 1 }
  const unread = task(vecdo, 'Unread Task', 'finished', 190, 2, 5)
  const read = task(vecdo, 'Read Task', 'finished', 180, 5, 5)
  const running = task(vecdo, 'Running Task', 'running', 195, 1, 5)
  const hiddenUnread = task(hiddenProj, 'Hidden Unread', 'finished', 185, 1, 5)
  const onMarkRead = vi.fn()
  const onMarkUnread = vi.fn()
  const onMarkAllRead = vi.fn()

  let capturedTaskRows: ((target: Task) => MenuRow[]) | null = null
  let capturedProjectRows: ((p: Project, count: number) => MenuRow[]) | null = null

  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  act(() => {
    root.render(
      createElement(ManageHarness, {
        projects: [vecdo, hiddenProj],
        unreadTasks: [unread, hiddenUnread],
        onMarkRead,
        onMarkUnread,
        onMarkAllRead,
        onCapture: (taskRows, projectRows) => {
          capturedTaskRows = taskRows
          capturedProjectRows = projectRows
        },
      }),
    )
  })
  await flush()

  if (!capturedTaskRows || !capturedProjectRows) throw new Error('ManageHarness did not capture handlers')
  const taskRowsFn: (target: Task) => MenuRow[] = capturedTaskRows
  const projectRowsFn: (p: Project, count: number) => MenuRow[] = capturedProjectRows

  const unreadMenu = taskRowsFn(unread)
  expect(unreadMenu.map((r) => r.name)).toEqual(['Mark as read', 'Mark all read', 'Hide', 'Archive', 'Delete…'])
  unreadMenu.find((r) => r.key === 'mark-read')?.onPick?.()
  expect(onMarkRead).toHaveBeenCalledWith(unread.chat)
  unreadMenu.find((r) => r.key === 'mark-all-read')?.onPick?.()
  // Tasks of visible projects only mark visible projects' unread tasks.
  expect(onMarkAllRead).toHaveBeenCalledWith([unread])

  const readMenu = taskRowsFn(read)
  expect(readMenu.map((r) => r.name)).toEqual(['Mark as unread', 'Mark all read', 'Hide', 'Archive', 'Delete…'])
  readMenu.find((r) => r.key === 'mark-unread')?.onPick?.()
  expect(onMarkUnread).toHaveBeenCalledWith(read.chat)

  const runningMenu = taskRowsFn(running)
  expect(runningMenu.map((r) => r.name)).toEqual(['Mark all read', 'Hide', 'Archive', 'Delete…'])

  const projMenu = projectRowsFn(vecdo, 3)
  expect(projMenu.map((r) => r.name)).toEqual([
    'Rename…',
    'Mark all read',
    'Clean up finished tasks…',
    'Hide from the sidebar',
    'Remove from Vecdo…',
  ])
  projMenu.find((r) => r.key === 'mark-project-read')?.onPick?.()
  expect(onMarkAllRead).toHaveBeenLastCalledWith([unread])

  // Hidden projects on ProjectHome get Mark all read for their own unread tasks.
  const hiddenProjMenu = projectRowsFn(hiddenProj, 1)
  expect(hiddenProjMenu.map((r) => r.name)).toEqual([
    'Rename…',
    'Mark all read',
    'Clean up finished tasks…',
    'Show in the sidebar',
    'Remove from Vecdo…',
  ])
  expect(hiddenProjMenu.find((r) => r.key === 'mark-project-read')?.detail).toBe('1')
  hiddenProjMenu.find((r) => r.key === 'mark-project-read')?.onPick?.()
  expect(onMarkAllRead).toHaveBeenLastCalledWith([hiddenUnread])

  const hiddenTaskMenu = taskRowsFn(hiddenUnread)
  expect(hiddenTaskMenu.find((r) => r.key === 'mark-all-read')?.detail).toBe('1')
  hiddenTaskMenu.find((r) => r.key === 'mark-all-read')?.onPick?.()
  expect(onMarkAllRead).toHaveBeenLastCalledWith([hiddenUnread])
})

test('Shell holds keptUnread using live lastSeq when row menu opened before a new event and clamps markRead', async () => {
  const focusSpy = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  unmounts.push(() => focusSpy.mockRestore())

  const vecdo = project('vecdo', 200)
  const openTask = task(vecdo, 'Open Task', 'finished', 190, 5, 5)
  let currentChat = { ...openTask.chat }
  let changeListener: ((change: Change) => void) | null = null
  const requests: { method: string; params: Record<string, unknown> }[] = []

  const fakeClient = {
    onTerminal: () => {},
    onDecision: () => {},
    onBrowser: () => () => {},
    watch: async () => {},
    unwatch: async () => {},
    watchEngine: async (fn: (change: Change) => void) => {
      changeListener = fn
    },
    request: async (method: string, params: Record<string, unknown>) => {
      requests.push({ method, params })
      if (method === 'settings.get') {
        return {
          autoSwitch: false,
          review: false,
          goOnAtReset: false,
          goOnAfterRestart: true,
          keepAwake: false,
          learnPreferences: true,
          skillsOff: [],
          reviewer: null,
          cliPaths: {},
          askBefore: { push: true, publish: true, branch: false },
          answerAfter: null,
          lastUsed: {},
          modelOrder: [],
          menuModels: [],
          defaults: {},
          decider: { on: false, model: null, pauseOnUnknown: true, maxRunsPerDay: 20 },
        }
      }
      if (method === 'account.list') return []
      if (method === 'project.list') return [vecdo]
      if (method === 'workspace.list') return [openTask.workspace]
      if (method === 'chat.list') return [currentChat]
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
      )
        return []
      if (method === 'workspace.changes') return { files: [], from: null, to: null }
      if (method === 'workspace.behind') return null
      if (method === 'chat.read') {
        const readSeq = Math.min(Number(params.seq), currentChat.lastSeq)
        currentChat = { ...currentChat, readSeq }
        changeListener?.({ kind: 'chat', chat: currentChat })
        return currentChat
      }
      if (method === 'chat.unread') {
        currentChat = { ...currentChat, readSeq: currentChat.lastSeq - 1 }
        changeListener?.({ kind: 'chat', chat: currentChat })
        return currentChat
      }
      return {}
    },
  } as unknown as EngineClient

  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))

  act(() => {
    root.render(createElement(Shell, { client: fakeClient }))
  })
  await flush()

  // Open the task, then open its sidebar menu while lastSeq === 5.
  const openBtn = [...holder.querySelectorAll('button')].find((btn) => btn.textContent?.includes('Open Task'))
  await act(async () => openBtn?.click())
  await flush()

  const moreBtn = holder.querySelector<HTMLButtonElement>('button[aria-label="What to do with Open Task"]')
  await act(async () => moreBtn?.click())
  await flush()

  // While the row menu stays open with its snapshotted lastSeq=5, lastSeq advances to 6 (and is read in engine).
  currentChat = { ...currentChat, lastSeq: 6, readSeq: 6 }
  act(() => {
    changeListener?.({ kind: 'chat', chat: currentChat })
  })
  await flush()

  requests.length = 0
  const markUnreadItem = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((el) =>
    el.textContent?.includes('Mark as unread'),
  )
  expect(markUnreadItem).toBeTruthy()
  await act(async () => markUnreadItem?.click())
  await flush()

  // Mark as unread must stay unread and NOT immediately trigger chat.read!
  expect(requests.map((r) => r.method)).toEqual(['chat.unread'])
  expect(holder.querySelector<HTMLButtonElement>('button[aria-label="Show 1 unread tasks"]')).toBeTruthy()

  // Clicking Mark as read passes MAX_SAFE_INTEGER so the engine clamps to the true live lastSeq.
  requests.length = 0
  await act(async () =>
    holder.querySelector<HTMLButtonElement>('button[aria-label="What to do with Open Task"]')?.click(),
  )
  const markReadItem = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((el) =>
    el.textContent?.includes('Mark as read'),
  )
  await act(async () => markReadItem?.click())
  await flush()
  expect(requests).toContainEqual({
    method: 'chat.read',
    params: { id: openTask.chat.id, seq: Number.MAX_SAFE_INTEGER },
  })
})
