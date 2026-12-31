import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { type Account, type AgentEvent, percentLeft } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { TurnInput } from '../src/adapter.ts'
import {
  AntigravityAdapter,
  FILE_STORE,
  isGoogleSignIn,
  isGoogleSignInForCode,
  LOGIN_FILE,
  PLUGIN_SECRETS,
} from '../src/adapters/antigravity.ts'
import { withoutAddresses } from '../src/agent-process.ts'
import { macGuard, ownBranch } from '../src/guard.ts'
import { needOf } from '../src/levels.ts'
import { fake, setup } from './adapters-setup.ts'
import { collect, ended, newChat, temporaryFolder } from './helpers.ts'

// What only Antigravity does: its questions, its start, its sign-in on Windows, and the folder where agy keeps its login.
// What it does as the other agents is in adapters.test.ts and adapters-conversations.test.ts.

test('antigravity: questions with choices, several choices and own words', async () => {
  const { client, account, say } = await setup()
  const id = await account('antigravity', 'one')
  const answers: Record<string, string> = {
    'Which currency?': 'Neither, use kyat',
    'Which days?': 'Mon, Wed',
    'Which size?': 'L',
  }
  client.onDecision(({ id, status, title }) => {
    if (status === 'waiting') client.request('decision.answer', { id, answer: answers[title] ?? '' })
  })
  const { text, events } = await say(id, 'question')
  expect(JSON.parse(text)).toEqual({ q1_other: 'Neither, use kyat', q2: ['1', '3'], q3: '2' })
  expect(events.map(({ event }) => event.type)).not.toContain('tool.started') // the user sees the question itself
})

test('antigravity: instructions are up to date in every turn, credits and its own sandbox are off', async () => {
  const { client, account, project, say } = await setup()
  const id = await account('antigravity', 'one')
  const first = JSON.parse((await say(id, 'settings')).text)
  expect(first).toMatchObject({
    settings: { useG1Credits: false, enableTerminalSandbox: false, permissions: { ask: ['command(*)'] } },
    model: 'any',
  })
  expect(first.rules).toContain('.context/task/brief.md')
  await client.request('context.write', { projectId: project.id, name: 'rules.md', text: 'Use tabs.' })
  // In front of the message the change is said as well, for the other agents.
  const { text } = await say(id, 'a')
  expect(text).toContain('Use tabs.')
})

test('antigravity: a warning of the agent itself is not the end', async () => {
  const { account, say } = await setup()
  const { text, end } = await say(await account('antigravity', 'one'), 'warn')
  expect(end).toEqual({ type: 'turn.finished' })
  expect(text).toBe('\n⚠ This is dangerous.\nBut it is done.')
})

// Since 1.5.25 agy, which updates itself, says "5-hour usage limit reached" where it said "Individual quota reached". The
// first of its words Vecdo took for an error that nobody knows, tried twice and left the chat standing for good.
test.each([
  ['5-hour usage limit reached', false],
  ["You've reached your weekly limit. Resets Jan 2 at 9:00 AM.", false],
  ['Individual quota reached. Resets in 126h59m49s.', true],
])('antigravity: the chat waits for its limit when agy says "%s"', async (words, saysWhen) => {
  const { account, say, events } = await setup()
  const before = Date.now()
  const { end } = await say(await account('antigravity', 'one'), `limit: ${words}`)
  expect(end).toMatchObject({ type: 'turn.failed', reason: 'limit', message: words })
  expect(events.map(({ event }) => event.type)).not.toContain('turn.retrying')
  const at = end?.type === 'turn.failed' ? end.resetsAt : undefined
  if (saysWhen) expect((at ?? 0) - before).toBeGreaterThan(126 * 3_600_000)
  else expect(at).toBeUndefined()
  await vi.waitFor(() => expect(events.map(({ event }) => event.type)).toContain('turn.waits'), { timeout: 5_000 })
})

test('antigravity: the failures of the start', async () => {
  const { client, account, chat, events } = await setup()
  const accountId = await account('antigravity', 'one')
  await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'unknown', text: 'a' })
  await ended(events, 1)
  expect(events.at(-1)?.event).toMatchObject({ type: 'turn.failed', reason: 'model_unavailable' })
  vi.stubEnv('FAKE_LOGIN', 'signed out')
  onTestFinished(() => void vi.unstubAllEnvs())
  await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'any', text: 'b' })
  await ended(events, 2)
  expect(events.at(-1)?.event).toMatchObject({ type: 'turn.failed', reason: 'auth' })
  expect((await client.request('account.check', { id: accountId })).info?.signedIn).toBe(false)
})

