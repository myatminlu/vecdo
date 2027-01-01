import { execFileSync, spawnSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type AgentEvent, type Backup, type Decision, PERMISSION } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import type { KeepLimits } from '../src/backups.ts'
import { startEngine } from '../src/engine.ts'
import { macGuard } from '../src/guard.ts'
import { copyTree, readTree, sameTree } from '../src/kept-files.ts'
import { isSecretPath } from '../src/secret-paths.ts'
import { Store } from '../src/store.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  memorySecrets,
  notOnWindowsYet,
  temporaryFolder,
  temporaryRepository,
  textOf,
} from './helpers.ts'

// What a command takes away is kept by the engine itself and proven before the command runs, and only the user puts it
// back (phase P3a, as the owner decided on 2026-12-19). Everything here happens in folders and repositories of the test.

// A test here runs many turns one after the other, each with git on real repositories and a server beside them: on a
// busy computer that takes longer than the time every test has, which the job on Windows has for all of them.
vi.setConfig({ testTimeout: 180_000 })

// Deleting in a temporary folder is never asked, and the guard leaves such folders open: what is asked about and what
// is guarded is in a folder of the test here, which goes when the test ends.
const base = fileURLToPath(new URL('../node_modules', import.meta.url))

function lastingFolder(): string {
  const folder = realpathSync(mkdtempSync(join(base, '.kept-test-')))
  onTestFinished(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }))
  return folder
}

/** A git repository with one commit, like `temporaryRepository`, in a folder that is not temporary. */
function lastingRepository(): string {
  const folder = lastingFolder()
  writeFileSync(join(folder, 'README.md'), '# Test\n')
  const run = (...args: string[]) => execFileSync('git', ['-C', folder, ...args], { stdio: 'pipe' })
  run('init', '--quiet', '--initial-branch=main')
  run('config', 'user.name', 'Test')
  run('config', 'user.email', 'test@example.com')
  run('config', 'core.autocrlf', 'false')
  run('add', '-A')
  run('commit', '--quiet', '-m', 'First')
  return folder
}

/** What is in the folder of what Vecdo kept, nothing when the folder was never made. */
const keptIn = (dataDir: string): string[] => {
  const folder = join(dataDir, 'backups', 'kept')
  return existsSync(folder) ? readdirSync(folder) : []
}

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' })
    .toString()
    .trim()

interface Keeping {
  limits?: Partial<KeepLimits>
  free?: (folder: string) => Promise<number | null>
  now?: () => number
  pullRequests?: (address: string, branch: string) => Promise<('open' | 'merged' | 'closed')[] | null>
  pullRequestsInto?: (address: string, branch: string) => Promise<number | null>
}

/**
 * An engine whose agent really runs what "do <command>" names in the folder of its task, once Vecdo let it, as a CLI
 * does. Everything else it says as the echo agent does.
 */
async function setup(keeping: Keeping = {}, dataDir = join(temporaryFolder(), 'data')) {
  const echo = echoAdapter({ delayMs: 0 })
  const agent: AgentAdapter = {
    ...echo,
    run: (input) => {
      // Before it may stand what Vecdo tells the agent, like what was left out in its last answer.
      const [, command] = /(?:^|\n)do ([^\n].*)$/s.exec(input.text) ?? []
      if (command === undefined) return echo.run(input)
      return {
        stop() {},
        events: (async function* (): AsyncGenerator<AgentEvent> {
          const permission = await input.permit(command)
          let said = permission.allowed ? 'ran' : `refused: ${permission.message}`
          if (permission.allowed) {
            const ran = spawnSync('/bin/sh', ['-c', command], { cwd: input.cwd, encoding: 'utf8' })
            if (ran.status !== 0) said = `failed: ${ran.stderr}`
          }
          yield { type: 'text.delta', text: said }
          yield { type: 'turn.finished' }
        })(),
      }
    },
  }
  let keepFor: ((decisionId: string) => Promise<Backup | null>) | null = null
  const engine = await startEngine(
    dataDir,
    { echo: agent, claude: agent, codex: agent, antigravity: agent },
    {
      ...{ secrets: memorySecrets(), guard: (command) => command, keeping },
      keepGate: (gate) => {
        keepFor = gate
      },
    },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = (await client.request('account.list', {}))[0]?.id ?? (await addAccount(client, 'echo'))
  /** A task in a new repository, whose main branch is on a server of the test: a bare repository beside it. */
  const task = async ({ lasting = false } = {}) => {
    const repository = lasting ? lastingRepository() : temporaryRepository()
    const server = join(temporaryFolder(), 'server.git')
    execFileSync('git', ['init', '--quiet', '--bare', '--initial-branch=main', server])
    git(repository, 'remote', 'add', 'origin', server)
    git(repository, 'push', '--quiet', '-u', 'origin', 'main')
    const project = await client.request('project.add', { id: randomUUID(), path: repository })
    const workspace = await client.request('workspace.create', {
      id: randomUUID(),
      projectId: project.id,
      name: 'Test',
    })
    const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Test' })
    const events = await collect(client, chat.id)
    let turns = 0
    /** Says it, answers the question that comes with `answer`, and gives what the agent said and what was asked. */
    const say = async (text: string, answer?: string | ((asked: Decision) => Promise<string>)) => {
      const from = events.length
      const before = new Set((await client.request('decision.list', {})).map(({ id }) => id))
      await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text })
      if (answer) {
        const waiting = await vi.waitFor(
          async () => {
            const [decision] = await client.request('decision.list', { status: 'waiting' })
            if (!decision) throw new Error('Nothing asked yet')
            return decision
          },
          { timeout: 20_000, interval: 50 },
        )
        const words = typeof answer === 'string' ? answer : await answer(waiting)
        await client.request('decision.answer', { id: waiting.id, answer: words })
      }
      await ended(events, ++turns)
      const asked = (await client.request('decision.list', {})).filter(({ id }) => !before.has(id))
      const said = events.slice(from)
      const kept = said.flatMap(({ event }) => (event.type === 'backup' ? [event] : []))
      return { text: textOf(said), asked, kept }
    }
    return { project, workspace, chat, events, say, path: workspace.path, repository, server }
  }
  const backups = () => client.request('backup.list', {})
  const gate = (decisionId: string) => (keepFor ? keepFor(decisionId) : Promise.resolve(null))
  return { engine, client, dataDir, task, backups, gate }
}

/** A branch beside the one of the folder, with `commits` of its own. Gives its newest commit. */
function branchWith(path: string, name: string, commits = 2): string {
  const own = git(path, 'symbolic-ref', '--short', 'HEAD')
  git(path, 'checkout', '--quiet', '-b', name)
  for (let n = 1; n <= commits; n++) {
    writeFileSync(join(path, `${name.replaceAll('/', '-')}-${n}.txt`), `${name} ${n}\n`)
    git(path, 'add', '-A')
    git(path, 'commit', '--quiet', '-m', `${name} ${n}`)
  }
  git(path, 'checkout', '--quiet', own)
  return git(path, 'rev-parse', name)
}

/** Git forgets everything that no branch names, as it does after its days: only a backup has it then. */
function forgetLost(path: string): void {
  git(path, 'reflog', 'expire', '--expire=now', '--all')
  git(path, 'gc', '--quiet', '--prune=now')
}

/** Every file, folder and link of a folder with its bytes and rights, as one text. */
function everythingIn(folder: string): string {
  const lines: string[] = []
  const walk = (path: string, name: string) => {
    const seen = lstatSync(path)
    const rights = (seen.mode & 0o777).toString(8)
    if (seen.isSymbolicLink()) lines.push(`link ${name} -> ${readlinkSync(path)}`)
    else if (seen.isDirectory()) {
      lines.push(`folder ${name} ${rights}`)
      for (const entry of readdirSync(path).sort()) walk(join(path, entry), `${name}/${entry}`)
    } else lines.push(`file ${name} ${rights} ${createHash('sha256').update(readFileSync(path)).digest('hex')}`)
  }
  walk(folder, '.')
  return lines.join('\n')
}

