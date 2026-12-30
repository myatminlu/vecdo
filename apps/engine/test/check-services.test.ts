import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EngineClient } from '@vecdo/client'
import type { ChatEvent, Check, Turn, TurnEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { type FailedCheck, isSupplied, lackBeside, needOf } from '../src/check-services.ts'
import { startEngine } from '../src/engine.ts'
import { atOnce } from '../src/in-pieces.ts'
import type { Lack } from '../src/project-services.ts'
import { soFar, writesProgress } from '../src/reports.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  memorySecrets,
  newChat,
  temporaryFolder,
  temporaryRepository,
  withServer,
} from './helpers.ts'
import { container, PretendDocker } from './pretend-docker.ts'

// What becomes of a check that fails because a service of its project is not there, as the owner asked on 2026-12-29,
// after a test database that was only stopped had an agent change right code three times. The Docker is a made up one.

const PORT = 55_432
/** The port of the cache, which only the check `e2e` needs. */
const CACHE = 56_379
/** What a program says that finds nobody on a port of this computer. */
const refused = (port: number) => `Error: connect ECONNREFUSED 127.0.0.1:${port}`
/** What Jest 29 shows of a database at `localhost` that is not there: neither that it was refused nor where. */
const VAGUE = '  ● the orders › are listed\n\n    AggregateError:\n'
/**
 * A program that stands for the tests of a project. It looks for what it `needs` one after the other, each by a file that
 * is there once that is, and says what it did not find. With all of it, it finds the bug in `code.txt`. Each run leaves a
 * letter in `runs`.
 */
const testsOf = (folder: string, needs: [up: string, says: string][], name = 'test'): Check => {
  const file = join(folder, 'tests.cjs')
  writeFileSync(
    file,
    `const { appendFileSync, existsSync, readFileSync } = require('node:fs')
appendFileSync(${JSON.stringify(join(folder, 'runs'))}, '.')
const code = existsSync('code.txt') ? readFileSync('code.txt', 'utf8') : ''
const lacks = ${JSON.stringify(needs)}.find(([up]) => !existsSync(up))
if (lacks) {
  console.error(lacks[1] + '\\n  2 tests, 2 failed')
  process.exitCode = 1
} else if (code.includes('bug')) {
  console.error('expected 1 to be 2')
  process.exitCode = 1
}`,
  )
  return { name, command: `"${process.execPath}" "${file}"` }
}
const LINT: Check = {
  name: 'lint',
  command: `"${process.execPath}" -e "if (require('fs').readFileSync('code.txt', 'utf8').includes('untidy')) { console.error('code.txt is untidy'); process.exitCode = 1 }"`,
}

/** What the notes of a task say that was done in its one turn, which had these events. */
const notesOf = (events: TurnEvent[]) => {
  const turn = { text: 'Write the code', createdAt: 0, status: 'finished', result: null } as Turn
  return atOnce(writesProgress([{ turn, who: 'Writer', events, commits: [] }], { branch: 'main', changed: [] }))
}

