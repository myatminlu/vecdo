import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { delimiter, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Change } from '@vecdo/protocol'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { Backups } from '../src/backups.ts'
import { startEngine } from '../src/engine.ts'
import { findPrograms } from '../src/platform.ts'
import { Store } from '../src/store.ts'
import { START_FETCH_MS, Workspaces } from '../src/workspaces.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  notOnWindowsYet,
  temporaryFolder,
  temporaryRepository,
} from './helpers.ts'

const MIGRATIONS = fileURLToPath(new URL('../drizzle', import.meta.url))

const adapters = () => {
  const echo = echoAdapter({ delayMs: 0 })
  return { echo, claude: echo, codex: echo, antigravity: echo }
}

async function setup() {
  const dataDir = join(temporaryFolder(), 'data')
  const engine = await startEngine(dataDir, adapters())
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const repository = temporaryRepository()
  const project = await client.request('project.add', { id: randomUUID(), path: repository })
  const create = (name: string, id: string = randomUUID()) =>
    client.request('workspace.create', { id, projectId: project.id, name })
  return { dataDir, client, repository, project, create, engine }
}

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' })
    .toString()
    .trim()

/**
 * Commits on main without a change of files, all in one process of git. A `pull` is a pull request merged like GitHub
 * does: a commit on a branch of its own, and its merge with the title on the line after GitHub's own.
 */
function onMain(cwd: string, commits: ({ message: string } | { pull: number; title: string })[]): void {
  let at = 1_800_000_000
  let first = true
  const commit = (ref: string, message: string, ...then: string[]) =>
    [
      `commit ${ref}`,
      `committer T <t@example.com> ${at++} +0000`,
      `data ${Buffer.byteLength(message)}`,
      message,
      ...then,
      '',
    ].join('\n')
  // Main goes on from where it is: git wants that said once, the first time.
  const main = (message: string, ...then: string[]) => {
    const from = first ? ['from refs/heads/main^0'] : []
    first = false
    return commit('refs/heads/main', message, ...from, ...then)
  }
  const stream = commits.map((each) => {
    if ('message' in each) return main(each.message)
    const branch = `refs/heads/pull-${each.pull}`
    const work = commit(branch, `Work ${each.pull}`, first ? 'from refs/heads/main^0' : 'from refs/heads/main')
    return `${work}\n${main(`Merge pull request #${each.pull} from me/pull-${each.pull}\n\n${each.title}`, `merge ${branch}`)}`
  })
  execFileSync('git', ['-C', cwd, 'fast-import', '--quiet'], { input: `${stream.join('\n')}\n`, stdio: 'pipe' })
}

/**
 * The Changes of a task, and what git was started for to walk the commits of main, read them, or ask whether the task
 * has one of them: as git itself says it, a line for each of its processes.
 */
async function look(client: Awaited<ReturnType<typeof setup>>['client'], id: string) {
  const trace = join(temporaryFolder(), 'git-trace.txt')
  writeFileSync(trace, '')
  vi.stubEnv('GIT_TRACE', trace)
  // The engine runs git by the whole path it found (`findPrograms`): it finds it again with the PATH of before.
  const { behind } = await client.request('workspace.changes', { id }).finally(() => {
    vi.unstubAllEnvs()
    findPrograms()
  })
  const started = readFileSync(trace, 'utf8')
    .split('\n')
    .flatMap((line) => /trace: built-in: git (.*)$/.exec(line)?.[1] ?? [])
  const walks = started.filter((command) => /^(rev-list|log|show)\b|^merge-base --is-ancestor \S+ HEAD$/.test(command))
  return { behind, walks }
}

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

notOnWindowsYet(
  'the git commands of the engine start no hooks and no fsmonitor that an agent could have made',
  async () => {
    const { client, repository, create } = await setup()
    const marks = temporaryFolder()
    const ran = () => readdirSync(marks).filter((name) => !name.endsWith('.sh'))
    const script = (name: string) => {
      const path = join(marks, `${name}.sh`)
      writeFileSync(path, `#!/bin/sh\ntouch "${join(marks, name)}"\n`, { mode: 0o755 })
      return path
    }
    // Hooks in the files of the repository, like those of husky, and a program that git asks what has changed.
    mkdirSync(join(repository, '.hooks'))
    cpSync(script('post-checkout'), join(repository, '.hooks/post-checkout'))
    git(repository, 'add', '.hooks')
    git(repository, 'commit', '--quiet', '-m', 'Hooks')
    git(repository, 'config', 'core.hooksPath', '.hooks')
    git(repository, 'config', 'core.fsmonitor', script('fsmonitor'))
    // They work for git as such.
    git(repository, 'checkout', '--quiet', '-b', 'other')
    git(repository, 'status')
    expect(ran().sort()).toEqual(['fsmonitor', 'post-checkout'])
    for (const name of ran()) rmSync(join(marks, name))

    const workspace = await create('Fix the login')
    writeFileSync(join(workspace.path, 'new.txt'), 'x')
    expect((await client.request('workspace.changes', { id: workspace.id })).files).toHaveLength(1)
    await client.request('workspace.diff', { id: workspace.id })
    expect(ran()).toEqual([])
  },
)

test('the changes of a task leave out what the branch it goes into has by now, like after a merge', async () => {
  const { client, repository, create } = await setup()
  const workspace = await create('Login')
  const paths = async () => (await client.request('workspace.changes', { id: workspace.id })).files.map((f) => f.path)
  // A first piece of work, merged into main as one commit, like a squash merge of its pull request.
  writeFileSync(join(workspace.path, 'login.ts'), 'export const login = 1\n')
  git(workspace.path, 'add', '-A')
  git(workspace.path, 'commit', '--quiet', '-m', 'Login')
  writeFileSync(join(repository, 'login.ts'), 'export const login = 1\n')
  git(repository, 'add', '-A')
  git(repository, 'commit', '--quiet', '-m', 'Login (#1)')
  // On its old branch it still counts.
  expect(await paths()).toEqual(['login.ts'])
  // Going on from main, which has it now, only the new work counts.
  git(workspace.path, 'checkout', '--quiet', '-b', 'feat/logout', 'main')
  writeFileSync(join(workspace.path, 'logout.ts'), 'export const logout = 1\n')
  expect(await paths()).toEqual(['logout.ts'])
  expect((await client.request('workspace.changes', { id: workspace.id })).base).toBe(
    git(repository, 'rev-parse', 'main'),
  )
  expect((await client.request('workspace.diff', { id: workspace.id })).patch).not.toContain('login')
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

test('a repository with a commit is a project, a folder without git too, and each is added once', async () => {
  const { client, repository, project } = await setup()
  const add = (path: string) => client.request('project.add', { id: randomUUID(), path })
  expect(await add(repository)).toEqual(project)
  await expect(add(join(repository, 'missing'))).rejects.toMatchObject({ code: 'not_found' })
  const plain = temporaryFolder()
  const folder = await add(plain)
  expect(folder).toMatchObject({ path: plain, git: false })
  expect(await add(plain)).toEqual(folder)
})

test('a repository without a commit opens like a folder, and is a repository once it has its first commit', async () => {
  const { client } = await setup()
  const empty = temporaryFolder()
  git(empty, 'init', '--quiet') // a branch cannot start from a repository without commits
  git(empty, 'config', 'user.name', 'Test')
  git(empty, 'config', 'user.email', 'test@example.com')
  writeFileSync(join(empty, 'notes.md'), 'Plans\n')
  const project = await client.request('project.add', { id: randomUUID(), path: empty })
  expect(project).toMatchObject({ path: empty, git: false, branch: null })
  // Its tasks work in copies, without the git folder of the repository.
  const copy = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name: 'Plan' })
  expect(copy.copy).toBe(true)
  expect(readdirSync(copy.path).filter((name) => name !== '.git' && name !== '.context')).toEqual(['notes.md'])
  expect(git(copy.path, 'rev-parse', '--git-dir')).not.toBe(join(empty, '.git'))

  // The user or an agent makes its first commit: from then on, new tasks get branches; the copy stays one.
  git(empty, 'add', '--all')
  git(empty, 'commit', '--quiet', '-m', 'First commit')
  const [listed] = (await client.request('project.list', {})).filter(({ id }) => id === project.id)
  expect(listed).toMatchObject({ git: true, branch: git(empty, 'branch', '--show-current') })
  const task = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name: 'Build' })
  expect(task).toMatchObject({ copy: false, branch: 'vecdo/build' })
  expect(
    (await client.request('workspace.list', { projectId: project.id })).find(({ id }) => id === copy.id)?.copy,
  ).toBe(true)
})

test('a folder that got its first commit is noticed when a task starts, before the project list is read', async () => {
  const { client } = await setup()
  const folder = temporaryFolder()
  writeFileSync(join(folder, 'app.js'), 'run()\n')
  const project = await client.request('project.add', { id: randomUUID(), path: folder })
  expect(project.git).toBe(false)
  git(folder, 'init', '--quiet')
  git(folder, 'config', 'user.name', 'Test')
  git(folder, 'config', 'user.email', 'test@example.com')
  git(folder, 'add', '--all')
  git(folder, 'commit', '--quiet', '-m', 'First commit')
  const task = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name: 'Fix' })
  expect(task).toMatchObject({ copy: false, branch: 'vecdo/fix' })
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

