// Probe on a runner of GitHub only: pnpm in the guard of Windows ends a minute after "Done" for a workspace with left-pad.
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { networkEnvironment, windowsGuard } from '../src/guard.ts'
import { Network } from '../src/network.ts'
import { findPrograms } from '../src/platform.ts'
import { guardBin, windowsHelper } from '../src/windows-helper.ts'

const all = { ...process.env }
for (const name of Object.keys(process.env)) if (/^(npm_|pnpm_)/i.test(name)) delete process.env[name]
findPrograms()
const helper = windowsHelper()
const base = realpathSync.native(mkdtempSync(join(homedir(), 'vecdo-pnpm-')))
const network = new Network({ keep: () => {} })
const bin = guardBin(helper, join(base, 'bin'))
const engine = windowsGuard(helper, join(base, 'policies'), undefined, { proxy: await network.open(null), bin })
const shell = join(process.env.SystemRoot, 'System32', 'cmd.exe')

// What keeps a node from ending, every five seconds.
const HOOK = `
const began = Date.now()
const say = (text) => require('node:fs').writeSync(2, 'HOOK ' + process.pid + ' +' + (Date.now() - began) + ' ' + text + '\\n')
say('starts ' + process.argv.slice(1, 4).join(' ').slice(-120))
process.on('exit', (code) => say('exits ' + code))
setInterval(() => {
  const handles = process._getActiveHandles().filter((one) => !one._isStdio).map((one) => one.constructor.name + (one.remotePort ? ' to ' + one.remoteAddress + ':' + one.remotePort + ' destroyed ' + one.destroyed + ' ended ' + one.writableEnded + ' read ' + one.bytesRead + ' host ' + (one.servername || one._host || '') : one.spawnfile ? ' ' + one.spawnfile : ''))
  say(process.getActiveResourcesInfo().join(',') + ' | ' + handles.join('; ') + ' | requests ' + process._getActiveRequests().map((one) => one.constructor.name).join(','))
}, 5000).unref()
`

function project(folder, workspace, dependency) {
  mkdirSync(join(folder, 'packages', 'a'), { recursive: true })
  const json = (at, more) => writeFileSync(join(at, 'package.json'), JSON.stringify({ name: 'x', version: '1.0.0', private: true, ...more }))
  if (!workspace) return json(folder, { dependencies: dependency })
  json(folder, { name: 'many' })
  writeFileSync(join(folder, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n')
  json(join(folder, 'packages', 'a'), { name: 'a', dependencies: dependency })
}

const LEFT = { 'left-pad': '1.3.0' }
async function install(name, { guarded = true, proxied = false, workspace = true, dependency = LEFT, extra = '', env = {}, hook = true, kept = false } = {}) {
  const folder = join(base, name)
  project(folder, workspace, dependency)
  const proxy = await network.open(name)
  writeFileSync(join(folder, 'hook.cjs'), HOOK)
  const line = `pnpm install --store-dir ${join(folder, 'store')} --cache-dir ${join(folder, 'cache')} ${extra}`
  const own = [shell, '/d', '/s', '/c', line]
  const [file, ...args] = guarded ? engine.through(proxy)(own, [folder]) : own
  const through = proxied ? networkEnvironment({ proxy, bin }, helper) : {}
  const began = Date.now()
  return new Promise((resolve) => {
    const child = spawn(file, args, {
      cwd: folder,
      env: { ...(kept ? all : process.env), ...through, ...env, ...(hook ? { NODE_OPTIONS: `--require ${join(folder, 'hook.cjs').replaceAll('\\', '/')}` } : {}) },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let [done, said] = [0, '']
    const hear = (data) => {
      said += data
      if (!done && /Done in/.test(said)) done = Date.now()
    }
    child.stdout.on('data', hear)
    child.stderr.on('data', hear)
    const timer = setTimeout(() => child.kill(), 90_000)
    child.on('close', (code) => {
      clearTimeout(timer)
      console.log(`RESULT ${name}: code ${code}, Done after ${done ? done - began : 'NEVER'}, close ${Date.now() - (done || began)} ms later`)
      const lines = said.split(/\r?\n/).filter((one) => /^HOOK|\[|Done/.test(one))
      if (!done || Date.now() - done > 3_000) console.log(`WHY ${name}\n${lines.slice(0, 40).join('\n').slice(0, 6000)}`)
      resolve()
    })
  })
}

await Promise.all([
  install('workspace-plain', { hook: false }),
  install('workspace', {}),
  install('single', { workspace: false }),
  install('single-is-odd', { workspace: false, dependency: { 'is-odd': '3.0.1' } }),
  install('outside-proxy', { guarded: false, proxied: true, hook: false }),
  install('outside', { guarded: false, hook: false }),
  install('kept-names', { kept: true, hook: false }),
  install('timeout-20', { extra: '--config.fetch-timeout=20000' }),
  install('timeout-20-is-odd', { workspace: false, dependency: { 'is-odd': '3.0.1' }, extra: '--config.fetch-timeout=20000' }),
])
await network.closeAll()
process.exit(0)
