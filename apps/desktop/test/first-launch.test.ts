import { join } from 'node:path'
import type { Agent, FoundProject } from '@vecdo/protocol'
import { expect, onTestFinished, test } from 'vitest'
import { echoAdapter } from '../../engine/src/adapters/echo.ts'
import { startEngine } from '../../engine/src/engine.ts'
import { connect, memorySecrets, temporaryFolder, temporaryRepository } from '../../engine/test/helpers.ts'
import {
  agentChoices,
  projectChoices,
  readyNote,
  SHOWN_PROJECTS,
  selectedNote,
  shortPath,
  signIn,
  startUsing,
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
  expect((await client.request('settings.get', {})).askBefore).toEqual({ push: false, publish: true, branch: false })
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
