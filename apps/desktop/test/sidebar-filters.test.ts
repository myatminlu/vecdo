// @vitest-environment jsdom
import type { Account, Chat, Family, Project, Turn, Workspace } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test } from 'vitest'
import {
  DEFAULT_VIEW,
  filteredTasks,
  isDefaultView,
  keptView,
  type SidebarView,
  sidebarProjects,
  type Task,
  taskFiltersOf,
  taskGroups,
  unreadTasksOf,
  viewOf,
} from '../src/renderer/shell/plan.ts'
import { type EngineData, NO_DATA } from '../src/renderer/state/engine-state.ts'

// "Filter by account" and "Filter by model" in the menu of the sidebar's heading, beside "Filter by project": what they
// list, which tasks they leave, alone, together and with "Unread only", and what one does whose account or model is gone.

let Sidebar: typeof import('../src/renderer/shell/Sidebar.tsx').Sidebar
let sidebarStyles: Record<string, string>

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
  const [sidebar, styles] = await Promise.all([
    import('../src/renderer/shell/Sidebar.tsx'),
    import('../src/renderer/shell/Sidebar.module.css'),
  ])
  Sidebar = sidebar.Sidebar
  sidebarStyles = styles.default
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

const account = (label: string, family: Family, models: [id: string, name: string][]): Account => ({
  id: crypto.randomUUID(),
  family,
  label,
  home: null,
  kind: 'login',
  budget: null,
  spent: 0,
  keyHint: null,
  createdAt: 0,
  info: {
    signedIn: true,
    email: null,
    plan: null,
    models: models.map(([id, name], at) => ({ id, name, isDefault: at === 0, efforts: [], defaultEffort: null })),
    limits: [],
  },
  checkedAt: 0,
  removedAt: null,
})

/** A task whose newest turn ran on `by` with `model`, or that has no turn yet. Finished and not read unless `read`. */
function task(of: Project, title: string, by: Account | null, model: string | null, at: number, read = false): Task {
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
    createdAt: at,
    archivedAt: null,
  }
  const chatId = crypto.randomUUID()
  const lastTurn: Turn | null =
    by && model
      ? {
          id: crypto.randomUUID(),
          chatId,
          accountId: by.id,
          model,
          effort: null,
          text: title,
          about: null,
          status: 'finished',
          createdAt: at,
          endedAt: at,
          head: null,
          result: null,
          failure: null,
          byDecider: false,
        }
      : null
  const chat: Chat = {
    id: chatId,
    workspaceId: workspace.id,
    title,
    createdAt: at,
    lastTurn,
    lastSeq: lastTurn ? 5 : 0,
    readSeq: read || !lastTurn ? 5 : 2,
    status: lastTurn ? 'finished' : 'new',
    waitingFor: null,
    updatedAt: at,
    context: null,
    continues: null,
  }
  return { workspace, chat }
}

/** Two projects, three accounts of which one did nothing, and tasks of two accounts and three models. */
function fixture() {
  const vecdo = project('vecdo', 200)
  const mobile = project('mobile-app', 100)
  const claude: [string, string][] = [
    ['claude-fable-5-2', 'Fable 5.2'],
    ['claude-opus-5-5', 'Opus 5.5'],
  ]
  const work = account('Work', 'claude', claude)
  const personal = account('Personal', 'claude', claude)
  const team = account('Team', 'codex', [['gpt-5.3-codex', 'GPT-5.3 Codex']])
  const unused = account('Spare', 'antigravity', [['gemini-3.8-pro', 'Gemini 3.8 Pro']])
  const tasks = {
    workFable: task(vecdo, 'Typing lag', work, 'claude-fable-5-2', 190),
    workOpus: task(vecdo, 'Pause and resume', work, 'claude-opus-5-5', 180, true),
    teamCodex: task(vecdo, 'Decision card', team, 'gpt-5.3-codex', 170),
    noTurn: task(vecdo, 'Not started', null, null, 160),
    personalFable: task(mobile, 'OTP login', personal, 'claude-fable-5-2', 150, true),
    teamMobile: task(mobile, 'Font size', team, 'gpt-5.3-codex', 140, true),
  }
  return {
    ...{ vecdo, mobile, work, personal, team, unused, tasks },
    projects: [vecdo, mobile],
    accounts: [work, personal, team, unused],
    all: Object.values(tasks),
  }
}

