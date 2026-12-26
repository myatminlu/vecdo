import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { codexParser } from '../src/adapters/codex.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { findPrograms, foundProgram, gitProgram } from '../src/platform.ts'
import { NO_GIT, problemOf, withDetails } from '../src/problems.ts'
import { execFile } from '../src/processes.ts'
import { setup as setupAgents } from './adapters-setup.ts'
import { connect, memorySecrets, temporaryFolder } from './helpers.ts'

// The registry of Windows has the git of the computer that runs the tests, which they hide.
vi.mock(import('../src/registry.ts'), () => ({ registryText: () => null }))

const isWindows = process.platform === 'win32'
/** The git of this computer, found before a test hides it. */
const git = foundProgram('git') ?? ''

/** Lets the engine find only the programs in `folder`, as on a computer without the others. */
function onlyPrograms(folder: string): void {
  vi.stubEnv('PATH', folder)
  // Where the installer of Git for Windows puts it.
  vi.stubEnv('ProgramFiles', folder)
  vi.stubEnv('LOCALAPPDATA', folder)
  findPrograms()
}

async function setup() {
  onTestFinished(() => {
    vi.unstubAllEnvs()
    findPrograms()
  })
  const echo = echoAdapter({ delayMs: 0 })
  const dataDir = join(temporaryFolder(), 'data')
  const adapters = { echo, claude: echo, codex: echo, antigravity: echo }
  const engine = await startEngine(dataDir, adapters, { secrets: memorySecrets(), guard: (command) => command })
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => logged.mockRestore())
  const folder = join(temporaryFolder(), 'Films')
  mkdirSync(folder)
  writeFileSync(join(folder, 'idea.txt'), 'A film\n')
  const add = async () => (await client.request('project.add', { id: randomUUID(), path: folder })).id
  const start = (projectId: string, id: string = randomUUID()) =>
    client.request('workspace.create', { id, projectId, name: 'hi' })
  return { client, dataDir, folder, add, start, logged }
}

/** What a client hears of a request that fails. */
const failure = (request: Promise<unknown>): Promise<{ code: string; message: string }> =>
  request.then(
    () => Promise.reject(new Error('It worked')),
    ({ code, message }) => ({ code, message }),
  )

// A Windows without git, on 2026-12-26: the folder was added, and its first task ended with "Internal error" alone.
test('without git the first task says that git is missing, and works once it is installed', async () => {
  const { client, dataDir, add, start } = await setup()
  onlyPrograms(temporaryFolder())
  const project = await add()
  const id = randomUUID()
  expect(await failure(start(project, id))).toEqual({ code: 'not_found', message: NO_GIT })
  expect(NO_GIT).toMatch(/^Git is not installed .* Every task needs it, whichever agent works on it\./)
  expect(await client.request('workspace.list', {})).toEqual([])
  expect(existsSync(join(dataDir, 'folders'))).toBe(false)

  // The user installs it and presses "Try again", which repeats the same request: the same engine goes on.
  vi.stubEnv('PATH', [dirname(git), ...(isWindows ? [] : ['/usr/bin', '/bin'])].join(delimiter))
  expect(await start(project, id)).toMatchObject({ id, copy: true })
})

test.skipIf(isWindows)('the git of macOS that only offers to install one counts as none', async () => {
  const { add, start, logged } = await setup()
  const bin = temporaryFolder()
  const said = 'xcode-select: note: No developer tools were found, requesting install.'
  writeFileSync(join(bin, 'git'), `#!/bin/sh\necho "${said}" >&2\nexit 1\n`)
  chmodSync(join(bin, 'git'), 0o755)
  onlyPrograms(bin)
  expect((await failure(start(await add()))).message).toBe(NO_GIT)
  // The whole error is still in engine.log.
  expect(String(logged.mock.calls.flat().at(-1))).toContain(said)
})

test('a project whose folder is gone says so, and a task that is there already stays', async () => {
  const { folder, add, start } = await setup()
  const project = await add()
  const made = await start(project)
  // Windows refuses for a moment while a git command of the engine still has the folder open.
  rmSync(folder, { recursive: true, maxRetries: 10 })
  expect(await failure(start(project))).toEqual({
    code: 'not_found',
    message: expect.stringMatching(/^The folder of Films is not there any more\. Put it back/),
  })
  expect(await start(project, made.id)).toMatchObject({ id: made.id })
})

