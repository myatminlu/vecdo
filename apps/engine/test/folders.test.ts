import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { AgentEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { addAccount, collect, connect, ended, memorySecrets, temporaryFolder, temporaryRepository } from './helpers.ts'

/**
 * An agent that writes the files of a message like "a.md=text; b/c.txt=more", or deletes a file with "x.md=". "ask" waits
 * for an answer of the user.
 */
function writer() {
  const told: TurnInput[] = []
  const adapter: AgentAdapter = {
    ...echoAdapter(),
    run(input) {
      told.push(input)
      return {
        stop() {},
        events: (async function* (): AsyncGenerator<AgentEvent> {
          if (input.text === 'ask')
            await input.ask({ title: 'Which month?', detail: null, options: [], multiple: false })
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

/** Git knows the name of the user, like on their computer. Commits of Vecdo itself have a name of their own. */
function gitName() {
  const names = { GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com' }
  const all = { ...names, GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com' }
  for (const [name, value] of Object.entries(all)) process.env[name] = value
  onTestFinished(() => {
    for (const name of Object.keys(all)) delete process.env[name]
  })
}

const inFolder = (folder: string, ...args: string[]) =>
  execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8' }).trim()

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
  const left = async () => (await client.request('workspace.leftToApply', { id: workspace.id })).files
  expect(await left()).toEqual(['february.md', 'notes/ideas.txt'])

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
  expect(await left()).toEqual([])
})

test('what a task put in counts as put in, whatever the user does with it there, until they take it out again', async () => {
  const { client, task } = await setup()
  const folder = plainFolder()
  writeFileSync(join(folder, 'old.md'), 'Old\n')
  const project = await client.request('project.add', { id: randomUUID(), path: folder })
  const { workspace, say } = await task(project.id)
  const { id } = workspace
  const left = async () => (await client.request('workspace.leftToApply', { id })).files
  expect(await left()).toEqual([])

  await say('january.md=January by the task; april.md=April; old.md=')
  expect((await left()).sort()).toEqual(['april.md', 'january.md', 'old.md'])
  await client.request('workspace.apply', { id })
  expect(await left()).toEqual([])
  // The user goes on with one of them, and wants the one back that the task removed.
  writeFileSync(join(folder, 'january.md'), 'January by the user\n')
  writeFileSync(join(folder, 'old.md'), 'Old again\n')
  expect(await left()).toEqual([])
  // What the task does after that is new.
  await say('april.md=April, once more')
  expect(await left()).toEqual(['april.md'])

  await client.request('workspace.unapply', { id, keep: { 'january.md': 'folder', 'old.md': 'folder' } })
  expect(existsSync(join(folder, 'april.md'))).toBe(false)
  expect(await left()).toContain('april.md')
})

test('only a task in a copy has something that its folder lacks', async () => {
  const { client, task } = await setup()
  const repository = temporaryRepository(temporaryFolder())
  const project = await client.request('project.add', { id: randomUUID(), path: repository })
  const { workspace } = await task(project.id)
  await expect(client.request('workspace.leftToApply', { id: workspace.id })).rejects.toThrow('merge the branch')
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
  expect(await read('notes/ideas.txt')).toEqual({ text: 'More ideas', isCut: false, picture: null })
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

test('nothing of a task is put into the folder while git would leave out a part of it, and it says which', async () => {
  const { client, task } = await setup()
  const folder = plainFolder()
  const project = await client.request('project.add', { id: randomUUID(), path: folder })
  const { workspace, say } = await task(project.id)
  await say('february.md=February')
  // A repository without a commit: git adds nothing of what is in it.
  const begun = join(workspace.path, 'begun')
  mkdirSync(begun)
  writeFileSync(join(begun, 'plan.md'), 'Plan\n')
  inFolder(begun, 'init', '--quiet')
  await expect(client.request('workspace.apply', { id: workspace.id })).rejects.toThrow(
    /^Git could not do its part: .*begun/,
  )
  expect(existsSync(join(folder, 'february.md'))).toBe(false)
  // Without that these are files of the task like any other.
  rmSync(join(begun, '.git'), { recursive: true, maxRetries: 10 })
  expect(await client.request('workspace.apply', { id: workspace.id })).toEqual({
    written: ['begun/plan.md', 'february.md'],
    removed: [],
    conflicts: [],
  })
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

test('a folder without git gets git only when the user says so, and its tasks so far stay copies', async () => {
  gitName()
  const { client, task, told } = await setup()
  const folder = plainFolder()
  const project = await client.request('project.add', { id: randomUUID(), path: folder })
  const before = await task(project.id, 'February')
  expect(before.workspace.copy).toBe(true)
  await before.say('february.md=February')

  // The task has changes that are not in the folder yet: the client can put them in first.
  expect(await client.request('project.connectGit', { id: project.id })).toMatchObject({
    project: { git: false, branch: null },
    left: [{ workspaceId: before.workspace.id, files: ['february.md'] }],
  })
  expect(existsSync(join(folder, '.git'))).toBe(false)
  await client.request('workspace.apply', { id: before.workspace.id })
  const { project: connected, left } = await client.request('project.connectGit', { id: project.id })
  expect(left).toEqual([])
  expect(connected).toMatchObject({
    id: project.id,
    git: true,
    branch: inFolder(folder, 'symbolic-ref', '--short', 'HEAD'),
  })
  // One first commit with the name of the user, of the files of the folder without its packages.
  expect(inFolder(folder, 'ls-files').split('\n')).toEqual(['february.md', 'january.md', 'notes/ideas.txt'])
  expect(inFolder(folder, 'log', '--format=%an %s')).toBe('Test First commit')
  expect(inFolder(folder, 'status', '--porcelain')).toBe('')
  expect((await client.request('project.connectGit', { id: project.id })).project).toEqual(connected)

  // The task of before is still a copy: the agent hears it, and its changes go into the folder as before.
  await before.say('march.md=March')
  expect(told.filter(({ readOnly }) => !readOnly).at(-1)?.instructions).toContain('You work in a copy of it')
  expect(await client.request('workspace.apply', { id: before.workspace.id })).toMatchObject({ written: ['march.md'] })
  // A new task gets a branch of its own in the repository.
  const after = await task(project.id, 'April')
  expect(after.workspace).toMatchObject({ copy: false, branch: 'vecdo/april' })
  await after.say('april.md=April')
  await expect(client.request('workspace.apply', { id: after.workspace.id })).rejects.toThrow(
    'Monthly reports is a repository: merge the branch vecdo/april instead',
  )
  expect(await client.request('project.branches', { projectId: project.id })).toContainEqual(
    expect.objectContaining({ name: 'vecdo/april', workspaceId: after.workspace.id }),
  )
})

test('git is not connected while a task of the folder works, and anyway leaves changes in their task', async () => {
  gitName()
  const { client, task } = await setup()
  const folder = plainFolder()
  const project = await client.request('project.add', { id: randomUUID(), path: folder })
  const { workspace, say } = await task(project.id)
  const asking = say('ask')
  await vi.waitFor(async () => expect((await client.request('chat.list', {}))[0]?.status).toBe('waiting'), {
    timeout: 20_000,
  })
  await expect(client.request('project.connectGit', { id: project.id })).rejects.toThrow(
    'A task of Monthly reports works now. Connect git when it has ended.',
  )
  const [decision] = await client.request('decision.list', { status: 'waiting' })
  await client.request('decision.answer', { id: decision?.id ?? '', answer: 'March' })
  await asking

  await say('may.md=May')
  const anyway = await client.request('project.connectGit', { id: project.id, anyway: true })
  expect(anyway).toMatchObject({ project: { git: true }, left: [{ workspaceId: workspace.id, files: ['may.md'] }] })
  expect(existsSync(join(folder, 'may.md'))).toBe(false)
  expect(await client.request('workspace.apply', { id: workspace.id })).toMatchObject({ written: ['may.md'] })
})

test('a folder that got git outside of Vecdo is only marked, and one inside another repository is refused', async () => {
  gitName()
  const { client } = await setup()
  const own = plainFolder()
  const project = await client.request('project.add', { id: randomUUID(), path: own })
  inFolder(own, 'init', '--quiet')
  inFolder(own, 'add', '--all')
  inFolder(own, 'commit', '--quiet', '-m', 'Mine')
  const { project: connected } = await client.request('project.connectGit', { id: project.id })
  expect(connected).toMatchObject({ git: true, branch: inFolder(own, 'symbolic-ref', '--short', 'HEAD') })
  expect(inFolder(own, 'log', '--format=%s')).toBe('Mine') // no commit of Vecdo

  const parent = temporaryFolder()
  const inner = join(parent, 'inner')
  mkdirSync(inner)
  const later = await client.request('project.add', { id: randomUUID(), path: inner })
  inFolder(parent, 'init', '--quiet')
  await expect(client.request('project.connectGit', { id: later.id })).rejects.toThrow(
    `${inner} is inside the repository ${parent}. Add that one as a project instead.`,
  )
  expect(existsSync(join(inner, '.git'))).toBe(false)
})

test('putting a task into the folder can be undone, also file by file when the folder changed since', async () => {
  const { client, task } = await setup()
  const folder = plainFolder()
  const project = await client.request('project.add', { id: randomUUID(), path: folder })
  const { workspace, say } = await task(project.id)
  const id = workspace.id
  await say('february.md=February; notes/ideas.txt=More ideas; january.md=')
  const read = (name: string) => (existsSync(join(folder, name)) ? readFileSync(join(folder, name), 'utf8') : null)
  expect(await client.request('workspace.apply', { id })).toEqual({
    ...{ written: ['february.md', 'notes/ideas.txt'], removed: ['january.md'], conflicts: [] },
  })
  expect(await client.request('workspace.unapply', { id })).toEqual({
    ...{ written: ['january.md', 'notes/ideas.txt'], removed: ['february.md'], conflicts: [] },
  })
  expect([read('january.md'), read('notes/ideas.txt'), read('february.md')]).toEqual(['January\n', 'Ideas\n', null])
  await expect(client.request('workspace.unapply', { id })).rejects.toThrow(
    'Nothing of Write is in the folder to be taken out again',
  )

  // The user changes a file after it was put in. Nothing is taken out until they say which version stays.
  await client.request('workspace.apply', { id })
  writeFileSync(join(folder, 'february.md'), 'February, by me')
  expect(await client.request('workspace.unapply', { id })).toEqual({
    written: [],
    removed: [],
    conflicts: ['february.md'],
  })
  expect(read('january.md')).toBeNull()
  expect(await client.request('workspace.unapply', { id, keep: { 'february.md': 'folder' } })).toEqual({
    ...{ written: ['january.md', 'notes/ideas.txt'], removed: [], conflicts: [] },
  })
  expect(read('february.md')).toBe('February, by me')

  // Undoing gives back what was there before that apply: here the version of the user, which the task had replaced.
  await client.request('workspace.apply', { id, keep: { 'february.md': 'task' } })
  expect(read('february.md')).toBe('February')
  writeFileSync(join(folder, 'february.md'), 'February, changed after')
  expect(await client.request('workspace.unapply', { id, keep: { 'february.md': 'before' } })).toEqual({
    ...{ written: ['february.md', 'january.md', 'notes/ideas.txt'], removed: [], conflicts: [] },
  })
  expect(read('february.md')).toBe('February, by me')

  const repository = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  const branched = await task(repository.id, 'Branch')
  await expect(client.request('workspace.unapply', { id: branched.workspace.id })).rejects.toThrow(
    'is a repository: merge the branch vecdo/branch instead',
  )
})

/** How many bytes git keeps for the file at `path`, as a loose object of `repository`. */
function keptSize(repository: string, path: string): number {
  const sha = execFileSync('git', ['hash-object', path], { encoding: 'utf8' }).trim()
  return statSync(join(repository, 'objects', sha.slice(0, 2), sha.slice(2))).size
}

test('the files of a folder without git are kept without compression, those of a repository with it', async () => {
  const { client, dataDir, task } = await setup()
  // Like a video, which does not get smaller: compressing it only takes time. These words would.
  const big = 'frame '.repeat(40_000)
  const folder = plainFolder()
  writeFileSync(join(folder, 'teaser.mp4'), big)
  const project = await client.request('project.add', { id: randomUUID(), path: folder })
  const { workspace, say } = await task(project.id, 'Video')
  const history = join(dataDir, 'folders', `${project.id}.git`)
  expect(keptSize(history, join(folder, 'teaser.mp4'))).toBeGreaterThan(big.length)
  // A video the agent made: in the copy for undo before the next message, and in its backup.
  writeFileSync(join(workspace.path, 'render.mp4'), `${big}2`)
  await say('more.md=More')
  expect(keptSize(history, join(workspace.path, 'render.mp4'))).toBeGreaterThan(big.length)
  expect(keptSize(join(dataDir, 'backups', `${project.id}.git`), join(workspace.path, 'render.mp4'))).toBeGreaterThan(
    big.length,
  )

  gitName()
  const repository = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  const other = await task(repository.id, 'Code')
  writeFileSync(join(other.workspace.path, 'data.txt'), big)
  await other.say('more.md=More')
  expect(keptSize(join(repository.path, '.git'), join(other.workspace.path, 'data.txt'))).toBeLessThan(big.length / 10)
})

test('large files that do not change are kept once, however many turns and tasks there are', async () => {
  const { client, dataDir, task } = await setup()
  // Above `core.bigFileThreshold` of Vecdo's own repositories, so that git keeps each in a pack of its own.
  const size = 11 * 1024 * 1024
  const folder = plainFolder()
  writeFileSync(join(folder, 'teaser.mp4'), randomBytes(size))
  const project = await client.request('project.add', { id: randomUUID(), path: folder })
  const { workspace, say } = await task(project.id, 'Video')
  // One that the agent made and nobody committed, too.
  writeFileSync(join(workspace.path, 'render.mp4'), randomBytes(size))
  await say('note.md=1')
  const taken = () => [bytesIn(join(dataDir, 'folders')), bytesIn(join(dataDir, 'backups'))]
  const [history = 0, backups = 0] = taken()
  expect(history).toBeGreaterThan(2 * size)
  expect(backups).toBeGreaterThan(2 * size)
  for (const text of ['note.md=2', 'note.md=3', 'note.md=4']) await say(text)
  // Another task takes the folder as it is, and the first one is put into it.
  await (await task(project.id, 'Second')).say('other.md=1')
  await client.request('workspace.apply', { id: workspace.id })
  await say('note.md=5')
  const [historyAfter = 0, backupsAfter = 0] = taken()
  expect(historyAfter - history).toBeLessThan(size / 10)
  expect(backupsAfter - backups).toBeLessThan(size / 10)
})

/** The bytes of all files below a folder. */
const bytesIn = (folder: string): number =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .reduce((sum, entry) => sum + statSync(join(entry.parentPath, entry.name)).size, 0)
