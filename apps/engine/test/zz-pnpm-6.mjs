// Probe on a runner of GitHub only: pnpm in the guard of Windows ends a minute after "Done" for a workspace with left-pad.
import { execFileSync, spawn } from 'node:child_process'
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
const fs = require('node:fs')
const told = new Map()
const failed = (how, from, to, error) => {
  const key = how + ' ' + error.code + ' ' + from + ' -> ' + to
  const times = (told.get(key) || 0) + 1
  told.set(key, times)
  if (times === 1 || times % 200 === 0) say('RENAME ' + key + ' times ' + times + ' from there ' + fs.existsSync(from) + ' to there ' + fs.existsSync(to))
}
for (const name of ['mkdir', 'open', 'writeFile', 'readFile', 'lstat', 'stat', 'realpath', 'readlink', 'readdir', 'symlink', 'link', 'copyFile', 'unlink', 'rm', 'access', 'utimes', 'chmod']) {
  for (const [kind, on, key] of [['promises', fs.promises, name], ['callback', fs, name], ['sync', fs, name + 'Sync']]) {
    const was = on[key]
    if (typeof was !== 'function') continue
    const tell = (args, error) => { if (error && error.code === 'EPERM') say('EPERM ' + kind + ' ' + name + ' ' + args.filter((one) => typeof one === 'string').join(' -> ') + ' ' + String(new Error().stack).split('\\n').slice(3, 6).join(' < ')) }
    if (kind === 'promises') on[key] = async (...args) => { try { return await was.apply(on, args) } catch (error) { tell(args, error); throw error } }
    else if (kind === 'sync') on[key] = Object.assign((...args) => { try { return was.apply(on, args) } catch (error) { tell(args, error); throw error } }, was)
    else on[key] = Object.assign((...args) => { const back = args.at(-1); if (typeof back === 'function') args[args.length - 1] = (error, ...more) => { tell(args, error); back(error, ...more) }; return was.apply(on, args) }, was)
  }
}
const promised = fs.promises.rename
fs.promises.rename = async (from, to) => { try { return await promised(from, to) } catch (error) { failed('promises', from, to, error); throw error } }
const called = fs.rename
fs.rename = (from, to, back) => called(from, to, (error) => { if (error) failed('rename', from, to, error); back(error) })
const sync = fs.renameSync
fs.renameSync = (from, to) => { try { return sync(from, to) } catch (error) { failed('sync', from, to, error); throw error } }
require('node:module').syncBuiltinESMExports()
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
async function install(name, { guarded = true, proxied = false, workspace = true, dependency = LEFT, extra = '', env = {}, hook = true, kept = false, cached = false, pnpm = 'pnpm', lock = false } = {}) {
  const folder = join(base, name)
  project(folder, workspace, dependency)
  const proxy = await network.open(name)
  if (lock) execFileSync(shell, ['/d', '/s', '/c', `${pnpm} install --lockfile-only`], { cwd: folder, stdio: 'ignore', windowsHide: true })
  writeFileSync(join(folder, 'hook.cjs'), HOOK)
  const line = `${pnpm} install --store-dir ${join(folder, 'store')} ${cached ? '' : `--cache-dir ${join(folder, 'cache')}`} ${extra}`.replace(cached === 'all' ? /--store-dir \S+/ : /^$/, '')
  const own = [shell, '/d', '/s', '/c', line]
  const [file, ...args] = guarded ? (cached ? engine.through(proxy).caching(folder) : engine.through(proxy))(own, [folder]) : own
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
      if (!done) console.log(said.slice(-2500))
      const lines = said.split(/\r?\n/).filter((one) => /^HOOK|\[|Done/.test(one))
      if (!done || Date.now() - done > 3_000) console.log(`WHY ${name}\n${lines.filter((one) => /RENAME|EPERM|starts|exits|Done/.test(one) || / \+[125]\d{4} /.test(one)).slice(0, 60).join('\n').slice(0, 9000)}`)
      resolve()
    })
  })
}


const ten = join(base, 'ten')
mkdirSync(ten)
execFileSync(shell, ['/d', '/s', '/c', 'npm install --no-audit --no-fund --prefix . pnpm@10'], { cwd: ten, stdio: 'inherit', windowsHide: true })
const TEN = `node ${join(ten, 'node_modules', 'pnpm', 'bin', 'pnpm.cjs')}`
const ODD = { workspace: false, dependency: { 'is-odd': '3.0.1' } }
const NINE = TEN.replace('ten', 'nine')
const nine = join(base, 'nine')
mkdirSync(nine)
execFileSync(shell, ['/d', '/s', '/c', 'npm install --no-audit --no-fund --prefix . pnpm@9'], { cwd: nine, stdio: 'inherit', windowsHide: true })
await Promise.all([
  install('ten-outside', { guarded: false, hook: false, pnpm: TEN }),
  install('ten-own-folders', { hook: false, pnpm: TEN }),
  install('ten-agent', { cached: 'all', pnpm: TEN, extra: '--loglevel debug' }),
  install('ten-agent-lock', { cached: 'all', hook: false, pnpm: TEN, lock: true }),
  install('ten-agent-no-pnpm-home', { cached: 'all', hook: false, pnpm: `set PNPM_HOME=&& ${TEN}` }),
  install('ten-agent-ignore-scripts', { cached: 'all', hook: false, pnpm: TEN, extra: '--ignore-scripts' }),
  install('nine-agent-lock', { cached: 'all', hook: false, pnpm: NINE, lock: true }),
])
await network.closeAll()
process.exit(0)
