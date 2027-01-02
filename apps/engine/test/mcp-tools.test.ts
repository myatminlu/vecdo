import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client, type Transport } from '@modelcontextprotocol/client'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { aboutSignIns, figmaAppSays } from '../src/instructions.ts'
import {
  asks,
  connectWithin,
  type FigmaApp,
  isFigmaApp,
  McpServers,
  onlyReading,
  ToolFailed,
} from '../src/mcp-servers.ts'
import { Store } from '../src/store.ts'
import { memorySecrets, notOnWindowsYet, temporaryFolder } from './helpers.ts'
import { lateNotes } from './notes-server.ts'

const NOTES = [process.execPath, fileURLToPath(new URL('fakes/notes-mcp.mjs', import.meta.url)), 'stdio']

/** The servers of an engine, with a guard that only counts the programs it starts. */
function servers(folder = temporaryFolder(), secrets = memorySecrets(), figmaApp = () => false) {
  const store = new Store(join(folder, 'data.db'))
  const echo = echoAdapter()
  const guard = vi.fn((command: string[]) => command)
  const mcp = new McpServers({
    ...{ store, secrets, guard, folder: join(folder, 'mcp') },
    adapters: { echo, claude: echo, codex: echo, antigravity: echo },
    callbackUrl: () => 'http://127.0.0.1:9/callback',
    openBrowser: async () => {},
    figmaApp,
  })
  let open = true
  const close = async () => {
    if (!open) return
    open = false
    await mcp.close()
    store.close()
  }
  onTestFinished(close)
  return { mcp, guard, close }
}

/** The clock of the engine, `ms` later than now. */
function later(ms: number) {
  const now = Date.now.bind(Date)
  vi.spyOn(Date, 'now').mockImplementation(() => now() + ms)
  onTestFinished(() => {
    vi.restoreAllMocks()
  })
}

/** How long the tools took to come, and their names. */
async function timed(mcp: McpServers) {
  const start = performance.now()
  const tools = await mcp.tools()
  return { ms: performance.now() - start, names: tools.map(({ server, tool }) => `${server}__${tool.name}`) }
}

const NOTE_TOOLS = ['notes__read_notes', 'notes__add_note', 'notes__delete_notes']

test('agents get the tools at once, while a list older than a minute is read again in the background', async () => {
  const { mcp } = servers()
  // Like a server on the internet that takes long to list its tools again. Agents waited up to 5 s for it, every turn.
  const added = await mcp.add({ id: randomUUID(), name: 'notes', command: NOTES, env: { NOTES_LIST_MS: '20000' } })
  expect(added.status).toBe('connected')
  later(61_000)
  const { ms, names } = await timed(mcp)
  expect(names).toEqual(NOTE_TOOLS)
  expect(ms).toBeLessThan(1_000)
})

test('a server that npx downloads first is waited for as long as Vecdo says, also longer than a minute', async () => {
  vi.useFakeTimers()
  onTestFinished(() => void vi.useRealTimers())
  /** A server whose first answer takes `ms`, or never comes. */
  const connecting = (ms: number | null) => {
    const transport: Transport = {
      start: async () => {},
      close: async () => transport.onclose?.(),
      send: async (message) => {
        if (ms === null || !('method' in message) || !('id' in message)) return
        const serverInfo = { name: 'slow', version: '1.0.0' }
        const result = { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo }
        setTimeout(() => transport.onmessage?.({ jsonrpc: '2.0', id: message.id, result }), ms)
      },
    }
    return connectWithin(new Client({ name: 'Vecdo', version: '0.0.0' }), transport, 120_000).then(
      () => 'connected',
      (error: Error) => error.message,
    )
  }
  // As on a busy Windows of GitHub, where the first answer took longer than a minute (2026-12-27).
  const slow = connecting(90_000)
  const never = connecting(null)
  await vi.advanceTimersByTimeAsync(90_000)
  expect(await slow).toBe('connected')
  await vi.advanceTimersByTimeAsync(30_000)
  expect(await never).toBe('No answer within 120 seconds')
})

notOnWindowsYet('a server that failed is tried again in the background, without agents waiting for it', async () => {
  const { mcp, guard } = servers()
  // A program that takes a while and then ends, like one that cannot start.
  const failing = [process.execPath, '-e', 'setTimeout(() => process.exit(1), 3000)']
  expect((await mcp.add({ id: randomUUID(), name: 'broken', command: failing })).status).toBe('failed')
  await mcp.add({ id: randomUUID(), name: 'notes', command: NOTES })
  const isFailing = ([command]: string[][]) => JSON.stringify(command) === JSON.stringify(failing)
  const starts = guard.mock.calls.filter(isFailing).length
  expect(starts).toBe(1)
  later(31_000)
  const { ms, names } = await timed(mcp)
  expect(names).toEqual(NOTE_TOOLS)
  expect(ms).toBeLessThan(1_000)
  // It was started again meanwhile, for the agents after this one.
  expect(guard.mock.calls.filter(isFailing)).toHaveLength(2)
})

test('after a start, agents wait a moment for servers that have not listed their tools yet', async () => {
  const folder = temporaryFolder()
  const secrets = memorySecrets()
  const before = servers(folder, secrets)
  await before.mcp.add({ id: randomUUID(), name: 'notes', command: NOTES })
  await before.close()
  // The engine started again with the same data: it knows nothing of the server yet but its settings.
  const { mcp } = servers(folder, secrets)
  expect((await timed(mcp)).names).toEqual(NOTE_TOOLS)
})