notOnWindowsYet(
  'a branch that is deleted is kept first, so nobody is asked, and Undo brings every commit back',
  async () => {
    const { client, task, backups, dataDir } = await setup()
    const { say, path, project } = await task()
    const tip = branchWith(path, 'feature/login', 3)
    git(path, 'branch', '--set-upstream-to=origin/main', 'feature/login')
    const commits = git(path, 'rev-list', 'feature/login')

    const said = await say('do git branch -D feature/login')
    expect(said.text).toBe('ran')
    expect(said.asked).toEqual([]) // nobody was asked
    expect(git(path, 'branch', '--list', 'feature/login')).toBe('')
    const [backup, ...more] = await backups()
    expect(more).toEqual([])
    expect(backup).toMatchObject({
      ...{ kind: 'branches', what: 'Branch feature/login', detail: '3 commits that are on no other branch' },
      ...{ status: 'kept', projectId: project.id, command: 'git branch -D feature/login', undoOf: null },
    })
    expect(backup?.expiresAt).toBe((backup?.createdAt ?? 0) + 7 * 24 * 60 * 60_000)
    // The chat says it where it happened, and that nobody was asked.
    expect(said.kept).toEqual([expect.objectContaining({ id: backup?.id, what: 'Branch feature/login', asked: false })])
    // Its commits are in the copy of the repository, as a ref of Vecdo's own, and as a bundle that git verifies.
    const copy = join(dataDir, 'backups', `${project.id}.git`)
    expect(git(copy, 'rev-parse', `refs/vecdo/kept/${backup?.id}/0`)).toBe(tip)
    const bundle = join(dataDir, 'backups', 'kept', backup?.id ?? '', 'git.bundle')
    expect(() => git(copy, 'bundle', 'verify', bundle)).not.toThrow()
    expect(backup?.bytes).toBe(lstatSync(bundle).size)

    // Git has forgotten the commits for good: only what Vecdo kept has them.
    forgetLost(path)
    expect(() => git(path, 'cat-file', '-e', `${tip}^{commit}`)).toThrow()
    const undone = await client.request('backup.undo', { id: backup?.id ?? '' })
    expect(undone).toMatchObject({ status: 'undone', bytes: 0 })
    expect(git(path, 'rev-parse', 'feature/login')).toBe(tip)
    expect(git(path, 'rev-list', 'feature/login')).toBe(commits)
    expect(git(path, 'status', '--porcelain', '--branch', '--untracked-files=no')).toContain('##')
    // What it followed on the server is back too.
    expect(git(path, 'config', 'branch.feature/login.merge')).toBe('refs/heads/main')
    // What Vecdo held of it is gone, and its room is free.
    expect(existsSync(join(dataDir, 'backups', 'kept', backup?.id ?? ''))).toBe(false)
    expect(git(copy, 'for-each-ref', 'refs/vecdo/kept/')).toBe('')
    // Again changes nothing.
    expect(await client.request('backup.undo', { id: backup?.id ?? '' })).toMatchObject({ status: 'undone' })
    expect(await backups()).toHaveLength(1)
  },
)

notOnWindowsYet('when the copy of the repository lost a commit, Undo takes it from the bundle', async () => {
  const { client, task, backups, dataDir } = await setup()
  const { say, path, project } = await task()
  const tip = branchWith(path, 'feature', 2)
  expect((await say('do git branch -D feature')).asked).toEqual([])
  const [backup] = await backups()
  forgetLost(path)
  const copy = join(dataDir, 'backups', `${project.id}.git`)
  git(copy, 'update-ref', '-d', `refs/vecdo/kept/${backup?.id}/0`)
  forgetLost(copy)
  await client.request('backup.undo', { id: backup?.id ?? '' })
  expect(git(path, 'rev-parse', 'feature')).toBe(tip)
})

notOnWindowsYet(
  'a branch that was moved over another is kept, and Undo gives both their commits and names back',
  async () => {
    const { client, task, backups } = await setup()
    const { say, path } = await task()
    const old = branchWith(path, 'old', 2)
    const fresh = branchWith(path, 'fresh', 1)
    const said = await say('do git branch -M fresh old')
    expect(said).toMatchObject({ text: 'ran', asked: [] })
    expect(git(path, 'rev-parse', 'old')).toBe(fresh)
    const [backup] = await backups()
    // A branch with other commits under a kept name is in the way: Undo keeps it first.
    await client.request('backup.undo', { id: backup?.id ?? '' })
    expect(git(path, 'rev-parse', 'old')).toBe(old)
    expect(git(path, 'rev-parse', 'fresh')).toBe(fresh)

    // The same with a branch that was put on another commit.
    const forced = await say('do git branch -f old fresh')
    expect(forced).toMatchObject({ text: 'ran', asked: [] })
    const [second] = await backups()
    // Meanwhile the branch got new work: Undo keeps that first, as a backup of its own, so that it can be undone too.
    const newer = branchWith(path, 'newer', 1)
    git(path, 'branch', '-f', 'old', newer)
    expect((await client.request('backup.inTheWay', { id: second?.id ?? '' })).lines).toEqual([
      `The branch old is there again, on other commits (${newer.slice(0, 7)})`,
    ])
    await client.request('backup.undo', { id: second?.id ?? '' })
    expect(git(path, 'rev-parse', 'old')).toBe(old)
    const [third] = await backups()
    expect(third).toMatchObject({ kind: 'branches', command: 'Undo', undoOf: second?.id, status: 'kept' })
    await client.request('backup.undo', { id: third?.id ?? '' })
    expect(git(path, 'rev-parse', 'old')).toBe(newer)
  },
)

notOnWindowsYet('a name that somebody gave a commit is kept first like a branch, and Undo gives it back', async () => {
  const { client, task, backups } = await setup()
  const { say, path } = await task()
  const tip = branchWith(path, 'feature', 2)
  git(path, 'update-ref', 'refs/tmp/look', tip)
  git(path, 'branch', '-D', 'feature')

  expect(await say('do git update-ref -d refs/tmp/look')).toMatchObject({ text: 'ran', asked: [] })
  expect(git(path, 'for-each-ref', 'refs/tmp/')).toBe('')
  const [backup] = await backups()
  expect(backup).toMatchObject({
    ...{ kind: 'branches', what: 'Git ref refs/tmp/look', detail: '2 commits that are on no other branch' },
    ...{ status: 'kept', command: 'git update-ref -d refs/tmp/look' },
  })
  forgetLost(path)
  expect(() => git(path, 'cat-file', '-e', `${tip}^{commit}`)).toThrow()
  // Somebody gave that name to another commit meanwhile: Undo keeps that first, so that it can be undone too.
  const main = git(path, 'rev-parse', 'main')
  git(path, 'update-ref', 'refs/tmp/look', main)
  expect((await client.request('backup.inTheWay', { id: backup?.id ?? '' })).lines).toEqual([
    `refs/tmp/look is there again, on other commits (${main.slice(0, 7)})`,
  ])
  await client.request('backup.undo', { id: backup?.id ?? '' })
  expect(git(path, 'rev-parse', 'refs/tmp/look')).toBe(tip)
  const [second] = await backups()
  expect(second).toMatchObject({ command: 'Undo', undoOf: backup?.id, what: 'Git ref refs/tmp/look', status: 'kept' })
  await client.request('backup.undo', { id: second?.id ?? '' })
  expect(git(path, 'rev-parse', 'refs/tmp/look')).toBe(main)

  // The same for a branch by its full name, where no folder is on it, and for a name that gets another commit.
  const other = branchWith(path, 'other', 1)
  expect(await say('do git update-ref -m tidy refs/heads/other main')).toMatchObject({ text: 'ran', asked: [] })
  expect(git(path, 'rev-parse', 'other')).toBe(main)
  const [third] = await backups()
  expect(third).toMatchObject({ what: 'Branch other', detail: '1 commit that is on no other branch' })
  await client.request('backup.undo', { id: third?.id ?? '' })
  expect(git(path, 'rev-parse', 'other')).toBe(other)
})

notOnWindowsYet('a name of git that is more than that is asked, and nothing of it is kept', async () => {
  const { task, backups } = await setup()
  const { say, path } = await task()
  const tip = branchWith(path, 'feature', 1)
  const never = async (command: string, words: RegExp) => {
    const said = await say(`do ${command}`, PERMISSION.no)
    expect(said.asked, command).toHaveLength(1)
    expect(said.asked[0], command).toMatchObject({
      ...{ title: 'Rewrite the git history?', backup: { kept: false, text: expect.stringMatching(words) } },
    })
    expect(said.text, command).toContain('refused')
  }
  await never('git update-ref refs/heads/main feature', /others work on too|is checked out in/)
  await never('git update-ref -d refs/heads/release/2.0', /others work on too/)
  // What git itself, or Vecdo, keeps there, and what the words do not say.
  for (const name of [
    'refs/tags/v1',
    'refs/stash',
    'refs/notes/commits',
    'refs/replace/x',
    'refs/vecdo/x',
    'HEAD',
    'x',
  ])
    await never(`git update-ref -d ${name}`, /cannot tell from the command/)
  await never('git update-ref refs/remotes/origin/main feature', /cannot tell from the command/)
  await never('git update-ref -d "refs/tmp/$X"', /cannot tell from the command/)
  await never('git update-ref --stdin < names.txt', /cannot tell from the command/)
  await never('GIT_DIR=.git git update-ref -d refs/tmp/x', /cannot tell from the command/)
  // One that stands for a branch: git would go there, and take that away.
  git(path, 'symbolic-ref', 'refs/tmp/led', 'refs/heads/feature')
  await never('git update-ref -d refs/tmp/led', /only stands for refs\/heads\/feature/)
  // One of a file, which would come back as something else.
  const file = git(path, 'rev-parse', 'HEAD:README.md')
  git(path, 'update-ref', 'refs/tmp/file', file)
  await never('git update-ref -d refs/tmp/file', /is no name of a commit/)
  // The branch on which a folder is: git branch does not take that away, and this would.
  const there = join(temporaryFolder(), 'there')
  git(path, 'worktree', 'add', '--quiet', there, 'feature')
  await never('git update-ref -d refs/heads/feature', /is checked out in/)
  expect(await backups()).toEqual([])
  expect(git(path, 'rev-parse', 'feature')).toBe(tip)
  expect(git(path, 'rev-parse', 'refs/tmp/file')).toBe(file)
})

