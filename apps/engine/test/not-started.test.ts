import type { Account } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { ClaudeAdapter } from '../src/adapters/claude.ts'
import { CodexAdapter } from '../src/adapters/codex.ts'
import { finishedLogin } from '../src/agent-process.ts'
import { type EngineEnd, NotStarted, notStarted, whyNoEngine } from '../src/not-started.ts'
import { programIn, startFailures } from '../src/windows-helper.ts'
import { temporaryFolder, timeLeft } from './helpers.ts'

const CLAUDE = 'C:\\Users\\Ann\\.local\\bin\\claude.exe'
const outside = (code: number, program = CLAUDE) => `Could not start ${program}: Windows error ${code}\r\n`

test('a CLI that a rule, App Control or a virus scanner blocks says so and what to do, and is not tried again', () => {
  for (const [code, words] of [
    [1260, 'A rule of this computer blocks claude.exe (Windows error 1260). Ask who looks after this computer'],
    [4551, 'Windows does not trust claude.exe and blocks it (Windows error 4551).'],
    [225, 'The virus scanner of this computer blocks claude.exe (Windows error 225). In Windows Security ›'],
    [193, 'Windows cannot run claude.exe: its file is damaged, or made for another kind of computer'],
  ] as const) {
    const why = notStarted(outside(code), CLAUDE)
    expect(why, String(code)).toBeInstanceOf(NotStarted)
    expect(why?.message).toContain(words)
    expect(why?.message).toContain(CLAUDE)
    expect(why?.retry).toBe('never')
  }
})

test('one that is being updated is tried as often as before, and what nobody knows only a little', () => {
  expect(notStarted(outside(32), CLAUDE)?.retry).toBe('often')
  expect(notStarted(outside(5), CLAUDE)).toMatchObject({
    retry: 'little',
    message: `Windows did not start claude.exe (Windows error 5). The program: ${CLAUDE}`,
  })
  expect(notStarted(outside(2), CLAUDE)).toMatchObject({
    retry: 'little',
    message: expect.stringContaining('claude.exe is not there any more'),
  })
})

test('in the guard the number of the error says the same, and what the guard says better itself stays', () => {
  // As it is on a real Windows, with the helper of today.
  const inGuard = (code: number, words = `CreateProcessW failed with error code ${code} (0x${code.toString(16)}).`) =>
    `Could not start the program in the guard: backend_error: ${words} (CreateProcessW(PROC_THREAD_ATTRIBUTE_SECURITY_ENVIRONMENT) failed: WIN32_ERROR(${code}) (working directory: C:\\shop (from process.cwd)))\r\n`
  const ruled =
    'Windows blocked the sandboxed process launch because of an IT-managed policy rule (ERROR_ACCESS_DISABLED_BY_POLICY, 1260). Contact your system administrator to allow the target executable to run in an MXC sandbox.'
  expect(notStarted(inGuard(1260, ruled), CLAUDE)).toMatchObject({
    retry: 'never',
    message: expect.stringContaining('A rule of this computer blocks claude.exe (Windows error 1260)'),
  })
  expect(notStarted(inGuard(4551), CLAUDE)).toMatchObject({
    retry: 'never',
    message: expect.stringContaining('Windows does not trust claude.exe and blocks it (Windows error 4551)'),
  })
  expect(notStarted(inGuard(2), CLAUDE)).toMatchObject({
    retry: 'little',
    message: expect.stringContaining('claude.exe is not there any more'),
  })
  // Of a damaged one it says the same there.
  expect(notStarted(inGuard(2), process.execPath)).toMatchObject({
    retry: 'little',
    message: expect.stringContaining('although it is there: its file is damaged'),
  })
  // A rule against the container itself is about no program.
  const none =
    'Could not start the program in the guard: backend_error: failed to create the process security environment: CreateProcessSecurityEnvironment failed (HRESULT = 0x800704EC). Windows blocked creation of the requested sandbox because of an IT-managed policy rule (ERROR_ACCESS_DISABLED_BY_POLICY, 1260).'
  expect(notStarted(none, CLAUDE)).toMatchObject({
    retry: 'never',
    message: expect.stringMatching(/^A rule of this computer does not let Vecdo make its data guard/),
  })
  const held =
    'Could not start the program in the guard: msedge.exe (process 4711) keeps a file to itself that the guard has to protect. The file: C:\\x (0x80070020)'
  expect(notStarted(held, CLAUDE)).toBeNull()
})

