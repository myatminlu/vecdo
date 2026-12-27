import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { BranchList } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { serverEnv, whatGitSaid } from '../src/platform.ts'
import { fetchProblem, serverOf } from '../src/workspaces.ts'
import { addAccount, collect, connect, temporaryFolder, temporaryRepository } from './helpers.ts'

// The menu of branches says how far each branch is from its copy on the server, fetches by itself when it opens, and
// Sync brings forward what is only behind, as the owner decided on 2026-12-09. Never on a timer. Each test makes and
// fetches repositories, which takes long on a slow computer.

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' })
    .toString()
    .trim()

/** A commit with a file, by someone who is not the user. */
const commit = (cwd: string, file: string, text = `${file}\n`) => {
  writeFileSync(join(cwd, file), text)
  git(cwd, 'add', '-A')
  git(cwd, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '--quiet', '-m', file)
  return git(cwd, 'rev-parse', 'HEAD')
}

async function setup() {
  const dataDir = join(temporaryFolder(), 'data')
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(dataDir, { echo, claude: echo, codex: echo, antigravity: echo })
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  await client.request('settings.set', { review: false })
  const repository = temporaryRepository()
  // Origin, like GitHub, which counts how often it is asked for what it has.
  const origin = join(temporaryFolder(), 'origin.git')
  execFileSync('git', ['clone', '--quiet', '--bare', repository, origin])
  const asked = join(temporaryFolder(), 'asked')
  const uploadPack = join(temporaryFolder(), 'upload-pack')
  writeFileSync(uploadPack, `#!/bin/sh\necho fetch >> '${asked}'\nexec git upload-pack "$@"\n`, { mode: 0o755 })
  git(repository, 'remote', 'add', 'origin', origin)
  // The sh of Git for Windows reads a backslash as an escape.
  git(repository, 'config', 'remote.origin.uploadpack', uploadPack.replaceAll('\\', '/'))
  git(repository, 'fetch', '--quiet', 'origin')
  git(repository, 'branch', '--quiet', '--set-upstream-to=origin/main', 'main')
  git(repository, 'remote', 'set-head', 'origin', 'main')
  rmSync(asked, { force: true })
  // Another clone, where others push and pull requests are merged.
  const other = join(temporaryFolder(), 'other')
  execFileSync('git', ['clone', '--quiet', origin, other])
  const project = await client.request('project.add', { id: randomUUID(), path: repository })
  const projectId = project.id
  return {
    ...{ client, repository, origin, other, project, projectId },
    /** How often origin was asked for what it has. */
    fetches: () => (existsSync(asked) ? readFileSync(asked, 'utf8').split('\n').filter(Boolean).length : 0),
    /** What the menu shows of a branch. */
    branch: (list: BranchList, name: string) => list.branches.find((branch) => branch.name === name),
    /** Commits pushed to a branch of origin from the other clone. */
    pushed: (branch: string, ...files: string[]) => {
      git(other, 'fetch', '--quiet', 'origin')
      git(other, 'switch', '--quiet', '-C', branch, `origin/${branch}`)
      for (const file of files) commit(other, file)
      git(other, 'push', '--quiet', 'origin', `HEAD:refs/heads/${branch}`)
      return git(other, 'rev-parse', 'HEAD')
    },
  }
}