test('what git says of a folder that it cannot keep reaches the user, and the whole error the log', async () => {
  const { folder, add, start, logged } = await setup()
  // A repository in the folder that has no commit yet, which git cannot add.
  const inside = join(folder, 'inside')
  mkdirSync(inside)
  await new Promise((resolve) => execFile(git, ['init', '--quiet', inside], resolve))
  const { code, message } = await failure(start(await add()))
  expect(code).toBe('internal')
  expect(message).toMatch(/^Git could not do its part: .*inside/)
  expect(message).not.toContain('Command failed')
  expect(String(logged.mock.calls.flat().at(-1))).toContain('Command failed')
})

test('errors of the system say what the user can do, without the home folder, and unknown ones only where to look', () => {
  const system = (code: string, more: object) => Object.assign(new Error(`${code}: it failed`), { code, ...more })
  const place = join(homedir(), 'films', 'a.mp4')
  expect(problemOf(system('ENOSPC', { syscall: 'write' }))).toMatch(/^The disk is full/)
  expect(problemOf(system('SQLITE_FULL', {}))).toMatch(/^The disk is full/)
  const held = problemOf(system('EPERM', { syscall: 'rename', path: place }))
  expect(held).toMatch(/^This computer did not let Vecdo use ~.films.a\.mp4: another program has it open/)
  expect(problemOf(system('ENOENT', { syscall: 'open', path: place }))).toMatch(/^~.films.a\.mp4 is not there any more/)
  expect(problemOf(system('EACCES', { syscall: 'spawn agy', path: 'agy' }))).toMatch(/did not let Vecdo start agy/)
  expect(problemOf(system('ENOENT', { syscall: 'spawn no-such-cli', path: 'no-such-cli' }))).toBe(
    'no-such-cli is not installed, or not where it was.',
  )
  // Node says the same when the program is there and the folder to start it in is not.
  expect(problemOf(system('ENOENT', { syscall: `spawn ${gitProgram()}`, path: gitProgram() }))).toMatch(
    /^A folder that this needs is not there any more/,
  )

  const key = `ghp_${'a1B2'.repeat(9)}`
  const cmd = `${gitProgram()} -c a=b fetch`
  const refused = `hint: look\nfatal: unable to access 'https://me:${key}@example.com/me@example.com' from ${place}\n`
  const said = problemOf(Object.assign(new Error(`Command failed: ${cmd}\n${refused}`), { code: 128, cmd }))
  expect(said).toMatch(/^Git could not do its part: fatal: unable to access/)
  for (const hidden of [key, 'me@example.com', homedir(), 'hint']) expect(said).not.toContain(hidden)

  // Not the words of an error that Vecdo does not know, nor those of another program: they can hold anything.
  const others = [
    new SyntaxError(`Unexpected token, "${key}" is not valid JSON`),
    Object.assign(new Error(`Command failed: security find\n${key}`), { code: 1, cmd: 'security find' }),
    key,
    null,
    undefined,
  ]
  for (const other of others) expect(problemOf(other)).toMatch(/^Something went wrong inside Vecdo, .* engine\.log/)
})

test('a CLI that says only "Internal error" is asked for its details, and a real reason stays as it is', () => {
  expect(withDetails('error creating thread: no config', 'more')).toBe('error creating thread: no config')
  expect(withDetails('Internal error', { details: 'The model did not answer' })).toBe(
    'Internal error: The model did not answer',
  )
  expect(withDetails('Internal error', null)).toBe('Internal error (the agent gave no reason)')
  expect(withDetails('Internal error', { code: 7 })).toBe('Internal error (the agent gave no reason)')
  expect(withDetails('Internal error', `cannot read ${join(homedir(), 'x')}`)).not.toContain(homedir())
  const turn = { id: 't', status: 'failed', error: { message: 'Internal error', additionalDetails: 'Out of memory' } }
  expect(codexParser('/work')({ method: 'turn/completed', params: { turn } })).toMatchObject([
    { type: 'turn.failed', message: 'Internal error: Out of memory' },
  ])
})

test.each(['codex', 'antigravity'] as const)(
  'a refusal of %s has its reason in the chat and in the log',
  async (family) => {
    const { folder, account, say } = await setupAgents()
    const { id, end } = await say(await account(family, 'one'), 'refuse the disk of the agent is broken')
    expect(end).toMatchObject({
      type: 'turn.failed',
      message: expect.stringContaining('Internal error: the disk of the agent is broken'),
    })
    const logs = join(folder, 'data', 'logs')
    expect(readdirSync(logs)).toContain(`${id}.jsonl`)
    expect(readFileSync(join(logs, `${id}.jsonl`), 'utf8')).toContain('-32603')
  },
)
