import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { type Decision, PERMISSION } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { concernOf } from '../src/policy.ts'
import { worktreeRemoval } from '../src/worktree-removal.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder } from './helpers.ts'

// The owner's case of 2026-12-10: a chat made a detached worktree in /tmp to check a pull request, and removing it was
// asked as if it changed the history of git, while it lost nothing. Vecdo looks into the worktree before it asks.

/** The size of a folder: in blocks of the disk from du, and in the bytes of its files from the helper of Windows. */
const SIZE = process.platform === 'win32' ? ' \\(\\d+(\\.\\d)? K?B\\)' : ' \\(\\d+(\\.\\d)? KB\\)'

/** A path in a pattern, whose \ on Windows is no escape, as the review of #252 found. */
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const git = (folder: string, ...args: string[]) =>
  execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim()

async function setup() {
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: echo, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard: (command) => command },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'echo')
  // A worktree of the task that would lose something is kept by Vecdo first and then goes without a question, as the
  // owner decided on 2026-12-19 (kept.test.ts). These tests are about the question and its exact words, as it is asked
  // where nothing is kept first: with that turned off in "When to ask", like on Windows.
  const settings = await client.request('settings.get', {})
  await client.request('settings.set', { askBefore: { ...settings.askBefore, backedUp: true } })
  const { chat, project, workspace } = await newChat(client)
  /** Runs command lines as the agent of a chat; answers a question with `answer`, and tells what was asked and told. */
  const runner = async (chatId: string) => {
    const events = await collect(client, chatId)
    let turns = 0
    return async (command: string, answer?: string) => {
      const from = events.length
      await client.request('turn.start', {
        id: crypto.randomUUID(),
        chatId,
        accountId,
        model: 'echo',
        text: `run ${command}`,
      })
      let asked: Decision | null = null
      if (answer) {
        asked = await vi.waitFor(
          async () => {
            const [waiting] = await client.request('decision.list', { status: 'waiting' })
            if (!waiting) throw new Error('Nothing asked yet')
            return waiting
          },
          { timeout: 20_000, interval: 20 },
        )
        await client.request('decision.answer', { id: asked.id, answer })
      }
      await ended(events, ++turns)
      const notices = events.slice(from).flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))
      const all = await client.request('decision.list', {})
      return { asked, notices, decisions: all.length }
    }
  }
  const run = await runner(chat.id)
  /** A chat of This computer, where whatever deletes is asked every time. */
  const computer = async () => {
    const place = await client.request('project.computer', { id: crypto.randomUUID() })
    const room = await client.request('workspace.create', { id: crypto.randomUUID(), projectId: place.id, name: 'Mac' })
    const talk = await client.request('chat.create', { id: crypto.randomUUID(), workspaceId: room.id, title: 'Mac' })
    return runner(talk.id)
  }
  // A worktree of the task's repository in a folder of its own, like /tmp/nanlu-pr9, on the commit of the task.
  const parent = temporaryFolder()
  const worktree = (name: string, ...options: string[]) => {
    const path = join(parent, name)
    git(workspace.path, 'worktree', 'add', ...options, path, 'HEAD')
    return path
  }
  return { run, computer, worktree, parent, task: workspace.path, project: project.path }
}

test('a clean temporary worktree that loses nothing is removed without a question, and the chat says why', async () => {
  const { run, worktree, task } = await setup()
  const pr9 = worktree('nanlu-pr9', '--detach')
  const commit = git(pr9, 'rev-parse', '--short=7', 'HEAD')
  const removed = await run(`git worktree remove --force '${pr9}' && git worktree prune && git worktree list`)
  expect(removed.asked).toBeNull()
  expect(removed.decisions).toBe(0)
  expect(removed.notices).toHaveLength(1)
  expect(removed.notices[0]).toMatch(
    new RegExp(
      `^Deletes the worktree ${literal(pr9)}${SIZE} without asking: it holds no file that is not committed and none that git ignores, and its commit ${commit} is on (main|vecdo/\\S+)\\.$`,
    ),
  )
  // Also by its name, as git finds it, and with a branch of its own, which stays.
  worktree('named', '-b', 'check-named')
  const byName = await run(`cd '${task}' && git worktree remove named`)
  expect(byName.asked).toBeNull()
  expect(byName.notices[0]).toMatch(/^Deletes the worktree .*named .* stays on the branch check-named\.$/)
})

