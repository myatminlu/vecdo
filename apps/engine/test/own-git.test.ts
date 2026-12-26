import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import { delimiter, dirname, join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { findGit, install } from '../src/install.ts'
import { GIT_BY_HAND, type GitRelease, gitProgress, gitRelease, isOldGit, ownGit, tidyOwnGits } from '../src/own-git.ts'
import { findPrograms, foundProgram, gitProgram } from '../src/platform.ts'
import type { Adapters } from '../src/runner.ts'
import { connect, memorySecrets, temporaryFolder } from './helpers.ts'

// The registry of the computer that runs the tests has its git, which they take away.
vi.mock(import('../src/registry.ts'), () => ({ registryText: () => null }))

const isWindows = process.platform === 'win32'
/** The git of this computer, found before a test takes it away. */
const git = foundProgram('git') ?? ''
const ADDRESS = 'https://github.com/git/PortableGit.exe'
const STORED = 'https://files.example/stored'

/** Takes the git of this computer away, as on a new Windows, until the test ends. */
function withoutGit(): void {
  const empty = temporaryFolder()
  onTestFinished(() => {
    vi.unstubAllEnvs()
    findPrograms()
  })
  vi.stubEnv('PATH', empty)
  vi.stubEnv('ProgramFiles', empty)
  vi.stubEnv('LOCALAPPDATA', empty)
  findPrograms()
  expect(findGit().path).toBeNull()
}

/**
 * What stands in for the portable Git: a script that puts a `git` where the real one unpacks its own, which hands on to
 * the git of this computer. On Windows a copy of git.exe finds the rest of its folder no more, so there it is the
 * program of Node.js, which answers `--version` too.
 */
const UNPACKS = `
const { chmodSync, copyFileSync, mkdirSync, writeFileSync } = require('node:fs')
mkdirSync('PortableGit/cmd', { recursive: true })
mkdirSync('PortableGit/etc')
writeFileSync('PortableGit/etc/gitconfig', '[credential]\\n\\thelper = helper-selector\\n')
if (process.platform === 'win32') copyFileSync(process.execPath, 'PortableGit/cmd/git.exe')
else {
  writeFileSync('PortableGit/cmd/git', ${JSON.stringify(`#!/bin/sh\nexec "${git}" "$@"\n`)})
  chmodSync('PortableGit/cmd/git', 0o755)
}
`

/** A release with `text` as its file, which Node.js runs. */
function release(text = UNPACKS, more: Partial<GitRelease> = {}): GitRelease {
  return {
    ...{ version: '2.0.0.1', address: ADDRESS, hosts: ['github.com', 'files.example'] },
    ...{ bytes: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex') },
    unpack: (file) => [process.execPath, file],
    // What stands in for git on Windows knows no settings.
    settings: isWindows ? {} : { 'credential.helper': 'manager' },
    installer: () => null,
    ...more,
  }
}

/** Servers on this computer in place of GitHub: the address leads to where it keeps its files, which `files` answers. */
async function servers(files: RequestListener) {
  const server = createServer((request, response) => {
    if (request.url === '/files.example/stored') files(request, response)
    else response.writeHead(302, { location: STORED }).end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  onTestFinished(() => {
    server.closeAllConnections()
    server.close()
  })
  const { port } = server.address() as AddressInfo
  const asked: string[] = []
  const get = ((url: URL, init?: RequestInit) => {
    asked.push(url.href)
    return fetch(`http://127.0.0.1:${port}/${url.host}${url.pathname}`, init)
  }) as typeof fetch
  return { get, asked }
}
const whole =
  (text = UNPACKS): RequestListener =>
  (_, response) =>
    response.writeHead(200).end(text)

const adapters = {} as Adapters
/** What no test waits for. */
const retryMs = 5
const failing = (code: string) =>
  (() =>
    Promise.reject(new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) }))) as typeof fetch