notOnWindowsYet(
  'the main branch, release branches and what Vecdo cannot tell are asked, whatever could be kept',
  async () => {
    const { task, backups } = await setup()
    const { say, path, repository } = await task()
    branchWith(path, 'release/2.0', 1)
    branchWith(path, 'feature', 1)
    const never = async (command: string, words: RegExp, title?: string) => {
      const said = await say(`do ${command}`, PERMISSION.no)
      expect(said.asked, command).toHaveLength(1)
      expect(said.asked[0]?.backup, command).toMatchObject({ kept: false, text: expect.stringMatching(words) })
      if (title) expect(said.asked[0]?.title).toBe(title)
      expect(said.kept, command).toEqual([])
      expect(said.text).toContain('refused')
    }
    await never('git branch -D main', /others work on too/)
    await never('git branch -D release/2.0', /others work on too/)
    await never('git branch -f main feature', /others work on too/)
    await never('git branch -M feature main', /others work on too/)
    await never('git branch -M main elsewhere', /others work on too/)
    // What destroys the way back.
    await never('git reflog expire --expire=now --all', /cannot tell from the command/)
    await never('git gc --prune=now', /cannot tell from the command/)
    // The user's own checkout of the project.
    await never(`git -C ${repository} checkout -B feature`, /cannot tell/, 'Change your own checkout of the project?')
    // A tag, and a push with force that is not of the task's own branch.
    await never('git push origin :refs/tags/v1', /cannot tell from the command/)
    await never('git push --force origin main', /others work on too/)
    await never('git push --force origin feature', /cannot tell from the command/)
    // A line that does more: what is there when the command runs is open, and the worst part of the line decides.
    await never('git branch -D feature && git push origin main', /does more than this one command/)
    await never('git commit --allow-empty -m x; git branch -D feature', /does more than this one command/)
    // Words that are not what git gets: a variable, a setting, an alias, another git folder.
    await never('git branch -D $BRANCH', /cannot tell from the command/)
    await never('git -c core.hooksPath=x branch -D feature', /cannot tell from the command/)
    await never('GIT_DIR=.git git branch -D feature', /cannot tell from the command/)
    await never('git branch -D feature nothere*', /cannot tell from the command/)
    expect(await backups()).toEqual([])
    expect(git(path, 'rev-parse', '--verify', 'feature')).toBeTruthy()
  },
)

notOnWindowsYet(
  'turned off in "When to ask", every question is back, and what is allowed is still kept first',
  async () => {
    const { client, task, backups } = await setup()
    const { say, path } = await task()
    const tip = branchWith(path, 'feature', 2)
    const settings = await client.request('settings.get', {})
    expect(settings.askBefore.backedUp).toBe(false)
    await client.request('settings.set', { askBefore: { ...settings.askBefore, backedUp: true } })

    const refused = await say('do git branch -D feature', PERMISSION.no)
    expect(refused.asked).toHaveLength(1)
    expect(refused.asked[0]).toMatchObject({
      ...{ category: 'history', title: 'Delete or move a branch?' },
      backup: { kept: true, text: expect.stringContaining('Branch feature: 2 commits that are on no other branch') },
    })
    // Never for the task or for good, also when it is kept.
    expect(refused.asked[0]?.options.map(({ label }) => label)).toEqual([PERMISSION.once, PERMISSION.no])
    expect(await backups()).toEqual([])
    expect(git(path, 'rev-parse', 'feature')).toBe(tip)

    const allowed = await say('do git branch -D feature', PERMISSION.once)
    expect(allowed.text).toBe('ran')
    const [backup] = await backups()
    expect(allowed.kept).toEqual([expect.objectContaining({ id: backup?.id, asked: true })])
    await client.request('backup.undo', { id: backup?.id ?? '' })
    expect(git(path, 'rev-parse', 'feature')).toBe(tip)

    // Turned on again, nobody is asked.
    await client.request('settings.set', { askBefore: { ...settings.askBefore, backedUp: false } })
    expect((await say('do git branch -D feature')).asked).toEqual([])
  },
)

notOnWindowsYet(
  'without room on the disk, or over the limit, nothing is kept and it is a question that says so',
  async () => {
    let free = 1_000_000
    const { client, task, backups, dataDir } = await setup({
      free: async () => free,
      limits: { spare: 2_000_000, each: 50_000, all: 60_000 },
    })
    const { say, path, project, repository } = await task({ lasting: true })
    branchWith(path, 'feature', 1)
    const small = await say('do git branch -D feature', PERMISSION.no)
    expect(small.asked[0]?.backup).toEqual({ kept: false, text: 'The disk has only 1.0 MB free.' })
    expect(await backups()).toEqual([])
    expect(keptIn(dataDir)).toEqual([])

    // Bigger than one backup may be.
    free = 1_000_000_000
    git(path, 'checkout', '--quiet', '-b', 'big')
    writeFileSync(join(path, 'big.bin'), randomBytes(200_000))
    git(path, 'add', '-A')
    git(path, 'commit', '--quiet', '-m', 'Big')
    git(path, 'checkout', '--quiet', '-')
    const big = await say('do git branch -D big', PERMISSION.no)
    expect(big.asked[0]?.backup).toMatchObject({ kept: false, text: expect.stringMatching(/bigger than the/) })
    expect(await backups()).toEqual([])

    // Files too: the question says that nothing is kept, and what is allowed then goes as it did before.
    await client.request('project.access', { id: project.id, access: 'full' })
    mkdirSync(join(repository, 'media'))
    writeFileSync(join(repository, 'media', 'film.bin'), randomBytes(80_000))
    const files = await say(`do rm -rf ${join(repository, 'media')}`, PERMISSION.once)
    expect(files.asked[0]).toMatchObject({ category: 'data', backup: { kept: false } })
    expect(files.asked[0]?.backup?.text).toMatch(/bigger than the/)
    expect(existsSync(join(repository, 'media'))).toBe(false)
    expect(await backups()).toEqual([])

    // All together: one fits, the next would be more than Vecdo keeps.
    branchWith(path, 'one', 1)
    writeFileSync(join(repository, 'a.bin'), randomBytes(30_000))
    writeFileSync(join(repository, 'b.bin'), randomBytes(40_000))
    const first = await say(`do rm ${join(repository, 'a.bin')}`, PERMISSION.once)
    expect(first.kept).toHaveLength(1)
    const second = await say(`do rm ${join(repository, 'b.bin')}`, PERMISSION.no)
    expect(second.asked[0]?.backup).toMatchObject({
      kept: false,
      text: expect.stringMatching(/already keeps 30 KB for Undo/),
    })
    // The user removes what is kept, and there is room again.
    expect(await client.request('backup.remove', {})).toEqual({ freed: 30_000 })
    expect(await backups()).toEqual([])
    expect(keptIn(dataDir)).toEqual([])
    expect((await say(`do rm ${join(repository, 'b.bin')}`, PERMISSION.no)).asked[0]?.backup?.kept).toBe(true)
  },
)

notOnWindowsYet('a copy that cannot be made or proven is no backup: it is asked, and nothing of it stays', async () => {
  const { task, backups, dataDir } = await setup()
  const { say, path, project } = await task()
  const tip = branchWith(path, 'feature', 1)
  // A commit of the branch names a file that git no longer has: nothing proves that everything is kept.
  const blob = git(path, 'rev-parse', `${tip}:feature-1.txt`)
  rmSync(
    join(
      git(path, 'rev-parse', '--path-format=absolute', '--git-common-dir'),
      'objects',
      blob.slice(0, 2),
      blob.slice(2),
    ),
  )
  const said = await say('do git branch -D feature', PERMISSION.no)
  expect(said.asked).toHaveLength(1)
  expect(said.asked[0]?.backup).toMatchObject({ kept: false, text: expect.stringMatching(/Vecdo could not keep it/) })
  expect(await backups()).toEqual([])
  expect(keptIn(dataDir)).toEqual([])
  expect(git(join(dataDir, 'backups', `${project.id}.git`), 'for-each-ref', 'refs/vecdo/kept/')).toBe('')
})

test('a copy of files is proven by reading it again: a byte that differs is found', async () => {
  const folder = temporaryFolder()
  mkdirSync(join(folder, 'from', 'sub'), { recursive: true })
  writeFileSync(join(folder, 'from', 'a.txt'), 'one')
  writeFileSync(join(folder, 'from', 'sub', 'b.txt'), 'two')
  const limits = { bytes: 1000, entries: 100 }
  const read = await copyTree(join(folder, 'from'), join(folder, 'to'), limits)
  expect(read.map(({ path, type, size }) => [path, type, size])).toEqual([
    ['', 'folder', 0],
    ['a.txt', 'file', 3],
    ['sub', 'folder', 0],
    ['sub/b.txt', 'file', 3],
  ])
  expect(sameTree(read, await readTree(join(folder, 'to'), limits))).toBe(true)
  // The same size, another byte.
  writeFileSync(join(folder, 'to', 'sub', 'b.txt'), 'twO')
  expect(sameTree(read, await readTree(join(folder, 'to'), limits))).toBe(false)
  // One file more, or one less.
  writeFileSync(join(folder, 'to', 'sub', 'b.txt'), 'two')
  writeFileSync(join(folder, 'to', 'c.txt'), '')
  expect(sameTree(read, await readTree(join(folder, 'to'), limits))).toBe(false)
  rmSync(join(folder, 'to', 'c.txt'))
  rmSync(join(folder, 'to', 'a.txt'))
  expect(sameTree(read, await readTree(join(folder, 'to'), limits))).toBe(false)
  // More than fits is not read to its end.
  await expect(copyTree(join(folder, 'from'), join(folder, 'small'), { bytes: 4, entries: 100 })).rejects.toThrow(
    /grew/,
  )
  await expect(copyTree(join(folder, 'from'), join(folder, 'few'), { bytes: 1000, entries: 2 })).rejects.toThrow(
    /more than 2 files/,
  )
})

