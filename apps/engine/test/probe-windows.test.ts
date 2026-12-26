import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { type Guard, windowsGuard, windowsHasGuard } from '../src/guard.ts'
import { Network } from '../src/network.ts'
import { findPrograms, systemProgram } from '../src/platform.ts'
import { guardBin, windowsHelper } from '../src/windows-helper.ts'
import { connect, memorySecrets, temporaryFolder } from './helpers.ts'

// A probe, never for main: what works in the guard of Windows with the usual tools, as an agent calls them.

findPrograms()
const helper = windowsHelper()
const guarded = helper !== null && (await windowsHasGuard(helper))

function inGuard(guard: Guard, line: string, cwd: string, env: Record<string, string>, ms = 100_000) {
  const [file = '', ...args] = guard([systemProgram('cmd.exe'), '/d', '/c', line], [cwd])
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
      resolve(`${code}: ${said.trim().replace(/\r?\n/g, ' ⏎ ').slice(-900)}`)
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

test.runIf(guarded)(
  'tools',
  async () => {
    const guard = await network()
    const own = join(temporaryFolder(), 'caches')
    const theirs = {
      npm_config_cache: join(own, 'npm'),
      PNPM_HOME: join(own, 'pnpm'),
      YARN_CACHE_FOLDER: join(own, 'yarn'),
      PIP_CACHE_DIR: join(own, 'pip'),
      UV_CACHE_DIR: join(own, 'uv'),
      GOCACHE: join(own, 'go'),
      COREPACK_HOME: join(own, 'corepack'),
    }
    mkdirSync(own, { recursive: true })
    const go = 'package main\nfunc main() { println("hi") }\n'
    const lines: [string, string][] = [
      ['where', 'where npm pnpm yarn pip python go uv dotnet'],
      ['env', 'echo %LOCALAPPDATA% %TEMP% %PNPM_HOME%'],
      ['npm install', 'npm install left-pad --no-audit --no-fund'],
      ['npx', 'npx -y cowsay@1.6.0 hello'],
      ['npm view', 'npm view left-pad version'],
      ['pnpm add', 'pnpm add left-pad'],
      ['yarn add', 'yarn add left-pad'],
      ['corepack', 'corepack pnpm@10.12.1 --version'],
      ['pip', 'python -m pip install --target pk six'],
      ['go build', 'go build main.go'],
      ['uv', 'uv --version && uv pip install --target uvpk six'],
    ]
    for (const [kind, env] of [['usual', {}], ['own', theirs]] as const) {
      for (const [name, line] of lines) {
        if (kind === 'own' && ['where', 'env'].includes(name)) continue
        const cwd = join(temporaryFolder(), 'project')
        mkdirSync(cwd, { recursive: true })
        writeFileSync(join(cwd, 'package.json'), '{"name":"x","version":"1.0.0","private":true}')
        writeFileSync(join(cwd, 'main.go'), go)
        console.log(`PROBE ${kind} ${name} => ${await inGuard(guard, line, cwd, env)}`)
      }
    }
    const link = temporaryFolder()
    mkdirSync(join(link, 'to'))
    const script = `const fs=require('node:fs');for(const k of ['dir','junction']){try{fs.symlinkSync(${JSON.stringify(join(link, 'to'))},${JSON.stringify(join(link, 'l-'))}+k,k);console.log(k+' ok')}catch(e){console.log(k+' '+e.code)}}`
    writeFileSync(join(link, 'l.cjs'), script)
    console.log(`PROBE links => ${await inGuard(guard, `node ${join(link, 'l.cjs')}`, link, {})}`)
    console.log(`PROBE missing => ${await inGuard(guard, 'nosuchprogram', link, {})}`)
    expect(true).toBe(true)
  },
  1_200_000,
)

test.runIf(guarded)(
  'servers',
  async () => {
    const echo = echoAdapter({ delayMs: 0 })
    const guard = await network()
    const engine = await startEngine(
      join(temporaryFolder(), 'data'),
      { echo, claude: echo, codex: echo, antigravity: echo },
      { guard, secrets: memorySecrets() },
    )
    onTestFinished(() => engine.close())
    const client = await connect(engine)
    const everything = '@modelcontextprotocol/server-everything'
    const add = async (what: string, command: string[], env: Record<string, string> = {}) => {
      const begun = Date.now()
      const added = await client
        .request('mcp.add', { id: randomUUID(), name: `s${randomUUID().slice(0, 6)}`, command, env })
        .catch((error: Error) => ({ status: 'threw', error: error.message, tools: [] }))
      console.log(
        `PROBE mcp ${what} => ${added.status} ${added.tools.length} tools, ${Date.now() - begun} ms, ${String(added.error).slice(0, 700)}`,
      )
    }
    const cache = join(temporaryFolder(), 'npm-cache')
    await add('npx, usual cache', ['npx', '-y', everything])
    await add('npx, own cache', ['npx', '-y', everything], { npm_config_cache: cache })
    await add('npx, own cache again', ['npx', '-y', everything], { npm_config_cache: cache })
    await add('cmd /c npx, own cache', ['cmd', '/c', 'npx', '-y', everything], { npm_config_cache: cache })
    await add('not there', ['no-such-program'])
    console.log(`PROBE npm cache of the user is there: ${existsSync(join(process.env.LOCALAPPDATA ?? '', 'npm-cache'))}`)
    expect(true).toBe(true)
  },
  600_000,
)
