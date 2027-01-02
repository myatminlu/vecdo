import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Account, AgentEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { TurnInput } from '../src/adapter.ts'
import { AntigravityAdapter, FILE_STORE, LOGIN_FILE } from '../src/adapters/antigravity.ts'
import { keepPrivate, keepUnreadable, windowsGuard, windowsHasGuard } from '../src/guard.ts'
import { sealPrivate, windowsHelper } from '../src/windows-helper.ts'
import { temporaryFolder } from './helpers.ts'

// Antigravity in the data guard of Windows, with the real agy that its installer put on this computer before the tests
// (windows-guard.yml), and never a login: an account folder with a stand-in for its login file that is no JSON, whose
// error in agy's own log shows that agy read it there, and a sign-in that the user cancels, so nothing goes to Google.

const helper = windowsHelper()
const guarded = helper !== null && (await windowsHasGuard(helper))
const agy = join(process.env.LOCALAPPDATA ?? '', 'agy', 'bin', 'agy.exe')
const cmd = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe')
const STAND_IN = 'not-json-but-a-stand-in-of-the-test'

test.runIf(process.env.VECDO_EXPECT_GUARD === '1')('agy is installed for these tests', () => {
  expect(existsSync(agy)).toBe(true)
})

/** What agy logged in its app data folder, from all its logs there. */
function logged(appData: string): string {
  const logs = join(appData, 'log')
  return existsSync(logs)
    ? readdirSync(logs)
        .map((name) => readFileSync(join(logs, name), 'utf8'))
        .join('\n')
    : ''
}

/** The address on this computer on which agy waits for the browser to come back from Google's page. */
const backOf = (page: string) => new URL(page).searchParams.get('redirect_uri') ?? ''

/** `cancel`: whether the user comes back from Google's page without signing in, or never comes back. */
function setup({
  cancel = true,
  loginTimeoutMs,
  reachedWithinMs,
}: {
  cancel?: boolean
  loginTimeoutMs?: number
  reachedWithinMs?: number
} = {}) {
  const folder = temporaryFolder()
  const accounts = join(folder, 'accounts')
  // As the engine does: the folders of all accounts are closed in the guard, but each one for its own agents, and marked
  // so that no service of Windows reads them for an agent either.
  keepPrivate(accounts)
  mkdirSync(accounts)
  sealPrivate([accounts])
  // What the adapter opens for each command in the guard.
  const opened: string[][] = []
  const real = windowsGuard(helper as string, join(folder, 'policies'))
  const guard = (command: string[], writable: string[], closed?: string[]) => {
    opened.push(writable)
    return real(command, writable, closed)
  }
  const account = (id: string): Account => {
    const home = join(accounts, id)
    mkdirSync(home, { recursive: true })
    sealPrivate([home])
    return { id, family: 'antigravity', label: id, home, kind: 'login' } as Account
  }
  const pages: string[] = []
  const adapter = new AntigravityAdapter({
    ...{ guard, rootDir: join(folder, 'antigravity'), command: [agy], platform: 'win32' },
    ...(loginTimeoutMs ? { loginTimeoutMs } : {}),
    ...(reachedWithinMs === undefined ? {} : { reachedWithinMs }),
    // Google's page, from which the user comes back to agy without signing in.
    open: async (url) => {
      pages.push(url)
      if (!cancel) return
      const page = new URL(url)
      const back = new URL(page.searchParams.get('redirect_uri') ?? '')
      back.searchParams.set('state', page.searchParams.get('state') ?? '')
      back.searchParams.set('error', 'access_denied')
      await fetch(back)
    },
  })
  // And the folders of agy for each workspace, of which a turn opens only its own, as the engine does.
  keepPrivate(...adapter.privateFolders())
  return { folder, guard, account, adapter, pages, opened }
}

/** A command line of cmd in the guard, with what it may write. */
function inGuard(guard: (command: string[], writable: string[]) => string[], line: string[], writable: string[]) {
  const [file = '', ...args] = guard([cmd, '/d', '/c', ...line], writable)
  return spawnSync(file, args, { encoding: 'utf8', windowsHide: true })
}

