import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EngineClient } from '@vecdo/client'
import { type Account, type Agent, type FoundProject, RequestError, type Settings } from '@vecdo/protocol'
import { afterEach, expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter } from '../../engine/src/adapter.ts'
import { echoAdapter } from '../../engine/src/adapters/echo.ts'
import { startEngine } from '../../engine/src/engine.ts'
import { connect, memorySecrets, temporaryFolder, temporaryRepository } from '../../engine/test/helpers.ts'
import { updatedFrom } from '../../engine/test/older-database.ts'
import { connectLogin } from '../src/renderer/accounts/connect.ts'
import {
  accountOf,
  ChoiceProblem,
  foundLogins,
  namesOf,
  needsSetup,
  permissionOf,
  projectChoices,
  reservedLocalFamilies,
  SHOWN_PROJECTS,
  selectedNote,
  shortPath,
  startUsing,
} from '../src/renderer/first-launch/plan.ts'
import type { Chosen } from '../src/renderer/first-launch/steps.ts'

const HOUR = 60 * 60 * 1000
const ASK = { push: true, publish: true, branch: false }

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

const agent = (family: Agent['family'], path: string | null, login: Agent['defaultLogin']): Agent => ({
  ...{ family, path, version: path ? '1.0.0' : null },
  defaultLogin: login,
})
const signedIn = (plan: string | null = null) => ({ signedIn: true, email: null, plan })

const found = (name: string, hoursAgo: number, projectId: string | null = null): FoundProject => ({
  ...{ name, path: `/Users/me/Code/${name}`, worktrees: 0, families: ['claude'] },
  ...{ chats: 3, lastUsedAt: Date.now() - hoursAgo * HOUR, projectId },
})

const account = (family: Account['family'], more: Partial<Account> = {}): Account => ({
  ...{ id: crypto.randomUUID(), family, label: family, home: null, kind: 'login', email: null },
  ...{ budget: null, spent: 0, keyHint: null, createdAt: 0, checkedAt: 0, removedAt: null, info: null },
  ...more,
})

test('a CLI that somebody is signed in to can be an account at once, in the order of the app', () => {
  const logins = foundLogins([
    agent('echo', '/bin/echo', signedIn()),
    agent('antigravity', null, null),
    agent('codex', '/bin/codex', signedIn('Plus')),
    agent('claude', '/bin/claude', signedIn('Max')),
  ])
  expect(logins).toMatchObject([
    { family: 'claude', plan: 'Max', use: true },
    { family: 'codex', plan: 'Plus', use: true },
  ])
  expect(new Set(logins.map(({ id }) => id)).size).toBe(2)
  // Signed out, or one that did not answer.
  const out = { signedIn: false, email: null, plan: null }
  expect(foundLogins([agent('claude', '/bin/claude', out), agent('codex', '/bin/codex', null)])).toEqual([])
})

test('such a login is not offered as another account, and another one of its agent gets a folder of its own', () => {
  const [claude, codex] = foundLogins([agent('claude', '/c', signedIn()), agent('codex', '/x', signedIn())])
  if (!claude || !codex) throw new Error('Missing logins')
  expect([...reservedLocalFamilies([claude, { ...codex, use: false }])]).toEqual(['claude'])
  const own = account('claude')
  const other = account('claude', { home: '/Users/me/other' })
  const key = account('claude', { kind: 'key' })
  expect(accountOf(claude, [other, key, own])).toBe(own)
  expect(accountOf(claude, [other, key])).toBeUndefined()
  // Antigravity has one account, wherever Vecdo keeps it.
  const google = account('antigravity', { home: '/Users/me/google' })
  expect(accountOf({ family: 'antigravity' }, [google])).toBe(google)
})

