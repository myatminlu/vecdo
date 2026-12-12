import { spawnSync } from 'node:child_process'
import { accessSync, constants, existsSync, lstatSync } from 'node:fs'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { windowsGuard, windowsHasGuard } from '../src/guard.ts'
import {
  findOnPath,
  findPrograms,
  foundProgram,
  powerShell,
  startsInHelper,
  windowsPowerShell,
} from '../src/platform.ts'
import { isAppExecutionAlias, windowsHelper } from '../src/windows-helper.ts'
import { temporaryFolder } from './helpers.ts'

// A probe, not a test to keep: the friend's exact case, PowerShell from the Microsoft Store (9MZ1SNWT0N5D), whose pwsh.exe
// in WindowsApps is an App Execution Alias. Every fact is a PROBE line, and a failed check does not stop the others.

const helper = windowsHelper()
const guarded = helper !== null && (await windowsHasGuard(helper))
const apps = join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WindowsApps')
const alias = join(apps, 'pwsh.exe')
const script = [
  '-NoProfile',
  '-NonInteractive',
  '-Command',
  '"ran " + $PSVersionTable.PSVersion.ToString() + " from " + $PSHOME',
]

const run = (command: string[], env: NodeJS.ProcessEnv = process.env) => {
  const [file = '', ...args] = command
  return spawnSync(file, args, { encoding: 'utf8', windowsHide: true, timeout: 60_000, env })
}
const said = (result: ReturnType<typeof run>) =>
  `exit ${result.status}${result.error ? ` ${result.error.message}` : ''}: ${`${result.stdout ?? ''}${result.stderr ?? ''}`.trim().slice(0, 1500)}`

test.runIf(guarded)(
  'PROBE the pwsh.exe of PowerShell from the Store, in the guard, in a job and plain',
  () => {
    const there = lstatSync(alias, { throwIfNoEntry: false }) !== undefined
    let access = 'yes'
    try {
      accessSync(alias, constants.X_OK)
    } catch (error) {
      access = `no: ${(error as Error).message}`
    }
    console.log(
      `PROBE store pwsh at ${alias}: lstat ${there ? 'there' : 'not there'}, existsSync ${existsSync(alias)}, accessSync X_OK ${access}`,
    )
    if (!there) {
      console.log('PROBE store pwsh: not installed, so msstore did not work on this runner; stop here')
      expect(there).toBe(true)
      return
    }
    console.log(`PROBE reparse-tag: ${said(run([helper as string, 'reparse-tag', alias]))}`)
    console.log(`PROBE isAppExecutionAlias: ${isAppExecutionAlias(alias)}`)

    console.log(`PROBE store pwsh plain: ${said(run([alias, ...script]))}`)
    console.log(
      `PROBE store pwsh in a job of the helper: ${said(run([helper as string, 'run', '--', alias, ...script]))}`,
    )
    const guard = windowsGuard(helper as string, join(temporaryFolder(), 'policies'))
    const inGuard = run(guard([alias, ...script], []))
    console.log(`PROBE store pwsh in the guard: ${said(inGuard)}`)

    // What the engine and an agent in the guard find with the Store's folder first on PATH, like the friend's.
    const env = { ...process.env, PATH: `${apps};${process.env.PATH ?? ''}` }
    const where = run(guard([join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'where.exe'), 'pwsh'], []), env)
    console.log(`PROBE guarded where pwsh, the Store's folder first: ${said(where)}`)
    console.log(
      `PROBE plain where pwsh, the Store's folder first: ${said(run([join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'where.exe'), 'pwsh'], env))}`,
    )
    const saved = process.env.PATH
    onTestFinished(() => {
      process.env.PATH = saved
      findPrograms()
    })
    process.env.PATH = env.PATH
    findPrograms()
    console.log(
      `PROBE with the Store's folder first: findOnPath ${findOnPath('pwsh.exe')}, without aliases ${findOnPath('pwsh.exe', startsInHelper)}, foundProgram ${foundProgram('pwsh')}, powerShell ${powerShell()}`,
    )
    process.env.PATH = apps
    findPrograms()
    console.log(`PROBE with only the Store's folder: foundProgram ${foundProgram('pwsh')}, powerShell ${powerShell()}`)
    expect.soft(powerShell()).toBe(windowsPowerShell())
    expect.soft(where.stdout.toLowerCase()).not.toContain('\\microsoft\\windowsapps')
  },
  300_000,
)
