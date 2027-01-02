import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type ChatEvent, EngineInfo, PERMISSION } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import {
  addAccount,
  collect,
  connect as connectTo,
  ended,
  isAlive,
  newChat,
  notOnWindowsYet,
  temporaryFolder,
  timeLeft,
} from './helpers.ts'

const MAIN = fileURLToPath(new URL('../src/main.ts', import.meta.url))

const left = timeLeft()

/** Starts the engine the way a user does, as its own process. */
function launch(dataDir: string, more: NodeJS.ProcessEnv = {}) {
  const child = spawn(process.execPath, [MAIN], {
    env: { ...process.env, VECDO_HOME: dataDir, ...more },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  onTestFinished(() => void child.kill('SIGKILL'))
  let output = ''
  child.stdout.on('data', (data) => (output += data))
  child.stderr.on('data', (data) => (output += data))
  return { child, output: () => output }
}

async function connect(dataDir: string, child: ChildProcess) {
  const info = await vi.waitFor(
    () => {
      const found = EngineInfo.parse(JSON.parse(readFileSync(join(dataDir, 'engine.json'), 'utf8')))
      expect(found.pid).toBe(child.pid)
      return found
    },
    { timeout: left() },
  )
  return connectTo({ ...info, dataDir })
}

test('history survives a killed engine, and the cut-off turn is marked', async () => {
  const dataDir = temporaryFolder()
  const first = launch(dataDir)
  let client = await connect(dataDir, first.child)
  // That it goes on by itself is tested in going-on.test.ts. Here the cut-off turn waits.
  await client.request('settings.set', { goOnAfterRestart: false })
  const accountId = await addAccount(client, 'echo')
  const { chat, workspace } = await newChat(client)
  const chatId = chat.id
  const events: ChatEvent[] = []
  await client.watch(chatId, 0, (event) => events.push(event))
  const turn = { chatId, accountId, model: 'any' }
  await client.request('turn.start', { ...turn, id: randomUUID(), text: 'word '.repeat(1_000) })
  await vi.waitFor(() => expect(events.length).toBeGreaterThan(5), { timeout: left() })
  first.child.kill('SIGKILL')
  await client.closed

  const second = launch(dataDir)
  client = await connect(dataDir, second.child)
  expect(await client.request('chat.list', { workspaceId: workspace.id })).toMatchObject([
    { id: chat.id, lastTurn: { status: 'interrupted' } },
  ])
  const seenBefore = events.length
  await client.watch(chatId, seenBefore, (event) => events.push(event))
  expect(events.at(-1)?.event).toEqual({ type: 'turn.stopped', by: 'engine' })

  await client.request('turn.start', { ...turn, id: randomUUID(), text: 'continue' })
  await ended(events, 2, left())
  expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i + 1))
})

test('a second engine on the same folder refuses to start, and the first keeps working', async () => {
  const dataDir = temporaryFolder()
  const first = launch(dataDir)
  const client = await connect(dataDir, first.child)
  const second = launch(dataDir)
  const [code] = await once(second.child, 'exit')
  // Without an error, so that the service of the session does not start it again and again.
  expect(code).toBe(0)
  expect(second.output()).toContain('Another engine is already using')
  expect(await client.request('account.list', {})).toEqual([])
})

// SIGTERM ends a process at once on Windows; the test below stops it there.
notOnWindowsYet('a normal stop ends running turns and removes the address file', async () => {
  const dataDir = temporaryFolder()
  const { child } = launch(dataDir)
  const client = await connect(dataDir, child)
  const accountId = await addAccount(client, 'echo')
  const chatId = (await newChat(client)).chat.id
  const events: ChatEvent[] = []
  await client.watch(chatId, 0, (event) => events.push(event))
  const params = { id: randomUUID(), chatId, accountId, model: 'any', text: 'word '.repeat(1_000) }
  await client.request('turn.start', params)
  child.kill('SIGTERM')
  const [code] = await once(child, 'exit')
  expect(code).toBe(0)
  expect(events.at(-1)?.event).toEqual({ type: 'turn.stopped', by: 'engine' })
  expect(existsSync(join(dataDir, 'engine.json'))).toBe(false)
})

// A minute as the engine counts it, a second here: `never-ends.mjs` keeps something in it from ending.
test('an engine in which something never ends still ends when it is told to, and says what it waited for', async () => {
  const dataDir = temporaryFolder()
  const never = new URL('fakes/never-ends.mjs', import.meta.url).href
  const { child, output } = launch(dataDir, { NODE_OPTIONS: `--import=${never}`, FAKE_SHORT_END: '1' })
  const client = await connect(dataDir, child)
  writeFileSync(join(dataDir, 'never-ends'), '')
  expect(await client.request('engine.quit', {})).toEqual({})
  const [code] = await once(child, 'exit')
  // Without an error, so that the service of the session does not start it again.
  expect(code).toBe(0)
  expect(output()).toContain('The engine still waited for the independent check after 60 s, so it ended.')
  // The next one gets the database.
  const next = launch(dataDir)
  expect(await (await connect(dataDir, next.child)).request('account.list', {})).toEqual([])
})

