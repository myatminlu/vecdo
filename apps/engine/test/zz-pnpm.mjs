// Probe on a runner of GitHub only: how long pnpm takes to end after "Done" in the guard of Windows, and what it waits for.
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { networkEnvironment, windowsGuard } from '../src/guard.ts'
import { Network } from '../src/network.ts'
import { findPrograms } from '../src/platform.ts'
import { guardBin, windowsHelper } from '../src/windows-helper.ts'

findPrograms()
const helper = windowsHelper()
const base = realpathSync.native(mkdtempSync(join(homedir(), 'vecdo-pnpm-')))
const network = new Network({ keep: () => {} })
const bin = guardBin(helper, join(base, 'bin'))
const engine = windowsGuard(helper, join(base, 'policies'), undefined, { proxy: await network.open(null), bin })
const pnpm = execFileSync('where.exe', ['pnpm'], { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean)
console.log(`pnpm: ${pnpm.join(' | ')} node ${process.version} CI=${process.env.CI}`)
const cli = execFileSync('cmd.exe', ['/d', '/c', 'dir', '/s', '/b', `${dirname(pnpm[0])}\\..\\pnpm.mjs`, `${dirname(pnpm[0])}\\..\\pnpm.cjs`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  .split(/\r?\n/).filter(Boolean)
console.log(`its programs: ${cli.join(' | ')}`)

const shell = join(process.env.SystemRoot, 'System32', 'cmd.exe')
async function install(name, { guarded = false, proxied = false, extra = [], env = {}, look = 0, trace = false } = {}) {
  const folder = join(base, name)
  mkdirSync(folder)
  writeFileSync(join(folder, 'package.json'), JSON.stringify({ name: 'x', dependencies: { 'is-odd': '3.0.1' } }))
  const proxy = await network.open(name)
  const line = `pnpm install --ignore-workspace --store-dir ${join(folder, 'store')} --cache-dir ${join(folder, 'cache')} ${extra.join(' ')}`
  const own = [shell, '/d', '/s', '/c', line]
  const [file, ...args] = guarded ? engine.through(proxy)(own, [folder]) : own
  const through = proxied ? networkEnvironment({ proxy, bin }, helper) : {}
  const began = Date.now()
  return new Promise((resolve) => {
    const child = spawn(file, args, {
      cwd: folder,
      env: { ...process.env, ...through, ...env, ...(trace ? { NODE_DEBUG: 'net,tls,http,timer' } : {}) },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let done = 0
    let said = ''
    const after = []
    const hear = (data) => {
      said += data
      if (!done && /Done in/.test(said)) {
        done = Date.now()
        if (look) setTimeout(() => lookAt(name, child.pid, proxy), look)
      } else if (done && trace) {
        for (const one of String(data).split(/\r?\n/)) if (one.trim()) after.push(`+${Date.now() - done} ${one.slice(0, 200)}`)
      }
    }
    child.stdout.on('data', hear)
    child.stderr.on('data', hear)
    const timer = setTimeout(() => child.kill(), 150_000)
    let exited = 0
    child.on('exit', () => { exited = Date.now() })
    child.on('close', (code) => {
      clearTimeout(timer)
      const last = trace ? '' : said.trim().split(/\r?\n/).slice(-3).join(' | ')
      console.log(`RESULT ${name}: code ${code}, Done after ${done - began} ms, exit ${exited - done} ms and close ${Date.now() - done} ms later. ${last}`)
      if (trace) console.log(`TRACE ${name}\n${[...after.slice(0, 60), '...', ...after.slice(-60)].join('\n')}`)
      resolve()
    })
  })
}

function lookAt(name, pid, proxy) {
  const script = `$all = Get-CimInstance Win32_Process; $ids = @(${pid}); for ($i = 0; $i -lt 8; $i++) { $ids += @($all | Where-Object { $ids -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId } | ForEach-Object ProcessId) }; $all | Where-Object { $ids -contains $_.ProcessId } | ForEach-Object { "$($_.ProcessId) <- $($_.ParentProcessId) $($_.Name) $(([string]$_.CommandLine).Substring(0, [Math]::Min(160, ([string]$_.CommandLine).Length)))" }; Get-NetTCPConnection -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -eq ${proxy.split(':')[1]} -or $_.RemotePort -eq ${proxy.split(':')[1]} -or $ids -contains $_.OwningProcess } | ForEach-Object { "tcp $($_.LocalAddress):$($_.LocalPort) -> $($_.RemoteAddress):$($_.RemotePort) $($_.State) of $($_.OwningProcess)" }`
  const child = spawn('powershell.exe', ['-NoProfile', '-Command', script], { windowsHide: true })
  let said = ''
  child.stdout.on('data', (data) => { said += data })
  child.on('close', () => console.log(`LOOK ${name}, still there after Done:\n${said}`))
}

const small = 'fetch("https://registry.npmjs.org/is-odd").then((r) => r.text()).then((t) => console.log("Done in", t.length))'
async function fetchOnly() {
  const folder = join(base, 'fetch')
  mkdirSync(folder)
  const [file, ...args] = engine.through(await network.open('fetch'))([process.execPath, '-e', small], [folder])
  const began = Date.now()
  let done = 0
  await new Promise((resolve) => {
    const child = spawn(file, args, { cwd: folder, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true })
    child.stdout.on('data', () => { done = Date.now() })
    child.on('close', (code) => { console.log(`RESULT node fetch in the guard: code ${code}, Done after ${done - began}, close ${Date.now() - done} ms later`); resolve() })
  })
}

await Promise.all([
  install('outside'),
  install('outside-proxy', { proxied: true }),
  install('guard', { guarded: true, look: 15_000 }),
  install('guard-trace', { guarded: true, trace: true }),
  install('guard-timeout-20', { guarded: true, extra: ['--config.fetch-timeout=20000'] }),
  install('guard-not-ci', { guarded: true, env: { CI: '' } }),
  fetchOnly(),
])
await network.closeAll()
console.log(`temporary folder ${tmpdir()}`)
process.exit(0)