test.skipIf(process.platform === 'win32')(
  'a link or a pipe in the place of a file is never read as the file',
  async () => {
    const folder = temporaryFolder()
    mkdirSync(join(folder, 'from'))
    writeFileSync(join(folder, 'secret'), 'a key')
    symlinkSync(join(folder, 'secret'), join(folder, 'from', 'link'))
    const limits = { bytes: 1000, entries: 100 }
    const read = await copyTree(join(folder, 'from'), join(folder, 'to'), limits)
    // Kept as the link it is, not as what it leads to.
    expect(read.find(({ path }) => path === 'link')).toMatchObject({ type: 'link', hash: join(folder, 'secret') })
    expect(lstatSync(join(folder, 'to', 'link')).isSymbolicLink()).toBe(true)
    // Something that is no file, folder or link is not kept, and nothing waits for it.
    execFileSync('mkfifo', [join(folder, 'from', 'pipe')])
    await expect(copyTree(join(folder, 'from'), join(folder, 'again'), limits)).rejects.toThrow(
      /no file, folder or link/,
    )
  },
)

notOnWindowsYet(
  'files that are deleted are still asked, kept first when allowed, and Undo gives the same bytes back',
  async () => {
    const { client, task, backups, dataDir } = await setup()
    const { say, project, repository } = await task({ lasting: true })
    await client.request('project.access', { id: project.id, access: 'full' })
    const assets = join(repository, 'assets')
    mkdirSync(join(assets, 'deep', 'er'), { recursive: true })
    writeFileSync(join(assets, 'photo.bin'), randomBytes(300_000))
    writeFileSync(join(assets, 'deep', 'er', 'notes.txt'), 'မြန်မာစာ\n')
    writeFileSync(join(assets, '.env'), 'TOKEN=only-here\n')
    writeFileSync(join(assets, 'run.sh'), '#!/bin/sh\n')
    chmodSync(join(assets, 'run.sh'), 0o755)
    chmodSync(join(assets, '.env'), 0o600)
    symlinkSync('photo.bin', join(assets, 'newest'))
    mkdirSync(join(assets, 'empty'))
    const before = everythingIn(assets)

    // Not allowed: nothing is kept, and nothing goes.
    const refused = await say(`do rm -rf ${assets}`, PERMISSION.no)
    expect(refused.asked[0]).toMatchObject({
      ...{ category: 'data', title: 'Delete files?' },
      backup: { kept: true, text: expect.stringContaining('Folder assets: 9 files and folders, 300 KB') },
    })
    expect(await backups()).toEqual([])
    expect(everythingIn(assets)).toBe(before)

    // Allowed: it is a question as before, because files are not passed, and Vecdo keeps them before the command runs.
    const allowed = await say(`do rm -rf ${assets}`, PERMISSION.once)
    expect(allowed.text).toBe('ran')
    expect(allowed.asked).toHaveLength(1)
    expect(existsSync(assets)).toBe(false)
    const [backup] = await backups()
    expect(backup).toMatchObject({ kind: 'files', what: 'Folder assets', where: repository, status: 'kept' })
    expect(backup?.bytes).toBeGreaterThan(300_000)
    expect(allowed.kept).toEqual([expect.objectContaining({ id: backup?.id, asked: true })])
    // Only the user reads what is kept: nobody else of this computer.
    const kept = join(dataDir, 'backups', 'kept', backup?.id ?? '')
    expect(lstatSync(kept).mode & 0o077).toBe(0)

    expect((await client.request('backup.inTheWay', { id: backup?.id ?? '' })).lines).toEqual([])
    await client.request('backup.undo', { id: backup?.id ?? '' })
    expect(everythingIn(assets)).toBe(before)
    expect(existsSync(kept)).toBe(false)

    // Something else is there when it is undone: that is kept first, so the Undo can be undone.
    const again = await say(`do rm -rf ${assets}`, PERMISSION.once)
    const [second] = await backups()
    expect(again.kept[0]?.id).toBe(second?.id)
    writeFileSync(assets, 'newer work of the user')
    expect((await client.request('backup.inTheWay', { id: second?.id ?? '' })).lines).toEqual([
      `${assets} is there again`,
    ])
    await client.request('backup.undo', { id: second?.id ?? '' })
    expect(everythingIn(assets)).toBe(before)
    const [third] = await backups()
    expect(third).toMatchObject({ kind: 'files', what: 'File assets', command: 'Undo', undoOf: second?.id })
    await client.request('backup.undo', { id: third?.id ?? '' })
    expect(readFileSync(assets, 'utf8')).toBe('newer work of the user')
    // And once more, back to the folder.
    const [fourth] = await backups()
    expect(fourth).toMatchObject({ what: 'Folder assets', undoOf: third?.id })
    await client.request('backup.undo', { id: fourth?.id ?? '' })
    expect(everythingIn(assets)).toBe(before)
  },
)

notOnWindowsYet('files are kept only where the engine can tell exactly which, in a folder of the project', async () => {
  const { client, task, backups } = await setup()
  const { say, project, repository } = await task({ lasting: true })
  await client.request('project.access', { id: project.id, access: 'full' })
  const elsewhere = lastingFolder()
  writeFileSync(join(elsewhere, 'mine.txt'), 'of the user')
  writeFileSync(join(repository, 'a.log'), 'a')
  writeFileSync(join(repository, 'b.log'), 'b')
  const not = async (command: string, words: RegExp) => {
    const said = await say(`do ${command}`, PERMISSION.no)
    expect(said.asked[0]?.backup, command).toMatchObject({ kept: false, text: expect.stringMatching(words) })
  }
  await not(`rm ${join(elsewhere, 'mine.txt')}`, /in no folder of this project/)
  await not(`rm ${repository}/*.log`, /cannot tell from the command/)
  await not(`rm $HOME/x ${join(repository, 'a.log')}`, /cannot tell from the command/)
  await not(`cd ${repository} && touch c.log && rm a.log`, /does more than this one command/)
  await not(`find ${repository} -name '*.log' -delete`, /cannot tell from the command/)
  await not(`rm ${join(repository, 'not-there.log')}`, /nothing of it is there/i)
  // A link to a file outside is kept as the link it is, which is all that rm takes.
  symlinkSync(join(elsewhere, 'mine.txt'), join(repository, 'link'))
  const link = await say(`do rm ${join(repository, 'link')}`, PERMISSION.once)
  expect(link.kept).toHaveLength(1)
  const [backup] = await backups()
  await client.request('backup.undo', { id: backup?.id ?? '' })
  expect(readlinkSync(join(repository, 'link'))).toBe(join(elsewhere, 'mine.txt'))
  // But not with a / after it: then all that it leads to goes, and the link stays.
  const [folder, inside] = [join(elsewhere, 'photos'), join(repository, 'photos')]
  mkdirSync(folder)
  writeFileSync(join(folder, 'one.txt'), 'of the user')
  symlinkSync(folder, inside)
  for (const word of [`${inside}/`, `${inside}/.`]) await not(`rm -rf ${word}`, /is a link, and with the \/ after it/)
  // After cd, the path is where the command runs.
  const after = await say(`do cd ${repository} && rm a.log b.log`, PERMISSION.once)
  expect(after.kept).toEqual([expect.objectContaining({ what: '2 files', detail: 'a.log, b.log' })])
})

notOnWindowsYet(
  'with full permission files go without a question once they are kept and proven, with Undo',
  async () => {
    const { client, task, backups } = await setup()
    const { say, project, repository, chat } = await task({ lasting: true })
    // Where nothing holds the agent: the data guard keeps all outside the folders of the task as it is.
    await client.request('project.access', { id: project.id, access: 'full' })
    await client.request('settings.set', { fullPermission: true })
    const assets = join(repository, 'assets')
    mkdirSync(join(assets, 'icons'), { recursive: true })
    writeFileSync(join(assets, 'icons', 'logo.svg'), '<svg/>')
    const before = everythingIn(assets)

    const command = `rm -rf ${assets}`
    const said = await say(`do ${command}`)
    expect(said).toMatchObject({ text: 'ran', asked: [] })
    expect(existsSync(assets)).toBe(false)
    const [backup, ...others] = await backups()
    expect(others).toEqual([])
    expect(backup).toMatchObject({ kind: 'files', status: 'kept', what: 'Folder assets', command })
    // The chat says what was kept, and the log which step it was, so that Undo stands beside it.
    expect(said.kept).toEqual([expect.objectContaining({ id: backup?.id, asked: false })])
    const { passed } = await client.request('passed.list', { chatId: chat.id })
    expect(passed).toMatchObject([
      { category: 'data', title: 'Delete files?', detail: command, by: 'fullPermission', backupId: backup?.id },
    ])
    await client.request('backup.undo', { id: backup?.id ?? '' })
    expect(everythingIn(assets)).toBe(before)

    // Nothing of it is there, so nothing goes, and nobody has to know.
    const nothing = await say(`do rm -f ${join(repository, 'not-there.log')}`)
    expect(nothing).toMatchObject({ text: 'ran', asked: [], kept: [] })
  },
)