test('a client can stop the engine the same way, also on Windows, which has no SIGTERM', async () => {
  const dataDir = temporaryFolder()
  const { child } = launch(dataDir)
  const client = await connect(dataDir, child)
  const accountId = await addAccount(client, 'echo')
  const chatId = (await newChat(client)).chat.id
  const events: ChatEvent[] = []
  await client.watch(chatId, 0, (event) => events.push(event))
  const params = { id: randomUUID(), chatId, accountId, model: 'any', text: 'word '.repeat(1_000) }
  await client.request('turn.start', params)
  expect(await client.request('engine.quit', {})).toEqual({})
  const [code] = await once(child, 'exit')
  expect(code).toBe(0)
  expect(events.at(-1)?.event).toEqual({ type: 'turn.stopped', by: 'engine' })
  expect(existsSync(join(dataDir, 'engine.json'))).toBe(false)
})

// With all that the real program gives the engine, unlike left-engine.test.ts. On Windows nothing is left.
notOnWindowsYet('a server that a task left running ends with the engine, when Vecdo ends for good', async () => {
  const dataDir = temporaryFolder()
  const { child } = launch(dataDir)
  const client = await connect(dataDir, child)
  const accountId = await addAccount(client, 'echo')
  const { chat, workspace } = await newChat(client)
  const events = await collect(client, chat.id)
  const say = (text: string) =>
    client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'any', text })
  writeFileSync(
    join(workspace.path, 'server.cjs'),
    "require('node:http').createServer().listen(0, '127.0.0.1', () => require('node:fs').writeFileSync('id', String(process.pid)))",
  )
  const command = `nohup '${process.execPath}' server.cjs > /dev/null 2>&1 &`
  // Outside the guard, which a guard around this test does not let start. Nobody is asked before it was tried in there.
  await say(`run ${command} — fails: Operation not permitted`)
  await ended(events, 1, left())
  await say(`tool run_outside_guard ${JSON.stringify({ command, why: 'The page is looked at' })}`)
  const asked = await vi.waitFor(
    async () => {
      const [one] = await client.request('decision.list', { status: 'waiting' })
      if (!one) throw new Error('Nothing is asked yet')
      return one
    },
    { timeout: left() },
  )
  await client.request('decision.answer', { id: asked.id, answer: PERMISSION.once })
  await ended(events, 2, left())
  const id = await vi.waitFor(
    () => {
      const said = Number(readFileSync(join(workspace.path, 'id'), 'utf8'))
      expect(said).toBeGreaterThan(1)
      return said
    },
    { timeout: left() },
  )
  onTestFinished(() => {
    if (isAlive(id)) process.kill(id, 'SIGKILL')
  })
  expect(isAlive(id)).toBe(true)
  await client.request('engine.quit', { forGood: true })
  const [code] = await once(child, 'exit')
  expect(code).toBe(0)
  expect(isAlive(id)).toBe(false)
})

test.runIf(process.platform === 'darwin')(
  'on a Mac the engine holds the keys of ssh while it runs, and leaves nothing of them behind',
  async () => {
    const [home, dataDir, other] = [temporaryFolder(), temporaryFolder(), temporaryFolder()]
    mkdirSync(join(home, '.ssh'))
    const made = ['-q', '-t', 'ed25519', '-N', '', '-C', 'a test', '-f', join(home, '.ssh', 'id_ed25519')]
    execFileSync('ssh-keygen', made)
    const sockets = (data: string) => (existsSync(join(data, 'ssh')) ? readdirSync(join(data, 'ssh')).sort() : [])

    const { child } = launch(dataDir, { HOME: home, VECDO_SSH_AGENT: '' })
    const client = await connect(dataDir, child)
    expect(sockets(dataDir)).toEqual([`agent-${child.pid}`, `own-${child.pid}-0`])
    const env = { ...process.env, SSH_AUTH_SOCK: join(dataDir, 'ssh', `agent-${child.pid}`) }
    expect(execFileSync('ssh-add', ['-L'], { env, encoding: 'utf8' }).trim()).toBe(
      readFileSync(join(home, '.ssh', 'id_ed25519.pub'), 'utf8').trim(),
    )
    child.kill('SIGTERM')
    await Promise.all([client.closed, once(child, 'exit')])
    expect(sockets(dataDir)).toEqual([])

    // And none where the user does not want it.
    const second = launch(other, { HOME: home, VECDO_SSH_AGENT: 'off' })
    await connect(other, second.child)
    expect(sockets(other)).toEqual([])
  },
)
