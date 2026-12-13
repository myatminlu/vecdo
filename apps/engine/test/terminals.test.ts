import { randomUUID } from 'node:crypto'
import { realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { EngineClient, TerminalMessage } from '@vecdo/client'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { type ProcessRow, runningIn } from '../src/terminals.ts'
import { connect, notOnWindowsYet, temporaryFolder, temporaryRepository } from './helpers.ts'

/** Waits long enough for a slow computer, like the Macs of GitHub. */
const until = <T>(check: () => T | Promise<T>) => vi.waitFor(check, { timeout: 20_000, interval: 20 })

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** An engine whose terminals run /bin/sh, so that no profile of this computer changes what they show. */
async function setup({ aloneMs, shell = ['/bin/sh'] }: { aloneMs?: number; shell?: string[] } = {}) {
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: echo, codex: echo, antigravity: echo },
    { terminals: { shell, aloneMs } },
  )
  onTestFinished(() => engine.close())
  const viewer = async () => {
    const client = await connect(engine)
    const output = new Map<string, string>()
    const exits: Extract<TerminalMessage, { type: 'terminal.exited' }>[] = []
    client.onTerminal((message) => {
      if (message.type === 'terminal.output') output.set(message.id, (output.get(message.id) ?? '') + message.data)
      else exits.push(message)
    })
    const shown = (id: string) => output.get(id) ?? ''
    /** Types a line and waits until the terminal shows what `expected` matches. Gives the first group. */
    const run = async (id: string, line: string, expected: RegExp) => {
      await client.request('terminal.write', { id, data: `${line}\n` })
      return await until(() => {
        const found = expected.exec(shown(id))
        if (!found) throw new Error(`Not shown yet: ${expected}`)
        return found[1] ?? found[0]
      })
    }
    return { client, shown, exits, run }
  }
  const first = await viewer()
  const project = await first.client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  const task = (name = 'Task', client = first.client) =>
    client.request('workspace.create', { id: randomUUID(), projectId: project.id, name })
  return { engine, viewer, first, task }
}

const open = (client: EngineClient, workspaceId: string, id: string = randomUUID(), cols = 80, rows = 24) =>
  client.request('terminal.open', { id, workspaceId, cols, rows }).then(({ output }) => ({ id, output }))

notOnWindowsYet(
  'a terminal is a shell of the user in the folder of the task, without the settings of the agents',
  async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-not-for-the-terminal'
    onTestFinished(() => {
      delete process.env.ANTHROPIC_API_KEY
    })
    const { first, task } = await setup()
    const workspace = await task()
    const { id, output } = await open(first.client, workspace.id)
    expect(output).toBe('')
    // Burmese letters come through whole, in one piece.
    expect(await first.run(id, `printf 'ok %s\\n' "$((40+2)) မြန်မာ"`, /ok (42 မြန်မာ)/)).toBe('42 မြန်မာ')
    expect(await first.run(id, 'pwd -P', new RegExp(`^(${realpathSync(workspace.path)})\\r?$`, 'm'))).toBeTruthy()
    expect(
      await first.run(id, 'echo "[$TERM $TERM_PROGRAM key=$ANTHROPIC_API_KEY]"', /\[(xterm-256color Vecdo key=)]/),
    ).toBe('xterm-256color Vecdo key=')
    await first.client.request('terminal.resize', { id, cols: 100, rows: 30 })
    expect(await first.run(id, 'stty size', /^(30 100)\r?$/m)).toBe('30 100')
  },
)

notOnWindowsYet(
  'opening a terminal again gives the same shell and what it showed, also after a lost connection',
  async () => {
    const { viewer, first, task } = await setup()
    const workspace = await task()
    const { id } = await open(first.client, workspace.id)
    const pid = await first.run(id, 'echo "pid=$$"', /pid=(\d+)/)
    first.client.close()
    await first.client.closed

    const second = await viewer()
    const again = await open(second.client, workspace.id, id)
    expect(again.output).toContain(`pid=${pid}`)
    expect(await second.run(id, 'echo "again=$$"', /again=(\d+)/)).toBe(pid)
    // A third client sees the same, and both get what comes now.
    const third = await viewer()
    await open(third.client, workspace.id, id)
    await second.client.request('terminal.write', { id, data: 'echo both\n' })
    await until(() => expect(third.shown(id)).toMatch(/^both\r?$/m))
    const other = await task('Other', second.client)
    await expect(open(second.client, other.id, id)).rejects.toThrow('belongs to another task')
  },
)