// On Windows Antigravity's one account has a folder of its own, where agy keeps its login in a file, also in the guard,
// whose Credential Manager stays closed: signed in through `agy login` there, with Google's page opened by Vecdo.
test('antigravity on Windows: the login is a file of agy in the account folder, signed in through agy login', async () => {
  const { client, account, say, guard, opened, folder } = await setup({ platform: 'win32' })
  const id = await account('antigravity', 'one')
  const home = join(folder, 'data', 'accounts', id)
  expect((await client.request('account.check', { id })).home).toBe(home)
  expect((await client.request('account.check', { id })).info?.signedIn).toBe(false)
  // In the guard with only its folder open, and with the variable that keeps agy out of the Credential Manager.
  const check = guard.mock.calls.find(([command]) => command.includes('models'))
  expect(check?.[0].slice(-3)).toEqual([`--gemini_dir=${home}`, '--app_data_dir=agy', 'models'])
  expect(check?.[1]).toEqual([join(home, 'agy')])

  const signedIn = await client.request('account.login', { id })
  const login = guard.mock.calls.find(([command]) => command.includes('login'))
  expect(login?.[0].slice(-3)).toEqual([`--gemini_dir=${home}`, '--app_data_dir=agy', 'login'])
  expect(login?.[1]).toEqual([join(home, 'agy')])
  expect(signedIn.info?.signedIn).toBe(true)
  expect(opened).toHaveLength(1)
  expect(new URL(opened[0] ?? '').hostname).toBe('accounts.google.com')
  expect(existsSync(join(home, 'agy', LOGIN_FILE))).toBe(true)

  // A turn: its app data folder in the account folder, relative to the folder of the workspace, which agy wants.
  guard.mockClear()
  expect((await say(id, 'first')).text).toBe('first')
  const [command = [], writable = []] = guard.mock.calls.find(([command]) => command.includes('acp')) ?? []
  const appData = command.find((part) => part.startsWith('--app_data_dir='))?.slice('--app_data_dir='.length) ?? ''
  const gemini = command[command.indexOf('--gemini-dir') + 1] ?? ''
  expect(isAbsolute(appData)).toBe(false)
  expect(resolve(gemini, appData)).toBe(join(home, 'agy'))
  // Only agy's folder: the account's folder is agy's --gemini_dir for the check and the sign-in, whose settings, hooks and
  // servers nothing in a turn may make.
  expect(writable).toContain(join(home, 'agy'))
  expect(writable).not.toContain(home)
  // The conversation goes on, as it is in that folder.
  const again = await say(id, 'second')
  expect(again.text).toBe('first|second')
  expect(again.events.filter(({ event }) => event.type === 'notice')).toEqual([])
  expect(await say(id, 'environment')).toMatchObject({ text: FILE_STORE })
})

test('antigravity on Windows: a sign-in that is cancelled, or a page that is not Google, ends with why', async () => {
  const { client, account, opened } = await setup({ platform: 'win32' })
  const id = await account('antigravity', 'one')
  vi.stubEnv('FAKE_SIGN_IN', 'cancel')
  onTestFinished(() => void vi.unstubAllEnvs())
  await expect(client.request('account.login', { id })).rejects.toThrow(
    'The sign-in of Antigravity did not finish: Error: login cancelled: access_denied. Try again, and finish it in the browser.',
  )
  vi.stubEnv('FAKE_LOGIN_PAGE', 'https://accounts.google.com.example.net/o/oauth2/auth')
  await expect(client.request('account.login', { id })).rejects.toThrow(
    'Antigravity gave a sign-in page that Vecdo does not open: https://accounts.google.com.example.net',
  )
  expect(opened).toHaveLength(1) // only the first page
})

test('antigravity on Windows: a sign-in whose agy never started says why, and nothing of a browser', async () => {
  const why =
    'Could not start the program in the guard: msedge.exe keeps a file to itself. The file: C:\\x (0x80070020)'
  const home = join(temporaryFolder(), 'account')
  mkdirSync(home)
  const says = `console.error(${JSON.stringify(why)}); process.exit(1)`
  const guard = () => [process.execPath, '-e', says]
  const adapter = new AntigravityAdapter({ guard, rootDir: home, command: ['agy'], platform: 'win32' })
  const account = { id: 'a', family: 'antigravity', label: 'a', kind: 'login', home } as Account
  await expect(adapter.login(account)).rejects.toThrow(
    `The sign-in of Antigravity did not finish: ${why}. Try again.`, // and not "and finish it in the browser"
  )
  await expect(adapter.check(account)).rejects.toThrow(why)
})

// macOS and Linux keep agy as it was: its own login in the keychain, no app data folder of Vecdo, no variable for the file.
test.each(['darwin', 'linux'] as const)(
  'antigravity on %s: agy as before, with its own login, and a turn that cannot sign in renews it once',
  async (platform) => {
    const { client, account, say, guard, folder, workspace } = await setup({ platform })
    const id = await account('antigravity', 'one')
    expect((await client.request('account.check', { id })).home).toBeNull()
    guard.mockClear()
    expect(await say(id, 'environment')).toMatchObject({ text: 'none' })
    const own = join(folder, 'data/antigravity', workspace.path.replace(/[^a-zA-Z0-9]/g, '-'))
    const command = guard.mock.calls.find(([command]) => command.includes('acp'))?.[0]
    expect(command).toEqual([...fake('antigravity'), '--settings', expect.any(String), 'acp', '--gemini-dir', own])
    vi.stubEnv('FAKE_LOGIN', 'signed out')
    onTestFinished(() => void vi.unstubAllEnvs())
    const ran = await say(id, 'a')
    expect(ran.end).toMatchObject({ type: 'turn.failed', reason: 'auth', message: 'Authentication required' })
  },
)

test('antigravity on Windows: an account added before gets its folder once, and its turns end at once until it signs in there', async () => {
  const folder = temporaryFolder()
  const before = await setup({ platform: 'darwin', folder })
  const id = await before.account('antigravity', 'one')
  expect((await before.client.request('account.check', { id })).info?.signedIn).toBe(true)
  await before.close()
  const { client, say, guard } = await setup({ platform: 'win32', folder })
  // Not signed in from the start, before any check: it never looks usable, to fail only in a task.
  const moved = (await client.request('account.list', {})).find((account) => account.id === id)
  expect(moved?.home).toBe(join(folder, 'data', 'accounts', id))
  expect(moved?.info).toMatchObject({ signedIn: false, models: expect.arrayContaining([expect.anything()]) })
  const { home, info } = await client.request('account.check', { id })
  expect(home).toBe(join(folder, 'data', 'accounts', id))
  expect(info?.signedIn).toBe(false)
  // Renewing the login outside the guard cannot help there: once, with what the user does about it.
  guard.mockClear()
  const ran = await say(id, 'a')
  expect(ran.end).toMatchObject({
    type: 'turn.failed',
    reason: 'auth',
    message: expect.stringMatching(/^Antigravity is not signed in for Vecdo\. Sign in under Settings › Accounts/),
  })
  expect(guard.mock.calls.filter(([command]) => command.includes('acp'))).toHaveLength(1)
  expect(ran.events.filter(({ event }) => event.type === 'notice')).toEqual([])
  expect((await client.request('account.check', { id })).info?.signedIn).toBe(false)
  // Signed in there, it works.
  expect((await client.request('account.login', { id })).info?.signedIn).toBe(true)
  expect((await say(id, 'b')).end).toMatchObject({ type: 'turn.finished' })
})