/** An engine with a project that has its database in a Docker that is closed, and an agent that writes `code.txt`. */
async function setup({
  write,
  own = true,
  named = true,
  cache = false,
  server = false,
  asksDocker = false,
  backend = false,
  reached = true,
  says = refused(PORT),
  wait,
}: {
  write: (turn: number) => string | null
  /** Whether the container of the database is one of the project, and not of another one. */
  own?: boolean
  /** Whether a file of the project names its port: one of compose, for the code itself too, or its env file alone. */
  named?: boolean | 'code' | 'env'
  /**
   * Whether it has a cache too, and a second check that needs that one: `e2e`. `after`: it stands in a compose file of its
   * own, and the tests look for it themselves once they have the database.
   */
  cache?: boolean | 'after'
  /**
   * Whether `e2e` goes to a server of the code instead, which does not start without the database: it only says that it
   * does not reach that one, or what stands here.
   */
  server?: boolean | string
  /** Whether the tests ask Docker itself first, before they look for the database. That needs Full access here. */
  asksDocker?: boolean
  /** Whether its task may change another repository too, which has a check of its own. */
  backend?: boolean
  /** Whether the tests reach a service that Vecdo starts, or look for it in a wrong way until the file `up` is there. */
  reached?: boolean
  /** What the tests say when they find no database. */
  says?: string
  /** How it waits, instead of the clock of the made up Docker. */
  wait?: () => Promise<unknown>
}) {
  const told: TurnInput[] = []
  const adapter: AgentAdapter = {
    ...echoAdapter({ delayMs: 0 }),
    run(input) {
      told.push(input)
      const code = write(told.length)
      if (code !== null) writeFileSync(join(input.cwd, 'code.txt'), code)
      return {
        stop() {},
        events: (async function* () {
          yield { type: 'text.delta' as const, text: 'I wrote it' }
          yield { type: 'turn.finished' as const }
        })(),
      }
    },
  }
  const folder = temporaryFolder()
  const repository = withServer(temporaryRepository())
  if (named === 'env') writeFileSync(join(repository, '.env'), `REDIS_URL=redis://localhost:${PORT}`)
  else if (named) {
    mkdirSync(join(repository, 'infra'))
    writeFileSync(
      join(repository, 'infra', 'docker-compose.yml'),
      named === 'code'
        ? `services:\n  web:\n    build: ..\n    ports:\n      - "${PORT}:3000"\n`
        : `services:\n  postgres:\n    image: postgres:16\n    ports:\n      - "${PORT}:5432"\n${cache ? `  redis:\n    image: redis:7\n    ports:\n      - "${CACHE}:6379"\n` : ''}`,
    )
  }
  const infra = join(repository, 'infra')
  const apart = cache === 'after' ? { compose: { project: 'cache', service: 'redis' } } : {}
  const docker = new PretendDocker([
    container('shop-postgres', { ports: [PORT], folder: own ? infra : '/dev/other/infra' }),
    ...(cache ? [container('shop-redis', { ports: [CACHE], folder: infra, ...apart })] : []),
  ])
  /** The tests see the database as long as its container answers, and `e2e` the cache. */
  const [up, cacheUp, dockerUp] = [join(folder, 'up'), join(folder, 'e2e', 'up'), join(folder, 'docker')]
  mkdirSync(join(folder, 'e2e'))
  const start = docker.start.bind(docker)
  docker.start = async (id) => {
    await start(id)
    if (reached && docker.of(id).status === 'running') writeFileSync(id === 'shop-redis' ? cacheUp : up, '')
  }
  const open = docker.open.bind(docker)
  docker.open = async () => {
    await open()
    writeFileSync(dockerUp, '')
  }
  const dataDir = join(temporaryFolder(), 'data')
  const engine = await startEngine(
    dataDir,
    { claude: adapter, echo: adapter, codex: adapter, antigravity: adapter },
    {
      ...{ guard: (command: string[]) => command, secrets: memorySecrets(), docker: null },
      services: { hands: docker, now: () => docker.now, wait: wait ?? docker.wait },
    },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  await client.request('settings.set', { review: false })
  const accountId = await addAccount(client, 'claude', 'Writer', temporaryFolder())
  const other = backend ? await otherRepository(client) : null
  const { chat, project, workspace } = await newChat(client, repository, other ? [other.path] : [])
  const needs: [up: string, says: string][] = [[up, says]]
  if (asksDocker) {
    await client.request('project.access', { id: project.id, access: 'full' })
    needs.unshift([dockerUp, 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock.'])
  }
  if (cache === 'after') needs.push([cacheUp, refused(CACHE)])
  const second: [up: string, says: string][] = server
    ? [[up, server === true ? refused(3000) : server]]
    : [[cacheUp, refused(CACHE)]]
  const e2e = server || cache === true ? [testsOf(join(folder, 'e2e'), second, 'e2e')] : []
  await client.request('checks.set', { projectId: project.id, checks: [LINT, testsOf(folder, needs), ...e2e] })
  const events = await collect(client, chat.id)
  const say = (text = 'Write the code') =>
    client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'm1', text })
  const runs = () => (existsSync(join(folder, 'runs')) ? readFileSync(join(folder, 'runs'), 'utf8').length : 0)
  const files = { up, cacheUp, dockerUp, dataDir }
  return { client, engine, docker, told, chat, project, repository, workspace, other, events, say, runs, ...files }
}

/** A project beside it, whose only check passes. */
async function otherRepository(client: EngineClient) {
  const project = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  const checks = [{ name: 'test', command: `"${process.execPath}" -e "0"` }]
  await client.request('checks.set', { projectId: project.id, checks })
  return project
}

const checksIn = (events: ChatEvent[]) =>
  events.flatMap(({ event }) =>
    event.type === 'check.finished' ? [`${event.name} ${event.ok ? 'passed' : event.needs ? 'needs' : 'failed'}`] : [],
  )
const noticesIn = (events: ChatEvent[]) => events.flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))
/** What a client with icons shows of these: how far it is, and a few words. */
const shownIn = (events: ChatEvent[]) =>
  events.flatMap(({ event }) =>
    event.type === 'notice' && event.service ? [`${event.service.state}: ${event.service.line}`] : [],
  )
const endIn = (events: ChatEvent[]) => events.at(-1)?.event as TurnEvent

