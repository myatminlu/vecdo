import { join } from 'node:path'
import { type Account, type Agent, type FoundProject, RequestError } from '@vecdo/protocol'
import { expect, onTestFinished, test } from 'vitest'
import { echoAdapter } from '../../engine/src/adapters/echo.ts'
import { startEngine } from '../../engine/src/engine.ts'
import { connect, memorySecrets, temporaryFolder, temporaryRepository } from '../../engine/test/helpers.ts'
import { connectLogin } from '../src/renderer/accounts/connect.ts'
import {
  agentChoices,
  projectChoices,
  readyNote,
  reservedLocalFamilies,
  SHOWN_PROJECTS,
  selectedNote,
  shortPath,
  signIn,
  startUsing,
  withAddedLogin,
  withPicked,
} from '../src/renderer/first-launch/plan.ts'

const HOUR = 60 * 60 * 1000

const agent = (family: Agent['family'], path: string | null, login: Agent['defaultLogin']): Agent => ({
  ...{ family, path, version: path ? '1.0.0' : null },
  defaultLogin: login,
})

const found = (name: string, hoursAgo: number, projectId: string | null = null): FoundProject => ({
  ...{ name, path: `/Users/me/Code/${name}`, worktrees: 0, families: ['claude'] },
  ...{ chats: 3, lastUsedAt: Date.now() - hoursAgo * HOUR, projectId },
})

test('each agent shows what it needs: ready when signed in, else sign in or install', () => {
  const agents = agentChoices([
    agent('echo', '/bin/echo', { signedIn: true, email: null, plan: null }),
    agent('antigravity', null, null),
    agent('codex', '/bin/codex', { signedIn: false, email: null, plan: null }),
    agent('claude', '/bin/claude', { signedIn: true, email: 'me@example.com', plan: 'Max' }),
  ])
  expect(agents.map(({ family, state, detail, use, label }) => ({ family, state, detail, use, label }))).toEqual([
    { family: 'claude', state: 'ready', detail: 'Signed in, Max plan', use: true, label: 'Claude' },
    { family: 'codex', state: 'sign-in', detail: 'Not signed in', use: false, label: 'Codex' },
    { family: 'antigravity', state: 'install', detail: 'Not installed', use: false, label: 'Antigravity' },
  ])
  expect(readyNote(agents)).toBe('1 of 3 ready')
  expect(new Set(agents.map(({ id }) => id)).size).toBe(3)
  expect(agentChoices([agent('claude', '/bin/claude', null)])[0]).toMatchObject({
    state: 'sign-in',
    detail: 'Did not answer',
  })
})