test('antigravity on Windows: the sign-in ends with the engine, and nothing of it keeps listening', async () => {
  const { client, account, opened, close } = await setup({ platform: 'win32' })
  const id = await account('antigravity', 'one')
  vi.stubEnv('FAKE_SIGN_IN', 'wait')
  onTestFinished(() => void vi.unstubAllEnvs())
  const signingIn = client.request('account.login', { id }).catch((error: Error) => error)
  await vi.waitFor(() => expect(opened).toHaveLength(1), { timeout: 10_000 })
  await close()
  await signingIn
  const back = new URL(opened[0] ?? '').searchParams.get('redirect_uri') ?? ''
  await expect(fetch(back)).rejects.toThrow()
})

/** The adapter of Antigravity on Windows with the stand-in of agy, whose sign-in waits until a test comes back to it. */
function signingIn({
  loginTimeoutMs,
  pageTimeoutMs,
  reachedWithinMs,
}: {
  loginTimeoutMs?: number
  pageTimeoutMs?: number
  reachedWithinMs?: number
} = {}) {
  const folder = temporaryFolder()
  const guard = vi.fn((command: string[], _writable: string[]) => command)
  const pages: string[] = []
  const adapter = new AntigravityAdapter({
    ...{ guard, rootDir: join(folder, 'antigravity'), command: fake('antigravity'), platform: 'win32' },
    open: async (url) => void pages.push(url),
    ...(loginTimeoutMs ? { loginTimeoutMs } : {}),
    ...(pageTimeoutMs ? { pageTimeoutMs } : {}),
    ...(reachedWithinMs ? { reachedWithinMs } : {}),
  })
  const home = join(folder, 'accounts', 'a')
  mkdirSync(home, { recursive: true })
  const account = { id: 'a', family: 'antigravity', label: 'a', kind: 'login', home } as Account
  /** From Google's page back to agy, as the browser does, with a code or with why not. */
  const comeBack = (url: string, how: Record<string, string> = { code: 'a-code' }) => {
    const page = new URL(url)
    const back = new URL(page.searchParams.get('redirect_uri') ?? '')
    back.searchParams.set('state', page.searchParams.get('state') ?? '')
    for (const [name, value] of Object.entries(how)) back.searchParams.set(name, value)
    return fetch(back)
  }
  return { adapter, guard, pages, account, home, comeBack }
}

test('antigravity on Windows: one sign-in at a time for the account, and another shows the same page again', async () => {
  const { adapter, guard, pages, account, home, comeBack } = signingIn()
  const first = adapter.login(account)
  await vi.waitFor(() => expect(pages).toHaveLength(1), { timeout: 10_000 })
  const second = adapter.login(account)
  expect(pages).toEqual([pages[0], pages[0]])
  expect(guard.mock.calls.filter(([command]) => command.includes('login'))).toHaveLength(1)
  await comeBack(pages[0] ?? '')
  await Promise.all([first, second])
  expect(existsSync(join(home, 'agy', LOGIN_FILE))).toBe(true)
  // A new one after it has ended.
  const third = adapter.login(account)
  await vi.waitFor(() => expect(pages).toHaveLength(3), { timeout: 10_000 })
  expect(pages[2]).not.toBe(pages[0])
  await comeBack(pages[2] ?? '')
  await third
})

test('antigravity on Windows: the page only from a line of its own in one output, and never one of two', async () => {
  const { adapter, pages, account, comeBack } = signingIn()
  // A line of agy's log in the middle of the line of the page, on its other output.
  vi.stubEnv('FAKE_PAGES', 'split')
  onTestFinished(() => void vi.unstubAllEnvs())
  const split = adapter.login(account)
  await vi.waitFor(() => expect(pages).toHaveLength(1), { timeout: 10_000 })
  expect(new URL(pages[0] ?? '').searchParams.get('client_id')).toBe('fake-client')
  await comeBack(pages[0] ?? '')
  await split
  // Whether agy signs in as the client it was, never which one.
  const said = adapter.diagnose(account).join('\n')
  expect(said).toContain('its page of another client as agy 1.5.29')
  expect(said).not.toContain('fake-client')

  vi.stubEnv('FAKE_PAGES', 'two')
  await expect(adapter.login(account)).rejects.toThrow(
    'Antigravity gave more than one sign-in page, so Vecdo opened none',
  )
  expect(pages).toHaveLength(1)
})

test('antigravity on Windows: what agy says when a sign-in fails is shown without secrets', async () => {
  const { adapter, pages, account, comeBack } = signingIn()
  vi.stubEnv('FAKE_CANCEL_WORDS', 'Error: token exchange failed: {"access_token":"ya29.not-for-anyone-at-all"}')
  onTestFinished(() => void vi.unstubAllEnvs())
  const failed = adapter.login(account).catch((error: Error) => error)
  await vi.waitFor(() => expect(pages).toHaveLength(1), { timeout: 10_000 })
  await comeBack(pages[0] ?? '', { error: 'access_denied' })
  const { message } = (await failed) as Error
  expect(message).toMatch(/^The sign-in of Antigravity did not finish: Error: token exchange failed/)
  expect(message).not.toContain('ya29.not-for-anyone-at-all')
  expect(adapter.diagnose(account).join('\n')).not.toContain('ya29.not-for-anyone-at-all')
})