test('words of a CLI that did start are never taken for its own start', () => {
  expect(notStarted('Error: not signed in', CLAUDE)).toBeNull()
  // What the CLI started itself did not start, not the CLI.
  expect(notStarted(`working\n${outside(1260, 'C:\\tools\\node.exe')}`, CLAUDE)).toBeNull()
  // The helper that has to start it is as good as the CLI, and is named, because that is what is blocked.
  const helper = '"C:\\Program Files\\Vecdo\\vecdo-windows.exe"'
  expect(notStarted(outside(1260, helper), CLAUDE)?.message).toContain('blocks vecdo-windows.exe')
})

test('the program of a command is found in a job of the helper and in its guard', () => {
  const helper = 'C:\\Vecdo\\vecdo-windows.exe'
  expect(programIn([CLAUDE, '-p', '--', 'x'])).toBe(CLAUDE)
  expect(programIn([helper, 'run', '--guard', 'C:\\p.json', '--', CLAUDE, '-p'])).toBe(CLAUDE)
  expect(programIn([helper, 'run', '--', helper, 'run', '--guard', 'p', '--', CLAUDE])).toBe(CLAUDE)
  expect(programIn([])).toBe('')
})

/**
 * A sign-in of Claude Code that takes a code, in which the words of the helper about a program that did not start stand
 * with what it was given: at once with FAKE_BLOCKED, and else once it has the code, of which only a right one signs in.
 */
const SIGN_IN = `
  const blocked = (given, code) => {
    const words = 'Could not start ' + process.execPath + given + ': Windows error 1260\\n'
    process.stderr.write(words, () => process.exit(code))
  }
  if (process.env.FAKE_BLOCKED) blocked('', 1)
  else {
    console.log("If the browser didn't open, visit:\\nhttps://claude.ai/oauth/authorize?x")
    process.stdout.write('Paste code here if prompted > ')
    process.stdin.on('data', (code) => blocked(' ' + String(code).trim(), String(code).startsWith('right') ? 0 : 1))
  }
`
const signsIn = [process.execPath, '-e', SIGN_IN, '--']
const left = timeLeft()

test('a sign-in whose program Windows blocked says that, and not to finish it in the browser', async () => {
  vi.stubEnv('FAKE_BLOCKED', '1')
  onTestFinished(() => void vi.unstubAllEnvs())
  const said = notStarted(outside(1260, process.execPath), process.execPath)?.message ?? 'nothing'
  const codex = new CodexAdapter({ guard: (command) => command, command: signsIn })
  const account = { id: 'one', family: 'codex', kind: 'login', home: temporaryFolder() } as Account
  await expect(codex.login(account)).rejects.toMatchObject({ code: 'invalid', message: said })
  expect(() => finishedLogin('Claude', { code: 1, said: 'No', waited: null })).toThrow('finish it in the browser')
})

