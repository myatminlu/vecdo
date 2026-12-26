import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { TerminalMessage } from '@vecdo/client'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { windowsPowerShell } from '../src/platform.ts'
import type { Store } from '../src/store.ts'
import { Terminals } from '../src/terminals.ts'
import { connect, isAlive, temporaryFolder, temporaryRepository, timeLeft } from './helpers.ts'

// The terminals of the panel on Windows, with its PowerShell, as the engine opens them there. The tests of
// terminals.test.ts run /bin/sh, which Windows does not have.

const onWindows = test.runIf(process.platform === 'win32')
const left = timeLeft()

/** An engine with terminals of Windows PowerShell without the profile of the user, and a client that hears them. */
async function setup(aloneMs?: number) {
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: echo, codex: echo, antigravity: echo },
    { terminals: { shell: [windowsPowerShell(), '-NoLogo', '-NoProfile'], aloneMs } },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const output = new Map<string, string>()
  const exits: Extract<TerminalMessage, { type: 'terminal.exited' }>[] = []
  client.onTerminal((message) => {
    if (message.type === 'terminal.output') output.set(message.id, (output.get(message.id) ?? '') + message.data)
    else exits.push(message)
  })
  const project = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  const task = () => client.request('workspace.create', { id: randomUUID(), projectId: project.id, name: 'Task' })
  const open = async (workspaceId: string) => {
    const id = randomUUID()
    await client.request('terminal.open', { id, workspaceId, cols: 120, rows: 30 })
    return id
  }
  const shown = (id: string, expected: RegExp) =>
    vi.waitFor(
      () => {
        const found = expected.exec(output.get(id) ?? '')
        if (!found) throw new Error(`Not shown yet: ${expected}, but ${JSON.stringify(output.get(id) ?? '')}`)
        return found[1] ?? found[0]
      },
      { timeout: left(), interval: 50 },
    )
  const run = async (id: string, line: string, expected: RegExp) => {
    await client.request('terminal.write', { id, data: `${line}\r` })
    return await shown(id, expected)
  }
  const exited = (id: string) =>
    vi.waitFor(() => expect(exits.map((exit) => exit.id)).toContain(id), { timeout: left(), interval: 50 })
  return { engine, client, exits, task, open, shown, run, exited }
}

onWindows('a terminal of Windows runs PowerShell in the folder of the task, and ends when it is closed', async () => {
  const { client, exits, task, open, run, exited } = await setup()
  const workspace = await task()
  expect(existsSync(workspace.path)).toBe(true)
  const id = await open(workspace.id)
  const pid = Number(await run(id, '"pid=" + $PID', /pid=(\d+)/))
  expect(await run(id, '"at=" + (Get-Location).Path.Length', /at=(\d+)/)).toBe(String(workspace.path.length))
  await client.request('terminal.resize', { id, cols: 100, rows: 40 })
  expect(await run(id, '"wide=" + $Host.UI.RawUI.WindowSize.Width', /wide=(\d+)/)).toBe('100')
  await client.request('terminal.close', { id })
  await exited(id)
  expect(exits.at(-1)).toEqual({ type: 'terminal.exited', id, exitCode: null })
  await vi.waitFor(() => expect(isAlive(pid)).toBe(false), { timeout: left() })
  expect(await client.request('engine.status', {})).toBeTruthy()
})

onWindows('a shell that writes all the time ends when it is closed', async () => {
  const { client, exits, task, open, run, exited } = await setup()
  const workspace = await task()
  const id = await open(workspace.id)
  const pid = Number(await run(id, '"pid=" + $PID; while ($true) { "more" }', /pid=(\d+)/))
  await client.request('terminal.close', { id })
  await exited(id)
  expect(exits.at(-1)).toEqual({ type: 'terminal.exited', id, exitCode: null })
  await vi.waitFor(() => expect(isAlive(pid)).toBe(false), { timeout: left() })
  expect(await client.request('engine.status', {})).toBeTruthy()
})

onWindows('one closed right after it was opened, and one whose shell ended by itself, end as well', async () => {
  const { client, exits, task, open, run, exited } = await setup()
  const workspace = await task()
  const quick = await open(workspace.id)
  await client.request('terminal.close', { id: quick })
  await exited(quick)
  const id = await open(workspace.id)
  await run(id, '"ready"', /ready/)
  await client.request('terminal.write', { id, data: 'exit 3\r' })
  // Keys that come while it ends go nowhere, and harm nothing.
  for (let n = 0; n < 20; n++) {
    await client.request('terminal.write', { id, data: 'x\r' }).catch(() => {})
    await client.request('terminal.resize', { id, cols: 90 + n, rows: 30 }).catch(() => {})
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  await exited(id)
  expect(exits.find((exit) => exit.id === id)?.exitCode).toBe(3)
  expect(await client.request('engine.status', {})).toBeTruthy()
})

// While a client is behind, the shell waits, and its end did not come through either: on a Mac never, not even by a kill. On
// Windows node-pty takes no signal for that kill and throws, in a timer where nothing hears it: the engine ended there
// with every task that worked.
test('a shell that waits for a slow client ends when it is closed, and never the engine', async () => {
  const onThis = process.platform === 'win32'
  const store = {
    getWorkspace: () => ({ path: temporaryFolder(), name: 'Task', archivedAt: null, projectId: 'project' }),
    getProject: () => ({ computer: false }),
  } as unknown as Store
  const terminals = new Terminals(store, {
    shell: onThis ? [windowsPowerShell(), '-NoLogo', '-NoProfile'] : ['/bin/sh'],
  })
  onTestFinished(() => terminals.closeAll())
  let [shown, behind] = ['', 0]
  const exits: (number | null)[] = []
  const viewer = {
    output: (_: string, data: string) => {
      shown += data
    },
    exited: (_: string, exitCode: number | null) => void exits.push(exitCode),
    behind: () => behind,
  }
  terminals.open({ id: 'one', workspaceId: 'task', cols: 80, rows: 24 }, viewer)
  terminals.write('one', onThis ? 'while ($true) { "more" }\r' : 'while :; do echo more; done\r')
  await vi.waitFor(() => expect(shown).toMatch(/more\s+more\s+more/), { timeout: left(), interval: 50 })
  behind = 2 << 20
  await new Promise((resolve) => setTimeout(resolve, 300))
  terminals.close('one')
  await vi.waitFor(() => expect(exits).toEqual([null]), { timeout: left(), interval: 50 })
  // Closing it again, or writing to it, harms nothing.
  terminals.close('one')
  expect(() => terminals.write('one', 'x')).toThrow('No open terminal')
  await new Promise((resolve) => setTimeout(resolve, 3_500))
})