test('antigravity on Windows: that agy did not reach Google is told in plain words, and its own are for the diagnostics', async () => {
  const { adapter, pages, account, comeBack } = signingIn()
  // As agy says it where it has no network, like the real one in windows-antigravity.test.ts.
  const words = (address: string) =>
    `Error: token exchange failed: Post "${address}": dial tcp: lookup oauth2.googleapis.com: no such host`
  vi.stubEnv('FAKE_CANCEL_WORDS', words('https://oauth2.googleapis.com/token?code=made-up'))
  onTestFinished(() => void vi.unstubAllEnvs())
  const failed = adapter.login(account).catch((error: Error) => error)
  await vi.waitFor(() => expect(pages).toHaveLength(1), { timeout: 10_000 })
  await comeBack(pages[0] ?? '', { error: 'access_denied' })
  expect(String(await failed)).toBe(
    'RequestError: Antigravity could not reach its server. Check the internet connection, then try again.',
  )
  const said = adapter.diagnose(account).join('\n')
  expect(said).toContain(`agy ended with 1: ${words('https://oauth2.googleapis.com/…')}`)
  expect(said).not.toContain('made-up')
})

test('antigravity on Windows: a sign-in that Vecdo stops, or that waits too long, leaves nothing that listens', async () => {
  const { adapter, pages, account, comeBack } = signingIn({ loginTimeoutMs: 1_500 })
  const stop = new AbortController()
  const stopped = adapter.login(account, stop.signal)
  await vi.waitFor(() => expect(pages).toHaveLength(1), { timeout: 10_000 })
  stop.abort()
  await expect(stopped).rejects.toThrow('The sign-in of Antigravity was stopped')
  await expect(comeBack(pages[0] ?? '')).rejects.toThrow()
  await expect(adapter.login(account, stop.signal)).rejects.toThrow() // and none starts after the stop

  const waited = adapter.login(account)
  await vi.waitFor(() => expect(pages).toHaveLength(2), { timeout: 10_000 })
  await expect(waited).rejects.toThrow(
    'The sign-in of Antigravity waited 1 minute for the browser, so Vecdo ended it. Try again, and finish it in the browser.',
  )
  await expect(comeBack(pages[1] ?? '')).rejects.toThrow()
  expect(adapter.diagnose(account).join('\n')).toContain(
    'last sign-in through Vecdo: The sign-in of Antigravity waited',
  )
})

const backOf = (page = '') => new URL(page).searchParams.get('redirect_uri')

// On 2026-12-26 the browser of a user on Windows came back from Google and got no answer from agy in the guard: a
// Windows before the update of 22 September 2026 lets nobody outside into it, and a firewall can do the same.
test('antigravity on Windows: where nobody outside the guard reaches agy, the user gets a page with a code instead', async () => {
  const { adapter, guard, pages, account, home } = signingIn({ reachedWithinMs: 300 })
  const nobody = createServer().listen(0, '127.0.0.1')
  await once(nobody, 'listening')
  vi.stubEnv('FAKE_BACK_PORT', String((nobody.address() as AddressInfo).port))
  onTestFinished(() => void vi.unstubAllEnvs())
  nobody.close()
  await once(nobody, 'close')
  expect(adapter.signInState(account)).toBeNull()
  const done = adapter.login(account)
  expect(adapter.signInState(account)).toEqual({ by: 'browser', why: null })
  await vi.waitFor(() => expect(pages).toHaveLength(1), { timeout: 10_000 })
  // Never the page that would have ended with an error of the browser.
  expect(backOf(pages[0])).toBe('https://antigravity.google/oauth-callback')
  expect(adapter.signInState(account)).toEqual({ by: 'code', why: 'unreachable' })
  // The same guard for both, with nothing more open.
  const logins = guard.mock.calls.filter(([command]) => command.includes('login'))
  expect(logins.map(([command]) => command.at(-1))).toEqual(['login', '--no-browser'])
  expect(logins[1]?.slice(1)).toEqual(logins[0]?.slice(1))

  // What is no code never gets to agy, and the sign-in goes on waiting.
  const wrong = ['http://localhost:4321/auth/callback?code=a-code', 'localhost:4321/auth/callback', 'a', 'a–code']
  for (const pasted of wrong) expect(() => adapter.giveSignInCode(account, pasted), pasted).toThrow(/^That is/)
  adapter.giveSignInCode(account, ' a-\r\ncode\n')
  await done
  expect(existsSync(join(home, 'agy', LOGIN_FILE))).toBe(true)
  expect(adapter.signInState(account)).toBeNull()
  expect(() => adapter.giveSignInCode(account, 'a-code')).toThrow(
    'No sign-in of Antigravity waits for a code any more.',
  )
  expect(adapter.diagnose(account).join('\n')).toContain('with a code, because nothing outside the guard reached agy')
})

test('antigravity on Windows: the user goes on with a code, which nothing that Vecdo keeps or says has', async () => {
  const { adapter, pages, account, home, comeBack } = signingIn()
  const failed = adapter.login(account).catch((error: Error) => error)
  await vi.waitFor(() => expect(pages).toHaveLength(1), { timeout: 10_000 })
  expect(adapter.signInState(account)).toEqual({ by: 'browser', why: null })
  adapter.signInByCode(account)
  await vi.waitFor(() => expect(pages).toHaveLength(2), { timeout: 10_000 })
  expect(adapter.signInState(account)).toEqual({ by: 'code', why: 'asked' })
  await expect(comeBack(pages[0] ?? '')).rejects.toThrow() // nothing waits for the first page any more
  adapter.signInByCode(account) // a second press changes nothing
  adapter.giveSignInCode(account, 'made-up-code-of-the-test')
  const { message } = (await failed) as Error
  expect(message).toBe(
    'The sign-in of Antigravity did not finish: Error: login failed: the code … is not valid. Try again, and paste the new code that the browser shows.',
  )
  expect(pages).toHaveLength(2)
  expect(adapter.diagnose(account).join('\n')).not.toContain('made-up-code')
  expect(existsSync(join(home, 'agy', LOGIN_FILE))).toBe(false)
  expect(() => adapter.signInByCode(account)).toThrow('No sign-in of Antigravity waits any more.')
})

