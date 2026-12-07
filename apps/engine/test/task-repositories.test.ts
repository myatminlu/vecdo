import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentEvent, ChatEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { addAccount, collect, connect, ended, memorySecrets, temporaryFolder, temporaryRepository } from './helpers.ts'

/** What the agent does for a message: the files it writes, by their whole paths, and what it says. */
type Plan = { files?: Record<string, string>; say: string }

function agent(plan: (input: TurnInput) => Plan) {
  const told: TurnInput[] = []
  const adapter: AgentAdapter = {
    ...echoAdapter(),
    run(input) {
      told.push(input)
      return {
        stop() {},
        events: (async function* (): AsyncGenerator<AgentEvent> {
          const { files = {}, say } = plan(input)
          for (const [path, text] of Object.entries(files)) writeFileSync(path, text)
          yield { type: 'session.started', nativeSessionId: input.session?.id ?? randomUUID() }
          yield { type: 'text.delta', text: say }
          yield { type: 'turn.finished' }
        })(),
      }
    },
  }
  return { adapter, told }
}

/**
 * A task of an app that may change its backend too. The backend is a project of Vecdo as well, whose checks the user
 * has set; the app has none.
 */
async function setup(worker: ReturnType<typeof agent>, reviewer: ReturnType<typeof agent> = worker) {
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { claude: worker.adapter, codex: reviewer.adapter, echo, antigravity: echo },
    { guard: (command) => command, secrets: memorySecrets() },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const workerId = await addAccount(client, 'claude', 'Worker', temporaryFolder())
  const reviewerId = await addAccount(client, 'codex', 'Reviewer', temporaryFolder())
  const app = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  const backend = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  await client.request('project.repositories', { projectId: app.id, paths: [backend.path] })
  await client.request('checks.set', { projectId: app.id, checks: [] })
  await client.request('checks.set', { projectId: backend.id, checks: [{ name: 'test', command: 'test -s api.txt' }] })
  const workspace = await client.request('workspace.create', {
    ...{ id: randomUUID(), projectId: app.id, name: 'Payments' },
    repositories: [backend.path],
  })
  const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Payments' })
  const events = await collect(client, chat.id)
  let turns = 0
  const say = async (text: string) => {
    const id = randomUUID()
    await client.request('turn.start', { id, chatId: chat.id, accountId: workerId, model: 'w1', text })
    await ended(events, ++turns)
    return id
  }
  const [other] = workspace.repositories
  if (!other) throw new Error('The task has no folder of the backend')
  return { client, events, say, workspace, other, backend, reviewerId }
}

const checksIn = (events: ChatEvent[]) =>
  events.flatMap(({ event }) => (event.type === 'check.finished' ? [[event.name, event.ok]] : []))

test('a task changes another repository of the product too: the agent writes there, it is checked and reviewed there, and undo puts it back', async () => {
  const where = { backend: '' }
  const worker = agent((input) => ({
    files: {
      [join(input.cwd, 'app.txt')]: 'calls the new endpoint\n',
      [join(where.backend, 'api.txt')]: 'the new endpoint\n',
    },
    say: 'Done.',
  }))
  const reviewer = agent(() => ({ say: 'VERDICT: OK' }))
  const { client, events, say, workspace, other, backend, reviewerId } = await setup(worker, reviewer)
  where.backend = other.path
  await client.request('settings.set', { reviewer: { accountId: reviewerId, model: 'r1' } })
  const turnId = await say('Add the payment endpoint and call it from the app')

  // The agent may write in the task's folder of the backend, and is told where it is and what is checked there.
  const [first] = worker.told
  expect(first?.writable).toEqual(expect.arrayContaining([other.path, realpathSync(join(backend.path, '.git'))]))
  expect(first?.writable).not.toContain(backend.path)
  expect(first?.instructions).toContain('This task may change these too.')
  expect(first?.instructions).toContain(
    `- ${backend.path} (the project "${backend.name}" of Vecdo): in ${other.path}, on the branch ${other.branch}. Its checks: \`test -s api.txt\``,
  )
  expect(first?.instructions).not.toContain('change nothing in them')

  // Its checks ran in that folder, named after it. The app has none.
  expect(checksIn(events)).toEqual([[`test in ${backend.name}`, true]])
  // The reviewer saw the changes of both folders.
  const [review] = reviewer.told
  expect(review?.text).toContain('in each folder of the task')
  expect(review?.text).toContain(`## ${backend.name}, in ${other.path}`)
  expect(review?.text).toContain('+the new endpoint')
  expect(review?.text).toContain('+calls the new endpoint')
  expect(review?.writable).not.toContain(other.path)
  // The notes say where each folder is now.
  const notes = await client.request('context.read', { workspaceId: workspace.id })
  expect(notes.find(({ name }) => name === 'progress.md')?.text).toContain(`### ${backend.name}, in ${other.path}`)
  // Other tasks see which branches it has there.
  const project = await client.request('context.read', { projectId: workspace.projectId })
  expect(project.find(({ name }) => name === 'tasks.md')?.text).toContain(
    `Also changes ${backend.path} on \`${other.branch}\``,
  )

  await client.request('turn.undo', { id: turnId })
  expect(existsSync(join(workspace.path, 'app.txt'))).toBe(false)
  expect(existsSync(join(other.path, 'api.txt'))).toBe(false)
  // Nothing of it reached the user's own checkout of the backend.
  expect(existsSync(join(backend.path, 'api.txt'))).toBe(false)
})

test('a check of another repository that fails goes back to the agent, with where it ran', async () => {
  const where = { backend: '' }
  const worker = agent((input) => ({
    files: {
      [join(where.backend, 'api.txt')]: input.text.startsWith('The checks of the project failed') ? 'fixed\n' : '',
    },
    say: 'Done.',
  }))
  const { client, events, say, other, backend } = await setup(worker)
  where.backend = other.path
  await client.request('settings.set', { review: false })
  await say('Add the payment endpoint')
  const name = `test in ${backend.name}`
  expect(checksIn(events)).toEqual([
    [name, false],
    [name, true],
  ])
  expect(worker.told[1]?.text).toContain(`## ${name}: \`test -s api.txt\``)
  expect(readFileSync(join(other.path, 'api.txt'), 'utf8')).toBe('fixed\n')
})

test('a repository that a task gets later is part of its next message, and undo of an earlier one leaves it alone', async () => {
  const worker = agent(() => ({ say: 'Done.' }))
  const { client, say, workspace, backend } = await setup(worker)
  await client.request('settings.set', { review: false })
  const api = temporaryRepository()
  await client.request('project.repositories', { projectId: workspace.projectId, paths: [backend.path, api] })
  const first = await say('Look around')
  expect(worker.told[0]?.instructions).toContain(`- ${api}\n`) // only to read, for now
  const { repositories } = await client.request('workspace.addRepository', { id: workspace.id, repository: api })
  const later = repositories.find(({ repository }) => repository === api)
  expect(later?.branch).toBe(workspace.branch)
  await say('Now change the API too')
  expect(worker.told[1]?.instructions).toContain(`- ${api}: in ${later?.path}, on the branch ${later?.branch}`)
  expect(worker.told[1]?.writable).toContain(later?.path)

  writeFileSync(join(later?.path ?? '', 'kept.txt'), 'made after the first message\n')
  await client.request('turn.undo', { id: first })
  expect(existsSync(join(later?.path ?? '', 'kept.txt'))).toBe(true)
})
