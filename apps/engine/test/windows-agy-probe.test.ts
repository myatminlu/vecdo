import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { windowsGuard, windowsHasGuard } from '../src/guard.ts'
import { windowsHelper } from '../src/windows-helper.ts'
import { temporaryFolder } from './helpers.ts'

// A probe, not a test to keep: facts for BUG 2 of the friend's test of Windows, where Antigravity could not use its login
// in the guard. Only dummy secrets of the probe itself, never a login: the runner has none. Every fact is a PROBE line.

const helper = windowsHelper()
const guarded = helper !== null && (await windowsHasGuard(helper))
const system32 = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
const powershell = join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const cmdkey = join(system32, 'cmdkey.exe')

const said = (run: ReturnType<typeof spawnSync>) =>
  `exit ${run.status}${run.error ? ` ${run.error.message}` : ''}: ${`${run.stdout ?? ''}${run.stderr ?? ''}`.trim().slice(0, 1500)}`
/** A command as a list, like one that a guard gives. */
const run = (command: string[], options: { env?: NodeJS.ProcessEnv; input?: string } = {}) => {
  const [file = '', ...args] = command
  return spawnSync(file, args, { encoding: 'utf8', windowsHide: true, timeout: 120_000, ...options })
}
const encoded = (script: string) => [
  '-NoProfile',
  '-NonInteractive',
  '-EncodedCommand',
  Buffer.from(script, 'utf16le').toString('base64'),
]

test.runIf(guarded)(
  'PROBE a: what the guard reads of a generic credential and of a DPAPI blob of the user, both dummies',
  () => {
    const folder = temporaryFolder()
    const guard = windowsGuard(helper as string, join(folder, 'policies'))
    const inGuard = (file: string, args: string[]) => run(guard([file, ...args], [folder]))
    const outside = (file: string, args: string[]) => run([file, ...args])

    // A generic credential, as cmdkey makes one, and one of the helper, both with dummy values.
    const name = `vecdo-probe-${randomUUID().slice(0, 8)}`
    console.log(
      `PROBE a cmdkey add outside: ${said(outside(cmdkey, [`/generic:${name}`, '/user:probe', '/pass:not-a-secret-123']))}`,
    )
    onTestFinished(() => void outside(cmdkey, [`/delete:${name}`]))
    const env = { ...process.env, VECDO_SECRETS: 'VecdoProbe' }
    const set = run([helper as string, 'secret', 'set', name], { input: 'not-a-secret-456', env })
    console.log(`PROBE a helper secret set outside: ${said(set)}`)
    onTestFinished(() => void spawnSync(helper as string, ['secret', 'delete', name], { env, windowsHide: true }))
    console.log(`PROBE a cmdkey list outside: ${said(outside(cmdkey, [`/list:${name}`]))}`)
    console.log(`PROBE a cmdkey list in the guard: ${said(inGuard(cmdkey, [`/list:${name}`]))}`)
    // CredReadW in the guard, through the helper itself, run as the program of the guard.
    const read = run(guard([helper as string, 'secret', 'get', name], [folder]), { env })
    console.log(`PROBE a CredRead of the helper's dummy in the guard: ${said(read)}`)

    // A DPAPI blob of the user, made outside, read in the guard.
    const blob = join(folder, 'probe.dpapi')
    const protect = [
      'Add-Type -AssemblyName System.Security',
      "$bytes = [Text.Encoding]::UTF8.GetBytes('not-a-secret-dpapi')",
      "$sealed = [Security.Cryptography.ProtectedData]::Protect($bytes, $null, 'CurrentUser')",
      `[IO.File]::WriteAllBytes('${blob}', $sealed)`,
      "'sealed ' + $sealed.Length",
    ].join('; ')
    console.log(`PROBE a DPAPI protect outside: ${said(outside(powershell, encoded(protect)))}`)
    const unprotect = [
      'Add-Type -AssemblyName System.Security',
      `$sealed = [IO.File]::ReadAllBytes('${blob}')`,
      "try { 'read ' + [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($sealed, $null, 'CurrentUser')) } catch { 'failed ' + $_.Exception.GetType().FullName + ': ' + $_.Exception.Message }",
    ].join('; ')
    console.log(`PROBE a DPAPI unprotect outside: ${said(outside(powershell, encoded(unprotect)))}`)
    console.log(`PROBE a DPAPI unprotect in the guard: ${said(inGuard(powershell, encoded(unprotect)))}`)
    expect(existsSync(blob)).toBe(true)
  },
  600_000,
)