test('the changes of a task are compared with where it started, also what is not committed', async () => {
  const { client, repository, create } = await setup()
  writeFileSync(join(repository, 'keep.txt'), 'a\nb\nc\n')
  writeFileSync(join(repository, 'old name.txt'), 'the same text in more than a few words\n'.repeat(5))
  writeFileSync(join(repository, 'gone.txt'), 'x\n')
  git(repository, 'add', '--all')
  git(repository, 'commit', '--quiet', '-m', 'Files')
  const { id, path, base } = await create('Change')
  expect(base).toBe(git(repository, 'rev-parse', 'HEAD'))
  // The main branch goes on meanwhile. That is not a change of the task.
  writeFileSync(join(repository, 'later.txt'), 'x\n')
  git(repository, 'add', '--all')
  git(repository, 'commit', '--quiet', '-m', 'Later')

  writeFileSync(join(path, 'keep.txt'), 'a\nB\nc\nd\n')
  git(path, 'mv', 'old name.txt', 'new name.txt')
  git(path, 'rm', '--quiet', 'gone.txt')
  git(path, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '--quiet', '-m', 'Agent')
  writeFileSync(join(path, 'new.txt'), 'never committed\n')
  writeFileSync(join(path, 'picture.png'), Buffer.from([0, 1, 2, 0, 255]))
  const before = git(path, 'status', '--porcelain')

  const { files, base: from } = await client.request('workspace.changes', { id })
  expect(from).toBe(base)
  expect(files.toSorted((a, b) => a.path.localeCompare(b.path))).toEqual([
    { path: 'gone.txt', status: 'deleted', from: null, added: 0, removed: 1 },
    { path: 'keep.txt', status: 'modified', from: null, added: 2, removed: 1 },
    { path: 'new name.txt', status: 'renamed', from: 'old name.txt', added: 0, removed: 0 },
    { path: 'new.txt', status: 'added', from: null, added: 1, removed: 0 },
    { path: 'picture.png', status: 'added', from: null, added: null, removed: null },
  ])
  const { patch, isCut } = await client.request('workspace.diff', { id, path: 'keep.txt' })
  expect(isCut).toBe(false)
  expect(patch).toMatch(/-b\n\+B\n c\n\+d$/)
  expect(patch).not.toContain('new.txt')
  expect((await client.request('workspace.diff', { id })).patch).toContain('+never committed')
  expect(git(path, 'status', '--porcelain')).toBe(before) // the index of the agent stays as it was
})

test('the files of a task, one folder at a time, without what git leaves out', async () => {
  const { client, repository, create } = await setup()
  mkdirSync(join(repository, 'src/deep'), { recursive: true })
  writeFileSync(join(repository, 'src/a.ts'), 'a\n')
  writeFileSync(join(repository, 'src/deep/b.ts'), 'b\n')
  mkdirSync(join(repository, 'docs'))
  writeFileSync(join(repository, 'docs/gone.md'), 'gone\n')
  writeFileSync(join(repository, 'docs/stays.md'), 'stays\n')
  writeFileSync(join(repository, '.gitignore'), '.env\nbuild/\n')
  git(repository, 'add', '--all')
  git(repository, 'commit', '--quiet', '-m', 'Files')
  const { id, path } = await create('Files')
  writeFileSync(join(path, '.env'), 'SECRET=1\n')
  mkdirSync(join(path, 'build'))
  writeFileSync(join(path, 'build/out.js'), 'x\n')
  writeFileSync(join(path, 'src/deep/b.ts'), 'changed\n')
  git(path, 'rm', '--quiet', 'docs/gone.md')
  writeFileSync(join(path, 'new.txt'), 'never committed\n')
  const before = git(path, 'status', '--porcelain')

  // Folders first. A folder is changed when something in it is, also a file that is gone.
  expect(await client.request('workspace.files', { id })).toEqual([
    { name: 'docs', kind: 'folder', changed: true },
    { name: 'src', kind: 'folder', changed: true },
    { name: '.gitignore', kind: 'file', changed: false },
    { name: 'README.md', kind: 'file', changed: false },
    { name: 'new.txt', kind: 'file', changed: true },
  ])
  expect(await client.request('workspace.files', { id, path: 'src/' })).toEqual([
    { name: 'deep', kind: 'folder', changed: true },
    { name: 'a.ts', kind: 'file', changed: false },
  ])
  expect(await client.request('workspace.files', { id, path: './docs' })).toEqual([
    { name: 'stays.md', kind: 'file', changed: false },
  ])
  await expect(client.request('workspace.files', { id, path: 'build' })).rejects.toThrow('The task has no folder build')
  await expect(client.request('workspace.files', { id, path: 'src/a.ts' })).rejects.toThrow('no folder')
  await expect(client.request('workspace.files', { id, path: '../' })).rejects.toThrow('A path inside the task')
  expect(git(path, 'status', '--porcelain')).toBe(before) // the index of the agent stays as it was
})

test('a file of a task is read as it is now, and nothing that git leaves out', async () => {
  const { client, repository, create } = await setup()
  writeFileSync(join(repository, '.gitignore'), '.env\n')
  git(repository, 'add', '--all')
  git(repository, 'commit', '--quiet', '-m', 'Ignore')
  const { id, path } = await create('Read')
  writeFileSync(join(path, 'README.md'), '# Changed, not committed\n')
  writeFileSync(join(path, '.env'), 'SECRET=1\n')
  const png = Buffer.from([137, 80, 78, 71, 0, 1, 2])
  writeFileSync(join(path, 'picture.png'), png)
  writeFileSync(join(path, 'data.bin'), Buffer.from([0, 1, 2, 3]))
  writeFileSync(join(path, 'long.txt'), 'ä line of text\n'.repeat(40_000))
  symlinkSync('README.md', join(path, 'link'))

  expect(await client.request('workspace.read', { id, path: 'README.md' })).toEqual({
    text: '# Changed, not committed\n',
    isCut: false,
    picture: null,
  })
  const preview = (path: string) => client.request('workspace.read', { id, path, preview: true })
  writeFileSync(join(path, 'page.html'), '<h1>Hello</h1>')
  expect((await preview('page.html')).preview).toEqual({
    mediaType: 'text/html',
    size: 14,
    data: Buffer.from('<h1>Hello</h1>').toString('base64'),
  })
  expect((await preview('link')).preview).toBeUndefined()
  await expect(preview('.env')).rejects.toThrow()
  // A picture, like a render the agent made, comes as it is, to be shown.
  expect(await client.request('workspace.read', { id, path: 'picture.png' })).toEqual({
    text: null,
    isCut: false,
    picture: { mediaType: 'image/png', data: png.toString('base64') },
  })
  expect(await client.request('workspace.read', { id, path: 'data.bin' })).toEqual({
    text: null,
    isCut: false,
    picture: null,
  })
  expect(await client.request('workspace.read', { id, path: 'link' })).toEqual({
    text: null,
    isCut: false,
    picture: null,
  })
  // A long file ends with its last whole line.
  const long = await client.request('workspace.read', { id, path: 'long.txt' })
  expect(long.isCut).toBe(true)
  expect(long.text?.length).toBeGreaterThan(300_000)
  expect(long.text).toMatch(/^(ä line of text\n)+$/)
  // Secrets that git leaves out, the git folder and files outside of the task cannot be read.
  for (const hidden of ['.env', '.git/config', 'nothing.txt']) {
    await expect(client.request('workspace.read', { id, path: hidden })).rejects.toThrow(
      `The task has no file ${hidden}`,
    )
  }
  await expect(client.request('workspace.read', { id, path: '../../etc/passwd' })).rejects.toThrow(
    'A path inside the task',
  )
  await expect(client.request('workspace.read', { id, path: '/etc/passwd' })).rejects.toThrow('A path inside the task')
  await expect(client.request('workspace.read', { id, path: '.' })).rejects.toThrow('The task has no file')
})

test('a workspace of an older version finds where it started', async () => {
  const { dataDir, repository, create, engine } = await setup()
  const { id, path } = await create('Older')
  writeFileSync(join(path, 'new.txt'), 'x\n')
  await engine.close()
  const database = new Database(join(dataDir, 'data.db'))
  database.prepare('update workspace set base = null').run()
  database.close()
  const again = await startEngine(dataDir, adapters())
  onTestFinished(() => again.close())
  const other = await connect(again)
  expect((await other.request('workspace.list', {}))[0]?.base).toBeNull()
  const { base, files } = await other.request('workspace.changes', { id })
  expect(base).toBe(git(repository, 'rev-parse', 'HEAD'))
  expect(files.map((f) => f.path)).toEqual(['new.txt'])
})

/** A commit at a given time, so that the order of branches is known. */
const commitAt = (cwd: string, date: string, message: string) =>
  execFileSync(
    'git',
    [
      '-C',
      cwd,
      '-c',
      'user.name=T',
      '-c',
      'user.email=t@example.com',
      'commit',
      '--quiet',
      '--allow-empty',
      '-m',
      message,
    ],
    {
      env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    },
  )

test('a project says the branch its folder is on now, and when a task of it was last used', async () => {
  const { client, repository, project, create } = await setup()
  expect(project).toMatchObject({ git: true, branch: 'main', usedAt: null })
  const changes: Change[] = []
  await client.watchEngine((change) => changes.push(change))
  const workspace = await create('First')
  const [made] = await client.request('project.list', {})
  expect(made?.usedAt).toBeGreaterThanOrEqual(workspace.createdAt)

  // A message counts too.
  const accountId = await addAccount(client, 'echo')
  const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'First' })
  const events = await collect(client, chat.id)
  await new Promise((resolve) => setTimeout(resolve, 5))
  await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text: 'Hi' })
  await ended(events)
  const [said] = await client.request('project.list', {})
  expect(said?.usedAt).toBeGreaterThan(made?.usedAt ?? 0)

  // The user switches the branch of the folder outside of Vecdo.
  git(repository, 'switch', '--quiet', '-c', 'feature')
  expect(await client.request('project.list', {})).toMatchObject([{ id: project.id, branch: 'feature' }])
  await vi.waitFor(() =>
    expect(changes).toContainEqual({ kind: 'project', project: expect.objectContaining({ branch: 'feature' }) }),
  )
  git(repository, 'switch', '--quiet', '--detach')
  expect(await client.request('project.list', {})).toMatchObject([{ id: project.id, branch: null }])
})

