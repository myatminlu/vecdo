import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import * as guards from '../src/guard.ts'
import { type Guard, windowsGuard, windowsHasGuard } from '../src/guard.ts'
import { Network } from '../src/network.ts'
import { findPrograms, systemProgram } from '../src/platform.ts'
import { guardBin, windowsHelper } from '../src/windows-helper.ts'
import { connect, memorySecrets, temporaryFolder } from './helpers.ts'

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

test.runIf(guarded)(
  'tools',
  async () => {
    const plain = await network()
    say(`folders of containers before: ${sandboxes()}`)
    const one = project()
    writeFileSync(join(one, 'l.cjs'), LINKS)
    const guard = caching(plain, one)
    say(`links => ${await inGuard(guard, 'node l.cjs', one)}`)
    say(`rights => ${await inGuard(guard, 'whoami /priv', one)}`)
    say(`npm cache => ${await inGuard(guard, 'npm config get cache', one)}`)
    say(`npm install => ${await inGuard(guard, 'npm install vite@7 typescript@5 --no-audit --no-fund', one)}`)
    say(`npm install again => ${await inGuard(guard, 'rmdir /s /q node_modules & npm install --no-audit --no-fund', one)}`)
    say(`npx => ${await inGuard(guard, 'npx -y cowsay@1.6.0 hello', one)}`)
    const many = project('many', { workspaces: ['packages/*'] })
    for (const name of ['a', 'b']) {
      mkdirSync(join(many, 'packages', name), { recursive: true })
      const dependencies = name === 'a' ? { 'left-pad': '1.3.0' } : { a: '1.0.0' }
      writeFileSync(join(many, 'packages', name, 'package.json'), JSON.stringify({ name, version: '1.0.0', dependencies }))
    }
    say(`npm workspaces => ${await inGuard(caching(plain, many), 'npm install --no-audit --no-fund', many)}`)
    const two = project()
    say(`pnpm add => ${await inGuard(caching(plain, two), 'pnpm add vite@7', two)}`)
    say(`pnpm again => ${await inGuard(caching(plain, two), 'rmdir /s /q node_modules & pnpm install', two)}`)
    const three = project()
    const home = { PNPM_HOME: join(homedir(), 'AppData', 'Local', 'pnpm') }
    say(`pnpm add, PNPM_HOME of its installer => ${await inGuard(caching(plain, three), 'pnpm add left-pad', three, home)}`)
    const flat = project()
    const hoisted = { npm_config_node_linker: 'hoisted', pnpm_config_node_linker: 'hoisted' }
    say(`pnpm add, hoisted => ${await inGuard(caching(plain, flat), 'pnpm add left-pad', flat, hoisted)}`)
    const four = project('four', { packageManager: 'pnpm@10.12.1' })
    say(`corepack => ${await inGuard(caching(plain, four), 'corepack pnpm --version', four)}`)
    const five = project()
    say(`yarn add => ${await inGuard(caching(plain, five), 'yarn add left-pad', five)}`)
    say(`folders of containers after: ${sandboxes()}`)
    expect(true).toBe(true)
  },
  1_500_000,
)

test.runIf(guarded)(
  'servers',
  async () => {
    const echo = echoAdapter({ delayMs: 0 })
    const engine = await startEngine(
      join(temporaryFolder(), 'data'),
      { echo, claude: echo, codex: echo, antigravity: echo },
      { guard: await network(), secrets: memorySecrets() },
    )
    onTestFinished(() => engine.close())
    const client = await connect(engine)
    const add = async (what: string, command: string[]) => {
      const id = randomUUID()
      const begun = Date.now()
      const added = await client
        .request('mcp.add', { id, name: `s${id.slice(0, 6)}`, command, env: {} })
        .catch((error: Error) => ({ status: 'threw', error: error.message, tools: [] }))
      say(`mcp ${what} => ${added.status} ${added.tools.length} tools, ${Date.now() - begun} ms, ${String(added.error).slice(0, 500)}`)
      return id
    }
    await add('npx', ['npx', '-y', '@modelcontextprotocol/server-memory'])
    await add('cmd /c npx', ['cmd', '/c', 'npx', '-y', '@modelcontextprotocol/server-memory'])
    await add('npx big', ['npx', '-y', '@modelcontextprotocol/server-everything'])
    await add('npx big, a second time', ['npx', '-y', '@modelcontextprotocol/server-everything'])
    expect(true).toBe(true)
  },
  600_000,
)