test('antigravity on Windows: the app goes on with a code through the engine, and only the app can', async () => {
  const { folder, client, account, opened, close } = await setup({ platform: 'win32' })
  const [id, codex] = [await account('antigravity', 'one'), await account('codex', 'two')]
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => logged.mockRestore())
  vi.stubEnv('FAKE_SIGN_IN', 'wait')
  onTestFinished(() => void vi.unstubAllEnvs())
  expect(await client.request('account.signInState', { id })).toBeNull()
  const wrong = client.request('account.login', { id }).catch((error: Error) => error)
  await vi.waitFor(() => expect(opened).toHaveLength(1), { timeout: 10_000 })
  expect(await client.request('account.signInState', { id })).toEqual({ by: 'browser', why: null })
  await client.request('account.signInByCode', { id })
  await vi.waitFor(() => expect(opened).toHaveLength(2), { timeout: 10_000 })
  expect(await client.request('account.signInState', { id })).toEqual({ by: 'code', why: 'asked' })
  await expect(client.request('account.signInCode', { id, code: 'http://localhost:1/' })).rejects.toThrow('an address')
  // A code that is wrong or too old ends this one, which says what to do.
  await client.request('account.signInCode', { id, code: 'made-up-code-of-the-test' })
  expect(String(await wrong)).toContain('Try again, and paste the new code that the browser shows.')
  expect(await client.request('account.signInState', { id })).toBeNull()

  // The next one goes on with a code at once. It is cancelled, and tried again in the same moment.
  const cancelled = client.request('account.login', { id }).catch((error: Error) => error)
  await vi.waitFor(() => expect(opened).toHaveLength(3), { timeout: 10_000 })
  await client.request('account.stopLogin', { id })
  const signingIn = client.request('account.login', { id })
  expect(String(await cancelled)).toContain('The sign-in was cancelled.')
  await vi.waitFor(() => expect(opened).toHaveLength(4), { timeout: 10_000 })
  expect(await client.request('account.signInState', { id })).toEqual({ by: 'code', why: 'asked' })
  await client.request('account.signInCode', { id, code: 'a-code' })
  expect((await signingIn).info?.signedIn).toBe(true)

  // Codex has only its browser.
  expect(await client.request('account.signInState', { id: codex })).toBeNull()
  await expect(client.request('account.signInCode', { id: codex, code: 'a-code' })).rejects.toThrow('takes no code')
  // Never a terminal, nor a request that waits for a yes, where the code would stand.
  expect(needOf('account.signInCode', { id, code: 'a-code' })).toBe('app')
  // And no code is in the database, a log or any other file of the engine.
  await close()
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
  const kept = files.map((entry) => readFileSync(join(entry.parentPath, entry.name), 'latin1'))
  expect(kept.some((text) => text.startsWith('SQLite format 3'))).toBe(true)
  for (const text of [...kept, JSON.stringify(logged.mock.calls)]) expect(text).not.toContain('made-up-code')
})

test('antigravity on Windows: the wait for a code ends too, and so does it with a stop', async () => {
  const { adapter, pages, account } = signingIn({ loginTimeoutMs: 1_500 })
  const waited = adapter.login(account)
  await vi.waitFor(() => expect(pages).toHaveLength(1), { timeout: 10_000 })
  adapter.signInByCode(account)
  await expect(waited).rejects.toThrow('waited 1 minute for the code, so Vecdo ended it.')
  const stop = new AbortController()
  const stopped = adapter.login(account, stop.signal)
  await vi.waitFor(() => expect(pages).toHaveLength(3), { timeout: 10_000 })
  stop.abort()
  await expect(stopped).rejects.toThrow()
  expect(pages).toHaveLength(3)
})

// The wait for the browser starts when the page is opened, not when agy starts: on a busy computer, like a runner of CI
// with an Intel Mac, agy took longer to give its page than the whole wait of a test.
test('antigravity on Windows: an agy that is slow to give its page still gets the whole wait for the browser', async () => {
  const { adapter, pages, account, home, comeBack } = signingIn({ loginTimeoutMs: 1_500 })
  vi.stubEnv('FAKE_PAGE_DELAY_MS', '2500')
  onTestFinished(() => void vi.unstubAllEnvs())
  const slow = adapter.login(account)
  await vi.waitFor(() => expect(pages).toHaveLength(1), { timeout: 10_000 })
  await comeBack(pages[0] ?? '')
  await slow
  expect(existsSync(join(home, 'agy', LOGIN_FILE))).toBe(true)
})

test('antigravity on Windows: an agy that gives no page ends, with why', async () => {
  const { adapter, pages, account } = signingIn({ pageTimeoutMs: 1_000 })
  vi.stubEnv('FAKE_PAGE_DELAY_MS', '600000')
  onTestFinished(() => void vi.unstubAllEnvs())
  await expect(adapter.login(account)).rejects.toThrow(
    'Antigravity gave no sign-in page in 1 minute, so Vecdo ended it. Try again.',
  )
  expect(pages).toEqual([])
  expect(adapter.diagnose(account).join('\n')).toContain('last sign-in through Vecdo: Antigravity gave no sign-in page')
})