/** Printable runs of a binary, in ASCII and in UTF-16, that match `wanted`. */
function stringsOf(file: string, wanted: RegExp): string[] {
  const bytes = readFileSync(file)
  const found = new Set<string>()
  const ascii = bytes.toString('latin1').match(/[\x20-\x7e]{6,300}/g) ?? []
  const wide = bytes.toString('utf16le').match(/[\x20-\x7e]{6,300}/g) ?? []
  for (const text of [...ascii, ...wide]) if (wanted.test(text)) found.add(text.slice(0, 240))
  return [...found].slice(0, 150)
}

/** The files of a folder, a few levels deep, with their sizes, never their contents. */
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

test.runIf(guarded)(
  'PROBE b: where agy keeps its login on Windows, without any login',
  () => {
    const local = process.env.LOCALAPPDATA ?? ''
    const before = new Set([...listed(join(homedir(), '.gemini')), ...listed(join(local, 'agy'))])
    // Its own installer, as the adapter runs it (antigravity.ts `installer`), and the script itself.
    const script = spawnSync(
      powershell,
      encoded("(Invoke-WebRequest -UseBasicParsing 'https://antigravity.google/cli/install.ps1').Content"),
      {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 120_000,
      },
    )
    console.log(`PROBE b install.ps1: ${String(script.stdout).slice(0, 6000)}`)
    const install = spawnSync(powershell, encoded('irm https://antigravity.google/cli/install.ps1 | iex'), {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 600_000,
    })
    console.log(`PROBE b install: ${said(install)}`)
    const places = [
      join(local, 'agy', 'bin', 'agy.exe'),
      ...(process.env.PATH ?? '').split(';').map((folder) => join(folder, 'agy.exe')),
    ]
    const agy = places.find((place) => existsSync(place))
    console.log(`PROBE b agy at: ${agy ?? 'not found'}`)
    const after = [...listed(join(homedir(), '.gemini')), ...listed(join(local, 'agy'))]
    console.log(`PROBE b files new after the install: ${after.filter((line) => !before.has(line)).join(' | ')}`)
    if (!agy) return
    for (const args of [
      ['--version'],
      ['--help'],
      ['auth', '--help'],
      ['login', '--help'],
      ['logout', '--help'],
      ['acp', '--help'],
    ]) {
      console.log(
        `PROBE b agy ${args.join(' ')}: ${said(spawnSync(agy, args, { encoding: 'utf8', windowsHide: true, timeout: 60_000 }))}`,
      )
    }
    console.log(`PROBE b agy size: ${statSync(agy).size}`)
    const wanted =
      /keyring|keychain|wincred|credential|credman|dpapi|protectdata|CryptProtect|secret[-_ ]?(store|service)|oauth[-_]?(creds|token)|token[-_]?(store|file|path)|GOOGLE_APPLICATION|ANTIGRAVITY_|GEMINI_[A-Z_]+|AGY_[A-Z_]+|\.gemini|antigravity-cli|file[-_ ]?(store|storage|backend)|plaintext|insecure/i
    for (const line of stringsOf(agy, wanted)) console.log(`PROBE b agy string: ${line}`)
    // A run of agy without a login in the guard, as a turn would start it, to see what it says about its store.
    const folder = temporaryFolder()
    const guard = windowsGuard(helper as string, join(folder, 'policies'))
    console.log(`PROBE b agy --version in the guard: ${said(run(guard([agy, '--version'], [folder])))}`)
    writeFileSync(join(folder, 'done'), 'yes')
  },
  900_000,
)