/** The integrity labels of files and folders, in the words of Windows (SDDL), like `S:(ML;;NR;;;ME)`. */
function labelsOf(folder: string, ...paths: string[]): string[] {
  const script = join(folder, 'read-labels.ps1')
  writeFileSync(
    script,
    [
      "$code = @'",
      'using System;',
      'using System.Runtime.InteropServices;',
      'public static class LabelReader {',
      '  [DllImport("advapi32.dll", CharSet = CharSet.Unicode)]',
      '  static extern uint GetNamedSecurityInfoW(string name, int objType, uint secInfo, out IntPtr owner, out IntPtr group, out IntPtr dacl, out IntPtr sacl, out IntPtr sd);',
      '  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]',
      '  static extern bool ConvertSecurityDescriptorToStringSecurityDescriptorW(IntPtr sd, uint rev, uint secInfo, out IntPtr sddl, out uint len);',
      '  [DllImport("kernel32.dll")]',
      '  static extern IntPtr LocalFree(IntPtr hMem);',
      '  public static string Read(string path) {',
      '    IntPtr o, g, d, s, sd = IntPtr.Zero, sddl = IntPtr.Zero;',
      '    uint rc = GetNamedSecurityInfoW(path, 1, 0x10, out o, out g, out d, out s, out sd);',
      '    if (rc != 0) return "ERR:" + rc;',
      '    try {',
      '      uint len;',
      '      if (!ConvertSecurityDescriptorToStringSecurityDescriptorW(sd, 1, 0x10, out sddl, out len)) return "ERR_SDDL:" + Marshal.GetLastWin32Error();',
      '      return Marshal.PtrToStringUni(sddl) ?? "";',
      '    } finally {',
      '      if (sddl != IntPtr.Zero) LocalFree(sddl);',
      '      if (sd != IntPtr.Zero) LocalFree(sd);',
      '    }',
      '  }',
      '}',
      "'@",
      'Add-Type -TypeDefinition $code',
      '$args | ForEach-Object { [LabelReader]::Read($_) }',
    ].join('\r\n'),
  )
  const powerShell = join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  )
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, ...paths]
  return execFileSync(powerShell, args, { encoding: 'utf8', windowsHide: true })
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim())
}

/** The label of `sealPrivate` on a file: Medium, and no reading up, so that no service reads it for an agent. */
const SEALED = /\(ML;[^;]*;NR;;;ME\)/

test.runIf(guarded && existsSync(agy))(
  "a turn in the guard reads agy's login file in the account folder, and never the Credential Manager",
  async () => {
    const { folder, adapter, account } = setup()
    const one = account('one')
    const appData = join(one.home as string, 'agy')
    mkdirSync(appData)
    writeFileSync(join(appData, LOGIN_FILE), STAND_IN)
    const workspace = join(folder, 'workspace')
    mkdirSync(workspace)
    const input = {
      ...{ account: one, model: 'any', effort: null, key: null, instructions: 'Rules.', text: 'Hello' },
      ...{ attachments: [], withoutConversation: '', cwd: workspace, writable: [], readOnly: false, unguarded: false },
      ...{ skills: { user: null, project: null, builtin: null, off: [] }, hub: null, direct: [], session: null },
      useTool: async () => ({ allowed: false, message: 'no' }),
      ask: async () => '',
      permit: async () => ({ allowed: false, message: 'no' }),
      log: () => {},
    } as unknown as TurnInput
    const events: AgentEvent[] = []
    for await (const event of adapter.run(input).events) events.push(event)
    expect(events.at(-1)).toMatchObject({ type: 'turn.failed', reason: 'auth' })
    // agy says itself where it took the login from: the file of the account, which is no login.
    const said = logged(appData)
    expect(said).toContain(`Using file-based token storage because ${FILE_STORE} is set`)
    expect(said).toContain('failed to load stored token: failed to unmarshal token')
    expect(said).not.toContain('Failed to load stored token from keyring')
    // And the diagnostics say so too, without what is in the file.
    const diagnosed = adapter.diagnose(one).join('\n')
    expect(diagnosed).toContain(`file of the sign-in ${LOGIN_FILE} is there, ${STAND_IN.length} bytes`)
    expect(diagnosed).toContain('failed to unmarshal token')
    expect(diagnosed).not.toContain(STAND_IN)

    // The check of the account reads the same file, also in the guard.
    expect(await adapter.check(one)).toMatchObject({ signedIn: false })
    expect(logged(appData).match(/failed to unmarshal token/g)?.length).toBeGreaterThan(1)
  },
  180_000,
)

