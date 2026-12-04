import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { APP } from '@vecdo/protocol'
import { ClaudeAdapter } from './adapters/claude.ts'
import { CodexAdapter } from './adapters/codex.ts'
import { echoAdapter } from './adapters/echo.ts'
import { startEngine } from './engine.ts'
import { hostGuard } from './guard.ts'

// Not a hidden folder: it holds the workspaces, and many tools skip files below a name that starts with a dot.
const dataDir = resolve(process.env.VECDO_HOME ?? join(homedir(), APP.id))
const guard = hostGuard()
const engine = await startEngine(dataDir, {
  claude: new ClaudeAdapter({ guard, historyDir: join(dataDir, 'history') }),
  codex: new CodexAdapter({ guard }),
  echo: echoAdapter(),
})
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
