import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { addAccount, connect, temporaryFolder, temporaryRepository } from './helpers.ts'

async function setup() {
  const dataDir = join(temporaryFolder(), 'data')
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(dataDir, { echo, claude: echo, codex: echo, antigravity: echo })
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const repository = temporaryRepository()
  const project = await client.request('project.add', { id: randomUUID(), path: repository })
  const create = (name: string, id: string = randomUUID()) =>
    client.request('workspace.create', { id, projectId: project.id, name })
  return { dataDir, client, repository, project, create }
}

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' })
    .toString()
    .trim()

test('every workspace has its own folder and branch, also when many are made at once', async () => {
  const { dataDir, client, repository, project, create } = await setup()
  const made = await Promise.all(Array.from({ length: 6 }, () => create('Fix the login!')))
  expect(made.map((w) => w.branch).sort()).toEqual([
    'vecdo/fix-the-login',
    ...[2, 3, 4, 5, 6].map((n) => `vecdo/fix-the-login-${n}`),
  ])
  expect(new Set(made.map((w) => w.path)).size).toBe(6)
  for (const { path, branch } of made) {
    expect(path.startsWith(join(dataDir, 'workspaces'))).toBe(true)
    expect(git(path, 'branch', '--show-current')).toBe(branch)
  }
  writeFileSync(join(made[0]?.path ?? '', 'new.txt'), 'x')
  expect(existsSync(join(made[1]?.path ?? '', 'new.txt'))).toBe(false)
  expect(git(repository, 'status', '--porcelain')).toBe('')
  expect(await client.request('workspace.list', { projectId: project.id })).toHaveLength(6)
})

test('a repeated request returns the same workspace', async () => {
  const { create } = await setup()
  const id = randomUUID()
  const [first, second] = await Promise.all([create('Once', id), create('Once', id)])
  expect(second).toEqual(first)
})

test('long names become a few whole words, names in other scripts work', async () => {
  const { create } = await setup()
  expect(await create('Write price.mjs exporting format(n) for kyat')).toMatchObject({
    branch: 'vecdo/write-price-mjs',
  })
  expect(await create('x'.repeat(100))).toMatchObject({ branch: `vecdo/${'x'.repeat(24)}` })
  expect(await create('ဝင်ရောက်မှု ပြင်ရန်')).toMatchObject({ name: 'ဝင်ရောက်မှု ပြင်ရန်', branch: 'vecdo/task' })
})

test('only a repository with a commit can be a project, and it is added once', async () => {
  const { client, repository, project } = await setup()
  const add = (path: string) => client.request('project.add', { id: randomUUID(), path })
  expect(await add(repository)).toEqual(project)
  await expect(add(join(repository, 'missing'))).rejects.toMatchObject({ code: 'not_found' })
  const empty = temporaryFolder()
  await expect(add(empty)).rejects.toMatchObject({ code: 'invalid' })
  git(empty, 'init', '--quiet')
  await expect(add(empty)).rejects.toMatchObject({ code: 'invalid' })
})

test('a moved project gives a clear error', async () => {
  const { client, repository, create } = await setup()
  const workspace = await create('Lost')
  const accountId = await addAccount(client, 'echo')
  const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Lost' })
  renameSync(repository, `${repository}-moved`)
  onTestFinished(() => renameSync(`${repository}-moved`, repository))
  const turn = { id: randomUUID(), chatId: chat.id, accountId, model: 'any', text: 'hi' }
  await expect(client.request('turn.start', turn)).rejects.toThrow('was moved or deleted')
})

test('the same login cannot be added twice', async () => {
  const { client } = await setup()
  const home = temporaryFolder()
  await addAccount(client, 'claude', 'Mine', home)
  await expect(addAccount(client, 'claude', 'Again', home)).rejects.toThrow('already added as "Mine"')
  await addAccount(client, 'codex', 'Other agent', home)
  await expect(addAccount(client, 'claude', 'Typo', join(home, 'missing'))).rejects.toMatchObject({ code: 'not_found' })
})
