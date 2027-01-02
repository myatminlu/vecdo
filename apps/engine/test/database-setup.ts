import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentEvent, Backup, Decision, Project } from '@vecdo/protocol'
import { onTestFinished, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import type { KeepLimits } from '../src/backups.ts'
import type { FindServer } from '../src/database-servers.ts'
import { startEngine } from '../src/engine.ts'
import type { LocalEyes } from '../src/local-look.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  memorySecrets,
  temporaryFolder,
  temporaryRepository,
  textOf,
} from './helpers.ts'

export interface Options {
  limits?: Partial<KeepLimits>
  free?: () => Promise<number | null>
  now?: () => number
  servers?: FindServer
  /** What the engine sees of the containers and programs of this computer for the local setup. */
  local?: LocalEyes
}

/** An engine whose agent asks to run what "do <command>" says, and then does what `run` makes of it. */
export async function setup({ local, ...options }: Options = {}, dataDir = join(temporaryFolder(), 'data')) {
  const echo = echoAdapter({ delayMs: 0 })
  const does: { run: (command: string, cwd: string) => void } = { run: () => {} }
  /** What every agent was given, in order. */
  const inputs: TurnInput[] = []
  const agent: AgentAdapter = {
    ...echo,
    run: (input) => {
      inputs.push(input)
      if (!input.text.startsWith('do ')) return echo.run(input)
      let stop = () => {}
      const stopped = new Promise<null>((resolve) => {
        stop = () => resolve(null)
      })
      return {
        stop,
        events: (async function* (): AsyncGenerator<AgentEvent> {
          const command = input.text.slice(3)
          const id = randomUUID()
          yield { type: 'tool.started', id, kind: 'command', title: command }
          const asked = input.permit(command, undefined, null, undefined, id).catch(() => null)
          const permission = await Promise.race([asked, stopped])
          if (!permission) return
          if (permission.allowed) does.run(command, input.cwd)
          yield { type: 'tool.finished', id, ok: permission.allowed }
          yield { type: 'text.delta', text: permission.allowed ? 'ran' : 'refused' }
          yield { type: 'turn.finished' }
        })(),
      }
    },
  }
  let keepFor: (decisionId: string) => Promise<Backup | null> = async () => null
  const engine = await startEngine(
    dataDir,
    { echo: agent, claude: agent, codex: agent, antigravity: agent },
    {
      ...{ secrets: memorySecrets(), guard: (command) => command, keeping: options, ...(local ? { local } : {}) },
      keepGate: (gate) => {
        keepFor = gate
      },
    },
  )
  let closed = false
  const close = async () => {
    if (!closed) await engine.close()
    closed = true
  }
  onTestFinished(close)
  const client = await connect(engine)
  const accountId = (await client.request('account.list', {}))[0]?.id ?? (await addAccount(client, 'echo'))
  /** A task of a project with this repository, or a chat of This computer for `null`. */
  const task = async (repository: string | null = temporaryRepository(), name = 'Test', of?: Project) => {
    const id = randomUUID()
    const project =
      of ??
      (await (repository === null
        ? client.request('project.computer', { id })
        : client.request('project.add', { id, path: repository })))
    const workspace = await client.request('workspace.create', {
      ...{ id: randomUUID(), projectId: project.id, name },
    })
    const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: name })
    const events = await collect(client, chat.id)
    let turns = 0
    const start = (text: string, id = randomUUID()) =>
      client.request('turn.start', { id, chatId: chat.id, accountId, model: 'echo', text })
    /** Says it, answers a question with `answer`, and gives what the agent said, what was asked and what was kept. */
    const say = async (text: string, answer?: string | ((asked: Decision) => Promise<string>)) => {
      const from = events.length
      const before = new Set((await client.request('decision.list', {})).map(({ id }) => id))
      await start(text)
      if (answer) {
        const waiting = await vi.waitFor(async () => {
          const [decision] = await client.request('decision.list', { status: 'waiting' })
          if (!decision) throw new Error('Nothing asked yet')
          return decision
        }, 20_000)
        const words = typeof answer === 'string' ? answer : await answer(waiting)
        await client.request('decision.answer', { id: waiting.id, answer: words })
      }
      await ended(events, ++turns)
      const asked = (await client.request('decision.list', {})).filter(({ id }) => !before.has(id))
      const kept = events.slice(from).flatMap(({ event }) => (event.type === 'backup' ? [event] : []))
      const said = events.slice(from).flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))
      return { text: [textOf(events.slice(from)), ...said].join('. '), asked, kept }
    }
    return { project, workspace, chat, events, start, say, path: workspace.path, repository }
  }
  const backups = () => client.request('backup.list', {})
  const undo = (id: string) => client.request('backup.undo', { id })
  const kept = () => {
    const folder = join(dataDir, 'backups', 'kept')
    return existsSync(folder) ? readdirSync(folder) : []
  }
  return { engine, client, dataDir, does, inputs, task, backups, undo, kept, gate: (id: string) => keepFor(id), close }
}