// Like the folder of Codex (CODEX_HOME), also for a reviewer and the Decider, which only look: agy renews its login there.
test('antigravity on Windows: a reviewer, which only looks, still opens its own account folder', async () => {
  const { adapter, guard, account, home } = signingIn()
  const workspace = join(home, '..', '..', 'workspace')
  mkdirSync(workspace)
  const input = {
    ...{ account, model: 'any', effort: null, key: null, instructions: 'Rules.', text: 'Look' },
    ...{ attachments: [], withoutConversation: '', cwd: workspace, writable: [], readOnly: true, unguarded: false },
    ...{ skills: { user: null, project: null, builtin: null, off: [] }, hub: null, direct: [], session: null },
    useTool: async () => ({ allowed: false, message: 'no' }),
    ask: async () => '',
    permit: async () => ({ allowed: false, message: 'no' }),
    log: () => {},
  } as unknown as TurnInput
  const events: AgentEvent[] = []
  for await (const event of adapter.run(input).events) events.push(event)
  expect(events.at(-1)).toMatchObject({ type: 'turn.failed', reason: 'auth' }) // no login yet
  const [, writable] = guard.mock.calls.find(([command]) => command.includes('acp')) ?? []
  expect(writable).toContain(join(home, 'agy'))
  expect(writable).not.toContain(home)
  expect(writable).not.toContain(workspace)
})

test('antigravity: Vecdo opens only a sign-in page of Google that comes back to agy on this computer', () => {
  const page = (host: string, back = 'http://localhost:4321/auth/callback') =>
    `https://${host}/o/oauth2/auth?client_id=c&redirect_uri=${encodeURIComponent(back)}&response_type=code&state=s`
  expect(isGoogleSignIn(page('accounts.google.com'))).toBe(true)
  expect(isGoogleSignIn(page('accounts.google.com', 'http://127.0.0.1:4321/auth/callback'))).toBe(true)
  expect(isGoogleSignIn(page('ACCOUNTS.google.com:443'))).toBe(true) // the same address, as browsers read it
  expect(isGoogleSignIn(page('accounts.google.com').replace('/o/oauth2/auth', '/o/oauth2/v2/auth'))).toBe(true)
  const refused = [
    // Hosts that only look like it.
    page('accounts.google.com.example.net'),
    page('accounts-google.com'),
    page('accounts.google.com.'),
    page('аccounts.google.com'), // with a Cyrillic а
    page('google.com'),
    // A user in the address that looks like the host, or a host that comes after it.
    page('accounts.google.com@example.net'),
    page('example.net@accounts.google.com'),
    page('me:secret@accounts.google.com'),
    page('accounts.google.com:8443'),
    `http://accounts.google.com/o/oauth2/auth?redirect_uri=${encodeURIComponent('http://localhost:4321/')}`,
    // Back to somewhere else than agy on this computer.
    page('accounts.google.com', 'https://localhost:4321/auth/callback'),
    page('accounts.google.com', 'http://localhost.example.net:4321/auth/callback'),
    page('accounts.google.com', 'http://localhost@example.net:4321/auth/callback'),
    page('accounts.google.com', 'http://me@localhost:4321/auth/callback'),
    page('accounts.google.com', 'http://localhost/auth/callback'),
    page('accounts.google.com', 'http://[::1]:4321/auth/callback'),
    page('accounts.google.com', 'https://antigravity.google/oauth-callback'),
    `${page('accounts.google.com')}&redirect_uri=${encodeURIComponent('http://example.net:1/')}`,
    'https://accounts.google.com/o/oauth2/auth?client_id=c',
    'not an address',
    // Another page of Google, or not for a code.
    page('accounts.google.com').replace('/o/oauth2/auth', '/signin/oauth'),
    page('accounts.google.com').replace('/o/oauth2/auth', '/o/oauth2/auth/'),
    page('accounts.google.com').replace('response_type=code', 'response_type=token'),
    page('accounts.google.com').replace('&response_type=code', ''),
    `${page('accounts.google.com')}&response_type=token`,
  ]
  for (const url of refused) expect(isGoogleSignIn(url), url).toBe(false)
  // The page with a code goes to Antigravity's own page and nowhere else, and is opened only where a code is asked for.
  expect(isGoogleSignInForCode(page('accounts.google.com', 'https://antigravity.google/oauth-callback'))).toBe(true)
  const others = ['http://localhost:4321/auth/callback', 'https://antigravity.google.example.net/oauth-callback']
  for (const back of [
    ...others,
    'https://antigravity.google/oauth-callback?next=x',
    'http://antigravity.google/oauth-callback',
  ])
    expect(isGoogleSignInForCode(page('accounts.google.com', back)), back).toBe(false)
  expect(
    isGoogleSignInForCode(page('accounts.google.com.example.net', 'https://antigravity.google/oauth-callback')),
  ).toBe(false)
  // What Vecdo keeps or shows of an address: never its query.
  expect(
    withoutAddresses(
      'Open https://accounts.google.com/o/oauth2/auth?state=s&code=c and http://localhost:4321/x?code=c',
    ),
  ).toBe('Open https://accounts.google.com/… and http://localhost:4321/…')
})

