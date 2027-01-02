import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { connect as connectTo, type Socket } from 'node:net'
import { join } from 'node:path'
import { type ChatEvent, PERMISSION } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { cleanEnv, envOf } from '../src/agent-process.ts'
import { type ComputerEyes, computerEyes, type Running } from '../src/computer-look.ts'
import { startEngine } from '../src/engine.ts'
import type { LeftTimes } from '../src/left-behind.ts'
import { said } from '../src/local-look.ts'
import { isWindows, systemProgram } from '../src/platform.ts'
import { spawn } from '../src/processes.ts'
import { type MarkEyes, markEyes, marksOf, TASK_MARK } from '../src/program-marks.ts'
import { addAccount, collect, connect, ended, isAlive, memorySecrets, newChat, temporaryFolder } from './helpers.ts'
import { pretendEyes, program } from './pretend-computer.ts'

// That an engine really stops what the agents and the checks of its tasks left running, with programs that these tests
// start themselves. Whatever else runs on this computer gets no signal: `signal` of these eyes refuses it, and the test
// fails. When something is stopped and when not is in left-behind.test.ts.

/** Nothing is left on Windows, where each program of an agent is in the job of its CLI (processes.test.ts). */
const onUnix = test.skipIf(isWindows)
/**
 * Where macOS does not say that somebody was there a moment ago, as with a node that no one signed, like that of Homebrew,
 * an engine stops nothing by its clock. That of the CI is signed, so there these run whatever it says.
 */
const byClock = test.skipIf(isWindows || (!process.env.CI && (await markEyes()?.ended()) === null))

/** A server that says where it listens in a file, like a dev server that an agent starts with nohup. */
const SERVER = `require('node:http').createServer((_, answer) => answer.end('hello'))
  .listen(0, '127.0.0.1', function () { require('node:fs').writeFileSync('server', process.pid + ' ' + this.address().port) })`
const NOHUP = 'nohup "$NODE" server.cjs > /dev/null 2>&1 &'

interface Server {
  id: number
  port: number
}
/** Waits for the server that somebody started in this folder. */
async function serverIn(folder: string, own: Set<number>): Promise<Server> {
  const file = join(folder, 'server')
  const [id = 0, port = 0] = await vi.waitFor(
    () => {
      const words = readFileSync(file, 'utf8').split(' ').map(Number)
      expect(words).toHaveLength(2)
      return words
    },
    { timeout: 20_000 },
  )
  own.add(id)
  return { id, port }
}

/** What has the mark of this data folder only a test can have started, so none of it stays, whatever becomes of the test. */
function endsAll(dataDir: string): void {
  const marks = marksOf(dataDir)
  onTestFinished(async () => {
    for (const [id, { mark }] of (await markEyes()?.marks()) ?? [])
      if (marks.chatOf(mark) !== null) process.kill(id, 'SIGKILL')
  })
}

/** As macOS refuses `ps` in a sandbox, like that of a task: outside of one, as in the CI, all of it is the real thing. */
const mayAskPs = async () =>
  process.platform !== 'darwin' ||
  said(systemProgram('ps'), ['-p', String(process.pid)]).then(
    () => true,
    () => false,
  )

const TIMES = {
  ...{ firstMs: 200, everyMs: 400, watchMs: 100, restMs: 1_500, quickMs: 1_000, unreadMs: 0 },
  ...{ soonMs: 1_000, politeMs: 3_000, endsMs: 5_000, emulatorMs: 5_000 },
}

/**
 * An engine whose agent does what `acts` does in the folder of its task, and what it was told. The echo agent then does
 * what comes back, or nothing more.
 */
