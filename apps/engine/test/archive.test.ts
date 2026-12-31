import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Change } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { addAccount, collect, connect, ended, temporaryFolder, temporaryRepository } from './helpers.ts'

// Tasks leave the sidebar as the user wants: archived, which frees the disk and can be undone, or deleted. Projects are
// hidden, or forgotten by Vecdo without their folder being touched.

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' })
    .toString()
    .trim()

async function setup() {
  const dataDir = join(temporaryFolder(), 'data')
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(dataDir, { echo, claude: echo, codex: echo, antigravity: echo })
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  await client.request('settings.set', { review: false })
  const changes: Change[] = []
  await client.watchEngine((change) => changes.push(change))
  const accountId = await addAccount(client, 'echo')
  const repository = temporaryRepository()
  const project = await client.request('project.add', { id: randomUUID(), path: repository })
  /** A task with a chat, and what the chat says. */
  const task = async (name: string, projectId = project.id) => {
    const workspace = await client.request('workspace.create', { id: randomUUID(), projectId, name })
    const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: name })
    const events = await collect(client, chat.id)
    return { workspace, chat, events }
  }
  const say = (chatId: string, text: string, more = {}) =>
    client.request('turn.start', { id: randomUUID(), chatId, accountId, model: 'any', text, ...more })
  return { dataDir, client, changes, repository, project, task, say }
}

test('an archived task leaves its folder and comes back with what was not committed', async () => {
  const { client, repository, task, say } = await setup()
  const { workspace, chat, events } = await task('Login page')
  await say(chat.id, 'Hello')
  await ended(events)
  // A commit of its own, a change that is not committed, and a new file.
  writeFileSync(join(workspace.path, 'login.ts'), 'export const login = 1\n')
  git(workspace.path, 'add', 'login.ts')
  git(workspace.path, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '--quiet', '-m', 'Login')
  const head = git(workspace.path, 'rev-parse', 'HEAD')
  writeFileSync(join(workspace.path, 'README.md'), '# Test\n\nChanged.\n')
  writeFileSync(join(workspace.path, 'notes.txt'), 'later\n')

  const archived = await client.request('workspace.archive', { id: workspace.id })
  expect(archived.archivedAt).toEqual(expect.any(Number))
  expect(existsSync(workspace.path)).toBe(false)
  expect(git(repository, 'rev-parse', 'vecdo/login-page')).toBe(head)
  expect(git(repository, 'worktree', 'list')).not.toContain(workspace.path)
  // It is still there, with its chat, and says what to do.
  expect((await client.request('workspace.list', {})).find(({ id }) => id === workspace.id)?.archivedAt).toBe(
    archived.archivedAt,
  )
  expect(await client.request('chat.list', { workspaceId: workspace.id })).toHaveLength(1)
  await expect(say(chat.id, 'Go on')).rejects.toThrow('"Login page" is archived. Restore it to go on')
  await expect(client.request('workspace.changes', { id: workspace.id })).rejects.toThrow('Restore it to see its files')
  expect(await client.request('workspace.archive', { id: workspace.id })).toEqual(archived)

  const restored = await client.request('workspace.restore', { id: workspace.id })
  expect(restored.archivedAt).toBeNull()
  expect(git(workspace.path, 'branch', '--show-current')).toBe('vecdo/login-page')
  expect(git(workspace.path, 'rev-parse', 'HEAD')).toBe(head)
  expect(readFileSync(join(workspace.path, 'README.md'), 'utf8')).toBe('# Test\n\nChanged.\n')
  expect(readFileSync(join(workspace.path, 'notes.txt'), 'utf8')).toBe('later\n')
  // Not committed, as before (the helper trims the space before the first line).
  expect(git(workspace.path, 'status', '--porcelain')).toBe('M README.md\n?? notes.txt')
  await say(chat.id, 'Go on')
  await ended(events, 2)
})

test('a task is not archived or deleted while it waits for the user', async () => {
  const { client, task, say } = await setup()
  const { workspace, chat } = await task('Colours')
  await say(chat.id, 'ask Which one? | Red | Blue')
  // When many tests run at once, an agent takes a while to ask.
  await vi.waitFor(
    async () => expect((await client.request('chat.list', { workspaceId: workspace.id }))[0]?.status).toBe('waiting'),
    { timeout: 10_000 },
  )
  await expect(client.request('workspace.archive', { id: workspace.id })).rejects.toMatchObject({
    code: 'busy',
    message: '"Colours" works or waits for you now. Stop it first.',
  })
  await expect(client.request('workspace.delete', { id: workspace.id })).rejects.toMatchObject({ code: 'busy' })
  expect(existsSync(workspace.path)).toBe(true)
})

