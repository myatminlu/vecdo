// Where the time goes when a PowerShell starts in the data guard of Windows. Only for the branch that is never merged.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { windowsGuard, windowsGuardState } from '../../../engine/src/guard.ts'
import { windowsHelper } from '../../../engine/src/windows-helper.ts'

const system = process.env.SystemRoot
const old = join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const seven = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe'
const helper = windowsHelper()
const cwd = join(homedir(), 'shell-probe')
mkdirSync(cwd, { recursive: true })
const guard = windowsGuard(helper, join(tmpdir(), 'probe-guard'))
console.log('guard:', JSON.stringify(await windowsGuardState(helper)))
const local = process.env.LOCALAPPDATA

const times = `$p=[Diagnostics.Process]::GetCurrentProcess(); [Console]::Out.WriteLine("begin " + [int]([DateTime]::Now-$p.StartTime).TotalMilliseconds + " ms, cpu " + [int]$p.TotalProcessorTime.TotalMilliseconds + ", pid " + $PID); `
const end = `; $p.Refresh(); [Console]::Out.WriteLine("end " + [int]([DateTime]::Now-$p.StartTime).TotalMilliseconds + " ms, cpu " + [int]$p.TotalProcessorTime.TotalMilliseconds)`
const flags = ['-NoLogo', '-NoProfile', '-NonInteractive']

function run(name, command, { inside = true, env = {}, writable = [], during } = {}) {
  const began = Date.now()
  return new Promise((resolve) => {
    const [program, ...args] = inside ? guard(command, [cwd, ...writable]) : command
    const child = spawn(program, args, { cwd, env: { ...process.env, ...env }, windowsHide: true })
    const lines = []
    const hear = (data) => {
      for (const line of String(data).split(/\r?\n/))
        if (line.trim()) lines.push(`${Date.now() - began}: ${line.trim()}`)
    }
    child.stdout.on('data', hear)
    child.stderr.on('data', hear)
    child.stdin.end()
    const limit = setTimeout(() => child.kill(), 110_000)
    const looks = during?.(began) ?? Promise.resolve()
    child.on('close', async (code) => {
      clearTimeout(limit)
      const ms = Date.now() - began
      await looks
      console.log(`\n== ${name}: ${ms} ms, exit ${code}\n   ${lines.slice(0, 12).join('\n   ').slice(0, 1500)}`)
      resolve(ms)
    })
  })
}

const command = (shell, script, more = []) => [shell, ...flags, ...more, '-Command', script]
const whole = times + '$null = Get-Date' + end

await run('Windows PowerShell outside the guard', command(old, whole), { inside: false })
await run('Windows PowerShell outside the guard, again', command(old, whole), { inside: false })
await run('PowerShell 7 outside the guard', command(seven, whole), { inside: false })
await run('cmd in the guard', [join(system, 'System32', 'cmd.exe'), '/d', '/c', 'echo hello'])
await run('Windows PowerShell in the guard', command(old, whole))
await run('Windows PowerShell in the guard, again', command(old, whole))
await run('Windows PowerShell in the guard, no command of a module', command(old, `${times}$x = 1${end}`))
await run('PowerShell 7 in the guard', command(seven, whole))
await run('PowerShell 7 in the guard, again', command(seven, whole))
await run('Windows PowerShell in the guard, Bypass', command(old, whole, ['-ExecutionPolicy', 'Bypass']))
await run('Windows PowerShell in the guard, its cache of modules in an open folder', command(old, whole), {
  env: { PSModuleAnalysisCachePath: join(cwd, 'ModuleAnalysisCache') },
})
await run('Windows PowerShell in the guard, LOCALAPPDATA\\Microsoft open', command(old, whole), {
  writable: [join(local, 'Microsoft')],
})

// A program of .NET Framework that does nothing, to tell PowerShell from what is under it.
const csc = join(
  system,
  'Microsoft.NET',
  existsSync(join(system, 'Microsoft.NET', 'FrameworkArm64')) ? 'FrameworkArm64' : 'Framework64',
  'v4.0.30319',
  'csc.exe',
)
writeFileSync(join(cwd, 'hello.cs'), 'class A { static void Main() { System.Console.WriteLine("hello"); } }')
if (existsSync(csc)) {
  spawnSync(csc, ['/nologo', `/out:${join(cwd, 'hello.exe')}`, join(cwd, 'hello.cs')], { stdio: 'inherit' })
  await run('.NET Framework, hello, in the guard', [join(cwd, 'hello.exe')])
} else console.log('no csc at', csc)

// What it waits for: the stacks of its threads, twice while it starts.
const kits = 'C:\\Program Files (x86)\\Windows Kits\\10\\Debuggers'
const cdb = ['arm64', 'x64'].map((kind) => join(kits, kind, 'cdb.exe')).find((path) => existsSync(path))
console.log('\ncdb:', cdb ?? 'not there', existsSync(kits) ? readdirSync(kits).join(' ') : '')
const processes = () =>
  JSON.parse(
    execFileSync(
      seven,
      [
        ...flags,
        '-Command',
        "ConvertTo-Json @(Get-Process powershell -ErrorAction Ignore | Select-Object Id, @{n='Cpu';e={[int]$_.TotalProcessorTime.TotalMilliseconds}}, @{n='Threads';e={@($_.Threads | ForEach-Object { \"$($_.Id) $($_.ThreadState) $($_.WaitReason)\" }) -join '; '}})",
      ],
      { encoding: 'utf8' },
    ) || '[]',
  )
const stacks = async (began) => {
  for (const at of [6_000, 25_000, 40_000]) {
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, began + at - Date.now())))
    for (const { Id, Cpu, Threads } of processes()) {
      console.log(`\n-- after ${Date.now() - began} ms: powershell ${Id}, cpu ${Cpu} ms, ${Threads}`)
      if (!cdb) continue
      const said = spawnSync(
        cdb,
        [
          '-pv',
          '-p',
          String(Id),
          '-y',
          `srv*${join(tmpdir(), 'symbols')}*https://msdl.microsoft.com/download/symbols`,
          '-c',
          '~*kn 40;q',
        ],
        { encoding: 'utf8', timeout: 240_000 },
      )
      console.log(
        (said.stdout ?? '')
          .split(/\r?\n/)
          .filter((line) => /^\s*[.#]?\s*\d+\s+Id:|^[0-9a-f]{2} |Call Site/.test(line))
          .join('\n')
          .slice(0, 14_000),
      )
    }
  }
}
await run('Windows PowerShell in the guard, looked at', command(old, whole), { during: stacks })

const events = `$since=(Get-Date).AddMinutes(-20); foreach ($log in 'System','Application','Microsoft-Windows-PowerShell/Operational','Microsoft-Windows-CAPI2/Operational','Microsoft-Windows-Windows Defender/Operational','Microsoft-Windows-AppXDeployment/Operational') { "## $log"; Get-WinEvent -FilterHashtable @{LogName=$log; StartTime=$since} -ErrorAction Ignore | Group-Object ProviderName, Id | Sort-Object Count -Descending | Select-Object -First 8 | ForEach-Object { "$($_.Count) $($_.Name): $(($_.Group[0].Message -split '\\n')[0..2] -join ' ')" } }`
console.log(`\n${spawnSync(seven, [...flags, '-Command', events], { encoding: 'utf8' }).stdout.slice(0, 6000)}`)
process.exit(0)
