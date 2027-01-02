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
  isEmpty,
  isPicked,
  mergedLabel,
  modelLabel,
  namesLine,
  pick,
  placeLabel,
  placeParams,
  relativeDay,
  repositoriesLabel,
  toggleAlso,
  usageAge,
  usageLeft,
} from '../src/renderer/new-conversation/plan.ts'
import { markOf } from '../src/renderer/parts/task-marks.ts'
import { tasksByDay } from '../src/renderer/project/plan.ts'
import { branchRows, since, syncLine } from '../src/renderer/shell/branches.ts'
import { decisionBoxOf } from '../src/renderer/shell/lead.ts'
import {
  canToggleRead,
  DEFAULT_VIEW,
  isDefaultView,
  isUnreadChat,
  keptNote,
  keptView,
  orderedProjects,
  type ProjectSort,
  recentProjects,
  type SidebarView,
  sidebarOf,
  sidebarProjects,
  taskGroups,
  tasksOf,
  unreadTasksOf,
  viewOf,
} from '../src/renderer/shell/plan.ts'
import { EngineState } from '../src/renderer/state/engine-state.ts'

const MINUTE = 60_000

const project = (name: string, usedAt: number | null, createdAt = 0): Project => ({
  ...{ id: crypto.randomUUID(), name, path: `/Users/me/${name}`, git: true, branch: 'main' },
  ...{ usedAt, createdAt, repositories: [], hiddenAt: null, access: 'guarded', computer: false },
})

