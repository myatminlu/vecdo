import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Account } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { ClaudeAdapter } from '../src/adapters/claude.ts'
import { windowsHelper } from '../src/windows-helper.ts'
import { temporaryFolder } from './helpers.ts'

// A probe, never merged: the real Claude Code on Windows through the code of the engine, without an account.
const out = join(process.env.RUNNER_TEMP ?? '.', 'claude-code.txt')
/** Never a query, a code or an id: this log is public. */
const say = (line: string) =>
  appendFileSync(out, `${line.replace(/[?#][^\s"'<|]*/g, '?_').replace(/[\w-]{24,}/g, '<long>')}\n`)
const ps = (line: string) =>
  execFileSync('powershell.exe', ['-NoProfile', '-Command', line], { encoding: 'utf8' }).trim()
const browsers = () =>
  ps(`@(Get-CimInstance Win32_Process | ? { $_.Name -match 'edge|chrome|firefox|iexplore' -and $_.CommandLine -match 'oauth/authorize' }).Count; exit 0`)
const closeBrowsers = () => ps(`Get-Process msedge,chrome,firefox -ErrorAction SilentlyContinue | Stop-Process -Force; exit 0`)

test('claude with a code', { timeout: 170_000 }, async () => {
  const root = execFileSync('cmd', ['/c', 'npm root -g'], { encoding: 'utf8' }).trim()
  const exe = join(root, '@anthropic-ai', 'claude-code', 'bin', 'claude.exe')
  say(`helper ${Boolean(windowsHelper())}, claude.exe ${existsSync(exe)}, ${execFileSync(exe, ['--version'], { encoding: 'utf8' }).trim()}`)
  const folder = temporaryFolder()
  const pages: string[] = []
  const adapter = new ClaudeAdapter({
    ...{ guard: (command) => command, historyDir: folder, linkDir: folder, checkDir: folder, tmpDir: folder },
    command: [exe],
    open: async (url) => void pages.push(url),
  })
  const account = { id: 'a', family: 'claude', kind: 'login', home: temporaryFolder() } as Account
  for (const round of ['first', 'again']) {
    closeBrowsers()
    const began = Date.now()
    const ms = () => `${Date.now() - began}ms`
    const done = adapter.login(account).then(() => 'SIGNED IN', (error) => `${error.code}: ${error.message}`)
    for (let i = 0; i < 400 && !adapter.signInState(account); i++) await sleep(100)
    say(`[${round}] ${ms()} state ${JSON.stringify(adapter.signInState(account))}`)
    await sleep(6_000)
    say(`  browsers that show a sign-in page of Claude Code itself: ${browsers()}`)
    if (round === 'first') await adapter.signInByCode(account)
    for (let i = 0; i < 50 && adapter.signInState(account)?.by !== 'code'; i++) await sleep(100)
    say(`  state ${JSON.stringify(adapter.signInState(account))}, pages that Vecdo opened: ${pages.length}, ${pages.at(-1)}`)
    const refused = await adapter.giveSignInCode(account, 'made-up-code').then(() => 'taken', (error) => error.message)
    say(`  half a code: ${refused}`)
    const given = Date.now()
    const whole = await adapter.giveSignInCode(account, 'made-up-code#made-up-state').then(() => 'taken', (error) => error.message)
    say(`  a whole one, made up: ${whole} after ${Date.now() - given}ms; the sign-in: ${await done}`)
    expect(adapter.signInState(account)).toBeNull()
  }
  closeBrowsers()
  // Cancel ends the program too.
  const stop = new AbortController()
  const done = adapter.login(account, stop.signal).then(() => 'ended', (error) => error.message)
  for (let i = 0; i < 400 && adapter.signInState(account)?.by !== 'code'; i++) await sleep(100)
  const before = ps(`@(Get-Process claude -ErrorAction SilentlyContinue).Count; exit 0`)
  stop.abort()
  await done
  await sleep(1_500)
  say(`[cancel] programs of Claude Code before ${before}, after ${ps(`@(Get-Process claude -ErrorAction SilentlyContinue).Count; exit 0`)}`)
})
