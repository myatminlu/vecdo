import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import * as guards from '../src/guard.ts'
import { type Guard, windowsGuard, windowsHasGuard } from '../src/guard.ts'
import { Network } from '../src/network.ts'
import { findPrograms, systemProgram } from '../src/platform.ts'
import { guardBin, windowsHelper } from '../src/windows-helper.ts'
import { temporaryFolder } from './helpers.ts'

// A probe, never for main: what works in the guard of Windows with the usual tools, as an agent calls them.
// The image of GitHub sends npm to C:\npm. Without that, npm has its own defaults, as on the computer of a user.
for (const name of Object.keys(process.env)) if (/^(npm_|pnpm_)/i.test(name)) delete process.env[name]

const WHAT = process.env.PROBE ?? '?'
findPrograms()
const helper = windowsHelper()
const guarded = helper !== null && (await windowsHasGuard(helper))
const say = (text: string) => console.log(`PROBE ${WHAT} | ${text}`)
if (!guarded) say(`no guard here: ${helper}`)
const caching = (guard: Guard, task: string): Guard =>
  (guards as unknown as { withCaches?: (guard: Guard, task: string) => Guard }).withCaches?.(guard, task) ?? guard

function inGuard(guard: Guard, line: string, cwd: string, env: Record<string, string> = {}, ms = 150_000) {
  const [file = '', ...args] = guard([systemProgram('cmd.exe'), '/d', '/c', line], [cwd])
  const begun = Date.now()
  return new Promise<string>((resolve) => {
    const child = spawn(file, args, { cwd, env: { ...process.env, ...env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let said = ''
    child.stdout.on('data', (chunk: Buffer) => (said += chunk.toString('utf8')))
    child.stderr.on('data', (chunk: Buffer) => (said += chunk.toString('utf8')))
    const timer = setTimeout(() => {
      said += ' [TIMEOUT]'
      child.kill()
    }, ms)
    child.once('close', (code) => {
      clearTimeout(timer)
      const text = said.trim().replace(/\r?\n/g, ' / ')
      const short = text.length > 1300 ? `${text.slice(0, 650)} ... ${text.slice(-650)}` : text
      resolve(`${code} in ${Date.now() - begun} ms: ${short}`)
    })
  })
}

async function network() {
  const folder = temporaryFolder()
  const net = new Network({ keep: () => {} })
  onTestFinished(() => net.closeAll())
  const bin = guardBin(helper as string, join(folder, 'bin'))
  return windowsGuard(helper as string, join(folder, 'policies'), undefined, { proxy: await net.open(null), bin })
}

const sandboxes = () => {
  const root = join(homedir(), 'AppData', 'Local', 'Packages')
  return existsSync(root) ? readdirSync(root).filter((name) => /sandbox/i.test(name)).length : -1
}

function project(name = 'x', more: Record<string, unknown> = {}) {
  const cwd = join(temporaryFolder(), 'project')
  mkdirSync(cwd, { recursive: true })
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ name, version: '1.0.0', private: true, ...more }))
  return cwd
}

const LINKS = `const fs=require('node:fs');fs.mkdirSync('to',{recursive:true});for(const k of ['dir','junction']){try{fs.symlinkSync(require('node:path').resolve('to'),'l-'+k,k);console.log(k+' ok')}catch(e){console.log(k+' '+e.code)}}`

function outside(line: string, cwd: string) {
  const begun = Date.now()
  return new Promise<string>((resolve) => {
    const child = spawn(systemProgram('cmd.exe'), ['/d', '/c', line], { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let said = ''
    child.stdout.on('data', (chunk: Buffer) => (said += chunk.toString('utf8')))
    child.stderr.on('data', (chunk: Buffer) => (said += chunk.toString('utf8')))
    child.once('close', (code) => resolve(`${code} in ${Date.now() - begun} ms: ${said.trim().replace(/\r?\n/g, ' / ').slice(-500)}`))
  })
}

function workspaces(kind: 'npm' | 'pnpm') {
  const scripts = { hi: 'node -e "console.log(require(\'a\'))"' }
  const root = project('many', { ...(kind === 'npm' ? { workspaces: ['packages/*'] } : {}), scripts: { hi: 'node -e "console.log(1+1)"' } })
  if (kind === 'pnpm') writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n')
  for (const name of ['a', 'b']) {
    const at = join(root, 'packages', name)
    mkdirSync(at, { recursive: true })
    const dependencies = name === 'a' ? { 'left-pad': '1.3.0' } : { a: kind === 'npm' ? '1.0.0' : 'workspace:*' }
    writeFileSync(join(at, 'package.json'), JSON.stringify({ name, version: '1.0.0', main: 'i.js', dependencies, ...(name === 'b' ? { scripts } : {}) }))
    writeFileSync(join(at, 'i.js'), 'module.exports = 42')
  }
  return root
}

test.runIf(guarded)(
  'tools',
  async () => {
    const plain = await network()
    const guard = (cwd: string) => caching(plain, cwd)
    const one = project()
    say(`npx => ${await inGuard(guard(one), 'npx -y cowsay@1.6.0 hello', one)}`)
    say(`npx again => ${await inGuard(guard(one), 'npx -y cowsay@1.6.0 hello', one)}`)
    const inside = workspaces('pnpm')
    say(`pnpm workspace => ${await inGuard(guard(inside), 'pnpm install', inside)}`)
    say(`pnpm workspace run => ${await inGuard(guard(inside), 'pnpm --filter b run hi', inside)}`)
    const flat = workspaces('pnpm')
    const here = 'pnpm install --store-dir node_modules/.store --config.node-linker=hoisted'
    say(`pnpm workspace, no links => ${await inGuard(guard(flat), here, flat)}`)
    const single = project()
    say(`pnpm add, no links => ${await inGuard(guard(single), 'pnpm add vite@7 --store-dir node_modules/.store --config.node-linker=hoisted', single)}`)
    const npm = workspaces('npm')
    say(`npm workspaces => ${await inGuard(guard(npm), 'npm install --no-audit --no-fund', npm)}`)
    const out = workspaces('pnpm')
    say(`pnpm outside => ${await outside('pnpm install', out)}`)
    say(`pnpm outside, run in guard => ${await inGuard(guard(out), 'pnpm --filter b run hi', out)}`)
    say(`pnpm outside, install again in guard => ${await inGuard(guard(out), 'pnpm install', out)}`)
    say(`pnpm outside, frozen in guard => ${await inGuard(guard(out), 'pnpm install --frozen-lockfile', out)}`)
    say(`pnpm outside, add in guard => ${await inGuard(guard(out), 'pnpm add -w left-pad', out)}`)
    const npmOut = workspaces('npm')
    say(`npm outside => ${await outside('npm install --no-audit --no-fund', npmOut)}`)
    say(`npm outside, run in guard => ${await inGuard(guard(npmOut), 'npm run hi -w b', npmOut)}`)
    say(`npm outside, install more in guard => ${await inGuard(guard(npmOut), 'npm install left-pad --no-audit --no-fund', npmOut)}`)
    expect(true).toBe(true)
  },
  1_500_000,
)