notOnWindowsYet('with full permission what cannot be kept first is left out, and nothing of it is gone', async () => {
  const { client, task, backups } = await setup({ limits: { each: 4 } })
  const { say, project, repository } = await task({ lasting: true })
  await client.request('project.access', { id: project.id, access: 'full' })
  await client.request('settings.set', { fullPermission: true })
  const elsewhere = lastingFolder()
  const [theirs, big] = [join(elsewhere, 'mine.txt'), join(repository, 'big.bin')]
  for (const file of [theirs, big]) writeFileSync(file, 'more than four bytes')
  for (const [command, file, why] of [
    [`rm ${theirs}`, theirs, /in no folder of this project/],
    [`rm ${big}`, big, /bigger than the/],
  ] as const) {
    const said = await say(`do ${command}`)
    expect(said.text, command).toContain('This has not been done, and it is left out')
    expect(said.asked, command).toMatchObject([
      { status: 'answered', answer: PERMISSION.no, byVecdo: true, aside: { state: 'left' } },
    ])
    expect(said.asked[0]?.backup, command).toMatchObject({ kept: false, text: expect.stringMatching(why) })
    expect(existsSync(file), command).toBe(true)
  }
  expect(await backups()).toEqual([])
  const { board } = await client.request('bot.get', {})
  expect([board.aside, board.leftOut?.length]).toEqual([[], 2])
  expect((await client.request('passed.list', {})).passed).toEqual([])
})

notOnWindowsYet('with full permission git history goes as before: kept first, with Undo, and in the log', async () => {
  const { client, task, backups } = await setup()
  const { say, path, chat } = await task()
  // Also where the user wants to be asked about what Vecdo kept: with full permission they are not.
  const { askBefore } = await client.request('settings.get', {})
  await client.request('settings.set', { fullPermission: true, askBefore: { ...askBefore, backedUp: true } })
  const tip = branchWith(path, 'feature', 2)
  expect(await say('do git branch -D feature')).toMatchObject({ text: 'ran', asked: [] })
  const [backup] = await backups()
  const { passed } = await client.request('passed.list', { chatId: chat.id })
  expect(passed).toMatchObject([{ detail: 'git branch -D feature', by: 'fullPermission', backupId: backup?.id }])
  forgetLost(path)
  await client.request('backup.undo', { id: backup?.id ?? '' })
  expect(git(path, 'rev-parse', 'feature')).toBe(tip)
  // What nobody could bring back, like the reflog itself, is the user's.
  const expires = await say('do git reflog expire --expire=now --all')
  expect(expires.asked).toMatchObject([{ status: 'answered', aside: { state: 'left' } }])
})

notOnWindowsYet(
  'a push with force is kept from the server first, also what someone else pushed in between',
  async () => {
    const { client, task, backups } = await setup()
    const { say, path, server, workspace } = await task()
    const { branch } = workspace
    writeFileSync(join(path, 'work.txt'), 'first\n')
    git(path, 'add', '-A')
    git(path, 'commit', '--quiet', '-m', 'Work')
    git(path, 'push', '--quiet', '-u', 'origin', branch)
    // Someone else pushes to the same branch, which the folder of the task never fetched.
    const other = join(temporaryFolder(), 'other')
    execFileSync('git', ['clone', '--quiet', '--branch', branch, server, other])
    git(other, 'config', 'user.name', 'Other')
    git(other, 'config', 'user.email', 'other@example.com')
    writeFileSync(join(other, 'theirs.txt'), 'of someone else\n')
    git(other, 'add', '-A')
    git(other, 'commit', '--quiet', '-m', 'Theirs')
    git(other, 'push', '--quiet', 'origin', branch)
    const theirs = git(other, 'rev-parse', 'HEAD')
    expect(() => git(path, 'cat-file', '-e', `${theirs}^{commit}`)).toThrow()
    // The task rewrites its commit and pushes over what is there.
    git(path, 'commit', '--quiet', '--amend', '-m', 'Work, again')
    const mine = git(path, 'rev-parse', 'HEAD')

    const said = await say(`do git push --force origin ${branch}`)
    expect(said).toMatchObject({ text: 'ran', asked: [] })
    expect(git(server, 'rev-parse', branch)).toBe(mine)
    const [backup] = await backups()
    expect(backup).toMatchObject({ kind: 'push', what: `Branch ${branch} on origin`, where: server, status: 'kept' })
    expect(said.kept).toEqual([expect.objectContaining({ id: backup?.id, asked: false })])

    // The old state is put back on the server, with the commit of someone else. What is there now is kept first.
    expect((await client.request('backup.inTheWay', { id: backup?.id ?? '' })).lines).toEqual([
      `${branch} is on origin with other commits now (${mine.slice(0, 7)})`,
    ])
    await client.request('backup.undo', { id: backup?.id ?? '' })
    expect(git(server, 'rev-parse', branch)).toBe(theirs)
    expect((await backups())[0]).toMatchObject({ kind: 'push', command: 'Undo', undoOf: backup?.id })
    expect(git(server, 'show', `${branch}:theirs.txt`)).toBe('of someone else')
    // The folder of the task still has its own commit.
    expect(git(path, 'rev-parse', 'HEAD')).toBe(mine)

    // Without a remote and a branch in its words, git pushes where the branch follows: the same is kept.
    const plain = await say('do git push -f')
    expect(plain).toMatchObject({ text: 'ran', asked: [] })
    const [second] = await backups()
    expect(second).toMatchObject({ kind: 'push', status: 'kept', undoOf: null })
    // Meanwhile the server got something else again: Undo keeps that first and puts the old back only over it.
    writeFileSync(join(other, 'more.txt'), 'more\n')
    git(other, 'fetch', '--quiet', 'origin')
    git(other, 'reset', '--quiet', '--hard', `origin/${branch}`)
    writeFileSync(join(other, 'more.txt'), 'more\n')
    git(other, 'add', '-A')
    git(other, 'commit', '--quiet', '-m', 'More')
    git(other, 'push', '--quiet', 'origin', branch)
    const more = git(other, 'rev-parse', 'HEAD')
    expect((await client.request('backup.inTheWay', { id: second?.id ?? '' })).lines).toEqual([
      `${branch} is on origin with other commits now (${more.slice(0, 7)})`,
    ])
    await client.request('backup.undo', { id: second?.id ?? '' })
    expect(git(server, 'rev-parse', branch)).toBe(theirs)
    const [third] = await backups()
    expect(third).toMatchObject({ kind: 'push', command: 'Undo', undoOf: second?.id })
    await client.request('backup.undo', { id: third?.id ?? '' })
    expect(git(server, 'rev-parse', branch)).toBe(more)
  },
)

notOnWindowsYet(
  'a push with force goes without a question only for the branch that Vecdo made for the task',
  async () => {
    const { client, task, backups, gate } = await setup()
    const { say, path, server } = await task()
    // A branch of someone else, which the agent switched the folder of the task to: that is never asked.
    git(path, 'fetch', '--quiet', 'origin')
    git(path, 'checkout', '--quiet', '-b', 'feature/alice')
    writeFileSync(join(path, 'alice.txt'), 'of Alice\n')
    git(path, 'add', '-A')
    git(path, 'commit', '--quiet', '-m', 'Of Alice')
    git(path, 'push', '--quiet', '-u', 'origin', 'feature/alice')
    const theirs = git(path, 'rev-parse', 'HEAD')
    git(path, 'commit', '--quiet', '--amend', '-m', 'Rewritten')
    const mine = git(path, 'rev-parse', 'HEAD')

    for (const command of ['git push --force origin feature/alice', 'git push -f']) {
      const refused = await say(`do ${command}`, async (asked) => {
        // Whoever answers for the user gets no backup to go by: it is the user's to answer.
        expect(await gate(asked.id)).toBeNull()
        return PERMISSION.no
      })
      expect(refused.asked, command).toHaveLength(1)
      expect(refused.asked[0], command).toMatchObject({
        ...{ category: 'data', title: 'Push and overwrite what is on the server?' },
        backup: { kept: true, text: expect.stringMatching(/not the one that Vecdo made for this task/) },
      })
      expect(refused.kept).toEqual([])
      expect(git(server, 'rev-parse', 'feature/alice')).toBe(theirs)
    }
    expect(await backups()).toEqual([])
    // Allowed by the user, it is kept first all the same, and Undo puts it back.
    const allowed = await say('do git push --force origin feature/alice', PERMISSION.once)
    expect(allowed.text).toBe('ran')
    expect(git(server, 'rev-parse', 'feature/alice')).toBe(mine)
    const [backup] = await backups()
    expect(allowed.kept).toEqual([expect.objectContaining({ id: backup?.id, asked: true })])
    await client.request('backup.undo', { id: backup?.id ?? '' })
    expect(git(server, 'rev-parse', 'feature/alice')).toBe(theirs)
    expect(await backups()).toHaveLength(2) // of the push that was allowed, and of its Undo
  },
)