notOnWindowsYet('a terminal ends when its shell ends, when it is closed, and with the engine', async () => {
  const { engine, first, task } = await setup()
  const workspace = await task()
  const ended = await open(first.client, workspace.id)
  await first.client.request('terminal.write', { id: ended.id, data: 'exit 3\n' })
  await until(() => expect(first.exits).toEqual([{ type: 'terminal.exited', id: ended.id, exitCode: 3 }]))
  await expect(first.client.request('terminal.write', { id: ended.id, data: 'x' })).rejects.toThrow('No open terminal')

  const closed = await open(first.client, workspace.id)
  const pid = Number(await first.run(closed.id, 'echo "pid=$$"', /pid=(\d+)/))
  await first.client.request('terminal.close', { id: closed.id })
  await until(() => expect(first.exits.at(-1)).toEqual({ type: 'terminal.exited', id: closed.id, exitCode: null }))
  expect(alive(pid)).toBe(false)
  expect(await first.client.request('terminal.close', { id: closed.id })).toEqual({}) // already ended

  const last = await open(first.client, workspace.id)
  const lastPid = Number(await first.run(last.id, 'echo "pid=$$"', /pid=(\d+)/))
  await engine.close()
  await until(() => expect(alive(lastPid)).toBe(false))
})

notOnWindowsYet(
  'a terminal that no client has open ends after a while, and one needs a task with a folder',
  async () => {
    const { viewer, first, task } = await setup({ aloneMs: 200 })
    const workspace = await task()
    const { id } = await open(first.client, workspace.id)
    const pid = Number(await first.run(id, 'echo "pid=$$"', /pid=(\d+)/))
    first.client.close()
    await until(() => expect(alive(pid)).toBe(false))

    const second = await viewer()
    await expect(open(second.client, randomUUID())).rejects.toMatchObject({ code: 'not_found' })
    const gone = await task('Gone', second.client)
    rmSync(gone.path, { recursive: true, force: true })
    await expect(open(second.client, gone.id)).rejects.toThrow('The folder of this task is gone')
    await expect(
      second.client.request('terminal.open', { id: randomUUID(), workspaceId: gone.id, cols: 1, rows: 24 }),
    ).rejects.toMatchObject({ code: 'invalid' })
  },
)

/** A shell that does something of its own on the hangup of a close, and says its number when it is ready. */
const onHangup = (action: string) => [
  '/bin/sh',
  '-c',
  `trap '${action}' HUP; echo "ready $$"; while :; do sleep 0.1; done`,
]

notOnWindowsYet(
  'a closed terminal is reported as closed, also when its shell ends with a code of its own',
  async () => {
    // Like zsh, which ends with 1 on a hangup.
    const { first, task } = await setup({ shell: onHangup('exit 1') })
    const { id } = await open(first.client, (await task()).id)
    await until(() => expect(first.shown(id)).toMatch(/ready \d+/))
    await first.client.request('terminal.close', { id })
    await until(() => expect(first.exits).toEqual([{ type: 'terminal.exited', id, exitCode: null }]))
  },
)

notOnWindowsYet('a shell that ignores the hangup is killed, when it is closed and when the engine stops', async () => {
  const { engine, first, task } = await setup({ shell: onHangup('') })
  const workspace = await task()
  const closed = await open(first.client, workspace.id)
  const pid = Number(await until(() => /ready (\d+)/.exec(first.shown(closed.id))?.[1] ?? Promise.reject()))
  await first.client.request('terminal.close', { id: closed.id })
  await until(() => expect(first.exits).toEqual([{ type: 'terminal.exited', id: closed.id, exitCode: null }]))
  expect(alive(pid)).toBe(false)

  const last = await open(first.client, workspace.id)
  const lastPid = Number(await until(() => /ready (\d+)/.exec(first.shown(last.id))?.[1] ?? Promise.reject()))
  await engine.close()
  expect(alive(lastPid)).toBe(false) // gone before the engine has stopped
})

