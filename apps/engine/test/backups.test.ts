import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import type { AgentAdapter } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { currentTree } from '../src/backups.ts'
import { startEngine } from '../src/engine.ts'
import { addAccount, collect, connect, ended, newChat, temporaryFolder, temporaryRepository } from './helpers.ts'

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' })
    .toString()
    .trim()

/** A task whose agent does to the workspace what the test tells it. */
async function setup() {
  const dataDir = join(temporaryFolder(), 'data')
  const heard: string[] = []
  let work = (_cwd: string) => {}
  const agent: AgentAdapter = {
    ...echoAdapter(),
    run: ({ cwd, text }) => ({
      stop: () => {},
      events: (async function* () {
        heard.push(text)
        work(cwd)
        yield { type: 'text.delta' as const, text: 'Done.' }
        yield { type: 'turn.finished' as const }
      })(),
    }),
  }
  const engine = await startEngine(dataDir, { echo: agent, claude: agent, codex: agent, antigravity: agent })
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'echo')
  const { chat, workspace, project } = await newChat(client)
  const events = await collect(client, chat.id)
  let turns = 0
  const turn = async (change: (cwd: string) => void, text = 'go') => {
    work = change
    const id = randomUUID()
    await client.request('turn.start', { id, chatId: chat.id, accountId, model: 'any', text })
    await ended(events, ++turns)
    return id
  }
  const { path } = workspace
  const read = (file: string) => (existsSync(join(path, file)) ? readFileSync(join(path, file), 'utf8') : null)
  const write = (file: string, text: string) => writeFileSync(join(path, file), text)
  return { dataDir, client, workspace, project, path, events, heard, turn, read, write }
}

