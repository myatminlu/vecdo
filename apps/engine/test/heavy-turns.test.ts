import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Chat } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter } from '../src/adapter.ts'
import { ClaudeAdapter } from '../src/adapters/claude.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { addAccount, collect, connect, memorySecrets, newChat, temporaryFolder } from './helpers.ts'
import { quiet, Run } from './played.ts'

// The tests and builds that agents run themselves wait for their turn with the checks of the engine, as the owner asked
// on 2027-01-01. The agents are pretended and run nothing: a test says what each does, as its CLI would.

const PATIENTLY = { timeout: 20_000 }

/** An engine with room for one heavy command or check at once, and agents that do what the test says. */
async function setup({ settings = {} }: { settings?: object } = {}) {
  const runs: Run[] = []
  const adapter: AgentAdapter = {
    ...echoAdapter({ delayMs: 0 }),
    run: (input) => {
      const run = new Run(input)
      runs.push(run)
      return { stop: () => run.play(null), events: run.events() }
    },
  }
  const folder = temporaryFolder()
  const data = join(folder, 'data')
  const echo = echoAdapter({ delayMs: 0 })
  const guard = (command: string[]) => command
  // The one of Claude as it is, with a stand-in for its CLI.
  const claude = new ClaudeAdapter({
    ...{ guard, historyDir: join(data, 'history'), linkDir: join(data, 'links'), checkDir: join(data, 'cli') },
    tmpDir: join(data, 'claude-tmp'),
    command: [process.execPath, fileURLToPath(new URL('fakes/claude.mjs', import.meta.url))],
  })
  const open = () =>
    startEngine(
      data,
      { echo, claude, codex: adapter, antigravity: echo },
      {
        ...{ secrets: memorySecrets(), guard, retryWait: () => 1 },
        ...{ checkQueue: { places: 1, lookMs: 20 }, startLine: { gapMs: 0, lookMs: 20 }, pauseGraceMs: 60_000 },
        botPlaces: { givesUpMs: 50, lookMs: 20 },
      },
    )
  let engine = await open()
  onTestFinished(() => engine.close())
  let client = await connect(engine)
  const accountId = await addAccount(client, 'codex')
  await client.request('settings.set', { review: false, ...settings })
  const chats: Record<string, string> = {}
  const now = async (name: string): Promise<Chat> => {
    const found = (await client.request('chat.list', {})).find(({ id }) => id === chats[name])
    if (!found) throw new Error(`No chat ${name}`)
    return found
  }
  /** The user starts a task with this name. */
  const starts = async (name: string, text: string, as = accountId) => {
    const { project, chat, workspace } = await newChat(client)
    chats[name] = chat.id
    await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId: as, model: 'any', text })
    return { chatId: chat.id, projectId: project.id, path: workspace.path }
  }
  return {
    ...{ runs, now, client: () => client },
    /** The same with the CLI of Claude. */
    startsClaude: async (name: string, text: string) => {
      const home = join(folder, 'claude-home')
      mkdirSync(home)
      return starts(name, text, await addAccount(client, 'claude', 'Claude', home))
    },
    /** The user starts a task with this name. Gives the run of its agent once it has begun, and its folder. */
    begins: async (name: string) => {
      const before = runs.length
      const made = await starts(name, `Work on ${name}`)
      const run = await vi.waitFor(() => {
        const found = runs[before]
        if (!found) throw new Error('Its agent has not begun')
        return found
      }, PATIENTLY)
      return { ...made, run, events: await collect(client, made.chatId) }
    },
    until: (name: string, check: (chat: Chat) => void) => vi.waitFor(async () => check(await now(name)), PATIENTLY),
    turnOf: async (name: string) => (await now(name)).lastTurn?.id ?? '',
    restart: async () => {
      await engine.close()
      engine = await open()
      client = await connect(engine)
    },
  }
}