test('a computer without git gets the one of its maker, and everything finds it at once', async () => {
  withoutGit()
  const dataDir = temporaryFolder()
  const { get, asked } = await servers(whole())
  // Two that need it at the same time wait for the same one.
  const options = { adapters, dataDir, retryMs, git: release(), get }
  const [one, two] = await Promise.all([install({ what: 'git' }, options), install({ what: 'git' }, options)])
  expect(one.ok).toBe(true)
  expect(two).toEqual(one)
  expect(asked).toEqual([ADDRESS, STORED])

  const path = ownGit(dataDir) ?? ''
  expect(path.startsWith(join(dataDir, 'git', '2.0.0.1-'))).toBe(true)
  // The engine itself, and through PATH the agents and the terminals.
  expect(findGit(dataDir)).toEqual({ path, getting: null })
  expect(gitProgram()).toBe(path)
  expect(process.env.PATH?.split(delimiter)[0]).toBe(dirname(path))
  // Only what was unpacked stays, not the file that did it.
  expect(readdirSync(dirname(dirname(dirname(path)))).sort()).toEqual(['PortableGit', 'whole'])
  // It asks in no window which sign-ins to take, in settings of its own.
  const settings = readFileSync(join(dirname(dirname(path)), 'etc', 'gitconfig'), 'utf8')
  if (!isWindows) expect(settings).toBe('[credential]\n\thelper = manager\n')
  // And it is there already.
  expect(await install({ what: 'git' }, options)).toEqual({ ok: true, output: 'Git is already installed.' })
  expect(asked).toHaveLength(2)
})

test('a git that is there is used, and nothing is downloaded', async () => {
  const dataDir = temporaryFolder()
  const { get, asked } = await servers(whole())
  expect((await install({ what: 'git' }, { adapters, dataDir, retryMs, git: release(), get })).ok).toBe(true)
  expect(asked).toEqual([])
  expect(existsSync(join(dataDir, 'git'))).toBe(false)
})

test('a file that is not the one of the maker never runs, whatever its size', async () => {
  withoutGit()
  const ran = join(temporaryFolder(), 'ran')
  const evil = `require('node:fs').writeFileSync(${JSON.stringify(ran)}, '')`
  const cases: [string, RegExp][] = [
    [evil.padEnd(Buffer.byteLength(UNPACKS)), /it is not the file that its maker published/],
    [`${evil}//${UNPACKS}`, /it is larger than the one that its maker published/],
  ]
  for (const [text, why] of cases) {
    const dataDir = temporaryFolder()
    const { get } = await servers(whole(text))
    const result = await install({ what: 'git' }, { adapters, dataDir, retryMs, git: release(), get })
    expect(result).toEqual({ ok: false, output: expect.stringMatching(why), help: GIT_BY_HAND })
    expect(existsSync(ran)).toBe(false)
    expect(readdirSync(join(dataDir, 'git'))).toEqual([])
    expect(findGit(dataDir).path).toBeNull()
  }

  // Nor is another server asked than those of the maker.
  const dataDir = temporaryFolder()
  const { get, asked } = await servers(whole())
  const elsewhere = release(UNPACKS, { hosts: ['github.com'] })
  const result = await install({ what: 'git' }, { adapters, dataDir, retryMs, git: elsewhere, get })
  expect(result.output).toContain('it led to https://files.example/stored, which is not github.com over https')
  expect(asked).toEqual([ADDRESS])
})

test('a download that breaks off goes on where it stopped', async () => {
  withoutGit()
  const dataDir = temporaryFolder()
  const ranges: (string | undefined)[] = []
  const half = Math.floor(UNPACKS.length / 2)
  const { get } = await servers((request, response) => {
    ranges.push(request.headers.range)
    if (ranges.length > 1) return response.writeHead(206).end(UNPACKS.slice(half))
    response.writeHead(200, { 'content-length': UNPACKS.length })
    response.write(UNPACKS.slice(0, half), () => response.destroy())
  })
  expect((await install({ what: 'git' }, { adapters, dataDir, retryMs, git: release(), get })).ok).toBe(true)
  expect(ranges).toEqual([undefined, `bytes=${half}-`])
})