test('a test that cannot reach the database of the project has Docker opened, its container started, and runs again', async () => {
  const { client, chat, docker, told, events, say, runs } = await setup({ write: () => 'right' })
  await say()
  await ended(events)
  expect(docker.done).toEqual(['open', 'start shop-postgres'])
  // Only the check that lacked it runs again, and no agent was asked to change anything.
  expect(checksIn(events)).toEqual(['lint passed', 'test needs', 'test passed'])
  expect(runs()).toBe(2)
  expect(told).toHaveLength(1)
  expect(endIn(events)).toEqual({ type: 'turn.finished' })
  expect(noticesIn(events)).toEqual([
    'Vecdo opens Docker Desktop, because the check test needs a service of the project on port 55432, where nobody answers, and Docker is closed. It waits 5 minutes at most.',
    'Vecdo opened Docker Desktop and started shop-postgres.',
  ])
  expect(shownIn(events)).toEqual([
    'runs: Vecdo opens Docker Desktop',
    'ready: Vecdo opened Docker Desktop and started shop-postgres',
  ])
  // One line in the log: when, for which task and why.
  const { passed } = await client.request('passed.list', { chatId: chat.id })
  expect(passed.map(({ title, by }) => [title, by])).toEqual([['Open Docker Desktop?', 'settings']])
  expect(passed[0]?.detail).toContain('the check test needs')
})

test('with Docker open again its container that is still stopped starts, and what the code does wrong is fixed as ever', async () => {
  const { docker, told, events, say } = await setup({ write: (turn) => (turn === 1 ? 'a bug' : 'right') })
  docker.opens()
  docker.now += 60_000
  await say()
  await ended(events)
  expect(docker.done).toEqual(['start shop-postgres'])
  expect(checksIn(events)).toEqual([
    ...['lint passed', 'test needs', 'test failed'],
    ...['lint passed', 'test passed'], // after the fix, with the database that runs now
  ])
  expect(told).toHaveLength(2)
  expect(told[1]?.text).toContain('expected 1 to be 2')
  expect(told[1]?.text).not.toContain('ECONNREFUSED')
})

test('a check that says it once more, with its service there, fails by the code, and its agent fixes that', async () => {
  const { docker, told, events, say, up } = await setup({
    reached: false,
    write(turn) {
      if (turn === 2) writeFileSync(up, '')
      return 'right'
    },
  })
  await say()
  await ended(events)
  expect(docker.done).toEqual(['open', 'start shop-postgres'])
  expect(checksIn(events)).toEqual([
    ...['lint passed', 'test needs', 'test failed'],
    ...['lint passed', 'test passed'], // after the fix
  ])
  expect(told).toHaveLength(2)
  expect(told[1]?.text).toContain('ECONNREFUSED')
})

test('a check that does not say what it could not reach gets what is stopped of its project, and runs again', async () => {
  const { docker, told, events, say } = await setup({ says: VAGUE, write: () => 'right' })
  await say()
  await ended(events)
  expect(docker.done).toEqual(['open', 'start shop-postgres'])
  expect(checksIn(events)).toEqual(['lint passed', 'test needs', 'test passed'])
  expect(told).toHaveLength(1)
})

test.each([
  ['they do not help', true, ['open', 'start shop-postgres']],
  // Like a compose file that nobody uses here.
  ['there are none', false, ['open']],
])('its services are only tried and excuse nothing: where %s, its agent fixes the code', async (_why, own, done) => {
  const { docker, told, events, say, up } = await setup({
    ...{ says: VAGUE, own, reached: false },
    write(turn) {
      if (turn === 2) writeFileSync(up, '')
      return 'right'
    },
  })
  await say()
  await ended(events)
  expect(docker.done).toEqual(done)
  expect(checksIn(events)).toEqual([
    ...['lint passed', 'test needs', 'test failed'],
    ...['lint passed', 'test passed'], // after the fix
  ])
  expect(told).toHaveLength(2)
  expect(told[1]?.text).toContain('AggregateError')
})

test('where the service that such a check may lack does not start, the chat does not say for sure that the code is right', async () => {
  const { docker, told, events, say } = await setup({ says: VAGUE, write: () => 'right' })
  docker.breaks['shop-postgres'] = 1
  await say()
  await ended(events)
  expect(docker.done).toEqual(['open', 'start shop-postgres'])
  expect(checksIn(events)).toEqual(['lint passed', 'test needs', 'test needs'])
  expect(told).toHaveLength(1)
  expect(noticesIn(events).at(-1)).toBe(
    'The check test needs shop-postgres, where nobody answers. Vecdo started shop-postgres. shop-postgres ended again with the code 1. That may be no failure of the code, so no agent changes it for this, and the work counts as not tested.',
  )
  expect(shownIn(events)).toEqual([
    'runs: Vecdo opens Docker Desktop',
    'ready: Vecdo opened Docker Desktop',
    'lacks: shop-postgres ended again with the code 1 · test',
  ])
})