test('the setup comes until it is finished, also after closing it with an account, and never after an update', () => {
  const [open, done] = [{ cliSetupDone: false }, { cliSetupDone: true }]
  const info = { signedIn: true, email: 'me@example.com', plan: null, models: [], limits: [] }
  const mine = account('claude', { info })
  expect(needsSetup([], open, false)).toBe(true)
  // Closed right after the account was connected, before Start.
  expect(needsSetup([mine], open, true)).toBe(true)
  // Who only updated has an account, and this app never showed them the setup.
  expect(needsSetup([mine], open, false)).toBe(false)
  expect(needsSetup([account('claude', { kind: 'key' })], open, false)).toBe(false)
  // Signed out since: the address says that somebody was signed in once.
  expect(needsSetup([account('claude', { email: 'me@example.com' })], open, false)).toBe(false)
  // What a cancelled sign-in leaves is no account.
  expect(needsSetup([account('claude')], open, false)).toBe(true)
  for (const accounts of [[], [mine]])
    for (const begun of [true, false]) expect(needsSetup(accounts, done, begun)).toBe(false)
})

/** A row of the database of 0.1.10, whose last migration this is. */
const OF_0_1_10 = '20261226212102_own_branch'
const DONE = "INSERT INTO setting (key, value) VALUES ('cliSetupDone', 'true');"
const accountRow = (more: { kind?: 'key'; signedIn?: boolean; email?: string }) => {
  const { kind = 'login', signedIn, email } = more
  const info = signedIn !== undefined && { signedIn, email: null, plan: 'Max', models: [], limits: [] }
  const values = [crypto.randomUUID(), 'claude', 'Mine', kind, info && JSON.stringify(info), email]
  const words = values.map((one) => (one ? `'${one}'` : 'NULL')).join(', ')
  return `INSERT INTO account (id, family, label, kind, info, email, created_at) VALUES (${words}, 1);`
}

test.each([
  ['finished the setup of 0.1.10', DONE + accountRow({ signedIn: true })],
  ['finished it, and is signed out now', DONE + accountRow({ signedIn: false })],
  ['finished it, and removed every account since', DONE],
  ['had Vecdo before it had a setup', accountRow({ signedIn: true })],
  ['was signed in once, as only the address says', accountRow({ signedIn: false, email: 'me@example.com' })],
  ['works with an API key alone', accountRow({ kind: 'key' })],
])('who %s never gets the first launch with the update, as their own database says', (_, rows) => {
  const store = updatedFrom(OF_0_1_10, rows)
  expect(needsSetup(store.listAccounts(), store.getSettings(), false)).toBe(false)
})

test('who never got through the setup of 0.1.10 gets the new one', () => {
  for (const rows of ['', accountRow({ signedIn: false })]) {
    const store = updatedFrom(OF_0_1_10, rows)
    expect(needsSetup(store.listAccounts(), store.getSettings(), false)).toBe(true)
  }
})

test('projects come newest first, and the last one, those of the last week and those of Vecdo are ticked', () => {
  const added = crypto.randomUUID()
  const projects = projectChoices([found('old', 24 * 20), found('added', 24 * 30, added), found('new', 2)])
  expect(projects.map(({ name, use, added }) => ({ name, use, added }))).toEqual([
    { name: 'new', use: true, added: false },
    { name: 'old', use: false, added: false },
    { name: 'added', use: true, added: true },
  ])
  expect(projects.at(-1)?.id).toBe(added)
  expect(selectedNote(projects)).toBe('2 of 3 projects')
  expect(SHOWN_PROJECTS).toBe(5)
  // Not used for a while: the last one is still what they would go on with.
  const old = projectChoices([found('older', 24 * 90), found('old', 24 * 60)])
  expect(old.map(({ name, use }) => [name, use])).toEqual([
    ['old', true],
    ['older', false],
  ])
  expect(selectedNote(old.slice(0, 1))).toBe('1 of 1 project')
  expect(shortPath('/Users/me/Code/shop', '/Users/me')).toBe('~/Code/shop')
  expect(shortPath('/Users/meg/shop', '/Users/me')).toBe('/Users/meg/shop')
})

test('their names stand in a sentence, and only a few of them', () => {
  const names = (...all: string[]) => namesOf(all.map((name) => ({ name })))
  expect(names('shop')).toBe('shop')
  expect(names('shop', 'blog')).toBe('shop and blog')
  expect(names('shop', 'blog', 'app')).toBe('shop, blog and app')
  expect(names('shop', 'blog', 'app', 'docs', 'api')).toBe('shop, blog and 3 more')
})