test('opening the menu fetches once, also when it opens several times at once, and changes no branch', async () => {
  const { client, projectId, repository, fetches, branch, pushed } = await setup()
  const before = git(repository, 'rev-parse', 'main')
  pushed('main', 'a.txt', 'b.txt', 'c.txt')

  // What is known comes at once, and nothing is fetched yet: main does not know it is behind.
  const known = await client.request('branch.list', { projectId })
  expect(known.sync).toEqual({ server: 'origin', at: null, running: false, problem: null, said: null })
  expect(branch(known, 'main')).toMatchObject({ remote: 'origin/main', behind: 0, ahead: 0, catchUp: null })
  expect(fetches()).toBe(0)

  // Three menus open together: one fetch, after which each knows that main is 3 behind and can be brought forward.
  const opened = await Promise.all([1, 2, 3].map(() => client.request('branch.fetch', { projectId })))
  expect(fetches()).toBe(1)
  for (const list of opened) {
    expect(branch(list, 'main')).toMatchObject({ remote: 'origin/main', behind: 3, ahead: 0, catchUp: 'ready' })
    expect(list.sync).toMatchObject({ server: 'origin', at: expect.any(Number), running: false, problem: null })
  }
  // Just after, opening it again asks the server nothing.
  await client.request('branch.fetch', { projectId })
  expect(fetches()).toBe(1)
  // Only Sync changes a branch.
  expect(git(repository, 'rev-parse', 'main')).toBe(before)
  expect(existsSync(join(repository, 'a.txt'))).toBe(false)
}, 120_000)

test('Sync brings forward what is only behind, and leaves what has work of its own or changes not committed', async () => {
  const { client, projectId, repository, fetches, branch, pushed } = await setup()
  // feature: only behind its copy on origin, in no folder. apart: behind and ahead. mine: never pushed.
  git(repository, 'branch', '--quiet', 'feature')
  git(repository, 'push', '--quiet', '-u', 'origin', 'feature')
  git(repository, 'switch', '--quiet', '-c', 'apart')
  git(repository, 'push', '--quiet', '-u', 'origin', 'apart')
  commit(repository, 'apart-here.txt')
  git(repository, 'switch', '--quiet', '-c', 'mine', 'main')
  commit(repository, 'mine-1.txt')
  commit(repository, 'mine-2.txt')
  git(repository, 'switch', '--quiet', 'main')
  // fresh: made from origin/main and tracking it, with nothing of its own: merged, so it is for Clean up, not Sync.
  git(repository, 'branch', '--quiet', '--track', 'fresh', 'origin/main')
  const fresh = git(repository, 'rev-parse', 'fresh')
  const main = pushed('main', 'news.txt', 'more.txt')
  const feature = pushed('feature', 'feature.txt')
  pushed('apart', 'apart-there.txt')
  const apart = git(repository, 'rev-parse', 'apart')
  const mine = git(repository, 'rev-parse', 'mine')
  // A file that git does not know stays, and keeps nothing from moving.
  writeFileSync(join(repository, 'notes.txt'), 'mine\n')

  // feature has nothing of its own here, but its copy on GitHub has new work: it is behind, not merged.
  const opened = await client.request('branch.fetch', { projectId })
  expect(branch(opened, 'feature')).toMatchObject({
    merged: false,
    remote: 'origin/feature',
    behind: 1,
    catchUp: 'ready',
  })
  const synced = await client.request('branch.sync', { projectId })
  expect(fetches()).toBe(2)
  expect(synced.updated.toSorted((a, b) => a.name.localeCompare(b.name))).toEqual([
    { name: 'feature', commits: 1 },
    { name: 'main', commits: 2 },
  ])
  expect(synced.failed).toEqual([])
  // main moved in the folder of the project with its files; feature, which no folder has, only moved.
  expect(git(repository, 'rev-parse', 'main')).toBe(main)
  expect(existsSync(join(repository, 'news.txt'))).toBe(true)
  expect(readFileSync(join(repository, 'notes.txt'), 'utf8')).toBe('mine\n')
  expect(git(repository, 'rev-parse', 'feature')).toBe(feature)
  // What has commits of its own needs a merge, which Sync never does, and what was never pushed says so.
  expect(git(repository, 'rev-parse', 'apart')).toBe(apart)
  expect(git(repository, 'rev-parse', 'mine')).toBe(mine)
  expect(branch(synced, 'main')).toMatchObject({ behind: 0, ahead: 0, catchUp: null })
  expect(branch(synced, 'apart')).toMatchObject({ remote: 'origin/apart', behind: 1, ahead: 1, catchUp: 'apart' })
  expect(branch(synced, 'mine')).toMatchObject({ remote: null, behind: 0, ahead: 2, catchUp: null })
  expect(branch(synced, 'fresh')).toMatchObject({ merged: true, remote: null, behind: 0, catchUp: null })
  expect(git(repository, 'rev-parse', 'fresh')).toBe(fresh)

  // A change that is not committed keeps the folder of the project as it is.
  pushed('main', 'later.txt')
  writeFileSync(join(repository, 'README.md'), '# Changed here\n')
  const again = await client.request('branch.sync', { projectId })
  expect(fetches()).toBe(3)
  expect(again.updated).toEqual([])
  expect(branch(again, 'main')).toMatchObject({ behind: 1, catchUp: 'changed' })
  expect(git(repository, 'rev-parse', 'main')).toBe(main)
  expect(readFileSync(join(repository, 'README.md'), 'utf8')).toBe('# Changed here\n')
}, 120_000)

