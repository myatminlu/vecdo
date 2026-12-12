import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { addAccount, collect, connect, ended, temporaryFolder } from './helpers.ts'

// A project or a task goes as a whole or not at all. On Windows a folder cannot go while a program works in it, like a
// server that the user started in it: then nothing goes, the user hears which program holds it, and asking again once it
// has ended removes all.

/** A project of a folder without git, with Full access, and a task of it whose agent has finished a turn. */
async function setup() {
  const dataDir = join(temporaryFolder(), 'data')
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(dataDir, { echo, claude: echo, codex: echo, antigravity: echo })
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  await client.request('settings.set', { review: false })
  const accountId = await addAccount(client, 'echo')
  const folder = temporaryFolder()
  writeFileSync(join(folder, 'a.txt'), 'a\n')
  const project = await client.request('project.add', { id: randomUUID(), path: folder })
  await client.request('project.access', { id: project.id, access: 'full' })
  const workspace = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name: 'Copy' })
  const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Copy' })
  const events = await collect(client, chat.id)
  await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'any', text: 'Hello' })
  await ended(events)
  writeFileSync(join(workspace.path, 'b.txt'), 'b\n')
  const history = join(dataDir, 'folders', `${project.id}.git`)
  return { dataDir, client, folder, project, workspace, history }
}

test('a project of a folder without git goes with its tasks and the history Vecdo kept of the folder', async () => {
  const { client, folder, project, workspace, history } = await setup()
  expect(existsSync(join(history, 'objects'))).toBe(true)
  expect(await client.request('project.remove', { id: project.id })).toEqual({ kept: [] })
  expect(await client.request('project.list', {})).toEqual([])
  expect(existsSync(workspace.path)).toBe(false)
  expect(existsSync(history)).toBe(false)
  expect(readdirSync(folder)).toEqual(['a.txt'])
})

test.runIf(process.platform === 'win32')(
  'a program that works in the folder of a task keeps its project and the task as they are, and is named',
  async () => {
    const { client, folder, project, workspace, history } = await setup()
    // A program of the user's own, like a server started in a terminal outside Vecdo, in the folder of the task.
    const program = spawn(process.execPath, ['-e', "process.stdout.write('ready'); setInterval(() => {}, 1000)"], {
      cwd: workspace.path,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    onTestFinished(() => {
      program.kill()
    })
    // Windows holds the folder for a program once that has started in it, which on a busy computer is a while after
    // `spawn`: then its own code runs.
    await once(program.stdout, 'data')

    for (const [method, id] of [
      ['project.remove', project.id],
      ['workspace.delete', workspace.id],
      ['workspace.archive', workspace.id],
    ] as const) {
      const failed = await client.request(method, { id }).then(
        () => null,
        (error: Error & { code?: string }) => error,
      )
      expect.soft(failed?.code, method).toBe('busy')
      expect.soft(failed?.message, method).toMatch(/node\.exe/i)
      expect.soft(failed?.message, method).toContain(String(program.pid))
      expect.soft(failed?.message, method).toContain(workspace.path)
      // Nothing went, of what Vecdo knows nor of the files.
      expect
        .soft(await client.request('project.list', {}), method)
        .toEqual([expect.objectContaining({ id: project.id })])
      expect
        .soft(await client.request('workspace.list', { projectId: project.id }), method)
        .toEqual([expect.objectContaining({ id: workspace.id, archivedAt: null })])
      expect
        .soft(existsSync(join(workspace.path, 'b.txt')) && readFileSync(join(workspace.path, 'b.txt'), 'utf8'), method)
        .toBe('b\n')
      expect.soft(existsSync(join(history, 'HEAD')), method).toBe(true)
    }

    // Once the program has ended, asking again removes all.
    program.kill()
    await once(program, 'exit')
    expect(await client.request('project.remove', { id: project.id })).toEqual({ kept: [] })
    expect(await client.request('project.list', {})).toEqual([])
    expect(await client.request('workspace.list', {})).toEqual([])
    expect(existsSync(workspace.path)).toBe(false)
    expect(existsSync(history)).toBe(false)
    expect(readdirSync(folder)).toEqual(['a.txt'])
  },
  60_000,
)

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'when one folder of a project cannot go, those that went already come back, and git still knows them',
  async () => {
    const { dataDir, client, project, workspace, history } = await setup()
    // Vecdo's history of the folder cannot move, as its folder may not be written: the folder of the task moved first.
    const folders = join(dataDir, 'folders')
    chmodSync(folders, 0o555)
    onTestFinished(() => chmodSync(folders, 0o755))
    await expect(client.request('project.remove', { id: project.id })).rejects.toMatchObject({
      code: 'busy',
      message: expect.stringMatching(
        new RegExp(
          `cannot be removed now: .*Vecdo's history of its folder, .*${project.id}\\.git.*Nothing was removed\\.$`,
        ),
      ),
    })
    expect(await client.request('workspace.list', { projectId: project.id })).toEqual([
      expect.objectContaining({ id: workspace.id }),
    ])
    expect(readFileSync(join(workspace.path, 'b.txt'), 'utf8')).toBe('b\n')
    const status = execFileSync('git', ['-C', workspace.path, 'status', '--porcelain'], { encoding: 'utf8' })
    expect(status).toContain('b.txt')
    expect(readdirSync(join(workspace.path, '..')).filter((name) => name.startsWith('.leaving-'))).toEqual([])

    chmodSync(folders, 0o755)
    expect(await client.request('project.remove', { id: project.id })).toEqual({ kept: [] })
    expect(existsSync(workspace.path)).toBe(false)
    expect(existsSync(history)).toBe(false)
  },
)

test('what a remove left behind goes when the engine starts, and nothing else', async () => {
  const dataDir = join(temporaryFolder(), 'data')
  const leftovers = ['folders/.leaving-1', 'backups/.leaving-2', 'workspaces/shop/.leaving-3'].map((path) =>
    join(dataDir, path),
  )
  const task = join(dataDir, 'workspaces', 'shop', 'login')
  for (const folder of [...leftovers, task]) {
    mkdirSync(join(folder, 'inner'), { recursive: true })
    writeFileSync(join(folder, 'inner', 'file.txt'), 'left\n')
  }
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(dataDir, { echo, claude: echo, codex: echo, antigravity: echo })
  onTestFinished(() => engine.close())
  await vi.waitFor(() => expect(leftovers.filter((leftover) => existsSync(leftover))).toEqual([]), { timeout: 10_000 })
  expect(readFileSync(join(task, 'inner', 'file.txt'), 'utf8')).toBe('left\n')
})