test('undo brings back the branch, the changed, the deleted and the never committed files', async () => {
  const { client, path, turn, read, write, events, heard } = await setup()
  write('.gitignore', 'ignored\n')
  write('mine.txt', 'never committed')
  write('README.md', 'changed but not committed')
  const [head, status] = [git(path, 'rev-parse', 'HEAD'), git(path, 'status', '--porcelain')]
  const id = await turn((cwd) => {
    writeFileSync(join(cwd, 'README.md'), 'by the agent')
    rmSync(join(cwd, 'mine.txt'))
    mkdirSync(join(cwd, 'new'))
    writeFileSync(join(cwd, 'new/file.txt'), 'x')
    writeFileSync(join(cwd, 'ignored'), 'like node_modules')
    git(cwd, 'add', '-A')
    git(cwd, 'commit', '--quiet', '-m', 'By the agent')
    writeFileSync(join(cwd, 'new/left-over.txt'), 'x')
  })
  expect(git(path, 'rev-parse', 'HEAD')).not.toBe(head)

  await client.request('turn.undo', { id })
  expect(read('README.md')).toBe('changed but not committed')
  expect(read('mine.txt')).toBe('never committed')
  expect(read('new/file.txt')).toBeNull()
  expect(read('new/left-over.txt')).toBeNull()
  expect(read('ignored')).toBe('like node_modules')
  expect(git(path, 'rev-parse', 'HEAD')).toBe(head)
  expect(git(path, 'status', '--porcelain')).toBe(status)
  expect(events.at(-1)?.event).toEqual({ type: 'turn.undone' })

  await turn(() => {}, 'next')
  expect(heard.at(-1)).toMatch(/^\(The user has undone the last changes\..*\n\nnext$/s)
  await turn(() => {}, 'after that')
  expect(heard.at(-1)).toBe('after that')
})

test('an earlier turn can be undone too, and what is undone is not lost', async () => {
  const { dataDir, client, workspace, project, path, turn, read } = await setup()
  const change = (text: string) => (cwd: string) => writeFileSync(join(cwd, 'a.txt'), text)
  await turn(change('1'))
  const second = await turn(change('2'))
  await turn(change('3'))
  await client.request('turn.undo', { id: second })
  expect(read('a.txt')).toBe('1')
  const backup = join(dataDir, 'backups', `${project.id}.git`)
  expect(git(backup, 'show', `refs/vecdo/${workspace.id}/undo-${second}:a.txt`)).toBe('3')
  expect(git(path, 'branch', '--show-current')).toBe(workspace.branch)
})

test('commits survive an agent that destroys the repository', async () => {
  const { dataDir, project, path, turn } = await setup()
  await turn((cwd) => git(cwd, 'commit', '--quiet', '--allow-empty', '-m', 'Work of a day'))
  const commit = git(path, 'rev-parse', 'HEAD')
  await turn((cwd) => {
    git(cwd, 'reset', '--quiet', '--hard', 'HEAD~1')
    git(cwd, 'reflog', 'expire', '--expire=now', '--all')
    git(cwd, 'gc', '--quiet', '--prune=now')
  })
  expect(() => git(path, 'cat-file', '-e', commit)).toThrow()
  await turn(() => {})
  const backup = join(dataDir, 'backups', `${project.id}.git`)
  expect(git(backup, 'show', '--no-patch', '--format=%s', commit)).toBe('Work of a day')
  git(backup, 'gc', '--quiet', '--prune=now')
  expect(git(backup, 'show', '--no-patch', '--format=%s', commit)).toBe('Work of a day')
  expect(git(backup, 'rev-parse', 'main')).toBe(git(project.path, 'rev-parse', 'main'))
})

test('commits survive when a branch of somebody else is rewritten', async () => {
  const { dataDir, project, turn } = await setup()
  const first = git(project.path, 'rev-parse', 'main')
  git(project.path, 'commit', '--quiet', '--allow-empty', '-m', 'Work of a colleague')
  const commit = git(project.path, 'rev-parse', 'main')
  await turn((cwd) => git(cwd, 'update-ref', 'refs/heads/main', first))
  await turn(() => {})
  const backup = join(dataDir, 'backups', `${project.id}.git`)
  expect(git(backup, 'rev-parse', 'main')).toBe(first)
  git(backup, 'gc', '--quiet', '--prune=now')
  expect(git(backup, 'show', '--no-patch', '--format=%s', commit)).toBe('Work of a colleague')
})

test('hooks of the project do not run, and a failed copy does not stop the work', async () => {
  const { dataDir, project, path, turn, events } = await setup()
  const hooks = join(project.path, '.git/hooks')
  mkdirSync(hooks, { recursive: true })
  for (const hook of ['pre-push', 'pre-commit', 'post-commit']) {
    writeFileSync(join(hooks, hook), `#!/bin/sh\necho x >> "${join(path, 'hook-ran')}"\nexit 1\n`)
    chmodSync(join(hooks, hook), 0o755)
  }
  await turn(() => {})
  expect(existsSync(join(path, 'hook-ran'))).toBe(false)
  expect(events.some((e) => e.event.type === 'notice')).toBe(false)

  rmSync(join(dataDir, 'backups', `${project.id}.git`), { recursive: true })
  writeFileSync(join(dataDir, 'backups', `${project.id}.git`), 'not a repository')
  await turn(() => {})
  expect(events.find((e) => e.event.type === 'notice')?.event).toMatchObject({
    text: expect.stringContaining('This turn cannot be undone'),
  })
  expect(events.at(-1)?.event).toEqual({ type: 'turn.finished' })
})

test('undo needs a turn that is over and was kept', async () => {
  const { client, turn } = await setup()
  await turn(() => {})
  await expect(client.request('turn.undo', { id: randomUUID() })).rejects.toMatchObject({ code: 'not_found' })
})

test('the kept index of a copy gives the same tree as a fresh one, and keeps what it has read', async () => {
  const repository = temporaryRepository()
  const scratch = temporaryFolder()
  const kept = join(scratch, 'kept.index')
  let made = 0
  const same = async () => {
    const fresh = await currentTree(repository, join(scratch, `fresh-${made++}.index`))
    expect(await currentTree(repository, kept, { keep: true })).toBe(fresh)
  }
  const inKept = () =>
    execFileSync('git', ['-C', repository, 'ls-files'], { env: { ...process.env, GIT_INDEX_FILE: kept } })
      .toString()
      .split('\n')
  await same()
  // A video the agent made, which git does not track: kept, so that it is not read again next time.
  writeFileSync(join(repository, 'render.mp4'), 'frames')
  await same()
  expect(inKept()).toContain('render.mp4')
  writeFileSync(join(repository, 'render.mp4'), 'other frames')
  await same()
  // Left out since: .gitignore names it now.
  writeFileSync(join(repository, '.gitignore'), 'render.mp4\n')
  await same()
  expect(inKept()).not.toContain('render.mp4')
  rmSync(join(repository, '.gitignore'))
  await same()
  rmSync(join(repository, 'render.mp4'))
  await same()
  // The worktree tracks more, like after a commit of the agent, and a tracked file stays when it is ignored.
  writeFileSync(join(repository, 'notes.md'), 'notes')
  git(repository, 'add', 'notes.md')
  git(repository, 'commit', '--quiet', '-m', 'Notes')
  await same()
  writeFileSync(join(repository, '.gitignore'), 'notes.md\n')
  await same()
  expect(inKept()).toContain('notes.md')
  // Git cleans up what no commit names, like after Storage cleaned the backups: the kept index starts afresh.
  writeFileSync(join(repository, 'render.mp4'), 'new frames')
  // Written a while ago, so that git trusts what the index says about it and does not read it again.
  const earlier = new Date(Date.now() - 60_000)
  utimesSync(join(repository, 'render.mp4'), earlier, earlier)
  await currentTree(repository, kept, { keep: true })
  git(repository, 'gc', '--quiet', '--prune=now')
  const after = await currentTree(repository, kept, { keep: true })
  // Git has the file again, so that the copy can be sent to the backup.
  expect(() => git(repository, 'cat-file', '-e', `${after}:render.mp4`)).not.toThrow()
  expect(after).toBe(await currentTree(repository, join(scratch, 'last.index')))
  // Also a folder of the copy that only the copies named, whose files git still has from elsewhere.
  rmSync(join(repository, 'render.mp4'))
  await currentTree(repository, kept, { keep: true })
  mkdirSync(join(repository, 'renders'))
  writeFileSync(join(repository, 'renders', 'take.mp4'), 'notes')
  utimesSync(join(repository, 'renders', 'take.mp4'), earlier, earlier)
  await currentTree(repository, kept, { keep: true })
  git(repository, 'gc', '--quiet', '--prune=now')
  const again = await currentTree(repository, kept, { keep: true })
  expect(git(repository, 'ls-tree', '-r', '--name-only', again).split('\n')).toContain('renders/take.mp4')
})
