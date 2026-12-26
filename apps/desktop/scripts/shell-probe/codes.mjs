// Where the exit code 8 comes from that Claude Code sees for every command in the guard of Windows: which processes
// ran, by the audit of Windows, and with which code each ended. With older versions, and Node.js in its place. Never merged.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve as whole } from 'node:path'
import { pathToFileURL } from 'node:url'
import { agents, fakeModel } from './model.mjs'

// The engine whose guard it is, like that of 0.1.7.
const engine = whole(process.env.ENGINE ?? 'apps/engine')
const load = (name) => import(pathToFileURL(join(engine, 'src', name)).href)
const { windowsGuard, windowsGuardState } = await load('guard.ts')
const { windowsHelper } = await load('windows-helper.ts')
console.log(`the guard of ${engine}`)
const system = process.env.SystemRoot
const old = join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const root = join(homedir(), 'codes')
mkdirSync(root, { recursive: true })
const helper = windowsHelper()
console.log(`guard: ${JSON.stringify(await windowsGuardState(helper))}`)
const guard = windowsGuard(helper, join(tmpdir(), 'probe-guard'))
const clean = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !/^(github_.*|runner_.*|actions_.*)$/i.test(name)),
)
let count = 0
const run = (command, { inside, env = {}, cwd = join(root, 'own'), writable = [] }) =>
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
    const end = setTimeout(() => child.kill(), 120_000)
    child.on('close', (code) => {
      clearTimeout(end)
      resolve({ ms: Date.now() - began, code, said })
    })
  })

const audit = (since) =>
  spawnSync(
    old,
    [
      '-NoProfile',
      '-Command',
      `Get-WinEvent -FilterHashtable @{LogName='Security'; Id=4688,4689; StartTime=[DateTimeOffset]::FromUnixTimeMilliseconds(${since}).LocalDateTime} -ErrorAction Ignore | Sort-Object RecordId | ForEach-Object { $x=[xml]$_.ToXml(); $d=@{}; $x.Event.EventData.Data | ForEach-Object { $d[$_.Name]=$_.'#text' }; if ($_.Id -eq 4688) { "start $($d.NewProcessId) from $($d.ProcessId) $($d.NewProcessName) :: $($d.CommandLine)" } else { "end $($d.ProcessId) code $($d.Status) $($d.ProcessName)" } }`,
    ],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  )
    .stdout.split(/\r?\n/)
    .filter(
      (line) =>
        !/svchost|MsMpEng|Runner\.|WmiPrvSE|conhost|MpCmdRun|SearchProtocol|backgroundTask|dllhost|taskhostw/i.test(
          line,
        ),
    )
    .map((line) => `     ${line.slice(0, 700)}`)
    .join('\n')

for (const kind of ['Process Creation', 'Process Termination'])
  spawnSync('auditpol', ['/set', `/subcategory:${kind}`, '/success:enable'], { stdio: 'inherit' })
spawnSync('reg', [
  'add',
  'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System\\Audit',
  '/v',
  'ProcessCreationIncludeCmdLine_Enabled',
  '/t',
  'REG_DWORD',
  '/d',
  '1',
  '/f',
])
spawnSync('wevtutil', ['sl', 'Security', '/ms:268435456'])

// Node.js in the place of Claude Code: a program in the guard that starts a PowerShell.
writeFileSync(
  join(root, 'nested.mjs'),
  `import { spawn } from 'node:child_process'
import { openSync } from 'node:fs'
for (const [name, options] of Object.entries({ pipes: {}, detached: { detached: true }, file: { stdio: ['ignore', openSync('out.txt', 'w'), 'pipe'] }, job: { windowsHide: true, detached: false } }))
  await new Promise((resolve) => spawn(${JSON.stringify(old)}, ['-NoProfile', '-NonInteractive', '-Command', 'exit 0'], options).on('close', (code) => { console.log(name + ': exit ' + code); resolve() }))
`,
)
const nested = await run([process.execPath, join(root, 'nested.mjs')], { inside: true })
console.log(`Node.js that starts PowerShell in the guard:\n   ${nested.said.trim().replace(/\n/g, '\n   ')}`)

const versions = process.argv.slice(2)
for (const version of versions) {
  const claude = join(root, `claude-${version}.exe`)
  const installed = spawnSync(
    old,
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      `& ([scriptblock]::Create((irm https://claude.ai/install.ps1))) ${version}; Copy-Item (Join-Path $HOME '.local\\bin\\claude.exe') '${claude}' -Force`,
    ],
    { encoding: 'utf8' },
  )
  if (!existsSync(claude)) {
    console.log(`${version} did not install: ${`${installed.stdout}${installed.stderr}`.slice(-300)}`)
    continue
  }
  for (const inside of version === versions[0] ? [true, false] : [true]) {
    const seen = []
    const model = await fakeModel('exit 0', seen, ['PowerShell'])
    const home = join(root, `home-${++count}`).replaceAll('\\', '/')
    mkdirSync(join(home, 'claude'), { recursive: true })
    const [agent] = agents(model.port, home, { claude, codex: claude })
    const since = Date.now()
    const { ms, said } = await run(agent.command, {
      inside,
      env: agent.env,
      cwd: join(root, `task-${count}`),
      writable: [home, tmpdir()],
    })
    const result = seen.find((one) => one.result)
    const says = /"claude_code_version":"([^"]+)"/.exec(said)?.[1]
    console.log(
      `\nClaude Code ${version} (${says}), ${inside ? 'in the guard' : 'outside'}, ${ms} ms: ${JSON.stringify(result ?? seen)}`,
    )
    if (!result) console.log(`   ${said.slice(-500)}`)
    model.close()
    if (version === versions[0]) {
      await new Promise((resolve) => setTimeout(resolve, 2_000))
      console.log(audit(since))
    }
  }
}
process.exit(0)
