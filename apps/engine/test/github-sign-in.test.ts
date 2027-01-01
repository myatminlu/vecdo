import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { GitHub } from '../src/github.ts'
import { GithubForGit } from '../src/github-git.ts'
import { GITHUB_PAGE, GithubSignIn, githubCodeIn } from '../src/github-sign-in.ts'
import { may, needOf } from '../src/levels.ts'
import { findGh, ghRelease, isOldGh, ownGh, tidyOwnGhs } from '../src/own-gh.ts'
import type { OwnRelease } from '../src/own-programs.ts'
import { findPrograms, foundProgram, isWindows } from '../src/platform.ts'
import { connect, isAlive, memorySecrets, temporaryFolder, timeLeft, writeWhole } from './helpers.ts'

// The user connects GitHub with a button and signs in themselves, in their own browser. The stand-in for the GitHub CLI is
// fakes/github-cli.mjs: nothing here reaches GitHub, and nobody signs in anywhere.

const left = timeLeft()
const until = <T>(look: () => T | Promise<T>) => vi.waitFor(look, { timeout: left() })
const FAKE = fileURLToPath(new URL('fakes/github-cli.mjs', import.meta.url))
const ME = { id: 7, login: 'me', name: 'Mya Thida' }

/** What the variables of the computer say of git and GitHub is put aside, and comes back after the test. */
function alone(how?: string) {
  vi.stubEnv('FAKE_GH', how)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(temporaryFolder(), 'gitconfig'))
  vi.stubEnv('GIT_CONFIG_PARAMETERS', undefined)
  onTestFinished(() => void vi.unstubAllEnvs())
}

/** The GitHub CLI of a user, `signedIn` as somebody, with what the user does on the page of GitHub. */
function githubOf(signedIn: typeof ME | null = null) {
  const folder = temporaryFolder()
  if (signedIn) writeFileSync(join(folder, 'signed-in'), JSON.stringify(signedIn))
  const asked = () =>
    existsSync(join(folder, 'asked.log'))
      ? readFileSync(join(folder, 'asked.log'), 'utf8')
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line) as string[])
      : []
  return {
    ...{ folder, asked, command: [process.execPath, FAKE, folder] },
    enter: () => writeWhole(join(folder, 'enter'), JSON.stringify(ME)),
    refuse: () => writeWhole(join(folder, 'refuse'), ''),
    break: () => writeWhole(join(folder, 'break'), ''),
    /** The program of the sign-in, once it said its code. */
    pid: () => until(() => Number(readFileSync(join(folder, 'signing-in'), 'utf8'))),
    signIns: () => asked().filter(([first, second]) => first === 'auth' && second === 'login'),
  }
}

/** Only the sign-in, without an engine. */
function signingIn(
  fake: ReturnType<typeof githubOf>,
  more: Partial<ConstructorParameters<typeof GithubSignIn>[0]> = {},
) {
  const pages: string[] = []
  const dataDir = temporaryFolder()
  const github = new GitHub(fake.command)
  const command = more.command ?? (() => fake.command)
  const signIn = new GithubSignIn({
    ...{ dataDir, github, command, release: null, open: async (page: string) => void pages.push(page) },
    git: new GithubForGit({ dataDir, github, command }),
    ...more,
  })
  onTestFinished(() => signIn.close())
  return { signIn, pages, dataDir, github }
}

test('the user connects GitHub with a code that they enter themselves, in the app and on every window of it', async () => {
  alone()
  const fake = githubOf()
  const pages: string[] = []
  const folder = temporaryFolder()
  const echo = echoAdapter({ delayMs: 0 })
  const adapters = { echo, claude: echo, codex: echo, antigravity: echo }
  const engine = await startEngine(folder, adapters, {
    ...{ secrets: memorySecrets(), guard: (command) => command, githubCommand: fake.command },
    openBrowser: async (page) => void pages.push(page),
  })
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const state = () => client.request('github.state', {})
  expect(await state()).toEqual({ name: null, tool: 'there', connecting: null, problem: null })
  // Nothing begins before the button is pressed, and no page opens before the user asks for it.
  expect(await client.request('github.code', {})).toBeNull()
  await expect(client.request('github.openPage', {})).rejects.toThrow('No sign-in of GitHub waits')
  expect(fake.signIns()).toEqual([])

  const connecting = client.request('github.connect', {})
  await until(async () => expect((await state()).connecting?.step).toBe('waits'))
  const code = await client.request('github.code', {})
  expect(code).toEqual({ code: 'AB12-CD34', page: GITHUB_PAGE, left: expect.any(Number) })
  expect(code?.left).toBeGreaterThan(14 * 60_000)
  expect(pages).toEqual([])
  await client.request('github.openPage', {})
  expect(pages).toEqual([GITHUB_PAGE])
  // Another window of the app joins this one, and no second sign-in begins.
  const other = await connect(engine)
  const joined = other.request('github.connect', {})
  fake.enter()
  expect(await Promise.all([connecting, joined])).toEqual([{ name: 'me' }, { name: 'me' }])
  expect(await state()).toEqual({ name: 'me', tool: 'there', connecting: null, problem: null })
  expect(await client.request('github.code', {})).toBeNull()
  // It asks for what the GitHub CLI asks for itself, makes no key and changes no settings of the user.
  expect(fake.signIns()).toEqual([
    [
      ...['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https'],
      ...['--web', '--skip-ssh-key', '--scopes', 'workflow'],
    ],
  ])
  // Whoever is signed in already, like in a terminal, is connected at once.
  expect(await client.request('github.connect', {})).toEqual({ name: 'me' })
  expect(fake.signIns()).toHaveLength(1)
})