test('without its service a check is no failure of the code: nobody fixes it, the chat says what is missing, and it is not green', async () => {
  const { docker, told, events, say, runs } = await setup({ write: () => 'right' })
  docker.app = 'none'
  await say()
  await ended(events)
  expect(told).toHaveLength(1)
  expect(runs()).toBe(1)
  expect(docker.done).toEqual([])
  expect(checksIn(events)).toEqual(['lint passed', 'test needs'])
  expect(endIn(events)).toEqual({ type: 'turn.finished' })
  const [said, ...more] = noticesIn(events)
  expect(more).toEqual([])
  expect(said).toContain('The check test needs a service of the project on port 55432, where nobody answers')
  expect(said).toContain('Docker is not installed on this computer. Only you install it.')
  expect(said).toContain('no agent changes it for this, and the work counts as not tested')
  // That it is not tested is in the icon, so the few words are only which check it is and what stands in the way.
  expect(shownIn(events)).toEqual(['lacks: Docker is not installed on this computer · test'])
  const failed = events.flatMap(({ event }) => (event.type === 'check.finished' && !event.ok ? [event] : []))
  expect(failed[0]).toMatchObject({ needs: expect.stringContaining('port 55432'), output: expect.any(String) })
  // Whoever reads later what this task did reads that too, and not that its test failed.
  const own = events.map(({ event }) => event)
  const how = 'not tested. It needs a service of the project on port 55432, where nobody answers'
  expect(soFar(own)).toContain(`**Check test:** ${how}`)
  expect(notesOf(own)).toContain(`- lint: passed\n- test: ${how}`)
})

test('of two checks that fail the agent hears of the one that its code fails, and leaves the other one', async () => {
  const { docker, told, events, say } = await setup({ write: (turn) => (turn === 1 ? 'untidy' : 'right') })
  docker.app = 'none'
  await say()
  await ended(events)
  expect(told).toHaveLength(2)
  expect(told[1]?.text).toContain('code.txt is untidy')
  expect(told[1]?.text).not.toContain('ECONNREFUSED')
  expect(told[1]?.text).toContain('That is no failure of your work: change no code for it.')
  expect(checksIn(events)).toEqual(['lint failed', 'test needs', 'lint passed', 'test needs'])
  expect(noticesIn(events)).toContain('A check failed (lint), so the agent fixes it.')
  expect(endIn(events)).toEqual({ type: 'turn.finished' })
})

test('a port that is of no service of the project stays a failure of the code, also with a container of another project on it', async () => {
  const { docker, told, events, say } = await setup({ own: false, named: false, write: (turn) => `try ${turn}` })
  docker.opens()
  docker.now += 60_000
  await say()
  await vi.waitFor(() => expect(told.length).toBeGreaterThan(1), { timeout: 20_000 })
  expect(told[1]?.text).toContain('ECONNREFUSED')
  expect(docker.done).toEqual([])
  expect(docker.of('shop-postgres').status).toBe('exited')
  expect(checksIn(events)).not.toContain('test needs')
})

test('a port that no file of the project names opens no Docker', async () => {
  // Like the server of the code itself, which did not start: only Docker knows its containers, and it is closed.
  const { docker, told, events, say } = await setup({ named: false, write: (turn) => `try ${turn}` })
  await say()
  await vi.waitFor(() => expect(told.length).toBeGreaterThan(1), { timeout: 20_000 })
  expect(told[1]?.text).toContain('ECONNREFUSED')
  expect(docker.done).toEqual([])
  expect(checksIn(events)).not.toContain('test needs')
})

test('a server of the code that does not start is fixed, and never replaced by an old one in Docker', async () => {
  const { docker, told, events, say } = await setup({ named: 'code', write: (turn) => `try ${turn}` })
  await say()
  await vi.waitFor(() => expect(told.length).toBeGreaterThan(1), { timeout: 20_000 })
  expect(told[1]?.text).toContain('ECONNREFUSED')
  expect(docker.done).toEqual([])
  expect(checksIn(events)).not.toContain('test needs')
})

test('for a database that runs without Docker none is opened, and its check is not tested', async () => {
  const { docker, told, events, say } = await setup({ named: 'env', write: () => 'right' })
  await say()
  await ended(events)
  expect(docker.done).toEqual([])
  expect(told).toHaveLength(1)
  expect(checksIn(events)).toEqual(['lint passed', 'test needs'])
  expect(noticesIn(events).at(-1)).toBe(
    `The check test needs a service of the project on port ${PORT}, where nobody answers. That is no failure of the code, so no agent changes it for this, and the work counts as not tested.`,
  )
  expect(shownIn(events)).toEqual([`lacks: Needs a service of the project on port ${PORT} · test`])
})

test('files that the user changes while Docker opens are seen by all checks', async () => {
  const { docker, workspace, events, say } = await setup({ write: (turn) => (turn === 1 ? 'right' : 'right again') })
  docker.after(5_000, () => writeFileSync(join(workspace.path, 'code.txt'), 'untidy'))
  await say()
  await ended(events)
  expect(checksIn(events)).toEqual([
    ...['lint passed', 'test needs'],
    ...['lint failed', 'test passed'],
    ...['lint passed', 'test passed'],
  ])
})