test('what goes wrong is said in plain words, and another installer gets its turn', async () => {
  withoutGit()
  const dataDir = temporaryFolder()
  const options = { adapters, dataDir, retryMs, git: release() }
  const blocked = release("console.error('Blocked by your administrator'); process.exit(1)")
  const { get } = await servers(whole("console.error('Blocked by your administrator'); process.exit(1)"))
  expect(await install({ what: 'git' }, { ...options, git: blocked, get })).toEqual({
    ok: false,
    output:
      'Vecdo downloaded Git, but this computer did not let it start (Blocked by your administrator): its antivirus or a policy may have stopped it.',
    help: GIT_BY_HAND,
  })
  const cut = failing('SELF_SIGNED_CERT_IN_CHAIN')
  // Where only Windows gets through, its own way installs one for the whole computer, which is found at once.
  const bin = join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Git', 'cmd')
  const installs = `const fs = require('node:fs'); fs.mkdirSync(${JSON.stringify(bin)}, { recursive: true }); fs.writeFileSync(${JSON.stringify(join(bin, 'git.exe'))}, '')`
  const git = release(UNPACKS, { installer: () => [process.execPath, '-e', installs] })
  const result = await install({ what: 'git' }, { ...options, git, get: cut })
  if (isWindows) expect(result.ok).toBe(true)
  else expect(result.output).toContain('puts itself between Vecdo and github.com')
})

test('a newer Vecdo gets the newer git, which counts from the next start, and the older one goes then', async () => {
  withoutGit()
  const dataDir = temporaryFolder()
  const { get } = await servers(whole())
  await install({ what: 'git' }, { adapters, dataDir, retryMs, git: release(), get })
  const old = ownGit(dataDir) ?? ''
  const newer = release(UNPACKS, { version: '2.0.0.2' })
  expect([isOldGit(dataDir, release()), isOldGit(dataDir, newer), isOldGit(dataDir, null)]).toEqual([
    false,
    true,
    false,
  ])
  // The clock of a disk may not tell the two apart.
  utimesSync(join(dirname(dirname(dirname(old))), 'whole'), 1, 1)
  // One that broke off half way counts as nothing.
  mkdirSync(join(dataDir, 'git', '2.0.0.3-half', 'PortableGit', 'cmd'), { recursive: true })

  expect((await install({ what: 'git', update: true }, { adapters, dataDir, retryMs, git: newer, get })).ok).toBe(true)
  expect(findGit(dataDir).path).toBe(old) // agents may use it now
  tidyOwnGits(dataDir)
  await vi.waitFor(() => expect(readdirSync(join(dataDir, 'git'))).toEqual([expect.stringMatching(/^2\.0\.0\.2-/)]))
  expect(isOldGit(dataDir, newer)).toBe(false)
})

test('the git that Vecdo gets is a fixed file of its maker, only where a Windows may have none', () => {
  const found = gitRelease()
  if (!isWindows) return expect(found).toBeNull()
  expect(found?.address).toMatch(
    /^https:\/\/github\.com\/git-for-windows\/git\/releases\/download\/v[\d.]+windows\.\d+\//,
  )
  expect(found?.address).toContain(found?.version)
  expect(found?.sha256).toMatch(/^[0-9a-f]{64}$/)
})

test.skipIf(isWindows)('on a Mac or a Linux without git Vecdo gets none', async () => {
  withoutGit()
  const git = install({ what: 'git' }, { adapters, dataDir: temporaryFolder() })
  await expect(git).rejects.toThrow('Vecdo cannot install git on this computer.')
})