test('Start says of permissions what the user chose, and nothing to an engine from before full permission', () => {
  const settings = (more: Partial<Settings>) => ({ fullPermission: null, answerAfter: null, ...more }) as Settings
  expect(permissionOf(settings({}), 'full')).toEqual({ fullPermission: true, answerAfter: 15 })
  // A time that they set stays.
  expect(permissionOf(settings({ answerAfter: 60 }), 'full')).toEqual({ fullPermission: true })
  expect(permissionOf(settings({}), 'ask')).toEqual({ fullPermission: false })
  const older = settings({})
  delete older.fullPermission
  expect([permissionOf(older, 'full'), permissionOf(null, 'full')]).toEqual([{}, {}])
})

async function engine(adapters: Partial<Record<Account['family'], AgentAdapter>> = {}) {
  const echo = echoAdapter({ delayMs: 0 })
  const running = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: echo, codex: echo, antigravity: echo, ...adapters },
    { secrets: memorySecrets() },
  )
  onTestFinished(() => running.close())
  return connect(running)
}

test('Start turns what is ticked into accounts and projects, once, and begins with the project used last', async () => {
  const client = await engine()
  const [claude, codex] = foundLogins([agent('claude', '/c', signedIn('Max')), agent('codex', '/x', signedIn('Plus'))])
  const [shop, docs, blog] = projectChoices([found('docs', 20), found('shop', 1), found('blog', 24 * 30)])
  if (!claude || !codex || !shop || !docs || !blog) throw new Error('Missing choices')
  const choices = {
    logins: [claude, { ...codex, use: false }],
    projects: [{ ...shop, path: temporaryRepository() }, { ...docs, path: temporaryRepository() }, blog],
    chosen: null,
    askBefore: { push: false, publish: true, branch: false },
    permission: { fullPermission: false },
  }
  expect(await startUsing(client, choices)).toBe(shop.id)
  // Pressing Start again does not add anything twice.
  expect(await startUsing(client, choices)).toBe(shop.id)
  expect(await client.request('account.list', {})).toMatchObject([
    { id: claude.id, family: 'claude', label: 'Claude', home: null, info: { signedIn: true } },
  ])
  // The one used last is the newest, so whatever looks for the newest one finds it: it was the oldest one before.
  const projects = await client.request('project.list', {})
  expect(projects.map(({ id }) => id).toSorted()).toEqual([shop.id, docs.id].toSorted())
  const madeAt = (id: string) => projects.find((project) => project.id === id)?.createdAt ?? 0
  expect(madeAt(shop.id)).toBeGreaterThanOrEqual(madeAt(docs.id))
  expect(await client.request('settings.get', {})).toMatchObject({
    // What the setup does not ask about stays as it is.
    askBefore: { push: false, publish: true, branch: false, backedUp: false, unread: false },
    ...{ fullPermission: false, cliSetupDone: true },
  })
})

test('a found project that is gone since keeps nobody in the setup', async () => {
  const client = await engine()
  const [shop, blog] = projectChoices([found('shop', 1), found('blog', 2)])
  if (!shop || !blog) throw new Error('Missing choices')
  const gone = join(temporaryFolder(), 'gone')
  const start = (projects: (typeof shop)[]) =>
    startUsing(client, { logins: [], projects, chosen: null, askBefore: ASK })
  expect(
    await start([
      { ...shop, path: gone },
      { ...blog, path: temporaryRepository() },
    ]),
  ).toBe(blog.id)
  expect(await client.request('project.list', {})).toMatchObject([{ id: blog.id }])
  expect((await client.request('settings.get', {})).cliSetupDone).toBe(true)
})

/** What Start makes of a choice, with nothing else ticked. */
const begin = (client: EngineClient, chosen: Chosen) =>
  startUsing(client, { logins: [], projects: [], chosen, askBefore: ASK })
