import { spawn, spawnSync } from 'node:child_process'
import { type Dirent, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'vitest'
import { windowsGuard, windowsHasGuard } from '../src/guard.ts'
import { windowsHelper } from '../src/windows-helper.ts'
import { temporaryFolder } from './helpers.ts'

// A probe, not a test to keep: facts for a design that the owner asked for, how agy could keep the login of Vecdo in a
// file of its own folder on Windows. No login, no account, no real token: only dummy files that the probe makes itself,
// and a callback that says the user cancelled, so that nothing goes to Google. Every fact is a PROBE line.

const helper = windowsHelper()
const guarded = helper !== null && (await windowsHasGuard(helper))
const agy = join(process.env.LOCALAPPDATA ?? '', 'agy', 'bin', 'agy.exe')
const system32 = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
const powershell = join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const DUMMY = 'not-json-dummy-of-the-probe'

type Result = ReturnType<typeof spawnSync>
const whole = (run: Result) =>
  `exit ${run.status}${run.error ? ` ${run.error.message}` : ''}:\n${`${run.stdout ?? ''}${run.stderr ?? ''}`.trim().slice(0, 4000)}`
const run = (command: string[], env: NodeJS.ProcessEnv = {}, timeout = 60_000) => {
  const [file = '', ...args] = command
  return spawnSync(file, args, { encoding: 'utf8', windowsHide: true, timeout, env: { ...process.env, ...env } })
}
function listed(folder: string, depth = 3): string[] {
  if (depth < 0 || !existsSync(folder)) return []
  let entries: Dirent[] = []
  try {
    entries = readdirSync(folder, { withFileTypes: true })
  } catch {
    return [`${folder} (unreadable)`]
  }
  return entries.flatMap((entry) => {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) return [`${path}\\`, ...listed(path, depth - 1)]
    let size = '?'
    try {
      size = String(statSync(path).size)
    } catch {}
    return [`${path} (${size})`]
  })
}
const places = () => [
  ...listed(tmpdir(), 2),
  ...listed(join(homedir(), '.gemini'), 4),
  ...listed(join(process.env.LOCALAPPDATA ?? '', 'agy'), 3),
  ...listed(join(process.env.APPDATA ?? ''), 1),
  ...listed(homedir(), 0),
]
const added = (before: Set<string>) => places().filter((line) => !before.has(line) && !/vecdo-|policies/.test(line))

