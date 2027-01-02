import { closeSync, fstatSync, mkdirSync, openSync, readFileSync, readSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { EngineClient } from '@vecdo/client'
import { type DeviceSigner, EngineInfo, RequestError } from '@vecdo/protocol'
import { ENDS_WITHIN_MS } from './closing.ts'
import { codeOf } from './code.ts'
import { dataDir } from './data-dir.ts'
import { terminalSigner } from './device-key.ts'
import { withoutDebugger } from './no-debugger.ts'
import { EngineNotStarted, whyNoEngine } from './not-started.ts'
import { spawn } from './processes.ts'

// How the clients on this computer, the terminal command and the desktop app, find the engine or start it. Several
// clients share one engine.

/**
 * How long an engine may take until it answers. One that ends or cannot be started is told at once, so this is only for
 * one that hangs. On a Mac with far more work than processors a start took 6 to 8 s, and 53 s with the priority of
 * work in the background: after the 15 s of before, "The engine did not start" was said of one that was still starting.
 */
const START_TIMEOUT_MS = 60_000
/** How long an engine that was told to stop may take for its turns and its database. */
const STOP_TIMEOUT_MS = 10_000
/** How long one that has taken the order may take in all: longer than it gives itself, which one before 0.1.7 does not. */
const KILL_AFTER_MS = ENDS_WITHIN_MS + 15_000

export { EngineNotStarted }

/**
 * The engine runs another version of Vecdo, like the one before an update, and restarting it would stop work: `running`
 * turns, or `null` when it cannot say. It would not understand this client.
 */
export class OtherVersion extends Error {
  readonly running: number | null

  constructor(running: number | null) {
    const tasks = running === 1 ? '1 task' : `${running} tasks`
    super(
      running === null
        ? 'The engine runs another version of Vecdo. Restart it: vecdo quit'
        : `The engine runs another version of Vecdo, with ${tasks}. When ${running === 1 ? 'it is' : 'they are'} done: vecdo quit`,
    )
    this.running = running
  }
}

/** The address and token of the engine, from its file. Also a leftover of one that was killed. */
export function readInfo(): EngineInfo | null {
  try {
    return EngineInfo.parse(JSON.parse(readFileSync(join(dataDir, 'engine.json'), 'utf8')))
  } catch {
    return null // never started, or stopped normally
  }
}

/**
 * What proves that a client on this computer is the user's. `undefined`: the key of the terminal among Vecdo's own files,
 * like `vecdo` uses. An app gives its own key. `null`: nothing, so the connection only reads.
 */
export type Proves = DeviceSigner | null | undefined

/** Connects to the engine if it runs. The address file can also be a leftover of one that was killed. */
async function connect(device: Proves): Promise<EngineClient | null> {
  const info = readInfo()
  if (!info) return null
  try {
    // Read anew each time: the engine makes the key of the terminal when it starts, and the user can take it away.
    return await EngineClient.connect({ ...info, device: device === undefined ? terminalSigner(dataDir) : device })
  } catch (error) {
    if (error instanceof RequestError) throw error // it runs, but does not want us
    return null
  }
}

/**
 * Connects to the engine, and starts it first if needed. It keeps running when the client ends. `node` runs it: the
 * engine needs the Node.js of this computer, also when the client runs in Electron, whose own Node differs.
 *
 * An engine of another version, like one that still runs after an update, is started again with this version when it
 * runs no turn, or with `restart`. Else this throws `OtherVersion`, so that no work stops without the user.
 */
export async function openEngine({
  node = process.execPath,
  restart = false,
  device,
}: {
  node?: string
  restart?: boolean
  device?: Proves
} = {}): Promise<EngineClient> {
  const running = await connect(device).catch((error: unknown) => {
    // One that speaks another protocol cannot even be asked.
    if (error instanceof RequestError && error.code === 'protocol_mismatch') return 'other' as const
    throw error
  })
  if (running instanceof EngineClient && readInfo()?.code === codeOf()) return running
  if (running) {
    const busy = restart ? 0 : running === 'other' ? null : await busyOf(running)
    if (running instanceof EngineClient) running.close()
    if (busy !== 0) throw new OtherVersion(busy)
    await stopEngine(device)
  }

  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const logFile = join(dataDir, 'engine.log')
  const log = openSync(logFile, 'a', 0o600)
  const before = fstatSync(log).size
  const engine = spawn(node, withoutDebugger(node, fileURLToPath(import.meta.resolve('@vecdo/engine/main'))).slice(1), {
    // Not the folder of whoever starts it, like a terminal in a folder that agents may write: what the engine starts
    // without a folder of its own starts there too (H3, the review of 2026-12-11).
    cwd: dataDir,
    detached: true,
    stdio: ['ignore', log, log],
    windowsHide: true,
  })
  engine.unref()
  closeSync(log) // the engine has its own
  let refused: NodeJS.ErrnoException | null = null
  engine.on('error', (error) => {
    refused = error
  })
  // One that a signal ended, like after a crash or without memory, has no exit code.
  const lives = () => engine.exitCode === null && engine.signalCode === null
  const end = Date.now() + START_TIMEOUT_MS
  for (; Date.now() < end && lives() && !refused; ) {
    await sleep(100)
    const client = readInfo()?.pid === engine.pid ? await connect(device) : null
    if (client) return client
  }
  // Another client started an engine at the same moment, like the app and `vecdo`, and that one won: this one ended
  // without an error, and the other is the engine of everybody.
  while (engine.exitCode === 0 && Date.now() < end) {
    const other = readInfo()
    const client =
      other && other.pid !== engine.pid && other.code === codeOf() ? await connect(device).catch(() => null) : null
    if (client) return client
    await sleep(100)
  }
  const { exitCode: code, signalCode: signal } = engine
  const said = writtenSince(logFile, before)
  throw new EngineNotStarted(whyNoEngine({ said, dataDir, node, refused, code, signal }), logFile)
}

/** How much of what the engine wrote is read for why it did not start: the end, where the error is. */
const SAID_LENGTH = 64 * 1024

/** What is in the log from `start` on, or the end of it. */
function writtenSince(file: string, start: number): string {
  try {
    const log = openSync(file, 'r')
    try {
      const { size } = fstatSync(log)
      const from = Math.max(start, size - SAID_LENGTH)
      const said = Buffer.alloc(Math.max(0, size - from))
      return said.toString('utf8', 0, readSync(log, said, 0, said.length, from))
    } finally {
      closeSync(log)
    }
  } catch {
    return '' // then only how it ended says why
  }
}

/**
 * Stops the engine and with it every running task. Returns whether there was one. One that does not end by itself in
 * `killAfterMs` is ended for sure: the next one goes on with its tasks as after a crash. `forGood`: no other one is
 * started right after it, so what the tasks left running and nobody uses ends too.
 */
export async function stopEngine(
  device?: Proves,
  killAfterMs = KILL_AFTER_MS,
  { forGood = false } = {},
): Promise<boolean> {
  const info = readInfo()
  // Only a connection proves that the number in the file still belongs to the engine, also one that refuses this client.
  const client = await connect(device).catch((error) => error as Error)
  if (!info || !client) return false
  // Politely, which also works on Windows, where SIGTERM ends a process at once. An engine of before only knows SIGTERM.
  const asked =
    client instanceof EngineClient &&
    (await client.request('engine.quit', forGood ? { forGood } : {}).then(
      () => true,
      () => false,
    ))
  if (!asked) process.kill(info.pid, 'SIGTERM')
  if (client instanceof EngineClient) {
    // While it is connected, the number in the file is still its own.
    const late = setTimeout(() => {
      try {
        process.kill(info.pid, 'SIGKILL')
      } catch {} // it has ended meanwhile
    }, killAfterMs)
    await client.closed
    clearTimeout(late)
  }
  // Until it has ended, so that a new engine does not meet the old one, which takes its file away when it ends.
  for (const end = Date.now() + STOP_TIMEOUT_MS; Date.now() < end && isAlive(info.pid); ) await sleep(50)
  return true
}

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** How many turns an engine of another version runs. `null` when it cannot say. */
async function busyOf(client: EngineClient): Promise<number | null> {
  try {
    return (await client.request('engine.status', {})).running
  } catch {}
  // An engine before engine.status. Its chats may not fit this version.
  try {
    const chats = await client.request('chat.list', {})
    return chats.filter(({ status }) => status === 'running' || status === 'waiting').length
  } catch {
    return null
  }
}