test('the branches of a repository say which folder has each, newest first', async () => {
  const { client, repository, project, create } = await setup()
  git(repository, 'branch', 'idle')
  git(repository, 'switch', '--quiet', '-c', 'old')
  commitAt(repository, '2026-01-01T00:00:00Z', 'Old')
  git(repository, 'switch', '--quiet', 'main')
  const task = await create('Login')
  commitAt(task.path, '2030-01-01T00:00:00Z', 'Login')
  const now = Number(git(repository, 'log', '-1', '--format=%ct', 'main')) * 1000
  // Without origin, nothing is compared with a server.
  const alone = { remote: null, behind: 0, ahead: 0, catchUp: null }
  expect(await client.request('project.branches', { projectId: project.id })).toEqual([
    {
      name: 'vecdo/login',
      current: false,
      updatedAt: Date.parse('2030-01-01T00:00:00Z'),
      checkedOutIn: task.path,
      workspaceId: task.id,
      merged: false,
      ...alone,
    },
    // Everything of idle is in main, and main itself is never merged into itself.
    { name: 'idle', current: false, updatedAt: now, checkedOutIn: null, workspaceId: null, merged: true, ...alone },
    {
      ...{ name: 'main', current: true, updatedAt: now, checkedOutIn: project.path, workspaceId: null },
      ...{ merged: false, ...alone },
    },
    {
      name: 'old',
      current: false,
      updatedAt: Date.parse('2026-01-01T00:00:00Z'),
      checkedOutIn: null,
      workspaceId: null,
      merged: false,
      ...alone,
    },
  ])
})

test('a new task starts from the newest of its branch, also on the server, and never leaves out what is not pushed', async () => {
  const { repository, create, client, project } = await setup()
  // Origin, like GitHub, and another clone of it, where a pull request is merged.
  const origin = join(temporaryFolder(), 'origin.git')
  execFileSync('git', ['clone', '--quiet', '--bare', repository, origin])
  git(repository, 'remote', 'add', 'origin', origin)
  git(repository, 'fetch', '--quiet', 'origin')
  const other = join(temporaryFolder(), 'other')
  execFileSync('git', ['clone', '--quiet', origin, other])
  writeFileSync(join(other, 'merged.txt'), 'merged on GitHub\n')
  git(other, 'add', '-A')
  commitAt(other, '2026-12-09T08:00:00Z', 'Merged on GitHub')
  git(other, 'push', '--quiet', 'origin', 'main')
  const merged = git(other, 'rev-parse', 'HEAD')

  // Main here is behind and does not know it yet: the task fetches, starts from origin, and has a branch of its own.
  const task = await create('After the merge')
  expect(task.base).toBe(merged)
  expect(existsSync(join(task.path, 'merged.txt'))).toBe(true)
  expect(() => git(task.path, 'rev-parse', '--abbrev-ref', '@{upstream}')).toThrow()
  // The folder of the user stays as it was.
  expect(git(repository, 'rev-parse', 'main')).not.toBe(merged)

  // Work here that is not pushed yet is newer: the next task starts from here.
  git(repository, 'merge', '--quiet', '--ff-only', 'origin/main')
  writeFileSync(join(repository, 'local.txt'), 'not pushed\n')
  git(repository, 'add', '-A')
  commitAt(repository, '2026-12-09T09:00:00Z', 'Not pushed')
  expect((await create('Local work')).base).toBe(git(repository, 'rev-parse', 'HEAD'))

  // Another branch that the user chose starts from its newest too.
  git(repository, 'branch', 'feature', merged)
  git(other, 'switch', '--quiet', '-c', 'feature')
  writeFileSync(join(other, 'feature.txt'), 'feature\n')
  git(other, 'add', '-A')
  commitAt(other, '2026-12-09T10:00:00Z', 'Feature on GitHub')
  git(other, 'push', '--quiet', 'origin', 'feature')
  const fromFeature = await client.request('workspace.create', {
    ...{ id: randomUUID(), projectId: project.id, name: 'Feature' },
    from: 'feature',
  })
  expect(fromFeature.base).toBe(git(other, 'rev-parse', 'HEAD'))
  expect(git(repository, 'rev-parse', 'feature')).toBe(merged)
})

test('a task brings in the newest of main when the user asks, and leaves to the agent what git cannot merge alone', async () => {
  const { repository, create, client } = await setup()
  const origin = join(temporaryFolder(), 'origin.git')
  execFileSync('git', ['clone', '--quiet', '--bare', repository, origin])
  git(repository, 'remote', 'add', 'origin', origin)
  git(repository, 'fetch', '--quiet', 'origin')
  git(repository, 'remote', 'set-head', 'origin', 'main')
  const other = join(temporaryFolder(), 'other')
  execFileSync('git', ['clone', '--quiet', origin, other])
  const merge = (file: string, text: string, message: string) => {
    writeFileSync(join(other, file), text)
    git(other, 'add', '-A')
    commitAt(other, '2026-12-09T08:00:00Z', message)
    git(other, 'push', '--quiet', 'origin', 'main')
  }
  const task = await create('Checkout')
  const update = () => client.request('workspace.update', { id: task.id })
  expect(await update()).toEqual({ state: 'nothing', branch: 'main', commits: 0, files: [] })

  // Merged on GitHub meanwhile: the task sees it once it is fetched, and git brings it in next to work not committed.
  merge('coupons.ts', 'export const coupons = 1\n', 'Coupons (#2)')
  writeFileSync(join(task.path, 'checkout.ts'), 'export const checkout = 1\n')
  git(repository, 'fetch', '--quiet', 'origin')
  expect((await client.request('workspace.changes', { id: task.id })).behind).toEqual({
    ...{ branch: 'main', commits: 1 },
    ...{ titles: ['Coupons (#2)'], more: 0 },
  })
  expect(await update()).toEqual({ state: 'updated', branch: 'main', commits: 1, files: [] })
  expect(existsSync(join(task.path, 'coupons.ts'))).toBe(true)
  expect(existsSync(join(task.path, 'checkout.ts'))).toBe(true)
  const after = await client.request('workspace.changes', { id: task.id })
  expect(after.behind).toEqual({ branch: 'main', commits: 0 })
  expect(after.files.map(({ path }) => path)).toEqual(['checkout.ts'])

  // With work of its own the task gets a merge, with the words of git itself.
  writeFileSync(join(task.path, 'own.ts'), 'export const own = 1\n')
  git(task.path, 'add', 'own.ts')
  commitAt(task.path, '2026-12-09T08:30:00Z', 'Own work')
  merge('prices.ts', 'export const prices = 1\n', 'Prices (#4)')
  expect(await update()).toEqual({ state: 'updated', branch: 'main', commits: 1, files: [] })
  expect(git(task.path, 'log', '-1', '--format=%s')).toBe(
    `Merge remote-tracking branch 'origin/main' into ${task.branch}`,
  )
  expect(git(task.path, 'log', '-1', '--format=%p').split(' ')).toHaveLength(2)
  expect(git(task.path, 'status', '--porcelain')).toBe('?? checkout.ts')

  // Main changes a file that the task has not committed: nothing is touched, and the agent should do it.
  merge('checkout.ts', 'export const checkout = 2\n', 'Checkout on main (#3)')
  const head = git(task.path, 'rev-parse', 'HEAD')
  expect(await update()).toEqual({ state: 'agent', branch: 'main', commits: 1, files: ['checkout.ts'] })
  expect(git(task.path, 'rev-parse', 'HEAD')).toBe(head)

  // Lines that both changed are for the agent too.
  git(task.path, 'add', '-A')
  commitAt(task.path, '2026-12-09T09:00:00Z', 'Checkout')
  expect(await update()).toEqual({ state: 'agent', branch: 'main', commits: 1, files: ['checkout.ts'] })
  expect(git(task.path, 'status', '--porcelain')).toBe('')
})

/** The engine runs this git until the test ends: the real one, after what `lines` of a shell do for some commands. */
function pretendGit(lines: string): void {
  const real = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  const bin = temporaryFolder()
  writeFileSync(join(bin, 'git'), `#!/bin/sh\nreal="${real}"\n${lines}\nexec "$real" "$@"\n`)
  chmodSync(join(bin, 'git'), 0o755)
  onTestFinished(() => {
    vi.unstubAllEnvs()
    findPrograms()
  })
  vi.stubEnv('PATH', `${bin}${delimiter}${process.env.PATH}`)
  findPrograms()
}

/** A task with a commit of its own, whose origin has a newer main. */
async function behindMain() {
  const { repository, create, client } = await setup()
  const origin = join(temporaryFolder(), 'origin.git')
  execFileSync('git', ['clone', '--quiet', '--bare', repository, origin])
  git(repository, 'remote', 'add', 'origin', origin)
  git(repository, 'fetch', '--quiet', 'origin')
  git(repository, 'remote', 'set-head', 'origin', 'main')
  const task = await create('Checkout')
  const commit = (folder: string, file: string, ...more: string[]) => {
    writeFileSync(join(folder, file), `${file}\n`)
    git(folder, 'add', '-A')
    git(folder, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '--quiet', '-m', file, ...more)
    return git(folder, 'rev-parse', 'HEAD')
  }
  commit(task.path, 'own.ts')
  const other = join(temporaryFolder(), 'other')
  execFileSync('git', ['clone', '--quiet', origin, other])
  const push = (file: string, ...more: string[]) => {
    const made = commit(other, file, ...more)
    git(other, 'push', '--quiet', 'origin', 'main')
    return made
  }
  const update = () => client.request('workspace.update', { id: task.id })
  return { repository, other, task, client, commit, push, update }
}

test.skipIf(process.platform === 'win32')(
  'main that moves while it is merged into a task comes in as it was, and takes nothing back',
  async () => {
    const { repository, other, task, commit, push, update } = await behindMain()
    const first = push('first.ts')
    // The next commit is known here, and becomes main while the engine looks at what is not committed.
    const next = commit(other, 'next.ts')
    git(other, 'push', '--quiet', 'origin', 'HEAD:next')
    git(repository, 'fetch', '--quiet', 'origin')
    pretendGit(
      `case "$*" in *" status "*) "$real" -C "${repository}" update-ref refs/remotes/origin/main ${next};; esac`,
    )
    expect(await update()).toEqual({ state: 'updated', branch: 'main', commits: 1, files: [] })
    expect(git(repository, 'rev-parse', 'origin/main')).toBe(next)
    expect(git(task.path, 'rev-parse', 'HEAD^2')).toBe(first)
    expect(git(task.path, 'diff', '--name-status', first, 'HEAD')).toBe('A\town.ts')
    // What came in between is still new to the task, and nothing of it is taken back.
    git(repository, 'push', '--quiet', 'origin', `${next}:refs/heads/main`)
    expect(await update()).toMatchObject({ state: 'updated', commits: 1 })
    expect(git(task.path, 'diff', '--name-status', next, 'HEAD')).toBe('A\town.ts')
  },
)

