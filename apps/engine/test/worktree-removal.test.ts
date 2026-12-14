import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { type Decision, PERMISSION } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { concernOf } from '../src/policy.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder } from './helpers.ts'

// The owner's case of 2026-12-10: a chat made a detached worktree in /tmp to check a pull request, and removing it was
// asked as if it changed the history of git, while it lost nothing. Vecdo looks into the worktree before it asks.

/** The size of a folder, which Vecdo measures with du, which Windows does not have. */
const SIZE = process.platform === 'win32' ? '' : ' \\(\\d+(\\.\\d)? KB\\)'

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
  const { chat, project, workspace } = await newChat(client)
  const events = await collect(client, chat.id)
  let turns = 0
  /** Runs a command line as the agent's; answers a question with `answer`, and tells what was asked and told. */
  const run = async (command: string, answer?: string) => {
    const from = events.length
    await client.request('turn.start', {
      id: crypto.randomUUID(),
      chatId: chat.id,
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
  // A worktree of the task's repository in a folder of its own, like /tmp/nanlu-pr9, on the commit of the task.
  const parent = temporaryFolder()
  const worktree = (name: string, ...options: string[]) => {
    const path = join(parent, name)
    git(workspace.path, 'worktree', 'add', ...options, path, 'HEAD')
    return path
  }
  return { run, worktree, parent, task: workspace.path, project: project.path }
}

test('a clean worktree whose commit stays on a branch is removed without a question, and the chat says why', async () => {
  const { run, worktree, task } = await setup()
  const pr9 = worktree('nanlu-pr9', '--detach')
  // Files that git ignores, like node_modules, go with it.
  const common = git(pr9, 'rev-parse', '--path-format=absolute', '--git-common-dir')
  mkdirSync(join(common, 'info'), { recursive: true })
  writeFileSync(join(common, 'info', 'exclude'), 'node_modules/\n')
  mkdirSync(join(pr9, 'node_modules'))
  writeFileSync(join(pr9, 'node_modules', 'big.js'), 'x'.repeat(200_000))
  const commit = git(pr9, 'rev-parse', '--short=7', 'HEAD')
  const removed = await run(`git worktree remove --force '${pr9}' && git worktree prune && git worktree list`)
  expect(removed.asked).toBeNull()
  expect(removed.decisions).toBe(0)
  expect(removed.notices).toHaveLength(1)
  expect(removed.notices[0]).toMatch(
    new RegExp(
      `^Deleted the worktree ${pr9}${SIZE} without asking: nothing in it was left to commit, and its commit ${commit} is on (main|vecdo/\\S+)\\. Only files that git ignores went with it\\.$`,
    ),
  )
  // Also by its name, as git finds it, and with a branch of its own, which stays.
  worktree('named', '-b', 'check-named')
  const byName = await run(`cd '${task}' && git worktree remove named`)
  expect(byName.asked).toBeNull()
  expect(byName.notices[0]).toMatch(/^Deleted the worktree .*named .* stays on the branch check-named\./)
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
    new RegExp(`^Deletes the folder ${dirty}${SIZE}\\. 2 files not committed would be lost\\.$`),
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
  expect(fromTask.asked?.consequence).toMatch(/\. 2 files not committed would be lost\.$/)
  // One that Vecdo cannot find is asked without knowing.
  const unknown = await run('git worktree remove --force no-such-worktree', PERMISSION.no)
  expect(unknown.asked?.consequence).toBe(
    'Deletes the worktree no-such-worktree. Vecdo could not look into it, so changes that are not committed may be lost.',
  )
})

test('looking into a worktree runs no program of its repository', async () => {
  const { run, parent } = await setup()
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
  const removed = await run(`cd '${repository}' && git worktree remove --force '${wt}'`)
  expect(existsSync(ran)).toBe(false)
  expect(removed.notices[0]).toMatch(/^Deleted the worktree .*made-wt .* is on main\./)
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