test('antigravity on Windows: the secrets of its plugins are closed, and a turn that is not signed in says what to do', () => {
  const folder = temporaryFolder()
  vi.stubEnv('APPDATA', join(folder, 'Roaming'))
  onTestFinished(() => void vi.unstubAllEnvs())
  const options = { guard: (command: string[]) => command, rootDir: join(folder, 'antigravity') }
  const windows = new AntigravityAdapter({ ...options, platform: 'win32' })
  const mac = new AntigravityAdapter({ ...options, platform: 'darwin' })
  expect(windows.userSecrets()).toEqual([join(folder, 'Roaming', 'antigravity', PLUGIN_SECRETS)])
  expect(mac.userSecrets()).toEqual([])
  const home = join(folder, 'accounts', 'a')
  const account = { id: 'a', family: 'antigravity', home } as Account
  expect(windows.notSignedInHere(account)).toMatch(/^Antigravity is not signed in for Vecdo\./)
  mkdirSync(join(home, 'agy'), { recursive: true })
  writeFileSync(join(home, 'agy', LOGIN_FILE), '{}')
  expect(windows.notSignedInHere(account)).toBe(
    'The sign-in of Antigravity for Vecdo has ended. Sign in again under Settings › Accounts.',
  )
  expect(mac.notSignedInHere({ ...account, home: null })).toBeNull()
})

test('antigravity on Windows: the diagnostics say where the login is, never what it is', () => {
  const folder = temporaryFolder()
  const adapter = new AntigravityAdapter({
    ...{ guard: (command: string[]) => command, rootDir: join(folder, 'antigravity'), command: fake('antigravity') },
    platform: 'win32',
  })
  const home = join(folder, 'accounts', 'a')
  const account = { id: 'a', family: 'antigravity', home } as Account
  expect(adapter.diagnose(account)).toEqual([
    `sign-in: a file of agy in the account's own folder, with ${FILE_STORE}=1 and its app data folder ${join(home, 'agy')}`,
    `file of the sign-in ${LOGIN_FILE} is not there`,
  ])
  mkdirSync(join(home, 'agy', 'log'), { recursive: true })
  writeFileSync(join(home, 'agy', LOGIN_FILE), 'the-secret-login')
  writeFileSync(
    join(home, 'agy', 'log', 'acp-server-20261211_213010-5864.log'),
    'I1211 launcher.go:291] ACP app data directory: x\nI1211 other line\nW1211 keyringAuth: failed to load stored token\n',
  )
  // A link that an agent made in the folder, to something it may not read, is not followed.
  writeFileSync(join(folder, 'secret'), 'not logged in: the-other-secret')
  symlinkSync(join(folder, 'secret'), join(home, 'agy', 'log', 'cli-20261211_213011.log'))
  const said = adapter.diagnose(account)
  expect(said[1]).toMatch(new RegExp(`^file of the sign-in ${LOGIN_FILE} is there, 16 bytes, changed `))
  expect(said.slice(2)).toEqual([
    'agy logged: I1211 launcher.go:291] ACP app data directory: x',
    'agy logged: W1211 keyringAuth: failed to load stored token',
  ])
  expect(said.join('\n')).not.toMatch(/secret/)
  // Of a big log only its end, where the newest lines are.
  writeFileSync(
    join(home, 'agy', 'log', 'cli-20261211_213012.log'),
    `${'I1211 nothing\n'.repeat(200_000)}E1211 not logged in, at the end\n`,
  )
  expect(adapter.diagnose(account).at(-1)).toBe('agy logged: E1211 not logged in, at the end')
  // Never through a log folder that is a link, like a junction that an agent made.
  rmSync(join(home, 'agy', 'log'), { recursive: true })
  mkdirSync(join(folder, 'elsewhere'))
  writeFileSync(join(folder, 'elsewhere', 'cli-20261211_213013.log'), 'not logged in: from elsewhere\n')
  symlinkSync(join(folder, 'elsewhere'), join(home, 'agy', 'log'), 'junction')
  expect(adapter.diagnose(account).join('\n')).not.toContain('elsewhere')
  // Elsewhere agy keeps it in the keychain.
  const mac = new AntigravityAdapter({ guard: (command: string[]) => command, rootDir: folder, platform: 'darwin' })
  expect(mac.diagnose({ ...account, home: null })).toEqual(['sign-in: kept by agy in the keychain of this computer'])
})

test('antigravity: models and limits come from the CLI, and there is one login', async () => {
  const { client, account, folder } = await setup()
  const id = await account('antigravity', 'one')
  const { info, home } = await client.request('account.check', { id })
  // On Windows its one account has a folder of its own, for the login file of agy.
  expect(home).toBe(process.platform === 'win32' ? join(folder, 'data', 'accounts', id) : null)
  expect(info).toMatchObject({
    signedIn: true,
    models: [
      { id: 'gemini-4-neon-high', name: 'Gemini 4 Neon (High)', isDefault: true },
      { id: 'claude-opus-5-5-low', name: 'Claude Opus 5.5 (Low)', isDefault: false },
    ],
  })
  const resetsAt = Date.parse('2099-01-01T00:00:00Z')
  expect(info?.limits).toEqual([
    { period: 'week', model: 'Gemini', usedPercent: 75, resetsAt, minutes: 10_080 },
    { period: 'session', model: 'Gemini', usedPercent: 0, resetsAt, minutes: 300 },
    { period: 'week', model: 'Claude', usedPercent: 100, resetsAt, minutes: 10_080 }, // there is no GPT model
  ])
  expect(percentLeft(info?.limits ?? [], 'gemini-4-neon-high')).toBe(25)
  expect(percentLeft(info?.limits ?? [], 'claude-opus-5-5-low')).toBe(0)
  await expect(account('antigravity', 'two')).rejects.toThrow('Antigravity has one account for this computer')
})