test.runIf(guarded && existsSync(agy))(
  'the login file of an account is closed to the agents of every other account',
  () => {
    const { guard, account } = setup()
    const one = account('one')
    const other = account('other')
    mkdirSync(join(one.home as string, 'agy'))
    writeFileSync(join(one.home as string, 'agy', LOGIN_FILE), STAND_IN)
    const read = (writable: string[]) => {
      const [file = '', ...args] = guard(
        [cmd, '/d', '/c', 'type', join(one.home as string, 'agy', LOGIN_FILE)],
        writable,
      )
      return spawnSync(file, args, { encoding: 'utf8', windowsHide: true })
    }
    // A turn of the account opens only its app data folder, and reads the login there.
    expect(read([join(one.home as string, 'agy')]).stdout).toContain(STAND_IN)
    const closed = read([join(other.home as string, 'agy')])
    expect(closed.stdout).not.toContain(STAND_IN)
    expect(closed.status).not.toBe(0)
  },
  60_000,
)

test.runIf(guarded && existsSync(agy))(
  "the sign-in runs agy login in the guard, opens only Google's page, and a cancelled one leaves no login",
  async () => {
    const { adapter, account, pages } = setup()
    const one = account('one')
    await expect(adapter.login(one)).rejects.toThrow(/^The sign-in of Antigravity did not finish/)
    expect(pages).toHaveLength(1)
    const page = new URL(pages[0] ?? '')
    expect(page.hostname).toBe('accounts.google.com')
    expect(new URL(page.searchParams.get('redirect_uri') ?? '').hostname).toBe('localhost')
    expect(existsSync(join(one.home as string, 'agy', LOGIN_FILE))).toBe(false)
    expect(logged(join(one.home as string, 'agy'))).not.toContain('Failed to load stored token from keyring')
    expect(adapter.diagnose(one).join('\n')).toContain('last sign-in through Vecdo: agy ended with 1')
    // Nothing of it keeps listening.
    await expect(fetch(backOf(pages[0] ?? ''))).rejects.toThrow()
  },
  180_000,
)

test.runIf(guarded && existsSync(agy))(
  'a sign-in that Vecdo stops, or that waits too long, ends agy in the guard with all that listens',
  async () => {
    const { adapter, account, pages } = setup({ cancel: false, loginTimeoutMs: 20_000 })
    const one = account('one')
    const stop = new AbortController()
    const stopped = adapter.login(one, stop.signal)
    await expect.poll(() => pages.length, { timeout: 60_000 }).toBe(1)
    // agy waits for the browser, until the engine ends.
    expect((await fetch(backOf(pages[0] ?? ''))).status).toBe(400)
    stop.abort()
    await expect(stopped).rejects.toThrow('The sign-in of Antigravity was stopped')
    await expect(fetch(backOf(pages[0] ?? ''))).rejects.toThrow()

    await expect(adapter.login(one)).rejects.toThrow(/^The sign-in of Antigravity waited 1 minute for the browser/)
    expect(pages).toHaveLength(2)
    await expect(fetch(backOf(pages[1] ?? ''))).rejects.toThrow()
    expect(existsSync(join(one.home as string, 'agy', LOGIN_FILE))).toBe(false)
  },
  180_000,
)

/** What Edge shows of a page, as text, or the name of its error, like `ERR_CONNECTION_TIMED_OUT`. */
async function inEdge(url: string): Promise<string> {
  const edge = join(process.env['ProgramFiles(x86)'] ?? '', 'Microsoft', 'Edge', 'Application', 'msedge.exe')
  const own = `--user-data-dir=${temporaryFolder()}`
  const child = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', own, '--dump-dom', url])
  let shown = ''
  child.stdout.on('data', (chunk) => {
    shown += chunk
  })
  await once(child, 'close')
  return /ERR_[A-Z_]+/.exec(shown)?.[0] ?? shown.replace(/<[^>]*>/g, ' ').trim()
}

