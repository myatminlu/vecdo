import { randomBytes } from 'node:crypto'
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EngineInfo } from '@vecdo/protocol'
import type { AgentAdapter } from './adapter.ts'
import { Runner } from './runner.ts'
import { startServer } from './server.ts'
import { Store } from './store.ts'

export interface Engine extends EngineInfo {
  close(): Promise<void>
}

/** Starts an engine that keeps everything it stores in `dataDir`. */
export async function startEngine(dataDir: string, accounts: ReadonlyMap<string, AgentAdapter>): Promise<Engine> {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const store = new Store(join(dataDir, 'data.db'))
  const runner = new Runner(store, accounts)
  const token = randomBytes(32).toString('base64url')
  const server = await startServer(store, runner, token)
  const info: EngineInfo = { url: server.url, token, pid: process.pid }

  // Apps on this computer read this file to find the engine. Replaced in one step, so nobody reads half of it.
  const file = join(dataDir, 'engine.json')
  writeFileSync(`${file}.new`, JSON.stringify(info), { mode: 0o600 })
  renameSync(`${file}.new`, file)

  return {
    ...info,
    async close() {
      rmSync(file, { force: true })
      await runner.close()
      await server.close()
      store.close()
    },
  }
}