test('a file that main changes too is for the agent, also as the first one that is only changed, and by its old name', async () => {
  const { other, task, client, commit, push, update } = await behindMain()
  push('b.ts')
  expect(await update()).toMatchObject({ state: 'updated' })
  // The first line of the status, which begins with a space.
  writeFileSync(join(task.path, 'b.ts'), 'mine\n')
  expect(git(task.path, 'status', '--porcelain')).toBe('M b.ts')
  writeFileSync(join(other, 'b.ts'), 'theirs\n')
  push('c.ts')
  expect(await update()).toMatchObject({ state: 'agent', files: ['b.ts'] })
  git(task.path, 'checkout', '--quiet', 'b.ts')
  expect(await update()).toMatchObject({ state: 'updated' })
  // Main gives it another name.
  writeFileSync(join(task.path, 'b.ts'), 'mine\n')
  git(other, 'mv', 'b.ts', 'd.ts')
  push('e.ts')
  expect(await update()).toMatchObject({ state: 'agent', files: ['b.ts'] })
  expect(readFileSync(join(task.path, 'b.ts'), 'utf8')).toBe('mine\n')
  expect((await client.request('workspace.changes', { id: task.id })).behind).toMatchObject({ commits: 1 })
  // Lines that both changed, in a file whose name the user can read.
  git(task.path, 'checkout', '--quiet', 'b.ts')
  commit(task.path, 'ဈေး.md')
  writeFileSync(join(other, 'ဈေး.md'), 'theirs\n')
  push('f.ts')
  expect(await update()).toMatchObject({ state: 'agent', files: ['ဈေး.md'] })
})

test.skipIf(process.platform === 'win32')(
  'a git that cannot work out a merge still brings a task forward that has no commit of its own',
  async () => {
    const { task, push, update } = await behindMain()
    pretendGit('case "$*" in *" merge-tree "*) echo "usage: git merge-tree" >&2; exit 129;; esac')
    push('first.ts')
    const head = git(task.path, 'rev-parse', 'HEAD')
    await expect(update()).rejects.toThrow('Git could not work out the merge: this needs git 2.38 or newer.')
    expect(git(task.path, 'rev-parse', 'HEAD')).toBe(head)
    git(task.path, 'reset', '--quiet', '--hard', 'HEAD^')
    expect(await update()).toMatchObject({ state: 'updated', commits: 1 })
  },
)

test.skipIf(process.platform === 'win32')(
  'who wants a signature on what is merged gets it asked of main, and not of the merge of Vecdo',
  async () => {
    const { repository, task, push, update } = await behindMain()
    const key = join(temporaryFolder(), 'key')
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 't@example.com', '-f', key])
    const signers = join(temporaryFolder(), 'signers')
    writeFileSync(signers, `t@example.com ${readFileSync(`${key}.pub`, 'utf8')}`)
    const signed = ['-c', 'gpg.format=ssh', '-c', `user.signingKey=${key}`]
    for (const [name, value] of [
      ['merge.verifySignatures', 'true'],
      ['gpg.format', 'ssh'],
      ['gpg.ssh.allowedSignersFile', signers],
    ] as const)
      git(repository, 'config', name, value)
    push('unsigned.ts')
    const head = git(task.path, 'rev-parse', 'HEAD')
    await expect(update()).rejects.toThrow('the newest commit of main has no signature that git trusts')
    expect(git(task.path, 'rev-parse', 'HEAD')).toBe(head)
    // Signed by who may, while the user signs nothing themselves.
    const other = join(temporaryFolder(), 'signer')
    execFileSync('git', ['clone', '--quiet', git(repository, 'remote', 'get-url', 'origin'), other])
    const who = ['-c', 'user.name=T', '-c', 'user.email=t@example.com']
    git(other, ...who, ...signed, 'commit', '--quiet', '--allow-empty', '-S', '-m', 'Signed')
    git(other, 'push', '--quiet', 'origin', 'main')
    // By a key that they trust less than they ask for. Those of ssh are trusted fully.
    git(repository, 'config', 'gpg.minTrustLevel', 'ultimate')
    await expect(update()).rejects.toThrow('has no signature that git trusts')
    git(repository, 'config', 'gpg.minTrustLevel', 'fully')
    expect(await update()).toMatchObject({ state: 'updated', commits: 2 })
    expect(git(task.path, 'log', '-1', '--format=%P').split(' ')).toHaveLength(2)
  },
)

test('the Changes say what came to main: along main, a merged pull request by its title, at most 10', async () => {
  const { repository, create, client } = await setup()
  const origin = join(temporaryFolder(), 'origin.git')
  execFileSync('git', ['clone', '--quiet', '--bare', repository, origin])
  git(repository, 'remote', 'add', 'origin', origin)
  git(repository, 'fetch', '--quiet', 'origin')
  git(repository, 'remote', 'set-head', 'origin', 'main')
  const other = join(temporaryFolder(), 'other')
  execFileSync('git', ['clone', '--quiet', origin, other])
  const commit = (message: string, ...more: string[]) => {
    writeFileSync(join(other, 'log.txt'), `${message}\n`, { flag: 'a' })
    git(other, 'add', '-A')
    git(other, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '--quiet', '-m', message, ...more)
  }
  const task = await create('Orphan sweep')
  // A pull request merged on GitHub, with its own commit; then a commit on main itself, and one in Burmese.
  git(other, 'switch', '--quiet', '-c', 'fix-redirect')
  commit('Close the redirect')
  git(other, 'switch', '--quiet', 'main')
  const merge = ['-c', 'user.name=T', '-c', 'user.email=t@example.com', 'merge', '--quiet', '--no-ff', 'fix-redirect']
  git(
    other,
    ...merge,
    '-m',
    'Merge pull request #16 from me/fix-redirect',
    '-m',
    'fix(web): close the ?next= open redirect',
  )
  commit('fix(lint): the eslint errors (#17)')
  commit('ဈေးနှုန်းစာမျက်နှာ ပြင်ဆင်ချက်')
  // A repository whose merges are named by the title of the pull request: the next lines are its description.
  git(other, 'switch', '--quiet', '-c', 'prices')
  commit('Prices in kyat')
  git(other, 'switch', '--quiet', 'main')
  git(other, ...merge.slice(0, -1), 'prices', '-m', 'Add the price page (#18)', '-m', 'It shows the prices in kyat.')
  git(other, 'push', '--quiet', 'origin', 'main')
  git(repository, 'fetch', '--quiet', 'origin')
  const behind = async () => (await client.request('workspace.changes', { id: task.id })).behind
  expect(await behind()).toEqual({
    ...{ branch: 'main', commits: 6, more: 0 },
    titles: [
      'Add the price page (#18)',
      'ဈေးနှုန်းစာမျက်နှာ ပြင်ဆင်ချက်',
      'fix(lint): the eslint errors (#17)',
      'fix(web): close the ?next= open redirect (#16)',
    ],
  })
  // Many: the newest 10, and how many more.
  for (let n = 1; n <= 12; n++) commit(`Step ${n}`)
  git(other, 'push', '--quiet', 'origin', 'main')
  git(repository, 'fetch', '--quiet', 'origin')
  const many = await behind()
  expect(many).toMatchObject({ commits: 18, more: 6 })
  expect(many?.titles).toEqual([
    'Step 12',
    'Step 11',
    'Step 10',
    'Step 9',
    'Step 8',
    'Step 7',
    'Step 6',
    'Step 5',
    'Step 4',
    'Step 3',
  ])
})

test('what came to main leaves out the merge of the work of the task itself, and names commits without a message', async () => {
  const { repository, create, client } = await setup()
  const origin = join(temporaryFolder(), 'origin.git')
  execFileSync('git', ['clone', '--quiet', '--bare', repository, origin])
  git(repository, 'remote', 'add', 'origin', origin)
  git(repository, 'fetch', '--quiet', 'origin')
  git(repository, 'remote', 'set-head', 'origin', 'main')
  const other = join(temporaryFolder(), 'other')
  execFileSync('git', ['clone', '--quiet', origin, other])
  const as = ['-c', 'user.name=T', '-c', 'user.email=t@example.com']
  const task = await create('Fix the login')
  // The task's own pull request, merged on GitHub with a merge commit; the task goes on from its branch.
  writeFileSync(join(task.path, 'login.ts'), 'export const login = true\n')
  git(task.path, 'add', '-A')
  git(task.path, ...as, 'commit', '--quiet', '-m', 'Fix the login')
  git(task.path, 'push', '--quiet', 'origin', `HEAD:refs/heads/${task.branch}`)
  git(other, 'fetch', '--quiet', 'origin')
  git(
    other,
    ...as,
    'merge',
    '--quiet',
    '--no-ff',
    `origin/${task.branch}`,
    '-m',
    `Merge pull request #42 from me/${task.branch}`,
    '-m',
    'Fix the login',
  )
  git(other, 'push', '--quiet', 'origin', 'main')
  git(repository, 'fetch', '--quiet', 'origin')
  const behind = async () => (await client.request('workspace.changes', { id: task.id })).behind
  // Git counts the merge, but it brings nothing into the task.
  expect(await behind()).toEqual({ branch: 'main', commits: 1, titles: [], more: 0 })
  // Then others: one without a message, and one whose message holds the byte that apart records before.
  writeFileSync(join(other, 'log.txt'), 'a\n')
  git(other, 'add', '-A')
  git(other, ...as, 'commit', '--quiet', '--allow-empty-message', '-m', '')
  writeFileSync(join(other, 'log.txt'), 'b\n', { flag: 'a' })
  git(other, 'add', '-A')
  git(other, ...as, 'commit', '--quiet', '-m', 'One\x1etwo')
  git(other, 'push', '--quiet', 'origin', 'main')
  git(repository, 'fetch', '--quiet', 'origin')
  expect(await behind()).toEqual({ branch: 'main', commits: 3, titles: ['One\x1etwo', '(no message)'], more: 0 })
  // Ten more: the merge of the task's own work is older than the 10 that are listed, and is not counted with the rest.
  onMain(
    other,
    [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ message: `Step ${n}` })),
  )
  git(other, 'push', '--quiet', 'origin', 'main')
  git(repository, 'fetch', '--quiet', 'origin')
  const steps = [9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => `Step ${n}`)
  expect(await behind()).toEqual({ branch: 'main', commits: 12, titles: [...steps, 'One\x1etwo'], more: 1 })
})

