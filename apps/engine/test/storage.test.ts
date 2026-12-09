import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { builtIn } from '../src/storage.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  notOnWindowsYet,
  temporaryFolder,
  temporaryRepository,
} from './helpers.ts'

// The page of the storage: what Vecdo's own folder takes, by project and task, and freeing it without losing work.

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' })
    .toString()
    .trim()

/** A file of about `kilobytes`, which the disk cannot make smaller. */
const big = (path: string, kilobytes: number) => {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, Buffer.alloc(kilobytes * 1024, 1))
}

async function setup(options: { unusedMs?: number } = {}) {
  const dataDir = join(temporaryFolder(), 'data')
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(dataDir, { echo, claude: echo, codex: echo, antigravity: echo }, options)
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  await client.request('settings.set', { review: false })
  const accountId = await addAccount(client, 'echo')
  const repository = temporaryRepository()
  writeFileSync(join(repository, '.gitignore'), 'node_modules/\ndist/\n')
  mkdirSync(join(repository, 'build'))
  writeFileSync(join(repository, 'build', 'script.sh'), 'echo build\n')
  git(repository, 'add', '-A')
  git(repository, 'commit', '--quiet', '-m', 'Ignore')
  const project = await client.request('project.add', { id: randomUUID(), path: repository })
  const task = async (name: string) => {
    const workspace = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name })
    const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: name })
    const events = await collect(client, chat.id)
    return { workspace, chat, events }
  }
  const say = (chatId: string, text: string) =>
    client.request('turn.start', { id: randomUUID(), chatId, accountId, model: 'any', text })
  return { dataDir, client, project, task, say }
}

notOnWindowsYet(
  'it measures each task with what an install or a build makes again, and frees that without touching the code',
  async () => {
    const { client, project, task, say } = await setup()
    const { workspace, chat, events } = await task('Shop')
    await say(chat.id, 'Hello')
    await ended(events)
    big(join(workspace.path, 'node_modules', 'react', 'index.js'), 300)
    big(join(workspace.path, 'apps', 'web', 'node_modules', 'next', 'index.js'), 200)
    big(join(workspace.path, 'dist', 'app.js'), 100)
    big(join(workspace.path, 'src', 'app.ts'), 50)
    // The repository has a folder named build: it is code, not something built.
    expect((await builtIn(workspace.path)).map((path) => path.slice(workspace.path.length + 1)).sort()).toEqual([
      'apps/web/node_modules',
      'dist',
      'node_modules',
    ])

    const measured = await client.request('storage.get', {})
    const [shop] = measured.projects
    expect(shop?.projectId).toBe(project.id)
    const [own] = shop?.tasks ?? []
    expect(own).toMatchObject({ workspaceId: workspace.id, busy: false })
    expect(own?.built).toBeGreaterThanOrEqual(600 * 1024)
    expect(own?.bytes).toBeGreaterThan(own?.built ?? 0)
    expect(shop?.backups).toBeGreaterThan(0)
    expect(measured.bytes).toBeGreaterThanOrEqual(own?.bytes ?? 0)
    expect(measured.free).toBeGreaterThan(0)

    const { freed } = await client.request('storage.clean', { what: 'built' })
    expect(freed).toBeGreaterThanOrEqual(600 * 1024)
    expect(existsSync(join(workspace.path, 'node_modules'))).toBe(false)
    expect(existsSync(join(workspace.path, 'apps', 'web', 'node_modules'))).toBe(false)
    expect(existsSync(join(workspace.path, 'dist'))).toBe(false)
    expect(existsSync(join(workspace.path, 'src', 'app.ts'))).toBe(true)
    expect(existsSync(join(workspace.path, 'build', 'script.sh'))).toBe(true)
  },
)

test('a task that works or waits keeps its folder as it is', async () => {
  const { client, task, say } = await setup()
  const { workspace, chat } = await task('Waits')
  big(join(workspace.path, 'node_modules', 'a.js'), 100)
  await say(chat.id, 'ask Go on? | Yes | No')
  // When many tests run at once, an agent takes a while to ask.
  await vi.waitFor(async () => expect((await client.request('decision.list', { status: 'waiting' })).length).toBe(1), {
    timeout: 10_000,
  })
  const measured = await client.request('storage.get', {})
  expect(measured.projects[0]?.tasks[0]).toMatchObject({ workspaceId: workspace.id, busy: true })
  expect(await client.request('storage.clean', { what: 'built' })).toEqual({ freed: 0 })
  expect(existsSync(join(workspace.path, 'node_modules', 'a.js'))).toBe(true)
})

test('copies of the database and old logs go; the database and new logs stay', async () => {
  const { dataDir, client } = await setup()
  big(join(dataDir, 'data.db.before-15-18'), 64)
  const old = join(dataDir, 'logs', 'old.jsonl')
  big(old, 32)
  const tenDays = Date.now() / 1000 - 10 * 24 * 60 * 60
  utimesSync(old, tenDays, tenDays)
  big(join(dataDir, 'logs', 'new.jsonl'), 16)
  const measured = await client.request('storage.get', {})
  expect(measured.copies).toBeGreaterThanOrEqual(64 * 1024)
  expect(measured.oldLogs).toBe(32 * 1024)
  expect(measured.database).toBeGreaterThan(0)

  expect((await client.request('storage.clean', { what: 'copies' })).freed).toBeGreaterThanOrEqual(64 * 1024)
  expect((await client.request('storage.clean', { what: 'logs' })).freed).toBeGreaterThanOrEqual(32 * 1024)
  expect(existsSync(join(dataDir, 'data.db.before-15-18'))).toBe(false)
  expect(existsSync(old)).toBe(false)
  expect(existsSync(join(dataDir, 'logs', 'new.jsonl'))).toBe(true)
  expect(existsSync(join(dataDir, 'data.db'))).toBe(true)
  expect(await client.request('storage.clean', { what: 'backups' })).toEqual({ freed: expect.any(Number) })
})

test('tasks nobody uses are archived, which frees their folders and keeps their work', async () => {
  const { client, task } = await setup({ unusedMs: 0 })
  const { workspace } = await task('Old')
  big(join(workspace.path, 'notes.txt'), 50)
  const { freed } = await client.request('storage.clean', { what: 'unused' })
  expect(freed).toBeGreaterThanOrEqual(50 * 1024)
  expect(existsSync(workspace.path)).toBe(false)
  const [archived] = await client.request('workspace.list', {})
  expect(archived?.archivedAt).toEqual(expect.any(Number))
  // An archived task has no folder to measure.
  expect((await client.request('storage.get', {})).projects[0]?.tasks).toEqual([])
  await client.request('workspace.restore', { id: workspace.id })
  expect(existsSync(join(workspace.path, 'notes.txt'))).toBe(true)
})