const newOne = (name: string, more: Partial<Extract<Chosen, { kind: 'new' }>> = {}): Chosen => ({
  ...{ kind: 'new', id: crypto.randomUUID(), parent: join(temporaryFolder(), 'Projects'), name },
  ...{ git: false, author: null },
  ...more,
})

/** The home folder of a user, whose git has these settings. What is in a temporary folder counts as of the system else. */
function ownHome(settings = '[user]\n\tuseConfigOnly = true\n'): string {
  const home = temporaryFolder()
  writeFileSync(join(home, '.gitconfig'), settings)
  for (const name of ['HOME', 'USERPROFILE']) vi.stubEnv(name, home)
  for (const name of ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_PARAMETERS', 'XDG_CONFIG_HOME']) vi.stubEnv(name, undefined)
  for (const name of ['AUTHOR', 'COMMITTER'].flatMap((who) => [`GIT_${who}_NAME`, `GIT_${who}_EMAIL`]))
    vi.stubEnv(name, undefined)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  return home
}

test('a new folder is made with Start and not before, also in a place that is not there yet', async () => {
  const client = await engine()
  const chosen = newOne('my-first-project')
  const path = join((chosen as { parent: string }).parent, 'my-first-project')
  expect(existsSync(path)).toBe(false)
  expect(await begin(client, chosen)).toBe(chosen.id)
  expect(existsSync(path)).toBe(true)
  // The answer was lost and the user presses again: the same project, and not "is there already".
  expect(await begin(client, chosen)).toBe(chosen.id)
  expect(await client.request('project.list', {})).toMatchObject([{ id: chosen.id, path, git: false }])
})

test('a name that is taken brings the user back, and nothing in that folder is touched', async () => {
  const parent = ownHome()
  const client = await engine()
  mkdirSync(join(parent, 'shop'))
  writeFileSync(join(parent, 'shop', 'idea.txt'), 'A shop\n')
  const why = await begin(client, newOne('shop', { parent })).catch((error: unknown) => error)
  expect(why).toBeInstanceOf(ChoiceProblem)
  expect(why).toMatchObject({
    ...{ message: 'shop is there already. Take another name, or choose that folder.', needsAuthor: false },
  })
  expect(await client.request('project.list', {})).toEqual([])
  expect(readFileSync(join(parent, 'shop', 'idea.txt'), 'utf8')).toBe('A shop\n')
  // They are not through: closing the app now brings the setup again.
  expect((await client.request('settings.get', {})).cliSetupDone).toBe(false)
  // An empty one of that name is as good as a new one.
  mkdirSync(join(parent, 'empty'))
  const empty = newOne('empty', { parent })
  expect(await begin(client, empty)).toBe(empty.id)
})

test('a folder gets git with Start, and who has no name for it yet is asked, with the folder kept', async () => {
  ownHome()
  const client = await engine()
  const author = { name: 'Aye Aye', email: 'ayeaye@example.com' }
  const log = (path: string) =>
    execFileSync('git', ['-C', path, 'log', '--format=%an <%ae>'], { encoding: 'utf8' }).trim()

  const chosen = newOne('shop', { git: true })
  const path = join((chosen as { parent: string }).parent, 'shop')
  const why = await begin(client, chosen).catch((error: unknown) => error)
  expect(why).toBeInstanceOf(ChoiceProblem)
  expect(why).toMatchObject({ needsAuthor: true })
  expect(existsSync(join(path, '.git'))).toBe(false)
  // The same choice with a name goes on with the folder that is there by now.
  expect(await begin(client, { ...chosen, author } as Chosen)).toBe(chosen.id)
  expect(log(path)).toBe('Aye Aye <ayeaye@example.com>')

  // One of the user with files in it, all of which are in its first version.
  const mine = temporaryFolder()
  writeFileSync(join(mine, 'idea.txt'), 'A shop\n')
  const here = { kind: 'here', id: crypto.randomUUID(), path: mine, name: 'mine', git: false } as const
  expect(await begin(client, { ...here, connects: true, author })).toBe(here.id)
  expect(execFileSync('git', ['-C', mine, 'ls-files'], { encoding: 'utf8' }).trim()).toBe('idea.txt')
  // And one that the user wants as it is stays without.
  const plain = temporaryFolder()
  const asIs = { kind: 'here', id: crypto.randomUUID(), path: plain, name: 'plain', git: false } as const
  expect(await begin(client, { ...asIs, connects: false, author: null })).toBe(asIs.id)
  expect(existsSync(join(plain, '.git'))).toBe(false)
})

test('nobody waits in the setup for a repository, which is their project once it is here', async () => {
  const theirs = temporaryRepository()
  const client = await engine()
  const chosen: Chosen = {
    ...{ kind: 'clone', id: crypto.randomUUID(), url: `file://${theirs}`, name: 'shop' },
    parent: join(temporaryFolder(), 'Projects'),
  }
  expect(await begin(client, chosen)).toBe(chosen.id)
  expect((await client.request('settings.get', {})).cliSetupDone).toBe(true)
  await vi.waitFor(
    async () =>
      expect(await client.request('project.list', {})).toMatchObject([
        { id: chosen.id, path: join(chosen.parent, 'shop'), git: true },
      ]),
    { timeout: 20_000 },
  )
})

/** An engine that answers with these, and never the methods in `hangs`. */
function pretended(answers: Record<string, unknown>, hangs: readonly string[] = []) {
  const asked: string[] = []
  const request = (method: string) => {
    asked.push(method)
    if (hangs.includes(method)) return new Promise(() => {})
    const answer = answers[method]
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer ?? null)
  }
  return { client: { request } as unknown as EngineClient, asked }
}