test('a tool failed for sure when it was never called or its server says so, and else nobody knows what it did', async () => {
  const { mcp } = servers()
  const env = { NOTES_COUNTS: '1' }
  await mcp.add({ id: randomUUID(), name: 'notes', command: NOTES, env })
  await mcp.add({ id: randomUUID(), name: 'broken', command: [process.execPath, '-e', 'process.exit(1)'] })
  const ends = (server: string, name: string, text = '') =>
    mcp.call(server, name, { text }).then(
      ({ isError }) => (isError ? 'says no' : 'well'),
      (error: Error) => [error instanceof ToolFailed ? 'failed' : 'open', error.message],
    )
  expect(await ends('notes', 'add_note', 'Tea')).toBe('well')
  expect(await ends('notes', 'add_note', 'says no')).toBe('says no')
  expect(await ends('notes', 'add_note', 'answers with an error')).toEqual([
    'failed',
    expect.stringContaining('The notes are locked'),
  ])
  expect(await ends('gone', 'add_note')).toEqual(['failed', 'There is no server gone any more'])
  expect(await ends('broken', 'add_note')).toEqual(['failed', expect.any(String)])
  // It did its work, and only its answer is not what it promised.
  expect(await ends('notes', 'count_notes')).toEqual(['open', expect.stringContaining('output schema')])
  expect(await ends('notes', 'add_note', 'is gone')).toEqual(['open', expect.any(String)])
})

test('a server on this computer that did not answer is tried again at once, like the Figma app after the user opened it', async () => {
  const { mcp } = servers()
  const late = await lateNotes()
  const added = await mcp.add({ id: randomUUID(), name: 'notes', url: late.url })
  expect(added.status).toBe('failed')
  await late.up()
  // Not half a minute later, and not only for the agents after this one.
  const { ms, names } = await timed(mcp)
  expect(names).toEqual(['notes__read_notes', 'notes__add_note', 'notes__delete_notes'])
  expect(ms).toBeLessThan(1_000)
})

test("the Figma app's tools that only read run without asking, by their names, since the app says nothing about them", () => {
  const tool = (name: string) => ({ name, inputSchema: { type: 'object' as const } })
  const app = { trusted: false, url: 'http://127.0.0.1:3845/mcp' }
  expect(isFigmaApp('http://localhost:3845/mcp')).toBe(true)
  for (const name of ['get_design_context', 'get_screenshot', 'get_metadata', 'get_variable_defs']) {
    expect(asks(tool(name), app)).toBe(false)
    expect(onlyReading(tool(name), app.url)).toBe(true)
  }
  // What may change something asks, also when the user trusts the server.
  for (const name of ['add_code_connect_map', 'create_design_system_rules']) {
    expect(asks(tool(name), app)).toBe(true)
    expect(asks(tool(name), { ...app, trusted: true })).toBe(true)
    expect(onlyReading(tool(name), app.url)).toBe(false)
  }
  // Another server is believed only about what it says itself, and only when the user trusts it.
  const other = { trusted: false, url: 'http://127.0.0.1:3846/mcp' }
  expect(asks(tool('get_design_context'), other)).toBe(true)
  expect(onlyReading(tool('get_design_context'), other.url)).toBe(false)
})

test('what agents are told about Figma: where the user signs in, and the Figma app, which reads designs without that', () => {
  const app = (answers: boolean | null, name: string | null = 'figma-desktop', installed = true): FigmaApp => ({
    ...{ name, answers, installed },
  })
  const turn = { signedOut: [], lockedOut: [], login: 'Work', cli: 'Claude Code', figma: true }
  expect(aboutSignIns({ ...turn, figmaApp: app(true) })).toBe('')
  // A login that has not signed in: it asks the user from the chat, and reads with the Figma app first.
  const signedOut = aboutSignIns({ ...turn, signedOut: ['figma'], figmaApp: app(true) })
  expect(signedOut).toMatch(
    /^\n\n# Sign-ins\nThe account of this task, Work \(Claude Code\), has not signed in to figma yet/,
  )
  expect(signedOut).toContain('call sign_in of vecdo with its name')
  expect(signedOut).toContain('To only read a design, try the tools of figma-desktop first')
  expect(aboutSignIns({ ...turn, signedOut: ['figma'], figmaApp: app(false) })).not.toContain('figma-desktop')
  // A CLI that Figma does not let in, like Antigravity.
  const locked = (figmaApp: FigmaApp) => aboutSignIns({ ...turn, cli: 'Antigravity', lockedOut: ['figma'], figmaApp })
  expect(locked(app(true))).toContain('figma lets only certain apps sign in, and Antigravity is not one of them')
  expect(locked(app(true))).toContain('To read designs, use the tools of figma-desktop')
  expect(locked(app(false))).toContain('it does not answer now: the Figma app has to be open')
  expect(locked(app(null, null))).toContain('once the user adds it in Settings › MCP and skills')
  expect(locked(app(null, null, false))).toContain('a task of Claude Code or Codex can do it')
  expect(locked(app(true))).toContain('Do not try to reach these through their website in the browser')
  expect(figmaAppSays(app(null, null, false))).toBeNull()
})

test('the Figma app that is not added: whether it is on this computer, for what agents are told', async () => {
  expect(await servers().mcp.figmaApp()).toEqual({ name: null, answers: null, installed: false })
  const { mcp } = servers(temporaryFolder(), memorySecrets(), () => true)
  expect(await mcp.figmaApp()).toEqual({ name: null, answers: null, installed: true })
})