test('a sign-in waits for a code only of a program that started, and one that took a code did start', async () => {
  onTestFinished(() => void vi.unstubAllEnvs())
  const folder = temporaryFolder()
  const pages: string[] = []
  const adapter = new ClaudeAdapter({
    ...{ guard: (command) => command, historyDir: folder, linkDir: folder, checkDir: folder, tmpDir: folder },
    command: signsIn,
    open: async (url) => void pages.push(url),
  })
  const account = { id: 'one', family: 'claude', kind: 'login', home: temporaryFolder() } as Account
  const nothingWaits = async () => {
    expect(adapter.signInState(account)).toBeNull()
    await expect(adapter.signInByCode(account)).rejects.toThrow('No sign-in of Claude Code waits for a code')
    await expect(adapter.giveSignInCode(account, 'right#half')).rejects.toThrow('No sign-in of Claude Code waits')
  }
  const signInWith = async (code: string) => {
    const done = adapter.login(account).then(
      () => null,
      (error: Error) => error,
    )
    await vi.waitFor(() => expect(adapter.signInState(account)).not.toBeNull(), { timeout: left() })
    await adapter.signInByCode(account)
    await adapter.giveSignInCode(account, code)
    return done
  }

  // One that ends without having signed in says so without the code, and what to do with the next one.
  const wrong = await signInWith('wrong-half#other-half')
  expect(wrong).toMatchObject({ code: 'unauthorized' })
  expect(wrong?.message).toMatch(
    /^The sign-in of Claude Code did not finish: .*paste the new code that the browser shows/,
  )
  await nothingWaits()

  // Blocked after the user asked for a code: neither the page with one nor anything that waits for one.
  vi.stubEnv('FAKE_BLOCKED', '1')
  const opened = pages.length
  const blocked = await adapter.login(account).catch((error: Error) => error)
  expect(blocked).toMatchObject({ code: 'invalid', message: expect.stringContaining('A rule of this computer blocks') })
  expect(pages).toHaveLength(opened)
  await nothingWaits()

  vi.stubEnv('FAKE_BLOCKED', '')
  expect(await signInWith('right-half#other-half')).toBeNull()
  await nothingWaits()
  for (const said of [wrong?.message, ...startFailures()]) expect(said).not.toMatch(/(wrong|right|other)-half/)
})

const end = (over: Partial<EngineEnd>): string =>
  whyNoEngine({
    said: '',
    dataDir: '/home/ann/vecdo',
    node: '/app/node',
    refused: null,
    code: 1,
    signal: null,
    ...over,
  })
const refusedBy = (code: string) => Object.assign(new Error(code), { code })

test('an engine that does not start says why in plain words', () => {
  expect(end({ said: 'SqliteError: file is not a database\n  code: "SQLITE_NOTADB"' })).toContain(
    'Its database in /home/ann/vecdo is damaged. Leave that folder as it is',
  )
  expect(end({ said: "Error: ENOSPC: no space left on device, open '/x'" })).toContain('The disk is full')
  expect(end({ said: "Error: EBUSY: resource busy or locked, open 'x'" })).toContain('Another program keeps its files')
  expect(end({ said: "Error: EPERM: operation not permitted, mkdir 'x'" })).toContain('It may not write in its folder')
  expect(end({ said: "Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'ws'" })).toContain('Install Vecdo again')
  expect(end({ code: 0xc0000135 })).toContain('A part of Vecdo is missing or damaged')
  expect(end({ refused: refusedBy('ENOENT') })).toContain('A part of Vecdo is missing: /app/node')
  expect(end({ refused: refusedBy('ENOENT'), node: 'node' })).toBe('node is not installed, or not where it was.')
  expect(end({ refused: refusedBy('UNKNOWN') })).toContain('did not let Vecdo start /app/node (UNKNOWN)')
  expect(end({ code: 0 })).toContain('Another engine of Vecdo still runs')
  expect(end({ code: null })).toContain('did not answer in time')
  expect(end({ code: null, signal: 'SIGKILL' })).toContain('ended it (SIGKILL)')
})

test('only the error that ended the engine says why, and its own words, which may have a key, are never shown', () => {
  const said = [
    'Error: EPERM: operation not permitted, unlink old.log',
    '    at cleanUp (x.js:1:1)',
    'TypeError: sk-secret-of-somebody is not a function',
    '    at start (y.js:1:1)',
  ].join('\n')
  expect(end({ said })).toBe(
    'It ended with an error that Vecdo does not know. Try again, and if it comes back, ask for help with the log.',
  )
})
