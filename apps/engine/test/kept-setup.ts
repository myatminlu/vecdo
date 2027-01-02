import { execFileSync, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { AgentEvent, Decision } from '@vecdo/protocol'
import { onTestFinished, vi } from 'vitest'
import type { AgentAdapter } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { addAccount, collect, connect, ended, memorySecrets, temporaryFolder, textOf } from './helpers.ts'

// An engine and a task for the tests of what is kept before a command takes it away, beside those of `kept.test.ts`.

export const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' })
    .toString()
    .trim()

/** A commit on the branch of a folder. Gives its name. */
export function commitIn(folder: string, name: string): string {
  writeFileSync(join(folder, `${name}.txt`), `${name}\n`)
  git(folder, 'add', `${name}.txt`)
  // Also in a folder whose own git is the history that Vecdo has of it, which knows nobody.
  git(folder, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--quiet', '-m', name)
  return git(folder, 'rev-parse', 'HEAD')
}

/** Git forgets everything that no branch names, as it does after its days: only a backup has it then. */
export function forgetLost(folder: string): void {
  git(folder, 'reflog', 'expire', '--expire=now', '--all')
  git(folder, 'gc', '--quiet', '--prune=now')
}

/** A folder of the test that is not in a temporary one, where a repository is not one that a task made to try something. */
export function lastingFolder(): string {
  const base = fileURLToPath(new URL('../node_modules', import.meta.url))
  const folder = realpathSync(mkdtempSync(join(base, '.kept-inside-')))
  onTestFinished(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }))
  return folder
}

/**
 * An engine whose agent runs what "do <command>" names, once Vecdo let it, and only asks for what "ask <command>" names,
 * and a task in the project of the folder `path`.
 */
export async function startKeeping(path: string) {
  const echo = echoAdapter({ delayMs: 0 })
  const agent: AgentAdapter = {
    ...echo,
    run: (input) => ({
      stop() {},
      events: (async function* (): AsyncGenerator<AgentEvent> {
        const command = input.text.replace(/^(do|ask) /, '')
        const permission = await input.permit(command)
        let said = permission.allowed ? 'ran' : `refused: ${permission.message}`
        if (permission.allowed && input.text.startsWith('do ')) {
          const ran = spawnSync('/bin/sh', ['-c', command], { cwd: input.cwd, encoding: 'utf8' })
          if (ran.status !== 0) said = `failed: ${ran.stderr}`
        }
        yield { type: 'text.delta', text: said }
        yield { type: 'turn.finished' }
      })(),
    }),
  }
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo: agent, claude: agent, codex: agent, antigravity: agent },
    { secrets: memorySecrets(), guard: (command) => command },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'echo')
  const project = await client.request('project.add', { id: randomUUID(), path })
  const workspace = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name: 'Test' })
  const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Test' })
  const events = await collect(client, chat.id)
  let turns = 0
  /** Says it, answers with `answer` when it is asked, and gives what the agent said and what was asked. */
  const say = async (text: string, answer?: string) => {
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
      await client.request('decision.answer', { id: waiting.id, answer })
    }
    await ended(events, ++turns)
    const asked: Decision[] = (await client.request('decision.list', {})).filter(({ id }) => !before.has(id))
    return { text: textOf(events.slice(from)), asked }
  }
  const backups = () => client.request('backup.list', {})
  const undo = (id = '') => client.request('backup.undo', { id })
  return { say, backups, undo, workspace }
}