test('only an app of the user gets the code and connects GitHub, never a terminal, a task or the bot', () => {
  for (const method of ['github.connect', 'github.code', 'github.openPage'] as const) {
    expect(needOf(method, {})).toBe('app')
    expect(may('terminal', needOf(method, {}))).toBe('no')
  }
})

test('cancelling ends the program, and nothing is signed in', async () => {
  alone()
  const fake = githubOf()
  const { signIn } = signingIn(fake)
  const connecting = signIn.connect()
  const pid = await fake.pid()
  await until(() => expect(signIn.code).not.toBeNull())
  signIn.stop()
  expect(await connecting).toEqual({ name: null })
  await until(() => expect(isAlive(pid)).toBe(false))
  expect(signIn.code).toBeNull()
  expect(await signIn.state()).toEqual({ name: null, tool: 'there', connecting: null, problem: null })
  // Again from the beginning, and the end of the engine ends it too.
  const again = signIn.connect()
  await until(() => expect(signIn.code).not.toBeNull())
  await signIn.close()
  expect(await again).toEqual({ name: null })
})

test('why it did not work is said in plain words, without the code', async () => {
  alone()
  /** What is said once GitHub ended it in this way, while the code waited to be entered. */
  const after = async (end: 'refuse' | 'break') => {
    const fake = githubOf()
    const { signIn } = signingIn(fake)
    const connecting = signIn.connect().catch((error: Error) => error.message)
    await until(() => expect(signIn.code).not.toBeNull())
    fake[end]()
    return connecting
  }
  expect(await after('refuse')).toBe('It was cancelled on the page of GitHub. Nothing was changed.')
  const broken = await after('break')
  expect(broken).toContain('The sign-in of GitHub did not finish: failed to authenticate via web browser: HTTP 500')
  expect(broken).not.toContain('AB12')

  // A page that is not the one of GitHub is never opened, and its code never shown.
  vi.stubEnv('FAKE_GH', 'elsewhere')
  const elsewhere = signingIn(githubOf())
  await expect(elsewhere.signIn.connect()).rejects.toThrow(
    'GitHub gave a page for its code that Vecdo does not open: https://github.com.example.net. Try again.',
  )
  expect([elsewhere.signIn.code, elsewhere.pages]).toEqual([null, []])

  // Without the internet nobody is called signed out.
  vi.stubEnv('FAKE_GH', 'broken')
  expect(await signingIn(githubOf(ME)).signIn.state()).toMatchObject({
    name: null,
    problem: expect.stringContaining('GitHub did not answer'),
  })
})

test('the code is found once all of it is said, in both ways in which the GitHub CLI says it', () => {
  const first = '\n! First copy your one-time code: AB12-CD34\n'
  const page = 'Open this URL to continue in your web browser: https://github.com/login/device'
  expect(githubCodeIn(first)).toBeNull()
  expect(githubCodeIn(`${first}${page}`)).toBeNull() // the line may go on
  expect(githubCodeIn(`${first}${page}\n`)).toEqual({ code: 'AB12-CD34', minutes: 15 })
  const colours = `\x1b[0;33m!\x1b[0m One-time code (\x1b[0;1;39mAB12-CD34\x1b[0m) copied to clipboard\n${page}\n`
  expect(githubCodeIn(colours)).toEqual({ code: 'AB12-CD34', minutes: 15 })
  expect(githubCodeIn(`${first}${page}?user=x\n`)).toEqual({ elsewhere: 'https://github.com' })
  expect(githubCodeIn(`${page}\n`)).toBeNull()
})

// ---- The GitHub CLI of its maker, where the computer has none ----

/** Takes the GitHub CLI of this computer away until the test ends. */
function withoutGh() {
  onTestFinished(() => {
    vi.unstubAllEnvs()
    findPrograms()
  })
  const git = dirname(foundProgram('git') ?? '')
  const empty = temporaryFolder()
  // Git is often in the same folder.
  const path = existsSync(join(git, isWindows ? 'gh.exe' : 'gh')) ? empty : git
  vi.stubEnv('PATH', path)
  findPrograms()
  expect(foundProgram('gh')).toBeNull()
}

/**
 * What stands in for the archive of the GitHub CLI: a script that puts its program where that has it. On Windows, where no
 * script is a program, it is that of Node.js.
 */
