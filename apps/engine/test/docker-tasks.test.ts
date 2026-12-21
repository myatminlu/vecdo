import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { join } from 'node:path'
import { test as anyTest, expect, onTestFinished, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { DockerFilter } from '../src/docker-filter.ts'
import { startEngine } from '../src/engine.ts'
import { macGuard } from '../src/guard.ts'
import { computerPlace, instructions, REVIEW_INSTRUCTIONS } from '../src/instructions.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  memorySecrets,
  newChat,
  temporaryFolder,
  temporaryRepository,
} from './helpers.ts'

// Which agents, and which checks, get Docker through the filter of their task, and for how long. What the filter lets
// through is in docker-rules.test.ts and docker-filter.test.ts.
const test = anyTest.skipIf(process.platform === 'win32')

/** A check runs in the real guard after the turn, and a review after that: on a busy computer that takes seconds. */
const PATIENTLY = { timeout: 30_000, interval: 50 }

/** A Docker that runs nothing, and says what it was asked to make. */
async function pretendDocker() {
  const dir = mkdtempSync('/tmp/vd-')
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const socket = join(dir, 'docker.sock')
  const made: { Labels?: Record<string, string> }[] = []
  const stopped: string[] = []
  const asked: string[] = []
  const docker = { dir, socket, made, stopped, asked, runs: '' }
  const server = createServer((incoming, outgoing) => {
    const { method, url = '' } = incoming
    asked.push(`${method} ${url}`)
    let body = ''
    incoming.on('data', (part) => {
      body += part
    })
    incoming.on('end', () => {
      const answer = (json: unknown, status = 200) => outgoing.writeHead(status).end(JSON.stringify(json))
      if (url === '/version') return answer({ ApiVersion: '1.56' })
      if (method === 'POST' && url.startsWith('/v1.56/containers/create')) {
        made.push(JSON.parse(body))
        return answer({ Id: 'abc' }, 201)
      }
      if (url.startsWith('/containers/json')) return answer(docker.runs ? [{ Id: 'abc' }, { Id: 'theirs' }] : [])
      if (url === '/containers/abc/json' || url === '/containers/theirs/json') {
        const of = url.includes('abc') ? docker.runs : 'another'
        return answer({
          ...{ Id: url.split('/')[2], HostConfig: { Annotations: { 'vecdo.task': of } } },
          Mounts: [{ Type: 'bind', Source: '/x' }],
        })
      }
      if (url.includes('/stop')) stopped.push(url)
      return answer({})
    })
  })
  await new Promise<void>((done) => server.listen(socket, done))
  onTestFinished(() => void server.close())
  return docker
}

/** Asks for a container through the socket of a task, like docker run. */
const run = (socket: string | null | undefined, HostConfig: object = {}) =>
  new Promise<number | string>((done) => {
    const headers = { 'Content-Type': 'application/json' }
    const path = '/v1.56/containers/create'
    request({ socketPath: socket ?? '/nowhere', agent: false, method: 'POST', path, headers }, (answer) => {
      answer.resume()
      done(answer.statusCode ?? 0)
    })
      .on('error', (error: NodeJS.ErrnoException) => done(error.code ?? ''))
      .end(JSON.stringify({ Image: 'alpine', HostConfig }))
  })