/** What is in the files below `folder` that were written since `time`, but for those that go away or cannot be read. */
function writtenSince(time: number, folder: string): string[] {
  // Another test may remove one meanwhile, and a program may share one with nobody.
  const tried = <T>(read: () => T[]): T[] => {
    try {
      return read()
    } catch {
      return []
    }
  }
  return tried(() => readdirSync(folder, { withFileTypes: true })).flatMap((entry) => {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) return writtenSince(time, path)
    if (!entry.isFile()) return []
    return tried(() => (statSync(path).mtimeMs < time ? [] : [readFileSync(path, 'latin1')]))
  })
}

// On 2026-12-26 the browser of a user came back from Google and got no answer: ERR_CONNECTION_TIMED_OUT. So the way back
// is tried here from outside the guard, by both addresses of localhost and by a real browser, up to agy's own answer.
test.runIf(guarded && existsSync(agy))(
  'the browser, outside the guard, comes back to agy in it',
  async () => {
    const { account, adapter, pages } = setup({ cancel: false })
    const one = account('back')
    const ending = new AbortController()
    const signingIn = adapter.login(one, ending.signal).catch((error: Error) => error)
    await vi.waitFor(() => expect(pages).toHaveLength(1), { timeout: 120_000 })
    expect(adapter.signInState(one)).toEqual({ by: 'browser', why: null })
    const back = new URL(backOf(pages[0] ?? ''))
    for (const host of ['localhost', '127.0.0.1', '[::1]']) {
      const answer = await fetch(`http://${host}:${back.port}${back.pathname}?state=made-up&code=made-up`)
      expect([host, answer.status]).toEqual([host, 400])
    }
    expect(await inEdge(`${back.href}?state=made-up&code=made-up`)).toContain('state')
    ending.abort()
    await signingIn
    await expect(fetch(back)).rejects.toThrow()
  },
  180_000,
)

test.runIf(guarded && existsSync(agy))(
  'where nobody outside reaches agy in the guard, the sign-in goes on with a code, which stays nowhere',
  async () => {
    // As on a Windows before the update of 22 September 2026: Vecdo gives the way back up at once.
    const { folder, account, adapter, pages } = setup({ cancel: false, reachedWithinMs: 0 })
    const one = account('code')
    const started = Date.now()
    const signingIn = adapter.login(one).catch((error: Error) => error)
    await vi.waitFor(() => expect(pages).toHaveLength(1), { timeout: 120_000 })
    expect(backOf(pages[0] ?? '')).toBe('https://antigravity.google/oauth-callback')
    expect(adapter.signInState(one)).toEqual({ by: 'code', why: 'unreachable' })
    // No code of anybody, and without a network in this guard agy cannot even ask Google about it.
    adapter.giveSignInCode(one, 'made-up-code-of-the-test')
    const failed = await signingIn
    expect(String(failed)).toBe(
      'RequestError: Antigravity could not reach its server. Check the internet connection, then try again.',
    )
    // That agy took the code and asked with it, in its own words, which are for the diagnostics alone.
    expect(adapter.diagnose(one).join('\n')).toMatch(
      /last sign-in through Vecdo: agy ended with \d+: .*token exchange failed/,
    )
    const appData = join(one.home ?? '', 'agy')
    expect(existsSync(join(appData, LOGIN_FILE))).toBe(false)
    // Nor in any other file that was written meanwhile where the guard lets agy write. The last of them is of this test, to
    // show that they were looked at.
    writeFileSync(join(folder, 'last'), 'the last file of this test')
    const written = writtenSince(started, tmpdir())
    expect(written).toContain('the last file of this test')
    for (const text of [String(failed), adapter.diagnose(one).join('\n'), ...written])
      expect(text).not.toContain('made-up-code-of-the-test')
  },
  180_000,
)

