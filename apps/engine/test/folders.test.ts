import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { AgentEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { addAccount, collect, connect, ended, memorySecrets, temporaryFolder, temporaryRepository } from './helpers.ts'

/** An agent that writes the files of a message like "a.md=text; b/c.txt=more", or deletes a file with "x.md=". */
function writer() {
  const told: TurnInput[] = []
  const adapter: AgentAdapter = {
    ...echoAdapter(),
    run(input) {
      told.push(input)
      return {
        stop() {},
        events: (async function* (): AsyncGenerator<AgentEvent> {
          // A reviewer only looks.
          const parts = input.readOnly ? [] : input.text.split(';')
          for (const part of parts) {
            const [name = '', text] = part.split('=').map((word) => word.trim())
            if (!name || text === undefined) continue
            const file = join(input.cwd, name)
            if (text === '') rmSync(file, { force: true })
            else {
              mkdirSync(dirname(file), { recursive: true })
              writeFileSync(file, text)
            }
          }
          yield { type: 'text.delta', text: input.readOnly ? 'VERDICT: OK' : 'Written.' }
          yield { type: 'turn.finished' }
        })(),
      }
    },
  }
  return { adapter, told }
}

/** A folder without git, with a few files and packages that are left out of its history. */
function plainFolder(): string {
  const folder = join(temporaryFolder(), 'Monthly reports')
  mkdirSync(join(folder, 'notes'), { recursive: true })
  writeFileSync(join(folder, 'january.md'), 'January\n')
  writeFileSync(join(folder, 'notes', 'ideas.txt'), 'Ideas\n')
  mkdirSync(join(folder, 'node_modules', 'pkg'), { recursive: true })
  writeFileSync(join(folder, 'node_modules', 'pkg', 'index.js'), 'big\n')
  return folder
}

async function setup() {
  const agent = writer()
  const echo = echoAdapter({ delayMs: 0 })
  const dataDir = join(temporaryFolder(), 'data')
  const engine = await startEngine(
    dataDir,
    { echo, claude: agent.adapter, codex: echo, antigravity: echo },
    // Without the data guard of macOS, so that it runs on Linux too. The guard has tests of its own.
    { secrets: memorySecrets(), guard: (command) => command },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'claude', 'Writer', temporaryFolder())
  /** A task in the project, and a way to tell its agent what to write. */
  const task = async (projectId: string, name = 'Write') => {
    const workspace = await client.request('workspace.create', { id: randomUUID(), projectId, name })
    const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: name })
    const events = await collect(client, chat.id)
    let turns = 0
    const say = async (text: string) => {
      const turn = { id: randomUUID(), chatId: chat.id, accountId, model: 'm', text }
      await client.request('turn.start', turn)
      await ended(events, ++turns)
      return turn
    }
    return { workspace, say }
  }
  return { client, dataDir, task, told: agent.told }
}

test('a folder without git is a project whose tasks work in copies, and never gets git', async () => {
  const { client, task, told } = await setup()
  const folder = plainFolder()
  const project = await client.request('project.add', { id: randomUUID(), path: folder })
  expect(project).toMatchObject({ name: 'Monthly reports', path: folder, git: false })
  expect(await client.request('project.add', { id: randomUUID(), path: folder })).toEqual(project)

  const { workspace, say } = await task(project.id, 'February report')
  expect(workspace.path.startsWith(folder)).toBe(false)
  expect(readFileSync(join(workspace.path, 'january.md'), 'utf8')).toBe('January\n')
  expect(existsSync(join(workspace.path, 'notes', 'ideas.txt'))).toBe(true)
  expect(existsSync(join(workspace.path, 'node_modules'))).toBe(false)

  await say('february.md=February; notes/ideas.txt=More ideas')
  expect(told[0]?.instructions).toContain(`The folder of the user, ${folder}, has no git. You work in a copy of it`)
  const { files } = await client.request('workspace.changes', { id: workspace.id })
  expect(files.map(({ path, status }) => `${status} ${path}`).sort()).toEqual([
    'added february.md',
    'modified notes/ideas.txt',
  ])
  // The folder itself is not touched, until the user says so.
  expect(existsSync(join(folder, 'february.md'))).toBe(false)
  expect(existsSync(join(folder, '.git'))).toBe(false)

  expect(await client.request('workspace.apply', { id: workspace.id })).toEqual({
    written: ['february.md', 'notes/ideas.txt'],
    removed: [],
    conflicts: [],
  })
  expect(readFileSync(join(folder, 'february.md'), 'utf8')).toBe('February')
  expect(readFileSync(join(folder, 'notes', 'ideas.txt'), 'utf8')).toBe('More ideas')
  expect(existsSync(join(folder, '.git'))).toBe(false)
  // Putting the same in again changes nothing.
  expect(await client.request('workspace.apply', { id: workspace.id })).toEqual({
    written: [],
    removed: [],
    conflicts: [],
  })
})