test('a CLI that fails or does not answer after it became an account keeps nobody in the setup', async () => {
  let isBroken = true
  const claude = {
    ...echoAdapter({ delayMs: 0 }),
    check: async () => {
      if (isBroken) throw new Error('Not now')
      return { signedIn: true, email: null, plan: 'Max', models: [], limits: [] }
    },
  }
  const client = await engine({ claude })
  const logins = foundLogins([agent('claude', '/c', signedIn('Max'))])
  await startUsing(client, { logins, projects: [], chosen: null, askBefore: ASK })
  expect(await client.request('account.list', {})).toHaveLength(1)
  expect((await client.request('settings.get', {})).cliSetupDone).toBe(true)
  isBroken = false

  vi.useFakeTimers()
  const { client: slow, asked } = pretended({}, ['account.check'])
  let isDone = false
  const start = startUsing(slow, { logins, projects: [], chosen: null, askBefore: ASK }).then(() => {
    isDone = true
  })
  await vi.advanceTimersByTimeAsync(4_900)
  expect([isDone, asked.at(-1)]).toEqual([false, 'settings.set'])
  await vi.advanceTimersByTimeAsync(200)
  await start
  expect(isDone).toBe(true)
})

test('a connection that is lost says nothing of what the user chose', async () => {
  const lost = new Error('The connection to the engine was closed')
  const [shop] = projectChoices([found('shop', 1)])
  if (!shop) throw new Error('Missing choice')
  const { client } = pretended({ 'project.list': [], 'project.add': lost })
  const begun = (chosen: Chosen | null, projects = [shop]) =>
    startUsing(client, { logins: [], projects, chosen, askBefore: ASK }).catch((error: unknown) => error)
  // Not left out silently, as one that the engine refused.
  expect(await begun(null)).toBe(lost)
  expect(await begun(newOne('shop'), [])).toBe(lost)
  const { client: refuses } = pretended({
    ...{ 'project.list': [], 'project.add': new RequestError('invalid', 'No folder there') },
  })
  await expect(startUsing(refuses, { logins: [], projects: [shop], chosen: null, askBefore: ASK })).resolves.toBeNull()
  await expect(begin(refuses, newOne('shop'))).rejects.toMatchObject({ message: 'No folder there', needsAuthor: false })
})