test('Sync moves the branch of a task that does not work, never one that works or a folder that is not Vecdo’s', async () => {
  const { client, projectId, repository, branch, pushed } = await setup()
  const accountId = await addAccount(client, 'echo')
  const task = async (name: string) => {
    const workspace = await client.request('workspace.create', { id: randomUUID(), projectId, name })
    git(workspace.path, 'push', '--quiet', 'origin', workspace.branch)
    return workspace
  }
  // A suggestion committed on GitHub to the branch of each task.
  const idle = await task('Idle')
  const changed = await task('Changed')
  const asking = await task('Asking')
  for (const { branch: name } of [idle, changed, asking]) pushed(name, `${name.replace('/', '-')}.txt`)
  writeFileSync(join(changed.path, 'README.md'), '# Not committed\n')
  const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: asking.id, title: 'Asking' })
  const events = await collect(client, chat.id)
  await client.request('turn.start', {
    id: randomUUID(),
    chatId: chat.id,
    accountId,
    model: 'any',
    text: 'ask Which? | A | B',
  })
  // A slow computer takes a while to start the agent.
  const asked = () => expect(events.some(({ event }) => event.type === 'decision.asked')).toBe(true)
  await vi.waitFor(asked, { timeout: 20_000 })
  // A folder of the user that is not Vecdo's, like a worktree of another app.
  const outside = join(temporaryFolder(), 'outside')
  git(repository, 'worktree', 'add', '--quiet', '-b', 'outside', outside)
  git(outside, 'push', '--quiet', 'origin', 'outside')
  pushed('outside', 'outside.txt')

  const synced = await client.request('branch.sync', { projectId })
  expect(synced.updated).toEqual([{ name: idle.branch, commits: 1 }])
  expect(existsSync(join(idle.path, 'vecdo-idle.txt'))).toBe(true)
  expect(branch(synced, changed.branch)).toMatchObject({ behind: 1, catchUp: 'changed', workspaceId: changed.id })
  expect(branch(synced, asking.branch)).toMatchObject({ behind: 1, catchUp: 'working', workspaceId: asking.id })
  expect(branch(synced, 'outside')).toMatchObject({ behind: 1, catchUp: 'elsewhere', workspaceId: null })
  expect(existsSync(join(changed.path, 'vecdo-changed.txt'))).toBe(false)
  expect(existsSync(join(asking.path, 'vecdo-asking.txt'))).toBe(false)
  expect(existsSync(join(outside, 'outside.txt'))).toBe(false)
}, 120_000)

