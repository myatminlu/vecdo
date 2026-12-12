import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'vitest'
import { windowsGuard, windowsHasGuard } from '../src/guard.ts'
import { windowsHelper } from '../src/windows-helper.ts'
import { temporaryFolder } from './helpers.ts'

// A probe, not a test to keep: facts about where agy keeps its login on Windows and how to make it use a file, for a
// design that the owner asked for. No login, no account, no real token: only dummy files that the probe makes itself.
// Every fact is a PROBE line.

const helper = windowsHelper()
const guarded = helper !== null && (await windowsHasGuard(helper))
const agy = join(process.env.LOCALAPPDATA ?? '', 'agy', 'bin', 'agy.exe')
const system32 = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
const powershell = join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe')

type Result = ReturnType<typeof spawnSync>
const whole = (run: Result) =>
  `exit ${run.status}${run.error ? ` ${run.error.message}` : ''}:\n${`${run.stdout ?? ''}${run.stderr ?? ''}`.trim().slice(0, 6000)}`
const run = (command: string[], env: NodeJS.ProcessEnv = {}, timeout = 60_000, input = '') => {
  const [file = '', ...args] = command
  return spawnSync(file, args, { encoding: 'utf8', windowsHide: true, timeout, input, env: { ...process.env, ...env } })
}
const names = (folder: string) => (existsSync(folder) ? readdirSync(folder).toSorted() : [])
function listed(folder: string, depth = 3): string[] {
  if (depth < 0 || !existsSync(folder)) return []
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) return [`${path}\\`, ...listed(path, depth - 1)]
    let size = '?'
    try {
      size = String(statSync(path).size)
    } catch {}
    return [`${path} (${size} bytes)`]
  })
}

function logLines(folder: string) {
  const files = listed(folder, 5)
    .map((line) => line.replace(/ \(\S+ bytes\)$/, ''))
    .filter((path) => /\.(log|txt)$|log/i.test(path) && !path.endsWith('\\'))
  return files.flatMap((path) => {
    try {
      return readFileSync(path, 'utf8')
        .split('\n')
        .filter((line) => /app data|keyring|token|storage|marker|callback|listen|redirect|port/i.test(line))
        .slice(0, 40)
        .map((line) => `${path}: ${line.trim().slice(0, 300)}`)
    } catch {
      return []
    }
  })
}