test('the tests of two agents run one after the other, and the chat says what waits', async () => {
  const { begins, now, until } = await setup()
  const [a, b] = [await begins('a'), await begins('b')]
  const first = a.run.command('pnpm exec vitest run')
  await first.runs()
  const second = b.run.command('npx tsc --noEmit')
  await until('b', ({ held }) => expect(held).toMatchObject({ what: 'tsc', waitsFor: 'turn' }))
  await quiet()
  expect(second.is.now).toBe('asks')
  // What uses little of the computer never waits, also of an agent whose tests do.
  await b.run.command('git status').runs()
  expect((await now('a')).held).toBeUndefined()
  first.ends(false)
  await second.runs()
  expect((await now('b')).held).toBeUndefined()
  second.ends()
  await a.run.command('pnpm exec vitest run').runs()
  a.run.ends()
  await until('a', ({ status }) => expect(status).toBe('finished'))
  // Its agent forgot the end of it: the end of its run is one too.
  await b.run.command('pytest').runs()
})

test('what goes on in the background keeps its place until it ends, and the agent goes on beside it', async () => {
  const { begins, until } = await setup()
  const [a, b] = [await begins('a'), await begins('b')]
  const first = a.run.command('pnpm exec vitest run')
  await first.runs()
  first.goesOn('job-1')
  const second = b.run.command('pytest')
  await until('b', ({ held }) => expect(held).toBeDefined())
  await a.run.command('git log').runs()
  // It has answered, and only waits for its tests.
  a.run.rests('job-1')
  await until('a', ({ rests }) => expect(rests?.jobs).toBe(1))
  await quiet()
  expect(second.is.now).toBe('asks')
  a.run.rests()
  await second.runs()
})

test('an agent that asked something and works on without the answer runs its commands, however long that takes', async () => {
  const { begins, until, now } = await setup()
  const { run } = await begins('a')
  const first = run.command('git status')
  await first.runs()
  run.asks('Which currency?', 'USD', 'EUR')
  await until('a', ({ status }) => expect(status).toBe('waiting'))
  first.ends()
  await quiet()
  await run.command('git log').runs()
  expect(await now('a')).toMatchObject({ status: 'waiting' })
  expect((await now('a')).held).toBeUndefined()
})

test('claude: what its agent leaves in the background has its place until its CLI says that it has ended', async () => {
  const { startsClaude, begins, until, now } = await setup()
  const ended = join(temporaryFolder(), 'ended')
  await startsClaude('a', `behind ${ended} pnpm exec vitest run`)
  // Its step has its result and its agent has answered: only the tests still run.
  await until('a', ({ rests }) => expect(rests?.jobs).toBe(1))
  const b = await begins('b')
  const second = b.run.command('pytest')
  await until('b', ({ held }) => expect(held).toMatchObject({ what: 'pytest' }))
  await quiet()
  expect(second.is.now).toBe('asks')
  expect((await now('a')).status).toBe('running')
  writeFileSync(ended, '')
  await second.runs()
  await until('a', ({ status }) => expect(status).toBe('finished'))
})

test('a stop and a pause end the wait at once, and nothing of it is left in the way of others', async () => {
  const { begins, until, turnOf, client, runs, now } = await setup()
  const [a, b, c, d] = [await begins('a'), await begins('b'), await begins('c'), await begins('d')]
  const first = a.run.command('pnpm exec vitest run')
  await first.runs()
  const stopped = b.run.command('pytest')
  const paused = c.run.command('cargo build')
  const last = d.run.command('jest')
  for (const name of ['b', 'c', 'd']) await until(name, ({ held }) => expect(held).toBeDefined())
  await client().request('turn.stop', { id: await turnOf('b') })
  expect(stopped.is.now).toBe('over')
  expect(await now('b')).toMatchObject({ status: 'stopped' })
  expect((await now('b')).held).toBeUndefined()
  // A command that waits has not run, so the pause need not wait for it.
  await client().request('pause.start', { id: randomUUID(), chatIds: [c.chatId] })
  await until('c', ({ status }) => expect(status).toBe('paused'))
  expect(paused.is.now).toBe('over')
  expect(last.is.now).toBe('asks')
  // The stop of the one that runs frees its place.
  await client().request('turn.stop', { id: await turnOf('a') })
  await last.runs()
  // What was paused goes on in a run of its own, and waits for its turn like any other.
  const before = runs.length
  await client().request('pause.resume', { id: randomUUID(), chatIds: [c.chatId] })
  await vi.waitFor(() => expect(runs).toHaveLength(before + 1), PATIENTLY)
  const again = runs[before]?.command('cargo build')
  await until('c', ({ held }) => expect(held).toMatchObject({ what: 'cargo' }))
  last.ends()
  await again?.runs()
})