test('a branch deleted on GitHub is merged when main has all its work, also squashed, and only then cleaned up', async () => {
  const { client, projectId, repository, other, branch } = await setup()
  for (const name of ['squashed', 'closed']) {
    git(repository, 'switch', '--quiet', '-c', name, 'main')
    commit(repository, `${name}-1.txt`)
    commit(repository, `${name}-2.txt`)
    git(repository, 'push', '--quiet', '-u', 'origin', name)
  }
  git(repository, 'switch', '--quiet', 'main')
  // On GitHub: one pull request is merged with its commits squashed into one, the other is closed, and both go.
  git(other, 'fetch', '--quiet', 'origin')
  git(other, 'merge', '--quiet', '--squash', 'origin/squashed')
  git(other, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '--quiet', '-m', 'Squashed (#5)')
  git(other, 'push', '--quiet', 'origin', 'main')
  git(other, 'push', '--quiet', 'origin', '--delete', 'squashed', 'closed')

  const fetched = await client.request('branch.fetch', { projectId })
  expect(branch(fetched, 'squashed')).toMatchObject({ merged: true, remote: null, behind: 0, ahead: 0 })
  // The work of the closed one is nowhere else now: not merged, and its commits are on no branch of origin.
  expect(branch(fetched, 'closed')).toMatchObject({ merged: false, remote: null, ahead: 2 })
  expect(await client.request('branch.cleanup', { projectId })).toEqual({ deleted: ['squashed'] })
  expect(git(repository, 'branch', '--list', 'closed')).not.toBe('')
}, 120_000)

test('a fetch that fails says so, keeps when the last one worked, and Sync still moves what that one brought', async () => {
  const { client, projectId, repository, branch, pushed } = await setup()
  const main = pushed('main', 'news.txt')
  const first = await client.request('branch.fetch', { projectId })
  expect(branch(first, 'main')).toMatchObject({ behind: 1, catchUp: 'ready' })
  // The server cannot be reached now.
  git(repository, 'remote', 'set-url', 'origin', 'https://127.0.0.1:9/shop.git')
  const synced = await client.request('branch.sync', { projectId })
  expect(synced.sync).toMatchObject({ server: '127.0.0.1', at: first.sync.at, problem: 'offline' })
  expect(synced.sync.said).toMatch(/127\.0\.0\.1/)
  expect(synced.updated).toEqual([{ name: 'main', commits: 1 }])
  expect(git(repository, 'rev-parse', 'main')).toBe(main)
  // Opening the menu again tries again, because the last one failed.
  expect((await client.request('branch.fetch', { projectId })).sync.problem).toBe('offline')
}, 120_000)

test('a repository without origin has nothing to sync, and a folder without git no branches', async () => {
  const dataDir = join(temporaryFolder(), 'data')
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(dataDir, { echo, claude: echo, codex: echo, antigravity: echo })
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const alone = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  const list = await client.request('branch.fetch', { projectId: alone.id })
  expect(list.sync).toEqual({ server: null, at: null, running: false, problem: null, said: null })
  expect(list.branches).toEqual([
    expect.objectContaining({ name: 'main', remote: null, behind: 0, ahead: 0, catchUp: null }),
  ])
  expect(await client.request('branch.sync', { projectId: alone.id })).toMatchObject({ updated: [], failed: [] })
  const folder = await client.request('project.add', { id: randomUUID(), path: temporaryFolder() })
  expect(await client.request('branch.sync', { projectId: folder.id })).toMatchObject({ branches: [], updated: [] })
})

test('the server is named after the address of origin', () => {
  expect(serverOf('https://github.com/me/shop.git')).toBe('GitHub')
  expect(serverOf('git@github.com:me/shop.git')).toBe('GitHub')
  expect(serverOf('ssh://git@ssh.github.com:443/me/shop.git')).toBe('GitHub')
  expect(serverOf('https://user:secret@gitlab.com/me/shop.git')).toBe('GitLab')
  expect(serverOf('git@bitbucket.org:me/shop.git')).toBe('Bitbucket')
  expect(serverOf('https://git.example.com/me/shop.git')).toBe('git.example.com')
  expect(serverOf('/Users/me/origin.git')).toBe('origin')
  expect(serverOf('file:///Users/me/origin.git')).toBe('origin')
  expect(serverOf('C:\\Users\\me\\origin.git')).toBe('origin')
  expect(serverOf('C:/Users/me/origin.git')).toBe('origin')
})

