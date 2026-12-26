// How long a PowerShell takes to start in the data guard of Windows, by what makes it slow, and whether the first small
// work of the real Claude Code and Codex comes to its end there, with a model that is none. Never merged.
import { spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { windowsGuard, windowsGuardState } from '../../../engine/src/guard.ts'
import { windowsHelper } from '../../../engine/src/windows-helper.ts'
import { agents, fakeModel } from './model.mjs'

const system = process.env.SystemRoot
const files = process.env.ProgramFiles
const old = join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const root = join(homedir(), 'shell-probe')
mkdirSync(root, { recursive: true })
const helper = windowsHelper()
const state = await windowsGuardState(helper)
const guard = state.ok ? windowsGuard(helper, join(tmpdir(), 'probe-guard')) : null
console.log(`guard: ${JSON.stringify(state)}, ${process.arch}`)

// A computer of a user has no PowerShell 7, which agents take first.
if (existsSync(join(files, 'PowerShell'))) {
  try {
    renameSync(join(files, 'PowerShell'), join(files, 'PowerShell-away'))
  } catch (error) {
    console.log(`PowerShell 7 stays: ${error.message}`)
  }
}

// The modules that the image has, and those that Windows itself brings.
const machine = spawnSync(
  old,
  ['-NoProfile', '-Command', "[Environment]::GetEnvironmentVariable('PSModulePath', 'Machine')"],
  { encoding: 'utf8' },
).stdout.trim()
const stock = join(root, 'stock')
const theirs = join(files, 'WindowsPowerShell', 'Modules')
for (const name of [
  'Microsoft.PowerShell.Operation.Validation',
  'PackageManagement',
  'Pester',
  'PowerShellGet',
  'PSReadLine',
])
  if (existsSync(join(theirs, name))) cpSync(join(theirs, name), join(stock, name), { recursive: true })
const own = join(system, 'system32', 'WindowsPowerShell', 'v1.0', 'Modules')
const PATHS = { 'modules of the image': machine, 'modules of Windows alone': `${stock};${own}` }
for (const folder of machine.split(';'))
  console.log(`  ${folder}: ${existsSync(folder) ? readdirSync(folder).length : 'not there'}`)
console.log(`  ${stock}: ${readdirSync(stock).join(' ')}\n  ${own}: ${readdirSync(own).length}`)

const clean = Object.fromEntries(
  Object.entries(process.env)
    .filter(([name]) => !/^(psmodulepath|psmoduleanalysiscachepath|github_.*|runner_.*|actions_.*)$/i.test(name))
    .map(([name, value]) => [
      name,
      /^path$/i.test(name)
        ? value
            .split(';')
            .filter((folder) => !/PowerShell\\7/i.test(folder))
            .join(';')
        : value,
    ]),
)
let count = 0
const noCache = () => join(root, `no-cache-${++count}`)
const run = (command, { inside, env, cwd, writable = [], limit = 180_000 }) =>
  new Promise((resolve) => {
    mkdirSync(cwd, { recursive: true })
    const [program, ...args] = inside ? guard(command, [cwd, ...writable]) : command
    const began = Date.now()
    let said = ''
    const child = spawn(program, args, {
      cwd,
      env: { ...clean, ...env },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    child.stdout.on('data', (data) => (said += data))
    child.stderr.on('data', (data) => (said += data))
    const end = setTimeout(() => child.kill(), limit)
    child.on('close', (code) => {
      clearTimeout(end)
      resolve({ ms: Date.now() - began, code, said: said.trim(), began })
    })
  })

const work = 'Set-Content -Path made.txt -Value hi; Get-Content made.txt; node --version'
const places = guard ? [false, true] : [false]
for (const [name, modules] of Object.entries(PATHS))
  for (const inside of places)
    for (const time of [1, 2]) {
      const { ms, code, said } = await run([old, '-NoProfile', '-NonInteractive', '-Command', work], {
        inside,
        cwd: join(root, 'work'),
        env: { PSModulePath: modules, PSModuleAnalysisCachePath: noCache() },
      })
      console.log(
        `PowerShell, ${name}, no cache, ${inside ? 'in the guard' : 'outside'}, ${time}: ${ms} ms, exit ${code}: ${said.replace(/\s+/g, ' ').slice(0, 200)}`,
      )
    }

// With a cache, which PowerShell writes only when it runs for more than ten seconds.
for (const [name, modules] of Object.entries(PATHS)) {
  const env = { PSModulePath: modules, PSModuleAnalysisCachePath: noCache() }
  const cwd = join(root, 'work')
  const made = await run(
    [old, '-NoProfile', '-NonInteractive', '-Command', 'Set-Content -Path made.txt -Value hi; Start-Sleep 15'],
    { inside: false, cwd, env },
  )
  console.log(`A cache was written: ${existsSync(env.PSModuleAnalysisCachePath)}, after ${made.ms} ms`)
  for (const inside of places) {
    const { ms, code } = await run([old, '-NoProfile', '-NonInteractive', '-Command', work], { inside, cwd, env })
    console.log(`PowerShell, ${name}, with that cache, ${inside ? 'in the guard' : 'outside'}: ${ms} ms, exit ${code}`)
  }
}

const programs = {
  claude: join(homedir(), '.local', 'bin', 'claude.exe'),
  codex: join(process.env.LOCALAPPDATA, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe'),
}
for (const [name, modules] of Object.entries(PATHS)) {
  for (const which of [0, 1]) {
    const seen = []
    const model = await fakeModel(work, seen)
    const home = join(root, `home-${++count}`).replaceAll('\\', '/')
    for (const folder of ['claude', 'codex']) mkdirSync(join(home, folder), { recursive: true })
    const agent = agents(model.port, home, programs)[which]
    if (!existsSync(agent.command[0])) {
      console.log(`\n${agent.name} is not there: ${agent.command[0]}`)
      continue
    }
    const cwd = join(root, `task-${count}`)
    const env = { ...agent.env, PSModulePath: modules, PSModuleAnalysisCachePath: noCache() }
    const { ms, code, said, began } = await run(agent.command, {
      inside: !!guard,
      cwd,
      env,
      writable: [home, tmpdir()],
    })
    const made = existsSync(join(cwd, 'made.txt')) ? readFileSync(join(cwd, 'made.txt'), 'utf8').trim() : 'NOT THERE'
    console.log(
      `\n== ${agent.name}, ${name}, ${guard ? 'in the guard' : 'without a guard'}: ${ms} ms, exit ${code}, made.txt: ${made}`,
    )
    for (const { at, ...what } of seen) console.log(`   ${at - began} ms: ${JSON.stringify(what).slice(0, 600)}`)
    const lines = said.split(/\r?\n/).filter((line) => /command_execution|tool_result|"result"|rror/.test(line))
    console.log(
      `   ${lines
        .slice(-4)
        .map((line) => line.slice(0, 500))
        .join('\n   ')}`,
    )
    model.close()
  }
}
process.exit(0)
