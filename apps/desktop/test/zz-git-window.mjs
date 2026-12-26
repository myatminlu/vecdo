// Probe on a runner of GitHub only: whether a fetch of the engine in the background opens a window for a sign-in.
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const folder = mkdtempSync(join(tmpdir(), 'vecdo-git-'))
execFileSync('git', ['init', '--quiet', folder])
execFileSync('git', ['-C', folder, 'remote', 'add', 'origin', 'https://github.com/vecdo-probe-nobody/none.git'])
console.log(execFileSync('git', ['--version'], { encoding: 'utf8' }).trim())
console.log(execFileSync('git', ['config', '--show-origin', '--get-all', 'credential.helper'], { encoding: 'utf8' }).trim())

console.log(`the runner has GCM_INTERACTIVE=${process.env.GCM_INTERACTIVE}`)
const bare = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== 'GCM_INTERACTIVE'))

const list = () =>
  execFileSync(
    'powershell.exe',
    ['-NoProfile', '-Command', 'Get-Process | Where-Object { $_.Name -match "credential|askpass|GitHub.UI|^git" } | ForEach-Object { "$($_.Id) $($_.Name) window $($_.MainWindowHandle) title [$($_.MainWindowTitle)]" }'],
    { encoding: 'utf8' },
  ).trim()

async function fetchAs(name, env) {
  const began = Date.now()
  // As serverEnv of workspaces.ts does.
  const child = spawn('git', ['-C', folder, 'fetch', '--quiet', '--no-tags', 'origin', 'main'], {
    // A runner of GitHub has GCM_INTERACTIVE=Never for all of its programs; a computer of a user has not.
    env: { ...bare, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes', LC_ALL: 'C', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  let said = ''
  child.stderr.on('data', (data) => { said += data })
  const ended = new Promise((resolve) => child.on('close', (code) => resolve(code)))
  const early = await Promise.race([ended, new Promise((resolve) => setTimeout(() => resolve('still running'), 25_000))])
  console.log(`RESULT ${name}: ${early} after ${Date.now() - began} ms. ${said.trim()}`)
  if (early === 'still running') console.log(`WINDOWS of ${name}:\n${list()}`)
  try {
    execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  } catch {}
  await ended
}
await fetchAs('as now', {})
await fetchAs('GCM_INTERACTIVE=never', { GCM_INTERACTIVE: 'never' })
// A sign-in that is there still works without a window. A made-up one for a host that is not there.
const kept = 'protocol=https\nhost=probe.invalid\nusername=probe\npassword=made-up-for-this-probe\n\n'
execFileSync('git', ['credential', 'approve'], { input: kept })
const filled = execFileSync('git', ['credential', 'fill'], {
  input: 'protocol=https\nhost=probe.invalid\n\n',
  encoding: 'utf8',
  env: { ...bare, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
  timeout: 30_000,
})
console.log(`RESULT a kept sign-in without a window: ${/username=probe/.test(filled) ? 'found' : 'not found'}`)
execFileSync('git', ['credential', 'reject'], { input: kept })
