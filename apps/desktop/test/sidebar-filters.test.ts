// @vitest-environment jsdom
import type { Account, Chat, Family, Project, Turn, Workspace } from '@vecdo/protocol'
import { act, type Context, createElement, type ReactNode, useContext } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import {
  DEFAULT_VIEW,
  filteredOut,
  filteredTasks,
  isDefaultView,
  isFiltered,
  keptView,
  type Route,
  type SidebarView,
  sidebarProjects,
  type Task,
  taskFiltersOf,
  taskGroups,
  unreadTasksOf,
  viewOf,
} from '../src/renderer/shell/plan.ts'
import { type EngineData, NO_DATA } from '../src/renderer/state/engine-state.ts'
import { asking } from './states.ts'

// "Filter by project", "Filter by account" and "Filter by model" in the menu of the sidebar's heading, of which several
// things can be chosen each: what they list, which tasks they leave, alone, together and with "Unread only", what says
// that tasks are filtered out, and what one does whose project, account or model is gone. And the filter that shows the
// tasks that the user hid, which is there only while some are, with the way to all that is hidden and archived.

let Sidebar: typeof import('../src/renderer/shell/Sidebar.tsx').Sidebar
let sidebarStyles: Record<string, string>
let filterStyles: Record<string, string>
let menuStyles: Record<string, string>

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
  const [sidebar, styles, filter, menu] = await Promise.all([
    import('../src/renderer/shell/Sidebar.tsx'),
    import('../src/renderer/shell/Sidebar.module.css'),
    import('../src/renderer/parts/Filter.module.css'),
    import('../src/renderer/parts/Menu.module.css'),
  ])
  Sidebar = sidebar.Sidebar
  sidebarStyles = styles.default
  filterStyles = filter.default
  menuStyles = menu.default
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

test('a view kept before several things of each kind could be chosen still filters by the one that was', () => {
  // As it was kept until 2026-12-30: one id of each kind, or none.
  const old = { group: 'date', sort: 'name', reversed: true, manual: ['a'], unreadOnly: true }
  expect(keptView({ ...old, project: 'p', account: 'a1', model: 'claude-opus-5-5' })).toEqual({
    ...old,
    ...{ projects: ['p'], accounts: ['a1'], models: ['claude-opus-5-5'], visibility: [] },
  })
  expect(keptView({ ...old, project: null, account: null, model: null })).toEqual({
    ...old,
    ...{ projects: [], accounts: [], models: [], visibility: [] },
  })
  // Before that there was no account and no model at all.
  const none = { accounts: [], models: [], visibility: [] }
  expect(keptView({ ...old, project: 'p' })).toEqual({ ...old, ...none, projects: ['p'] })
})

