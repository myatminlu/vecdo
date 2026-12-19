import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { addAccount, collect, connect, ended, memorySecrets, temporaryFolder, temporaryRepository } from './helpers.ts'

// An agent never works in the user's own checkout of a project, only in a worktree of its own: what it does to its
// `.git` and its branch, like rm -rf .git or git reset --hard HEAD~1, stays in the task. So the policy may let those
// through, and asks before anything changes the git folder of the project itself, which holds the history of the user.

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim()

test('every task, chat of a lead and chat of This computer works in a worktree of its own, never in the checkout', async () => {
  const data = join(temporaryFolder(), 'data')
  const inputs: TurnInput[] = []
  const echo = echoAdapter({ delayMs: 0 })
  const agent: AgentAdapter = {
    ...echo,
    run(input) {
      inputs.push(input)
      return echo.run(input)
    },
  }
  const engine = await startEngine(
    data,
    { echo: agent, claude: agent, codex: agent, antigravity: agent },
    { secrets: memorySecrets(), guard: (command: string[]) => command },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'echo', 'Echo Work')
  await client.request('account.check', { id: accountId })

  const repository = temporaryRepository()
  const plain = temporaryFolder()
  mkdirSync(join(plain, 'notes'))
  writeFileSync(join(plain, 'notes/a.md'), 'A\n')
  const ofGit = await client.request('project.add', { id: randomUUID(), path: repository })
  const withoutGit = await client.request('project.add', { id: randomUUID(), path: plain })
  const computer = await client.request('project.computer', { id: randomUUID() })

  /** The folder that the agent of a new chat gets, after one turn there. */
  const cwdOf = async (projectId: string, leadChatId?: string) => {
    const id = randomUUID()
    const workspace = await client.request('workspace.create', { id, projectId, name: 'Look', leadChatId })
    expect(workspace.leadChatId).toBe(leadChatId ?? null)
    const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Look' })
    const events = await collect(client, chat.id)
    await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text: 'hi' })
    await ended(events, 1)
    return { cwd: (inputs.at(-1) as TurnInput).cwd, chatId: chat.id }
  }
  const task = await cwdOf(ofGit.id)
  const led = await cwdOf(ofGit.id, task.chatId)
  const places = [
    { project: ofGit.path, ...task },
    { project: ofGit.path, ...led },
    { project: withoutGit.path, ...(await cwdOf(withoutGit.id)) },
    { project: computer.path, ...(await cwdOf(computer.id)) },
  ]
  for (const { project, cwd } of places) {
    const top = realpathSync(git(cwd, 'rev-parse', '--show-toplevel'))
    // Not the checkout of the user, nor a folder in it.
    expect(relative(realpathSync(project), top).startsWith('..'), cwd).toBe(true)
    // A worktree: its .git is a file that leads to an admin folder of a git folder, not the git folder itself.
    expect(lstatSync(join(top, '.git')).isFile(), cwd).toBe(true)
    expect(git(cwd, 'rev-parse', '--absolute-git-dir'), cwd).not.toBe(
      realpathSync(git(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir')),
    )
  }
  // The git folder of the project is only where the commits of a task go.
  expect(realpathSync(git(task.cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir'))).toBe(
    realpathSync(join(repository, '.git')),
  )
}, 60_000)