test('projects come newest first, and those of the last week or added already are ticked', () => {
  const projects = projectChoices([
    found('old', 24 * 20),
    found('added', 24 * 30, crypto.randomUUID()),
    found('new', 2),
  ])
  expect(projects.map(({ name, use, added }) => ({ name, use, added }))).toEqual([
    { name: 'new', use: true, added: false },
    { name: 'old', use: false, added: false },
    { name: 'added', use: true, added: true },
  ])
  expect(selectedNote(projects)).toBe('2 of 3 selected')
  expect(SHOWN_PROJECTS).toBe(5)

  // A picked folder is added at once, so it is known whether it has git, and it comes first.
  const picked = { id: crypto.randomUUID(), name: 'notes', path: '/Users/me/notes', git: false }
  const withNotes = withPicked(projects, {
    ...picked,
    branch: null,
    usedAt: null,
    createdAt: 0,
    repositories: [],
    hiddenAt: null,
    access: 'guarded',
    computer: false,
  })
  expect(withNotes[0]).toMatchObject({ name: 'notes', git: false, use: true, added: true, lastUsedAt: null })
  const again = withPicked(withNotes, {
    ...picked,
    branch: null,
    usedAt: null,
    createdAt: 0,
    repositories: [],
    hiddenAt: null,
    access: 'guarded',
    computer: false,
  })
  expect(again).toHaveLength(4)
  expect(shortPath('/Users/me/Code/shop', '/Users/me')).toBe('~/Code/shop')
  expect(shortPath('/Users/meg/shop', '/Users/me')).toBe('/Users/meg/shop')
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

test('starting turns the ticked logins into accounts and the ticked folders into projects, once', async () => {
  const client = await engine()
  const [claude, codex, antigravity] = agentChoices([
    agent('claude', '/bin/claude', { signedIn: true, email: null, plan: 'Max' }),
    agent('codex', '/bin/codex', { signedIn: true, email: null, plan: 'Plus' }),
    agent('antigravity', null, null),
  ])
  const [shop, blog] = projectChoices([found('shop', 1), found('blog', 24 * 30)])
  if (!claude || !codex || !antigravity || !shop || !blog) throw new Error('Missing choices')
  const choices = {
    agents: [{ ...claude, label: '  Work ' }, { ...codex, use: false }, antigravity],
    projects: [{ ...shop, path: temporaryRepository() }, blog],
    askBefore: { push: false, publish: true, branch: false },
  }
  await startUsing(client, choices)
  // Pressing Start again does not add anything twice.
  await startUsing(client, choices)
  expect(await client.request('account.list', {})).toMatchObject([
    { id: claude.id, family: 'claude', label: 'Work', home: null },
  ])
  expect(await client.request('project.list', {})).toMatchObject([{ id: shop.id, git: true }])
  expect((await client.request('settings.get', {})).askBefore).toEqual({
    ...{ push: false, publish: true, branch: false },
    // What the first launch does not ask about stays as it is.
    backedUp: false,
    unread: false,
  })
})

test('signing in makes an account of the login, which goes away again when it is unticked', async () => {
  const client = await engine()
  const [codex] = agentChoices([agent('codex', '/bin/codex', { signedIn: false, email: null, plan: null })])
  if (!codex) throw new Error('Missing choice')
  const signed = await signIn(client, codex)
  expect(signed).toMatchObject({ state: 'ready', use: true, added: true, detail: 'Signed in' })
  expect(await client.request('account.list', {})).toMatchObject([{ id: codex.id, family: 'codex', label: 'Codex' }])

  await startUsing(client, {
    agents: [{ ...signed, use: false }],
    projects: [],
    askBefore: { push: true, publish: true, branch: false },
  })
  expect(await client.request('account.list', {})).toEqual([])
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

test('reservedLocalFamilies and withAddedLogin keep FirstLaunch staged and dialog logins aligned', () => {
  const choices = agentChoices([
    agent('claude', '/bin/claude', { signedIn: true, email: 'c@example.com', plan: 'Max' }),
    agent('codex', '/bin/codex', { signedIn: false, email: null, plan: null }),
    agent('antigravity', '/bin/agy', { signedIn: true, email: 'a@example.com', plan: 'Pro' }),
  ])
  expect([...reservedLocalFamilies(null)]).toEqual([])
  expect([...reservedLocalFamilies(choices)].sort()).toEqual(['antigravity', 'claude'])

  const [claudeChoice, codexChoice, agyChoice] = choices
  if (!claudeChoice || !codexChoice || !agyChoice) throw new Error('Choices expected')
  const unticked = [{ ...claudeChoice, use: false }, codexChoice, { ...agyChoice, added: true }]
  expect([...reservedLocalFamilies(unticked)]).toEqual([])

  const baseAccount = (family: Account['family'], home: string | null): Account => ({
    ...{ id: crypto.randomUUID(), family, label: family === 'codex' ? 'Codex' : 'Extra', home, kind: 'login' },
    ...{ budget: null, spent: 0, keyHint: null, createdAt: 0, checkedAt: 0, removedAt: null },
    info: { signedIn: true, email: 'user@example.com', plan: 'Plus', models: [], limits: [] },
  })

  // A separate login (home !== null) for Codex does not overwrite the local Codex row.
  const afterSeparate = withAddedLogin(choices, baseAccount('codex', '/tmp/accounts/extra'))
  expect(afterSeparate.find((a) => a.family === 'codex')).toMatchObject({ added: false, state: 'sign-in', use: false })

  // A local Codex login updates the Codex row to ready, checked, and added with its persisted id.
  const localCodex = baseAccount('codex', null)
  const afterLocal = withAddedLogin(choices, localCodex)
  expect(afterLocal.find((a) => a.family === 'codex')).toMatchObject({
    id: localCodex.id,
    added: true,
    state: 'ready',
    use: true,
    detail: 'Signed in, Plus plan',
  })

  // An Antigravity login with ownLoginFolder (home !== null) still updates the Antigravity row.
  const ownAgy = baseAccount('antigravity', '/tmp/accounts/agy')
  const afterAgy = withAddedLogin(choices, ownAgy)
  expect(afterAgy.find((a) => a.family === 'antigravity')).toMatchObject({
    id: ownAgy.id,
    added: true,
    state: 'ready',
    use: true,
  })
})

test('startUsing tolerates transient account.check failure and marks added agents immediately so retry can remove them', async () => {
  const echo = echoAdapter({ delayMs: 0 })
  let failChecks = true
  const claude = {
    ...echo,
    check: async () => {
      if (failChecks) throw new Error('Transient check error')
      return { signedIn: true, email: null, plan: 'Max', models: [], limits: [] }
    },
  }
  const running = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude, codex: echo, antigravity: echo },
    { secrets: memorySecrets() },
  )
  onTestFinished(() => running.close())
  const client = await connect(running)

  const [claudeChoice] = agentChoices([agent('claude', '/bin/claude', { signedIn: true, email: null, plan: 'Max' })])
  if (!claudeChoice) throw new Error('Choice expected')

  const addedIds: string[] = []
  const removedIds: string[] = []
  await startUsing(client, {
    agents: [claudeChoice],
    projects: [],
    askBefore: { push: true, publish: true, branch: false },
    onAgentAdded: (id) => addedIds.push(id),
  })
  expect(addedIds).toEqual([claudeChoice.id])
  expect(await client.request('account.list', {})).toHaveLength(1)
  expect((await client.request('settings.get', {})).cliSetupDone).toBe(true)

  // If a later step fails after codex was added, retrying with codex unchecked removes it cleanly.
  const [codexChoice] = agentChoices([agent('codex', '/bin/codex', { signedIn: true, email: null, plan: 'Plus' })])
  if (!codexChoice) throw new Error('Choice expected')
  const codexAdded: string[] = []
  await expect(
    startUsing(client, {
      agents: [codexChoice],
      projects: [
        {
          id: crypto.randomUUID(),
          name: 'missing',
          path: join(temporaryFolder(), 'does-not-exist'),
          git: false,
          worktrees: 0,
          families: [],
          chats: 0,
          lastUsedAt: null,
          use: true,
          added: false,
        },
      ],
      askBefore: { push: true, publish: true, branch: false },
      onAgentAdded: (id) => codexAdded.push(id),
    }),
  ).rejects.toThrow()
  expect(codexAdded).toEqual([codexChoice.id])
  expect(await client.request('account.list', {})).toHaveLength(2)

  // If codex is then unchecked and removed before a failing step, onAgentRemoved mints a fresh id so
  // re-checking codex and retrying creates a new active account rather than hitting the soft-deleted row.
  failChecks = false
  let nextCodexId = ''
  await expect(
    startUsing(client, {
      agents: [{ ...codexChoice, added: true, use: false }],
      projects: [
        {
          id: crypto.randomUUID(),
          name: 'missing',
          path: join(temporaryFolder(), 'does-not-exist'),
          git: false,
          worktrees: 0,
          families: [],
          chats: 0,
          lastUsedAt: null,
          use: true,
          added: false,
        },
      ],
      askBefore: { push: true, publish: true, branch: false },
      onAgentRemoved: (id, nextId) => {
        removedIds.push(id)
        nextCodexId = nextId
      },
    }),
  ).rejects.toThrow()
  expect(removedIds).toEqual([codexChoice.id])
  expect(nextCodexId).toBeTruthy()
  expect(nextCodexId).not.toBe(codexChoice.id)
  expect(await client.request('account.list', {})).toHaveLength(1)

  await startUsing(client, {
    agents: [{ ...codexChoice, id: nextCodexId, added: false, use: true }],
    projects: [],
    askBefore: { push: true, publish: true, branch: false },
  })
  expect(await client.request('account.list', {})).toHaveLength(2)
})