test('what is chosen now comes back from the window, and what is not an id is no filter', () => {
  expect(keptView(JSON.parse(JSON.stringify(DEFAULT_VIEW)))).toEqual(DEFAULT_VIEW)
  expect(DEFAULT_VIEW).toMatchObject({ projects: [], accounts: [], models: [], visibility: [] })
  const chosen = { ...DEFAULT_VIEW, projects: ['p1', 'p2'], accounts: ['a1'], models: ['claude-opus-5-5', 'gpt-5.3'] }
  expect(keptView(JSON.parse(JSON.stringify(chosen)))).toEqual(chosen)
  expect(keptView({ projects: 3, accounts: [{ id: 'x' }, 'a1', '', null, 'a1'], models: { id: 'x' } })).toEqual({
    ...DEFAULT_VIEW,
    accounts: ['a1'],
  })
  // What was taken away stays away, whatever an old version left beside it.
  expect(keptView({ projects: [], project: 'p' })).toEqual(DEFAULT_VIEW)
  // Reset to defaults is there for a filter of each kind.
  const each = [{ projects: ['p1'] }, { accounts: ['a1'] }, { models: ['claude-opus-5-5'] }, { visibility: ['hidden'] }]
  for (const one of each) {
    expect(isDefaultView({ ...DEFAULT_VIEW, ...one })).toBe(false)
    expect(isFiltered({ ...DEFAULT_VIEW, ...one })).toBe(true)
  }
  const onlyUnread: SidebarView = { ...DEFAULT_VIEW, unreadOnly: true }
  expect(isFiltered(onlyUnread)).toBe(false)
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

test('what is chosen of one kind is "or", and the kinds together are "and"', () => {
  const { all, work, personal, team, tasks } = fixture()
  const by = (view: Partial<SidebarView>) => titles(filteredTasks(all, { ...DEFAULT_VIEW, ...view }))
  // Nothing set: the same list, so nothing is drawn again for it.
  expect(filteredTasks(all, DEFAULT_VIEW)).toBe(all)
  expect(by({ accounts: [work.id] })).toEqual(['Typing lag', 'Pause and resume'])
  expect(by({ models: ['claude-fable-5-2'] })).toEqual(['Typing lag', 'OTP login'])
  // Two of one kind: what ran on either, in the order of the list and not of the choice.
  expect(by({ accounts: [team.id, work.id] })).toEqual(['Typing lag', 'Pause and resume', 'Decision card', 'Font size'])
  expect(by({ models: ['gpt-5.3-codex', 'claude-opus-5-5'] })).toEqual([
    'Pause and resume',
    'Decision card',
    'Font size',
  ])
  // Of both kinds: one of these accounts and one of these models.
  expect(by({ accounts: [personal.id], models: ['claude-fable-5-2'] })).toEqual(['OTP login'])
  expect(by({ accounts: [work.id, team.id], models: ['claude-fable-5-2', 'gpt-5.3-codex'] })).toEqual([
    'Typing lag',
    'Decision card',
    'Font size',
  ])
  // An account and a model that no task has together.
  expect(by({ accounts: [team.id], models: ['claude-opus-5-5'] })).toEqual([])
  // A task that has no turn yet matches no account and no model.
  for (const view of [
    { accounts: [work.id, personal.id, team.id] },
    { models: ['claude-fable-5-2'] },
    { accounts: [team.id], models: ['gpt-5.3-codex'] },
  ])
    expect(by(view)).not.toContain(tasks.noTurn.chat.title)
  expect(by({})).toContain('Not started')
})

test('the filters work with the projects and with Unread only, in every grouping', () => {
  const { all, projects, vecdo, mobile, work, personal, team } = fixture()
  const empty = project('empty', 50)
  const listed = (view: SidebarView) => {
    const left = filteredTasks(all, view)
    return {
      projects: sidebarProjects([...projects, empty], left, view).map(({ project, tasks }) => [
        project.name,
        ...titles(tasks),
      ]),
      flat: taskGroups(left, { ...view, group: 'none' }).flatMap(({ tasks }) => titles(tasks)),
      unread: titles(unreadTasksOf(left, [], view.projects, view)),
    }
  }
  // By account: a project that has none of its tasks is left out.
  expect(listed({ ...DEFAULT_VIEW, accounts: [work.id] })).toEqual({
    projects: [['vecdo', 'Typing lag', 'Pause and resume']],
    flat: ['Typing lag', 'Pause and resume'],
    unread: ['Typing lag'],
  })
  // By two accounts, in both projects.
  expect(listed({ ...DEFAULT_VIEW, accounts: [work.id, personal.id] })).toEqual({
    projects: [
      ['vecdo', 'Typing lag', 'Pause and resume'],
      ['mobile-app', 'OTP login'],
    ],
    flat: ['Typing lag', 'Pause and resume', 'OTP login'],
    unread: ['Typing lag'],
  })
  // Two projects and two accounts at once, as the owner asked for: in one of these projects, on one of these accounts.
  expect(listed({ ...DEFAULT_VIEW, projects: [mobile.id, empty.id], accounts: [team.id, work.id] })).toEqual({
    projects: [['mobile-app', 'Font size']],
    flat: ['Font size'],
    unread: [],
  })
  expect(listed({ ...DEFAULT_VIEW, projects: [mobile.id], accounts: [work.id] })).toEqual({
    projects: [],
    flat: [],
    unread: [],
  })
  // Without a filter by account or model every project stays, also one without tasks, and so does each that is chosen.
  expect(listed(DEFAULT_VIEW).projects.map(([name]) => name)).toEqual(['vecdo', 'mobile-app', 'empty'])
  expect(listed({ ...DEFAULT_VIEW, projects: [empty.id, vecdo.id] })).toMatchObject({
    projects: [['vecdo', 'Typing lag', 'Pause and resume', 'Decision card', 'Not started'], ['empty']],
    unread: ['Typing lag', 'Decision card'],
  })
})

test('a project, an account or a model that is gone filters nothing', () => {
  const { all, projects, accounts, vecdo, work, team } = fixture()
  const filters = taskFiltersOf(all, accounts)
  const set = { ...DEFAULT_VIEW, projects: [vecdo.id], accounts: [work.id, team.id], models: ['claude-opus-5-5'] }
  expect(viewOf(set, projects, filters)).toBe(set)
  // The accounts were removed, or their tasks were archived: all tasks are listed again, and the menu says "All".
  const gone = { ...DEFAULT_VIEW, projects: ['p'], accounts: ['a', 'b'], models: ['claude-opus-4'], unreadOnly: true }
  const shown = viewOf(gone, projects, filters)
  expect(shown).toEqual({ ...DEFAULT_VIEW, unreadOnly: true })
  expect(filteredTasks(all, shown)).toBe(all)
  // Only those that are gone: the others still filter.
  expect(viewOf({ ...set, accounts: ['removed', team.id], models: ['claude-opus-4'] }, projects, filters)).toEqual({
    ...set,
    ...{ accounts: [team.id], models: [] },
  })
  // The last task of an account took a turn on another one.
  const moved = all.filter(({ chat }) => chat.lastTurn?.accountId !== work.id)
  expect(viewOf({ ...DEFAULT_VIEW, accounts: [work.id] }, projects, taskFiltersOf(moved, accounts))).toEqual(
    DEFAULT_VIEW,
  )
  expect(viewOf({ ...set, projects: ['gone', vecdo.id] }, projects, filters)).toEqual(set)
})

test('a task whose main chat is in a project that is filtered out stands by itself, and is never lost', () => {
  const { projects, vecdo, mobile, tasks } = fixture()
  // "Font size" of mobile-app was split off by "Typing lag" of vecdo, and sits under it.
  const split = {
    ...tasks.teamMobile,
    workspace: { ...tasks.teamMobile.workspace, leadChatId: tasks.workFable.chat.id },
  }
  const all = [tasks.workFable, tasks.personalFable, split]
  const chats = all.map(({ chat }) => chat)
  const rows = (view: Partial<SidebarView>) =>
    sidebarProjects(projects, all, { ...DEFAULT_VIEW, ...view }, chats).map(({ project, tasks, members }) => [
      project.name,
      titles(tasks),
      titles([...members.values()].flat().map(({ task }) => task)),
    ])
  expect(rows({})).toEqual([
    ['vecdo', ['Typing lag'], ['Font size']],
    ['mobile-app', ['OTP login'], []],
  ])
  expect(rows({ projects: [vecdo.id] })).toEqual([['vecdo', ['Typing lag'], ['Font size']]])
  expect(rows({ projects: [mobile.id] })).toEqual([['mobile-app', ['OTP login', 'Font size'], []]])
  expect(rows({ projects: [mobile.id, vecdo.id] })).toEqual(rows({}))
})

test('the tasks that a list leaves out are counted, but not one that waits for the user', () => {
  const { all, tasks } = fixture()
  const asks: Task = {
    ...tasks.personalFable,
    chat: { ...tasks.personalFable.chat, status: 'waiting' },
  }
  const mine = all.map((task) => (task === tasks.personalFable ? asks : task))
  expect(filteredOut(mine, mine).size).toBe(0)
  const out = filteredOut(mine, [tasks.workFable, tasks.workOpus, tasks.teamCodex])
  // The one that asks is in the Decision Box, whatever is filtered.
  expect([...out]).toEqual([tasks.noTurn, tasks.teamMobile].map(({ workspace }) => workspace.id))
})

test('a task whose last answer asks something is in the Decision Box, so a list by status leaves nothing out', () => {
  const { all, tasks } = fixture()
  const asks: Task = {
    ...tasks.personalFable,
    chat: { ...tasks.personalFable.chat, status: 'finished', state: asking('Which runner?') },
  }
  const mine = all.map((task) => (task === tasks.personalFable ? asks : task))
  const groups = taskGroups(mine, { ...DEFAULT_VIEW, group: 'status' })
  const listed = groups.flatMap((group) => group.tasks)
  expect(listed).toHaveLength(mine.length - 1)
  expect(listed).not.toContain(asks)
  expect(filteredOut(mine, listed).size).toBe(0)
})

/** What stands under the list, like the row of Pause all, and reads which tasks the list does not show. */
function Under({
  context,
  hand,
}: {
  context: Context<ReadonlySet<string>>
  hand: (notListed: ReadonlySet<string>) => void
}) {
  hand(useContext(context))
  return null
}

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

/** The sidebar on the screen, with what a test does with it. `pause`: what stands under its list. */
async function drawn(projects: Project[], accounts: Account[], tasks: Task[], pause: ReactNode = null) {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  const read: (readonly Task[])[] = []
  const went: Route[] = []
  const select = vi.fn()
  unmounts.push(() => act(() => root.unmount()))
  act(() => {
    root.render(
      createElement(Sidebar, {
        data: { ...engineData(projects, accounts, tasks), bot: null },
        tasks,
        route: { kind: 'new', projectId: null },
        macOS: true,
        pause,
        onMarkAllRead: (tasks: readonly Task[]) => void read.push(tasks),
        onRoute: (to: Route) => void went.push(to),
        onOpenBeside: () => {},
        onSelect: select,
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
  const items = () => [...document.body.querySelectorAll<HTMLButtonElement>('[role="menu"] [role^="menuitem"]')]
  const buttons = () => [...holder.querySelectorAll<HTMLButtonElement>('button')]
  const button = (words: string) => buttons().find((one) => one.textContent === words)
  const click = (button: HTMLElement | null | undefined) => {
    if (!button) throw new Error('Nothing to click')
    return act(async () => button.click())
  }
  const menus = () => document.body.querySelectorAll('[role="menu"]').length
  const heading = () => holder.querySelector<HTMLButtonElement>('button[aria-label="Group, sort and filter"]')
  const sidebar = {
    ...{ holder, click, button, menus, heading, read, went, select },
    openMenu: () => click(heading()),
    /** Closes every menu, like a click beside it. */
    close: () => act(async () => void document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))),
    /** The row of the menu of the heading that starts with `name`, like "Filter by account". */
    row: (name: string) => items().find((item) => item.textContent?.startsWith(name)),
    /** The rows of the list that is open last, those that are chosen with a tick. */
    choices: () => {
      const rows = [...document.body.querySelectorAll('[role="menu"]')].at(-1)?.querySelectorAll('[role^="menuitem"]')
      return [...(rows ?? [])].map(
        (row) => `${row.getAttribute('aria-checked') === 'true' ? '✓ ' : ''}${row.textContent}`,
      )
    },
    /** Opens the list beside the row `name` of the menu of the heading and presses each of `choices` in it. */
    pick: async (name: string, ...choices: string[]) => {
      if (menus() === 0) await sidebar.openMenu()
      await click(sidebar.row(name))
      for (const choice of choices) await click(items().find((item) => item.textContent === choice))
      await sidebar.close()
    },
    /** The rows that look chosen now, like the one whose list is open. */
    lit: () => items().flatMap((row) => (row.classList.contains(`${menuStyles.highlighted}`) ? [row.textContent] : [])),
    /** The tasks that the list shows, by their titles, from the top. */
    shown: () => [...holder.querySelectorAll(`.${sidebarStyles.taskTitle}`)].map((title) => title.textContent),
    /** What stands under the heading while the list is filtered: a chip for each kind, and "Clear" after several. */
    chips: () =>
      [...holder.querySelectorAll(`.${filterStyles.filter}, .${filterStyles.chips} > button`)].map(
        ({ textContent }) => textContent,
      ),
    /** What the Decision Box above the list has, and the number beside its name. */
    box: () => {
      const box = holder.querySelector('section[aria-label="Decision Box"]')
      return {
        count: box?.querySelector('[class*="boxCount"]')?.textContent,
        tasks: [...(box?.querySelectorAll(`.${sidebarStyles.boxTask}`) ?? [])].map(({ textContent }) => textContent),
      }
    },
    /** The button at the end of a chip that shows all of its kind again. */
    showAll: (many: string) => holder.querySelector<HTMLButtonElement>(`button[aria-label="Show all ${many} again"]`),
    /** What stands at the end of the list while something is not shown. */
    out: () => holder.querySelector(`.${filterStyles.out}`)?.textContent ?? null,
    kept: () => keptView(JSON.parse(localStorage.getItem('vecdo.sidebar.view') ?? 'null')),
  }
  return sidebar
}

test('several projects and several accounts are chosen one after the other, and the menu stays open', async () => {
  const { projects, accounts, all, vecdo, mobile, work, personal } = fixture()
  const sidebar = await drawn(projects, accounts, all)
  expect(sidebar.shown()).toHaveLength(all.length)
  // Nothing is filtered: nothing takes room for it.
  expect([sidebar.chips(), sidebar.out()]).toEqual([[], null])

  await sidebar.openMenu()
  expect(sidebar.row('Filter by project')?.textContent).toBe('Filter by projectAll')
  expect(sidebar.row('Filter by account')?.textContent).toBe('Filter by accountAll')
  expect(sidebar.row('Filter by model')?.textContent).toBe('Filter by modelAll')
  expect(sidebar.row('Reset to defaults')?.disabled).toBe(true)

  // The accounts that the listed tasks used, each with its letter tile and its agent, after "All accounts".
  await sidebar.click(sidebar.row('Filter by account'))
  expect(sidebar.choices()).toEqual(['✓ All accounts', 'WWorkClaude', 'PPersonalClaude', 'TTeamCodex'])
  expect(document.body.querySelector('input[placeholder="Search accounts"]')).toBeTruthy()
  await sidebar.click(sidebar.row('WWorkClaude'))
  // The list changes behind the menu at once, and the menu is still there for the next one.
  expect(sidebar.shown()).toEqual(['Typing lag', 'Pause and resume'])
  expect(sidebar.choices()).toEqual(['All accounts', '✓ WWorkClaude', 'PPersonalClaude', 'TTeamCodex'])
  await sidebar.click(sidebar.row('PPersonalClaude'))
  expect(sidebar.choices()).toEqual(['All accounts', '✓ WWorkClaude', '✓ PPersonalClaude', 'TTeamCodex'])
  expect(sidebar.shown()).toEqual(['Typing lag', 'Pause and resume', 'OTP login'])
  expect(sidebar.row('Filter by account')?.textContent).toBe('Filter by account2 of 3')
  expect(sidebar.row('Filter by account')?.title).toBe('Work and Personal')
  expect(sidebar.row('Reset to defaults')?.disabled).toBe(false)

  // Then two projects, from the same open menu.
  await sidebar.click(sidebar.row('Filter by project'))
  expect(sidebar.lit()).toEqual(['Filter by projectAll'])
  expect(sidebar.choices()).toEqual(['✓ All projects', 'vecdo', 'mobile-app'])
  await sidebar.click(sidebar.row('mobile-app'))
  expect(sidebar.shown()).toEqual(['OTP login'])
  await sidebar.click(sidebar.row('vecdo'))
  expect(sidebar.shown()).toEqual(['Typing lag', 'Pause and resume', 'OTP login'])
  await sidebar.close()
  expect(sidebar.menus()).toBe(0)
  expect(sidebar.kept()).toMatchObject({ projects: [mobile.id, vecdo.id], accounts: [work.id, personal.id] })

  // Under the heading a chip for each kind says the first and how many more, and by name to those who cannot see it.
  expect(sidebar.chips()).toEqual(['mobile-app+1', 'Work+1', 'Clear'])
  expect(sidebar.holder.querySelector('[aria-label="Filter by account: Work and Personal"]')).toBeTruthy()

  // A second press takes one away again, and × all of its kind.
  await sidebar.pick('Filter by account', 'PPersonalClaude')
  expect(sidebar.chips()).toEqual(['mobile-app+1', 'Work', 'Clear'])
  expect(sidebar.shown()).toEqual(['Typing lag', 'Pause and resume'])
  await sidebar.click(sidebar.showAll('projects'))
  expect(sidebar.chips()).toEqual(['Work'])
  // One press shows everything again.
  await sidebar.pick('Filter by model', 'Opus 5.5')
  expect(sidebar.shown()).toEqual(['Pause and resume'])
  await sidebar.click(sidebar.button('Clear'))
  expect(sidebar.shown()).toHaveLength(all.length)
  expect(sidebar.kept()).toEqual(DEFAULT_VIEW)
})

test('a chip opens the same list, and stays while the user takes the last tick away to set another', async () => {
  const { projects, accounts, all } = fixture()
  const sidebar = await drawn(projects, accounts, all)
  await sidebar.pick('Filter by model', 'Fable 5.2')
  const chip = () => sidebar.holder.querySelector<HTMLButtonElement>('[aria-label^="Filter by model: "]')
  chip()?.focus()
  await sidebar.click(chip())
  expect(sidebar.choices()).toEqual(['All models', '✓ Fable 5.2', 'Opus 5.5', 'GPT-5.3 Codex'])
  await sidebar.click(sidebar.row('Fable 5.2'))
  expect(sidebar.chips()).toEqual(['All models'])
  expect(sidebar.shown()).toHaveLength(all.length)
  await sidebar.click(sidebar.row('GPT-5.3 Codex'))
  expect(sidebar.shown()).toEqual(['Decision card', 'Font size'])
  // Escape closes it, and the keys are where they were before.
  await act(async () => {
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  expect(sidebar.menus()).toBe(0)
  expect(document.activeElement).toBe(chip())
  // Without a tick it goes when its list closes.
  await sidebar.click(chip())
  await sidebar.click(sidebar.row('All models'))
  expect(sidebar.chips()).toEqual(['All models'])
  await sidebar.close()
  expect(sidebar.chips()).toEqual([])
})

test('nothing seems lost: how many are filtered out stands at the end, also when nothing is left', async () => {
  const { projects, accounts, all, work } = fixture()
  const sidebar = await drawn(projects, accounts, all)
  await sidebar.pick('Filter by account', 'WWorkClaude')
  expect(sidebar.shown()).toHaveLength(2)
  expect(sidebar.out()).toBe('4 filtered outClear filter')

  // An account and a model that no task has together.
  await sidebar.pick('Filter by model', 'GPT-5.3 Codex')
  expect(sidebar.shown()).toEqual([])
  expect(sidebar.holder.textContent).toContain('No tasks match these filters')
  expect(sidebar.out()).toBe('6 filtered outClear filters')
  await sidebar.click(sidebar.button('Clear filters'))
  expect(sidebar.shown()).toHaveLength(all.length)
  expect([sidebar.chips(), sidebar.out(), sidebar.kept()]).toEqual([[], null, DEFAULT_VIEW])

  // What waits for the user is in the Decision Box whatever is filtered, and is not counted as filtered out.
  const { tasks } = fixture()
  const asks: Task = {
    ...tasks.teamCodex,
    chat: { ...tasks.teamCodex.chat, title: 'Which colour?', status: 'waiting' },
  }
  localStorage.setItem('vecdo.sidebar.view', JSON.stringify({ ...DEFAULT_VIEW, accounts: [work.id] }))
  const other = await drawn(projects, accounts, [...all.filter(({ chat }) => chat.title !== 'Decision card'), asks])
  expect(other.holder.textContent).toContain('Which colour?')
  expect(other.out()).toBe('3 filtered outClear filter')
})

test('Unread only and Mark all read are about what is listed, and say so when others are left out', async () => {
  const { projects, accounts, all, tasks, vecdo, mobile } = fixture()
  const unread = { ...tasks.personalFable, chat: { ...tasks.personalFable.chat, readSeq: 1 } }
  const sidebar = await drawn(
    projects,
    accounts,
    all.map((task) => (task === tasks.personalFable ? unread : task)),
  )
  const pill = (count: number) =>
    sidebar.holder.querySelector<HTMLButtonElement>(`button[aria-label="Show ${count} unread tasks"]`)
  expect(pill(3)?.textContent).toBe('Unread 3')
  expect(pill(3)?.title).toBe('Show unread tasks only')
  await sidebar.openMenu()
  expect(sidebar.row('Mark all read')?.textContent).toBe('Mark all read3')

  await sidebar.pick('Filter by account', 'TTeamCodex', 'PPersonalClaude')
  expect(pill(2)?.textContent).toBe('Unread 2')
  expect(pill(2)?.title).toBe('Show unread tasks only\nNot the 1 unread that the filter leaves out')
  await sidebar.openMenu()
  expect(sidebar.row('Mark all read')).toBeUndefined()
  expect(sidebar.row('Mark 2 read')?.title).toBe('Not the 1 unread that the filter leaves out')
  await sidebar.close()
  await sidebar.click(pill(2))
  expect(sidebar.shown()).toEqual(['Decision card', 'OTP login'])
  expect(sidebar.out()).toBe('1 unread filtered outClear filter')
  await sidebar.click(sidebar.button('Mark 2 read'))
  expect(sidebar.read.map(titles)).toEqual([['Decision card', 'OTP login']])
  // One project alone is said by its name, and several like any other filter.
  await sidebar.click(sidebar.button('Clear filter'))
  await sidebar.pick('Filter by project', 'vecdo')
  await sidebar.openMenu()
  expect(sidebar.row('Mark all read')?.textContent).toBe('Mark all read in vecdo2')
  await sidebar.pick('Filter by project', 'mobile-app')
  expect(sidebar.kept().projects).toEqual([vecdo.id, mobile.id])
  await sidebar.openMenu()
  expect(sidebar.row('Mark all read')?.textContent).toBe('Mark all read3')
})

test('the filters work in every grouping, and Reset to defaults takes them all away', async () => {
  const { projects, accounts, all } = fixture()
  const sidebar = await drawn(projects, accounts, all)
  await sidebar.pick('Filter by project', 'mobile-app')
  expect(sidebar.shown()).toEqual(['OTP login', 'Font size'])
  // One way to group is chosen at a time, and that menu closes with it as before.
  await sidebar.openMenu()
  await sidebar.click(sidebar.row('Group by'))
  await sidebar.click(sidebar.row('None'))
  expect(sidebar.menus()).toBe(0)
  expect(sidebar.shown()).toEqual(['OTP login', 'Font size'])
  await sidebar.pick('Filter by account', 'WWorkClaude')
  expect(sidebar.shown()).toEqual([])
  expect(sidebar.holder.textContent).toContain('No tasks match these filters')
  await sidebar.openMenu()
  await sidebar.click(sidebar.row('Reset to defaults'))
  expect(sidebar.kept()).toEqual(DEFAULT_VIEW)
  expect(sidebar.shown()).toHaveLength(all.length)
})

test('a filter kept for things that are gone hides nothing, and the menu says All', async () => {
  const { projects, accounts, all } = fixture()
  localStorage.setItem(
    'vecdo.sidebar.view',
    JSON.stringify({
      ...DEFAULT_VIEW,
      ...{ projects: [crypto.randomUUID()], accounts: [crypto.randomUUID(), crypto.randomUUID()] },
      models: ['claude-opus-4'],
    }),
  )
  const sidebar = await drawn(projects, accounts, all)
  expect(sidebar.shown()).toHaveLength(all.length)
  expect([sidebar.chips(), sidebar.out()]).toEqual([[], null])
  expect(sidebar.holder.textContent).not.toContain('No tasks match')
  await sidebar.openMenu()
  expect(sidebar.row('Filter by project')?.textContent).toBe('Filter by projectAll')
  expect(sidebar.row('Filter by account')?.textContent).toBe('Filter by accountAll')
  expect(sidebar.row('Filter by model')?.textContent).toBe('Filter by modelAll')
})

test('a view kept by an older version draws the sidebar as it was, and one more can be chosen beside it', async () => {
  const { projects, accounts, all, mobile, vecdo } = fixture()
  localStorage.setItem(
    'vecdo.sidebar.view',
    JSON.stringify({ group: 'none', sort: 'name', reversed: false, manual: [], project: mobile.id, unreadOnly: false }),
  )
  const sidebar = await drawn(projects, accounts, all)
  expect(sidebar.shown()).toEqual(['Font size', 'OTP login'])
  expect(sidebar.chips()).toEqual(['mobile-app'])
  await sidebar.pick('Filter by project', 'vecdo')
  expect(sidebar.shown()).toHaveLength(all.length)
  expect(sidebar.chips()).toEqual(['mobile-app+1'])
  expect(sidebar.kept()).toMatchObject({ group: 'none', sort: 'name', projects: [mobile.id, vecdo.id] })
})

/** The same task, which the user hid. */
const hide = (one: Task): Task => ({ ...one, workspace: { ...one.workspace, hiddenAt: 500, hiddenNeeds: false } })

test('what the user hid is not in the list, and a filter that is there only then shows it, alone or with the others', async () => {
  const { projects, accounts, all, tasks } = fixture()
  // Nothing is hidden: nothing speaks of it but the way to the page, where the archived ones stand too.
  const without = await drawn(projects, accounts, all)
  await without.openMenu()
  expect(without.row('Filter by visibility')).toBeUndefined()
  expect(without.row('Hidden and archived')?.textContent).toBe('Hidden and archived')
  await without.close()
  for (const unmount of unmounts.splice(0)) unmount()

  const mine = all.map((one) => (one === tasks.workOpus || one === tasks.teamMobile ? hide(one) : one))
  const sidebar = await drawn(projects, accounts, mine)
  const others = ['Typing lag', 'Decision card', 'Not started', 'OTP login']
  expect(sidebar.shown()).toEqual(others)
  // They are no part of what the filters leave out: the user put them away on purpose.
  expect([sidebar.chips(), sidebar.out()]).toEqual([[], null])
  await sidebar.openMenu()
  expect(sidebar.row('Filter by visibility')?.textContent).toBe('Filter by visibility2 hidden')
  await sidebar.click(sidebar.row('Filter by visibility'))
  expect(sidebar.choices()).toEqual(['✓ All but hidden', 'Hidden2', 'Not hidden'])
  await sidebar.click(sidebar.row('Hidden2'))
  expect(sidebar.shown()).toEqual(['Pause and resume', 'Font size'])
  await sidebar.click(sidebar.row('Not hidden'))
  expect(sidebar.shown()).toEqual([
    'Typing lag',
    'Pause and resume',
    'Decision card',
    'Not started',
    'OTP login',
    'Font size',
  ])
  await sidebar.close()
  expect(sidebar.chips()).toEqual(['Hidden+1'])
  // Each of them says that it is hidden, by a mark with a name.
  expect(sidebar.holder.querySelectorAll('[role="img"][aria-label="Hidden"]')).toHaveLength(2)
  // × is as always, and that is not "all".
  await sidebar.click(sidebar.holder.querySelector<HTMLElement>('[aria-label="Show all but hidden again"]'))
  expect([sidebar.shown(), sidebar.kept()]).toEqual([others, DEFAULT_VIEW])
})

test('the filter of the hidden goes together with the others, and what is left out is counted', async () => {
  const { projects, accounts, all, tasks } = fixture()
  const mine = all.map((one) => (one === tasks.workOpus || one === tasks.teamMobile ? hide(one) : one))
  const sidebar = await drawn(projects, accounts, mine)
  await sidebar.pick('Filter by visibility', 'Hidden2')
  await sidebar.pick('Filter by account', 'WWorkClaude')
  expect(sidebar.shown()).toEqual(['Pause and resume'])
  expect(sidebar.chips()).toEqual(['Work', 'Hidden', 'Clear'])
  expect(sidebar.out()).toBe('5 filtered outClear filters')
  await sidebar.click(sidebar.button('Clear filters'))
  // Without a filter the hidden ones are out of sight again.
  expect(sidebar.shown()).toEqual(['Typing lag', 'Decision card', 'Not started', 'OTP login'])
})

test('a hidden task that newly needs the user is in the Decision Box all the same, says why, and counts there', async () => {
  const { projects, accounts, all, tasks } = fixture()
  const { chat } = tasks.teamCodex
  const asks = hide({ ...tasks.teamCodex, chat: { ...chat, status: 'waiting', updatedAt: 900 } })
  const quiet = hide({ ...tasks.workFable, chat: { ...tasks.workFable.chat, status: 'running' } })
  const sidebar = await drawn(
    projects,
    accounts,
    all.map((one) => (one === tasks.teamCodex ? asks : one === tasks.workFable ? quiet : one)),
  )
  expect(sidebar.box()).toEqual({ count: '1', tasks: ['Decision card'] })
  // One that works on is not called back by that.
  expect(sidebar.holder.textContent).not.toContain('Typing lag')
  const says = 'Hidden, and here again because it needs you'
  const marks = [...sidebar.holder.querySelectorAll('[role="img"][aria-label^="Hidden"]')]
  expect(marks.map((mark) => mark.getAttribute('aria-label'))).toEqual([says])
  expect(marks[0]?.closest('button')?.title.split('\n')).toEqual(['Decision card', says])
})

test('one that waited for the user already when they hid it is not in the Decision Box, so their filter shows it in the list', async () => {
  const { projects, accounts, all, tasks } = fixture()
  const waits = { ...tasks.teamCodex, chat: { ...tasks.teamCodex.chat, status: 'waiting' as const } }
  const known = hide(waits)
  known.workspace.hiddenNeeds = true
  const mine = all.map((one) => (one === tasks.teamCodex ? known : one))
  const sidebar = await drawn(projects, accounts, mine)
  expect(sidebar.box()).toEqual({ count: '0', tasks: [] })
  expect(sidebar.holder.textContent).not.toContain('Decision card')
  await sidebar.pick('Filter by visibility', 'Hidden1')
  expect(sidebar.box()).toEqual({ count: '0', tasks: [] })
  expect(sidebar.shown()).toEqual(['Decision card'])
  // By status too, under the name of that, which no other task has there.
  const [group] = taskGroups(filteredTasks(mine, { ...DEFAULT_VIEW, visibility: ['hidden'] }), {
    ...{ ...DEFAULT_VIEW, group: 'status', visibility: ['hidden'] },
  })
  expect([group?.name, group?.tasks]).toEqual(['Needs you', [known]])
  // Another filter leaves it out, and then it is counted.
  await sidebar.pick('Filter by account', 'WWorkClaude')
  expect([sidebar.shown(), sidebar.out()]).toEqual([[], '6 filtered outClear filters'])
})

test('at the end of the list stands how much is hidden and archived, and a press opens the page of both', async () => {
  const { projects, accounts, all, tasks } = fixture()
  const archived = (one: Task): Task => ({ ...one, workspace: { ...one.workspace, archivedAt: 400 } })
  const mine = all.map((one) =>
    one === tasks.workOpus ? hide(one) : one === tasks.teamMobile || one === tasks.noTurn ? archived(one) : one,
  )
  const sidebar = await drawn(projects, accounts, mine)
  await sidebar.click(sidebar.button('1 hidden · 2 archived'))
  expect(sidebar.went).toEqual([{ kind: 'archive' }])
  await sidebar.openMenu()
  expect(sidebar.row('Hidden and archived')?.textContent).toBe('Hidden and archived3')
  await sidebar.click(sidebar.row('Hidden and archived'))
  expect(sidebar.went).toHaveLength(2)
  // Several are chosen from the same menu, to hide or pause them at once, also where none of them works.
  await sidebar.openMenu()
  await sidebar.click(sidebar.row('Select tasks…'))
  expect(sidebar.select).toHaveBeenCalledOnce()
})

test('a list whose tasks are all hidden says so, and never that there are none', async () => {
  const { projects, accounts, all, vecdo } = fixture()
  const sidebar = await drawn(projects, accounts, all.map(hide))
  expect(sidebar.shown()).toEqual([])
  localStorage.setItem('vecdo.sidebar.view', JSON.stringify({ ...DEFAULT_VIEW, group: 'date' }))
  const byDate = await drawn(projects, accounts, all.map(hide))
  expect(byDate.holder.textContent).toContain('All tasks here are hidden')
  expect(byDate.holder.textContent).not.toContain('No tasks yet')
  localStorage.setItem('vecdo.sidebar.view', JSON.stringify({ ...DEFAULT_VIEW, group: 'date', projects: [vecdo.id] }))
  const ofOne = await drawn(projects, accounts, all.map(hide))
  expect(ofOne.holder.textContent).toContain('All tasks here are hidden')
})

test('what stands under the list knows which tasks are not listed, so that Pause all and Resume all say so', async () => {
  const { projects, accounts, all, tasks, work } = fixture()
  const { NotListedContext: context } = await import('../src/renderer/shell/Pause.tsx')
  let notListed: ReadonlySet<string> = new Set()
  const hand = (ids: ReadonlySet<string>) => {
    notListed = ids
  }
  const sidebar = await drawn(projects, accounts, all, createElement(Under, { context, hand }))
  expect(notListed.size).toBe(0)
  await sidebar.pick('Filter by account', 'WWorkClaude')
  expect(sidebar.kept().accounts).toEqual([work.id])
  const others = [tasks.teamCodex, tasks.noTurn, tasks.personalFable, tasks.teamMobile]
  expect([...notListed].sort()).toEqual(others.map(({ workspace }) => workspace.id).sort())
  for (const unmount of unmounts.splice(0)) unmount()
  localStorage.clear()

  // Also one that the user hid: it goes on, so "Pause all" is about it too.
  await drawn(
    projects,
    accounts,
    all.map((one) => (one === tasks.workFable ? hide(one) : one)),
    createElement(Under, { context, hand }),
  )
  expect([...notListed]).toEqual([tasks.workFable.workspace.id])
})
