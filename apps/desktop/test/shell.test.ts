import { join } from 'node:path'
import { createTask } from '@vecdo/client'
import type { Account, Chat, Project, ProjectBranch, Workspace } from '@vecdo/protocol'
import { startWith } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../../engine/src/adapters/echo.ts'
import { startEngine } from '../../engine/src/engine.ts'
import { addAccount, connect, memorySecrets, temporaryFolder, temporaryRepository } from '../../engine/test/helpers.ts'
import {
  alsoChosen,
  branchSections,
  defaultProject,
  FROM_CURRENT,
  isPicked,
  modelLabel,
  pick,
  placeLabel,
  placeParams,
  relativeDay,
  repositoriesLabel,
  toggleAlso,
  usageLeft,
} from '../src/renderer/new-conversation/plan.ts'
import { stateOf, tasksByDay } from '../src/renderer/project/plan.ts'
import { decisionBox, orderedProjects, recentProjects, sidebarProjects, tasksOf } from '../src/renderer/shell/plan.ts'
import { EngineState } from '../src/renderer/state/engine-state.ts'

const MINUTE = 60_000

const project = (name: string, usedAt: number | null, createdAt = 0): Project => ({
  ...{ id: crypto.randomUUID(), name, path: `/Users/me/${name}`, git: true, branch: 'main' },
  ...{ usedAt, createdAt, repositories: [] },
})

const workspace = (of: Project): Workspace => ({
  ...{ id: crypto.randomUUID(), projectId: of.id, name: 'Task', branch: 'vecdo/task', path: '/tmp/task' },
  ...{ base: null, copy: false, repositories: [], createdAt: 0 },
})

const chat = (of: Workspace, title: string, status: Chat['status'], updatedAt: number, createdAt = 0): Chat => ({
  ...{ id: crypto.randomUUID(), workspaceId: of.id, title, createdAt, lastTurn: null, lastSeq: 0, status, updatedAt },
  waitingFor:
    status === 'waiting' ? { decisionId: crypto.randomUUID(), title: 'Push to the server?', category: 'push' } : null,
  ...{ context: null, continues: null },
})

test('a task is a workspace with its newest chat, and one that waits moves to the Decision Box', () => {
  const [shop, docs] = [project('shop', 2), project('docs', 1)]
  const [coupons, login, upgrade, started, translate] = [shop, shop, shop, shop, docs].map(workspace)
  if (!coupons || !login || !upgrade || !started || !translate) throw new Error('Missing workspaces')
  const chats = [
    chat(coupons, 'Old chat of coupons', 'finished', 1, 1),
    chat(coupons, 'Coupon codes', 'running', 6, 2),
    chat(login, 'Fix the login test', 'finished', 2),
    chat(upgrade, 'Upgrade Next.js', 'waiting', 9),
    chat(translate, 'Translate pages', 'waiting', 3),
  ]
  const tasks = tasksOf([coupons, login, upgrade, started, translate], chats)
  // The workspace without a chat is not started completely, so it is no task.
  expect(tasks.map(({ chat }) => chat.title)).toEqual([
    'Coupon codes',
    'Fix the login test',
    'Upgrade Next.js',
    'Translate pages',
  ])
  expect(decisionBox(tasks).map(({ chat }) => chat.title)).toEqual(['Upgrade Next.js', 'Translate pages'])
  const sidebar = sidebarProjects([docs, shop], tasks)
  expect(sidebar.map(({ project, tasks, count }) => [project.name, tasks.map((t) => t.chat.title), count])).toEqual([
    ['shop', ['Coupon codes', 'Fix the login test'], 3],
    ['docs', [], 1],
  ])
})

test('projects used last come first, then the newest, and a new conversation starts in the one asked for', () => {
  const [never, old, recent, newest] = [
    project('never', null, 5),
    project('old', 1),
    project('recent', 9),
    project('new', null, 7),
  ]
  expect(recentProjects([never, old, recent, newest]).map(({ name }) => name)).toEqual([
    'recent',
    'old',
    'new',
    'never',
  ])
  expect(defaultProject([never, old, recent], never.id)).toBe(never)
  expect(defaultProject([never, old, recent], crypto.randomUUID())).toBe(recent)
  expect(defaultProject([], null)).toBeNull()
})

const branch = (name: string, extra: Partial<ProjectBranch> = {}): ProjectBranch => ({
  ...{ name, current: false, updatedAt: 0, checkedOutIn: null, workspaceId: null },
  ...extra,
})