notOnWindowsYet('a terminal says what runs in front of its shell, so that closing it can say what stops', async () => {
  const { first, task } = await setup()
  const { id } = await open(first.client, (await task()).id)
  const running = async () => (await first.client.request('terminal.running', { id })).command
  const say = (data: string) => first.client.request('terminal.write', { id, data })
  // What it prints differs from what was typed, and may follow the first prompt when the shell starts late.
  await first.run(id, "printf 'ready-%s\\n' 7", /(ready-7)/)
  expect(await running()).toBeNull() // the shell waits for a command
  await say('sleep 30\n')
  await until(async () => expect(await running()).toBe('sleep'))
  // Ctrl+C ends it, and the shell waits again.
  await say('\x03')
  await until(async () => expect(await running()).toBeNull())
  // The rest of a pipe whose first program has ended still runs in front.
  await say('true | sleep 30\n')
  await until(async () => expect(await running()).toBe('sleep'))
  await say('\x03')
  await until(async () => expect(await running()).toBeNull())
  // A job in the background is not told, since shells keep helpers there, like those of a prompt.
  await say('sleep 30 &\n')
  await first.run(id, "printf 'after-%s\\n' 9", /(after-9)/)
  expect(await running()).toBeNull()
  // Nor is a terminal that is not open.
  expect((await first.client.request('terminal.running', { id: randomUUID() })).command).toBeNull()
  // A job stopped with Ctrl+Z ends with the shell, so it is told while the shell waits.
  await say('sleep 31\n')
  await until(async () => expect(await running()).toBe('sleep'))
  await say('\x1a')
  await first.run(id, "printf 'stopped-%s\\n' 5", /(stopped-5)/)
  expect(await running()).toBe('sleep')
  // Nor is one that is closing.
  await first.client.request('terminal.close', { id })
  expect(await running()).toBeNull()
})

test('what runs in a terminal: the last program in front, else a stopped job of its shell, never one in the background', () => {
  const row = (pid: number, ppid: number, pgid: number, tpgid: number, stat: string, comm: string): ProcessRow => ({
    ...{ pid, ppid, pgid, tpgid },
    ...{ stat, comm },
  })
  const waits = row(100, 1, 100, 100, 'Ss+', '/bin/zsh')
  expect(runningIn(100, [waits])).toBeNull()
  // pnpm dev: node in front, by the name of its program.
  expect(runningIn(100, [{ ...waits, tpgid: 200 }, row(200, 100, 200, 200, 'S+', '/opt/homebrew/bin/node')])).toBe(
    'node',
  )
  // A pipe whose first program has ended, and one whose programs all run: the last one is told.
  expect(runningIn(100, [{ ...waits, tpgid: 300 }, row(302, 100, 300, 300, 'S+', 'python3')])).toBe('python3')
  const pipe = [row(310, 100, 310, 310, 'S+', 'cat'), row(311, 100, 310, 310, 'S+', 'python3')]
  expect(runningIn(100, [{ ...waits, tpgid: 310 }, ...pipe])).toBe('python3')
  // pnpm dev: what the shell started is told, not what that started in turn, like the esbuild of vite.
  const dev = [
    row(200, 100, 200, 200, 'S+', 'node'),
    row(201, 200, 200, 200, 'S+', 'sh'),
    row(202, 201, 200, 200, 'S+', 'node'),
    row(203, 202, 200, 200, 'S+', 'esbuild'),
  ]
  expect(runningIn(100, [{ ...waits, tpgid: 200 }, ...dev])).toBe('node')
  expect(
    runningIn(100, [
      { ...waits, tpgid: 210 },
      row(211, 100, 210, 210, 'S+', 'make'),
      row(212, 211, 210, 210, 'S+', 'cc'),
    ]),
  ).toBe('make')
  // A login shell's name starts with a dash.
  expect(runningIn(100, [{ ...waits, tpgid: 320 }, row(320, 100, 320, 320, 'S+', '-bash')])).toBe('bash')
  // A job of this shell stopped with Ctrl+Z, also one started by a program of it.
  expect(runningIn(100, [waits, row(400, 100, 400, 100, 'T', 'vim')])).toBe('vim')
  expect(runningIn(100, [waits, row(410, 100, 410, 100, 'S', 'make'), row(411, 410, 410, 100, 'T', 'cc')])).toBe('cc')
  // Ctrl+Z stops the whole group: what the shell started is told.
  expect(runningIn(100, [waits, row(420, 100, 420, 100, 'T', 'make'), row(421, 420, 420, 100, 'T', 'cc')])).toBe('make')
  // Not a stopped program of another terminal, nor a job or helper in the background.
  expect(runningIn(100, [waits, row(500, 50, 500, 50, 'T', 'vim')])).toBeNull()
  expect(runningIn(100, [waits, row(600, 100, 600, 100, 'S', 'gitstatusd')])).toBeNull()
  // A group in front that has just ended, and a shell that is gone.
  expect(runningIn(100, [{ ...waits, tpgid: 700 }])).toBeNull()
  expect(runningIn(100, [])).toBeNull()
})