test('antigravity: only its own folder is open, and no API key reaches it', async () => {
  vi.stubEnv('GEMINI_API_KEY', 'costs money')
  onTestFinished(() => void vi.unstubAllEnvs())
  const { folder, guard, account, homeOf, workspace, project, say } = await setup()
  const id = await account('antigravity', 'one')
  // No key, only on Windows that agy keeps its login in a file.
  expect((await say(id, 'environment')).text).toBe(process.platform === 'win32' ? FILE_STORE : 'none')
  const [, writable] = guard.mock.lastCall ?? []
  const own = join(folder, 'data/antigravity', workspace.path.replace(/[^a-zA-Z0-9]/g, '-'))
  const notes = realpathSync(join(workspace.path, '.context/task'))
  // On Windows also its app data folder in the account's own folder, where agy renews its login, and not more of it.
  const home = process.platform === 'win32' ? await homeOf(id) : null
  const appData = home ? [join(home, 'agy')] : []
  const git = join(project.path, '.git')
  expect(writable).toEqual([workspace.path, git, ownBranch(git, workspace.branch), notes, own, ...appData])
})

// agy keeps its conversations in a folder of each workspace in Vecdo's data folder, and in the data guard, which keeps it
// from the keychain, also its login (antigravity-oauth-token). Only the Antigravity of that workspace may read it.
test.runIf(process.platform === 'darwin')(
  "only Antigravity's turns in a workspace read its folder of agy, where agy may keep its login",
  async () => {
    const { folder, guard, client, account, say, workspace, project } = await setup()
    const antigravity = await account('antigravity', 'one')
    const claude = await account('claude', 'one')
    const codex = await account('codex', 'one')
    const rootDir = join(folder, 'data/antigravity')
    const login = join(
      rootDir,
      workspace.path.replace(/[^a-zA-Z0-9]/g, '-'),
      'antigravity-cli',
      'antigravity-oauth-token',
    )
    // What each CLI opened in the guard, from the adapters themselves.
    const opened = (cli: string) =>
      guard.mock.calls.filter(([command]) => command.some((arg) => arg.endsWith(`${cli}.mjs`))).map(([, w]) => w)
    await say(antigravity, 'a')
    const [own = []] = opened('antigravity')
    mkdirSync(dirname(login), { recursive: true })
    writeFileSync(login, 'a stand-in of the login')
    guard.mockClear()

    // At once, each in a chat of its own: Antigravity in another workspace, which has a reviewer there, and Claude and
    // Codex in the same workspace.
    const turn = async (chatId: string, accountId: string, text: string) => {
      const events = await collect(client, chatId)
      await client.request('turn.start', { id: randomUUID(), chatId, accountId, model: 'any', text })
      await ended(events, 1, 120_000)
    }
    const chatIn = async (workspaceId: string) =>
      (await client.request('chat.create', { id: randomUUID(), workspaceId, title: 'Test' })).id
    const other = await newChat(client)
    await Promise.all([
      turn(other.chat.id, antigravity, 'write new.ts'),
      turn(await chatIn(workspace.id), claude, 'a'),
      turn(await chatIn(workspace.id), codex, 'a'),
    ])
    const elsewhere = opened('antigravity').filter((writable) => writable.includes(other.workspace.path))
    const reviewer = opened('antigravity').filter((writable) => !writable.includes(other.workspace.path))
    expect([elsewhere.length, reviewer.length]).toEqual([1, 1])
    // The Decider, which runs like a reviewer in the workspace of the chat, with nothing more to write (decider.ts).
    const decider: string[][] = []
    const adapter = new AntigravityAdapter({
      ...{ rootDir, command: fake('antigravity'), home: join(folder, 'gemini') },
      guard: (command, writable) => {
        decider.push(writable)
        return command
      },
    })
    const [one] = await client.request('account.list', {})
    const input = {
      ...{ account: one, model: 'any', effort: null, key: null, session: null, instructions: 'Decide.', text: 'a' },
      ...{ attachments: [], withoutConversation: '', cwd: other.workspace.path, writable: [], readOnly: true },
      ...{ unguarded: false, skills: { user: null, project: null, builtin: null, off: [] }, hub: null, direct: [] },
      useTool: async () => ({ allowed: false, message: 'no' }),
      ask: async () => '',
      permit: async () => ({ allowed: false, message: 'no' }),
      log: () => {},
    } as unknown as TurnInput
    for await (const _ of adapter.run(input).events);
    // A check of the project, with what runner.ts opens for it: the worktree and its git folder.
    const check = [workspace.path, join(project.path, '.git')]

    // One guarded read for each different set of folders, all at once.
    const others = [...elsewhere, ...reviewer, ...decider, ...opened('claude'), ...opened('codex'), check]
    const sets = [own, ...others].filter((set, at, all) => all.findIndex((one) => one.join() === set.join()) === at)
    const reads = await Promise.all(
      sets.map(async (writable) => {
        const [program = '', ...args] = macGuard(['/bin/cat', login], writable)
        return { writable, ...(await ran(program, args)) }
      }),
    )
    for (const { writable, status, stdout } of reads) {
      const mine = writable === own
      expect(status === 0, writable.join(' ')).toBe(mine)
      expect(stdout.includes('stand-in'), writable.join(' ')).toBe(mine)
    }
    expect(reads.filter(({ writable }) => writable === own)).toHaveLength(1)
    expect(new Set(others.map((set) => set.join()))).not.toContain(own.join())
    // Each turn of Antigravity opens only the folder of its own workspace there.
    for (const writable of [own, ...elsewhere, ...reviewer, ...decider]) {
      expect(writable.filter((path) => path.startsWith(rootDir))).toHaveLength(1)
    }
  },
  // Six roles with a turn each: the Intel runners of CI take seconds for one.
  180_000,
)

/** How a program ended and what it wrote, without waiting for it in this thread. */
function ran(program: string, args: string[]): Promise<{ status: number | null; stdout: string }> {
  return new Promise((done) => {
    const child = spawn(program, args, { stdio: ['ignore', 'pipe', 'ignore'] })
    let stdout = ''
    child.stdout.on('data', (data: Buffer) => {
      stdout += data
    })
    child.on('close', (status) => done({ status, stdout }))
  })
}