async function setup(docker: Awaited<ReturnType<typeof pretendDocker>>, data = join(temporaryFolder(), 'data')) {
  const inputs: TurnInput[] = []
  const during: (number | string)[] = []
  const echo = echoAdapter({ delayMs: 0 })
  const agent: AgentAdapter = {
    ...echo,
    run(input) {
      inputs.push(input)
      if (input.text === 'write') writeFileSync(join(input.cwd, 'login.ts'), 'export const a = 1\n')
      const running = echo.run(input)
      // What its agent asks of Docker while it runs, like a container with all rights.
      const binds = /^binds (.*)/.exec(input.text)?.[1]
      if (!binds && !input.text.startsWith('privileged')) return running
      const events = async function* () {
        during.push(await run(input.docker, binds ? { Binds: JSON.parse(binds) } : { Privileged: true }))
        yield* running.events
      }
      return { ...running, events: events() }
    },
  }
  const engine = await startEngine(
    data,
    { echo: agent, claude: agent, codex: agent, antigravity: agent },
    {
      ...{ secrets: memorySecrets(), guard: (command: string[]) => command },
      docker: new DockerFilter({ folder: join(docker.dir, 'f'), upstream: () => docker.socket, ports: () => [] }),
    },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const say = async (chatId: string, accountId: string, text: string) => {
    const events = await collect(client, chatId)
    const turns = events.filter(({ event }) => event.type === 'turn.started').length
    await client.request('turn.start', { id: randomUUID(), chatId, accountId, model: 'echo', text })
    await ended(events, turns + 1)
    return events
  }
  return { engine, client, inputs, during, data, say }
}

test('an agent gets Docker through the socket of its task, also the next time and after a restart of Vecdo', async () => {
  const docker = await pretendDocker()
  const first = await setup(docker)
  const account = await addAccount(first.client, 'echo')
  const { project, workspace, chat } = await newChat(first.client)
  await first.say(chat.id, account, 'one')
  const socket = first.inputs[0]?.docker
  expect(socket).toMatch(/^\/tmp\/vd-.*\.sock$/)
  expect(await run(socket)).toBe(201)
  expect(docker.made.at(-1)?.Labels).toEqual({ 'vecdo.task': workspace.id, 'vecdo.project': project.id })

  // Another task has a socket of its own.
  const other = await newChat(first.client)
  await first.say(other.chat.id, account, 'two')
  expect(first.inputs[1]?.docker).not.toBe(socket)

  // With another account of the task, and then after a restart of the engine, it is the same one.
  await first.say(chat.id, await addAccount(first.client, 'claude'), 'three')
  expect(first.inputs[2]?.docker).toBe(socket)
  await first.engine.close()
  expect(await run(socket)).toMatch(/ENOENT|ECONNREFUSED/)
  const again = await setup(docker, first.data)
  await again.say(chat.id, account, 'four')
  expect(again.inputs[0]?.docker).toBe(socket)
  expect(await run(socket)).toBe(201)
})

test('what Docker was refused is told in the chat of the task, once a turn', async () => {
  const docker = await pretendDocker()
  const { client, say, during } = await setup(docker)
  const account = await addAccount(client, 'echo')
  const { chat } = await newChat(client)
  const notices = (events: Awaited<ReturnType<typeof say>>) =>
    events.flatMap(({ event }) => (event.type === 'notice' && /Docker/.test(event.text) ? [event.text] : []))
  const events = await say(chat.id, account, 'privileged')
  expect(during).toEqual([403])
  expect(docker.made).toEqual([])
  expect(notices(events)).toEqual([
    'Docker refused a privileged container, which reaches everything of this computer. The agent asks with run_outside_guard when it needs it.',
  ])
})

test('a container never sees the secrets of a task, and what the chat says of it has no password or key', async () => {
  const docker = await pretendDocker()
  const { client, say, during, data } = await setup(docker)
  const account = await addAccount(client, 'echo')
  const { chat, workspace } = await newChat(client)
  const value = 'Tr0ub4dor-fake-93x'
  await client.request('secret.add', { chatId: chat.id, name: 'db-password', value })
  // Not its own, which its agent reads in the guard, nor those of others, nor all of them, also through a link.
  const secrets = join(data, 'secrets')
  symlinkSync(join(secrets, chat.id), join(workspace.path, 'linked'))
  for (const folder of [secrets, join(secrets, chat.id), join(secrets, chat.id, 'db-password'), data]) {
    await say(chat.id, account, `binds ${JSON.stringify([`${folder}:/x:ro`])}`)
  }
  await say(chat.id, account, `binds ${JSON.stringify([`${workspace.path}/linked:/x:ro`])}`)
  expect(during).toEqual([403, 403, 403, 403, 403])
  // A refusal names what the agent asked for, which may have a value of the task or a new key in it.
  const token = ['ghp', 'Fake1'.padEnd(36, 'xY7')].join('_')
  const events = await say(chat.id, account, `binds ${JSON.stringify([`/away/${value}/${token}:/x`])}`)
  expect(during.at(-1)).toBe(403)
  expect(docker.made).toEqual([])
  const notices = events.flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))
  expect(notices.at(-1)).toContain('Docker refused a container that would see /away/🔑 db-password (hidden)/[hidden')
  for (const secret of [value, token]) expect(JSON.stringify(notices)).not.toContain(secret)
})