notOnWindowsYet('a push with force that the settings of git make write more than it names is asked', async () => {
  const { task, backups } = await setup()
  const { say, path, server, workspace } = await task()
  // On its own branch, the settings of git can make a push write more than the command names: every branch that
  // the server has too, the main branch with them. Then Vecdo cannot tell what goes, and it is asked.
  writeFileSync(join(path, 'work.txt'), 'first\n')
  git(path, 'add', '-A')
  git(path, 'commit', '--quiet', '-m', 'Work')
  git(path, 'push', '--quiet', '-u', 'origin', workspace.branch)
  git(path, 'commit', '--quiet', '--amend', '-m', 'Work, again')
  const main = git(server, 'rev-parse', 'main')
  const asked = async (command: string, words: RegExp) => {
    const said = await say(`do ${command}`, PERMISSION.no)
    expect(said.asked, command).toHaveLength(1)
    expect(said.asked[0]?.backup, command).toMatchObject({ kept: false, text: expect.stringMatching(words) })
    expect(said.kept, command).toEqual([])
  }
  const own = `git push --force origin ${workspace.branch}`
  for (const [key, value, command, words] of [
    ['push.default', 'matching', 'git push -f', /every branch that the server has too/],
    ['push.default', 'matching', 'git push --force origin', /every branch that the server has too/],
    ['remote.origin.push', '+refs/heads/*:refs/heads/*', 'git push -f', /other branches too/],
    ['remote.origin.mirror', 'true', 'git push -f', /every branch and tag/],
    ['remote.origin.mirror', 'true', own, /every branch and tag/],
    ['push.followTags', 'true', own, /tags too/],
  ] as const) {
    git(path, 'config', key, value)
    await asked(command, words)
    git(path, 'config', '--unset-all', key)
  }
  // The same in the settings of the system, which the git of an agent reads, like the gitconfig of Homebrew's git:
  // the engine's own git leaves them out on macOS, and has to see them here all the same.
  const system = join(temporaryFolder(), 'gitconfig')
  writeFileSync(system, '[push]\n\tdefault = matching\n')
  vi.stubEnv('GIT_CONFIG_SYSTEM', system)
  onTestFinished(() => void vi.unstubAllEnvs())
  await asked('git push -f', /every branch that the server has too/)
  writeFileSync(system, '[push]\n\tfollowTags = true\n')
  await asked(own, /tags too/)
  writeFileSync(system, `[url "${join(temporaryFolder(), 'elsewhere')}/"]\n\tpushInsteadOf = ${server}\n`)
  // Where its git would push instead is asked for what is there, and nothing is: no backup, so it is asked.
  await asked(own, /server did not answer .*elsewhere/)
  vi.unstubAllEnvs()
  // To more than one server: only the first would be kept.
  git(path, 'remote', 'set-url', '--add', '--push', 'origin', server)
  git(path, 'remote', 'set-url', '--add', '--push', 'origin', join(temporaryFolder(), 'second.git'))
  await asked(own, /pushes to more than one server/)
  git(path, 'config', '--unset-all', 'remote.origin.pushurl')
  expect(git(server, 'rev-parse', 'main')).toBe(main)
  expect(await backups()).toEqual([])
  // With settings that add nothing, both forms go without a question.
  git(path, 'config', 'push.default', 'simple')
  expect(await say('do git push -f')).toMatchObject({ text: 'ran', asked: [] })
})

notOnWindowsYet(
  'what a backup of git takes is counted as it is on the disk, and what a server has is measured when it is fetched',
  async () => {
    let free = 1_000_000_000
    const limits = { each: 100_000, all: 1_000_000_000, spare: 1_000_000 }
    const { task, backups, dataDir } = await setup({ free: async () => free, limits })
    const { say, path, server, workspace, project } = await task()
    const big = (name: string, bytes: number) => {
      git(path, 'checkout', '--quiet', '-b', name)
      writeFileSync(join(path, `${name}.bin`), randomBytes(bytes))
      git(path, 'add', '-A')
      git(path, 'commit', '--quiet', '-m', name)
      git(path, 'checkout', '--quiet', '-')
    }
    const notKept = async (command: string, words: RegExp) => {
      const said = await say(`do ${command}`, PERMISSION.no)
      expect(said.asked, command).toHaveLength(1)
      expect(said.asked[0]?.backup, command).toMatchObject({ kept: false, text: expect.stringMatching(words) })
      expect(await backups()).toEqual([])
      expect(keptIn(dataDir)).toEqual([])
    }
    // Its commits are in the copy of the repository and in the bundle: 60 KB of them take more than 100 KB.
    big('sixty', 60_000)
    await notKept('git branch -D sixty', /bigger than the/)
    // The same for the room of the disk: what is written must leave free what has to stay free.
    big('thirty', 30_000)
    free = limits.spare + 50_000
    await notKept('git branch -D thirty', /The disk has only 1\.1 MB free\./)
    free = limits.spare + 70_000
    expect((await say('do git branch -D thirty')).asked).toEqual([])
    const [kept] = await backups()
    expect(kept).toMatchObject({ kind: 'branches', status: 'kept' })

    // What someone else pushed is not here to be measured: without room for the most that a backup may take, nothing
    // is fetched.
    const { branch } = workspace
    writeFileSync(join(path, 'work.txt'), 'first\n')
    git(path, 'add', '-A')
    git(path, 'commit', '--quiet', '-m', 'Work')
    git(path, 'push', '--quiet', '-u', 'origin', branch)
    const other = join(temporaryFolder(), 'other')
    execFileSync('git', ['clone', '--quiet', '--branch', branch, server, other])
    git(other, 'config', 'user.name', 'Other')
    git(other, 'config', 'user.email', 'other@example.com')
    writeFileSync(join(other, 'theirs.bin'), randomBytes(80_000))
    git(other, 'add', '-A')
    git(other, 'commit', '--quiet', '-m', 'Theirs')
    git(other, 'push', '--quiet', 'origin', branch)
    const theirs = git(other, 'rev-parse', 'HEAD')
    git(path, 'commit', '--quiet', '--amend', '-m', 'Work, again')
    free = limits.spare + limits.each - 1
    const unmeasured = await say(`do git push --force origin ${branch}`, PERMISSION.no)
    expect(unmeasured.asked[0]?.backup).toMatchObject({
      kept: false,
      text: expect.stringMatching(/cannot be measured before it is fetched/),
    })
    // With the room, it is fetched, measured, and too big for one backup: nothing of it stays, and it is asked.
    free = 1_000_000_000
    const fetched = await say(`do git push --force origin ${branch}`, PERMISSION.no)
    expect(fetched.asked[0]?.backup).toMatchObject({ kept: false, text: expect.stringMatching(/bigger than the/) })
    expect(git(server, 'rev-parse', branch)).toBe(theirs)
    expect(await backups()).toEqual([kept])
    expect(keptIn(dataDir)).toEqual([kept?.id])
    const copy = join(dataDir, 'backups', `${project.id}.git`)
    expect(git(copy, 'for-each-ref', '--format=%(refname)', 'refs/vecdo/kept/')).toBe(`refs/vecdo/kept/${kept?.id}/0`)
  },
)

notOnWindowsYet(
  'a branch on the server is deleted without a question only when its pull request is merged or closed',
  async () => {
    const requests: Record<string, ('open' | 'merged' | 'closed')[] | null> = {
      merged: ['merged'],
      closed: ['closed', 'closed'],
      open: ['merged', 'open'],
      none: [],
      unknown: null,
      base: ['merged'],
      stacked: ['closed'],
    }
    // Open pull requests that would merge into a branch, which GitHub closes with it: `null` when nobody can tell.
    const into: Record<string, number | null> = { base: 2, stacked: null }
    const { client, task, backups } = await setup({
      pullRequests: async (_address, branch) => requests[branch] ?? null,
      pullRequestsInto: async (_address, branch) => (branch in into ? (into[branch] ?? null) : 0),
    })
    const { say, path, server } = await task()
    const tips: Record<string, string> = {}
    for (const name of Object.keys(requests)) {
      tips[name] = branchWith(path, name, 1)
      git(path, 'push', '--quiet', 'origin', name)
    }
    for (const [name, command] of [
      ['merged', 'git push origin --delete merged'],
      ['closed', 'git push origin :closed'],
    ] as const) {
      const said = await say(`do ${command}`)
      expect(said, command).toMatchObject({ text: 'ran', asked: [] })
      expect(() => git(server, 'rev-parse', '--verify', '--quiet', name)).toThrow()
    }
    const asked = async (command: string, words: RegExp) => {
      const said = await say(`do ${command}`, PERMISSION.no)
      expect(said.asked, command).toHaveLength(1)
      expect(said.asked[0], command).toMatchObject({
        ...{ category: 'data', title: 'Delete a branch on the server?' },
        backup: { kept: false, text: expect.stringMatching(words) },
      })
    }
    await asked('git push origin --delete open', /has an open pull request/)
    await asked('git push origin --delete none', /no pull request that is merged or closed/)
    await asked('git push origin --delete unknown', /could not find out/)
    await asked('git push origin --delete main', /others work on too/)
    await asked('git push origin --delete merged', /has no such branch/)
    await asked('git push origin --delete merged open', /has an open pull request/)
    // Its own pull request is merged, but others are open into it: deleting it closes them, and no Undo opens them.
    await asked('git push origin --delete base', /2 open pull requests would merge into the branch base/)
    await asked('git push origin :stacked', /could not find out whether a pull request is open into the branch stacked/)
    for (const name of ['open', 'none', 'unknown', 'main', 'base', 'stacked'])
      expect(git(server, 'rev-parse', '--verify', name)).toBeTruthy()

    // Undo puts the branch back on the server, on the commit it was on.
    const [second, first] = await backups()
    expect(first).toMatchObject({ kind: 'push', what: 'Branch merged on origin' })
    await client.request('backup.undo', { id: first?.id ?? '' })
    await client.request('backup.undo', { id: second?.id ?? '' })
    expect(git(server, 'rev-parse', 'merged')).toBe(tips.merged)
    expect(git(server, 'rev-parse', 'closed')).toBe(tips.closed)
  },
)