const titles = (tasks: readonly Task[]) => tasks.map(({ chat }) => chat.title)

test('a view kept before the tasks could be filtered by account and model still loads', () => {
  // As it was kept before: no `account` and no `model`.
  const old = { group: 'date', sort: 'name', reversed: true, manual: ['a'], project: 'p', unreadOnly: true }
  expect(keptView(old)).toEqual({ ...old, account: null, model: null })
  expect(keptView(JSON.parse(JSON.stringify(DEFAULT_VIEW)))).toEqual(DEFAULT_VIEW)
  expect(DEFAULT_VIEW).toMatchObject({ account: null, model: null })
  // What is kept now comes back, and anything that is not an id is no filter.
  expect(keptView({ account: 'a1', model: 'claude-opus-5-5' })).toEqual({
    ...DEFAULT_VIEW,
    account: 'a1',
    model: 'claude-opus-5-5',
  })
  expect(keptView({ account: 3, model: { id: 'x' } })).toEqual(DEFAULT_VIEW)
  expect(keptView({ account: null, model: ['claude-opus-5-5'] })).toEqual(DEFAULT_VIEW)
  // Reset to defaults is there for a filter by account or by model.
  expect(isDefaultView({ ...DEFAULT_VIEW, account: 'a1' })).toBe(false)
  expect(isDefaultView({ ...DEFAULT_VIEW, model: 'claude-opus-5-5' })).toBe(false)
})

test('the menu offers the accounts and the models that the listed tasks used, named as the app names them', () => {
  const { all, accounts, work, personal, team, tasks, vecdo } = fixture()
  const filters = taskFiltersOf(all, accounts)
  // Not the account that did nothing, and in the order the accounts were added.
  expect(filters.accounts).toEqual([work, personal, team])
  // By the name its account lists, like the composer, in the order of the accounts and of their lists.
  expect(filters.models).toEqual([
    { id: 'claude-fable-5-2', name: 'Fable 5.2' },
    { id: 'claude-opus-5-5', name: 'Opus 5.5' },
    { id: 'gpt-5.3-codex', name: 'GPT-5.3 Codex' },
  ])
  // A task without a turn names nothing.
  expect(taskFiltersOf([tasks.noTurn], accounts)).toEqual({ accounts: [], models: [] })
  // An account that was removed is not among the accounts of the window, so it is not offered; a model that no account
  // lists any more keeps the name the CLI ran it by, after the others.
  const old = task(vecdo, 'Old model', work, 'claude-opus-4', 100)
  const removed = taskFiltersOf(
    [...all, old],
    accounts.filter(({ id }) => id !== team.id),
  )
  expect(removed.accounts).toEqual([work, personal])
  expect(removed.models.map(({ name }) => name)).toEqual(['Fable 5.2', 'Opus 5.5', 'claude-opus-4', 'gpt-5.3-codex'])
})

test('each filter alone, both together, and a task without a turn', () => {
  const { all, work, personal, team, tasks } = fixture()
  const by = (view: Partial<SidebarView>) => titles(filteredTasks(all, { ...DEFAULT_VIEW, ...view }))
  // Nothing set: the same list, so nothing is drawn again for it.
  expect(filteredTasks(all, DEFAULT_VIEW)).toBe(all)
  expect(by({ account: work.id })).toEqual(['Typing lag', 'Pause and resume'])
  expect(by({ account: team.id })).toEqual(['Decision card', 'Font size'])
  expect(by({ model: 'claude-fable-5-2' })).toEqual(['Typing lag', 'OTP login'])
  expect(by({ account: personal.id, model: 'claude-fable-5-2' })).toEqual(['OTP login'])
  expect(by({ account: work.id, model: 'claude-opus-5-5' })).toEqual(['Pause and resume'])
  // An account and a model that no task has together.
  expect(by({ account: team.id, model: 'claude-opus-5-5' })).toEqual([])
  // A task that has no turn yet matches no account and no model.
  for (const view of [
    { account: work.id },
    { model: 'claude-fable-5-2' },
    { account: team.id, model: 'gpt-5.3-codex' },
  ])
    expect(by(view)).not.toContain(tasks.noTurn.chat.title)
  expect(by({})).toContain('Not started')
})