test('the menu of branches: the branch of the project first, no branches of tasks, and only free ones to work on', () => {
  const task = branch('vecdo/coupons', {
    checkedOutIn: '/data/workspaces/shop/coupons',
    workspaceId: crypto.randomUUID(),
  })
  const elsewhere = branch('hotfix', { checkedOutIn: '/Users/me/hotfix' })
  const [develop, main, release] = [
    branch('develop'),
    branch('main', { current: true, checkedOutIn: '/Users/me/shop' }),
    branch('release-2.4'),
  ]
  const { from, on } = branchSections([develop, task, main, elsewhere, release])
  expect(from.map(({ name }) => name)).toEqual(['main', 'develop', 'hotfix', 'release-2.4'])
  expect(on.map(({ name }) => name)).toEqual(['develop', 'release-2.4'])

  const shop = project('shop', 1)
  expect(placeLabel(FROM_CURRENT, shop)).toBe('New branch from main')
  expect(placeParams(FROM_CURRENT)).toEqual({ from: null, branch: null })
  expect(isPicked(FROM_CURRENT, 'from', main, 'main')).toBe(true)
  expect(isPicked(FROM_CURRENT, 'from', develop, 'main')).toBe(false)

  const fromDevelop = pick('from', develop)
  expect(placeLabel(fromDevelop, shop)).toBe('New branch from develop')
  expect(placeParams(fromDevelop)).toEqual({ from: 'develop', branch: null })
  expect(isPicked(fromDevelop, 'from', develop, 'main')).toBe(true)
  expect(isPicked(fromDevelop, 'on', develop, 'main')).toBe(false)
  // Picking the branch the project is on keeps following it.
  expect(pick('from', main)).toEqual(FROM_CURRENT)

  const onRelease = pick('on', release)
  expect(placeLabel(onRelease, shop)).toBe('Work on release-2.4')
  expect(placeParams(onRelease)).toEqual({ from: null, branch: 'release-2.4' })
  expect(isPicked(onRelease, 'on', release, 'main')).toBe(true)
  expect(isPicked(onRelease, 'from', release, 'main')).toBe(false)
})

test('a new task changes the main repository of the project and those chosen, named on their button', () => {
  // A project named after its product, whose main repository is its folder.
  const app = { ...project('app', 1), name: 'Shop', repositories: ['/work/backend', '/work/admin', '/work/docs-site'] }
  expect(repositoriesLabel([], app)).toBe('Only app')
  const backend = toggleAlso([], '/work/backend')
  expect(backend).toEqual(['/work/backend'])
  expect(repositoriesLabel(backend, app)).toBe('app + backend')
  const both = toggleAlso(backend, '/work/admin')
  expect(repositoriesLabel(both, app)).toBe('app + 2 more')
  expect(toggleAlso(both, '/work/backend')).toEqual(['/work/admin'])
  // One that is no longer of the project is left out.
  const fewer = { ...app, repositories: ['/work/admin'] }
  expect(alsoChosen(both, fewer)).toEqual(['/work/admin'])
  expect(repositoriesLabel(both, fewer)).toBe('app + admin')
})

const account = (extra: Partial<Account>): Account => ({
  ...{ id: crypto.randomUUID(), family: 'claude', label: 'Claude Work', home: null, kind: 'login', budget: null },
  ...{ spent: 0, keyHint: null, createdAt: 0, checkedAt: 0, removedAt: null },
  info: {
    ...{ signedIn: true, email: null, plan: 'Max' },
    models: [{ id: 'opus', name: 'Opus 5.5', isDefault: true, efforts: ['high'], defaultEffort: null }],
    limits: [
      { period: 'session', model: null, usedPercent: 21, resetsAt: null, minutes: 300 },
      { period: 'week', model: null, usedPercent: 92.6, resetsAt: null, minutes: null },
    ],
  },
  ...extra,
})

test('days, models and what is left read like the design', () => {
  const now = new Date(2026, 11, 6, 9, 0).getTime()
  const daysAgo = (days: number) => new Date(2026, 11, 6 - days, 23, 30).getTime()
  expect(relativeDay(now - 5 * MINUTE, now)).toBe('Today')
  expect(relativeDay(daysAgo(1), now)).toBe('Yesterday')
  expect(relativeDay(daysAgo(5), now)).toBe('5 days ago')
  expect(relativeDay(daysAgo(7), now)).toBe('1 week ago')
  expect(relativeDay(daysAgo(20), now)).toBe('2 weeks ago')
  expect(relativeDay(daysAgo(70), now)).toBe('2 months ago')
  expect(relativeDay(daysAgo(800), now)).toBe('2 years ago')

  const work = account({})
  expect(modelLabel(work, 'opus', 'high')).toBe('Opus 5.5, high')
  expect(modelLabel(work, 'opus', 'xhigh')).toBe('Opus 5.5, extra high')
  expect(modelLabel(work, 'sonnet', null)).toBe('sonnet')
  // The fullest period decides.
  expect(usageLeft(work, 'opus')).toBeCloseTo(7.4)
  expect(usageLeft(account({ info: null }), 'opus')).toBeNull()
  const key = account({ kind: 'key', budget: 20, spent: 15, info: null })
  expect(usageLeft(key, 'opus')).toBe(25)
  expect(usageLeft({ ...key, spent: 30 }, 'opus')).toBe(0)
})