test('a branch that was deleted while the task was archived starts again where it was; one that moved on stays', async () => {
  const { client, repository, task } = await setup()
  const gone = await task('Gone')
  writeFileSync(join(gone.workspace.path, 'README.md'), 'Not committed\n')
  const head = git(gone.workspace.path, 'rev-parse', 'HEAD')
  await client.request('workspace.archive', { id: gone.workspace.id })
  git(repository, 'branch', '-D', 'vecdo/gone')
  await client.request('workspace.restore', { id: gone.workspace.id })
  expect(git(gone.workspace.path, 'rev-parse', 'HEAD')).toBe(head)
  expect(readFileSync(join(gone.workspace.path, 'README.md'), 'utf8')).toBe('Not committed\n')

  const moved = await task('Moved')
  writeFileSync(join(moved.workspace.path, 'README.md'), 'Not committed either\n')
  await client.request('workspace.archive', { id: moved.workspace.id })
  // The user went on with the branch in the meantime: nothing of that is lost.
  git(repository, 'checkout', '--quiet', 'vecdo/moved')
  writeFileSync(join(repository, 'later.txt'), 'newer\n')
  git(repository, 'add', 'later.txt')
  git(repository, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '--quiet', '-m', 'Later')
  const newer = git(repository, 'rev-parse', 'HEAD')
  await expect(client.request('workspace.restore', { id: moved.workspace.id })).rejects.toThrow(
    'vecdo/moved is checked out in another folder',
  )
  git(repository, 'checkout', '--quiet', 'main')
  await client.request('workspace.restore', { id: moved.workspace.id })
  expect(git(moved.workspace.path, 'rev-parse', 'HEAD')).toBe(newer)
  expect(readFileSync(join(moved.workspace.path, 'README.md'), 'utf8')).toBe('# Test\n')
})