test('the filters work with the project and with Unread only, in every grouping', () => {
  const { all, projects, vecdo, mobile, work, team } = fixture()
  const listed = (view: SidebarView) => {
    const left = filteredTasks(all, view)
    return {
      projects: sidebarProjects(projects, left, view).map(({ project, tasks }) => [project.name, ...titles(tasks)]),
      flat: taskGroups(left, { ...view, group: 'none' }).flatMap(({ tasks }) => titles(tasks)),
      unread: titles(unreadTasksOf(left, null, view.project, view)),
    }
  }
  // By account: a project that has none of its tasks is left out.
  expect(listed({ ...DEFAULT_VIEW, account: work.id })).toEqual({
    projects: [['vecdo', 'Typing lag', 'Pause and resume']],
    flat: ['Typing lag', 'Pause and resume'],
    unread: ['Typing lag'],
  })
  // By model, in both projects.
  expect(listed({ ...DEFAULT_VIEW, model: 'gpt-5.3-codex' })).toEqual({
    projects: [
      ['vecdo', 'Decision card'],
      ['mobile-app', 'Font size'],
    ],
    flat: ['Decision card', 'Font size'],
    unread: ['Decision card'],
  })
  // With a project: only what matches all three.
  expect(listed({ ...DEFAULT_VIEW, project: mobile.id, account: team.id, model: 'gpt-5.3-codex' })).toEqual({
    projects: [['mobile-app', 'Font size']],
    flat: ['Font size'],
    unread: [],
  })
  expect(listed({ ...DEFAULT_VIEW, project: mobile.id, account: work.id })).toEqual({
    projects: [],
    flat: [],
    unread: [],
  })
  // Without a filter by account or model every project stays, also one without tasks.
  const empty = project('empty', 50)
  expect(sidebarProjects([...projects, empty], all, DEFAULT_VIEW).map(({ project }) => project.name)).toEqual([
    'vecdo',
    'mobile-app',
    'empty',
  ])
  expect(listed({ ...DEFAULT_VIEW, project: vecdo.id }).unread).toEqual(['Typing lag', 'Decision card'])
})

test('an account or a model that no task has any more filters nothing', () => {
  const { all, projects, accounts, work, team } = fixture()
  const filters = taskFiltersOf(all, accounts)
  const set = { ...DEFAULT_VIEW, account: work.id, model: 'claude-opus-5-5' }
  expect(viewOf(set, projects, filters)).toBe(set)
  // The account was removed, or its tasks were archived: all tasks are listed again, and the menu says "All".
  const gone = { ...DEFAULT_VIEW, account: 'removed', model: 'claude-opus-4', unreadOnly: true }
  const shown = viewOf(gone, projects, filters)
  expect(shown).toEqual({ ...DEFAULT_VIEW, unreadOnly: true })
  expect(filteredTasks(all, shown)).toBe(all)
  // Only the one that is gone: the other one still filters.
  expect(viewOf({ ...DEFAULT_VIEW, account: team.id, model: 'claude-opus-4' }, projects, filters)).toEqual({
    ...DEFAULT_VIEW,
    account: team.id,
  })
  // The last task of an account took a turn on another one.
  const moved = all.filter(({ chat }) => chat.lastTurn?.accountId !== work.id)
  expect(viewOf(set, projects, taskFiltersOf(moved, accounts))).toEqual(DEFAULT_VIEW)
  // A project that is gone, as before.
  expect(viewOf({ ...set, project: 'gone' }, projects, filters)).toEqual(set)
})

const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 10))))

function engineData(projects: Project[], accounts: Account[], tasks: Task[]): EngineData {
  return {
    ...NO_DATA,
    loaded: true,
    projects,
    accounts,
    allAccounts: accounts,
    workspaces: tasks.map(({ workspace }) => workspace),
    chats: tasks.map(({ chat }) => chat),
  }
}