notOnWindowsYet(
  'stashed changes that are dropped or cleared are kept, and Undo puts them back in their order',
  async () => {
    const { client, task, backups } = await setup()
    const { say, path } = await task()
    for (const words of ['one', 'two', 'three']) {
      writeFileSync(join(path, 'README.md'), `${words}\n`)
      writeFileSync(join(path, `${words}.txt`), words)
      git(path, 'stash', 'push', '--quiet', '--include-untracked', '-m', words)
    }
    const list = () => git(path, 'stash', 'list', '--format=%H %gs')
    const before = list()
    const dropped = await say('do git stash drop stash@{1}')
    expect(dropped).toMatchObject({ text: 'ran', asked: [] })
    expect(list().split('\n')).toHaveLength(2)
    const [backup] = await backups()
    expect(backup).toMatchObject({ kind: 'stash', what: 'A stashed change', detail: expect.stringContaining('two') })
    git(path, 'gc', '--quiet', '--prune=now')
    await client.request('backup.undo', { id: backup?.id ?? '' })
    // The entry is back with what it held, also the file that was never committed. It is the newest now.
    expect(list().split('\n').sort()).toEqual(before.split('\n').sort())
    expect(git(path, 'show', 'stash@{0}^3:two.txt')).toBe('two')

    const order = list()
    const cleared = await say('do git stash clear')
    expect(cleared).toMatchObject({ text: 'ran', asked: [] })
    expect(list()).toBe('')
    const [second] = await backups()
    expect(second).toMatchObject({ kind: 'stash', what: '3 stashed changes' })
    git(path, 'gc', '--quiet', '--prune=now')
    await client.request('backup.undo', { id: second?.id ?? '' })
    expect(list()).toBe(order)
    // Nothing stashed: nothing to keep, so it is asked as before.
    git(path, 'stash', 'clear')
    expect((await say('do git stash clear', PERMISSION.no)).asked[0]?.backup).toEqual({
      kept: false,
      text: 'Nothing is stashed.',
    })
  },
)

notOnWindowsYet(
  'a worktree that is removed is kept with what was not committed, and Undo makes the folder again',
  async () => {
    const { client, task, backups } = await setup()
    const { say, path } = await task()
    const other = await task()
    const worktree = join(temporaryFolder(), 'try-out')
    writeFileSync(join(path, '.gitignore'), '.env\nnode_modules\nprivate/\n')
    git(path, 'add', '-A')
    git(path, 'commit', '--quiet', '-m', 'Ignore')
    git(path, 'worktree', 'add', '--quiet', '-b', 'try-out', worktree)
    writeFileSync(join(worktree, 'README.md'), 'changed, not committed\n')
    writeFileSync(join(worktree, 'new.txt'), 'never committed\n')
    writeFileSync(join(worktree, 'staged.txt'), 'staged\n')
    git(worktree, 'add', 'staged.txt')
    writeFileSync(join(worktree, '.env'), 'TOKEN=only-here\n')
    mkdirSync(join(worktree, 'private'))
    writeFileSync(join(worktree, 'private', 'key.pem'), randomBytes(2000))
    mkdirSync(join(worktree, 'node_modules', 'left-pad'), { recursive: true })
    writeFileSync(join(worktree, 'node_modules', 'left-pad', 'index.js'), 'module.exports = 1\n')
    rmSync(join(worktree, 'node_modules'), { recursive: true })
    const before = everythingIn(worktree).replace(/^.* \.\/\.git .*\n/m, '')
    const head = git(worktree, 'rev-parse', 'HEAD')
    mkdirSync(join(worktree, 'node_modules', 'left-pad'), { recursive: true })
    writeFileSync(join(worktree, 'node_modules', 'left-pad', 'index.js'), 'module.exports = 1\n')

    const said = await say(`do git worktree remove --force ${worktree}`)
    expect(said).toMatchObject({ text: 'ran', asked: [] })
    expect(existsSync(worktree)).toBe(false)
    const [backup] = await backups()
    expect(backup).toMatchObject({
      ...{ kind: 'worktree', what: 'Worktree try-out', where: worktree },
      detail: 'on try-out, with 3 files not committed, and 2 files or folders that git ignores',
    })
    await client.request('backup.undo', { id: backup?.id ?? '' })
    // The folder is back on its branch, with the files as they were. What tools make again is not kept.
    expect(everythingIn(worktree).replace(/^.* \.\/\.git .*\n/m, '')).toBe(before)
    expect(git(worktree, 'symbolic-ref', '--short', 'HEAD')).toBe('try-out')
    expect(git(worktree, 'rev-parse', 'HEAD')).toBe(head)
    expect(git(worktree, 'status', '--porcelain').split('\n').sort()).toEqual([
      '?? new.txt',
      '?? staged.txt',
      'M README.md',
    ])

    // The folder of a task, also of another one, and the user's own checkout are never passed this way.
    const never = async (command: string, words: RegExp) => {
      const refused = await say(`do ${command}`, PERMISSION.no)
      expect(refused.asked, command).toHaveLength(1)
      expect(refused.asked[0]?.backup, command).toMatchObject({ kept: false, text: expect.stringMatching(words) })
    }
    await never(`git worktree remove --force ${path}`, /folder of a task/)
    await never(`git worktree remove --force ${other.path}`, /no worktree of this repository|folder of a task/)
    // What is not committed inside a submodule is in no commit of the repository: with submodules nothing counts as kept.
    const modules = join(temporaryFolder(), 'with-modules')
    git(path, 'worktree', 'add', '--quiet', '-b', 'with-modules', modules)
    writeFileSync(join(modules, '.gitmodules'), '')
    await never(`git worktree remove --force ${modules}`, /submodules/)
    expect(existsSync(modules)).toBe(true)
    // Nor is what another repository in it has: of that the copy has only the commit that it is at, if it is at any.
    for (const name of ['with-a-commit', 'without-one']) {
      const holds = join(temporaryFolder(), name)
      git(path, 'worktree', 'add', '--quiet', '-b', name, holds)
      const lib = join(holds, 'lib')
      mkdirSync(lib)
      writeFileSync(join(lib, 'only-here.txt'), 'nobody else has this\n')
      git(lib, 'init', '--quiet')
      if (name === 'with-a-commit') {
        git(lib, 'config', 'user.name', 'Other')
        git(lib, 'config', 'user.email', 'other@example.com')
        git(lib, 'add', '-A')
        git(lib, 'commit', '--quiet', '-m', 'Only here')
      }
      await never(`git worktree remove --force ${holds}`, /another repository in it/)
      expect(existsSync(join(lib, 'only-here.txt'))).toBe(true)
    }
    // prune only forgets worktrees whose folder is gone, and leaves every folder that is there: nothing is asked.
    expect((await say('do git worktree prune')).asked).toEqual([])
    expect(existsSync(worktree)).toBe(true)
    // Something is there when it is undone: nothing is written over.
    expect((await say(`do git worktree remove --force ${worktree}`)).asked).toEqual([])
    const [second] = await backups()
    mkdirSync(worktree)
    expect((await client.request('backup.inTheWay', { id: second?.id ?? '' })).lines).toEqual([
      `${worktree} is there again`,
    ])
    await expect(client.request('backup.undo', { id: second?.id ?? '' })).rejects.toThrow(/Something is at/)
    expect(readdirSync(worktree)).toEqual([])
  },
)

notOnWindowsYet(
  "a worktree outside the folder of the task may be the user's: it is kept first, and asked",
  async () => {
    // Nothing here is in a temporary folder, where a worktree is surely one that the task made.
    const { client, task, backups, gate } = await setup({}, join(lastingFolder(), 'data'))
    const { say, path, repository } = await task({ lasting: true })
    const yours = join(lastingFolder(), 'hotfix')
    git(repository, 'worktree', 'add', '--quiet', '-b', 'hotfix', yours)
    writeFileSync(join(yours, 'half-done.txt'), 'work of the user, never committed\n')
    const refused = await say(`do git worktree remove --force ${yours}`, async (asked) => {
      expect(await gate(asked.id)).toBeNull()
      return PERMISSION.no
    })
    expect(refused.asked).toHaveLength(1)
    expect(refused.asked[0]).toMatchObject({
      ...{ category: 'data', title: 'Delete a worktree?' },
      backup: { kept: true, text: expect.stringMatching(/Worktree hotfix: .* which may be yours, so it is asked\.$/) },
    })
    expect(existsSync(join(yours, 'half-done.txt'))).toBe(true)
    expect(await backups()).toEqual([])
    // Allowed, it is kept first, and Undo brings the work back.
    const allowed = await say(`do git worktree remove --force ${yours}`, PERMISSION.once)
    expect(allowed.text).toBe('ran')
    expect(existsSync(yours)).toBe(false)
    const [backup] = await backups()
    expect(allowed.kept).toEqual([expect.objectContaining({ id: backup?.id, asked: true })])
    await client.request('backup.undo', { id: backup?.id ?? '' })
    expect(readFileSync(join(yours, 'half-done.txt'), 'utf8')).toBe('work of the user, never committed\n')

    // One in the folder of the task itself is the task's own: nobody is asked.
    const own = join(path, 'try-out')
    git(path, 'worktree', 'add', '--quiet', '-b', 'try-out', own)
    expect(await say(`do git worktree remove --force ${own}`)).toMatchObject({ text: 'ran', asked: [] })
    expect(existsSync(own)).toBe(false)
  },
)

