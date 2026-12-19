import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { builtIn } from '../src/storage.ts'
import { addAccount, collect, connect, ended, temporaryFolder, temporaryRepository } from './helpers.ts'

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

async function setup(options: { unusedMs?: number; finished?: { afterMs?: number; everyMs?: number } } = {}) {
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
  return { dataDir, client, project, repository, task, say }
}

test('it measures each task with what an install or a build makes again, and frees that without touching the code', async () => {
  const { client, project, task, say } = await setup()
  const { workspace, chat, events } = await task('Shop')
  await say(chat.id, 'Hello')
  await ended(events)
  big(join(workspace.path, 'node_modules', 'react', 'index.js'), 300)
  big(join(workspace.path, 'apps', 'web', 'node_modules', 'next', 'index.js'), 200)
  big(join(workspace.path, 'dist', 'app.js'), 100)
  big(join(workspace.path, 'src', 'app.ts'), 50)
  // The repository has a folder named build: it is code, not something built.
  const inTask = (path: string) => relative(workspace.path, path).split(sep).join('/')
  expect((await builtIn(workspace.path)).map(inTask).sort()).toEqual(['apps/web/node_modules', 'dist', 'node_modules'])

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
})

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

/** What a task did, merged into the main branch of the repository as GitHub does: all its commits as one. */
function merge(repository: string, branch: string) {
  git(repository, 'merge', '--quiet', '--squash', branch)
  git(repository, 'commit', '--quiet', '-m', `Merge ${branch}`)
}

function commit(folder: string, file: string) {
  writeFileSync(join(folder, file), `${file}\n`)
  git(folder, 'add', file)
  git(folder, 'commit', '--quiet', '-m', `Add ${file}`)
}

test('a task is finished when all its work is in the main branch, and else it says what would be missed', async () => {
  const { client, project, repository, task, say } = await setup()
  writeFileSync(join(repository, '.gitignore'), 'node_modules/\ndist/\n.env\ndata/\n')
  git(repository, 'commit', '--quiet', '-am', 'Ignore more')
  writeFileSync(join(repository, '.env'), 'KEY=1\n')

  const merged = await task('Merged')
  commit(merged.workspace.path, 'merged.txt')
  merge(repository, merged.workspace.branch)
  // The same .env as in the project, packages and a build are no loss.
  writeFileSync(join(merged.workspace.path, '.env'), 'KEY=1\n')
  big(join(merged.workspace.path, 'node_modules', 'a.js'), 100)

  const ahead = await task('Ahead')
  commit(ahead.workspace.path, 'one.txt')
  commit(ahead.workspace.path, 'two.txt')
  writeFileSync(join(ahead.workspace.path, 'three.txt'), 'not committed')

  const data = await task('Data')
  commit(data.workspace.path, 'data.txt')
  merge(repository, data.workspace.branch)
  big(join(data.workspace.path, 'data', 'orders.db'), 10)
  writeFileSync(join(data.workspace.path, '.env'), 'KEY=2\n')

  const fresh = await task('Fresh')
  const works = await task('Works')
  await say(works.chat.id, 'ask Go on? | Yes | No')
  await vi.waitFor(async () => expect((await client.request('decision.list', { status: 'waiting' })).length).toBe(1), {
    timeout: 10_000,
  })

  const { tasks, working } = await client.request('storage.finished', { projectId: project.id })
  expect(working).toBe(1)
  const of = (id: string) => tasks.find(({ workspaceId }) => workspaceId === id)
  expect(tasks[0]?.workspaceId).toBe(merged.workspace.id)
  expect(of(merged.workspace.id)).toMatchObject({ finished: true, changed: true, commits: 0, files: 0, onlyHere: [] })
  expect(of(merged.workspace.id)?.bytes).toBeGreaterThanOrEqual(100 * 1024)
  expect(of(ahead.workspace.id)).toMatchObject({ finished: false, commits: 2, files: 1 })
  expect(of(data.workspace.id)).toMatchObject({ finished: false, commits: 0, onlyHere: ['.env', 'data/'] })
  // It did nothing, but it was made just now: it may be about to begin.
  expect(of(fresh.workspace.id)).toMatchObject({ finished: false, changed: false, unknown: false })
  expect(of(works.workspace.id)).toBeUndefined()
})

test('finished tasks go by themselves only when the user turned that on, and one brought back stays', async () => {
  const { client, repository, task } = await setup({ finished: { afterMs: 1_500, everyMs: 200 } })
  const done = await task('Done')
  commit(done.workspace.path, 'done.txt')
  merge(repository, done.workspace.branch)
  const open = await task('Open')
  commit(open.workspace.path, 'open.txt')
  await new Promise((resolve) => setTimeout(resolve, 2_000))
  expect(existsSync(done.workspace.path)).toBe(true)

  await client.request('settings.set', { cleanUpFinished: true })
  const archivedAt = async () =>
    (await client.request('workspace.list', {})).find(({ id }) => id === done.workspace.id)?.archivedAt
  await vi.waitFor(async () => expect(await archivedAt()).toEqual(expect.any(Number)), { timeout: 10_000 })
  expect(existsSync(done.workspace.path)).toBe(false)
  expect(existsSync(open.workspace.path)).toBe(true)

  await client.request('settings.set', { cleanUpFinished: false })
  const before = Date.now()
  await client.request('workspace.restore', { id: done.workspace.id })
  expect(existsSync(join(done.workspace.path, 'done.txt'))).toBe(true)
  const { tasks } = await client.request('storage.finished', {})
  // Bringing it back counts as using it. A second of room, for disks that keep whole seconds.
  const usedAt = tasks.find(({ workspaceId }) => workspaceId === done.workspace.id)?.usedAt
  expect(usedAt).toBeGreaterThanOrEqual(before - 1_000)
})

test('a task of a folder without git is finished once the folder has its changes', async () => {
  const { client } = await setup()
  const folder = temporaryFolder()
  writeFileSync(join(folder, 'notes.txt'), 'before\n')
  const project = await client.request('project.add', { id: randomUUID(), path: folder })
  const create = { id: randomUUID(), projectId: project.id, name: 'Notes' }
  const workspace = await client.request('workspace.create', create)
  writeFileSync(join(workspace.path, 'notes.txt'), 'after\n')
  const look = async () => (await client.request('storage.finished', { projectId: project.id })).tasks[0]
  expect(await look()).toMatchObject({ finished: false, changed: true, files: 1 })
  await client.request('workspace.apply', { id: workspace.id })
  expect(await look()).toMatchObject({ finished: true, files: 0, unknown: false })
})