test('This computer, a project with Full access and a run that only reads get no Docker through the filter', async () => {
  const docker = await pretendDocker()
  const { client, inputs, say } = await setup(docker)
  const account = await addAccount(client, 'echo')
  const computer = await client.request('project.computer', { id: randomUUID() })
  const chatIn = async (projectId: string) => {
    const workspace = await client.request('workspace.create', { id: randomUUID(), projectId, name: 'Test' })
    return (await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Test' })).id
  }
  await say(await chatIn(computer.id), account, 'on this computer')
  const open = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  await client.request('project.access', { id: open.id, access: 'full' })
  await say(await chatIn(open.id), account, 'with full access')
  expect(inputs.map(({ docker: socket }) => socket)).toEqual([null, null])

  // Nor a reviewer: it looks at the work of a task whose own agent has it.
  await client.request('settings.set', { review: true })
  const { chat } = await newChat(client)
  await say(chat.id, account, 'write')
  expect(inputs[2]).toMatchObject({ readOnly: false, docker: expect.stringMatching(/sock$/) })
  const reviewer = await vi.waitFor(() => {
    const found = inputs.find(({ instructions: told }) => told === REVIEW_INSTRUCTIONS)
    if (!found) throw new Error('No review yet')
    return found
  }, PATIENTLY)
  expect(reviewer).toMatchObject({ readOnly: true, docker: null })
})

test('when a task is archived its socket goes, and of the containers only its own stop, also after a restart', async () => {
  const docker = await pretendDocker()
  const first = await setup(docker)
  const account = await addAccount(first.client, 'echo')
  const { workspace, chat } = await newChat(first.client)
  await first.say(chat.id, account, 'one')
  const socket = first.inputs[0]?.docker ?? ''
  expect(existsSync(socket)).toBe(true)
  expect(await run(socket)).toBe(201)
  // A task that asked Docker nothing, whose agent had it as well.
  const quiet = await newChat(first.client)
  await first.say(quiet.chat.id, account, 'two')
  await first.engine.close()

  const { client } = await setup(docker, first.data)
  const asked = docker.asked.length
  await client.request('workspace.archive', { id: quiet.workspace.id })
  expect(docker.asked.length).toBe(asked)
  docker.runs = workspace.id
  await client.request('workspace.archive', { id: workspace.id })
  expect(existsSync(socket)).toBe(false)
  expect(docker.stopped).toEqual(['/containers/abc/stop?t=3'])
})

test('archiving, deleting or removing tasks that asked Docker nothing does not wait for Docker, which may say nothing', async () => {
  const docker = await pretendDocker()
  const { client, say } = await setup(docker)
  const account = await addAccount(client, 'echo')
  const { project, workspace, chat } = await newChat(client)
  const chatIn = async (name: string) => {
    const made = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name })
    return (await client.request('chat.create', { id: randomUUID(), workspaceId: made.id, title: name })).id
  }
  for (const id of [chat.id, await chatIn('Two'), await chatIn('Three')]) await say(id, account, 'one')
  // From now on Docker takes every request and says nothing, like while it starts: each task that asked it would wait.
  let reached = 0
  const silent = createServer(() => {}).on('connection', () => reached++)
  rmSync(docker.socket)
  await new Promise<void>((done) => silent.listen(docker.socket, done))
  onTestFinished(() => void silent.close())
  await client.request('workspace.archive', { id: workspace.id })
  await client.request('workspace.delete', { id: workspace.id })
  await client.request('project.remove', { id: project.id })
  expect(reached).toBe(0)
})

anyTest.runIf(process.platform === 'darwin')('the checks of a task in the guard get its Docker too', async () => {
  const docker = await pretendDocker()
  const inputs: TurnInput[] = []
  const echo = echoAdapter({ delayMs: 0 })
  const agent: AgentAdapter = {
    ...echo,
    run(input) {
      inputs.push(input)
      writeFileSync(join(input.cwd, 'login.ts'), 'export const a = 1\n')
      return echo.run(input)
    },
  }
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo: agent, claude: agent, codex: agent, antigravity: agent },
    {
      ...{ secrets: memorySecrets(), guard: macGuard },
      docker: new DockerFilter({ folder: join(docker.dir, 'f'), upstream: () => docker.socket, ports: () => [] }),
    },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const account = await addAccount(client, 'echo')
  const { project, chat } = await newChat(client)
  const command = 'echo "docker at $DOCKER_HOST"; exit 1'
  await client.request('checks.set', { projectId: project.id, checks: [{ name: 'test', command }] })
  const events = await collect(client, chat.id)
  await client.request('turn.start', {
    id: randomUUID(),
    chatId: chat.id,
    accountId: account,
    model: 'echo',
    text: 'x',
  })
  const checked = await vi.waitFor(() => {
    const found = events.find(({ event }) => event.type === 'check.finished')
    if (!found) throw new Error('No check yet')
    return found.event
  }, PATIENTLY)
  expect(checked).toMatchObject({ ok: false, output: `docker at unix://${inputs[0]?.docker}` })
})

test('agents hear what Docker does in their guard, and that it is closed where it is', () => {
  const none = { all: '', project: '', style: '' }
  const works = 'Docker works in it, also docker compose and docker buildx, through a filter of Vecdo for this task'
  const closed = 'Docker, Podman and the other container engines are closed in it too'
  const inTask = instructions(null, none)
  const [has, hasNot] = process.platform === 'darwin' ? [works, closed] : [closed, works]
  expect(inTask).toContain(has)
  expect(inTask).not.toContain(hasNot)
  const computer = computerPlace('/tmp/x', '/tmp/data')
  const onComputer = instructions(null, none, [], null, [], 'guarded', computer)
  expect(onComputer).toContain(closed)
  expect(onComputer).not.toContain(works)
  for (const led of [false, true]) {
    const full = instructions(null, none, [], null, [], 'full', null, null, new Set(), led)
    expect(full).not.toContain(works)
  }
  expect(REVIEW_INSTRUCTIONS).not.toContain(works)
})