const workspace = (of: Project): Workspace => ({
  ...{ id: crypto.randomUUID(), projectId: of.id, name: 'Task', branch: 'vecdo/task', path: '/tmp/task' },
  ...{ base: null, copy: false, repositories: [], leadChatId: null },
  ...{ automationId: null, createdAt: 0, archivedAt: null },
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
  // A task that waits for the user leaves its project for the Decision Box, until it is answered. Newest first.
  const box = decisionBoxOf(tasks, chats, [])
  expect(box.map(({ task: { chat: waiting } }) => waiting.title)).toEqual(['Upgrade Next.js', 'Translate pages'])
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
  ...{ name, current: false, updatedAt: 0, checkedOutIn: null, workspaceId: null, merged: false },
  ...{ remote: null, behind: 0, ahead: 0, catchUp: null },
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
  // Merged branches are folded away, unless a folder has one, like the project's own.
  const done = branch('feat/login', { merged: true })
  const doneElsewhere = branch('feat/old', { merged: true, checkedOutIn: '/Users/me/old' })
  const { from, on, merged } = branchSections([develop, task, main, elsewhere, release, done, doneElsewhere])
  expect(from.map(({ name }) => name)).toEqual(['main', 'develop', 'hotfix', 'release-2.4', 'feat/old'])
  expect(on.map(({ name }) => name)).toEqual(['develop', 'release-2.4'])
  expect(merged.map(({ name }) => name)).toEqual(['feat/login'])
  expect(mergedLabel(1)).toBe('1 merged branch')
  expect(mergedLabel(89)).toBe('89 merged branches')
  expect(namesLine(['develop'])).toBe('develop')
  expect(namesLine(['develop', 'fix/typo'])).toBe('develop and fix/typo')
  expect(namesLine(['a', 'b', 'c', 'd', 'e', 'f', 'g'])).toBe('a, b, c, d, e and 2 more')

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

test('the menu of branches says how far each is from its copy on the server, and the line what Sync knows and did', () => {
  const now = Date.parse('2026-12-09T12:00:00Z')
  const main = branch('main', { current: true, checkedOutIn: '/Users/me/shop', remote: 'origin/main', behind: 3 })
  const ready = { ...main, catchUp: 'ready' as const }
  const research = branch('feat/research', {
    ...{ checkedOutIn: '/data/research', workspaceId: crypto.randomUUID(), remote: 'origin/feat/research', ahead: 2 },
  })
  const queued = branch('feat/queued', {
    ...{ checkedOutIn: '/data/queued', workspaceId: crypto.randomUUID(), remote: 'origin/main' },
    ...{ behind: 1, ahead: 1, catchUp: 'apart' as const },
  })
  const hotfix = branch('hotfix', { checkedOutIn: '/Users/me/hotfix', remote: 'origin/hotfix', behind: 2 })
  const elsewhere = { ...hotfix, catchUp: 'elsewhere' as const }
  const brand = branch('feat/brand', { merged: true })
  const sync = { server: 'GitHub', at: now - 6 * MINUTE, running: false, problem: null, said: null }
  const list = { branches: [research, brand, ready, queued, elsewhere], main: 'main', sync }

  // The branch of the project first, the merged ones that Clean up deletes last.
  const rows = branchRows(list)
  expect(rows.map(({ branch, badge, where }) => [branch.name, badge?.text ?? null, where ?? null])).toEqual([
    ['main', '↓3', 'Project folder'],
    ['feat/research', '↑2', 'In a task'],
    ['feat/queued', '↓1 ↑1', 'In a task'],
    ['hotfix', '↓2', 'In another folder'],
    ['feat/brand', 'merged', null],
  ])
  expect(rows.find(({ branch }) => branch.name === 'feat/brand')?.badge?.quiet).toBe(true)
  expect(rows.map(({ title }) => title)).toEqual([
    '3 new commits on origin/main. Sync brings them.',
    '2 commits not pushed yet.',
    '1 new commit on origin/main. It has commits of its own too: Update from main in the Changes of its task brings main in. 1 commit not pushed yet.',
    '2 new commits on origin/hotfix. Another folder has it, /Users/me/hotfix, which Sync does not touch.',
    'All its work is in the main branch, so Clean up deletes it without losing anything.',
  ])

  const said = (line: ReturnType<typeof syncLine>) => line?.parts.map(({ text }) => text).join('')
  // What is known, with Update while Sync would bring a branch forward.
  expect(said(syncLine(list, { now }))).toBe('Synced 6 min ago · main is 3 behind GitHub · 2 more')
  expect(syncLine(list, { now })?.update).toBe(true)
  expect(syncLine(list, { now })?.parts.find(({ strong }) => strong)?.text).toBe('main')
  const changed = { ...list, branches: [{ ...main, catchUp: 'changed' as const }] }
  expect(said(syncLine(changed, { now }))).toBe(
    'Synced 6 min ago · main is 3 behind GitHub and has changes not committed',
  )
  expect(syncLine(changed, { now })?.update).toBe(false)
  expect(said(syncLine({ ...list, branches: [elsewhere, research] }, { now }))).toBe(
    'Synced 6 min ago · hotfix is 2 behind GitHub',
  )
  expect(said(syncLine({ ...list, branches: [research] }, { now }))).toBe('Synced 6 min ago')

  // What Sync did, from the branches after it.
  const after = { ...list, branches: [{ ...main, behind: 0 }, research, queued, brand], sync: { ...sync, at: now } }
  const outcome = { ...after, updated: [{ name: 'main', commits: 3 }], failed: [] }
  expect(said(syncLine(after, { now, outcome }))).toBe(
    'Synced just now · main brought up to date (3 new commits) · 1 branch needs a merge from main',
  )
  const kept = { ...after, branches: [{ ...main, catchUp: 'changed' as const }, elsewhere], updated: [], failed: [] }
  expect(said(syncLine(kept, { now, outcome: kept }))).toBe(
    'Synced just now · main has changes not committed · 1 branch stays behind',
  )
  const nothing = { ...after, branches: [research], updated: [], failed: [] }
  expect(said(syncLine(nothing, { now, outcome: nothing }))).toBe('Synced just now · Everything is up to date')
  const broken = { ...nothing, failed: [{ name: 'main', said: 'untracked working tree files would be overwritten' }] }
  expect(syncLine(nothing, { now, outcome: broken })).toMatchObject({
    title: 'main: untracked working tree files would be overwritten',
  })
  expect(said(syncLine(nothing, { now, outcome: broken }))).toBe('Synced just now · main could not be brought forward')

  // Before the first fetch, while the menu looks; and what went wrong, with what git said for the pointer.
  const first = { ...list, sync: { ...sync, at: null } }
  expect(said(syncLine(first, { now, looking: true }))).toBe('Looking at GitHub…')
  const offline = {
    ...list,
    sync: { ...sync, problem: 'offline' as const, said: 'Could not resolve host: github.com' },
  }
  expect(syncLine(offline, { now })).toMatchObject({ title: 'Could not resolve host: github.com' })
  expect(said(syncLine(offline, { now }))).toBe('Synced 6 min ago · Could not reach GitHub')
  const login = { ...first, sync: { ...first.sync, problem: 'login' as const, said: 'Permission denied (publickey).' } }
  expect(said(syncLine(login, { now }))).toBe('Sign in to GitHub in a terminal')
  expect(syncLine(login, { now })?.title).toMatch(/^Permission denied \(publickey\)\. Vecdo never asks for a password/)
  // Without a server there is nothing to sync.
  expect(syncLine({ ...list, sync: { ...sync, server: null } }, { now })).toBeNull()

  expect(since(now - 20_000, now)).toBe('just now')
  expect(since(now - 6 * MINUTE, now)).toBe('6 min ago')
  expect(since(now - 61 * MINUTE, now)).toBe('1 hour ago')
  expect(since(now - 50 * 60 * MINUTE, now)).toBe('2 days ago')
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
  // Nobody could ask for hours, like without the internet: what it was, never nothing, and that it is old.
  const asked = (limitsAt: number) => account({ info: work.info && { ...work.info, limitsAt } })
  expect(usageLeft(asked(Date.now() - 5 * MINUTE), 'opus')).toBeCloseTo(7.4)
  expect(usageAge(asked(Date.now() - 5 * MINUTE), 'opus')).toBeNull()
  const old = asked(Date.now() - 3 * 60 * MINUTE)
  expect(usageLeft(old, 'opus')).toBeCloseTo(7.4)
  expect(usageAge(old, 'opus')).toEqual({ at: old.info?.limitsAt, why: null })
  const busy = { why: 'busy' as const, since: Date.now(), retryAt: null }
  expect(usageAge(account({ info: old.info && { ...old.info, limitsProblem: busy } }), 'opus')?.why).toContain(
    'asked too often',
  )
  // Never said at all, which is not the same as an account that has no limits.
  const empty = (limitsAt: number | null) => account({ info: work.info && { ...work.info, limits: [], limitsAt } })
  expect(usageAge(empty(null), 'opus')).toEqual({ at: null, why: null })
  expect(usageAge(empty(Date.now()), 'opus')).toBeNull()
  expect(usageAge(account({ info: null }), 'opus')).toBeNull()
  const key = account({ kind: 'key', budget: 20, spent: 15, info: null })
  expect(usageLeft(key, 'opus')).toBe(25)
  expect(usageAge(key, 'opus')).toBeNull()
  // Only what is known now holds a message up, not that nothing was left hours ago.
  const gone = (limitsAt: number) => {
    const limits = work.info?.limits.map((window) => ({ ...window, usedPercent: 100 })) ?? []
    return account({ info: work.info && { ...work.info, limits, limitsAt } })
  }
  expect(isEmpty(gone(Date.now()), 'opus')).toBe(true)
  expect(isEmpty(gone(Date.now() - 3 * 60 * MINUTE), 'opus')).toBe(false)
  expect(isEmpty({ ...key, spent: 30 }, 'opus')).toBe(true)
  expect(isEmpty(account({ info: null }), 'opus')).toBe(false)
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

test('a saved but unusable login does not hide a connected agent in a new task', () => {
  const codex = account({ family: 'codex', label: 'Codex' })
  const settings = {
    defaults: {},
    lastUsed: {},
  }
  const claude = account({})
  if (!claude.info) throw new Error('Account info expected')
  for (const unavailable of [
    account({ info: null }),
    { ...claude, info: { ...claude.info, signedIn: false } },
    { ...claude, removedAt: 1 },
    { ...claude, email: 'before@example.test', info: { ...claude.info, email: 'after@example.test' } },
  ]) {
    expect(startWith([unavailable, codex], settings)?.account).toEqual(codex)
    expect(
      startWith([unavailable, codex], {
        ...settings,
        lastUsed: { claude: { accountId: unavailable.id, model: 'opus', effort: null, at: 1 } },
      })?.account,
    ).toEqual(codex)
  }
  expect(startWith([claude, codex], settings)?.account).toEqual(claude)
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
  await vi.waitFor(() => {
    const { workspaces, chats, waiting } = state.get()
    expect(decisionBoxOf(tasksOf(workspaces, chats), chats, waiting)).toHaveLength(1)
  })

  await client.request('decision.answer', { id: question?.id ?? '', answer: 'Blue' })
  await vi.waitFor(() => expect(state.get().waiting).toEqual([]))
  await vi.waitFor(() => expect(state.get().chats[0]?.status).toBe('finished'), { timeout: 20_000 })

  await client.request('account.rename', { id: accountId, label: 'Parrot 2' })
  await vi.waitFor(() => expect(state.get().accounts[0]?.label).toBe('Parrot 2'))
})

test('the state follows archived, deleted and hidden: the sidebar lists neither, and a removed project goes', async () => {
  const client = await engine()
  const state = new EngineState(client)
  onTestFinished(() => state.stop())
  await state.start()
  const shop = await client.request('project.add', { id: crypto.randomUUID(), path: temporaryRepository() })
  const notes = await client.request('project.add', { id: crypto.randomUUID(), path: temporaryRepository() })
  const kept = await createTask(client, shop, 'Kept')
  const old = await createTask(client, shop, 'Old')
  const gone = await createTask(client, shop, 'Gone')
  const other = await createTask(client, notes, 'Notes')
  await vi.waitFor(() => expect(tasksOf(state.get().workspaces, state.get().chats)).toHaveLength(4))

  await client.request('workspace.archive', { id: old.workspace.id })
  await client.request('workspace.delete', { id: gone.workspace.id })
  await client.request('project.hide', { id: notes.id, hidden: true })
  await vi.waitFor(() => {
    const { projects, workspaces, chats } = state.get()
    const all = tasksOf(workspaces, chats)
    expect(all.map(({ chat }) => chat.title).sort()).toEqual(['Kept', 'Notes', 'Old'])
    const shown = sidebarOf(projects, all)
    expect(shown.listed.map(({ id }) => id)).toEqual([shop.id])
    expect(shown.hidden.map(({ id }) => id)).toEqual([notes.id])
    expect(shown.tasks.map(({ workspace }) => workspace.id)).toEqual([kept.workspace.id])
  })
  expect(chatsOf(state, other.workspace.id)).toHaveLength(1)

  await client.request('project.remove', { id: notes.id })
  await vi.waitFor(() => expect(state.get().projects.map(({ id }) => id)).toEqual([shop.id]))
  expect(chatsOf(state, other.workspace.id)).toEqual([])
  expect(keptNote(['vecdo/pay'])).toBe(
    'vecdo/pay stays in the repository, because it has commits that are not merged anywhere.',
  )
  expect(keptNote(['vecdo/a', 'vecdo/b'])).toBe(
    'vecdo/a, vecdo/b stay in the repository, because they have commits that are not merged anywhere.',
  )
})

const chatsOf = (state: EngineState, workspaceId: string) =>
  state.get().chats.filter((chat) => chat.workspaceId === workspaceId)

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
  expect(tasks.map((one) => markOf(one.chat))).toEqual(['done', 'needs', 'problem', 'works'])
  const [, , failed] = tasks
  const lined = { since: now, before: 2, waitsFor: 'turn' as const }
  expect(failed && markOf({ ...failed.chat, lined })).toBe('next')
})

test('the projects of the sidebar go by the one used last, when they were made, by name, or as dragged, either way', () => {
  const shop = project('shop', 30, 1)
  const api = project('api', 20, 3)
  const docs = project('Docs', null, 5)
  const all = [shop, api, docs]
  const names = (projects: Project[]) => projects.map(({ name }) => name)
  const order = (sort: ProjectSort, reversed = false, manual: string[] = []) =>
    names(orderedProjects(all, { sort, reversed, manual }))
  expect(order('recent')).toEqual(['shop', 'api', 'Docs'])
  expect(order('recent', true)).toEqual(['Docs', 'api', 'shop'])
  expect(order('created')).toEqual(['Docs', 'api', 'shop'])
  expect(order('created', true)).toEqual(['shop', 'api', 'Docs'])
  expect(order('name')).toEqual(['api', 'Docs', 'shop'])
  expect(order('name', true)).toEqual(['shop', 'Docs', 'api'])
  // The own order has no other way round.
  expect(order('manual', true, [docs.id, shop.id])).toEqual(['api', 'Docs', 'shop'])
  // A project that is new to the own order comes first, where it is seen.
  const fresh = project('new', 40)
  const manual = [docs.id, shop.id, api.id]
  expect(names(orderedProjects([...all, fresh], { sort: 'manual', reversed: false, manual }))).toEqual([
    'new',
    'Docs',
    'shop',
    'api',
  ])
})

test('This computer is ordered and dragged like a folder, used last by its newest chat', () => {
  const shop = project('shop', 30, 1)
  const api = project('api', 20, 3)
  const computer = { ...project('This computer', 25, 0), git: false, computer: true }
  const all = [shop, computer, api]
  const names = (projects: Project[]) => projects.map(({ name }) => name)
  const order = (sort: ProjectSort, manual: string[] = []) =>
    names(orderedProjects(all, { sort, reversed: false, manual }))
  expect(order('recent')).toEqual(['shop', 'This computer', 'api'])
  expect(order('name')).toEqual(['api', 'shop', 'This computer'])
  expect(order('created')).toEqual(['api', 'shop', 'This computer'])
  // Dragged between two folders, it stays there.
  expect(order('manual', [shop.id, computer.id, api.id])).toEqual(['shop', 'This computer', 'api'])
})

test('the sidebar keeps how it was set up, also the order of before, and a project that is gone filters nothing', () => {
  expect(keptView({ sort: 'name', manual: ['a', 1] })).toEqual({ ...DEFAULT_VIEW, sort: 'name', manual: ['a'] })
  expect(keptView('nonsense')).toEqual(DEFAULT_VIEW)
  expect(keptView({ group: 'cards', sort: 'size', reversed: 'yes', projects: 3 })).toEqual(DEFAULT_VIEW)
  const kept = keptView({ group: 'date', sort: 'created', reversed: true, manual: [], projects: ['gone'] })
  expect(kept).toEqual({
    group: 'date',
    sort: 'created',
    reversed: true,
    manual: [],
    projects: ['gone'],
    accounts: [],
    models: [],
    visibility: [],
    unreadOnly: false,
  })
  expect(keptView({ unreadOnly: true })).toEqual({ ...DEFAULT_VIEW, unreadOnly: true })
  const shop = project('shop', 1)
  expect(viewOf(kept, [shop]).projects).toEqual([])
  expect(viewOf({ ...kept, projects: ['gone', shop.id] }, [shop]).projects).toEqual([shop.id])
  // Reset to defaults keeps the own order of the projects.
  expect(isDefaultView(DEFAULT_VIEW)).toBe(true)
  expect(isDefaultView({ ...DEFAULT_VIEW, manual: [shop.id] })).toBe(true)
  expect(isDefaultView({ ...DEFAULT_VIEW, unreadOnly: true })).toBe(false)
  expect(isDefaultView(kept)).toBe(false)
})

test('unread completed chats are detected, counted per project including sub-tasks, and excluded while seen', () => {
  const shop = project('shop', 20)
  const docs = project('docs', 10)
  const make = (
    of: Project,
    title: string,
    status: Chat['status'],
    updatedAt: number,
    extra: Partial<Chat> = {},
    createdAt = updatedAt,
  ) => {
    const w = { ...workspace(of), createdAt }
    return { workspace: w, chat: { ...chat(w, title, status, updatedAt), lastSeq: 5, readSeq: 5, ...extra } }
  }
  const doneUnread = make(shop, 'Done unread', 'finished', 30, { readSeq: 3 }, 100)
  const failedUnread = make(docs, 'Failed unread', 'failed', 50, { readSeq: 2 }, 5)
  const running = make(shop, 'Working', 'running', 60, { readSeq: 1 })
  const waiting = make(shop, 'Waiting', 'waiting', 55, { readSeq: 1 })
  const fresh = make(shop, 'Fresh', 'new', 5, { lastSeq: 0, readSeq: 0 })
  const doneRead = make(shop, 'Done read', 'finished', 20, { readSeq: 5 })
  const lead = make(shop, 'Lead', 'running', 40, { readSeq: 2 })
  const subUnread = {
    workspace: { ...workspace(shop), createdAt: 50, leadChatId: lead.chat.id },
    chat: {
      ...chat(workspace(shop), 'Sub unread', 'finished', 45),
      lastSeq: 4,
      readSeq: 2,
    },
  }
  subUnread.chat.workspaceId = subUnread.workspace.id

  expect(isUnreadChat(doneUnread.chat)).toBe(true)
  expect(isUnreadChat(doneUnread.chat, true)).toBe(false)
  expect(isUnreadChat(failedUnread.chat)).toBe(true)
  expect(isUnreadChat(running.chat)).toBe(false)
  expect(isUnreadChat(waiting.chat)).toBe(false)
  expect(isUnreadChat(fresh.chat)).toBe(false)
  expect(isUnreadChat(doneRead.chat)).toBe(false)

  expect(canToggleRead(doneUnread.chat)).toBe(true)
  expect(canToggleRead(doneRead.chat)).toBe(true)
  expect(canToggleRead(running.chat)).toBe(false)
  expect(canToggleRead(waiting.chat)).toBe(false)
  expect(canToggleRead(fresh.chat)).toBe(false)

  const all = [doneUnread, failedUnread, running, waiting, fresh, doneRead, lead, subUnread]
  expect(unreadTasksOf(all).map(({ chat: c }) => c.title)).toEqual(['Failed unread', 'Sub unread', 'Done unread'])
  expect(unreadTasksOf(all, [failedUnread.chat.id]).map(({ chat: c }) => c.title)).toEqual([
    'Sub unread',
    'Done unread',
  ])
  expect(unreadTasksOf(all, [], [shop.id]).map(({ chat: c }) => c.title)).toEqual(['Sub unread', 'Done unread'])
  expect(unreadTasksOf(all, [], [docs.id, shop.id])).toEqual(unreadTasksOf(all))
  expect(unreadTasksOf(all, [], [], { sort: 'name', reversed: false }).map(({ chat: c }) => c.title)).toEqual([
    'Done unread',
    'Failed unread',
    'Sub unread',
  ])
  expect(unreadTasksOf(all, [], [], { sort: 'name', reversed: true }).map(({ chat: c }) => c.title)).toEqual([
    'Sub unread',
    'Failed unread',
    'Done unread',
  ])
  expect(unreadTasksOf(all, [], [], { sort: 'created', reversed: false }).map(({ chat: c }) => c.title)).toEqual([
    'Done unread',
    'Sub unread',
    'Failed unread',
  ])
  // `manual` project order falls back to newest-first activity without reversing.
  expect(unreadTasksOf(all, [], [], { sort: 'manual', reversed: true }).map(({ chat: c }) => c.title)).toEqual([
    'Failed unread',
    'Sub unread',
    'Done unread',
  ])

  const counts = sidebarProjects(
    [shop, docs],
    all,
    DEFAULT_VIEW,
    all.map((t) => t.chat),
    [doneUnread.chat.id],
  )
  expect(counts.map(({ project: p, unread }) => [p.name, unread])).toEqual([
    ['shop', 1], // subUnread counts; doneUnread is excluded because it is being seen
    ['docs', 1],
  ])
})

test('the tasks of the sidebar can go by day, by what they do, or in one list, of some projects or of all', () => {
  const now = new Date(2026, 11, 8, 12).getTime()
  const day = (date: number, hour: number) => new Date(2026, 11, date, hour).getTime()
  const [shop, docs] = [project('shop', 2), project('docs', 1)]
  const task = (of: Project, title: string, status: Chat['status'], at: number, made: number) => {
    const place = { ...workspace(of), createdAt: made }
    return { workspace: place, chat: chat(place, title, status, at) }
  }
  const tasks = [
    task(shop, 'Coupons', 'running', day(8, 11), day(1, 9)),
    task(docs, 'Translate', 'finished', day(8, 9), day(7, 9)),
    task(shop, 'Login', 'failed', day(7, 20), day(8, 8)),
    task(docs, 'Upgrade', 'waiting', day(8, 10), day(8, 7)),
    task(shop, 'Archive', 'stopped', day(6, 9), day(6, 8)),
  ]
  const shown = (view: Partial<SidebarView>) =>
    taskGroups(tasks, { ...DEFAULT_VIEW, ...view }, now).map(({ name, tasks: of }) => [
      name,
      of.map(({ chat: c }) => c.title),
    ])
  // The one that waits for the user is in the Decision Box.
  expect(shown({ group: 'date' })).toEqual([
    ['Today', ['Coupons', 'Translate']],
    ['Yesterday', ['Login']],
    ['Dec 6', ['Archive']],
  ])
  expect(shown({ group: 'date', reversed: true })).toEqual([
    ['Dec 6', ['Archive']],
    ['Yesterday', ['Login']],
    ['Today', ['Translate', 'Coupons']],
  ])
  // Sorted by when they were made, their days are those too.
  expect(shown({ group: 'date', sort: 'created' })).toEqual([
    ['Today', ['Login']],
    ['Yesterday', ['Translate']],
    ['Dec 6', ['Archive']],
    ['Dec 1', ['Coupons']],
  ])
  // What went wrong is first: it is the one that nobody goes on with. What was stopped is work that is left.
  expect(shown({ group: 'status' })).toEqual([
    ['Stopped by a problem', ['Login']],
    ['Working', ['Coupons']],
    ['On hold', ['Archive']],
    ['Done', ['Translate']],
  ])
  // Whatever stopped them, those that wait for their turn to go on by themselves are together.
  const soon = { since: now, before: 0, waitsFor: 'computer' as const }
  const going = tasks.map((one) => (one.chat.title === 'Login' ? { ...one, chat: { ...one.chat, lined: soon } } : one))
  expect(taskGroups(going, { ...DEFAULT_VIEW, group: 'status' }, now).map(({ name }) => name)).toEqual([
    ...['Working', 'Goes on soon', 'On hold', 'Done'],
  ])
  expect(shown({ group: 'none', sort: 'name' })).toEqual([[null, ['Archive', 'Coupons', 'Login', 'Translate']]])
  expect(shown({ group: 'none', sort: 'name', reversed: true })).toEqual([
    [null, ['Translate', 'Login', 'Coupons', 'Archive']],
  ])
  // The own order is one of projects: tasks go by when they did something then.
  expect(shown({ group: 'none', sort: 'manual', reversed: true })).toEqual([
    [null, ['Coupons', 'Translate', 'Login', 'Archive']],
  ])
  expect(shown({ group: 'none', projects: [docs.id] })).toEqual([[null, ['Translate']]])
  expect(shown({ group: 'none', projects: [docs.id, shop.id] })).toEqual(shown({ group: 'none' }))
  expect(shown({ group: 'status', projects: ['nothing'] })).toEqual([])
  // Under their projects, a filter leaves only its projects, with all their tasks counted.
  const filtered = sidebarProjects([shop, docs], tasks, { ...DEFAULT_VIEW, projects: [docs.id] })
  expect(filtered.map(({ project: of, count }) => [of.name, count])).toEqual([['docs', 2]])
})
