import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { isUntidy } from '../src/erase.ts'
import { addAccount, collect, connect, ended, memorySecrets, temporaryFolder, temporaryRepository } from './helpers.ts'

// When the user deletes a task, its copies before each message go from the disk, also the files that were never
// committed, as the owner decided on 2027-01-01. Every other Undo works as before.

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 })
    .toString()
    .trim()

const secret = () => `never-committed-${randomBytes(16).toString('hex')}`

/** The folders of other repositories of a task, by its own folder. */
const besides = new Map<string, string[]>()

/** An agent that writes "file=text", in the other repositories of its task too. */
const writer: AgentAdapter = {
  ...echoAdapter(),
  run: (input) => ({
    stop() {},
    events: (async function* (): AsyncGenerator<AgentEvent> {
      const [name = '', text] = input.text.split('=')
      if (text !== undefined && !input.readOnly) {
        for (const folder of [input.cwd, ...(besides.get(input.cwd) ?? [])]) writeFileSync(join(folder, name), text)
      }
      yield { type: 'text.delta', text: 'Written.' }
      yield { type: 'turn.finished' }
    })(),
  }),
}

async function setup() {
  const dataDir = join(temporaryFolder(), 'data')
  const start = async () => {
    const engine = await startEngine(
      dataDir,
      { echo: writer, claude: writer, codex: writer, antigravity: writer },
      {
        ...{ secrets: memorySecrets(), guard: (command: string[]) => command },
        erasing: { firstMs: 10, afterMs: 10, everyMs: 50 },
      },
    )
    onTestFinished(() => engine.close())
    return engine
  }
  const engine = await start()
  const client = await connect(engine)
  await client.request('settings.set', { review: false })
  const accountId = await addAccount(client, 'claude', 'Writer', temporaryFolder())
  const project = async (others: string[] = [], path = temporaryRepository()) => {
    const made = await client.request('project.add', { id: randomUUID(), path })
    if (others.length > 0) await client.request('project.repositories', { projectId: made.id, paths: others })
    return made
  }
  const task = async (projectId: string, name: string, repositories: string[] = []) => {
    const workspace = await client.request('workspace.create', {
      ...{ id: randomUUID(), projectId, name },
      ...(repositories.length > 0 ? { repositories } : {}),
    })
    besides.set(
      workspace.path,
      workspace.repositories.map(({ path }) => path),
    )
    const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: name })
    const events = await collect(client, chat.id)
    let turns = 0
    const say = async (text: string) => {
      const turn = { id: randomUUID(), chatId: chat.id, accountId, model: 'm', text }
      await client.request('turn.start', turn)
      await ended(events, ++turns)
      return turn.id
    }
    const read = (file: string) => readFileSync(join(workspace.path, file), 'utf8')
    return { workspace, say, read }
  }
  const folderOf = (name: string) => join(dataDir, 'backups', `${name}.git`)
  /** Whether any object of any repository of the backups has this text. */
  const isKept = (text: string) =>
    readdirSync(join(dataDir, 'backups'))
      .filter((name) => name.endsWith('.git'))
      .some((name) => git(join(dataDir, 'backups', name), 'cat-file', '--batch-all-objects', '--batch').includes(text))
  const tidied = (name: string) =>
    vi.waitFor(() => expect(isUntidy(folderOf(name))).toBe(false), { timeout: 30_000, interval: 50 })
  return { dataDir, engine, client, project, task, folderOf, isKept, tidied, start }
}

test('Delete takes the copies of the task from the disk, and every other Undo works as before', async () => {
  const { dataDir, client, project, task, folderOf, isKept, tidied } = await setup()
  const shop = await project()
  const [gone, other, away] = [await task(shop.id, 'Gone'), await task(shop.id, 'Other'), await task(shop.id, 'Away')]
  const [mine, others, archived, last] = [secret(), secret(), secret(), secret()]
  // Each was there only before the second message, and never in a commit.
  for (const [one, text] of [
    [gone, mine],
    [other, others],
    [away, archived],
  ] as const)
    await one.say(`notes.txt=${text}`)
  const [, undo, undoAway] = [
    await gone.say('notes.txt=cut'),
    await other.say('notes.txt=cut'),
    await away.say('notes.txt=cut'),
  ]
  await away.say(`notes.txt=${last}`)
  await client.request('workspace.archive', { id: away.workspace.id })
  await tidied(shop.id)
  // An archive takes nothing away.
  for (const text of [mine, others, archived, last]) expect(isKept(text)).toBe(true)

  const objects = (path: string) => git(path, 'cat-file', '--batch-all-objects', '--batch-check').split('\n').sort()
  const users = objects(shop.path)
  await client.request('workspace.delete', { id: gone.workspace.id })
  expect(git(folderOf(shop.id), 'for-each-ref', `refs/vecdo/${gone.workspace.id}/`)).toBe('')
  await vi.waitFor(() => expect(isKept(mine)).toBe(false), { timeout: 30_000, interval: 50 })
  await tidied(shop.id)
  git(folderOf(shop.id), 'fsck', '--full')
  expect(readdirSync(join(dataDir, 'backups')).filter((name) => name.startsWith('.'))).toEqual([])
  // Nothing goes from the user's own repository.
  expect(objects(shop.path)).toEqual(users)

  for (const text of [others, archived, last]) expect(isKept(text)).toBe(true)
  const copied = (id: string, turn: string) => git(folderOf(shop.id), 'show', `refs/vecdo/${id}/${turn}:notes.txt`)
  expect(copied(other.workspace.id, undo)).toBe(others)
  expect(copied(away.workspace.id, undoAway)).toBe(archived)
  expect(copied(away.workspace.id, 'archived')).toBe(last)
  await client.request('turn.undo', { id: undo })
  expect(other.read('notes.txt')).toBe(others)
  await client.request('workspace.restore', { id: away.workspace.id })
  expect(away.read('notes.txt')).toBe(last)
  await client.request('turn.undo', { id: undoAway })
  expect(away.read('notes.txt')).toBe(archived)
})