test.runIf(guarded && existsSync(agy))("the secrets of agy's plugins are closed to the agents of every account", () => {
  const { guard, account, adapter } = setup()
  const [secrets = ''] = adapter.userSecrets()
  // As the engine does when it starts.
  keepUnreadable(secrets)
  if (!existsSync(secrets)) {
    const made = !existsSync(dirname(secrets))
    mkdirSync(dirname(secrets), { recursive: true })
    writeFileSync(secrets, STAND_IN)
    onTestFinished(() => rmSync(made ? dirname(secrets) : secrets, { recursive: true, force: true }))
  }
  const one = account('one')
  const [file = '', ...args] = guard([cmd, '/d', '/c', 'type', secrets], [one.home as string])
  const read = spawnSync(file, args, { encoding: 'utf8', windowsHide: true })
  expect(read.stdout).not.toContain(STAND_IN)
  expect(read.status).not.toBe(0)
})

test.runIf(guarded && existsSync(agy))(
  'agy writes its login in the guard, the engine marks it, and the agents of another account never read it, also rewritten',
  async () => {
    const { folder, guard, account, adapter } = setup()
    const one = account('one')
    const other = account('other')
    const appData = join(one.home as string, 'agy')
    const file = join(appData, LOGIN_FILE)
    mkdirSync(appData)
    // As agy does in a turn, whose app data folder is all that it may write: it writes the file, then renews it by
    // writing another one and moving it over the first.
    const write = (path: string) => inGuard(guard, ['echo', STAND_IN, '>', path], [appData])
    expect(write(file).status).toBe(0)
    const written = labelsOf(folder, appData, file)
    console.log(`The labels after a write in the guard: folder ${written[0]}, file ${written[1]}`)
    const unreadable = () => {
      const read = inGuard(guard, ['type', file], [join(other.home as string, 'agy')])
      expect(read.stdout).not.toContain(STAND_IN)
      expect(read.status).not.toBe(0)
    }
    unreadable()
    // The check of the account, after which the adapter marks the login file again, as after a sign-in or a turn.
    expect(await adapter.check(one)).toMatchObject({ signedIn: false })
    expect(labelsOf(folder, file)[0]).toMatch(SEALED)

    const renewed = join(appData, 'renewed.tmp')
    expect(write(renewed).status).toBe(0)
    expect(inGuard(guard, ['move', '/y', renewed, file], [appData]).status).toBe(0)
    console.log(`The label after agy renewed it in the guard: ${labelsOf(folder, file)[0]}`)
    unreadable()
    expect(readFileSync(file, 'utf8')).toContain(STAND_IN)
    expect(await adapter.check(one)).toMatchObject({ signedIn: false })
    expect(labelsOf(folder, file)[0]).toMatch(SEALED)
    unreadable()
  },
  180_000,
)

test.runIf(guarded && existsSync(agy))(
  "a turn writes only agy's app data folder of its account, never the account folder that is agy's --gemini_dir",
  async () => {
    const { folder, guard, adapter, account, opened } = setup()
    const one = account('one')
    const appData = join(one.home as string, 'agy')
    const workspace = join(folder, 'workspace')
    mkdirSync(workspace)
    const input = {
      ...{ account: one, model: 'any', effort: null, key: null, instructions: 'Rules.', text: 'Hello' },
      ...{ attachments: [], withoutConversation: '', cwd: workspace, writable: [], readOnly: false, unguarded: false },
      ...{ skills: { user: null, project: null, builtin: null, off: [] }, hub: null, direct: [], session: null },
      useTool: async () => ({ allowed: false, message: 'no' }),
      ask: async () => '',
      permit: async () => ({ allowed: false, message: 'no' }),
      log: () => {},
    } as unknown as TurnInput
    for await (const _ of adapter.run(input).events);
    const writable = opened.find((paths) => paths.includes(workspace))
    expect(writable).toContain(appData)
    expect(writable).not.toContain(one.home)
    // With what the turn may write: the settings, hooks and servers of agy in its --gemini_dir stay the engine's.
    const settings = join(one.home as string, 'settings.json')
    const tried = inGuard(guard, ['echo', '{}', '>', settings], writable ?? [])
    expect(tried.status).not.toBe(0)
    expect(existsSync(settings)).toBe(false)
    // And what is its own it writes.
    expect(inGuard(guard, ['echo', 'x', '>', join(appData, 'note.txt')], writable ?? []).status).toBe(0)
  },
  180_000,
)