test('a command that its CLI takes back while it waits runs no more, and is in the way of nobody', async () => {
  const { begins, until, now } = await setup()
  const [a, b, c] = [await begins('a'), await begins('b'), await begins('c')]
  const first = a.run.command('pnpm exec vitest run')
  await first.runs()
  const taken = b.run.command('pytest')
  await until('b', ({ held }) => expect(held).toBeDefined())
  const last = c.run.command('jest')
  await until('c', ({ held }) => expect(held).toBeDefined())
  // An agent of its own wanted it, and was stopped: its CLI says the end of a step that never ran.
  taken.ends(false)
  await vi.waitFor(() => expect(taken.is.now).toBe('over'), PATIENTLY)
  expect((await now('b')).held).toBeUndefined()
  first.ends()
  await last.runs()
  last.ends()
  await b.run.command('pytest').runs()
})

test('an agent whose run breaks gives its places back, and the run after it asks anew', async () => {
  const { begins, runs } = await setup()
  const [a, b] = [await begins('a'), await begins('b')]
  await a.run.command('pnpm exec vitest run').runs()
  const second = b.run.command('pytest')
  await quiet()
  expect(second.is.now).toBe('asks')
  const before = runs.length
  a.run.play({ type: 'turn.failed', reason: 'crashed', message: 'It lost its connection' }, null)
  await second.runs()
  await vi.waitFor(() => expect(runs.length).toBeGreaterThan(before), PATIENTLY)
  const again = runs[before]?.command('pnpm exec vitest run')
  await quiet()
  expect(again?.is.now).toBe('asks')
  second.ends()
  await again?.runs()
})

test('the checks of the engine and the commands of agents have the same places', async () => {
  const { begins, until, client } = await setup()
  const a = await begins('a')
  const first = a.run.command('pnpm exec vitest run')
  await first.runs()
  const b = await begins('b')
  const command = process.platform === 'win32' ? 'cmd /c exit 0' : 'true'
  await client().request('checks.set', { projectId: b.projectId, checks: [{ name: 'Check', command }] })
  writeFileSync(join(b.path, 'new.txt'), 'new')
  b.run.ends()
  const types = () => b.events.map(({ event }) => event.type)
  await vi.waitFor(() => expect(types()).toContain('check.waiting'), PATIENTLY)
  // No other task is being checked, so nobody is told of a turn: this computer is busy with what an agent runs.
  expect(b.events.find(({ event }) => event.type === 'check.waiting')?.event).toMatchObject({
    ...{ waitsFor: 'computer', running: 0 },
  })
  await quiet()
  expect(types()).not.toContain('check.started')
  first.ends()
  await until('b', ({ status }) => expect(status).toBe('finished'))
  expect(types()).toContain('check.finished')
})

test('a reviewer never waits for its turn, because it has a time in which it has to answer', async () => {
  const { begins, runs } = await setup({ settings: { review: true } })
  const a = await begins('a')
  await a.run.command('pnpm exec vitest run').runs()
  const b = await begins('b')
  writeFileSync(join(b.path, 'new.txt'), 'new')
  const before = runs.length
  b.run.ends()
  await vi.waitFor(() => expect(runs.length).toBeGreaterThan(before), PATIENTLY)
  const reviewer = runs[before]
  expect(reviewer?.input.readOnly).toBe(true)
  await reviewer?.command('npx tsc --noEmit').runs()
  reviewer?.ends('VERDICT: OK')
})

test('after a restart nothing waits that waited before, and what goes on asks anew', async () => {
  const { begins, until, restart, runs, now } = await setup()
  const [a, b] = [await begins('a'), await begins('b')]
  await a.run.command('pnpm exec vitest run').runs()
  b.run.command('pytest')
  await until('b', ({ held }) => expect(held).toBeDefined())
  const before = runs.length
  await restart()
  expect((await now('b')).held).toBeUndefined()
  // Both go on by themselves, each in a new run, and one of them has the place now.
  await vi.waitFor(() => expect(runs).toHaveLength(before + 2), PATIENTLY)
  const [one, other] = runs.slice(before).map((run) => run.command('pytest'))
  await one?.runs()
  await quiet()
  expect(other?.is.now).toBe('asks')
  one?.ends()
  await other?.runs()
})