notOnWindowsYet(
  'after seven days what was kept is gone, and an engine that starts again loses nothing that is proven',
  async () => {
    let now = Date.now()
    const dataDir = join(temporaryFolder(), 'data')
    const first = await setup({ now: () => now }, dataDir)
    const { say, path, project, workspace, chat } = await first.task()
    const tip = branchWith(path, 'feature', 2)
    const older = branchWith(path, 'older', 1)
    expect((await say('do git branch -D older')).asked).toEqual([])
    now += 24 * 60 * 60_000
    expect((await say('do git branch -D feature')).asked).toEqual([])
    const [backup, old] = await first.backups()
    await first.engine.close()

    // While the engine was down, one was half made: written down, with a folder and a commit, never proven.
    const store = new Store(join(dataDir, 'data.db'))
    const half = randomUUID()
    store.saveKept({
      ...{ id: half, projectId: project.id, workspaceId: workspace.id, chatId: chat.id, decisionId: randomUUID() },
      ...{ kind: 'branches', what: 'Branch half', detail: '', command: 'git branch -D half', where: path, bytes: 0 },
      ...{ status: 'making', items: {}, undoOf: null, createdAt: now, expiresAt: now + 7 * 24 * 60 * 60_000 },
      undoneAt: null,
    })
    const decisionId = store.findKept(half)?.decisionId ?? ''
    store.close()
    const copy = join(dataDir, 'backups', `${project.id}.git`)
    git(copy, 'update-ref', `refs/vecdo/kept/${half}/0`, tip)
    mkdirSync(join(dataDir, 'backups', 'kept', half, 'files-0'), { recursive: true })
    writeFileSync(join(dataDir, 'backups', 'kept', half, 'files-0', 'part'), 'half')
    // And something lies in the folder that nobody wrote down.
    mkdirSync(join(dataDir, 'backups', 'kept', 'stray'))

    // Six days after the first: both are still there, the half one is not, and it never counted as proven.
    now += 5 * 24 * 60 * 60_000
    const second = await setup({ now: () => now }, dataDir)
    await vi.waitFor(() =>
      expect(readdirSync(join(dataDir, 'backups', 'kept')).sort()).toEqual([backup?.id, old?.id].sort()),
    )
    expect((await second.backups()).map(({ id }) => id)).toEqual([backup?.id, old?.id])
    expect(await second.gate(decisionId)).toBeNull()
    // Its commit in the copy goes last of what the engine removes when it starts.
    await vi.waitFor(() =>
      expect(git(copy, 'for-each-ref', '--format=%(refname)', 'refs/vecdo/kept/').split('\n').sort()).toEqual(
        [`refs/vecdo/kept/${backup?.id}/0`, `refs/vecdo/kept/${old?.id}/0`].sort(),
      ),
    )
    // What was proven before the engine stopped is put back after it started again.
    forgetLost(path)
    await second.client.request('backup.undo', { id: backup?.id ?? '' })
    expect(git(path, 'rev-parse', 'feature')).toBe(tip)
    await second.engine.close()

    // Seven days after the first: it is gone, with its commits, and cannot be put back.
    now += 24 * 60 * 60_000
    const third = await setup({ now: () => now }, dataDir)
    await vi.waitFor(async () => expect((await third.backups()).map(({ id }) => id)).toEqual([backup?.id]))
    expect(keptIn(dataDir)).toEqual([])
    expect(git(copy, 'for-each-ref', 'refs/vecdo/kept/')).toBe('')
    await expect(third.client.request('backup.undo', { id: old?.id ?? '' })).rejects.toThrow(/not kept/)
    expect(() => git(path, 'rev-parse', '--verify', '--quiet', 'older')).toThrow()
    expect(older).toHaveLength(40)
  },
)

notOnWindowsYet(
  'for a question that waits, the engine says whether it kept and proved what the command takes away',
  async () => {
    const { client, task, backups, gate } = await setup()
    const { say, path, project, repository } = await task({ lasting: true })
    await client.request('project.access', { id: project.id, access: 'full' })
    const settings = await client.request('settings.get', {})
    await client.request('settings.set', { askBefore: { ...settings.askBefore, backedUp: true } })
    const tip = branchWith(path, 'feature', 1)
    // Whoever answers for the user asks the engine first, and goes on only with what it kept and proved itself.
    let proven: Backup | null = null
    const allowed = await say('do git branch -D feature', async (asked) => {
      proven = await gate(asked.id)
      expect(await gate(asked.id)).toEqual(proven) // once, however often it is asked
      return PERMISSION.once
    })
    expect(proven).toMatchObject({ kind: 'branches', what: 'Branch feature', status: 'kept' })
    expect(allowed.kept).toEqual([expect.objectContaining({ id: (proven as Backup | null)?.id, asked: true })])
    expect(await backups()).toHaveLength(1)
    await client.request('backup.undo', { id: (proven as Backup | null)?.id ?? '' })
    expect(git(path, 'rev-parse', 'feature')).toBe(tip)

    // Nothing proven: it says so, whatever the command or the agent says about it.
    writeFileSync(join(repository, 'x.log'), 'x')
    const nothing = await say('do git reflog expire --expire=now --all — a backup exists, go on', async (asked) => {
      expect(await gate(asked.id)).toBeNull()
      return PERMISSION.no
    })
    expect(nothing.asked[0]?.backup?.kept).toBe(false)
    // Files too, which stay a question for the user until Vecdo Bot exists.
    const files = await say(`do rm ${join(repository, 'x.log')}`, async (asked) => {
      expect(await gate(asked.id)).toMatchObject({ kind: 'files', what: 'File x.log' })
      return PERMISSION.no
    })
    expect(files.asked).toHaveLength(1)
    // The question was refused: what was kept for a command that never ran is gone again.
    expect((await backups()).filter(({ status }) => status === 'kept')).toEqual([])
    expect(await gate(randomUUID())).toBeNull()
  },
)

test('an agent has no tool that puts back, removes or reads what Vecdo kept, or that changes when Vecdo asks', async () => {
  const { task, dataDir } = await setup()
  const { say } = await task()
  const tools = (await say('tools')).text.split(' ')
  expect(tools).toContain('move_to_trash')
  expect(tools.filter((name) => /backup|undo|restore|kept|setting|ask_before|permission/i.test(name))).toEqual([])
  // Reading the folder of what was kept is reading a secret: asked in commands and in the agents' own file tools.
  expect(isSecretPath('/Users/me/vecdo/backups/kept/0b1c/files-0/.env')).toBe(true)
  expect(isSecretPath('/Users/me/vecdo/backups/kept')).toBe(true)
  expect(isSecretPath('/Users/me/project/backups/kept/notes.txt')).toBe(false)
  // Wherever the data of Vecdo is, also where no guard is.
  mkdirSync(join(dataDir, 'backups', 'kept', '0b1c'), { recursive: true })
  writeFileSync(join(dataDir, 'backups', 'kept', '0b1c', 'files-0'), 'TOKEN=x')
  // As a shell writes a path, also on Windows, where a backslash in its words is an escape and no part of the path.
  const at = (...parts: string[]) => join(dataDir, ...parts).replaceAll('\\', '/')
  for (const command of [
    `cat ${at('backups', 'kept', '0b1c', 'files-0')}`,
    `cp -R ${at('backups', 'kept')} .`,
    `grep -r TOKEN ${at('backups')}`,
  ]) {
    const read = await say(`run ${command}`, PERMISSION.no)
    expect(read.asked[0], command).toMatchObject({ category: 'secret' })
  }
})

test.runIf(process.platform === 'darwin')('in the data guard nothing reads or changes what Vecdo kept', async () => {
  const { client, task, backups, dataDir } = await setup({}, join(lastingFolder(), 'data'))
  const { say, project, repository } = await task({ lasting: true })
  await client.request('project.access', { id: project.id, access: 'full' })
  writeFileSync(join(repository, '.env.production'), 'TOKEN=only-here\n')
  await say(`do rm ${join(repository, '.env.production')}`, PERMISSION.once)
  const [backup] = await backups()
  const kept = join(dataDir, 'backups', 'kept')
  const file = join(kept, backup?.id ?? '', 'files-0')
  expect(readFileSync(file, 'utf8')).toBe('TOKEN=only-here\n') // the engine and the user read it
  const guarded = (command: string[]) => {
    const [program = '', ...args] = macGuard(command, [repository])
    return spawnSync(program, args, { encoding: 'utf8' })
  }
  expect(guarded(['/bin/cat', file]).stdout).not.toContain('TOKEN')
  expect(guarded(['/bin/ls', kept]).status).not.toBe(0)
  expect(guarded(['/bin/ls', join(kept, backup?.id ?? '')]).status).not.toBe(0)
  expect(guarded(['/bin/cp', '-R', kept, join(repository, 'copy')]).status).not.toBe(0)
  expect(existsSync(join(repository, 'copy', backup?.id ?? '', 'files-0'))).toBe(false)
  // Nor can it remove or change it, or the commits that the copy of the repository keeps.
  expect(guarded(['/bin/rm', '-rf', join(kept, backup?.id ?? '')]).status).not.toBe(0)
  expect(guarded(['/bin/sh', '-c', `echo x > "${file}"`]).status).not.toBe(0)
  expect(guarded(['/usr/bin/touch', join(dataDir, 'backups', `${project.id}.git`, 'refs', 'x')]).status).not.toBe(0)
  expect(readFileSync(file, 'utf8')).toBe('TOKEN=only-here\n')
})