test('the same for a folder without git', async () => {
  const { client, project, task, folderOf, isKept, tidied } = await setup()
  const folder = temporaryFolder()
  writeFileSync(join(folder, 'plan.md'), 'Plan\n')
  const film = await project([], folder)
  const [gone, other] = [await task(film.id, 'Gone'), await task(film.id, 'Other')]
  const [mine, others] = [secret(), secret()]
  await gone.say(`notes.txt=${mine}`)
  await other.say(`notes.txt=${others}`)
  await gone.say('notes.txt=cut')
  const undo = await other.say('notes.txt=cut')
  await client.request('workspace.delete', { id: gone.workspace.id })
  await vi.waitFor(() => expect(isKept(mine)).toBe(false), { timeout: 30_000, interval: 50 })
  await tidied(film.id)
  git(folderOf(film.id), 'fsck', '--full')
  await client.request('turn.undo', { id: undo })
  expect(other.read('notes.txt')).toBe(others)
  // And the next message has a copy again.
  const again = await other.say('notes.txt=cut')
  await client.request('turn.undo', { id: again })
  expect(other.read('notes.txt')).toBe(others)
})

test('the copies of another repository go as well, also when the engine ended before it came to them', async () => {
  const other = temporaryRepository()
  const { dataDir, engine, client, project, task, folderOf, isKept, tidied, start } = await setup()
  const shop = await project([other])
  const both = await task(shop.id, 'Both', [other])
  const stays = await task(shop.id, 'Stays', [other])
  const [text, others] = [secret(), secret()]
  await both.say(`notes.txt=${text}`)
  await stays.say(`notes.txt=${others}`)
  await both.say('notes.txt=cut')
  await stays.say('notes.txt=cut')
  const names = readdirSync(join(dataDir, 'backups')).flatMap((name) => /^(.+)\.git$/.exec(name)?.[1] ?? [])
  expect(names).toHaveLength(2)
  for (const name of names) await tidied(name)
  const keeps = (name: string, what: string) =>
    git(folderOf(name), 'cat-file', '--batch-all-objects', '--batch').includes(what)
  for (const name of names) expect([keeps(name, text), keeps(name, others)]).toEqual([true, true])

  const [look] = await client.request('workspace.look', { workspaceIds: [both.workspace.id] })
  const tasks = [{ workspaceId: both.workspace.id, mark: look?.mark ?? '' }]
  await client.request('workspace.deleteMany', { tasks })
  await engine.close()
  await start()
  await vi.waitFor(() => expect(isKept(text)).toBe(false), { timeout: 30_000, interval: 100 })
  for (const name of names) {
    expect(keeps(name, others)).toBe(true)
    git(folderOf(name), 'fsck', '--full')
  }
})

test('a task that goes to another project leaves its copies, and they go when the user deletes it', async () => {
  const { client, project, task, folderOf, isKept, tidied } = await setup()
  const [from, to] = [await project(), await project()]
  const moved = await task(from.id, 'Moved')
  const text = secret()
  await moved.say(`notes.txt=${text}`)
  await moved.say('notes.txt=cut')
  git(moved.workspace.path, 'clean', '-fd')
  await client.request('workspace.move', { id: moved.workspace.id, projectId: to.id })
  await tidied(from.id)
  expect(git(folderOf(from.id), 'for-each-ref', `refs/vecdo/${moved.workspace.id}/`)).toBe('')
  expect(isKept(text)).toBe(true)
  await client.request('workspace.delete', { id: moved.workspace.id })
  await vi.waitFor(() => expect(isKept(text)).toBe(false), { timeout: 30_000, interval: 50 })
  expect(existsSync(folderOf(from.id))).toBe(true)
})