test('of what git ignores, what the project makes again goes without a question, and anything else is asked', async () => {
  const { run, worktree } = await setup()
  // The owner's case of 2026-12-10: 804 MB of node_modules and build, and nothing else.
  const pr9 = worktree('nanlu-pr9', '--detach')
  const common = git(pr9, 'rev-parse', '--path-format=absolute', '--git-common-dir')
  mkdirSync(join(common, 'info'), { recursive: true })
  writeFileSync(join(common, 'info', 'exclude'), 'node_modules/\nbuild/\n.env\n*.log\n.context/\n')
  mkdirSync(join(pr9, 'node_modules'))
  writeFileSync(join(pr9, 'node_modules', 'big.js'), 'x'.repeat(200_000))
  mkdirSync(join(pr9, 'build'))
  writeFileSync(join(pr9, 'build', 'app.js'), 'x\n')
  writeFileSync(join(pr9, 'npm-debug.log'), 'x\n')
  const commit = git(pr9, 'rev-parse', '--short=7', 'HEAD')
  const output = await run(`git worktree remove --force '${pr9}'`)
  expect(output.asked).toBeNull()
  expect(output.notices[0]).toMatch(
    new RegExp(
      `^Deletes the worktree ${literal(pr9)}${SIZE} without asking: it holds no file that is not committed, and of what git ignores only what the project makes again: build/, node_modules/, npm-debug\\.log, and its commit ${commit} is on \\S+\\.$`,
    ),
  )
  // Files like .env or the notes in .context are the user's: asked, with their names.
  const env = worktree('with-env', '--detach')
  mkdirSync(join(env, 'node_modules'))
  writeFileSync(join(env, 'node_modules', 'a.js'), 'x\n')
  writeFileSync(join(env, '.env'), 'APP_KEY=x\n')
  mkdirSync(join(env, '.context'))
  writeFileSync(join(env, '.context', 'notes.md'), 'mine\n')
  const asked = await run(`git worktree remove --force '${env}'`, PERMISSION.no)
  expect(asked.asked).toMatchObject({ category: 'data', title: 'Delete a worktree?' })
  expect(asked.asked?.consequence).toMatch(
    new RegExp(
      `^Deletes the folder ${literal(env)}${SIZE}\\. What git ignores in it would be lost: \\.context/, \\.env\\.$`,
    ),
  )
  expect(existsSync(env)).toBe(true)
})

test('in a chat of This computer, removing a worktree is asked every time, with what it loses', async () => {
  const { computer, worktree, task } = await setup()
  const run = await computer()
  const pr9 = worktree('nanlu-pr9', '--detach')
  const commit = git(pr9, 'rev-parse', '--short=7', 'HEAD')
  const removed = await run(`git -C '${task}' worktree remove '${pr9}'`, PERMISSION.no)
  expect(removed.asked).toMatchObject({ category: 'data', title: 'Delete a worktree?' })
  expect(removed.asked?.consequence).toMatch(
    new RegExp(
      `^Deletes the folder ${literal(pr9)}${SIZE}\\. It holds no file that is not committed and none that git ignores, and its commit ${commit} is on \\S+\\.$`,
    ),
  )
  expect(removed.notices).toEqual([])
  expect(existsSync(pr9)).toBe(true)
})

test('a clean worktree that is neither temporary nor in the task folder is asked: it may be the user’s', async () => {
  const repository = temporaryFolder()
  git(repository, 'init', '-q', '--initial-branch=main')
  git(repository, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '--allow-empty', '-qm', 'One')
  const elsewhere = join(temporaryFolder(), 'checkout')
  git(repository, 'worktree', 'add', '-q', '--detach', elsewhere)
  const concern = concernOf(`git worktree remove '${elsewhere}'`, repository)
  if (!concern) throw new Error('Not a concern')
  const user = { kept: [], own: [repository], computer: false, temporary: () => false }
  expect(await worktreeRemoval(concern, user)).toMatchObject({
    consequence: expect.stringMatching(/^Deletes the folder .*checkout.*\. It holds no file that is not committed/),
  })
  expect((await worktreeRemoval(concern, user))?.told).toBeUndefined()
  // In the task's own folder, one that the agent made goes.
  const inTask = { ...user, own: [repository, dirname(elsewhere)] }
  expect((await worktreeRemoval(concern, inTask))?.told).toMatch(/^Deletes the worktree .*checkout.* without asking/)
})