test('a merge request of GitLab and a pull request of Bitbucket are named by their titles too', async () => {
  const { repository, create, client } = await setup()
  const origin = join(temporaryFolder(), 'origin.git')
  execFileSync('git', ['clone', '--quiet', '--bare', repository, origin])
  git(repository, 'remote', 'add', 'origin', origin)
  git(repository, 'fetch', '--quiet', 'origin')
  git(repository, 'remote', 'set-head', 'origin', 'main')
  const other = join(temporaryFolder(), 'other')
  execFileSync('git', ['clone', '--quiet', origin, other])
  const as = ['-c', 'user.name=T', '-c', 'user.email=t@example.com']
  const task = await create('Checkout')
  const merge = (branch: string, ...message: string[]) => {
    git(other, 'switch', '--quiet', '-c', branch, 'main')
    writeFileSync(join(other, `${branch}.txt`), `${branch}\n`)
    git(other, 'add', '-A')
    git(other, ...as, 'commit', '--quiet', '-m', `Work on ${branch}`)
    git(other, 'switch', '--quiet', 'main')
    git(other, ...as, 'merge', '--quiet', '--no-ff', branch, ...message.flatMap((part) => ['-m', part]))
  }
  // GitLab's own message: the title, what it closes, and the merge request on the last line.
  merge('prices', "Merge branch 'prices' into 'main'", 'ဈေးနှုန်း စာမျက်နှာ', 'Closes #7', 'See merge request me/shop!18')
  // Bitbucket's own.
  merge('redirect', 'Merged in redirect (pull request #19)', 'Close the open redirect', 'Approved-by: Thiri')
  // A merge by hand that only looks like them says what its subject says.
  merge('hand', "Merge branch 'hand' into 'main'", 'Some notes about it.')
  merge('bare', 'Merged in bare (pull request #21)')
  git(other, 'push', '--quiet', 'origin', 'main')
  git(repository, 'fetch', '--quiet', 'origin')
  expect((await client.request('workspace.changes', { id: task.id })).behind).toEqual({
    ...{ branch: 'main', commits: 8, more: 0 },
    titles: [
      'Merged in bare (pull request #21)',
      "Merge branch 'hand' into 'main'",
      'Close the open redirect (#19)',
      'ဈေးနှုန်း စာမျက်နှာ (!18)',
    ],
  })
})

test('who signed a merge off, approved it or wrote it is never its title, and a pull request without one is called by its branch', async () => {
  const { repository, create, client } = await setup()
  const origin = join(temporaryFolder(), 'origin.git')
  execFileSync('git', ['clone', '--quiet', '--bare', repository, origin])
  git(repository, 'remote', 'add', 'origin', origin)
  git(repository, 'fetch', '--quiet', 'origin')
  git(repository, 'remote', 'set-head', 'origin', 'main')
  const other = join(temporaryFolder(), 'other')
  execFileSync('git', ['clone', '--quiet', origin, other])
  const as = ['-c', 'user.name=T', '-c', 'user.email=t@example.com']
  const task = await create('Checkout')
  let merges = 0
  /** A merge on main of a branch with one commit: its subject, and each paragraph after it. */
  const merge = (...message: string[]) => {
    const branch = `work-${++merges}`
    git(other, 'switch', '--quiet', '-c', branch, 'main')
    writeFileSync(join(other, `${branch}.txt`), `${branch}\n`)
    git(other, 'add', '-A')
    git(other, ...as, 'commit', '--quiet', '-m', `Work on ${branch}`)
    git(other, 'switch', '--quiet', 'main')
    git(other, ...as, 'merge', '--quiet', '--no-ff', branch, ...message.flatMap((part) => ['-m', part]))
  }
  /** What came to main, the oldest first, after these merges. */
  const titlesAfter = async (merged: () => void) => {
    const before = merges
    merged()
    git(other, 'push', '--quiet', 'origin', 'main')
    git(repository, 'fetch', '--quiet', 'origin')
    const { behind } = await client.request('workspace.changes', { id: task.id })
    return (behind?.titles ?? []).slice(0, merges - before).reverse()
  }
  const signed = 'Signed-off-by: Thiri <thiri@example.com>'
  const github = await titlesAfter(() => {
    // GitHub's own message where sign-offs are required, and its words were taken out: only who signed it off.
    merge('Merge pull request #31 from me/sign-off', signed)
    // With its title, and who signed it off and wrote it after it.
    merge(
      'Merge pull request #32 from me/price-page',
      'Add the price page',
      `${signed}\nCo-authored-by: Min <min@example.com>`,
    )
    // Nothing after it at all, and a branch in folders: what is after its last slash.
    merge('Merge pull request #33 from me/myat/no-words')
    merge(
      'Merge pull request #34 from dependabot/npm_and_yarn/lodash-4.17.21',
      'Co-authored-by: A Very Long Name\n  <long@example.com>\nsigned-off-by : B <b@example.com>\nAcked-by: C',
    )
    // Titles in the form of a trailer of git, which git itself reads as one: they stay titles.
    merge('Merge pull request #35 from me/redirect', 'fix: close the redirect')
    merge('Merge pull request #36 from me/kyat', 'SHOP-12: prices in kyat', 'Reviewed-by: Thiri')
    merge('Merge pull request #37 from me/closes', 'Closes: #12', signed)
    // Even one that ends like who, before what is said about it: only the last lines of a message say who.
    merge('Merge pull request #38 from me/sort', 'Sort-by: keep the order of equal rows', 'It was not stable.', signed)
    // The subject goes on with other words: as it is.
    merge('Merge pull request #39 from me/words and more', signed)
  })
  expect(github).toEqual([
    'sign-off (#31)',
    'Add the price page (#32)',
    'no-words (#33)',
    'lodash-4.17.21 (#34)',
    'fix: close the redirect (#35)',
    'SHOP-12: prices in kyat (#36)',
    'Closes: #12 (#37)',
    'Sort-by: keep the order of equal rows (#38)',
    'Merge pull request #39 from me/words and more',
  ])
  const others = await titlesAfter(() => {
    // A repository whose merges are named by the title of the pull request: its subject, whatever follows.
    merge('Add the price page (#40)', signed)
    // A template of GitLab without the title, with who reviewed and approved it before or after the merge request.
    merge("Merge branch 'reviewed' into 'main'", 'Reviewed-by: Thiri\nApproved-by: Min', 'See merge request me/shop!41')
    merge("Merge branch 'approved' into 'main'", 'See merge request me/shop!42', 'Approved-by: Min')
    // With the title, it is the title.
    merge(
      "Merge branch 'prices' into 'main'",
      'ဈေးနှုန်း စာမျက်နှာ',
      'See merge request me/shop!43',
      'Approved-by: Min\nCo-authored-by: Thiri <thiri@example.com>',
    )
    // Bitbucket's own, with only who approved it.
    merge('Merged in approved (pull request #44)', 'Approved-by: Thiri')
  })
  expect(others).toEqual([
    'Add the price page (#40)',
    "Merge branch 'reviewed' into 'main'",
    "Merge branch 'approved' into 'main'",
    'ဈေးနှုန်း စာမျက်နှာ (!43)',
    'Merged in approved (pull request #44)',
  ])
})

test('what came to main is read again only when the task or main has moved', async () => {
  const { repository, create, client } = await setup()
  const origin = join(temporaryFolder(), 'origin.git')
  execFileSync('git', ['clone', '--quiet', '--bare', repository, origin])
  git(repository, 'remote', 'add', 'origin', origin)
  git(repository, 'fetch', '--quiet', 'origin')
  git(repository, 'remote', 'set-head', 'origin', 'main')
  const other = join(temporaryFolder(), 'other')
  execFileSync('git', ['clone', '--quiet', origin, other])
  const as = ['-c', 'user.name=T', '-c', 'user.email=t@example.com']
  const task = await create('Checkout')
  // The first look also fetches in the background, which the next ones within two minutes do not.
  expect((await client.request('workspace.changes', { id: task.id })).behind).toEqual({ branch: 'main', commits: 0 })
  // Twelve pull requests merged on GitHub meanwhile.
  const pulls = (...numbers: number[]) =>
    onMain(
      other,
      numbers.map((pull) => ({ pull, title: `Pull ${pull}` })),
    )
  pulls(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12)
  git(other, 'push', '--quiet', 'origin', 'main')
  git(repository, 'fetch', '--quiet', 'origin')
  const read = () => look(client, task.id)
  const titles = [12, 11, 10, 9, 8, 7, 6, 5, 4, 3].map((n) => `Pull ${n} (#${n})`)
  const first = await read()
  expect(first.behind).toEqual({ branch: 'main', commits: 24, titles, more: 2 })
  // Three, however many pull requests came: all that main has, those along main, and their titles.
  expect(first.walks).toHaveLength(3)
  // Nothing has moved: the same answer, and no commit of main is read again.
  const again = await read()
  expect(again.behind).toEqual(first.behind)
  expect(again.walks).toEqual([])
  // Main moves: read again.
  pulls(13)
  git(other, 'push', '--quiet', 'origin', 'main')
  git(repository, 'fetch', '--quiet', 'origin')
  const moved = await read()
  expect(moved.behind).toMatchObject({ commits: 26, titles: ['Pull 13 (#13)', ...titles.slice(0, 9)], more: 3 })
  expect(moved.walks).toHaveLength(3)
  // The task moves, to a commit that has one of them: read again.
  git(task.path, ...as, 'merge', '--quiet', '--no-edit', git(other, 'rev-parse', 'main~12'))
  const merged = await read()
  expect(merged.behind).toMatchObject({ commits: 24, more: 2 })
  expect(merged.behind?.titles?.at(-1)).toBe('Pull 4 (#4)')
  expect((await read()).walks).toEqual([])
})

