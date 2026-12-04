import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { APP } from '@vecdo/protocol'
import type { AgentAdapter } from './adapter.ts'
import { echoAdapter } from './adapters/echo.ts'
import { startEngine } from './engine.ts'

const dataDir = resolve(process.env.VECDO_HOME ?? join(homedir(), `.${APP.id}`))
const accounts = new Map<string, AgentAdapter>()
if (process.env.VECDO_ECHO) accounts.set('echo', echoAdapter())

const engine = await startEngine(dataDir, accounts)
console.log(`${APP.name} engine is listening on ${engine.url}, data in ${dataDir}`)

let closing = false
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    if (closing) return
    closing = true
    await engine.close()
    process.exit(0)
  })
}