test('Connect uses a local login once, and the next account signs in once in a separate folder', async () => {
  let prompts = 0
  const echo = echoAdapter({ delayMs: 0 })
  const loggedIn = new Set<string | null>([null])
  const codex = {
    ...echo,
    login: async (account: Account) => {
      prompts++
      loggedIn.add(account.home)
    },
    check: async (account: Account) => ({
      signedIn: loggedIn.has(account.home),
      email: null,
      plan: null,
      models: [],
      limits: [],
    }),
  }
  const running = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: echo, codex, antigravity: echo },
    { secrets: memorySecrets() },
  )
  onTestFinished(() => running.close())
  const client = await connect(running)
  const first = await connectLogin(client, crypto.randomUUID(), 'codex')
  expect(first).toMatchObject({ label: 'Codex', home: null, info: { signedIn: true } })
  expect(prompts).toBe(0)
  const id = crypto.randomUUID()
  const second = await connectLogin(client, id, 'codex')
  expect(second.home).toBeTruthy()
  expect(second.info?.signedIn).toBe(true)
  expect((await connectLogin(client, id, 'codex')).id).toBe(id)
  expect(prompts).toBe(1)
  expect(await client.request('account.list', {})).toHaveLength(2)
  expect((await client.request('account.rename', { id, label: 'Work' })).label).toBe('Work')
})

test('a failed CLI check never opens another login prompt', async () => {
  const echo = echoAdapter({ delayMs: 0 })
  let prompts = 0
  let offline = true
  const codex = {
    ...echo,
    login: async () => {
      prompts++
    },
    check: async () => {
      if (offline) throw new Error('Check failed')
      return { signedIn: true, email: null, plan: null, models: [], limits: [] }
    },
  }
  const running = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: echo, codex, antigravity: echo },
    { secrets: memorySecrets() },
  )
  onTestFinished(() => running.close())
  const client = await connect(running)
  const id = crypto.randomUUID()
  await expect(connectLogin(client, id, 'codex')).rejects.toThrow('Check failed')
  offline = false
  expect((await connectLogin(client, id, 'codex')).info?.signedIn).toBe(true)
  expect(prompts).toBe(0)
  expect(await client.request('account.list', {})).toHaveLength(1)
})

test('connectLogin never reuses an ID registered under another provider', async () => {
  const echo = echoAdapter({ delayMs: 0 })
  let claudeChecks = 0
  let claudeLogins = 0
  const claude = {
    ...echo,
    login: async () => {
      claudeLogins++
      throw new RequestError('unauthorized', 'Claude login failed')
    },
    check: async () => {
      claudeChecks++
      return { signedIn: false, email: null, plan: null, models: [], limits: [] }
    },
  }
  const codex = {
    ...echo,
    check: async () => ({ signedIn: true, email: 'codex@example.com', plan: null, models: [], limits: [] }),
  }
  const running = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude, codex, antigravity: echo },
    { secrets: memorySecrets() },
  )
  onTestFinished(() => running.close())
  const client = await connect(running)
  const sharedId = crypto.randomUUID()
  await expect(connectLogin(client, sharedId, 'claude')).rejects.toThrow('Claude login failed')

  const checksBefore = claudeChecks
  const loginsBefore = claudeLogins
  const connected = await connectLogin(client, sharedId, 'codex')
  expect(claudeChecks).toBe(checksBefore)
  expect(claudeLogins).toBe(loginsBefore)
  expect(connected.family).toBe('codex')
  expect(connected.id).not.toBe(sharedId)
  expect(connected.home).toBeNull()
  expect(connected.info?.signedIn).toBe(true)
})

