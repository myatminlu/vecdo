// Which line, started how, makes cmd.exe end with 0xC0000008 in the guard of Windows. Never merged.
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { windowsGuard, windowsGuardState } from '../../../engine/src/guard.ts'
import { windowsHelper } from '../../../engine/src/windows-helper.ts'

const cmd = join(process.env.SystemRoot, 'System32', 'cmd.exe')
const root = join(homedir(), 'cmds')
mkdirSync(root, { recursive: true })
const helper = windowsHelper()
console.log(`guard: ${JSON.stringify(await windowsGuardState(helper))}`)
const guard = windowsGuard(helper, join(tmpdir(), 'probe-guard'))

const LINES = {
  nothing: 'exit 0',
  'echo > file': 'echo hi>f.txt',
  'echo > file 2>&1': 'echo hi>f.txt 2>&1',
  'echo > nul': 'echo hi>nul',
  'echo 2>&1': 'echo hi 2>&1',
  'echo < nul': 'echo hi<nul',
  'program > nul': 'chcp.com 65001 >nul',
  'program > file': 'whoami.exe >f.txt',
  'program > file 2>&1': 'whoami.exe >f.txt 2>&1',
  'program 2> file': 'whoami.exe 2>f.txt',
  'program 2>&1': 'whoami.exe 2>&1',
  'as Claude Code': 'chcp.com 65001 >nul & whoami.exe >f.txt 2>&1',
  'in a block': '(whoami.exe) >f.txt 2>&1',
  'exit after it': 'whoami.exe >f.txt 2>&1 & exit 0',
  'in another cmd': `${cmd} /d /s /c "whoami.exe >f.txt 2>&1"`,
}
writeFileSync(
  join(root, 'nested.mjs'),
  `import { spawn } from 'node:child_process'
import { openSync } from 'node:fs'
const lines = ${JSON.stringify(LINES)}
const file = () => openSync('out.txt', 'w')
const ways = { ignore: () => 'ignore', pipe: () => 'pipe', 'pipe in, rest ignored': () => ['pipe', 'ignore', 'ignore'], 'nothing in, pipes out': () => ['ignore', 'pipe', 'pipe'], files: () => ['ignore', file(), file()] }
const code = (line, stdio, more = {}) => new Promise((resolve) => {
  const child = spawn(${JSON.stringify(cmd)}, ['/d', '/s', '/c', '"' + line + '"'], { stdio, windowsVerbatimArguments: true, windowsHide: true, ...more })
  child.stdin?.end()
  child.on('error', (error) => resolve(error.message))
  child.on('close', (code) => resolve(code === null ? 'none' : '0x' + (code >>> 0).toString(16)))
})
for (const [name, line] of Object.entries(lines)) {
  const said = []
  for (const [way, stdio] of Object.entries(ways)) said.push(way + ' ' + (await code(line, stdio())))
  said.push('detached ' + (await code(line, 'ignore', { detached: true })))
  said.push('shown ' + (await code(line, 'ignore', { windowsHide: false })))
  console.log(name.padEnd(22) + said.join(' | '))
}
`,
)
const run = (command, inside) =>
  new Promise((resolve) => {
    const [program, ...args] = inside ? guard(command, [root]) : command
    let said = ''
    const child = spawn(program, args, { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout.on('data', (data) => (said += data))
    child.stderr.on('data', (data) => (said += data))
    child.on('close', (code) => resolve({ code, said: said.trim() }))
  })
for (const inside of [false, true]) {
  const { said } = await run([process.execPath, join(root, 'nested.mjs')], inside)
  console.log(`\n${inside ? 'In the guard' : 'Outside'}:\n   ${said.replace(/\r?\n/g, '\n   ')}`)
}

// What Windows holds a program in the guard to, beside one outside.
const waits = [join(process.env.SystemRoot, 'System32', 'ping.exe'), '-n', '40', '127.0.0.1']
const outside = spawn(waits[0], waits.slice(1), { stdio: 'ignore', windowsHide: true })
const [program, ...args] = guard([process.execPath, '-e', 'setTimeout(() => {}, 40000)'], [root])
const inside = spawn(program, args, { cwd: root, stdio: 'ignore', windowsHide: true })
await new Promise((resolve) => setTimeout(resolve, 4_000))
const script = `$node = Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq ${inside.pid} } | Select-Object -First 1; foreach ($id in ${outside.pid}, $node.ProcessId) { "== $id"; Get-ProcessMitigation -Id $id | ForEach-Object { $_.PSObject.Properties | ForEach-Object { $name = $_.Name; $_.Value.PSObject.Properties | Where-Object { "$($_.Value)" -match 'ON|True' } | ForEach-Object { "$name.$($_.Name)=$($_.Value)" } } } }`
const said = spawnSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' })
console.log(`\nMitigations:\n${said.stdout}${said.stderr.slice(0, 600)}`)
outside.kill()
inside.kill()
process.exit(0)
