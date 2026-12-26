// Claude Code in the guard of Windows with and without its own switch that leaves out its cmd.exe: what each command
// gives back, with PowerShell 7 and with the one of Windows alone. Never merged.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve as whole } from 'node:path'
import { pathToFileURL } from 'node:url'
import { agents, fakeModel } from './model.mjs'

const load = (name) => import(pathToFileURL(join(whole('apps/engine'), 'src', name)).href)
const { windowsGuard, windowsGuardState } = await load('guard.ts')
const { windowsHelper } = await load('windows-helper.ts')
const old = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const root = join(homedir(), 'mend')
mkdirSync(root, { recursive: true })
const helper = windowsHelper()
console.log(`guard: ${JSON.stringify(await windowsGuardState(helper))}`)
const guard = windowsGuard(helper, join(tmpdir(), 'probe-guard'))
const clean = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !/^(github_.*|runner_.*|actions_.*)$/i.test(name)),
)
spawnSync(old, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'irm https://claude.ai/install.ps1 | iex'], {
  stdio: 'ignore',
})
const claude = join(homedir(), '.local', 'bin', 'claude.exe')
console.log(`Claude Code: ${spawnSync(claude, ['--version'], { encoding: 'utf8' }).stdout}`)

const COMMANDS = {
  works: 'exit 0',
  'ends with 3': 'exit 3',
  'an error': 'Get-Item C:\\not-there',
  'a program that fails': 'node -e "process.exit(5)"',
  'files and a program':
    "'made here' | Out-File -Encoding utf8 made.txt; Get-Content made.txt; node --version; node -e \"require('fs').writeFileSync('b.txt','b')\"; Get-ChildItem -Name",
  'letters of PowerShell': "Write-Output 'မြန်မာ é ✓'",
  'letters of a program': 'node -e "console.log(\'\\u1019\\u103c\\u1014\\u103a\\u1019\\u102c \\u00e9 \\u2713\')"',
  'both outputs': "node -e \"console.log('out'); console.error('err')\"",
  'a script of npm': 'npm --version; npm run --silent say',
  'cmd that writes': 'cmd /c "echo hi > c.txt"; "code $LASTEXITCODE"; Get-Content c.txt',
  'a long line': `$x = '${'a'.repeat(15_000)}'; $x.Length`,
  'much output': '1..4000 | ForEach-Object { "line $_" }',
}

let count = 0
async function one(name, command, { inside, mended }) {
  const seen = []
  const model = await fakeModel(command, seen, ['PowerShell'])
  const home = join(root, `home-${++count}`).replaceAll('\\', '/')
  const cwd = join(root, `task-${count}`)
  for (const folder of [join(home, 'claude'), cwd]) mkdirSync(folder, { recursive: true })
  writeFileSync(
    join(cwd, 'package.json'),
    JSON.stringify({ name: 'try', scripts: { say: 'echo from npm > n.txt && node -e "console.log(1+1)"' } }),
  )
  const [agent] = agents(model.port, home, { claude, codex: claude })
  const line = inside ? guard(agent.command, [cwd, home, tmpdir()]) : agent.command
  const env = { ...clean, ...agent.env, ...(mended ? { CLAUDE_CODE_DISABLE_WINDOWS_SHELL_LAUNCHER: '1' } : {}) }
  const began = Date.now()
  const said = await new Promise((resolve) => {
    let text = ''
    const child = spawn(line[0], line.slice(1), { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => (text += data))
    const end = setTimeout(() => child.kill(), 150_000)
    child.on('close', () => {
      clearTimeout(end)
      resolve(text)
    })
  })
  model.close()
  const result = seen.find((one) => one.result)
  const text = result
    ? `${result.error ? 'FAILED' : 'ok    '} ${result.result.slice(0, 330)}`
    : `nothing: ${said.slice(-400)}`
  return `   ${name.padEnd(22)} ${String(Date.now() - began).padStart(6)} ms ${text}`
}

async function all(title, how, names = Object.keys(COMMANDS)) {
  const lines = []
  const left = [...names.entries()]
  await Promise.all(
    [1, 2, 3].map(async () => {
      for (let next = left.shift(); next; next = left.shift())
        lines[next[0]] = await one(next[1], COMMANDS[next[1]], how)
    }),
  )
  console.log(`\n${title}\n${lines.join('\n')}`)
}

// So that what follows does not wait 18 seconds for each PowerShell: both write down once which modules there are.
const seven = 'C:\\Program Files\\PowerShell\\7'
await Promise.all(
  [old, join(seven, 'pwsh.exe')].map(
    (shell) =>
      new Promise((resolve) =>
        spawn(shell, ['-NoProfile', '-Command', 'Get-NoSuchThing; Start-Sleep 25'], { stdio: 'ignore' })
          .on('close', resolve)
          .on('error', resolve),
      ),
  ),
)
const few = [
  'works',
  'ends with 3',
  'files and a program',
  'letters of a program',
  'a script of npm',
  'cmd that writes',
]
await all('PowerShell 7, in the guard, as it is', { inside: true }, few)
await all('PowerShell 7, in the guard, without its cmd.exe', { inside: true, mended: true })
try {
  renameSync(seven, `${seven}-away`)
} catch (error) {
  console.log(`PowerShell 7 stays: ${error.message}`)
}
console.log(`PowerShell 7 is ${existsSync(seven) ? 'there' : 'away'}`)
await all('PowerShell of Windows, outside, as it is', { inside: false }, few)
await all('PowerShell of Windows, in the guard, as it is', { inside: true }, few)
await all('PowerShell of Windows, in the guard, without its cmd.exe', { inside: true, mended: true })
process.exit(0)