test('a stop ends the waiting for Docker at once, and nothing starts later', async () => {
  // Real time for once, so that the stop comes while it waits.
  const wait = () => new Promise((done) => setTimeout(done, 20))
  const { client, docker, events, say, runs } = await setup({ write: () => 'right', wait })
  docker.readyAfterMs = Number.POSITIVE_INFINITY
  const turn = await say()
  await vi.waitFor(() => expect(docker.done).toEqual(['open']), { timeout: 20_000 })
  await client.request('turn.stop', { id: turn.id })
  await ended(events)
  expect(endIn(events)).toEqual({ type: 'turn.stopped', by: 'user' })
  expect(docker.done).toEqual(['open'])
  expect(runs()).toBe(1)
})

test('a stop ends the turn at once also while Docker itself hangs, and no agent is told to be the reason', async () => {
  // When Vecdo looks what the check lacks, and when it is about to open Docker.
  for (const hangsAt of [1, 2]) {
    const { client, docker, told, events, say, runs } = await setup({ write: () => 'right' })
    const look = docker.look.bind(docker)
    let looks = 0
    docker.look = () => (++looks < hangsAt ? look() : new Promise(() => {}))
    const turn = await say()
    await vi.waitFor(() => expect(looks).toBe(hangsAt), { timeout: 20_000 })
    await client.request('turn.stop', { id: turn.id })
    await ended(events)
    expect(endIn(events)).toEqual({ type: 'turn.stopped', by: 'user' })
    expect(noticesIn(events)).toEqual([])
    expect(docker.done).toEqual([])
    expect([runs(), told.length]).toEqual([1, 1])
  }
})

test('a service that goes away again during the fixes is not brought up a second time in the turn', async () => {
  const { docker, told, events, say, up } = await setup({
    write(turn) {
      if (turn === 1) return 'a bug'
      // The user closes Docker while the agent fixes the bug.
      docker.closes()
      rmSync(up)
      return 'right'
    },
  })
  await say()
  await ended(events)
  expect(told).toHaveLength(2)
  expect(checksIn(events)).toEqual(['lint passed', 'test needs', 'test failed', 'lint passed', 'test needs'])
  expect(docker.done).toEqual(['open', 'start shop-postgres'])
  expect(endIn(events)).toEqual({ type: 'turn.finished' })
})

/** The cache of another project, which Docker starts by itself and which has the port. */
const otherCache = () =>
  container('bakery-redis', { ports: [CACHE], folder: '/dev/bakery', compose: { project: 'bakery', service: 'redis' } })

test('of two checks the one whose service is there runs again, also when that of the other one cannot be had', async () => {
  const { docker, told, events, say, runs } = await setup({ cache: true, write: () => 'right' })
  docker.containersNow.push(otherCache())
  docker.byItself = ['bakery-redis']
  await say()
  await ended(events)
  expect(docker.done).toEqual(['open', 'start shop-postgres'])
  expect(checksIn(events)).toEqual(['lint passed', 'test needs', 'e2e needs', 'test passed'])
  expect(runs()).toBe(2)
  expect(told).toHaveLength(1)
  // Only the other one counts as not tested, and the chat says what stands in its way.
  const said = noticesIn(events).at(-1)
  expect(said).toMatch(/^The check e2e needs a service of the project on port 56379, where nobody answers/)
  expect(said).toContain(
    'Port 56379 is taken by the container bakery-redis. That one is not of this project, so shop-redis was not started.',
  )
  expect(shownIn(events)).toEqual([
    'runs: Vecdo opens Docker Desktop',
    'ready: Vecdo opened Docker Desktop and started shop-postgres',
    'lacks: Port 56379 is taken by the container bakery-redis · e2e',
  ])
  expect(docker.of('bakery-redis').status).toBe('running')
})

test('a check that failed beside it because its own server did not start without the database runs again too', async () => {
  // Playwright shows nothing of what its server writes, as a log on its output is.
  const server = 'Error: Process from config.webServer was not able to start. Exit code: 1'
  const { docker, told, events, say } = await setup({ server, write: () => 'right' })
  await say()
  await ended(events)
  expect(docker.done).toEqual(['open', 'start shop-postgres'])
  expect(checksIn(events)).toEqual([
    'lint passed',
    'test needs',
    'e2e failed',
    'e2e needs',
    'test passed',
    'e2e passed',
  ])
  expect(told).toHaveLength(1)
  // Docker was opened for the one that names it.
  expect(noticesIn(events).join()).not.toContain('e2e')
})

