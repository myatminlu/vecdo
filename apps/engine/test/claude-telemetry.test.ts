import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { type Account, type AccountInfo, WITHOUT_TELEMETRY } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { TurnInput } from '../src/adapter.ts'
import { ClaudeAdapter } from '../src/adapters/claude.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { terminalSigner } from '../src/device-key.ts'
import { startEngine } from '../src/engine.ts'
import { install } from '../src/install.ts'
import type { Adapters } from '../src/runner.ts'
import { addAccount, appOf, connect, memorySecrets, temporaryFolder } from './helpers.ts'

// The switch for the telemetry of Claude Code, as the owner decided on 2027-01-01: on at first, as Claude Code does by
// itself, and off in everything of it that Vecdo starts. Its variables turn it off with any value but an empty one, also
// `0` (tried with 2.1.358), so while it is on they have to be missing and not say "no".

const QUIET = ['DISABLE_TELEMETRY', 'DISABLE_ERROR_REPORTING'] as const
const OTHERS = ['DO_NOT_TRACK', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'] as const
const isWindows = process.platform === 'win32'

/** The variables with which the engine itself runs, and none else of these, whatever the computer of the test has. */
function startedWith(variables: Record<string, string> = {}) {
  for (const name of [...QUIET, ...OTHERS]) vi.stubEnv(name, variables[name])
  onTestFinished(() => void vi.unstubAllEnvs())
}

/** Code for Node.js that writes down what it was started for, with its variables of these. */
const recording = (record: string, what = 'process.argv.slice(2)') =>
  `require('node:fs').appendFileSync(${JSON.stringify(record)}, JSON.stringify({ args: ${what}, ` +
  `env: Object.fromEntries(Object.entries(process.env).filter(([name]) => ${JSON.stringify([...QUIET, ...OTHERS])}.includes(name))) }) + '\\n')`

/** An adapter whose Claude Code is a stand-in that writes down each start, also where Vecdo starts it as a program. */
function pretended() {
  const folder = temporaryFolder()
  const record = join(folder, 'started.jsonl')
  const script = join(folder, 'claude.cjs')
  const fake = pathToFileURL(fileURLToPath(new URL('fakes/claude.mjs', import.meta.url))).href
  writeFileSync(
    script,
    [
      recording(record),
      `if (process.argv[2] === '--version') console.log('2.1.358 (Claude Code)')`,
      `else if (process.argv[2] === 'update') console.log('Updated')`,
      `else import(${JSON.stringify(fake)})`,
    ].join('\n'),
  )
  const program = join(folder, 'claude')
  writeFileSync(program, `#!/bin/sh\nexec '${process.execPath}' '${script}' "$@"\n`)
  chmodSync(program, 0o755)
  const claude = new ClaudeAdapter({
    ...{ guard: (command: string[]) => command, historyDir: join(folder, 'history'), linkDir: join(folder, 'links') },
    ...{ checkDir: join(folder, 'cli'), tmpDir: join(folder, 'claude-tmp') },
    command: [process.execPath, script],
  })
  claude.useCli(program)
  claude.canUpdateCli = (path) => path === program
  const home = join(folder, 'login')
  mkdirSync(home)
  const account = { id: 'one', family: 'claude', label: 'one', home, kind: 'login' } as Account
  const started = (): { args: string[]; env: Record<string, string> }[] =>
    readFileSync(record, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
  return { folder, record, claude, account, started }
}

/** Starts Claude Code in every way in which Vecdo does, and says with which variables each of them ran. */
async function everyWay(on: boolean): Promise<Record<string, Record<string, string>>> {
  const { folder, record, claude, account, started } = pretended()
  claude.useTelemetry(on)
  const ways: Record<string, Record<string, string>> = {}
  const way = async (name: string, start: () => Promise<unknown>) => {
    const before = name === 'agent' ? 0 : started().length
    await start()
    const now = started().slice(before)
    expect(now.length, name).toBeGreaterThan(0)
    for (const { env } of now) ways[name] = { ...ways[name], ...env }
  }
  const turn = (more: Partial<TurnInput>) => async () => {
    const input = {
      ...{ account, model: 'opus', effort: null, key: null, instructions: 'Rules.', text: 'Hello', attachments: [] },
      ...{
        withoutConversation: '',
        cwd: folder,
        writable: [],
        readOnly: false,
        unguarded: false,
        hub: null,
        direct: [],
      },
      ...{ session: null, skills: { user: join(folder, 'skills'), project: null, builtin: null, off: [] } },
      ...{ useTool: async () => ({ allowed: false, message: 'no' }), ask: async () => '', log: () => {} },
      permit: async () => ({ allowed: false, message: 'no' }),
      ...more,
    } as unknown as TurnInput
    for await (const _ of claude.run(input).events);
  }
  const figma = { name: 'figma', url: 'https://mcp.figma.com/mcp' }

  await way('agent', turn({}))
  await way('reviewer', turn({ readOnly: true }))
  await way('Vecdo Bot', turn({ readOnly: true, onlyHub: true }))
  await way('who reads a command line', turn({ readOnly: true, onlyHub: true, once: true }))
  await way('check of a login, with its limits', () => claude.check(account, null))
  await way('sign-ins of servers', () => claude.mcpSignedIn(account, [figma]))
  await way('sign-in to a server', () =>
    claude.mcpLogin(account, figma, undefined, async (url) => void (await fetch(url))),
  )
  await way('sign-in', () => claude.login(account))
  await way('sign-out', () => claude.signOut(account))

  const script = (file: string) => [process.execPath, '-e', readFileSync(file, 'utf8')]
  const get = (async () => new Response(recording(record, '["installer"]'))) as unknown as typeof fetch
  const installing = (adapter: ClaudeAdapter) => ({
    ...{ adapters: { claude: adapter } as unknown as Adapters, dataDir: folder, scriptCommand: script, get },
  })
  // A program of Windows is no script, so there only what they get is looked at.
  if (!isWindows) {
    await way('version', () => claude.detect())
    await way('update', () => install({ what: 'claude', update: true }, installing(claude)))
  }
  claude.detect = async () => null
  await way('installer', () => install({ what: 'claude' }, installing(claude)))
  return ways
}

const WAYS = [
  ...['agent', 'reviewer', 'Vecdo Bot', 'who reads a command line', 'check of a login, with its limits'],
  ...['sign-ins of servers', 'sign-in to a server', 'sign-in', 'sign-out'],
  ...(isWindows ? [] : ['version', 'update']),
  'installer',
]
/** All of them with the same variables. */
const all = (env: Record<string, string>) => Object.fromEntries(WAYS.map((name) => [name, env]))

test('on, as at first, no Claude Code that Vecdo starts hears anything of it, and off, each of them does', async () => {
  startedWith()
  const [on, off] = await Promise.all([everyWay(true), everyWay(false)])
  expect(on).toEqual(all({}))
  // Not CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC, which turns off more.
  expect(off).toEqual(all({ DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1' }))
})

test('what the user turned off for Vecdo itself stays off while the switch is on, and an empty value counts as none', async () => {
  startedWith({ DISABLE_TELEMETRY: '0', DO_NOT_TRACK: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' })
  const kept = { DISABLE_TELEMETRY: '0', DO_NOT_TRACK: '1' }
  // Vecdo drops what begins with CLAUDE, but for the installer of Windows, which gets all that Vecdo has.
  const installer = isWindows ? { ...kept, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' } : kept
  expect(await everyWay(true)).toEqual({ ...all(kept), installer })
  // Off, the empty one of the engine turns nothing on again.
  startedWith({ DISABLE_TELEMETRY: '', DISABLE_ERROR_REPORTING: '' })
  expect(await everyWay(false)).toEqual(all({ DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1' }))
})

test('each start follows the switch as it is then', async () => {
  startedWith()
  const { claude, account, started } = pretended()
  for (const on of [true, false, true]) {
    claude.useTelemetry(on)
    await claude.check(account, null)
  }
  const quiet = { DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1' }
  expect(started().map(({ env }) => env)).toEqual([{}, quiet, {}])
})

test('which variables of Vecdo itself turn it off is told as Claude Code reads them', () => {
  const { claude } = pretended()
  const off = (variables: Record<string, string>) => {
    startedWith(variables)
    return claude.telemetryOff()
  }
  expect(off({})).toBeNull()
  // Any value but an empty one, unlike DO_NOT_TRACK, which is read as yes or no.
  for (const value of ['1', '0', 'false']) {
    expect(off({ DISABLE_TELEMETRY: value })).toEqual({ metrics: 'DISABLE_TELEMETRY', errors: null })
    expect(off({ DISABLE_ERROR_REPORTING: value })).toEqual({ metrics: null, errors: 'DISABLE_ERROR_REPORTING' })
  }
  for (const value of ['1', 'true']) expect(off({ DO_NOT_TRACK: value })?.metrics).toBe('DO_NOT_TRACK')
  for (const value of ['0', 'false', '']) expect(off({ DO_NOT_TRACK: value })).toBeNull()
  expect(off({ DISABLE_TELEMETRY: '', DISABLE_ERROR_REPORTING: '' })).toBeNull()
  // Vecdo drops this one, as all that begin with CLAUDE, so it turns nothing off.
  expect(off({ CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' })).toBeNull()
  // What the switch gives its programs is not what Vecdo itself was started with.
  claude.useTelemetry(false)
  expect(off({})).toBeNull()
})

/** An engine whose Claude Code only writes down what it hears of the switch. */
async function start(dataDir = join(temporaryFolder(), 'data'), confirmMs?: number) {
  const useTelemetry = vi.fn()
  const telemetryOff = vi.fn(() => null as ReturnType<ClaudeAdapter['telemetryOff']>)
  const echo = echoAdapter({ delayMs: 0 })
  const check = vi.fn(echo.check)
  const engine = await startEngine(
    dataDir,
    { echo, claude: { ...echo, useTelemetry, telemetryOff, check }, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard: (command) => command, confirmMs },
  )
  let open = true
  const close = async () => {
    if (open) await engine.close()
    open = false
  }
  onTestFinished(close)
  return { engine, dataDir, close, useTelemetry, telemetryOff, check }
}

test('it is on at first, Claude Code hears of each change at once, and off stays off after a restart', async () => {
  const first = await start()
  const app = await connect(first.engine)
  expect((await app.request('settings.get', {})).claudeTelemetry).toBe(true)
  await app.request('settings.set', { claudeTelemetry: false })
  // A client from before it does not say it, and changes nothing of it.
  await app.request('settings.set', { keepAwake: false })
  expect((await app.request('settings.get', {})).claudeTelemetry).toBe(false)
  expect(first.useTelemetry.mock.calls.map(([on]) => on)).toEqual([true, false, false])
  await first.close()

  const again = await start(first.dataDir)
  // Before anything there could start a Claude Code.
  expect(again.useTelemetry.mock.calls).toEqual([[false]])
  const back = await connect(again.engine)
  expect((await back.request('settings.get', {})).claudeTelemetry).toBe(false)
})

test('the accounts of Claude Code say anew which models they have as soon as it changes, and only then', async () => {
  const { engine, check, useTelemetry } = await start()
  const app = await connect(engine)
  const id = await addAccount(app, 'claude')
  await addAccount(app, 'codex')
  await app.request('account.check', { id })
  check.mockClear()
  const heard: boolean[] = []
  check.mockImplementation(async (account) => {
    // It hears of the switch first, else it would say the models of before.
    heard.push(useTelemetry.mock.lastCall?.[0])
    return { ...(account.info as AccountInfo), plan: 'asked anew' }
  })
  await app.request('settings.set', { keepAwake: false })
  await app.request('settings.set', { claudeTelemetry: false })
  await app.request('settings.set', { claudeTelemetry: false })
  await vi.waitFor(async () => {
    const accounts = await app.request('account.list', {})
    expect(accounts.find((account) => account.id === id)?.info?.plan).toBe('asked anew')
  })
  expect(heard).toEqual([false])
  await app.request('settings.set', { claudeTelemetry: true })
  await vi.waitFor(() => expect(heard).toEqual([false, true]))
})

test('off stays off when the app that turned it off is removed, and a terminal needs a yes of an app for it', async () => {
  const { engine, dataDir } = await start(undefined, 20_000)
  const app = await connect(engine)
  const second = await connect(engine, appOf(dataDir, 'Second app'))
  const { id, publicKey } = second.device as NonNullable<typeof second.device>
  await app.request('device.accept', { id, publicKey })
  await second.request('settings.set', { claudeTelemetry: false })
  await app.request('device.remove', { id })
  expect((await app.request('settings.get', {})).claudeTelemetry).toBe(false)
  expect(await app.request('grant.unproven', {})).toEqual([])

  const terminal = await connect(engine, terminalSigner(dataDir))
  /** What the app shows of what the terminal asks, and its answer. */
  const asks = async (claudeTelemetry: boolean) => {
    const asked = terminal.request('settings.set', { claudeTelemetry })
    const [waiting] = await vi.waitFor(async () => {
      const list = await app.request('confirmation.list', {})
      expect(list).toHaveLength(1)
      return list
    })
    if (!waiting) throw new Error('Nothing waits')
    const proof = await app.signFor('settings.set', { claudeTelemetry })
    await app.request('confirmation.answer', { id: waiting.id, yes: true, proof })
    await asked
    return waiting
  }
  expect((await asks(true)).title).toBe('let Claude Code send Anthropic its usage metrics and error reports')
  expect((await app.request('settings.get', {})).claudeTelemetry).toBe(true)
  const off = await asks(false)
  expect(off.title).toBe('stop Claude Code from sending Anthropic its usage metrics and error reports')
  // What goes with it is read before the yes.
  expect(off.detail).toContain(WITHOUT_TELEMETRY)
  expect((await app.request('settings.get', {})).claudeTelemetry).toBe(false)
})

test('the clients hear which variables turn it off already, and nothing where none does', async () => {
  const { engine, telemetryOff } = await start()
  const client = await connect(engine)
  const claude = async () =>
    (await client.request('agent.list', { programsOnly: true })).find(({ family }) => family === 'claude')
  expect(await claude()).not.toHaveProperty('telemetryOff')
  const off = { metrics: 'DO_NOT_TRACK', errors: null }
  telemetryOff.mockReturnValue(off)
  expect((await claude())?.telemetryOff).toEqual(off)
  const others = await client.request('agent.list', { programsOnly: true })
  expect(others.filter((agent) => agent.telemetryOff).map(({ family }) => family)).toEqual(['claude'])
})
