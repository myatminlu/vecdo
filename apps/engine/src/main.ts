import { homedir } from 'node:os'
import { join } from 'node:path'
import { APP } from '@vecdo/protocol'
import { AntigravityAdapter } from './adapters/antigravity.ts'
import { ClaudeAdapter } from './adapters/claude.ts'
import { CodexAdapter } from './adapters/codex.ts'
import { echoAdapter } from './adapters/echo.ts'
import { dataDir } from './data-dir.ts'
import { startEngine } from './engine.ts'
import { hostGuard } from './guard.ts'

const guard = hostGuard()
const adapters = {
  claude: new ClaudeAdapter({ guard, historyDir: join(dataDir, 'history'), linkDir: join(dataDir, 'links') }),
  codex: new CodexAdapter({ guard }),
  antigravity: new AntigravityAdapter({ guard, rootDir: join(dataDir, 'antigravity') }),
  echo: echoAdapter(),
}
// The same folder that Codex reads itself, and that `npx skills` fills.
const engine = await startEngine(dataDir, adapters, {
  userSkills: join(homedir(), '.agents', 'skills'),
  guard,
  defaultLogins: true,
  titles: true,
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
