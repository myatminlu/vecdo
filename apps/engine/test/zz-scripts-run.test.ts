import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import { concernsOf } from '../src/policy.ts'
import { registersStart, startsByPlace } from '../src/windows-later.ts'

/** Vitest shows nothing of a test that passes. */
const say = (text: string) => appendFileSync('probe-log.txt', `${text}\n`)

// Only for a probe on Windows: whether what Vecdo takes for a script of the project really runs that way there. Each
// script only writes a file `ran` into a temporary folder, and for Vecdo's reading the same names hold a push.
const RUNS = {
  powershell: [
    '.\\x.ps1', 'scripts\\x.ps1', 'scripts/x.ps1', '. scripts\\x.ps1', '& "scripts\\x.ps1"', '.\\x', 'scripts\\x', '. "$PWD\\x.ps1"',
    'scripts\\y.cmd', '.\\y', 'cmd /c y', 'pwsh x.ps1', 'pwsh -File x.ps1', 'powershell scripts\\x', 'powershell x.ps1', 'x.ps1', 'Import-Module .\\x.psm1', 'Import-Module x.psm1',
    'using module .\\x.psm1', 'Import-Module .\\mod', 'Import-Module .\\man', 'Import-Module .\\man\\man.psd1', 'Import-Module mod\\mod.psm1', 'Import-Module mod/mod.psm1', 'Import-Module Pester',
    '.\\z.sh', './z.sh', 'scripts\\z.sh', 'ii .\\y.bat', 'Invoke-Item y.bat', 'Start-Process .\\y.bat', 'Start-Process y.bat', 'Start-Process y', 'Invoke-Item y', 'y', 'y.bat', 'ii scripts\\y.cmd', 'saps scripts\\y.cmd -Wait', 'explorer.exe .\\y.bat', 'ii .\\z.sh',
  ],
  cmd: ['scripts\\y.cmd', 'scripts\\y', 'y', 'call y', 'y.bat a', 'powershell scripts\\x.ps1', 'scripts/y', 'x.ps1', '.\\z.sh', 'z.sh', 'start z.sh', 'start y.bat', 'start "" scripts\\y.cmd', 'explorer y.bat'],
  sh: ['cmd //c y', 'cmd //c "y"', 'cmd.exe //d //s //c "y"', 'cmd /c y', 'pwsh scripts/x.ps1', 'scripts/y.cmd', './y.bat', './y', 'powershell.exe -File scripts/x.ps1'],
}
const fill = (folder: string, ps: string, cmd: string, sh: string) => {
  const files = {
    'x.ps1': ps, 'x.psm1': ps, 'scripts/x.ps1': ps, 'scripts/y.cmd': cmd, 'y.bat': cmd, 'mod/mod.psm1': ps,
    'man/man.psd1': "@{\r\n  RootModule = 'inner.psm1'\r\n  ModuleVersion = '1.0'\r\n}", 'man/inner.psm1': ps, 'z.sh': sh, 'scripts/z.sh': sh,
  }
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, name)), { recursive: true })
    writeFileSync(join(folder, name), text)
  }
}
const start = (dialect: string, line: string, cwd: string) =>
  dialect === 'cmd'
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', `"${line}"`], { cwd, windowsVerbatimArguments: true, timeout: 60_000 })
    : dialect === 'sh'
      ? spawnSync('C:\\Program Files\\Git\\bin\\bash.exe', ['-c', line], { cwd, timeout: 60_000 })
      : spawnSync(dialect, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', line], { cwd, timeout: 60_000 })

test('the places where Windows starts something by itself are those that Vecdo knows', () => {
  const ask = (shell: string, text: string) => String(spawnSync(shell, ['-NoProfile', '-NonInteractive', '-Command', text], { timeout: 60_000 }).stdout).split(/\r?\n/).filter(Boolean)
  const unknown: string[] = []
  for (const shell of ['powershell', 'pwsh']) {
    for (const path of ask(shell, '$PROFILE.CurrentUserCurrentHost, $PROFILE.CurrentUserAllHosts, $PROFILE.AllUsersCurrentHost, $PROFILE.AllUsersAllHosts')) {
      say(`PROFILE ${shell} ${path} ${startsByPlace(path)}`)
      if (startsByPlace(path) !== 'powershell') unknown.push(path)
    }
    for (const path of ask(shell, "[Environment]::GetFolderPath('Startup'), [Environment]::GetFolderPath('CommonStartup')")) {
      say(`STARTUP ${shell} ${path} ${startsByPlace(`${path}\\x.cmd`)}`)
      if (startsByPlace(`${path}\\x.cmd`) !== 'cmd') unknown.push(path)
    }
  }
  const folder = mkdtempSync(join(tmpdir(), 'reg-'))
  spawnSync('reg.exe', ['export', 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run', join(folder, 'run.reg'), '/y'])
  const run = readFileSync(join(folder, 'run.reg'), 'utf8')
  say(`REG ${registersStart(run)} ${JSON.stringify(run.replaceAll('\0', '').slice(0, 160))}`)
  if (!registersStart(run)) unknown.push('run.reg')
  for (const line of ['assoc .sh', 'assoc .ps1', 'ftype sh_auto_file', 'ftype Microsoft.PowerShellScript.1'])
    say(`${line}: ${String(spawnSync('cmd.exe', ['/d', '/c', line]).stdout).trim()}`)
  expect(unknown).toEqual([])
}, 300_000)

test('what runs is what Vecdo reads', () => {
  const [real, read] = [mkdtempSync(join(tmpdir(), 'runs-')), mkdtempSync(join(tmpdir(), 'reads-'))]
  const mark = join(real, 'ran')
  fill(real, `Set-Content -LiteralPath '${mark}' 1`, `@echo 1> "${mark}"\r\n`, `echo 1 > '${mark.replaceAll('\\', '/')}'\n`)
  fill(read, 'git push', 'git push', 'git push')
  const wrong: string[] = []
  for (const shell of ['powershell', 'pwsh', 'cmd', 'sh'] as const) {
    const dialect = shell === 'pwsh' ? 'powershell' : shell
    for (const line of RUNS[dialect]) {
      rmSync(mark, { force: true })
      const done = start(shell, line, real)
      // What another program opens may take a while.
      for (let n = 0; n < 12 && !existsSync(mark) && /\.sh|^(ii|start|saps|explorer|invoke-item)/i.test(line); n++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500)
      const ran = existsSync(mark)
      const said = concernsOf(line, read, undefined, 0, false, dialect).map(({ title, unread }) => `${title}${unread ? ' [listed]' : ''}`)
      say(`${shell}\t${ran ? 'RAN ' : 'not '}\t${said.length > 0 ? 'asked' : 'free '}\t${line}\t${ran ? '' : String(done.stderr).split('\n')[0]?.slice(0, 120)}`)
      if (ran && said.length === 0) wrong.push(`${shell}: ${line}`)
    }
  }
  expect(wrong).toEqual([])
}, 1_200_000)
