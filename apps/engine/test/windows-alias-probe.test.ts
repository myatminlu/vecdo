import { spawnSync } from 'node:child_process'
import { accessSync, constants, existsSync, lstatSync } from 'node:fs'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { findCli } from '../src/agent-process.ts'
import { windowsGuard, windowsHasGuard } from '../src/guard.ts'
import { findOnPath, findPrograms, powerShell, startsInHelper, windowsPowerShell } from '../src/platform.ts'
import { isAppExecutionAlias, windowsHelper } from '../src/windows-helper.ts'
import { temporaryFolder } from './helpers.ts'

// A probe, not a test to keep: the App Execution Alias of Windows Terminal, which the job installs, as the Store's pwsh.exe
// of the friend was one. That the tag is read, that the guard cannot start one (Windows error 1920), and that the guard's
// PATH leaves its folder out.

const helper = windowsHelper()
const guarded = helper !== null && (await windowsHasGuard(helper))
const apps = join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WindowsApps')
const wt = join(apps, 'wt.exe')

const run = (command: string[], env: NodeJS.ProcessEnv = process.env) => {
  const [file = '', ...args] = command
  return spawnSync(file, args, { encoding: 'utf8', windowsHide: true, timeout: 30_000, env })
}
const said = (result: ReturnType<typeof run>) =>
  `exit ${result.status}${result.error ? ` ${result.error.message}` : ''}: ${`${result.stdout ?? ''}${result.stderr ?? ''}`.trim().slice(0, 1500)}`

test.runIf(guarded)(
  'PROBE 1920: the alias of Windows Terminal is known by its tag, cannot start in the guard, and leaves the PATH',
  () => {
    // existsSync follows the alias, which Node cannot open, so it says false for one that is there; lstat does not.
    const there = lstatSync(wt, { throwIfNoEntry: false }) !== undefined
    let access = 'yes'
    try {
      accessSync(wt, constants.X_OK)
    } catch (error) {
      access = `no: ${(error as Error).message}`
    }
    // accessSync is what findOnPath uses: whether the engine itself ever saw the alias.
    console.log(
      `PROBE wt.exe alias at ${wt}: lstat ${there ? 'there' : 'not there'}, existsSync ${existsSync(wt)}, accessSync X_OK ${access}`,
    )
    expect(there).toBe(true)

    const tag = run([helper as string, 'reparse-tag', wt])
    console.log(`PROBE reparse-tag of wt.exe: ${said(tag)}`)
    expect(tag.stdout.trim()).toBe('0x8000001b')
    expect(isAppExecutionAlias(wt)).toBe(true)

    const guard = windowsGuard(helper as string, join(temporaryFolder(), 'policies'))
    const inGuard = run(guard([wt, '--version'], []))
    console.log(`PROBE wt.exe started in the guard: ${said(inGuard)}`)
    const inJob = run([helper as string, 'run', '--', wt, '--version'])
    console.log(`PROBE wt.exe started in a job of the helper, outside the guard: ${said(inJob)}`)
    expect.soft(inGuard.status).not.toBe(0)
    expect.soft(said(inGuard)).toContain('1920')

    // What an agent finds itself in the guard, with the folder of the aliases first on its PATH.
    const env = { ...process.env, PATH: `${apps};${process.env.PATH ?? ''}` }
    const script =
      'process.stdout.write(Object.entries(process.env).find(([key]) => key.toUpperCase() === "PATH")?.[1] ?? "")'
    const path = run(guard([process.execPath, '-e', script], []), env)
    console.log(`PROBE PATH in the guard: ${said(path)}`)
    expect.soft(path.stdout.toLowerCase()).not.toContain('\\microsoft\\windowsapps')
    const where = run(
      guard([join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'where.exe'), 'wt', 'pwsh'], []),
      env,
    )
    console.log(`PROBE where wt pwsh in the guard: ${said(where)}`)
    expect.soft(where.stdout.toLowerCase()).not.toContain('\\microsoft\\windowsapps')

    // What the engine takes itself: never the alias, and Windows PowerShell when only aliases are on PATH.
    const saved = process.env.PATH
    onTestFinished(() => {
      process.env.PATH = saved
      findPrograms()
    })
    process.env.PATH = apps
    findPrograms()
    console.log(
      `PROBE findOnPath wt.exe with only WindowsApps on PATH: ${findOnPath('wt.exe')}; without aliases: ${findOnPath('wt.exe', startsInHelper)}; powerShell: ${powerShell()}`,
    )
    expect.soft(findOnPath('wt.exe')).toBe(wt)
    expect.soft(findOnPath('wt.exe', startsInHelper)).toBeNull()
    expect.soft(powerShell()).toBe(windowsPowerShell())
    expect.soft(() => findCli('wt', null, [apps])).toThrow('is an app of the Microsoft Store')
  },
  300_000,
)