test.runIf(guarded)(
  'PROBE 3: the file store of agy, its folder, its marker, and agy login in the guard, without a login',
  async () => {
    if (!existsSync(agy)) {
      const install = run(
        [powershell, '-NoProfile', '-Command', 'irm https://antigravity.google/cli/install.ps1 | iex'],
        {},
        600_000,
      )
      console.log(`PROBE 3 install: ${whole(install).slice(0, 400)}`)
    }
    const roots = {
      home: homedir(),
      appdata: process.env.APPDATA ?? '',
      local: process.env.LOCALAPPDATA ?? '',
      gemini: join(homedir(), '.gemini'),
    }
    const before = Object.fromEntries(Object.entries(roots).map(([key, folder]) => [key, new Set(names(folder))]))
    const plain = run([agy, 'login', '--status'], { AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1' })
    console.log(`PROBE 3 status outside, forced file store: ${whole(plain)}`)
    for (const [key, folder] of Object.entries(roots)) {
      const added = names(folder).filter((name) => !before[key]?.has(name))
      console.log(`PROBE 3 new in ${key} (${folder}): ${added.join(', ') || 'nothing'}`)
    }

    // (a, b) The app data folder named by JETSKI_APP_DATA_DIR or --app_data_dir, and which file name agy reads there:
    // a dummy that is no JSON shows by its error whether agy read it, and whether it expects plain JSON.
    for (const how of ['env', 'flag'] as const) {
      const data = temporaryFolder()
      const env = { AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1', ...(how === 'env' ? { JETSKI_APP_DATA_DIR: data } : {}) }
      const flag = how === 'flag' ? [`--app_data_dir=${data}`] : []
      console.log(
        `PROBE 3 ${how}: status with an empty app data folder: ${whole(run([agy, ...flag, 'login', '--status'], env))}`,
      )
      console.log(`PROBE 3 ${how}: files made there: ${listed(data).join(' | ') || 'none'}`)
      for (const name of [
        'antigravity-oauth-token',
        'jetski-standalone-oauth-token',
        'oauth-token',
        'oauth_creds.json',
        'token.json',
      ]) {
        const folder = temporaryFolder()
        writeFileSync(join(folder, name), 'not-json-dummy-of-the-probe')
        const env2 = {
          AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1',
          ...(how === 'env' ? { JETSKI_APP_DATA_DIR: folder } : {}),
        }
        const flag2 = how === 'flag' ? [`--app_data_dir=${folder}`] : []
        console.log(`PROBE 3 ${how}: a dummy ${name}: ${whole(run([agy, ...flag2, 'login', '--status'], env2))}`)
      }
    }

    // (a, c) In the guard, where the keyring fails: with and without the forced file store, with its app data folder in
    // the folder that the guard opens. Whether the warning about the keyring goes, and whether a marker is written.
    const folder = temporaryFolder()
    const data = join(folder, 'agy-data')
    mkdirSync(data)
    const guard = windowsGuard(helper as string, join(folder, 'policies'))
    const inGuard = (args: string[], env: NodeJS.ProcessEnv, timeout = 60_000, input = '') =>
      run(guard([agy, ...args], [folder]), env, timeout, input)
    console.log(`PROBE 3 guard, keyring: ${whole(inGuard(['login', '--status'], { JETSKI_APP_DATA_DIR: data }))}`)
    console.log(
      `PROBE 3 guard, forced file store: ${whole(inGuard(['login', '--status'], { JETSKI_APP_DATA_DIR: data, AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1' }))}`,
    )
    console.log(`PROBE 3 guard: files in its app data folder: ${listed(data).join(' | ') || 'none'}`)

    // (d) agy login --no-browser in the guard, with nothing pasted: what it prints, and what it does then.
    const noBrowser = inGuard(
      ['login', '--no-browser'],
      { JETSKI_APP_DATA_DIR: data, AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1' },
      30_000,
      '',
    )
    console.log(`PROBE 3 guard: login --no-browser, nothing pasted: ${whole(noBrowser)}`)
    console.log(`PROBE 3 guard: files after login --no-browser: ${listed(data).join(' | ') || 'none'}`)

    // (d) agy login with its browser in the guard: which address it waits on, from its output and the ports that listen.
    const listening = () =>
      new Set(
        String(run([join(system32, 'netstat.exe'), '-ano', '-p', 'tcp']).stdout)
          .split('\n')
          .filter((line) => /LISTENING/.test(line))
          .map((line) => line.trim().split(/\s+/)[1] ?? ''),
      )
    const ports = listening()
    const [file = '', ...args] = guard([agy, 'login'], [folder])
    const child = spawn(file, args, {
      windowsHide: true,
      env: { ...process.env, JETSKI_APP_DATA_DIR: data, AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1', BROWSER: 'none' },
    })
    let said = ''
    child.stdout.on('data', (chunk) => {
      said += chunk
    })
    child.stderr.on('data', (chunk) => {
      said += chunk
    })
    await sleep(12_000)
    const added = [...listening()].filter((port) => !ports.has(port))
    console.log(`PROBE 3 guard: agy login (browser) said: ${said.trim().slice(0, 3000)}`)
    console.log(`PROBE 3 guard: new listening addresses while it waits: ${added.join(', ') || 'none'}`)
    child.kill()
    await sleep(2_000)

    console.log(`PROBE 3 guard: files in its app data folder at the end: ${listed(data, 5).join(' | ') || 'none'}`)
    for (const line of logLines(data)) console.log(`PROBE 3 log (guard folder): ${line}`)
    for (const root of [join(roots.gemini, 'antigravity-cli'), join(roots.local, 'agy'), join(roots.appdata, 'agy')]) {
      console.log(
        `PROBE 3 files under ${root}: ${
          listed(root, 4)
            .filter((line) => !/\\bin\\/.test(line))
            .join(' | ') || 'none'
        }`,
      )
      for (const line of logLines(root)) console.log(`PROBE 3 log: ${line}`)
    }

    // (e) remote-control, only to know what it is.
    console.log(`PROBE 3 agy remote-control --help: ${whole(run([agy, 'remote-control', '--help']))}`)
    console.log(`PROBE 3 agy remote-control status: ${whole(run([agy, 'remote-control', 'status']))}`)
  },
  900_000,
)