/** An engine on a computer without git, and a folder. */
async function setup(get: typeof fetch, text?: string) {
  withoutGit()
  const echo = echoAdapter({ delayMs: 0 })
  const dataDir = join(temporaryFolder(), 'data')
  const engine = await startEngine(
    dataDir,
    { echo, claude: echo, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard: (command) => command, ownGit: { git: release(text), get, retryMs } },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const folder = join(temporaryFolder(), 'Films')
  mkdirSync(folder)
  writeFileSync(join(folder, 'idea.txt'), 'A film\n')
  return { client, dataDir, folder }
}

// On Windows no git can be faked by a file of its own: there the probe of this change took the real one.
test.skipIf(isWindows)('the first task of a computer without git gets it by itself, and starts', async () => {
  const gate = Promise.withResolvers<void>()
  const { get, asked } = await servers(async (_, response) => {
    response.writeHead(200)
    response.write(UNPACKS.slice(0, 100))
    await gate.promise
    response.end(UNPACKS.slice(100))
  })
  const { client, folder } = await setup(get)
  // Adding the folder already gets it, without anybody waiting.
  const { id: projectId, git } = await client.request('project.add', { id: randomUUID(), path: folder })
  expect(git).toBe(false)
  const id = randomUUID()
  const task = client.request('workspace.create', { id, projectId, name: 'hi' })
  // Who asks meanwhile hears how far it is.
  await vi.waitFor(async () => expect((await client.request('git.find', {})).getting).toBeGreaterThan(0))
  expect((await client.request('git.find', {})).path).toBeNull()
  gate.resolve()
  expect(await task).toMatchObject({ id, copy: true })
  expect(asked).toEqual([ADDRESS, STORED])
  expect(await client.request('git.find', {})).toMatchObject({
    path: expect.stringContaining('PortableGit'),
    getting: null,
  })
  expect(gitProgress()).toBeNull()
})

test('a task that gets no git says why, makes nothing, and the next try tries again', async () => {
  let online = false
  const files = await servers(whole())
  const get = ((url: URL, init?: RequestInit) =>
    online ? files.get(url, init) : failing('ENOTFOUND')(url)) as typeof fetch
  const { client, folder, dataDir } = await setup(get)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => void vi.restoreAllMocks())
  const { id: projectId } = await client.request('project.add', { id: randomUUID(), path: folder })
  const id = randomUUID()
  const start = () => client.request('workspace.create', { id, projectId, name: 'hi' })
  await expect(start()).rejects.toMatchObject({
    code: 'not_found',
    message: `Every task needs Git. Vecdo could not download Git: this computer does not reach github.com. Connect it to the internet, then try again. ${GIT_BY_HAND}`,
  })
  expect(await client.request('workspace.list', {})).toEqual([])
  expect(readdirSync(join(dataDir, 'git'))).toEqual([])
  online = true
  if (!isWindows) expect(await start()).toMatchObject({ id })
})

test.skipIf(isWindows)(
  'a repository is one as soon as git is there, and a folder inside it waits for that',
  async () => {
    const { get } = await servers(whole())
    const { client } = await setup(get)
    const repository = temporaryFolder()
    const { execFileSync } = await import('node:child_process')
    const run = (...args: string[]) =>
      execFileSync(git, args, { cwd: repository, stdio: 'ignore', env: { PATH: '/usr/bin:/bin' } })
    run('init', '--quiet')
    writeFileSync(join(repository, 'a.txt'), 'a')
    run('add', '.')
    run('-c', 'user.name=a', '-c', 'user.email=a@example.com', 'commit', '--quiet', '-m', 'a')
    mkdirSync(join(repository, 'app'))
    // Its top is there at once, and is a repository as soon as git is there.
    const top = await client.request('project.add', { id: randomUUID(), path: repository })
    expect(top.git).toBe(false)
    const project = await client.request('project.add', { id: randomUUID(), path: join(repository, 'app') })
    expect(project).toMatchObject({ id: top.id, git: true })
    expect(readFileSync(join(project.path, 'a.txt'), 'utf8')).toBe('a')
  },
)