test('where the database cannot be had, such a check is not tested either, and nobody changes the code for it', async () => {
  const { docker, told, events, say } = await setup({ server: true, write: () => 'right' })
  docker.app = 'none'
  await say()
  await ended(events)
  expect(told).toHaveLength(1)
  expect(checksIn(events)).toEqual(['lint passed', 'test needs', 'e2e failed', 'e2e needs'])
  expect(endIn(events)).toEqual({ type: 'turn.finished' })
  expect(noticesIn(events)).toEqual([
    'The check test needs a service of the project on port 55432, where nobody answers, and Docker is not installed; the check e2e needs what the check test lacks, as far as Vecdo can tell. Docker is not installed on this computer. Only you install it. That may be no failure of the code, so no agent changes it for this, and the work counts as not tested.',
  ])
  expect(shownIn(events)).toEqual(['lacks: Docker is not installed on this computer · test and e2e'])
  // It ran once, and what it printed stays with that.
  const own = events.map(({ event }) => event)
  const e2e = own.flatMap((event) => (event.type === 'check.finished' && event.name === 'e2e' ? [event] : []))
  expect(e2e.map(({ output, needs }) => [output.includes('ECONNREFUSED'), needs !== undefined])).toEqual([
    [true, false],
    [false, true],
  ])
  expect(e2e[1]?.seconds).toBe(0)
  expect(notesOf(own)).toContain('- e2e: not tested. It needs what the check test lacks, as far as Vecdo can tell.')
})

test('an agent that fixes another check meanwhile leaves such a one alone', async () => {
  const { docker, told, events, say } = await setup({
    server: true,
    write: (turn) => (turn === 1 ? 'untidy' : 'right'),
  })
  docker.app = 'none'
  await say()
  await ended(events)
  expect(told).toHaveLength(2)
  expect(told[1]?.text).toContain('code.txt is untidy')
  expect(told[1]?.text).not.toContain('ECONNREFUSED')
  expect(told[1]?.text).toContain('the check e2e needs what the check test lacks')
  expect(told[1]?.text).toContain('That may be no failure of your work: change no code for it.')
})

test('what a check lacks is said once in a turn, however often an agent fixes another one meanwhile', async () => {
  const { docker, told, events, say } = await setup({ write: (turn) => (turn < 3 ? 'untidy' : 'right') })
  docker.app = 'none'
  await say()
  await ended(events)
  expect(told).toHaveLength(3)
  const round = (lint: string) => [`lint ${lint}`, 'test needs']
  expect(checksIn(events)).toEqual([round('failed'), round('failed'), round('passed')].flat())
  expect(shownIn(events)).toEqual(['lacks: Docker is not installed on this computer · test'])
  // The agent hears it each time, because it works anew each time.
  for (const { text } of told.slice(1)) expect(text).toContain('Besides these, the check test needs')
})

test('each wait that the chat shows has its end there, also for a check that only may have lacked it before', async () => {
  const { client, docker, project, events, say } = await setup({
    write: (turn) => (turn === 1 ? 'untidy' : 'right'),
    asksDocker: true,
  })
  docker.readyAfterMs = Number.POSITIVE_INFINITY
  const daemon = 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock.'
  const fails = (name: string, says: string): Check => ({
    name,
    command: `"${process.execPath}" -e "console.error(${says}); process.exitCode = 1"`,
  })
  const isUntidy = "require('fs').readFileSync('code.txt', 'utf8').includes('untidy')"
  const e2e = fails('e2e', `${isUntidy} ? '${refused(3000)}' : '${daemon}'`)
  await client.request('checks.set', { projectId: project.id, checks: [LINT, fails('test', `'${daemon}'`), e2e] })
  await say()
  await ended(events)
  expect(shownIn(events)).toEqual([
    'runs: Vecdo opens Docker Desktop',
    'waits: Docker Desktop may wait for you',
    'lacks: Docker was not ready in Docker Desktop after 5 minutes · test and e2e',
    'runs: Vecdo waits for Docker Desktop',
    'lacks: Docker is not ready in Docker Desktop · test and e2e',
  ])
})

test('where only its guard keeps Docker closed for a check, what fails beside it fails by the code', async () => {
  // Docker runs, so nothing is missing that a server of the code would need.
  const { told, events, say, up } = await setup({
    ...{ says: 'permission denied while trying to connect to the Docker daemon socket at unix:///var/run/docker.sock' },
    server: true,
    write(turn) {
      if (turn === 2) writeFileSync(up, '')
      return 'right'
    },
  })
  await say()
  await ended(events)
  expect(checksIn(events)).toEqual([
    ...['lint passed', 'test needs', 'e2e failed'],
    ...['lint passed', 'test passed', 'e2e passed'], // after the fix
  ])
  expect(told).toHaveLength(2)
  expect(told[1]?.text).toContain(refused(3000))
  expect(told[1]?.text).toContain('the check test needs Docker itself, which stays closed for the checks of this task')
})

test('packages that could not be installed stay a failure when a check of another repository runs again', async () => {
  const where = { backend: '' }
  const { told, events, say, workspace, other } = await setup({
    backend: true,
    write(turn) {
      // Installing them says that it does not reach something here, like a registry.
      const preinstall = `node -e "console.error('${refused(4873)}'); process.exit(1)"`
      if (turn === 1) writeFileSync(join(where.backend, 'package.json'), JSON.stringify({ scripts: { preinstall } }))
      return `right ${turn}`
    },
  })
  where.backend = workspace.repositories[0]?.path ?? ''
  await say()
  await ended(events)
  const there = `in ${other?.name}`
  expect(checksIn(events)).toEqual([
    ...['lint passed', 'test needs', `install ${there} failed`, 'test passed'],
    ...['lint passed', 'test passed', `test ${there} passed`], // after the fix
  ])
  expect(told).toHaveLength(2)
  expect(told[1]?.text).toContain(refused(4873))
})

