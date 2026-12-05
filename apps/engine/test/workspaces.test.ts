import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { expect, onTestFinished, test } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { addAccount, connect, temporaryFolder, temporaryRepository } from './helpers.ts'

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

test('a repository with a commit is a project, a folder without git too, and each is added once', async () => {
  const { client, repository, project } = await setup()
  const add = (path: string) => client.request('project.add', { id: randomUUID(), path })
  expect(await add(repository)).toEqual(project)
  await expect(add(join(repository, 'missing'))).rejects.toMatchObject({ code: 'not_found' })
  const plain = temporaryFolder()
  const folder = await add(plain)
  expect(folder).toMatchObject({ path: plain, git: false })
  expect(await add(plain)).toEqual(folder)
  const empty = temporaryFolder()
  git(empty, 'init', '--quiet') // a branch cannot start from a repository without commits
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
  writeFileSync(join(path, 'picture.png'), Buffer.from([137, 80, 78, 71, 0, 1, 2]))
  writeFileSync(join(path, 'long.txt'), 'ä line of text\n'.repeat(40_000))
  symlinkSync('README.md', join(path, 'link'))

  expect(await client.request('workspace.read', { id, path: 'README.md' })).toEqual({
    text: '# Changed, not committed\n',
    isCut: false,
  })
  expect(await client.request('workspace.read', { id, path: 'picture.png' })).toEqual({ text: null, isCut: false })
  expect(await client.request('workspace.read', { id, path: 'link' })).toEqual({ text: null, isCut: false })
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