/** The sidebar on the screen, with what a test does with it. */
async function drawn(projects: Project[], accounts: Account[], tasks: Task[]) {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  act(() => {
    root.render(
      createElement(Sidebar, {
        data: { ...engineData(projects, accounts, tasks), bot: null },
        tasks,
        route: { kind: 'new', projectId: null },
        macOS: true,
        onMarkAllRead: () => {},
        onRoute: () => {},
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
  const items = () => [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
  const click = (button: HTMLElement | null | undefined) => {
    if (!button) throw new Error('Nothing to click')
    return act(async () => button.click())
  }
  const openMenu = () => click(holder.querySelector<HTMLButtonElement>('button[aria-label="Group, sort and filter"]'))
  return {
    holder,
    click,
    openMenu,
    /** The row of the menu of the heading that starts with `name`, like "Filter by account". */
    row: (name: string) => items().find((item) => item.textContent?.startsWith(name)),
    /** The names of the rows of the menu beside it. */
    choices: () => {
      const side = [...document.body.querySelectorAll('[role="menu"]')].at(-1)
      return [...(side?.querySelectorAll('[role="menuitem"]') ?? [])].map((item) => item.textContent)
    },
    /** Opens the menu of the heading and the one beside the row `name`, and picks the row that says `choice` there. */
    pick: async (name: string, choice: string) => {
      await openMenu()
      await click(items().find((item) => item.textContent?.startsWith(name)))
      await click(items().find((item) => item.textContent === choice))
    },
    /** The tasks that the list shows, by their titles, from the top. */
    shown: () => [...holder.querySelectorAll(`.${sidebarStyles.taskTitle}`)].map((title) => title.textContent),
    /** The filters under the heading, each with the button that shows all again. */
    chips: () => [...holder.querySelectorAll<HTMLButtonElement>(`.${sidebarStyles.taskFilters} button`)],
    kept: () => keptView(JSON.parse(localStorage.getItem('vecdo.sidebar.view') ?? 'null')),
  }
}

test('the menu of the heading has three rows that filter, each with what is chosen, and they work together', async () => {
  const { projects, accounts, all, work, team } = fixture()
  const sidebar = await drawn(projects, accounts, all)
  expect(sidebar.shown()).toHaveLength(all.length)
  expect(sidebar.chips()).toEqual([])

  await sidebar.openMenu()
  expect(sidebar.row('Filter by project')?.textContent).toBe('Filter by projectAll')
  expect(sidebar.row('Filter by account')?.textContent).toBe('Filter by accountAll')
  expect(sidebar.row('Filter by model')?.textContent).toBe('Filter by modelAll')
  expect(sidebar.row('Reset to defaults')?.disabled).toBe(true)

  // The accounts that the listed tasks used, each with its letter tile and its agent, after "All accounts".
  await sidebar.click(sidebar.row('Filter by account'))
  expect(sidebar.choices()).toEqual(['All accounts', 'WWorkClaude', 'PPersonalClaude', 'TTeamCodex'])
  expect(document.body.querySelector('input[placeholder="Search accounts"]')).toBeTruthy()
  await sidebar.click(sidebar.row('WWorkClaude'))
  expect(sidebar.shown()).toEqual(['Typing lag', 'Pause and resume'])
  expect(sidebar.holder.textContent).not.toContain('mobile-app')
  expect(sidebar.kept().account).toBe(work.id)
  expect(sidebar.chips().map((chip) => chip.textContent)).toEqual(['Work'])

  // The models that the listed tasks used, by their names, and what is chosen in the row of the account.
  await sidebar.openMenu()
  expect(sidebar.row('Filter by account')?.textContent).toBe('Filter by accountWork')
  expect(sidebar.row('Reset to defaults')?.disabled).toBe(false)
  await sidebar.click(sidebar.row('Filter by model'))
  expect(sidebar.choices()).toEqual(['All models', 'Fable 5.2', 'Opus 5.5', 'GPT-5.3 Codex'])
  expect(document.body.querySelector('input[placeholder="Search models"]')).toBeTruthy()
  await sidebar.click(sidebar.row('Opus 5.5'))
  expect(sidebar.shown()).toEqual(['Pause and resume'])
  expect(sidebar.kept()).toMatchObject({ account: work.id, model: 'claude-opus-5-5' })
  expect(sidebar.chips().map((chip) => chip.textContent)).toEqual(['Work', 'Opus 5.5'])

  // An account and a model that no task has together: nothing is listed, and both say so and show all again.
  await sidebar.pick('Filter by account', 'TTeamCodex')
  expect(sidebar.shown()).toEqual([])
  expect(sidebar.holder.textContent).toContain('No tasks match these filters')
  expect(sidebar.chips().map((chip) => chip.textContent)).toEqual(['Team', 'Opus 5.5'])
  await sidebar.openMenu()
  expect(sidebar.row('Filter by account')?.textContent).toBe('Filter by accountTeam')
  expect(sidebar.row('Filter by model')?.textContent).toBe('Filter by modelOpus 5.5')
  await sidebar.click(sidebar.row('Filter by model'))
  await sidebar.click(sidebar.row('All models'))
  expect(sidebar.shown()).toEqual(['Decision card', 'Font size'])
  expect(sidebar.kept()).toMatchObject({ account: team.id, model: null })

  // With "Unread only": only the unread task of that account, and the count of the pill is of what is filtered.
  const pill = sidebar.holder.querySelector<HTMLButtonElement>('button[aria-label="Show 1 unread tasks"]')
  expect(pill?.textContent).toContain('Unread 1')
  await sidebar.click(pill)
  expect(sidebar.shown()).toEqual(['Decision card'])
  await sidebar.click(
    [...sidebar.holder.querySelectorAll('button')].find((button) => button.textContent === 'Show all'),
  )

  // With a project too, also when the tasks are not under their projects.
  await sidebar.pick('Filter by project', 'mobile-app')
  expect(sidebar.shown()).toEqual(['Font size'])
  await sidebar.pick('Group by', 'None')
  expect(sidebar.shown()).toEqual(['Font size'])
  await sidebar.pick('Filter by account', 'WWorkClaude')
  expect(sidebar.shown()).toEqual([])
  expect(sidebar.holder.textContent).toContain('No tasks match these filters')

  // The button of a filter under the heading shows all again, and Reset to defaults takes every filter away.
  await sidebar.click(sidebar.chips()[0])
  expect(sidebar.chips()).toEqual([])
  expect(sidebar.shown()).toEqual(['OTP login', 'Font size'])
  await sidebar.pick('Filter by model', 'Fable 5.2')
  expect(sidebar.shown()).toEqual(['OTP login'])
  await sidebar.openMenu()
  await sidebar.click(sidebar.row('Reset to defaults'))
  expect(sidebar.kept()).toEqual(DEFAULT_VIEW)
  expect(sidebar.shown()).toHaveLength(all.length)
})

test('a filter kept for an account and a model that are gone hides nothing, and the menu says All', async () => {
  const { projects, accounts, all } = fixture()
  localStorage.setItem(
    'vecdo.sidebar.view',
    JSON.stringify({ ...DEFAULT_VIEW, account: crypto.randomUUID(), model: 'claude-opus-4' }),
  )
  const sidebar = await drawn(projects, accounts, all)
  expect(sidebar.shown()).toHaveLength(all.length)
  expect(sidebar.chips()).toEqual([])
  expect(sidebar.holder.textContent).not.toContain('No tasks match')
  await sidebar.openMenu()
  expect(sidebar.row('Filter by account')?.textContent).toBe('Filter by accountAll')
  expect(sidebar.row('Filter by model')?.textContent).toBe('Filter by modelAll')
})

test('a view kept before the filters by account and model draws the sidebar as it was', async () => {
  const { projects, accounts, all, mobile } = fixture()
  localStorage.setItem(
    'vecdo.sidebar.view',
    JSON.stringify({ group: 'none', sort: 'name', reversed: false, manual: [], project: mobile.id, unreadOnly: false }),
  )
  const sidebar = await drawn(projects, accounts, all)
  expect(sidebar.shown()).toEqual(['Font size', 'OTP login'])
  expect(sidebar.chips()).toEqual([])
})
