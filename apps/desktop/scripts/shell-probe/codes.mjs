// Which exit code the PowerShell tool of the real Claude Code gives for a command that worked, in the guard of Windows
// and outside it, with a model that is none. Never merged.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, openSync, readFileSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { windowsGuard, windowsGuardState } from '../../../engine/src/guard.ts'
import { windowsHelper } from '../../../engine/src/windows-helper.ts'
import { agents, fakeModel } from './model.mjs'

const old = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const root = join(homedir(), 'codes')
mkdirSync(root, { recursive: true })
const helper = windowsHelper()
console.log(`guard: ${JSON.stringify(await windowsGuardState(helper))}`)
const guard = windowsGuard(helper, join(tmpdir(), 'probe-guard'))
const cache = join(process.env.LOCALAPPDATA, 'Microsoft', 'Windows', 'PowerShell', 'ModuleAnalysisCache')
const cached = () =>
  existsSync(cache) ? `${statSync(cache).size} bytes of ${statSync(cache).mtime.toISOString()}` : 'none'
console.log(`cache of the user: ${cached()}`)
const clean = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !/^(github_.*|runner_.*|actions_.*)$/i.test(name)),
)
let count = 0

const run = (command, { inside, env = {}, cwd, writable = [], file = null }) =>
  new Promise((resolve) => {
    mkdirSync(cwd, { recursive: true })
    const [program, ...args] = inside ? guard(command, [cwd, ...writable]) : command
    const began = Date.now()
    let said = ''
    const out = file ? openSync(file, 'w') : 'pipe'
    const child = spawn(program, args, {
      cwd,
      env: { ...clean, ...env },
      windowsHide: true,
      stdio: ['ignore', out, out],
    })
    child.stdout?.on('data', (data) => (said += data))
    child.stderr?.on('data', (data) => (said += data))
    const end = setTimeout(() => child.kill(), 120_000)
    child.on('close', (code) => {
      clearTimeout(end)
      resolve({ ms: Date.now() - began, code, said: file ? readFileSync(file, 'utf8') : said })
    })
  })

const own = (script) => [old, '-NoProfile', '-NonInteractive', '-Command', `${script}; exit $LASTEXITCODE`]
for (const file of [null, join(root, 'out.txt')]) {
  const { code, said, ms } = await run(own('node --version; "code=$LASTEXITCODE"'), {
    inside: true,
    cwd: join(root, 'own'),
    file,
  })
  console.log(
    `PowerShell itself in the guard, ${file ? 'into a file' : 'into a pipe'}: ${ms} ms, exit ${code}: ${said.replace(/\s+/g, ' ')}`,
  )
}

const claude = join(homedir(), '.local', 'bin', 'claude.exe')
const tries = [
  ['PowerShell', 'Set-Content a.txt hi; Get-Content a.txt'],
  ['PowerShell', 'cmd /c "exit 0"; "code=$LASTEXITCODE ok=$?"'],
  ['PowerShell', 'node --version; "code=$LASTEXITCODE ok=$?"'],
  ['PowerShell', 'node --version'],
  ['PowerShell', 'git --version; "code=$LASTEXITCODE ok=$?"'],
  ['PowerShell', 'exit 0'],
  ['Bash', 'echo hi'],
]
for (const inside of [true, false])
  for (const [tool, script] of tries) {
    const seen = []
    const model = await fakeModel(script, seen, [tool])
    const home = join(root, `home-${++count}`).replaceAll('\\', '/')
    mkdirSync(join(home, 'claude'), { recursive: true })
    const [agent] = agents(model.port, home, { claude, codex: claude })
    const { ms } = await run(agent.command, {
      inside,
      env: agent.env,
      cwd: join(root, `task-${count}`),
      writable: [home, tmpdir()],
    })
    const result = seen.find((one) => one.result)
    console.log(
      `Claude Code, ${tool}, ${inside ? 'in the guard' : 'outside'}, ${ms} ms, ${script}\n   ${JSON.stringify(result ?? seen)}`,
    )
    model.close()
  }
console.log(`cache of the user: ${cached()}`)
process.exit(0)