async function setup(
  acts: (input: TurnInput) => unknown,
  { folder = temporaryFolder(), own = new Set<number>(), times = {} as Partial<LeftTimes> } = {},
) {
  const told: TurnInput[] = []
  const echo = echoAdapter({ delayMs: 1 })
  const agent: AgentAdapter = {
    ...echo,
    run(input) {
      // The reviewer of what it changed runs too, and is told the same words.
      if (!input.readOnly) told.push(input)
      const text = input.readOnly ? null : acts(input)
      return echo.run({ ...input, text: typeof text === 'string' ? text : 'Done' })
    },
  }
  const real = markEyes()
  if (!real) throw new Error('This system has eyes')
  const refused: number[] = []
  const eyes: MarkEyes = {
    ...real,
    // The simulators of whoever runs this test are not looked for here.
    simulators: async () => [],
    shutDown: async () => void refused.push(0),
    signal(id, signal) {
      if (!own.has(id)) return void refused.push(id)
      real.signal(id, signal)
    },
  }
  // Where `ps` says nothing, those that this test started stand for all programs: the rest is the real thing there too.
  const mine = async (): ReturnType<ComputerEyes['programs']> => {
    const marks = await real.marks()
    const all = [...own, process.pid].flatMap((id): Running[] => {
      const is = marks?.get(id)
      const folderOf = id === process.pid ? folder : (places.get(id) ?? null)
      return is ? [program(id, 1, process.execPath, { started: is.started, folder: folderOf })] : []
    })
    return { at: Date.now(), all: [program(1, 0, '/sbin/launchd', { own: false }), ...all], placed: true }
  }
  const places = new Map<number, string>()
  const programs = (await mayAskPs()) ? computerEyes().programs : mine
  const dataDir = join(folder, 'data')
  const engine = await startEngine(
    dataDir,
    { echo: agent, claude: agent, codex: agent, antigravity: agent },
    {
      ...{ secrets: memorySecrets(), guard: (command: string[]) => command },
      computer: pretendEyes({ programs }),
      leftBehind: { eyes, times: { ...TIMES, ...times } },
      quit: (forGood) => void close({ forGood }),
    },
  )
  endsAll(dataDir)
  let closing: Promise<void> | null = null
  const close = (how?: { forGood: boolean }) => (closing ??= engine.close(how))
  onTestFinished(async () => {
    await close()
    expect(refused, 'nothing else may end').toEqual([])
  })
  const client = await connect({ ...engine, dataDir })
  /** Where a server works, for the eyes that cannot ask `ps`. */
  const server = async (at: string) => {
    const one = await serverIn(at, own)
    places.set(one.id, at)
    return one
  }
  const notices = (events: ChatEvent[]) =>
    events.flatMap(({ event }) => (event.type === 'notice' && event.programs ? [event] : []))
  return { ...{ folder, dataDir, own, places, told, engine, client, close, server, notices, refused } }
}

/** Starts a server as an agent does with nohup: its shell ends, and nothing leads back to the agent any more. */
function leavesServer({ cwd, marks, readOnly }: TurnInput, more: Record<string, string> = {}): void {
  writeFileSync(join(cwd, 'server.cjs'), SERVER)
  const env = cleanEnv({ ...envOf({ readOnly, marks: marks ?? {} }), NODE: process.execPath, ...more })
  // In a session of its own, like each command of Claude Code.
  spawn('/bin/sh', ['-c', NOHUP], { cwd, env, detached: true, stdio: 'ignore' }).unref()
}

async function chatOf(client: Awaited<ReturnType<typeof setup>>['client']) {
  const accountId = await addAccount(client, 'echo')
  const made = await newChat(client)
  const events = await collect(client, made.chat.id)
  let turns = 0
  const say = async (text: string) => {
    await client.request('turn.start', { id: randomUUID(), chatId: made.chat.id, accountId, model: 'echo', text })
    await ended(events, ++turns)
  }
  return { ...made, accountId, events, say }
}

/**
 * Somebody who is connected. They end it with `resetAndDestroy`, as the system else says for half a minute that somebody
 * was there a moment ago, and then the engine waits with right.
 */
const visit = (port: number) =>
  new Promise<Socket>((resolve, reject) => {
    const socket = connectTo(port, '127.0.0.1')
    socket.on('connect', () => resolve(socket)).on('error', reject)
    onTestFinished(() => void socket.destroy())
  })
/** The decision that waits for the user. */
const asked = (client: Awaited<ReturnType<typeof setup>>['client']) =>
  vi.waitFor(
    async () => {
      const [one] = await client.request('decision.list', { status: 'waiting' })
      if (!one) throw new Error('Nothing is asked yet')
      return one.id
    },
    { timeout: 20_000 },
  )
const isUp = (port: number) =>
  visit(port).then(
    (socket) => Boolean(socket.resetAndDestroy()),
    () => false,
  )
const GONE = { timeout: 40_000, interval: 100 }
/** So long that nothing in a test is stopped because it rested. */
const NEVER = { times: { restMs: 3_600_000, quickMs: 3_600_000 } }