test('one that fails by the code beside it, and says nothing of a connection, does not run again for it', async () => {
  const { told, events, say } = await setup({ write: (turn) => (turn === 1 ? 'untidy' : 'right') })
  await say()
  await ended(events)
  expect(checksIn(events)).toEqual([
    ...['lint failed', 'test needs', 'test passed'],
    ...['lint passed', 'test passed'], // after the fix
  ])
  expect(told).toHaveLength(2)
})

test('two checks that need different services get both, with one opening of Docker', async () => {
  const { docker, told, events, say } = await setup({ cache: true, write: () => 'right' })
  await say()
  await ended(events)
  expect(docker.done).toEqual(['open', 'start shop-postgres', 'start shop-redis'])
  expect(checksIn(events)).toEqual(['lint passed', 'test needs', 'e2e needs', 'test passed', 'e2e passed'])
  expect(told).toHaveLength(1)
  const need = (check: string, port: number) =>
    `the check ${check} needs a service of the project on port ${port}, where nobody answers, and Docker is closed`
  const why = `${need('test', PORT)}; ${need('e2e', CACHE)}`
  expect(noticesIn(events)).toEqual([
    `Vecdo opens Docker Desktop, because ${why}. It waits 5 minutes at most.`,
    'Vecdo opened Docker Desktop and started shop-postgres and shop-redis.',
  ])
})

test('a check that finds only then what else it needs gets that too, and nobody changes the code for it', async () => {
  const { docker, told, events, say, runs } = await setup({ cache: 'after', asksDocker: true, write: () => 'right' })
  await say()
  await ended(events)
  // Docker itself first, then the database, and then the cache, which nobody started with it.
  expect(docker.done).toEqual(['open', 'start shop-postgres', 'start shop-redis'])
  expect(checksIn(events)).toEqual(['lint passed', 'test needs', 'test needs', 'test needs', 'test passed'])
  expect(runs()).toBe(4)
  expect(told).toHaveLength(1)
  expect(shownIn(events)).toEqual([
    ...['runs: Vecdo opens Docker Desktop', 'ready: Vecdo opened Docker Desktop'],
    ...['runs: Vecdo starts shop-postgres', 'ready: Vecdo started shop-postgres'],
    ...['runs: Vecdo starts shop-redis', 'ready: Vecdo started shop-redis'],
  ])
})

test('a check that ran while Docker was opened for another task only runs once more', async () => {
  const { docker, told, events, say, up, dockerUp } = await setup({ asksDocker: true, write: () => 'right' })
  const look = docker.look.bind(docker)
  docker.look = async () => {
    // It was closed when the check asked for it, and is there with its database when Vecdo looks why the check failed.
    if (docker.app === 'closed') {
      docker.opens()
      docker.now += 60_000
      for (const file of [up, dockerUp]) writeFileSync(file, '')
    }
    return look()
  }
  await say()
  await ended(events)
  expect(docker.done).toEqual([])
  expect(checksIn(events)).toEqual(['lint passed', 'test needs', 'test passed'])
  expect(noticesIn(events)).toEqual([])
  expect(told).toHaveLength(1)
})

test('a check that finds no Docker although it runs says so of the code, once it did twice', async () => {
  const { docker, told, events, say, up, dockerUp } = await setup({
    asksDocker: true,
    write(turn) {
      if (turn === 2) for (const file of [up, dockerUp]) writeFileSync(file, '')
      return 'right'
    },
  })
  docker.opens()
  docker.now += 60_000
  await say()
  await ended(events)
  expect(docker.done).toEqual([])
  expect(checksIn(events)).toEqual([
    ...['lint passed', 'test needs', 'test failed'],
    ...['lint passed', 'test passed'], // after the fix
  ])
  expect(told).toHaveLength(2)
  expect(told[1]?.text).toContain('Cannot connect to the Docker daemon')
})

test('a database that Docker starts by itself a moment after it is ready is no failure of the code', async () => {
  const { docker, told, events, say, up } = await setup({ asksDocker: true, write: () => 'right' })
  docker.byItself = ['shop-postgres']
  // It answers just when Vecdo looks for it, after the check has said that it does not.
  const answers = docker.answers.bind(docker)
  docker.answers = async (port) => {
    const is = await answers(port)
    if (is) writeFileSync(up, '')
    return is
  }
  await say()
  await ended(events)
  expect(docker.done).toEqual(['open'])
  expect(checksIn(events)).toEqual(['lint passed', 'test needs', 'test needs', 'test passed'])
  expect(told).toHaveLength(1)
})