function ghOf(fake: { command: string[] }, version = '2.0.0'): { release: OwnRelease; get: typeof fetch } {
  const start = `#!/bin/sh\nexec ${fake.command.map((word) => `'${word}'`).join(' ')} "$@"\n`
  const text = `
const { chmodSync, copyFileSync, mkdirSync, writeFileSync } = require('node:fs')
mkdirSync('bin')
if (process.platform === 'win32') copyFileSync(process.execPath, 'bin/gh.exe')
else writeFileSync('bin/gh', ${JSON.stringify(start)}, { mode: 0o755 })
`
  const release = {
    ...{ version, address: 'https://github.com/cli/gh.zip', hosts: ['github.com'], unpacked: 0 },
    ...{ bytes: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex') },
    unpack: (file: string) => [process.execPath, file],
  }
  return { release, get: (async () => new Response(text)) as typeof fetch }
}

test('it is a fixed file of GitHub for each system that has none of its own', () => {
  const release = ghRelease()
  if (process.platform === 'linux') return expect(release).toBeNull()
  expect(release?.address).toMatch(/^https:\/\/github\.com\/cli\/cli\/releases\/download\/v[\d.]+\/gh_[\d.]+_\w+\.zip$/)
  expect(release?.address).toContain(`v${release?.version}/gh_${release?.version}_`)
  expect(release?.sha256).toMatch(/^[0-9a-f]{64}$/)
  expect(release?.unpack('x.zip')[0]).toMatch(isWindows ? /System32\\tar\.exe$/i : /^\/usr\/bin\/tar$/)
})

test('where the computer has no GitHub CLI, Vecdo gets it once the user pressed the button, and then connects', async () => {
  alone()
  withoutGh()
  const fake = githubOf()
  const { release, get } = ghOf(fake)
  const found = () => {
    const gh = foundProgram('gh')
    return gh ? [gh] : null
  }
  const { signIn, dataDir } = signingIn(fake, { release, getting: { get }, command: found })
  expect(await signIn.state()).toEqual({ name: null, tool: 'comes', connecting: null, problem: null })
  expect(ownGh(dataDir)).toBeNull()
  const before = process.env.PATH?.split(delimiter) ?? []
  const connecting = signIn.connect().catch(() => ({ name: null }))
  await until(() => expect(foundProgram('gh')).not.toBeNull())
  const own = ownGh(dataDir) ?? ''
  expect(own.startsWith(join(dataDir, 'github-cli', '2.0.0-'))).toBe(true)
  // The last on PATH, so that one of the user always counts more, and nothing else is found anew.
  expect(process.env.PATH?.split(delimiter)).toEqual([...before, dirname(own)])
  expect(foundProgram('gh')).toBe(own)
  expect(readdirSync(dirname(dirname(own))).sort()).toEqual(['bin', 'whole'])
  // What stands in for it on Windows knows no GitHub.
  if (!isWindows) {
    await until(() => expect(signIn.code?.code).toBe('AB12-CD34'))
    fake.enter()
    expect(await connecting).toEqual({ name: 'me' })
    expect((await signIn.state()).name).toBe('me')
  }
  await signIn.close()

  // The next start of the engine finds it again, but for one of the user.
  findPrograms()
  vi.stubEnv('PATH', before.join(delimiter))
  findPrograms()
  findGh(dataDir)
  expect(foundProgram('gh')).toBe(own)
  const theirs = join(temporaryFolder(), isWindows ? 'gh.exe' : 'gh')
  writeFileSync(theirs, '')
  chmodSync(theirs, 0o755)
  vi.stubEnv('PATH', [dirname(theirs), ...before].join(delimiter))
  findPrograms()
  findGh(dataDir)
  expect(foundProgram('gh')).toBe(theirs)

  // An older one is known, and what broke off goes.
  expect(isOldGh(dataDir, release)).toBe(false)
  expect(isOldGh(dataDir, { ...release, version: '2.0.1' })).toBe(true)
  mkdirSync(join(dataDir, 'github-cli', '2.0.1-half'), { recursive: true })
  tidyOwnGhs(dataDir)
  await until(() => expect(readdirSync(join(dataDir, 'github-cli'))).toHaveLength(1))
})

test('a GitHub CLI that cannot be had is said with why, and one that Vecdo does not have with where it is', async () => {
  alone()
  withoutGh()
  const fake = githubOf()
  const offline = (() =>
    Promise.reject(
      new TypeError('fetch failed', { cause: Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }) }),
    )) as typeof fetch
  const { release } = ghOf(fake)
  const none = signingIn(fake, { release, getting: { get: offline, retryMs: 1 }, command: () => null })
  await expect(none.signIn.connect()).rejects.toThrow('Vecdo could not download GitHub’s own tool:')
  expect(await none.signIn.state()).toEqual({ name: null, tool: 'comes', connecting: null, problem: null })
  expect(readdirSync(join(none.dataDir, 'github-cli'))).toEqual([])

  const missing = signingIn(fake, { command: () => null })
  expect((await missing.signIn.state()).tool).toBe('missing')
  await expect(missing.signIn.connect()).rejects.toThrow('https://cli.github.com')
})