byClock(
  'a server that an agent left with nohup is stopped, and its chat and its agent hear of it',
  async () => {
    const { client, told, server, notices, places, own } = await setup((input) => {
      if (told.length === 1) leavesServer(input)
    })
    const { say, events, workspace } = await chatOf(client)
    await say('Start it')
    const { id, port } = await server(workspace.path)
    expect(await isUp(port)).toBe(true)
    // The user runs one of their own, in a folder of theirs.
    const mine = temporaryFolder()
    writeFileSync(join(mine, 'server.cjs'), SERVER)
    const theirs = spawn(process.execPath, ['server.cjs'], { cwd: mine, detached: true, stdio: 'ignore' })
    onTestFinished(() => void theirs.kill('SIGKILL'))
    const user = await serverIn(mine, new Set())
    places.set(user.id, mine)

    await vi.waitFor(() => expect(isAlive(id)).toBe(false), GONE)
    const [notice] = await vi.waitFor(() => {
      const all = notices(events)
      expect(all).toHaveLength(1)
      return all
    }, GONE)
    expect(notice?.text).toMatch(
      /^Vecdo stopped what this task had left running, because nobody had used it for 1 minute: node on port \d+\. Write here when you need it again, and its agent starts it\.$/,
    )
    expect(notice?.programs).toEqual([{ name: 'node', ports: [port], ended: true }])
    const { passed } = await client.request('passed.list', {})
    expect(passed).toMatchObject([{ by: 'left', title: `Stop node on port ${port}?` }])
    // Theirs answers as before, and this Vecdo never thought of ending it.
    expect(await isUp(user.port)).toBe(true)
    expect(own.has(user.id)).toBe(false)

    await say('Go on')
    expect(told.at(-1)?.text).toContain(
      `Vecdo has stopped what you had left running, because nobody used it any more: node on port ${port}.`,
    )
    // Once: what it has heard is not said again.
    await say('And now')
    expect(told.at(-1)?.text).not.toContain('left running')
  },
  90_000,
)

byClock(
  'a server of a task is still there for the next engine, which stops it',
  async () => {
    const first = await setup((input) => leavesServer(input), NEVER)
    const { workspace, say, chat } = await chatOf(first.client)
    await say('Start it')
    const { id } = await first.server(workspace.path)
    // As before an update, when the app asks for the end, and as when it crashes: what runs by itself stays.
    await first.client.request('engine.quit', {})
    await first.client.closed
    await first.close()
    expect(isAlive(id)).toBe(true)

    const { folder, own } = first
    const next = await setup(() => {}, { folder, own })
    next.places.set(id, workspace.path)
    await vi.waitFor(() => expect(isAlive(id)).toBe(false), GONE)
    const events = await collect(next.client, chat.id)
    await vi.waitFor(() => expect(next.notices(events)).toHaveLength(1), GONE)
  },
  90_000,
)

byClock(
  'what a check left is stopped too, and what somebody uses is not',
  async () => {
    const { client, server } = await setup(({ cwd }) => writeFileSync(join(cwd, 'server.cjs'), SERVER))
    const { workspace, project, say } = await chatOf(client)
    // In a session of its own, or it would end with the check (checks.test.ts).
    const leaves = `"${process.execPath}" -e 'require("node:child_process").spawn(process.execPath, ["server.cjs"], { detached: true, stdio: "ignore" }).unref()'`
    await client.request('checks.set', { projectId: project.id, checks: [{ name: 'test', command: leaves }] })
    await say('Write it')
    const { id, port } = await server(workspace.path)
    const visitor = await visit(port)
    await new Promise((resolve) => setTimeout(resolve, 2 * TIMES.restMs))
    expect(isAlive(id)).toBe(true)
    visitor.resetAndDestroy()
    await vi.waitFor(() => expect(isAlive(id)).toBe(false), GONE)
  },
  90_000,
)

byClock(
  'a page in the browser of the app keeps a server only while its chat is on the screen',
  async () => {
    const { client, server, engine } = await setup((input) => leavesServer(input))
    const { workspace, chat, say } = await chatOf(client)
    await say('Start it')
    const { id, port } = await server(workspace.path)
    // All pages of the app go through one program, which is also connected to the engine.
    const ports = [Number(new URL(engine.url).port), port]
    const pages = `for (const port of ${JSON.stringify(ports)}) require('node:net').connect(port, '127.0.0.1').on('error', () => {})`
    const app = spawn(process.execPath, ['-e', `${pages}; setInterval(() => {}, 1_000)`], { stdio: 'ignore' })
    onTestFinished(() => void app.kill('SIGKILL'))
    await new Promise((resolve) => setTimeout(resolve, 2 * TIMES.restMs))
    expect(isAlive(id)).toBe(true)
    await client.unwatch(chat.id)
    await vi.waitFor(() => expect(isAlive(id)).toBe(false), GONE)
  },
  90_000,
)

