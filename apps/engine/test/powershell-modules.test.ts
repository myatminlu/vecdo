import { execFileSync, spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { cleanEnv } from '../src/agent-process.ts'
import { startEngine } from '../src/engine.ts'
import { windowsGuard, windowsHasGuard } from '../src/guard.ts'
import { foundProgram, windowsPowerShell, withoutModulesOfPowerShell7 } from '../src/platform.ts'
import { jobbed, windowsHelper } from '../src/windows-helper.ts'
import { memorySecrets, temporaryFolder } from './helpers.ts'

// A terminal of PowerShell 7 puts its own modules first in PSModulePath, and what it starts gets them, like Vecdo and its
// engine. Windows PowerShell cannot load them: then the installer of Claude Code had no Get-FileHash (the probe of
// 2026-12-12), and so would every Windows PowerShell that the engine, an agent, a check or a terminal starts.

test('PSModulePath keeps all but the folders that a PowerShell 7 puts first for itself', () => {
  const homes = [
    'C:\\Program Files\\PowerShell\\7',
    'C:\\Program Files\\WindowsApps\\Microsoft.PowerShell_7.5.4.0_x64__8w',
  ]
  const looked: string[] = []
  const isItsHome = (folder: string) => {
    looked.push(folder)
    return homes.includes(folder)
  }
  const options = { programFiles: 'C:\\Program Files', profile: 'C:\\Users\\me', isItsHome }
  const sevens = [
    'C:\\Users\\me\\OneDrive\\Documents\\PowerShell\\Modules',
    'c:\\program files\\powershell\\modules\\',
    'C:\\Program Files\\PowerShell\\7\\Modules',
  ]
  const store = 'C:\\Program Files\\WindowsApps\\Microsoft.PowerShell_7.5.4.0_x64__8w\\Modules'
  const own = [
    'C:\\Users\\me\\OneDrive\\Documents\\WindowsPowerShell\\Modules',
    'C:\\Program Files\\WindowsPowerShell\\Modules',
    // Of an app, also when it is named like the folders of PowerShell 7.
    'C:\\Program Files (x86)\\Microsoft SQL Server\\150\\Tools\\PowerShell\\Modules\\',
    '%SystemRoot%\\system32\\WindowsPowerShell\\v1.0\\Modules',
    '\\\\server\\share\\Modules',
    'C:\\WINDOWS\\system32\\WindowsPowerShell\\v1.0\\Modules',
  ]
  expect(withoutModulesOfPowerShell7([...sevens, ...own.slice(0, 3), store, ...own.slice(3)].join(';'), options)).toBe(
    own.join(';'),
  )
  // The folder on another computer is never looked at, nor one that is no folder of modules.
  expect(looked.some((folder) => folder.startsWith('\\\\'))).toBe(false)
  expect(looked.some((folder) => folder.includes('%'))).toBe(false)
  // Without them Windows PowerShell takes its own.
  expect(withoutModulesOfPowerShell7(sevens.join(';'), options)).toBeUndefined()
  expect(withoutModulesOfPowerShell7(undefined, options)).toBeUndefined()
  expect(withoutModulesOfPowerShell7(own.join(';'), options)).toBe(own.join(';'))
})

// vecdo-windows.exe, which CI builds on Windows. The guard only where Windows has it, like in the job "Windows guard".
const helper = windowsHelper()
const guarded = helper !== null && (await windowsHasGuard(helper))
const pwsh = process.platform === 'win32' ? foundProgram('pwsh') : null

test.runIf(process.env.VECDO_EXPECT_GUARD === '1')('PowerShell 7 is there for the test of the guard', () => {
  expect(pwsh).not.toBeNull()
})

test.runIf(helper !== null && pwsh !== null)(
  'started from a terminal of PowerShell 7, a task shell has the modules of its own PowerShell, outside the guard and in it',
  async () => {
    const seven = pwsh as string
    // What a terminal of PowerShell 7 gives what it starts.
    const terminal = execFileSync(
      seven,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', '$env:PSModulePath'],
      {
        encoding: 'utf8',
        windowsHide: true,
      },
    ).trim()
    console.log(`PSModulePath of a terminal of PowerShell 7: ${terminal}`)
    expect(terminal.toLowerCase()).toContain(join(dirname(seven), 'Modules').toLowerCase())
    vi.stubEnv('PSModulePath', terminal)
    onTestFinished(() => void vi.unstubAllEnvs())
    const engine = await startEngine(
      join(temporaryFolder(), 'vecdo'),
      { echo: echoAdapter(), claude: echoAdapter(), codex: echoAdapter(), antigravity: echoAdapter() },
      { guard: (command) => command, secrets: memorySecrets() },
    )
    onTestFinished(() => engine.close())
    console.log(`PSModulePath of the engine: ${process.env.PSModulePath ?? '(none)'}`)

    const script = [
      "$ErrorActionPreference = 'Stop'",
      '$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath "$env:SystemRoot\\System32\\cmd.exe").Hash',
      '"$($PSVersionTable.PSVersion.Major)|$($hash.Length)|$((Get-Command Get-FileHash).Module.ModuleBase)|$env:PSModulePath"',
    ].join('\n')
    const encoded = Buffer.from(script, 'utf16le').toString('base64')
    const guard = guarded ? windowsGuard(helper as string, join(temporaryFolder(), 'policies')) : null
    const run = (shell: string, place: 'guard' | 'job') => {
      const line = [shell, '-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded]
      // As an agent's CLI runs its commands in the guard, and as run_outside_guard runs them, in a job of the helper.
      const [file = '', ...args] = place === 'guard' && guard ? guard(line, []) : jobbed(line, helper)
      const env = place === 'guard' ? cleanEnv({}) : process.env
      const ran = spawnSync(file, args, { encoding: 'utf8', windowsHide: true, env, timeout: 120_000 })
      const said = `${ran.stdout}${ran.stderr}`.trim()
      console.log(`${shell} in the ${place}: exit ${ran.status}: ${said}`)
      const [major = '', length = '', base = '', modules = ''] = ran.stdout.trim().split('|')
      return { status: ran.status, major, length, base: base.toLowerCase(), modules: modules.toLowerCase().split(';') }
    }
    // Where each has its own Get-FileHash: in the folder of its program.
    const windows = dirname(windowsPowerShell()).toLowerCase()
    const sevensHome = dirname(seven).toLowerCase()
    const sevens = join(sevensHome, 'modules')
    console.log(`The guard of Windows is ${guarded ? 'there' : 'not there'}`)
    for (const place of guarded ? (['job', 'guard'] as const) : (['job'] as const)) {
      const old = run(windowsPowerShell(), place)
      expect(old).toMatchObject({ status: 0, major: '5', length: '64' })
      expect(old.base.slice(0, windows.length)).toBe(windows)
      // PowerShell 7 puts its own first again.
      const newer = run(seven, place)
      expect(newer).toMatchObject({ status: 0, major: '7', length: '64' })
      expect(newer.base.slice(0, sevensHome.length)).toBe(sevensHome)
      expect(newer.modules).toContain(sevens)
      // Outside the guard, as the same user, all its folders again, in their order.
      if (place === 'job') expect(newer.modules.slice(0, 3)).toEqual(terminal.toLowerCase().split(';').slice(0, 3))
    }
  },
  300_000,
)