test('reopening connectLogin after a failed first sign-in reuses the unfinished local login when terminal finishes late', async () => {
  const echo = echoAdapter({ delayMs: 0 })
  let prompts = 0
  let signedIn = false
  const codex = {
    ...echo,
    login: async () => {
      prompts++
      throw new RequestError('unauthorized', 'Cancelled')
    },
    check: async () => ({ signedIn, email: signedIn ? 'me@example.com' : null, plan: null, models: [], limits: [] }),
  }
  const running = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: echo, codex, antigravity: echo },
    { secrets: memorySecrets() },
  )
  onTestFinished(() => running.close())
  const client = await connect(running)
  const id1 = crypto.randomUUID()
  await expect(connectLogin(client, id1, 'codex')).rejects.toThrow('Cancelled')
  expect(prompts).toBe(1)

  signedIn = true
  const id2 = crypto.randomUUID()
  const recovered = await connectLogin(client, id2, 'codex')
  expect(recovered.id).toBe(id1)
  expect(recovered.home).toBeNull()
  expect(recovered.info?.signedIn).toBe(true)
  expect(prompts).toBe(1)
  expect(await client.request('account.list', {})).toHaveLength(1)
})

test('reopening connectLogin after a failed first sign-in reuses the unfinished local login for the retry', async () => {
  const echo = echoAdapter({ delayMs: 0 })
  let signedIn = false
  let failLogin = true
  const codex = {
    ...echo,
    login: async () => {
      if (failLogin) throw new RequestError('unauthorized', 'Timed out')
      signedIn = true
    },
    check: async () => ({ signedIn, email: signedIn ? 'me@example.com' : null, plan: null, models: [], limits: [] }),
  }
  const running = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: echo, codex, antigravity: echo },
    { secrets: memorySecrets() },
  )
  onTestFinished(() => running.close())
  const client = await connect(running)
  const id1 = crypto.randomUUID()
  await expect(connectLogin(client, id1, 'codex')).rejects.toThrow('Timed out')

  failLogin = false
  const id2 = crypto.randomUUID()
  const recovered = await connectLogin(client, id2, 'codex')
  expect(recovered.id).toBe(id1)
  expect(recovered.home).toBeNull()
  expect(recovered.info?.signedIn).toBe(true)
  expect(await client.request('account.list', {})).toHaveLength(1)
})

test('reopening connectLogin for a one-login adapter after failure reuses the unfinished account', async () => {
  const echo = echoAdapter({ delayMs: 0 })
  let signedIn = false
  let failLogin = true
  const antigravity = {
    ...echo,
    hasOneLogin: true,
    ownLoginFolder: true,
    login: async () => {
      if (failLogin) throw new RequestError('unauthorized', 'Browser closed')
      signedIn = true
    },
    check: async () => ({ signedIn, email: signedIn ? 'one@example.com' : null, plan: null, models: [], limits: [] }),
  }
  const running = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: echo, codex: echo, antigravity },
    { secrets: memorySecrets() },
  )
  onTestFinished(() => running.close())
  const client = await connect(running)
  const id1 = crypto.randomUUID()
  await expect(connectLogin(client, id1, 'antigravity')).rejects.toThrow('Browser closed')

  failLogin = false
  const id2 = crypto.randomUUID()
  const recovered = await connectLogin(client, id2, 'antigravity')
  expect(recovered.id).toBe(id1)
  expect(recovered.info?.signedIn).toBe(true)
  expect(await client.request('account.list', {})).toHaveLength(1)
})

test('connectLogin does not hijack an existing primary account that previously signed in with an email', async () => {
  const echo = echoAdapter({ delayMs: 0 })
  let signedIn = true
  const codex = {
    ...echo,
    login: async () => {
      signedIn = true
    },
    check: async () => ({
      signedIn,
      email: signedIn ? 'old@example.com' : null,
      plan: null,
      models: [],
      limits: [],
    }),
  }
  const running = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: echo, codex, antigravity: echo },
    { secrets: memorySecrets() },
  )
  onTestFinished(() => running.close())
  const client = await connect(running)
  const firstId = crypto.randomUUID()
  const first = await connectLogin(client, firstId, 'codex')
  expect(first.email).toBe('old@example.com')

  signedIn = false
  await client.request('account.check', { id: firstId })
  signedIn = true

  const secondId = crypto.randomUUID()
  const second = await connectLogin(client, secondId, 'codex')
  expect(second.id).toBe(secondId)
  expect(second.home).toBeTruthy()
  expect(await client.request('account.list', {})).toHaveLength(2)
})