onUnix(
  'before the folder of a task is archived, what works in it ends',
  async () => {
    const { client, server, notices } = await setup((input) => leavesServer(input), NEVER)
    const { workspace, events, say } = await chatOf(client)
    await say('Start it')
    const { id, port } = await server(workspace.path)
    await client.request('workspace.archive', { id: workspace.id, losing: null })
    // At once, and before its folder goes.
    expect(isAlive(id)).toBe(false)
    expect(existsSync(workspace.path)).toBe(false)
    expect(notices(events)).toEqual([])
    const { passed } = await client.request('passed.list', {})
    expect(passed).toMatchObject([{ by: 'left', title: `Stop node on port ${port}?` }])
    expect(passed[0]?.detail).toBe('Because the folders of the task go.')
  },
  90_000,
)

onUnix(
  'before the folder of a task is deleted too, and what it left elsewhere ends later, once nobody uses it',
  async () => {
    const elsewhere = temporaryFolder()
    const { client, server } = await setup(
      (input) => {
        leavesServer(input)
        leavesServer({ ...input, cwd: elsewhere })
      },
      // Not by the clock where macOS says nothing of connections, so that one is looked at only where it does.
      { times: { restMs: 3_600_000 } },
    )
    const { workspace, say } = await chatOf(client)
    await say('Start them')
    const [inIt, other] = [await server(workspace.path), await server(elsewhere)]
    await client.request('workspace.delete', { id: workspace.id })
    expect(isAlive(inIt.id)).toBe(false)
    expect(existsSync(workspace.path)).toBe(false)
    expect(isAlive(other.id)).toBe(true)
    if ((await markEyes()?.ended()) === null) return
    await vi.waitFor(() => expect(isAlive(other.id)).toBe(false), GONE)
  },
  90_000,
)

onUnix(
  '`vecdo quit` ends what nobody uses, and never what its agent was told to keep',
  async () => {
    const made = await setup(
      (input) => leavesServer(input, input.text.includes('keep') ? { VECDO_KEEP: '1' } : {}),
      NEVER,
    )
    const { client, server, own, close } = made
    const one = await chatOf(client)
    const other = await newChat(client)
    const events = await collect(client, other.chat.id)
    await one.say('Start it')
    const { id } = await server(one.workspace.path)
    const { accountId } = one
    const text = 'Start it and keep it'
    await client.request('turn.start', { id: randomUUID(), chatId: other.chat.id, accountId, model: 'echo', text })
    await ended(events)
    const kept = await server(other.workspace.path)
    expect(own.size).toBe(2)
    // As `vecdo quit` asks for it, and the app never.
    await client.request('engine.quit', { forGood: true })
    await client.closed
    await close()
    expect([isAlive(id), isAlive(kept.id)]).toEqual([false, true])
  },
  90_000,
)

onUnix(
  'the agents of a project get the mark of their chat, also outside the guard, and nobody in This computer does',
  async () => {
    const { client, dataDir, told } = await setup(({ text }) => text)
    const { say, chat, workspace, accountId } = await chatOf(client)
    const command = 'printf %s "$VECDO_TASK" > mark'
    // Nobody is asked about a command that was not tried in the guard before.
    await say(`run ${command} — fails: Operation not permitted`)
    const marks = marksOf(dataDir).of(chat.id)
    expect(told.at(-1)?.marks).toEqual(marks)
    expect(envOf({ readOnly: false, marks })).toMatchObject(marks)
    const runs = say(`tool run_outside_guard ${JSON.stringify({ command, why: 'It has to see its mark' })}`)
    await client.request('decision.answer', { id: await asked(client), answer: PERMISSION.once })
    await runs
    expect(readFileSync(join(workspace.path, 'mark'), 'utf8')).toBe(marks[TASK_MARK])

    const computer = await client.request('project.computer', { id: randomUUID() })
    const place = { id: randomUUID(), projectId: computer.id, name: 'Clean up' }
    const { id: workspaceId } = await client.request('workspace.create', place)
    const here = await client.request('chat.create', { id: randomUUID(), workspaceId, title: 'Clean up' })
    const events = await collect(client, here.id)
    await client.request('turn.start', { id: randomUUID(), chatId: here.id, accountId, model: 'echo', text: 'Hello' })
    await ended(events)
    expect(told.at(-1)?.marks).toEqual({})
  },
  90_000,
)
