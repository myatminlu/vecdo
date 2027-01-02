import { existsSync } from 'node:fs'
import { availableParallelism, homedir, totalmem } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { APP } from '@vecdo/protocol'
import { AntigravityAdapter } from './adapters/antigravity.ts'
import { ClaudeAdapter, claudeCheckDir, claudeTmpDir } from './adapters/claude.ts'
import { CodexAdapter } from './adapters/codex.ts'
import { echoAdapter } from './adapters/echo.ts'
import { computerIsCrowded, placesOn } from './check-queue.ts'
import { closesInTime, ENDS_WITHIN_MS } from './closing.ts'
import { computerEyes } from './computer-look.ts'
import { dataDir } from './data-dir.ts'
import { dockerHands } from './docker-hands.ts'
import { openInBrowser, startEngine } from './engine.ts'
import { hostGuard, sshAgent, windowsGuard, windowsHasGuard, windowsSshAgentInGuard } from './guard.ts'
import { localEyes } from './local-look.ts'
import { Network } from './network.ts'
import { startWithoutDebugger, withoutDebugger } from './no-debugger.ts'
import { ghRelease } from './own-gh.ts'
import { gitRelease } from './own-git.ts'
import { markEyes, unmark } from './program-marks.ts'
import { hostService } from './service.ts'
import { SshKeys } from './ssh-keys.ts'
import { guardBin, windowsHelper } from './windows-helper.ts'

// Before anything else: an engine that a signal could open a debugger in starts again without that.
startWithoutDebugger()
// One that an agent started has the mark of its task, which nothing that this one starts gets: not the terminals of the
// user, nor the tasks of this one, which have marks of their own.
unmark(process.env)

// On Windows the guard is there when the helper finds that this Windows has it. Its programs reach the network only
// through the proxy of the engine, which keeps the hosts of each task, and goes through the user's own proxy where
// the engine does.
const helper = windowsHelper()
const env = (name: string) => process.env[name] ?? process.env[name.toLowerCase()] ?? null
const network =
  helper && (await windowsHasGuard(helper))
    ? new Network({ upstream: env('HTTPS_PROXY') ?? env('HTTP_PROXY'), noProxy: env('NO_PROXY') })
    : null
const windows =
  helper && network
    ? windowsGuard(helper, join(dataDir, 'guard'), homedir(), {
        proxy: await network.open(null),
        bin: guardBin(helper, join(dataDir, 'bin')),
      })
    : null
// Whether git in the guard can sign with ssh-agent, so that the keys it holds can be closed, asked in the background.
if (windows) void windowsSshAgentInGuard(windows)
// On a Mac the keys of ssh without a passphrase are in an agent of Vecdo before the first guard is made, which closes
// their files then. `VECDO_SSH_AGENT=off` leaves them as they are, like for tests, or where ssh does not get on with it.
const holdsKeys = process.platform === 'darwin' && process.env.VECDO_SSH_AGENT !== 'off'
const sshKeys = holdsKeys ? new SshKeys({ folder: join(dataDir, 'ssh') }) : null
if (sshKeys) {
  await sshKeys.start()
  sshAgent.own = () => sshKeys.now()
}
const guard = hostGuard(windows)
const adapters = {
  claude: new ClaudeAdapter({
    ...{ guard, historyDir: join(dataDir, 'history'), linkDir: join(dataDir, 'links') },
    ...{ checkDir: claudeCheckDir(dataDir), tmpDir: claudeTmpDir(dataDir), open: openInBrowser },
  }),
  codex: new CodexAdapter({ guard, open: openInBrowser }),
  // On Windows agy signs in in the guard, from where it cannot open the browser: Vecdo opens Google's page.
  antigravity: new AntigravityAdapter({ guard, rootDir: join(dataDir, 'antigravity'), open: openInBrowser }),
  echo: echoAdapter(),
}
// As a service of the user's session it starts the same way, with what it needs to find the CLIs.
const service = hostService({
  command: withoutDebugger(process.execPath, fileURLToPath(import.meta.url)),
  env: Object.fromEntries(
    ['PATH', 'VECDO_HOME', 'VECDO_NODE'].flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : [])),
  ),
  log: join(dataDir, 'engine.log'),
})
/** Where the Figma app is when it is installed: on a Mac for everyone or only for this user, on Windows for this user. */
const FIGMA_APPS =
  process.platform === 'darwin'
    ? ['/Applications/Figma.app', join(homedir(), 'Applications', 'Figma.app')]
    : process.platform === 'win32' && process.env.LOCALAPPDATA
      ? [join(process.env.LOCALAPPDATA, 'Figma', 'Figma.exe')]
      : []
// The same folder that Codex reads itself, and that `npx skills` fills.
const engine = await startEngine(dataDir, adapters, {
  userSkills: join(homedir(), '.agents', 'skills'),
  figmaApp: () => FIGMA_APPS.some((path) => existsSync(path)),
  guard,
  ...(network ? { network } : {}),
  defaultLogins: true,
  titles: true,
  checkQueue: {
    crowded: computerIsCrowded(),
    places: placesOn({ cores: availableParallelism(), memory: totalmem() }),
  },
  importTools: true,
  watchLimits: true,
  local: localEyes,
  computer: computerEyes(),
  leftBehind: { eyes: markEyes() },
  services: { hands: dockerHands() },
  maintainClis: true,
  ownGit: { git: gitRelease() },
  ownGh: { release: ghRelease() },
  service,
  // engine.quit ends it like SIGTERM, which Windows does not have.
  quit: (forGood) => void stop(forGood),
}).catch((error: Error) => {
  // Started by the session while one runs already, like one that the app started: that one goes on.
  if (/Another engine is already using/.test(error.message)) {
    console.log(error.message)
    void sshKeys?.close()
    process.exit(0)
  }
  throw error
})
console.log(`${APP.name} engine is listening on ${engine.url}, data in ${dataDir}`)

let closing = false
/**
 * Stops every task, closes the engine and ends it, also when something in it never ends. `forGood`: no other one goes on
 * right after it.
 */
async function stop(forGood = false): Promise<void> {
  if (closing) return
  closing = true
  if (!(await closesInTime(engine.close({ forGood })))) {
    console.error(`The engine still waited for ${engine.closingAt()} after ${ENDS_WITHIN_MS / 1_000} s, so it ended.`)
  }
  await sshKeys?.close()
  process.exit(0)
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => void stop())