/** Tasks that were archived while their folder was on another branch than their own, because their agent went there. */
async function setupElsewhere() {
  const made = await setup()
  const { client, repository, task } = made
  const commit = (folder: string) =>
    git(folder, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '--quiet', '-m', 'Work')
  /** Goes to another branch in the folder of a task, as `git switch` does it. */
  const to =
    (...where: string[]) =>
    (path: string) => {
      git(path, 'switch', '--quiet', ...where)
    }
  /** What its agent left there: a commit, a changed file, a new one and one that is gone. */
  const wentTo = async (name: string, go: (path: string) => void) => {
    const { id, path } = (await task(name)).workspace
    go(path)
    writeFileSync(join(path, 'work.ts'), 'export const work = 1\n')
    git(path, 'add', 'work.ts')
    commit(path)
    writeFileSync(join(path, 'work.ts'), 'export const work = 2\n')
    writeFileSync(join(path, 'notes.txt'), 'later\n')
    rmSync(join(path, 'README.md'))
    const stands = () => ({
      head: git(path, 'rev-parse', 'HEAD'),
      open: git(path, 'status', '--porcelain'),
      files: ['work.ts', 'notes.txt'].map((file) => readFileSync(join(path, file), 'utf8')),
      branch: git(path, 'branch', '--show-current'),
    })
    const before = stands()
    const refs = () => git(repository, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads')
    await client.request('workspace.archive', { id })
    return { id, before, refs, stands, restore: () => client.request('workspace.restore', { id }) }
  }
  return { ...made, commit, to, wentTo }
}

test('a folder that an agent had on another branch, or on a commit without one, comes back there as it was', async () => {
  const { dataDir, repository, commit, to, wentTo } = await setupElsewhere()
  const alone = await wentTo('Alone', to('--detach'))
  expect(alone.before).toMatchObject({ branch: '', open: 'D README.md\n M work.ts\n?? notes.txt' })
  // Git cleans up a commit that nothing names, and only the backups have it then.
  git(repository, 'gc', '--quiet', '--prune=now')
  expect(() => git(repository, 'cat-file', '-e', alone.before.head)).toThrow()
  const other = await wentTo('Other', to('-c', 'fix/other'))
  const refs = other.refs()
  for (const { before, stands, restore } of [alone, other]) {
    await restore()
    expect(stands()).toEqual(before)
  }
  expect(other.stands().branch).toBe('fix/other')

  // Its branch is gone by then, has newer work, or is in the folder of the user: nothing of that is changed.
  const gone = await wentTo('Gone', to('-c', 'fix/gone'))
  git(repository, 'branch', '-D', 'fix/gone')
  const moved = await wentTo('Moved', to('-c', 'fix/moved'))
  git(repository, 'switch', '--quiet', 'fix/moved')
  writeFileSync(join(repository, 'later.txt'), 'newer\n')
  git(repository, 'add', 'later.txt')
  commit(repository)
  git(repository, 'switch', '--quiet', 'main')
  const used = await wentTo('Used', to('-c', 'fix/used'))
  git(repository, 'switch', '--quiet', 'fix/used')
  const then = used.refs()
  for (const { before, stands, restore } of [gone, moved, used]) {
    await restore()
    expect(stands()).toEqual({ ...before, branch: '' })
  }
  expect(used.refs()).toBe(then)
  expect(then.split('\n')).toEqual(expect.arrayContaining(refs.split('\n')))

  // Of one that an older Vecdo archived nobody knows it, so it comes back on its own branch.
  git(repository, 'switch', '--quiet', 'main')
  const older = await wentTo('Older', to('--detach'))
  const [backup = ''] = readdirSync(join(dataDir, 'backups')).filter((name) => name.endsWith('.git'))
  const copies = join(dataDir, 'backups', backup)
  const kept = `refs/vecdo/${older.id}/archived`
  const as = ['-c', 'user.name=T', '-c', 'user.email=t@example.com']
  const without = git(copies, ...as, 'commit-tree', `${kept}^{tree}`, '-p', `${kept}^`, '-m', 'Before archived')
  git(copies, 'update-ref', kept, without)
  await older.restore()
  expect(git(repository, 'worktree', 'list')).toMatch(/older +\w+ \[vecdo\/older\]/)
})

test('its own branch, deleted while its folder was archived on another one, is made again where it was', async () => {
  const { repository, commit, to, wentTo } = await setupElsewhere()
  /** First with a commit on its own branch, which the other one does not have. */
  const later = (branch: string) => (path: string) => {
    writeFileSync(join(path, 'first.ts'), 'export const first = 1\n')
    git(path, 'add', 'first.ts')
    commit(path)
    to('-c', branch, 'main')(path)
  }
  const own = await wentTo('Own', later('fix/own'))
  const refs = own.refs()
  expect(refs).toContain('refs/heads/vecdo/own ')
  git(repository, 'branch', '-D', 'vecdo/own')
  // Only the backups have its commit then.
  git(repository, 'gc', '--quiet', '--prune=now')
  await own.restore()
  expect(own.stands()).toEqual(own.before)
  expect(own.refs()).toBe(refs)

  // Another branch has its name in the way by then. That one stays, and holds up nothing.
  const beside = await wentTo('Beside', later('fix/beside'))
  git(repository, 'branch', '-D', 'vecdo/beside')
  git(repository, 'branch', 'vecdo/beside/later', 'main')
  const then = beside.refs()
  await beside.restore()
  expect(beside.stands()).toEqual(beside.before)
  expect(beside.refs()).toBe(then)
})

test('a branch whose name reads like an option of git is no order: its folder comes back on the commit alone', async () => {
  const { wentTo } = await setupElsewhere()
  const odd = await wentTo('Odd', (path) => {
    // `git branch` makes none with such a name, but whoever writes a ref can.
    git(path, 'update-ref', 'refs/heads/--create=probe', 'HEAD')
    git(path, 'symbolic-ref', 'HEAD', 'refs/heads/--create=probe')
  })
  const refs = odd.refs()
  expect(refs).toContain('refs/heads/--create=probe ')
  await odd.restore()
  expect(odd.stands()).toEqual({ ...odd.before, branch: '' })
  expect(odd.refs()).toBe(refs)
})

test('a deleted task is gone with its chat and files; a branch with work of its own stays and is named', async () => {
  const { dataDir, client, changes, repository, task, say } = await setup()
  const empty = await task('Nothing done')
  const { workspace, chat, events } = await task('Payments')
  await say(chat.id, 'Look at this', {
    attachments: [
      { id: randomUUID(), name: 'note.txt', mediaType: 'text/plain', data: Buffer.from('hi').toString('base64') },
    ],
  })
  await ended(events)
  const [attachment] = readdirSync(join(dataDir, 'attachments'))
  writeFileSync(join(workspace.path, 'pay.ts'), 'export const pay = 1\n')
  git(workspace.path, 'add', 'pay.ts')
  git(workspace.path, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '--quiet', '-m', 'Pay')
  const notes = join(dataDir, 'context')
  const taskNotes = () =>
    readdirSync(notes, { recursive: true, encoding: 'utf8' }).filter((path) => /tasks[\\/]payments-/.test(path))
  expect(taskNotes().length).toBeGreaterThan(0)

  expect(await client.request('workspace.delete', { id: empty.workspace.id })).toEqual({ kept: [] })
  expect(git(repository, 'branch', '--list', 'vecdo/nothing-done')).toBe('')
  expect(await client.request('workspace.delete', { id: workspace.id })).toEqual({ kept: ['vecdo/payments'] })
  expect(git(repository, 'branch', '--list', 'vecdo/payments')).toContain('vecdo/payments')
  expect(existsSync(workspace.path)).toBe(false)
  expect(existsSync(join(dataDir, 'attachments', attachment ?? 'none'))).toBe(false)
  expect(taskNotes()).toEqual([])
  // Gone for every client and every list.
  expect((await client.request('workspace.list', {})).map(({ id }) => id)).toEqual([])
  expect(await client.request('chat.list', {})).toEqual([])
  expect(await client.request('decision.list', {})).toEqual([])
  expect(await client.request('chat.search', { query: 'Look' })).toEqual([])
  await expect(client.request('workspace.read', { id: workspace.id, path: 'pay.ts' })).rejects.toMatchObject({
    code: 'not_found',
  })
  expect(changes).toContainEqual({ kind: 'removed', what: 'workspace', id: workspace.id })
})

test('a copy of a folder without git is deleted with its branch in the history Vecdo keeps', async () => {
  const { dataDir, client, task } = await setup()
  const folder = temporaryFolder()
  writeFileSync(join(folder, 'a.txt'), 'a\n')
  const plain = await client.request('project.add', { id: randomUUID(), path: folder })
  const { workspace } = await task('Copy', plain.id)
  writeFileSync(join(workspace.path, 'b.txt'), 'b\n')
  const history = join(dataDir, 'folders', `${plain.id}.git`)
  expect(git(history, 'branch', '--list', 'vecdo/copy')).toContain('vecdo/copy')
  expect(await client.request('workspace.delete', { id: workspace.id })).toEqual({ kept: [] })
  expect(git(history, 'branch', '--list', 'vecdo/copy')).toBe('')
  expect(readdirSync(folder)).toEqual(['a.txt'])
})

test('a hidden project shows again when asked, and a removed one is forgotten without touching its folder', async () => {
  const { dataDir, client, changes, repository, project, task, say } = await setup()
  const hidden = await client.request('project.hide', { id: project.id, hidden: true })
  expect(hidden.hiddenAt).toEqual(expect.any(Number))
  expect((await client.request('project.list', {}))[0]?.hiddenAt).toBe(hidden.hiddenAt)
  expect((await client.request('project.hide', { id: project.id, hidden: false })).hiddenAt).toBeNull()

  const { chat, events } = await task('Waits')
  await task('Done')
  await say(chat.id, 'ask Go on? | Yes | No')
  await vi.waitFor(async () => expect((await client.request('decision.list', { status: 'waiting' })).length).toBe(1), {
    timeout: 10_000,
  })
  await expect(client.request('project.remove', { id: project.id })).rejects.toMatchObject({ code: 'busy' })
  const [question] = await client.request('decision.list', { status: 'waiting' })
  await client.request('decision.answer', { id: question?.id ?? '', answer: 'Yes' })
  await ended(events)

  const before = readdirSync(repository).sort()
  expect(await client.request('project.remove', { id: project.id })).toEqual({ kept: [] })
  expect(await client.request('project.list', {})).toEqual([])
  expect(await client.request('workspace.list', {})).toEqual([])
  expect(readdirSync(repository).sort()).toEqual(before)
  expect(git(repository, 'branch', '--format=%(refname:short)')).toBe('main')
  expect(existsSync(join(dataDir, 'backups', `${project.id}.git`))).toBe(false)
  expect(changes).toContainEqual({ kind: 'removed', what: 'project', id: project.id })
  // Added again, it comes back without its tasks.
  const again = await client.request('project.add', { id: randomUUID(), path: repository })
  expect(again).toMatchObject({ id: project.id, hiddenAt: null })
  expect(await client.request('workspace.list', { projectId: project.id })).toEqual([])
})
