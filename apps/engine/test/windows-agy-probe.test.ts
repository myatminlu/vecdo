import { spawn, spawnSync } from 'node:child_process'
import { type Dirent, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'vitest'
import { windowsGuard, windowsHasGuard } from '../src/guard.ts'
import { windowsHelper } from '../src/windows-helper.ts'
import { temporaryFolder } from './helpers.ts'

// A probe, not a test to keep: where agy's language server (acp, models, usage) takes its login file from, as its
// --app_data_dir must be relative to --gemini-dir (probe 4). No login, no account, no real token: only a dummy file
// that is no JSON, whose error shows who read it. Every fact is a PROBE line.

const helper = windowsHelper()
const guarded = helper !== null && (await windowsHasGuard(helper))
const agy = join(process.env.LOCALAPPDATA ?? '', 'agy', 'bin', 'agy.exe')
const system32 = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
const powershell = join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const DUMMY = 'not-json-dummy-of-the-probe'
const FACTS =
  /keyring|token|credential|sign|absolute|rooted|relative|unmarshal|Authentication|"error"|Error:|Failed to start|escape|outside|\.\./i

const run = (command: string[], env: NodeJS.ProcessEnv = {}, timeout = 60_000) => {
  const [file = '', ...args] = command
  return spawnSync(file, args, { encoding: 'utf8', windowsHide: true, timeout, env: { ...process.env, ...env } })
}
const facts = (text: string) =>
  text
    .split('\n')
    .filter((line) => FACTS.test(line) && !/^\s*\|/.test(line))
    .map((line) => line.trim().slice(0, 400))
    .slice(0, 12)
    .join('\n    ')

/** The files in a folder, by their path below it and size. */
function names(folder: string, depth = 3): string[] {
  let entries: Dirent[] = []
  try {
    entries = readdirSync(folder, { withFileTypes: true })
  } catch {
    return []
  }
  return entries.flatMap((entry) =>
    entry.isDirectory() && depth > 0
      ? names(join(folder, entry.name), depth - 1).map((name) => `${entry.name}\\${name}`)
      : [entry.name],
  )
}

/** The lines of the logs of agy in a folder that say something about its login, never more than that. */
function logFacts(folder: string): string {
  const files: string[] = []
  const walk = (path: string, depth: number) => {
    let entries: Dirent[] = []
    try {
      entries = readdirSync(path, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const child = join(path, entry.name)
      if (entry.isDirectory() && depth > 0) walk(child, depth - 1)
      else if (/\.log$|log/i.test(entry.name) && !entry.isDirectory()) files.push(child)
    }
  }
  walk(folder, 5)
  return files
    .flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => /token|keyring|storage|credential|signed|sign in|auth|app ?data/i.test(line))
        .slice(0, 25)
        .map((line) => `${file.slice(folder.length)}: ${line.trim().slice(0, 300)}`),
    )
    .join('\n    ')
}

test.runIf(guarded)(
  'PROBE 6: the login file of acp, models and usage with a relative --app_data_dir',
  async () => {
    if (!existsSync(agy)) {
      const install = run(
        [powershell, '-NoProfile', '-Command', 'irm https://antigravity.google/cli/install.ps1 | iex'],
        {},
        600_000,
      )
      console.log(`PROBE 6 install: exit ${install.status}`)
    }
    const folder = temporaryFolder()
    const guard = windowsGuard(helper as string, join(folder, 'policies'))

    // The layouts: the account folder with its login in `agy`, and the folder of a workspace inside it or beside it.
    const account = join(folder, 'accounts', 'A')
    const inside = join(account, 'w', 'slug')
    const beside = join(folder, 'antigravity', 'slug')
    const plain = join(folder, 'plain')
    for (const path of [join(account, 'agy'), inside, beside, join(plain, 'antigravity-cli')])
      mkdirSync(path, { recursive: true })
    writeFileSync(join(account, 'agy', 'antigravity-oauth-token'), DUMMY)
    writeFileSync(join(plain, 'antigravity-cli', 'antigravity-oauth-token'), DUMMY)

    const cases: { name: string; gemini: string; flags: string[]; dummy: string }[] = [
      { name: 'plain, no dummy', gemini: join(folder, 'none'), flags: [], dummy: '' },
      { name: 'plain, dummy not JSON', gemini: plain, flags: [], dummy: DUMMY },
      { name: 'plain, dummy {}', gemini: join(folder, 'empty'), flags: [], dummy: '{}' },
      {
        name: 'beside, --app_data_dir=..\\..\\accounts\\A\\agy, dummy not JSON',
        gemini: beside,
        flags: ['--app_data_dir=..\\..\\accounts\\A\\agy'],
        dummy: DUMMY,
      },
    ]
    for (const { gemini, flags, dummy } of cases) {
      if (flags.length > 0 || !dummy) continue
      mkdirSync(join(gemini, 'antigravity-cli'), { recursive: true })
      writeFileSync(join(gemini, 'antigravity-cli', 'antigravity-oauth-token'), dummy)
    }
    mkdirSync(join(folder, 'none'), { recursive: true })
    for (const { name, gemini, flags } of cases) {
      for (const force of [true]) {
        const env = force ? { AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1' } : {}
        const label = `${name}${force ? ', forced file store' : ''}`
        for (const words of [['login', '--status'], ['models'], ['usage', '--json']]) {
          const said = run(guard([agy, ...flags, `--gemini_dir=${gemini}`, ...words], [folder]), env)
          console.log(
            `PROBE 6 ${label}, ${words.join(' ')}: exit ${said.status}\n    ${facts(`${said.stdout}${said.stderr}`)}`,
          )
        }
        const [file = '', ...args] = guard([agy, ...flags, 'acp', '--gemini-dir', gemini], [folder])
        const acp = spawn(file, args, { windowsHide: true, env: { ...process.env, ...env }, cwd: folder })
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
        await sleep(4_000)
        send(2, 'session/new', { cwd: folder, mcpServers: [] })
        await sleep(8_000)
        const answer = out.split('\n').find((line) => line.includes('"id":2')) ?? 'no answer to session/new'
        console.log(`PROBE 6 ${label}, acp session/new: ${answer.slice(0, 400)}\n    ${facts(out)}`)
        acp.kill()
        await sleep(1_000)
        const data = flags.length > 0 ? join(account, 'agy') : join(gemini, 'antigravity-cli')
        console.log(`PROBE 6 ${label}, files of its app data: ${names(data).join(' | ') || 'none'}`)
        console.log(`PROBE 6 ${label}, what its logs say about the login:\n    ${logFacts(data) || 'no such lines'}`)
      }
    }
  },
  900_000,
)