test('what a check found out later and could not have is told with what stood in the way, also after another service came', async () => {
  const { docker, told, events, say, runs } = await setup({ cache: 'after', write: () => 'right' })
  docker.of('shop-redis').rights = 'a privileged container'
  await say()
  await ended(events)
  expect(docker.done).toEqual(['open', 'start shop-postgres'])
  expect(checksIn(events)).toEqual(['lint passed', 'test needs', 'test needs'])
  expect(runs()).toBe(2)
  expect(told).toHaveLength(1)
  expect(noticesIn(events).at(-1)).toBe(
    'The check test needs shop-redis on port 56379, where nobody answers. Only you start shop-redis. Vecdo does not, because it is a privileged container. That is no failure of the code, so no agent changes it for this, and the work counts as not tested.',
  )
})

test('a check whose service could not be had is no failure of the code when that comes a moment after it failed', async () => {
  const { docker, told, events, say, cacheUp } = await setup({
    cache: true,
    write(turn) {
      if (turn === 1) return 'untidy'
      // While the agent tidies up, the user ends the other cache and starts the one of the project.
      docker.of('bakery-redis').status = 'exited'
      docker.of('shop-redis').status = 'running'
      return 'right'
    },
  })
  docker.containersNow.push(otherCache())
  docker.byItself = ['bakery-redis']
  // It answers just when Vecdo looks for it, after the check has said that it does not.
  const answers = docker.answers.bind(docker)
  docker.answers = async (port) => {
    const is = await answers(port)
    if (is && port === CACHE && docker.of('shop-redis').status === 'running') writeFileSync(cacheUp, '')
    return is
  }
  await say()
  await ended(events)
  expect(checksIn(events)).toEqual([
    ...['lint failed', 'test needs', 'e2e needs', 'test passed'],
    ...['lint passed', 'test passed', 'e2e needs', 'e2e passed'],
  ])
  expect(told).toHaveLength(2)
})

/** A check that failed, by what it lacks. */
const check = (lack: Partial<Lack> | null): FailedCheck => ({
  ...{ name: 'test', command: 'x', ok: false, seconds: 1, output: '' },
  lack: lack && { text: '', ports: [], helps: true, back: false, ...lack },
})

test('a port that one check names is waited for, also when another one only may need it', () => {
  const [names, may] = [{ ports: [PORT] }, { ports: [PORT, CACHE], guessed: true as const }].map(check)
  const both = needOf([names, may] as FailedCheck[])
  expect(both).toMatchObject({ ports: [PORT, CACHE], guessed: [CACHE], onlyDocker: false })
  expect(needOf([may] as FailedCheck[])).toMatchObject({ ports: [PORT, CACHE], guessed: [PORT, CACHE] })
  expect(needOf([check({})])).toMatchObject({ ports: null, guessed: [], onlyDocker: true })
})

test('what fails beside checks may lack what they do, but not what only their guard keeps from them', () => {
  const named = (name: string, lack: Partial<Lack>) => ({ ...check(lack), name })
  const [db, docker] = [named('test', { ports: [PORT], helps: false }), named('images', {})]
  const closed = named('build', { helps: false })
  expect([[db], [docker], [closed], [closed, db, docker], []].map((all) => lackBeside(all)?.text)).toEqual([
    'what the check test lacks, as far as Vecdo can tell',
    'what the check images lacks, as far as Vecdo can tell',
    undefined,
    'what the checks test and images lack, as far as Vecdo can tell',
    undefined,
  ])
  // Vecdo brings nothing up for that alone.
  expect(lackBeside([db])).toMatchObject({ ports: [], helps: false, back: false, guessed: true })
})

test('each check is judged by its own service, and one that needs only Docker by Docker', () => {
  const [db, both, onlyDocker] = [{ ports: [PORT] }, { ports: [PORT, CACHE] }, {}].map(check)
  // Docker was not opened, it is ready without a service, and with one of two.
  const up = [null, [], [PORT], [PORT, CACHE]]
  expect(up.map((ports) => isSupplied(db as FailedCheck, ports))).toEqual([false, false, true, true])
  expect(up.map((ports) => isSupplied(both as FailedCheck, ports))).toEqual([false, false, false, true])
  expect(up.map((ports) => isSupplied(onlyDocker as FailedCheck, ports))).toEqual([false, true, true, true])
  // One that no Docker brings back, one that is back by itself, and one that the code fails.
  expect(isSupplied(check({ ports: [PORT], helps: false }), [PORT])).toBe(false)
  // One that did not say what it could not reach runs again with what is there.
  const guessed = check({ ports: [PORT, CACHE], guessed: true })
  expect(up.map((ports) => isSupplied(guessed, ports))).toEqual([false, true, true, true])
  expect(isSupplied(check({ ports: [PORT], back: true }), null)).toBe(true)
  expect(isSupplied(check(null), [PORT])).toBe(false)
})
