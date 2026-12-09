import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { McpServers } from '../src/mcp-servers.ts'
import { Store } from '../src/store.ts'
import { memorySecrets, notOnWindowsYet, temporaryFolder } from './helpers.ts'

const NOTES = [process.execPath, fileURLToPath(new URL('fakes/notes-mcp.mjs', import.meta.url)), 'stdio']

/** The servers of an engine, with a guard that only counts the programs it starts. */
function servers(folder = temporaryFolder(), secrets = memorySecrets()) {
  const store = new Store(join(folder, 'data.db'))
  const echo = echoAdapter()
  const guard = vi.fn((command: string[]) => command)
  const mcp = new McpServers({
    ...{ store, secrets, guard, folder: join(folder, 'mcp') },
    adapters: { echo, claude: echo, codex: echo, antigravity: echo },
    callbackUrl: () => 'http://127.0.0.1:9/callback',
    openBrowser: async () => {},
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
