import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as createHttpServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import {
  type Guard,
  networkEnvironment,
  throughProxy,
  windowsGuard,
  windowsGuardState,
  windowsHasGuard,
} from '../src/guard.ts'
import { Network, type Reached } from '../src/network.ts'
import { findPrograms, gitProgram, systemProgram } from '../src/platform.ts'
import { guardBin, windowsHelper } from '../src/windows-helper.ts'
import { connect, memorySecrets, temporaryFolder } from './helpers.ts'

// The guard of Windows reaches the network only through Vecdo (network.ts): what works through it, what does not, and
// that each task gets the list of the hosts that its programs reached. Only where the guard is, like on windows-11-arm.

findPrograms()
const helper = windowsHelper()
const guarded = helper !== null && (await windowsHasGuard(helper))

/**
 * Runs `command` in `guard` without blocking this process, whose servers, like the proxy, have to answer meanwhile. The
 * exit code and all it said.
 */
function inGuard(
  guard: Guard,
  command: string[],
  writable: string[] = [],
  cwd?: string,
): Promise<{ code: number | null; said: string }> {
  const [file = '', ...args] = guard(command, writable)
  return new Promise((resolve) => {
    const child = spawn(file, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let said = ''
    child.stdout.on('data', (chunk: Buffer) => {
      said += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk: Buffer) => {
      said += chunk.toString('utf8')
    })
    const timer = setTimeout(() => child.kill(), 120_000)
    child.once('close', (code) => {
      clearTimeout(timer)
      resolve({ code, said: said.trim() })
    })
    child.once('error', (error) => {
      clearTimeout(timer)
      resolve({ code: null, said: error.message })
    })
  })
}

/** A guard whose programs reach the network through a proxy of a task of their own, and what that task reached. */
async function guardWithNetwork(
  folder = temporaryFolder(),
): Promise<{ guard: Guard; network: Network; kept: Reached[]; folder: string }> {
  const kept: Reached[] = []
  const network = new Network({ keep: (_, rows) => kept.push(...rows) })
  onTestFinished(() => network.closeAll())
  const bin = guardBin(helper as string, join(folder, 'bin'))
  expect(bin).not.toBeNull()
  const engine = windowsGuard(helper as string, join(folder, 'policies'), undefined, {
    proxy: await network.open(null),
    bin,
  })
  const guard = engine.through?.(await network.open('task-1'))
  expect(guard).toBeDefined()
  return { guard: guard as Guard, network, kept, folder }
}

const curl = () => systemProgram('curl.exe')
const status = ['-sS', '-o', 'NUL', '-w', '%{http_code}', '--max-time', '60']

test.runIf(guarded)(
  'the check of the guard of Windows finds that its programs reach the network only through Vecdo',
  async () => {
    const state = await windowsGuardState(helper as string)
    console.log(`guard-check: ${JSON.stringify(state)}`)
    expect(state.ok).toBe(true)
    // Outside the guard the same check finds a network of its own.
    let outside = 0
    try {
      execFileSync(helper as string, ['network-check'], { windowsHide: true, stdio: 'ignore' })
    } catch (error) {
      outside = (error as { status?: number }).status ?? -1
    }
    expect(outside).toBe(1)
    const engine = windowsGuard(helper as string, join(temporaryFolder(), 'policies'))
    const inside = await inGuard(engine, [helper as string, 'network-check'])
    console.log(`network-check in the guard: ${JSON.stringify(inside)}`)
    expect(inside.code).toBe(0)
  },
  180_000,
)

test.runIf(guarded)(
  'in the guard of Windows curl, Node.js, git over https and ssh, and npm reach the network through Vecdo, and the task keeps its hosts',
  async () => {
    const { guard, kept, folder } = await guardWithNetwork()
    const lines: Record<string, string> = {}
    const check = async (name: string, command: string[], writable: string[] = []) => {
      const { code, said } = await inGuard(guard, command, writable)
      lines[name] = `${code}: ${said.slice(-400)}`
      console.log(`NETWORK ${name}: ${lines[name]}`)
      return { code, said }
    }

    expect.soft((await check('curl', [curl(), ...status, 'https://api.github.com/zen'])).said).toBe('200')
    // Not without Vecdo: there is not even a name of a host there.
    const without = await check('curl without the proxy', [
      curl(),
      ...status,
      '--noproxy',
      '*',
      'https://api.github.com/zen',
    ])
    expect.soft(without.code).toBe(6)

    const fetchScript =
      "fetch('https://api.github.com/zen').then((r) => console.log('status ' + r.status), (e) => console.log('error ' + (e.cause?.code ?? e.message)))"
    expect.soft((await check('node fetch', [process.execPath, '-e', fetchScript])).said).toBe('status 200')

    const git = await check('git https', [gitProgram(), 'ls-remote', 'https://github.com/git/git', 'HEAD'])
    expect.soft(git.said).toMatch(/^[0-9a-f]{40}\s+HEAD$/m)

    // ssh by its name in a shell, as an agent types it: the ssh of the guard, through Vecdo. GitHub answers, and has no
    // key of ours.
    const sshLine = 'ssh -T -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=NUL git@github.com'
    const ssh = await check('ssh', [systemProgram('cmd.exe'), '/d', '/c', sshLine])
    expect.soft(ssh.said).toMatch(/Permission denied \(publickey\)/)
    // git over ssh, with the ssh of the guard: GitHub answers, with its key or without ours.
    const gitSsh = await check('git ssh', [gitProgram(), 'ls-remote', 'git@github.com:git/git.git', 'HEAD'])
    expect.soft(gitSsh.said).toMatch(/Permission denied \(publickey\)|Host key verification failed/)

    // With the ssh of Windows in core.sshCommand, as the guides of GitHub and 1Password set it: git starts the ssh of the
    // guard without sh, which runs that one through Vecdo.
    const settings = join(folder, 'gitconfig')
    writeFileSync(settings, '[core]\n\tsshCommand = C:/Windows/System32/OpenSSH/ssh.exe\n')
    const before = process.env.GIT_CONFIG_GLOBAL
    process.env.GIT_CONFIG_GLOBAL = settings
    try {
      const given = networkEnvironment({ proxy: '127.0.0.1:1', bin: join(folder, 'bin') }, helper as string)
      console.log(
        `NETWORK git ssh settings: ${JSON.stringify([given.GIT_SSH_COMMAND, given.GIT_SSH, given.VECDO_SSH])}`,
      )
      expect.soft(given.GIT_SSH_COMMAND).not.toMatch(/[ '"\\]/)
      expect.soft(given.VECDO_SSH).toBe('C:/Windows/System32/OpenSSH/ssh.exe')
      const theirs = await check('git ssh, ssh of Windows', [
        gitProgram(),
        'ls-remote',
        'git@github.com:git/git.git',
        'HEAD',
      ])
      expect.soft(theirs.said).toMatch(/Permission denied \(publickey\)|Host key verification failed/)
    } finally {
      if (before === undefined) delete process.env.GIT_CONFIG_GLOBAL
      else process.env.GIT_CONFIG_GLOBAL = before
    }

    const cache = join(folder, 'npm-cache')
    mkdirSync(cache, { recursive: true })
    const npm = await check(
      'npm',
      [systemProgram('cmd.exe'), '/d', '/c', `npm view left-pad version --cache ${cache}`],
      [cache],
    )
    expect.soft(npm.said).toMatch(/^\d+\.\d+\.\d+$/m)

    // What the task reached, once its connections are closed and kept.
    await new Promise((resolve) => setTimeout(resolve, 2_500))
    const hosts = new Set(kept.map(({ host, port }) => `${host}:${port}`))
    console.log(`NETWORK kept: ${[...hosts].join(' ')}`)
    for (const host of ['api.github.com:443', 'github.com:443', 'github.com:22', 'registry.npmjs.org:443']) {
      expect.soft(hosts).toContain(host)
    }
  },
  600_000,
)

test.runIf(guarded)(
  'in the guard of Windows a task installs its packages, with a cache that neither the user nor another task has',
  async () => {
    // Not in the folder of temporary files, which is open to every command in the guard.
    const home = mkdtempSync(join(homedir(), 'vecdo-caches-'))
    onTestFinished(() => rmSync(home, { recursive: true, force: true }))
    const { guard: usual } = await guardWithNetwork(home)
    const [task, other] = [join(home, 'task'), join(home, 'other')]
    for (const folder of [task, other]) {
      mkdirSync(folder)
      writeFileSync(join(folder, 'package.json'), '{ "name": "x", "version": "1.0.0", "private": true }')
    }
    const own = throughProxy(usual, null, task)
    const line = (text: string) => [systemProgram('cmd.exe'), '/d', '/c', text]
    const installed = await inGuard(own, line('npm install left-pad --no-audit --no-fund'), [task], task)
    console.log(`NETWORK npm install: ${JSON.stringify(installed)}`)
    expect(installed.code).toBe(0)
    expect(existsSync(join(task, 'node_modules', 'left-pad', 'package.json'))).toBe(true)
    const [cache = ''] = readdirSync(join(home, 'caches')).filter((name) => !name.endsWith('.of'))
    expect(readdirSync(join(home, 'caches', cache))).toContain('npm')

    // What another task or the user runs later is out of its reach.
    const places = [join(home, 'caches', cache, 'npm', 'x'), join(home, 'caches', 'x'), join(homedir(), 'x-of-a-test')]
    const script = `for (const place of ${JSON.stringify(places)}) try { require('node:fs').writeFileSync(place, 'x'); console.log('yes') } catch { console.log('no') }`
    const tried = await inGuard(throughProxy(usual, null, other), [process.execPath, '-e', script], [other], other)
    expect(tried.said.split(/\r?\n/)).toEqual(['no', 'no', 'no'])
  },
  300_000,
)

test.runIf(guarded)(
  'in the guard of Windows a server that is added with npx starts, as its guide says',
  async () => {
    const home = mkdtempSync(join(homedir(), 'vecdo-servers-'))
    onTestFinished(() => rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))
    const { guard } = await guardWithNetwork(home)
    const echo = echoAdapter({ delayMs: 0 })
    const engine = await startEngine(
      join(home, 'data'),
      { echo, claude: echo, codex: echo, antigravity: echo },
      { guard, secrets: memorySecrets() },
    )
    onTestFinished(() => engine.close())
    const client = await connect(engine)
    const command = ['npx', '-y', '@modelcontextprotocol/server-everything']
    const added = await client.request('mcp.add', { id: randomUUID(), name: 'everything', command })
    console.log(`NETWORK npx server: ${added.status} ${added.error}`)
    expect(added).toMatchObject({ status: 'connected', error: null })
    expect(added.tools.length).toBeGreaterThan(0)
  },
  180_000,
)

test.runIf(guarded)(
  'in the guard of Windows the servers of this computer are reached directly, and a forwarded port leads to its host',
  async () => {
    const { guard, network } = await guardWithNetwork()
    const server = createHttpServer((_, response) => response.end('here'))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    onTestFinished(() => void server.close())
    const { port } = server.address() as AddressInfo
    const here = await inGuard(guard, [curl(), '-sS', '--max-time', '30', `http://127.0.0.1:${port}/`])
    console.log(`NETWORK here: ${JSON.stringify(here)}`)
    expect(here.said).toBe('here')

    // Like a client of a database, which knows no proxy: it connects to 127.0.0.1, and Vecdo on to the host.
    const forwarded = await network.forward('task-1', 'github.com', 443)
    const resolve = `github.com:${forwarded}:127.0.0.1`
    const through = await inGuard(guard, [
      ...[curl(), ...status, '--noproxy', '*', '--resolve', resolve],
      `https://github.com:${forwarded}/`,
    ])
    console.log(`NETWORK forward: ${JSON.stringify(through)}`)
    expect(through.said).toMatch(/^(200|301|302)$/)
  },
  300_000,
)

test.runIf(guarded)(
  'the ssh of the guard of Windows is copied again when the helper changes, beside the settings of its curl',
  () => {
    const folder = temporaryFolder()
    const bin = join(folder, 'bin')
    mkdirSync(bin, { recursive: true })
    writeFileSync(join(bin, 'ssh.exe'), 'old')
    expect(guardBin(helper as string, bin)).toBe(bin)
    expect(readFileSync(join(bin, '_curlrc'), 'utf8')).toBe('ssl-revoke-best-effort\n')
    // Outside the guard it is the ssh that would have run, as it is.
    const version = spawnSync(join(bin, 'ssh.exe'), ['-V'], { encoding: 'utf8', windowsHide: true })
    console.log(`ssh of the guard: ${version.status} ${version.stdout}${version.stderr}`)
    expect(version.status).toBe(0)
    expect(`${version.stdout}${version.stderr}`).toMatch(/OpenSSH/)
  },
)