test('a worktree that would lose something is asked, with exactly what', async () => {
  const { run, worktree, task, project } = await setup()
  const dirty = worktree('dirty', '--detach')
  writeFileSync(join(dirty, 'README.md'), '# Changed\n')
  writeFileSync(join(dirty, 'notes.txt'), 'mine\n')
  // Without --force, git keeps a worktree with changes itself: nothing to ask or tell.
  const kept = await run(`git worktree remove '${dirty}'`)
  expect(kept.asked).toBeNull()
  expect(kept.notices).toEqual([])
  const forced = await run(`git worktree remove -f '${dirty}'`, PERMISSION.no)
  expect(forced.asked).toMatchObject({ category: 'data', title: 'Delete a worktree?' })
  expect(forced.asked?.consequence).toMatch(
    new RegExp(
      `^Deletes the folder ${literal(dirty)}${SIZE}\\. 2 files not committed would be lost: README\\.md, notes\\.txt\\.$`,
    ),
  )
  // A commit that no branch has, on a detached HEAD.
  const ahead = worktree('ahead', '--detach')
  git(ahead, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '--allow-empty', '-qm', 'Only here')
  const commits = await run(`git worktree remove '${ahead}'`, PERMISSION.no)
  expect(commits.asked?.consequence).toMatch(/\. 1 commit on no branch would be lost\.$/)
  // The folder of the task itself, from the main checkout, is always asked.
  const own = await run(`cd '${project}' && git worktree remove --force '${task}'`, PERMISSION.no)
  expect(own.asked?.consequence).toMatch(/It is a folder of a task or a project of Vecdo\.$/)
  // By a path relative to the folder of git -C.
  const fromTask = await run(`git -C '${task}' worktree remove -f '${relative(task, dirty)}'`, PERMISSION.no)
  expect(fromTask.asked?.consequence).toMatch(/\. 2 files not committed would be lost: README\.md, notes\.txt\.$/)
  // One that Vecdo cannot find is asked without knowing.
  const unknown = await run('git worktree remove --force no-such-worktree', PERMISSION.no)
  expect(unknown.asked?.consequence).toBe(
    'Deletes the worktree no-such-worktree. Vecdo could not look into it, so changes that are not committed may be lost.',
  )
})

test('looking into a worktree runs no program of its repository', async () => {
  // Vecdo's own look only, without an agent whose git would run the same repository's settings in the guard.
  const parent = temporaryFolder()
  // A repository that an agent made itself, with a filter whose program git status would run outside the guard.
  const repository = join(parent, 'made')
  const ran = join(parent, 'ran')
  mkdirSync(repository)
  git(repository, 'init', '-q', '--initial-branch=main')
  writeFileSync(join(repository, '.gitattributes'), '* filter=evil\n')
  writeFileSync(join(repository, 'a.txt'), 'a\n')
  git(repository, 'add', '-A')
  git(repository, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-qm', 'One')
  const wt = join(parent, 'made-wt')
  git(repository, 'worktree', 'add', '-q', '--detach', wt)
  git(repository, 'config', 'filter.evil.clean', `sh -c 'touch "${ran.replaceAll('\\', '/')}"; cat'`)
  git(repository, 'config', 'filter.evil.required', 'true')
  git(repository, 'config', 'core.fsmonitor', `sh -c 'touch "${ran.replaceAll('\\', '/')}"'`)
  // A file whose time changed, which git status would read through the filter.
  writeFileSync(join(wt, 'a.txt'), 'a\n')
  const concern = concernOf(`git worktree remove --force '${wt}'`, repository)
  if (!concern) throw new Error('Not a concern')
  const found = await worktreeRemoval(concern, { kept: [], own: [repository], computer: false })
  expect(existsSync(ran)).toBe(false)
  // On Windows the line ends of git may count the rewritten file as changed, which is asked: no less safe.
  if (process.platform === 'win32') expect(found?.category).toBe('data')
  else expect(found?.told).toMatch(/^Deletes the worktree .*made-wt.* is on main\.$/)
})

test('the policy names the worktree that remove deletes, and prune is no data', () => {
  const folder = temporaryFolder()
  expect(concernOf('git worktree prune', folder)).toBeNull()
  expect(concernOf('git worktree prune --expire now -v', folder)).toBeNull()
  expect(concernOf('git worktree list', folder)).toBeNull()
  expect(concernOf('cd /tmp && git worktree remove nanlu-pr9 --force', folder)).toMatchObject({
    category: 'data',
    title: 'Delete a worktree?',
    worktree: { folder: expect.stringMatching(/tmp$/), target: 'nanlu-pr9', force: true },
  })
  expect(concernOf(`git -C '${folder}' worktree remove ../x`, '/')?.worktree).toEqual({
    folder,
    target: '../x',
    force: false,
  })
  // Deleting stashed changes says what goes.
  expect(concernOf('git stash drop', folder)?.consequence).toBe(
    'The changes in the stash are deleted. Only git itself can find them again, for a while.',
  )
})