// The pretend git is a shell script, which Windows does not start as `git`.
test.skipIf(process.platform === 'win32')(
  'when git cannot give the messages of what came to main, it is still counted, by its subjects, and read again',
  async () => {
    const { repository, create, client } = await setup()
    const origin = join(temporaryFolder(), 'origin.git')
    execFileSync('git', ['clone', '--quiet', '--bare', repository, origin])
    git(repository, 'remote', 'add', 'origin', origin)
    git(repository, 'fetch', '--quiet', 'origin')
    git(repository, 'remote', 'set-head', 'origin', 'main')
    const other = join(temporaryFolder(), 'other')
    execFileSync('git', ['clone', '--quiet', origin, other])
    const task = await create('Checkout')
    expect((await client.request('workspace.changes', { id: task.id })).behind).toEqual({ branch: 'main', commits: 0 })
    onMain(other, [{ pull: 1, title: 'Pull 1' }, { message: 'A fix' }, { message: '' }])
    git(other, 'push', '--quiet', 'origin', 'main')
    git(repository, 'fetch', '--quiet', 'origin')
    // A git that fails only where it is asked for whole messages, and is the real one for everything else.
    const bin = temporaryFolder()
    const real = execFileSync('sh', ['-c', 'command -v git']).toString().trim()
    const pretend = join(bin, 'git')
    writeFileSync(
      pretend,
      `#!/bin/sh\ncase "$*" in *"--format=%H%n%s%n%b"*) echo "made to fail" >&2; exit 1;; esac\nexec "${real}" "$@"\n`,
    )
    chmodSync(pretend, 0o755)
    vi.stubEnv('PATH', `${bin}${delimiter}${process.env.PATH}`)
    // The engine runs git by the whole path that it found when it started: here it finds the pretend one.
    findPrograms()
    // `look` takes the pretend git away again when it is done.
    const failed = await look(client, task.id)
    expect(failed.behind).toEqual({
      branch: 'main',
      commits: 4,
      titles: ['(no message)', 'A fix', 'Merge pull request #1 from me/pull-1'],
      more: 0,
    })
    expect(failed.walks).toHaveLength(2)
    // What git could not say whole is not kept: the next look asks again, and has the title of the pull request.
    const whole = await look(client, task.id)
    expect(whole.behind).toEqual({
      branch: 'main',
      commits: 4,
      titles: ['(no message)', 'A fix', 'Pull 1 (#1)'],
      more: 0,
    })
    expect(whole.walks).toHaveLength(3)
    expect((await look(client, task.id)).walks).toEqual([])
  },
)

test('in a shallow repository, what came to main is read every time, because more of its history can come', async () => {
  const { client } = await setup()
  const origin = join(temporaryFolder(), 'origin.git')
  execFileSync('git', ['clone', '--quiet', '--bare', temporaryRepository(), origin])
  const other = join(temporaryFolder(), 'other')
  execFileSync('git', ['clone', '--quiet', origin, other])
  onMain(other, [{ message: 'Second' }])
  git(other, 'push', '--quiet', 'origin', 'main')
  // The folder of the user has only the newest commit, like after `git clone --depth 1`.
  const shallow = join(temporaryFolder(), 'shallow')
  execFileSync('git', ['clone', '--quiet', '--depth', '1', pathToFileURL(origin).href, shallow])
  expect(git(shallow, 'rev-parse', '--is-shallow-repository')).toBe('true')
  const project = await client.request('project.add', { id: randomUUID(), path: shallow })
  const task = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name: 'Shallow' })
  expect((await client.request('workspace.changes', { id: task.id })).behind).toEqual({ branch: 'main', commits: 0 })
  onMain(other, [{ pull: 1, title: 'Pull 1' }])
  git(other, 'push', '--quiet', 'origin', 'main')
  git(shallow, 'fetch', '--quiet', 'origin')
  const first = await look(client, task.id)
  expect(first.behind).toEqual({ branch: 'main', commits: 2, titles: ['Pull 1 (#1)'], more: 0 })
  expect(first.walks).toHaveLength(3)
  expect((await look(client, task.id)).walks).toHaveLength(3)
  // With all of its history it is kept, like in any repository.
  git(shallow, 'fetch', '--quiet', '--unshallow', 'origin')
  expect((await look(client, task.id)).walks).toHaveLength(3)
  expect((await look(client, task.id)).walks).toEqual([])
})

test('merged branches are marked, and the user deletes them at once without losing work', async () => {
  const { client, repository, project, create } = await setup()
  git(repository, 'branch', 'done')
  git(repository, 'switch', '--quiet', '-c', 'open')
  writeFileSync(join(repository, 'open.txt'), 'open\n')
  git(repository, 'add', '-A')
  commitAt(repository, '2026-12-09T08:00:00Z', 'Open work')
  git(repository, 'switch', '--quiet', 'main')
  const task = await create('Login')
  const merged = async () =>
    Object.fromEntries(
      (await client.request('project.branches', { projectId: project.id })).map(({ name, merged }) => [name, merged]),
    )
  expect(await merged()).toEqual({ done: true, open: false, main: false, [task.branch]: true })

  // Only what has no folder and no task goes, and asking again deletes nothing.
  expect(await client.request('branch.cleanup', { projectId: project.id })).toEqual({ deleted: ['done'] })
  expect(Object.keys(await merged()).sort()).toEqual(['main', 'open', task.branch].sort())
  expect(await client.request('branch.cleanup', { projectId: project.id })).toEqual({ deleted: [] })
})

test('a task starts its branch from another branch, or goes on with one that nobody has', async () => {
  const { client, repository, project } = await setup()
  git(repository, 'switch', '--quiet', '-c', 'feature')
  writeFileSync(join(repository, 'feature.txt'), 'feature\n')
  git(repository, 'add', '--all')
  git(repository, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '--quiet', '-m', 'Feature')
  const feature = git(repository, 'rev-parse', 'HEAD')
  git(repository, 'switch', '--quiet', 'main')
  const make = (name: string, place: object) =>
    client.request('workspace.create', { id: randomUUID(), projectId: project.id, name, ...place })

  // From another branch: a new branch of the task, with the files of that branch, which stays as it was.
  const from = await make('From feature', { from: 'feature' })
  expect(from).toMatchObject({ branch: 'vecdo/from-feature', base: feature })
  expect(existsSync(join(from.path, 'feature.txt'))).toBe(true)
  expect(git(repository, 'rev-parse', 'feature')).toBe(feature)

  // On a branch that is there already: no new branch, and the commits of the task go to that branch.
  git(repository, 'branch', 'fix')
  const on = await make('Go on', { branch: 'fix' })
  expect(on).toMatchObject({ branch: 'fix', base: git(repository, 'rev-parse', 'main') })
  commitAt(on.path, '2026-06-01T00:00:00Z', 'Fix')
  expect(git(repository, 'rev-parse', 'fix')).toBe(git(on.path, 'rev-parse', 'HEAD'))

  // Git lets only one folder have a branch.
  await expect(make('Again', { branch: 'fix' })).rejects.toThrow(
    'fix is checked out in the folder of the task "Go on". Git lets only one folder have a branch.',
  )
  await expect(make('Again', { branch: 'main' })).rejects.toThrow(`main is checked out in ${project.name} itself`)
  await expect(make('Again', { branch: 'nothing' })).rejects.toThrow(`${project.name} has no branch nothing`)
  await expect(make('Again', { from: 'nothing' })).rejects.toMatchObject({ code: 'not_found' })
  await expect(make('Again', { from: 'feature', branch: 'fix' })).rejects.toThrow('not both')
  await expect(make('Again', { branch: '--force' })).rejects.toMatchObject({ code: 'invalid' })
  await expect(make('Again', { from: 'feature~1' })).rejects.toMatchObject({ code: 'not_found' })
  expect(await client.request('workspace.list', { projectId: project.id })).toHaveLength(2)
})

test('projects of older versions get the time of their newest task or message', () => {
  const folder = temporaryFolder()
  const older = join(folder, 'migrations')
  for (const name of readdirSync(MIGRATIONS).filter((name) => !name.endsWith('_project_branch'))) {
    cpSync(join(MIGRATIONS, name), join(older, name), { recursive: true })
  }
  const file = join(folder, 'data.db')
  const sqlite = new Database(file)
  migrate(drizzle({ client: sqlite }), { migrationsFolder: older })
  const [account, used, unused, workspace, chat, turn] = Array.from({ length: 6 }, () => randomUUID())
  sqlite.exec(`
    INSERT INTO account (id, family, label, created_at) VALUES ('${account}', 'claude', 'Old', 1);
    INSERT INTO project (id, name, path, created_at) VALUES ('${used}', 'shop', '/shop', 1), ('${unused}', 'blog', '/blog', 2);
    INSERT INTO workspace (id, project_id, name, branch, path, created_at)
      VALUES ('${workspace}', '${used}', 'old', 'vecdo/old', '/old', 10);
    INSERT INTO chat (id, workspace_id, title, created_at) VALUES ('${chat}', '${workspace}', 'Old', 11);
    INSERT INTO turn (id, chat_id, account_id, model, text, status, created_at)
      VALUES ('${turn}', '${chat}', '${account}', 'm', 'Fix it', 'finished', 20);
  `)
  sqlite.close()
  const store = new Store(file)
  onTestFinished(() => store.close())
  expect(store.listProjects()).toMatchObject([
    { id: used, usedAt: 20, branch: null },
    { id: unused, usedAt: null, branch: null },
  ])
})

