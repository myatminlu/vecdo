import { spawn } from 'node:child_process'
import { mkdirSync, openSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { EngineClient } from '@vecdo/client'
import { EngineInfo, RequestError } from '@vecdo/protocol'
import { dataDir } from './data-dir.ts'

// How the clients on this computer, the terminal command and the desktop app, find the engine or start it. Several
// clients share one engine.

const START_TIMEOUT_MS = 15_000

/** The address and token of the engine, from its file. Also a leftover of one that was killed. */
export function readInfo(): EngineInfo | null {
  try {
    return EngineInfo.parse(JSON.parse(readFileSync(join(dataDir, 'engine.json'), 'utf8')))
  } catch {
    return null // never started, or stopped normally
  }
}

/** Connects to the engine if it runs. The address file can also be a leftover of one that was killed. */
async function connect(): Promise<EngineClient | null> {
  const info = readInfo()
  if (!info) return null
  try {
    return await EngineClient.connect(info)
  } catch (error) {
    if (error instanceof RequestError) throw error // it runs, but does not want us
    return null
  }
}

/**
 * Connects to the engine, and starts it first if needed. It keeps running when the client ends. `node` runs it: the
 * engine needs the Node.js of this computer, also when the client runs in Electron, whose own Node differs.
 */
export async function openEngine({ node = process.execPath }: { node?: string } = {}): Promise<EngineClient> {
  const running = await connect()
  if (running) return running

  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const logFile = join(dataDir, 'engine.log')
  const log = openSync(logFile, 'a', 0o600)
  const engine = spawn(node, [fileURLToPath(import.meta.resolve('@vecdo/engine/main'))], {
    detached: true,
    stdio: ['ignore', log, log],
  })
  engine.unref()
  let failed: Error | null = null
  engine.on('error', (error) => {
    failed = new Error(`The engine could not be started with ${node}: ${error.message}`)
  })
  for (const end = Date.now() + START_TIMEOUT_MS; Date.now() < end && engine.exitCode === null && !failed; ) {
    await sleep(100)
    const client = readInfo()?.pid === engine.pid ? await connect() : null
    if (client) return client
  }
  throw failed ?? new Error(`The engine did not start. See ${logFile}`)
}

/** Stops the engine and with it every running task. Returns whether there was one. */
export async function stopEngine(): Promise<boolean> {
  const info = readInfo()
  // Only a connection proves that the number in the file still belongs to the engine.
  const client = await connect().catch((error) => error as Error)
  if (!info || !client) return false
  process.kill(info.pid, 'SIGTERM')
  if (client instanceof EngineClient) await client.closed
  return true
}
