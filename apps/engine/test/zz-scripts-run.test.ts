import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import { concernsOf } from '../src/policy.ts'

/** Vitest shows nothing of a test that passes. */
const say = (text: string) => appendFileSync('probe-log.txt', `${text}\n`)

// Only for a probe on Windows: whether what Vecdo takes for a script of the project really runs that way there. Each
// script only writes a file `ran` into a temporary folder, and for Vecdo's reading the same names hold a push.
const RUNS = {
  powershell: [
    '.\\x.ps1', 'scripts\\x.ps1', 'scripts/x.ps1', '. scripts\\x.ps1', '& "scripts\\x.ps1"', '.\\x', 'scripts\\x', '. "$PWD\\x.ps1"',
    'scripts\\y.cmd', '.\\y', 'cmd /c y', 'pwsh x.ps1', 'pwsh -File x.ps1', 'powershell scripts\\x', 'powershell x.ps1', 'x.ps1', 'Import-Module .\\x.psm1', 'Import-Module x.psm1',
    'using module .\\x.psm1', 'Import-Module .\\mod', 'Import-Module .\\man', 'Import-Module .\\man\\man.psd1', 'Import-Module mod\\mod.psm1', 'Import-Module mod/mod.psm1', 'Import-Module Pester',
  ],
  cmd: ['scripts\\y.cmd', 'scripts\\y', 'y', 'call y', 'y.bat a', 'powershell scripts\\x.ps1', 'scripts/y', 'x.ps1'],
  sh: ['cmd //c y', 'cmd //c "y"', 'cmd.exe //d //s //c "y"', 'cmd /c y', 'pwsh scripts/x.ps1', 'scripts/y.cmd', './y.bat', './y', 'powershell.exe -File scripts/x.ps1'],
}
const fill = (folder: string, ps: string, cmd: string) => {
  const files = {
    'x.ps1': ps, 'x.psm1': ps, 'scripts/x.ps1': ps, 'scripts/y.cmd': cmd, 'y.bat': cmd, 'mod/mod.psm1': ps,
    'man/man.psd1': "@{\r\n  RootModule = 'inner.psm1'\r\n  ModuleVersion = '1.0'\r\n}", 'man/inner.psm1': ps,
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

test('what runs is what Vecdo reads', () => {
  const [real, read] = [mkdtempSync(join(tmpdir(), 'runs-')), mkdtempSync(join(tmpdir(), 'reads-'))]
  const mark = join(real, 'ran')
  fill(real, `Set-Content -LiteralPath '${mark}' 1`, `@echo 1> "${mark}"\r\n`)
  fill(read, 'git push', 'git push')
  const wrong: string[] = []
  for (const shell of ['powershell', 'pwsh', 'cmd', 'sh'] as const) {
    const dialect = shell === 'pwsh' ? 'powershell' : shell
    for (const line of RUNS[dialect]) {
      rmSync(mark, { force: true })
      const done = start(shell, line, real)
      const ran = existsSync(mark)
      const said = concernsOf(line, read, undefined, 0, false, dialect).map(({ title, unread }) => `${title}${unread ? ' [listed]' : ''}`)
      say(`${shell}\t${ran ? 'RAN ' : 'not '}\t${said.length > 0 ? 'asked' : 'free '}\t${line}\t${ran ? '' : String(done.stderr).split('\n')[0]?.slice(0, 120)}`)
      if (ran && said.length === 0) wrong.push(`${shell}: ${line}`)
    }
  }
  expect(wrong).toEqual([])
}, 1_200_000)
