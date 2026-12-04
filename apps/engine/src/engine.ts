import { randomBytes } from 'node:crypto'
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EngineInfo } from '@vecdo/protocol'
import { type Adapters, Runner } from './runner.ts'
import { startServer } from './server.ts'
import { Store } from './store.ts'
import { Workspaces } from './workspaces.ts'

export interface Engine extends EngineInfo {
  close(): Promise<void>
}

/** Starts an engine that keeps everything it stores in `dataDir`. */
export async function startEngine(dataDir: string, adapters: Adapters): Promise<Engine> {
  const logDir = join(dataDir, 'logs')
  mkdirSync(logDir, { recursive: true, mode: 0o700 })
  const store = new Store(join(dataDir, 'data.db'))
  const runner = new Runner(store, adapters, logDir)
  const workspaces = new Workspaces(store, join(dataDir, 'workspaces'))
  const token = randomBytes(32).toString('base64url')
  const server = await startServer({ store, runner, workspaces }, token)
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