test('tasks of folders without git from older versions are copies', () => {
  const folder = temporaryFolder()
  const older = join(folder, 'migrations')
  for (const name of readdirSync(MIGRATIONS).filter((name) => !name.endsWith('_workspace_copy'))) {
    cpSync(join(MIGRATIONS, name), join(older, name), { recursive: true })
  }
  const file = join(folder, 'data.db')
  const sqlite = new Database(file)
  migrate(drizzle({ client: sqlite }), { migrationsFolder: older })
  const [repository, plain, branched, copied] = Array.from({ length: 4 }, () => randomUUID())
  sqlite.exec(`
    INSERT INTO project (id, name, path, git, created_at) VALUES ('${repository}', 'shop', '/shop', 1, 1), ('${plain}', 'notes', '/notes', 0, 2);
    INSERT INTO workspace (id, project_id, name, branch, path, created_at)
      VALUES ('${branched}', '${repository}', 'a', 'vecdo/a', '/a', 1), ('${copied}', '${plain}', 'b', 'vecdo/b', '/b', 2);
  `)
  sqlite.close()
  const store = new Store(file)
  onTestFinished(() => store.close())
  expect(store.listWorkspaces().map(({ id, copy }) => ({ id, copy }))).toEqual([
    { id: branched, copy: false },
    { id: copied, copy: true },
  ])
})

// git status writes down what it found when it may take the lock of the index, which the agent's or the user's own git
// may need at that moment, and which stays when the engine is killed meanwhile.
test('the engine looks at what is not committed without the lock of the index', async () => {
  const { client, repository, project, create } = await setup()
  git(repository, 'branch', 'feature')
  const task = await create('Login')
  for (const folder of [repository, task.path]) {
    // The file as it is, but written at another time: git status would note that in the index.
    utimesSync(join(folder, 'README.md'), new Date('2020-01-01'), new Date('2020-01-01'))
    const index = join(git(folder, 'rev-parse', '--absolute-git-dir'), 'index')
    const before = readFileSync(index)
    const target = folder === repository ? { projectId: project.id } : { workspaceId: task.id }
    expect((await client.request('branch.preview', { ...target, branch: 'feature' })).consequences).toContain(
      'Nothing is changed without a commit, so nothing is lost.',
    )
    expect(readFileSync(index).equals(before)).toBe(true)
    // As git itself does it, when it may.
    git(folder, 'status')
    expect(readFileSync(index).equals(before)).toBe(false)
  }
})

test('switching a folder to another branch says first what happens, and refuses what git would refuse', async () => {
  const { client, repository, project, create } = await setup()
  git(repository, 'branch', 'feature')
  writeFileSync(join(repository, 'notes.txt'), 'not committed')
  const preview = await client.request('branch.preview', { projectId: project.id, branch: 'feature' })
  expect(preview.canSwitch).toBe(true)
  expect(preview.consequences).toContain(
    '1 changed file is not committed. They come along to feature; when feature changes the same files, git refuses and nothing changes.',
  )
  expect(preview.consequences.at(-1)).toMatch(/^Tasks keep working in their own folders/)

  // Nothing changed by the preview, then the switch.
  expect(git(repository, 'branch', '--show-current')).toBe('main')
  await client.request('branch.switch', { projectId: project.id, branch: 'feature' })
  expect(git(repository, 'branch', '--show-current')).toBe('feature')
  expect((await client.request('project.list', {})).find(({ id }) => id === project.id)?.branch).toBe('feature')

  const task = await create('Login')
  const refusals = async (target: { projectId?: string; workspaceId?: string }, branch: string) =>
    (await client.request('branch.preview', { ...target, branch })).consequences
  expect(await refusals({ projectId: project.id }, task.branch)).toEqual([
    `${task.branch} is checked out in the task "Login". Git lets only one folder have a branch.`,
  ])
  expect(await refusals({ projectId: project.id }, 'nope')).toEqual(['There is no branch nope.'])
  expect(await refusals({ projectId: project.id }, 'feature')).toEqual(['It is on feature already.'])
  await expect(client.request('branch.switch', { projectId: project.id, branch: 'nope' })).rejects.toMatchObject({
    code: 'invalid',
  })

  // A task goes on on another branch; its own branch stays.
  git(repository, 'switch', '--quiet', 'main')
  git(repository, 'branch', 'older')
  await client.request('branch.switch', { workspaceId: task.id, branch: 'older' })
  expect(git(task.path, 'branch', '--show-current')).toBe('older')
  const [moved] = await client.request('workspace.list', { projectId: project.id })
  expect(moved).toMatchObject({ branch: 'older', base: null })
  expect(git(repository, 'branch', '--list', 'vecdo/login')).toContain('vecdo/login')
})

test('a repository is cloned from its address into a new folder, and becomes a project', async () => {
  const { client, repository } = await setup()
  const place = temporaryFolder()
  const id = randomUUID()
  const path = join(place, 'shop-copy')
  const cloned = await client.request('project.clone', { id, url: `file://${repository}`, path })
  expect(cloned).toMatchObject({ id, name: 'shop-copy', path, git: true, branch: 'main' })
  expect(git(path, 'log', '--oneline').split('\n')).toHaveLength(1)
  expect((await client.request('project.clone', { id, url: `file://${repository}`, path })).id).toBe(id) // again

  // The same twice at once, like of a window that connects again meanwhile, is one clone, also where the folder that it
  // goes into is still to be made.
  const twice = { id: randomUUID(), url: `file://${repository}`, path: join(place, 'Projects', 'shop') }
  await expect(client.request('project.clone', { ...twice, id: randomUUID() })).rejects.toThrow(/No folder/)
  expect(existsSync(join(place, 'Projects'))).toBe(false)
  const both = [1, 2].map(() => client.request('project.clone', { ...twice, create: true }))
  expect((await Promise.all(both)).map((made) => [made.id, made.path])).toEqual([
    [twice.id, twice.path],
    [twice.id, twice.path],
  ])

  const refused = (url: string, where: string) =>
    client.request('project.clone', { id: randomUUID(), url, path: where })
  await expect(refused('--upload-pack=touch /tmp/x', join(place, 'a'))).rejects.toThrow(
    /not the address of a repository/,
  )
  await expect(refused(`file://${repository}`, path)).rejects.toThrow(/is there already/)
  await expect(refused(`file://${join(place, 'nothing')}`, join(place, 'b'))).rejects.toThrow(/could not be cloned/)
  expect(existsSync(join(place, 'b'))).toBe(false) // nothing left of the try
})

test('a repository is cloned as another repository of a project, like its backend, not as a project of its own', async () => {
  const { client, repository, project } = await setup()
  const place = temporaryFolder()
  const path = join(place, 'backend')
  const clone = (to = path) =>
    client.request('project.clone', {
      ...{ id: randomUUID(), url: `file://${repository}`, path: to, repositoryOf: project.id },
    })
  const owner = await clone()
  expect(owner).toMatchObject({ id: project.id, repositories: [path] })
  expect(git(path, 'log', '--oneline').split('\n')).toHaveLength(1)
  expect((await clone()).repositories).toEqual([path]) // again: nothing more
  if (process.platform === 'win32') expect((await clone(path.toUpperCase())).repositories).toEqual([path])
  expect((await client.request('project.list', {})).map(({ id }) => id)).toEqual([project.id])
})

test('a task may change other repositories of its project too, each in a folder and on a branch of its own', async () => {
  const { dataDir, client, project } = await setup()
  const backend = temporaryRepository()
  git(backend, 'branch', 'vecdo/payments') // taken, so the task gets the next name there
  await client.request('project.repositories', { projectId: project.id, paths: [backend] })
  const id = randomUUID()
  const create = () =>
    client.request('workspace.create', { id, projectId: project.id, name: 'Payments', repositories: [backend] })
  const task = await create()
  expect(task.branch).toBe('vecdo/payments')
  const [other] = task.repositories
  expect(task.repositories).toHaveLength(1)
  expect(other).toMatchObject({
    repository: backend,
    branch: 'vecdo/payments-2',
    base: git(backend, 'rev-parse', 'HEAD'),
  })
  expect(other?.path.startsWith(join(dataDir, 'workspaces'))).toBe(true)
  const folder = other?.path ?? ''
  expect(git(folder, 'branch', '--show-current')).toBe('vecdo/payments-2')
  // The user's own checkout of it stays as it is.
  expect(git(backend, 'branch', '--show-current')).toBe('main')
  expect(git(backend, 'status', '--porcelain')).toBe('')

  // Its changes, files and diffs are those of its folder there, and not of the task's own.
  writeFileSync(join(folder, 'api.txt'), 'new endpoint\n')
  const changes = (repository?: string) =>
    client.request('workspace.changes', { id, ...(repository ? { repository } : {}) }).then(({ files }) => files)
  expect(await changes(backend)).toEqual([{ path: 'api.txt', status: 'added', from: null, added: 1, removed: 0 }])
  expect(await changes()).toEqual([])
  expect((await client.request('workspace.diff', { id, repository: backend })).patch).toContain('+new endpoint')
  const top = await client.request('workspace.files', { id, repository: backend })
  expect(top.map(({ name, changed }) => [name, changed])).toEqual([
    ['README.md', false],
    ['api.txt', true],
  ])
  expect(await client.request('workspace.read', { id, path: 'api.txt', repository: backend })).toEqual({
    text: 'new endpoint\n',
    isCut: false,
    picture: null,
  })
  await expect(client.request('workspace.read', { id, path: 'api.txt' })).rejects.toMatchObject({ code: 'not_found' })

  // Asking again makes nothing twice.
  expect((await create()).repositories).toEqual(task.repositories)
  expect((await client.request('workspace.addRepository', { id, repository: backend })).repositories).toEqual(
    task.repositories,
  )
  expect(await client.request('workspace.list', { projectId: project.id })).toHaveLength(1)

  // When it is a project of Vecdo as well, its branch belongs to the task, like the branches of its own tasks.
  const asProject = await client.request('project.add', { id: randomUUID(), path: backend })
  const branches = await client.request('project.branches', { projectId: asProject.id })
  expect(branches.find(({ name }) => name === 'vecdo/payments-2')).toMatchObject({ workspaceId: id })
})