test('what went wrong in a fetch is told apart, without a password of the address', () => {
  const failed = (stderr: string) => fetchProblem(Object.assign(new Error('Command failed'), { stderr }))
  expect(failed("fatal: could not read Username for 'https://github.com': terminal prompts disabled\n")).toEqual({
    problem: 'login',
    said: "could not read Username for 'https://github.com': terminal prompts disabled",
  })
  expect(
    failed(
      'git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.\n',
    ),
  ).toEqual({ problem: 'login', said: 'git@github.com: Permission denied (publickey).' })
  expect(
    failed(
      "fatal: unable to access 'https://me:ghp_secret@github.com/me/shop.git/': Could not resolve host: github.com\n",
    ),
  ).toEqual({
    problem: 'offline',
    said: "unable to access 'https://github.com/me/shop.git/': Could not resolve host: github.com",
  })
  expect(failed("fatal: couldn't find remote ref main\n")).toEqual({
    problem: 'failed',
    said: "couldn't find remote ref main",
  })
  expect(fetchProblem(Object.assign(new Error('Command failed'), { killed: true }))).toMatchObject({
    problem: 'offline',
  })
})

test('git opens a window for a sign-in only when the user asked for it, never for what Vecdo does by itself', async () => {
  const { client, projectId, repository } = await setup()
  // A server that wants a sign-in, and a credential helper that writes down whether it may ask for one. The Git
  // Credential Manager, which comes with Git for Windows, reads that from the same variable.
  const server = createServer((_, response) => {
    response.writeHead(401, { 'www-authenticate': 'Basic realm="shop"' }).end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  onTestFinished(() => void server.close())
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/shop.git`
  const asked = join(temporaryFolder(), 'asked')
  const settings = join(temporaryFolder(), 'gitconfig')
  const helper = `!f() { echo "$1 \${GCM_INTERACTIVE:-may ask}" >> '${asked.replaceAll('\\', '/')}'; }; f`
  execFileSync('git', ['config', '--file', settings, 'credential.helper', helper])
  vi.stubEnv('GIT_CONFIG_GLOBAL', settings)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  vi.stubEnv('GCM_INTERACTIVE', undefined)
  onTestFinished(() => void vi.unstubAllEnvs())
  const told = () => {
    const lines = existsSync(asked) ? readFileSync(asked, 'utf8').split('\n').filter(Boolean) : []
    rmSync(asked, { force: true })
    return [...new Set(lines)]
  }

  git(repository, 'remote', 'set-url', 'origin', url)
  const opened = await client.request('branch.fetch', { projectId })
  expect(opened.sync).toMatchObject({ problem: 'login', said: expect.stringContaining('could not read Username') })
  expect(told()).toEqual(['get never'])
  // Clone is a button that the user just pressed, and a private repository is what it is often for.
  const path = join(temporaryFolder(), 'shop')
  const cloned = client.request('project.clone', { id: randomUUID(), url, path })
  await expect(cloned).rejects.toThrow(/could not be cloned: .*could not read Username/)
  expect(told()).toEqual(['get may ask'])
}, 60_000)

test('what the credential manager says when it may not ask is not what the user reads', () => {
  expect(serverEnv()).toMatchObject({ GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' })
  const missing = "fatal: could not read Username for 'https://github.com': terminal prompts disabled"
  const manager = 'fatal: Cannot prompt because user interactivity has been disabled.'
  expect(whatGitSaid(`${manager}\r\n${missing}\n`)).toBe(missing)
  expect(whatGitSaid(`${missing}\n${manager}`)).toBe(missing)
})