test('a new task never starts with an API key, or with a login that is not signed in', () => {
  const none = { lastUsed: {}, defaults: {} }
  const key = account({ kind: 'key', budget: 20, info: null })
  expect(startWith([key], none)).toBeNull()
  expect(startWith([account({ info: null })], none)).toBeNull()
  const work = account({})
  expect(startWith([key, work], none)).toEqual({ account: work, model: null, effort: null })
})

async function engine() {
  const echo = echoAdapter({ delayMs: 0 })
  const running = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: echo, codex: echo, antigravity: echo },
    { secrets: memorySecrets() },
  )
  onTestFinished(() => running.close())
  return connect(running)
}

test('the state follows the engine: its lists first, then every change and decision', async () => {
  const client = await engine()
  const accountId = await addAccount(client, 'echo', 'Parrot')
  const state = new EngineState(client)
  onTestFinished(() => state.stop())
  await state.start()
  await state.start() // a second start changes nothing
  expect(state.get()).toMatchObject({ loaded: true, accounts: [{ id: accountId, label: 'Parrot' }], projects: [] })

  // Making a task twice with the same ids makes one, like after a lost connection.
  const shop = await client.request('project.add', { id: crypto.randomUUID(), path: temporaryRepository() })
  const ids = { workspaceId: crypto.randomUUID(), chatId: crypto.randomUUID() }
  const first = await createTask(client, shop, 'ask Which colour? | Red | Blue\nmore words', { ids })
  const again = await createTask(client, shop, 'ask Which colour? | Red | Blue\nmore words', { ids })
  expect(again).toEqual(first)
  expect(first.chat.title).toBe('ask Which colour? | Red | Blue')
  await vi.waitFor(() => expect(tasksOf(state.get().workspaces, state.get().chats)).toHaveLength(1))
  expect(state.get().projects.map(({ id }) => id)).toEqual([shop.id])

  await client.request('turn.start', {
    ...{ id: crypto.randomUUID(), chatId: first.chat.id, accountId },
    ...{ model: 'echo', text: 'ask Which colour? | Red | Blue' },
  })
  await vi.waitFor(() => expect(state.get().waiting).toHaveLength(1), { timeout: 20_000 })
  const [question] = state.get().waiting
  expect(question?.title).toBe('Which colour?')
  await vi.waitFor(() => expect(decisionBox(tasksOf(state.get().workspaces, state.get().chats))).toHaveLength(1))

  await client.request('decision.answer', { id: question?.id ?? '', answer: 'Blue' })
  await vi.waitFor(() => expect(state.get().waiting).toEqual([]))
  await vi.waitFor(() => expect(state.get().chats[0]?.status).toBe('finished'), { timeout: 20_000 })

  await client.request('account.rename', { id: accountId, label: 'Parrot 2' })
  await vi.waitFor(() => expect(state.get().accounts[0]?.label).toBe('Parrot 2'))
})

test('the page of a project has its tasks by the day they last did something, and says which wait or work', () => {
  const now = new Date(2026, 11, 8, 12).getTime()
  const shop = project('shop', null)
  const task = (title: string, status: Chat['status'], at: number) => {
    const of = workspace(shop)
    return { workspace: of, chat: chat(of, title, status, at) }
  }
  const tasks = [
    task('Older', 'finished', new Date(2026, 11, 6, 9).getTime()),
    task('Morning', 'waiting', new Date(2026, 11, 8, 9).getTime()),
    task('Yesterday', 'failed', new Date(2026, 11, 7, 20).getTime()),
    task('Now', 'running', new Date(2026, 11, 8, 11).getTime()),
  ]
  expect(tasksByDay(tasks, now).map(({ day, tasks: of }) => [day, of.map(({ chat: c }) => c.title)])).toEqual([
    ['Today', ['Now', 'Morning']],
    ['Yesterday', ['Yesterday']],
    ['Dec 6', ['Older']],
  ])
  expect(tasks.map((one) => stateOf(one).text)).toEqual(['', 'Waits for you', 'Stopped by a problem', 'Working'])
})

test('the projects of the sidebar go by the one used last, by name, or as the user dragged them', () => {
  const shop = project('shop', 30)
  const api = project('api', 20)
  const docs = project('Docs', null, 5)
  const all = [shop, api, docs]
  const names = (projects: Project[]) => projects.map(({ name }) => name)
  expect(names(orderedProjects(all, { sort: 'recent', manual: [] }))).toEqual(['shop', 'api', 'Docs'])
  expect(names(orderedProjects(all, { sort: 'name', manual: [] }))).toEqual(['api', 'Docs', 'shop'])
  expect(names(orderedProjects(all, { sort: 'manual', manual: [docs.id, shop.id] }))).toEqual(['api', 'Docs', 'shop'])
  // A project that is new to the own order comes first, where it is seen.
  const fresh = project('new', 40)
  expect(names(orderedProjects([...all, fresh], { sort: 'manual', manual: [docs.id, shop.id, api.id] }))).toEqual([
    'new',
    'Docs',
    'shop',
    'api',
  ])
})