test('a commit is all that a task did only while its folders have nothing more, also those of other repositories', async () => {
  const data = temporaryFolder()
  const store = new Store(join(data, 'vecdo.db'))
  onTestFinished(() => store.close())
  const folders = [join(data, 'workspaces'), join(data, 'folders'), data] as const
  const workspaces = new Workspaces(store, new Backups(join(data, 'backups')), ...folders)
  const backend = temporaryRepository()
  const project = await workspaces.addProject({ id: randomUUID(), path: temporaryRepository(), create: false })
  await workspaces.setRepositories(project.id, [backend])
  const more = { name: 'Payments', repositories: [backend] }
  const { id, path, repositories } = await workspaces.create({ id: randomUUID(), projectId: project.id, ...more })
  const other = repositories[0]?.path ?? ''
  const commit = (folder: string) => {
    git(folder, 'add', '--all')
    git(folder, 'commit', '--quiet', '-m', 'Work')
    return git(folder, 'rev-parse', 'HEAD')
  }
  writeFileSync(join(path, 'pay.txt'), 'one')
  const pushed = commit(path)
  expect(await workspaces.isAllIn(id, pushed)).toBe(true)
  // Not committed, also where git was told to look away, and a new file.
  writeFileSync(join(path, 'pay.txt'), 'two')
  git(path, 'update-index', '--assume-unchanged', 'pay.txt')
  expect(git(path, 'status', '--porcelain')).toBe('')
  expect(await workspaces.isAllIn(id, pushed)).toBe(false)
  writeFileSync(join(path, 'pay.txt'), 'one')
  writeFileSync(join(path, 'new.txt'), 'new')
  expect(await workspaces.isAllIn(id, pushed)).toBe(false)
  // Committed and not pushed.
  const next = commit(path)
  expect([await workspaces.isAllIn(id, pushed), await workspaces.isAllIn(id, next)]).toEqual([false, true])
  writeFileSync(join(other, 'api.txt'), 'new endpoint')
  expect(await workspaces.isAllIn(id, next)).toBe(false)
  commit(other)
  expect(await workspaces.isAllIn(id, next)).toBe(false)
})

test('a task changes only other repositories of its project that have git and a commit, checked before it starts', async () => {
  const { client, project, repository } = await setup()
  const plain = temporaryFolder()
  const empty = temporaryFolder()
  git(empty, 'init', '--quiet')
  const outer = temporaryRepository()
  mkdirSync(join(outer, 'inside'))
  const unknown = temporaryRepository()
  const paths = [plain, empty, join(outer, 'inside')]
  await client.request('project.repositories', { projectId: project.id, paths })
  const make = (repositories: string[]) =>
    client.request('workspace.create', { id: randomUUID(), projectId: project.id, name: 'Both', repositories })
  await expect(make([unknown])).rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/not one of/) })
  await expect(make([plain])).rejects.toMatchObject({ message: expect.stringMatching(/has no git/) })
  await expect(make([empty])).rejects.toMatchObject({ message: expect.stringMatching(/has no commit yet/) })
  await expect(make([join(outer, 'inside')])).rejects.toMatchObject({ message: expect.stringMatching(/is inside/) })
  // Nothing was made: no task, and no branch in the project.
  expect(await client.request('workspace.list', { projectId: project.id })).toEqual([])
  expect(git(repository, 'branch', '--list', 'vecdo/*')).toBe('')

  const task = await make([])
  expect(task.repositories).toEqual([])
  await expect(client.request('workspace.addRepository', { id: task.id, repository: plain })).rejects.toMatchObject({
    code: 'invalid',
  })
})

test('project.prefetch warms origin once for workspace.create, is consumed on use, and later creates fetch fresh', async () => {
  const { repository, create, client, project } = await setup()
  const origin = join(temporaryFolder(), 'origin.git')
  execFileSync('git', ['clone', '--quiet', '--bare', repository, origin])
  git(repository, 'remote', 'add', 'origin', origin)
  git(repository, 'fetch', '--quiet', 'origin')
  const other = join(temporaryFolder(), 'other')
  execFileSync('git', ['clone', '--quiet', origin, other])

  writeFileSync(join(other, 'first.txt'), 'first\n')
  git(other, 'add', '-A')
  git(other, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '--quiet', '-m', 'First on GitHub')
  git(other, 'push', '--quiet', 'origin', 'main')
  const firstCommit = git(other, 'rev-parse', 'HEAD')

  // Warm the origin ref in the background, then wait until the remote-tracking ref reflects the prefetched commit.
  await client.request('project.prefetch', { projectId: project.id })
  await vi.waitFor(() => expect(git(repository, 'rev-parse', 'refs/remotes/origin/main')).toBe(firstCommit), {
    timeout: 20_000,
    interval: 25,
  })

  // A newer commit lands on origin after the prefetch read it. Whether the prefetch is still finishing or done, the
  // next task uses what it brought instead of fetching again, so it starts from the first commit, not the second.
  writeFileSync(join(other, 'second.txt'), 'second\n')
  git(other, 'add', '-A')
  git(other, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '--quiet', '-m', 'Second on GitHub')
  git(other, 'push', '--quiet', 'origin', 'main')
  const secondCommit = git(other, 'rev-parse', 'HEAD')

  const task1 = await create('Uses prefetch')
  expect(task1.base).toBe(firstCommit)
  expect(existsSync(join(task1.path, 'first.txt'))).toBe(true)
  expect(existsSync(join(task1.path, 'second.txt'))).toBe(false)
  expect(git(repository, 'rev-parse', 'refs/remotes/origin/main')).toBe(firstCommit)

  // The prefetch was used up, so the next task fetches fresh and starts from the second commit.
  const task2 = await create('Fetches fresh after consume')
  expect(task2.base).toBe(secondCommit)
  expect(existsSync(join(task2.path, 'second.txt'))).toBe(true)
})

test('workspace.create fetches outside the project lock so local branch checkouts and other operations never stall', async () => {
  const { repository, client, project } = await setup()
  git(repository, 'branch', 'local-only')

  // A server that hears of each fetch, and answers none before it may.
  let heard = Promise.withResolvers<void>()
  let release = Promise.withResolvers<void>()
  const server = createServer((_request, response) => {
    heard.resolve()
    void release.promise.then(() => {
      response.writeHead(404).end('Not found')
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  onTestFinished(() => {
    release.resolve()
    server.closeAllConnections()
    server.close()
  })
  const { port } = server.address() as AddressInfo
  git(repository, 'remote', 'add', 'origin', `http://127.0.0.1:${port}/shop.git`)

  // A task that waits for the server right now. Vecdo gives up a fetch after a while, which counts from the start of git:
  // on a slow runner of CI git was once so late that the server heard of it only then. Such a task waits for nothing any
  // more and says nothing here, so there is another one.
  const waiting = async () => {
    for (;;) {
      const asked = Date.now()
      const slow = client.request('workspace.create', {
        id: randomUUID(),
        projectId: project.id,
        name: 'Slow fetch task',
      })
      const waits = await Promise.race([
        heard.promise.then(() => Date.now() - asked < START_FETCH_MS - 2_000),
        slow.then(() => false),
      ])
      if (waits) return { slow }
      release.resolve()
      await slow
      heard = Promise.withResolvers()
      release = Promise.withResolvers()
    }
  }
  const { slow } = await waiting()

  // Creating a task on an existing local branch does not wait for `slow` meanwhile. It may itself take longer than `slow`
  // waits for the server, so what counts is which is done first: one that waited for `slow` could only end after it.
  const making = client.request('workspace.create', {
    id: randomUUID(),
    projectId: project.id,
    name: 'Fast local branch task',
    branch: 'local-only',
  })
  const first = await Promise.race([
    making.then(() => 'fast'),
    slow.then(
      () => 'slow',
      () => 'slow',
    ),
  ])
  expect(first).toBe('fast')
  const fast = await making
  expect(fast.branch).toBe('local-only')

  release.resolve()
  const finishedSlow = await slow
  expect(finishedSlow.base).toBe(git(repository, 'rev-parse', 'HEAD'))
})

test('workspace.create with multiple extra repositories creates worktrees for all of them in parallel', async () => {
  const { client, project } = await setup()
  const backend = temporaryRepository()
  const worker = temporaryRepository()
  await client.request('project.repositories', { projectId: project.id, paths: [backend, worker] })
  const created = await client.request('workspace.create', {
    id: randomUUID(),
    projectId: project.id,
    name: 'Multi repo task',
    repositories: [backend, worker],
  })
  expect(created.repositories).toHaveLength(2)
  expect(created.repositories.map((entry) => entry.repository).sort()).toEqual([backend, worker].sort())
  for (const entry of created.repositories) {
    expect(existsSync(entry.path)).toBe(true)
    expect(git(entry.path, 'rev-parse', 'HEAD')).toBe(entry.base)
  }
})

test('workspace.create with extra repositories sharing the same basename avoids worktree path collisions', async () => {
  const { client, project } = await setup()
  const parentA = temporaryFolder()
  const parentB = temporaryFolder()
  const repoA = join(parentA, 'api')
  const repoB = join(parentB, 'api')
  for (const repo of [repoA, repoB]) {
    mkdirSync(repo, { recursive: true })
    git(repo, 'init', '--quiet', '--initial-branch', 'main')
    writeFileSync(join(repo, 'README.md'), 'hi\n')
    git(repo, 'add', '-A')
    git(repo, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '--quiet', '-m', 'Initial')
  }
  await client.request('project.repositories', { projectId: project.id, paths: [repoA, repoB] })
  const created = await client.request('workspace.create', {
    id: randomUUID(),
    projectId: project.id,
    name: 'Shared slug task',
    repositories: [repoA, repoB],
  })
  expect(created.repositories).toHaveLength(2)
  const paths = created.repositories.map((entry) => entry.path)
  expect(new Set(paths).size).toBe(2)
  for (const entry of created.repositories) {
    expect(existsSync(entry.path)).toBe(true)
  }
})