test('the files of a task of a folder without git leave out what its history leaves out', async () => {
  const { client, task } = await setup()
  const project = await client.request('project.add', { id: randomUUID(), path: plainFolder() })
  const { workspace, say } = await task(project.id)
  await say('february.md=February; notes/ideas.txt=More ideas')
  // Packages that the task installs itself.
  mkdirSync(join(workspace.path, 'node_modules', 'pkg'), { recursive: true })
  writeFileSync(join(workspace.path, 'node_modules', 'pkg', 'index.js'), 'big\n')
  expect(await client.request('workspace.files', { id: workspace.id })).toEqual([
    { name: 'notes', kind: 'folder', changed: true },
    { name: 'february.md', kind: 'file', changed: true },
    { name: 'january.md', kind: 'file', changed: false },
  ])
  const read = (path: string) => client.request('workspace.read', { id: workspace.id, path })
  expect(await read('notes/ideas.txt')).toEqual({ text: 'More ideas', isCut: false })
  await expect(read('node_modules/pkg/index.js')).rejects.toThrow('The task has no file')
})

test('a folder without git has no branches', async () => {
  const { client } = await setup()
  const project = await client.request('project.add', { id: randomUUID(), path: plainFolder() })
  expect(project).toMatchObject({ git: false, branch: null })
  expect(await client.request('project.branches', { projectId: project.id })).toEqual([])
  for (const place of [{ branch: 'main' }, { from: 'main' }]) {
    await expect(
      client.request('workspace.create', { id: randomUUID(), projectId: project.id, name: 'X', ...place }),
    ).rejects.toThrow('Monthly reports has no git, so it has no branches')
  }
})

test('a file that the folder changed as well is only written when the user says which one stays', async () => {
  const { client, task } = await setup()
  const folder = plainFolder()
  writeFileSync(join(folder, 'old.md'), 'Old\n')
  const project = await client.request('project.add', { id: randomUUID(), path: folder })
  const { workspace, say } = await task(project.id)
  await say('january.md=January by the task; old.md=')
  writeFileSync(join(folder, 'january.md'), 'January by the user\n')

  expect(await client.request('workspace.apply', { id: workspace.id })).toEqual({
    written: [],
    removed: [],
    conflicts: ['january.md'],
  })
  expect(existsSync(join(folder, 'old.md'))).toBe(true) // nothing at all while one is open
  expect(await client.request('workspace.apply', { id: workspace.id, keep: { 'january.md': 'folder' } })).toEqual({
    written: [],
    removed: ['old.md'],
    conflicts: [],
  })
  expect(readFileSync(join(folder, 'january.md'), 'utf8')).toBe('January by the user\n')
  expect(existsSync(join(folder, 'old.md'))).toBe(false)
  expect(await client.request('workspace.apply', { id: workspace.id, keep: { 'january.md': 'task' } })).toEqual({
    written: ['january.md'],
    removed: [],
    conflicts: [],
  })
  expect(readFileSync(join(folder, 'january.md'), 'utf8')).toBe('January by the task')
})

test('every task starts from the folder as it is then, and undo works in its copy', async () => {
  const { client, task } = await setup()
  const folder = plainFolder()
  const project = await client.request('project.add', { id: randomUUID(), path: folder })
  const first = await task(project.id, 'First')
  writeFileSync(join(folder, 'march.md'), 'March\n')
  const second = await task(project.id, 'Second')
  expect(existsSync(join(first.workspace.path, 'march.md'))).toBe(false)
  expect(readFileSync(join(second.workspace.path, 'march.md'), 'utf8')).toBe('March\n')

  const turn = await second.say('april.md=April')
  expect(existsSync(join(second.workspace.path, 'april.md'))).toBe(true)
  await client.request('turn.undo', { id: turn.id })
  expect(existsSync(join(second.workspace.path, 'april.md'))).toBe(false)
  expect(existsSync(join(folder, 'april.md'))).toBe(false)
})

test('a new folder is made without git, and some folders cannot be projects', async () => {
  const { client, dataDir } = await setup()
  const fresh = join(temporaryFolder(), 'New idea')
  const project = await client.request('project.add', { id: randomUUID(), path: fresh, create: true })
  expect(project).toMatchObject({ path: fresh, git: false })
  expect(existsSync(join(fresh, '.git'))).toBe(false)
  await expect(client.request('project.add', { id: randomUUID(), path: homedir() })).rejects.toThrow(
    'Choose the folder of the work',
  )
  await expect(
    client.request('project.add', { id: randomUUID(), path: join(dataDir, 'mine'), create: true }),
  ).rejects.toThrow('belongs to Vecdo itself')
  await expect(client.request('project.add', { id: randomUUID(), path: dirname(dataDir) })).rejects.toThrow(
    'holds the data of Vecdo',
  )
  const repository = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  expect(repository.git).toBe(true)
  const workspace = await client.request('workspace.create', { id: randomUUID(), projectId: repository.id, name: 'x' })
  await expect(client.request('workspace.apply', { id: workspace.id })).rejects.toThrow('is a repository')
})