test.runIf(guarded)(
  'PROBE 4: the fallback of agy to a file in the guard, its marker, the callback of agy login, and acp with that file',
  async () => {
    if (!existsSync(agy)) {
      const install = run(
        [powershell, '-NoProfile', '-Command', 'irm https://antigravity.google/cli/install.ps1 | iex'],
        {},
        600_000,
      )
      console.log(`PROBE 4 install: ${whole(install).slice(0, 300)}`)
    }
    console.log(`PROBE 4 agy version: ${whole(run([agy, '--version']))}`)
    const folder = temporaryFolder()
    const data = join(folder, 'account')
    const gemini = join(folder, 'gemini')
    mkdirSync(data)
    mkdirSync(gemini)
    const guard = windowsGuard(helper as string, join(folder, 'policies'))
    const inGuard = (args: string[], env: NodeJS.ProcessEnv = {}, timeout = 60_000) =>
      run(guard([agy, ...args], [folder]), env, timeout)

    // (c) Without the variable: the keyring fails in the guard, and agy falls back to the file. Whether it writes a marker,
    // and where, also outside its folder, like in TEMP, where it could reach the user's own agy.
    let before = new Set(places())
    console.log(
      `PROBE 4 guard, no variable, status: ${whole(inGuard([`--app_data_dir=${data}`, 'login', '--status']))}`,
    )
    console.log(`PROBE 4 new files after it: ${added(before).join(' | ') || 'none'}`)
    console.log(`PROBE 4 its folder: ${listed(data, 4).join(' | ') || 'none'}`)

    // (d) agy login in the guard, without the variable: its address, whether that is reachable from outside the guard,
    // and a callback that says that the user cancelled (error=access_denied, a state that is not its own), so that
    // nothing goes to Google. Also whether it started a browser.
    const browsers = () =>
      String(run([join(system32, 'tasklist.exe'), '/fo', 'csv', '/nh']).stdout)
        .split('\n')
        .filter((line) => /msedge|chrome|firefox|rundll32|explorer/i.test(line))
        .map((line) => line.split(',')[0])
    const browsersBefore = browsers().length
    before = new Set(places())
    const [file = '', ...args] = guard([agy, `--app_data_dir=${data}`, 'login'], [folder])
    const child = spawn(file, args, { windowsHide: true, env: process.env })
    let said = ''
    child.stdout.on('data', (chunk) => {
      said += chunk
    })
    child.stderr.on('data', (chunk) => {
      said += chunk
    })
    const exited = new Promise<number | null>((resolve) => child.on('exit', resolve))
    await sleep(10_000)
    console.log(`PROBE 4 guard login said: ${said.trim().slice(0, 2500)}`)
    console.log(
      `PROBE 4 browsers and helpers: ${browsersBefore} before, ${browsers().length} while it waits: ${browsers().join(', ')}`,
    )
    const port = /localhost%3A(\d+)/.exec(said)?.[1]
    if (port) {
      try {
        const answer = await fetch(
          `http://localhost:${port}/auth/callback?state=probe-not-its-state&error=access_denied`,
          {
            signal: AbortSignal.timeout(10_000),
          },
        )
        console.log(
          `PROBE 4 callback from outside the guard: HTTP ${answer.status}: ${(await answer.text()).slice(0, 600)}`,
        )
      } catch (error) {
        console.log(`PROBE 4 callback from outside the guard failed: ${String(error)}`)
      }
    }
    const code = await Promise.race([exited, sleep(8_000).then(() => 'still running')])
    console.log(`PROBE 4 guard login after the callback: ${code}; said since: ${said.trim().slice(-800)}`)
    child.kill()
    await sleep(1_000)
    console.log(`PROBE 4 new files after the login: ${added(before).join(' | ') || 'none'}`)
    console.log(`PROBE 4 its folder after the login: ${listed(data, 4).join(' | ') || 'none'}`)

    // (b) Which commands read the file of --app_data_dir: the checks of Vecdo (models, usage) and acp, which runs the
    // turns, with --gemini-dir of its own as the adapter gives it. A dummy that is no JSON shows by its error who read it.
    writeFileSync(join(data, 'antigravity-oauth-token'), DUMMY)
    for (const words of [['models'], ['usage', '--json'], ['login', '--status']]) {
      console.log(`PROBE 4 guard, dummy, ${words.join(' ')}: ${whole(inGuard([`--app_data_dir=${data}`, ...words]))}`)
      console.log(
        `PROBE 4 guard, dummy, gemini-dir only, ${words.join(' ')}: ${whole(inGuard([`--gemini_dir=${gemini}`, ...words]))}`,
      )
    }
    for (const withData of [true, false]) {
      const [acpFile = '', ...acpArgs] = guard(
        [agy, ...(withData ? [`--app_data_dir=${data}`] : []), 'acp', '--gemini-dir', gemini],
        [folder],
      )
      const acp = spawn(acpFile, acpArgs, { windowsHide: true, env: process.env, cwd: folder })
      let out = ''
      acp.stdout.on('data', (chunk) => {
        out += chunk
      })
      acp.stderr.on('data', (chunk) => {
        out += chunk
      })
      const send = (id: number, method: string, params: object) =>
        acp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
      send(1, 'initialize', {
        protocolVersion: 1,
        clientInfo: { name: 'vecdo-probe', title: 'probe', version: '0.0.0' },
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      })
      await sleep(5_000)
      send(2, 'session/new', { cwd: folder, mcpServers: [] })
      await sleep(10_000)
      console.log(
        `PROBE 4 guard acp, ${withData ? 'with' : 'without'} --app_data_dir and the dummy: ${out.trim().slice(0, 3000)}`,
      )
      acp.kill()
      await sleep(1_000)
    }
    console.log(`PROBE 4 its folder at the end: ${listed(data, 4).join(' | ') || 'none'}`)
    console.log(`PROBE 4 gemini folder at the end: ${listed(gemini, 4).join(' | ') || 'none'}`)
  },
  900_000,
)
