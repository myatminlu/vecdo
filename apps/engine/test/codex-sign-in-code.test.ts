import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Account } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { CodexAdapter } from '../src/adapters/codex.ts'
import { DEVICE_PAGE, deviceCodeIn } from '../src/adapters/codex-sign-in.ts'
import { may, needOf } from '../src/levels.ts'
import { fake, setup } from './adapters-setup.ts'
import { isAlive, temporaryFolder, timeLeft } from './helpers.ts'

// Where the browser cannot come back to this computer, Codex goes on waiting without a word. Then it gives a code, which
// the user enters on a page of OpenAI. What the stand-in (fakes/device-sign-in.mjs) says and does there is what 0.180.0
// was seen to on 2026-12-27.

const left = timeLeft()
const until = <T>(look: () => T | Promise<T>) => vi.waitFor(look, { timeout: left() })
const MINUTE = 60_000
const BY_DEVICE = { by: 'device', why: 'asked' }

type Fake = 'off' | 'silent' | 'elsewhere' | 'odd' | 'slowly'
function waitForBrowser(how?: Fake) {
  vi.stubEnv('FAKE_SIGNED_OUT', '1')
  vi.stubEnv('FAKE_BROWSER', 'never')
  if (how) vi.stubEnv('FAKE_DEVICE', how)
  onTestFinished(() => void vi.unstubAllEnvs())
}

interface Waiting {
  pids: number[]
  /** Where the browser comes back to, or the stand-in for OpenAI, with `/enter` and `/refuse`. */
  page: string
  /** The code, for a sign-in with one. */
  code: string
}

/** The sign-in that waits in this folder. */
const waitingIn = (home: string) =>
  until(() => {
    const file = join(home, 'signing-in.json')
    const found = JSON.parse(readFileSync(file, 'utf8')) as Waiting
    rmSync(file)
    return found
  })

/** The programs of the sign-ins in this folder: the way that each went, and those before it that ran when it began. */
const programsIn = (home: string) =>
  readFileSync(join(home, 'programs.log'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as { way: string; stillRun: number[] })
const besideOthers = (home: string) => programsIn(home).flatMap(({ stillRun }) => stillRun)

/** The adapter alone, for a login in a folder of its own. */
function signingIn(how?: Fake) {
  waitForBrowser(how)
  const pages: string[] = []
  const adapter = new CodexAdapter({
    ...{ guard: (command) => command, command: fake('codex') },
    open: async (url) => void pages.push(url),
  })
  const home = temporaryFolder()
  const account = { id: 'one', family: 'codex', kind: 'login', home } as Account
  const begin = (signal?: AbortSignal) => {
    const done = adapter.login(account, signal)
    done.catch(() => {}) // looked at later
    return done
  }
  const state = () => adapter.signInState(account)
  /** Until the user can go on with a code. */
  const offered = () => until(() => expect(state()).toEqual({ by: 'browser', why: null }))
  const signedIn = () => existsSync(join(home, 'signed-in'))
  return { adapter, pages, home, account, begin, state, offered, signedIn }
}

test('codex: the app shows a code through the engine, of which nothing is left anywhere', async () => {
  waitForBrowser()
  const { folder, client, opened, close } = await setup()
  const logged = (['error', 'warn', 'log'] as const).map((how) => vi.spyOn(console, how).mockImplementation(() => {}))
  onTestFinished(() => void vi.restoreAllMocks())
  const id = randomUUID()
  await client.request('account.add', { id, family: 'codex', label: 'New' })
  const home = join(folder, 'data', 'accounts', id)
  const stateOf = () => client.request('account.signInState', { id })
  const codeOf = () => client.request('account.deviceCode', { id })
  expect([await stateOf(), await codeOf()]).toEqual([null, null])

  const refused = client.request('account.login', { id }).catch((error: Error) => error)
  const first = await waitingIn(home)
  await until(async () => expect(await stateOf()).toEqual({ by: 'browser', why: null }))
  expect(await codeOf()).toBeNull()
  await client.request('account.signInByCode', { id })
  const shown = await codeOf()
  const second = await waitingIn(home)
  expect(shown).toEqual({ code: second.code, page: DEVICE_PAGE, left: expect.any(Number) })
  expect(shown?.left).toBeGreaterThan(14 * MINUTE)
  expect(shown?.left).toBeLessThanOrEqual(15 * MINUTE)
  // What anybody with the key of the engine may read has no code in it.
  expect(await stateOf()).toEqual(BY_DEVICE)
  expect(opened).toEqual([]) // it would cover the code
  await client.request('account.openDevicePage', { id })
  expect(opened).toEqual([DEVICE_PAGE])
  await fetch(`${second.page}/refuse`)
  const { message } = (await refused) as Error
  expect(message).toBe(
    'The sign-in of Codex did not finish: device auth failed with status 400 Bad Request. Try again for a new code.',
  )
  expect([await stateOf(), await codeOf()]).toEqual([null, null])
  expect(first.pids.filter(isAlive)).toEqual([])

  // Try again gives a new code at once.
  const signedIn = client.request('account.login', { id })
  const third = await waitingIn(home)
  await until(async () => expect((await codeOf())?.code).toBe(third.code))
  expect(third.code).not.toBe(second.code)
  await fetch(`${third.page}/enter`)
  expect((await signedIn).info?.signedIn).toBe(true)
  expect([await stateOf(), await codeOf()]).toEqual([null, null])
  await expect(client.request('account.openDevicePage', { id })).rejects.toThrow('No sign-in of Codex waits for a code')

  await close()
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
  const kept = files.map((entry) => readFileSync(join(entry.parentPath, entry.name), 'latin1'))
  expect(kept.some((text) => text.startsWith('SQLite format 3'))).toBe(true)
  for (const { code } of [second, third]) {
    expect(code).toMatch(/^\w{4}-\w{5}$/)
    for (const text of [...kept, message, JSON.stringify(logged.map(({ mock }) => mock.calls))])
      expect(text).not.toContain(code)
  }
})

test('codex: only an app of the user gets the code, never a terminal or whoever has the key of the engine', () => {
  for (const method of ['account.deviceCode', 'account.openDevicePage', 'account.signInByBrowser'] as const) {
    const need = needOf(method, { id: randomUUID() })
    expect(need).toBe('app')
    expect(may('terminal', need)).toBe('no')
  }
})

test('codex: the browser goes first, and one program ends before the other begins, to a code and back', async () => {
  const { adapter, account, home, begin, state, offered, signedIn } = signingIn()
  const done = begin()
  const first = await waitingIn(home)
  await offered()
  expect(programsIn(home).map(({ way }) => way)).toEqual(['browser'])
  await expect(adapter.openDevicePage(account)).rejects.toThrow('No sign-in of Codex waits for a code')
  // Two presses are one.
  await Promise.all([adapter.signInByCode(account), adapter.signInByCode(account)])
  const { code } = await waitingIn(home)
  expect(adapter.deviceCode(account)?.code).toBe(code)
  expect(first.pids.filter(isAlive)).toEqual([])

  adapter.signInByBrowser(account)
  expect(adapter.deviceCode(account)).toBeNull() // gone with the press
  expect(state()).toEqual({ by: 'browser', why: null })
  await fetch((await waitingIn(home)).page)
  await done
  expect(signedIn()).toBe(true)
  expect(programsIn(home).map(({ way }) => way)).toEqual(['browser', 'device', 'browser'])
  expect(besideOthers(home)).toEqual([])
  await expect(adapter.signInByCode(account)).rejects.toThrow('No sign-in of Codex waits for a code')
  expect(() => adapter.signInByBrowser(account)).toThrow('No sign-in of Codex waits for a code')

  // The next one begins with the browser again.
  const again = begin()
  await fetch((await waitingIn(home)).page)
  await again
  expect(programsIn(home).at(-1)?.way).toBe('browser')
})

test('codex: turning to a code and back at once ends with the browser, and never with two programs', async () => {
  const { adapter, account, home, begin, state, offered } = signingIn('silent')
  const done = begin()
  await waitingIn(home)
  await offered()
  const asked = adapter.signInByCode(account)
  adapter.signInByBrowser(account)
  await asked // nobody waits for a code any more
  await waitingIn(home)
  const again = adapter.signInByCode(account)
  await waitingIn(home)
  expect(state()).toEqual(BY_DEVICE)
  expect(adapter.deviceCode(account)).toBeNull() // OpenAI has not answered
  adapter.signInByBrowser(account)
  await again
  await fetch((await waitingIn(home)).page)
  await done
  expect(besideOthers(home)).toEqual([])
})

test('codex: a browser that came back as the user asks for a code is never signed in beside it', async () => {
  const { adapter, account, home, begin, offered, signedIn } = signingIn()
  const done = begin()
  const { page } = await waitingIn(home)
  await offered()
  const came = fetch(page).catch(() => {}) // its program may be ended before the answer is out
  await until(() => expect(signedIn()).toBe(true))
  const asked = adapter.signInByCode(account).catch(() => {}) // and the sign-in may have ended already
  await Promise.all([came, asked])
  if (adapter.deviceCode(account)) await fetch(`${(await waitingIn(home)).page}/enter`)
  await done
  expect(besideOthers(home)).toEqual([])
})

test('codex: a sign-in with a code is cancelled at once, and the next one gives a new code', async () => {
  const { adapter, account, home, begin, state, offered, signedIn } = signingIn()
  const stop = new AbortController()
  const done = begin(stop.signal)
  await waitingIn(home)
  await offered()
  await adapter.signInByCode(account)
  const { pids, code } = await waitingIn(home)
  stop.abort()
  await done
  expect([state(), adapter.deviceCode(account)]).toEqual([null, null])
  await until(() => expect(pids.filter(isAlive)).toEqual([]))
  expect(signedIn()).toBe(false)

  const again = begin()
  const next = await waitingIn(home)
  await until(() => expect(adapter.deviceCode(account)?.code).toBe(next.code))
  expect(next.code).not.toBe(code)
  await fetch(`${next.page}/enter`)
  await again
  expect(signedIn()).toBe(true)
})

test('codex: a code counts its fifteen minutes by the clock, longer than the wait for the browser', async () => {
  const { adapter, account, home, begin, state, offered } = signingIn()
  const now = Date.now.bind(Date)
  let later = 0
  vi.spyOn(Date, 'now').mockImplementation(() => now() + later)
  onTestFinished(() => void vi.restoreAllMocks())
  const done = begin()
  await waitingIn(home)
  await offered()
  await adapter.signInByCode(account)
  const { pids } = await waitingIn(home)
  later = 14 * MINUTE
  expect(adapter.deviceCode(account)?.left).toBeLessThanOrEqual(MINUTE)
  expect(adapter.deviceCode(account)?.left).toBeGreaterThan(0)
  // It is gone, while Codex may still hear of one that was entered in the last moment.
  later = 15 * MINUTE
  expect(adapter.deviceCode(account)).toBeNull()
  expect(state()).toEqual(BY_DEVICE)
  expect(pids.every(isAlive)).toBe(true)
  // As after a computer that slept, where Codex itself would go on waiting.
  later = 16 * MINUTE
  await expect(done).rejects.toThrow('The code for Codex ran out before it was entered. Try again for a new one.')
  expect(pids.filter(isAlive)).toEqual([])
})

test.each([
  [
    'off',
    'Codex got no code from OpenAI: device code login is not enabled for this Codex server. Use the browser login or verify the server URL. Try again to sign in with the browser.',
  ],
  [
    'elsewhere',
    'Codex gave a page for its code that Vecdo does not open: https://auth.openai.com.example.net. Try again to sign in with the browser.',
  ],
] as const)('codex: without a code (%s) it says why, and the next sign-in is with the browser', async (how, why) => {
  const { adapter, pages, account, home, begin, state, offered, signedIn } = signingIn(how)
  const done = begin()
  await waitingIn(home)
  await offered()
  await adapter.signInByCode(account)
  await expect(done).rejects.toThrow(why)
  expect([state(), adapter.deviceCode(account)]).toEqual([null, null])
  expect(pages).toEqual([])
  rmSync(join(home, 'signing-in.json'), { force: true })
  const again = begin()
  await fetch((await waitingIn(home)).page)
  await again
  expect(programsIn(home).map(({ way }) => way)).toEqual(['browser', 'device', 'browser'])
  expect(signedIn()).toBe(true)
})

test('codex: what is no code is never shown, and the user can go back to the browser', async () => {
  const { adapter, account, home, begin, state, offered } = signingIn('odd')
  const done = begin()
  await waitingIn(home)
  await offered()
  const asked = adapter.signInByCode(account)
  await waitingIn(home)
  expect(state()).toEqual(BY_DEVICE)
  expect(adapter.deviceCode(account)).toBeNull()
  adapter.signInByBrowser(account)
  await asked
  await fetch((await waitingIn(home)).page)
  await done
})

test('codex: a code that comes in pieces is shown once it is whole', async () => {
  const { adapter, account, home, begin, offered } = signingIn('slowly')
  const done = begin()
  await waitingIn(home)
  await offered()
  await adapter.signInByCode(account)
  const seen = adapter.deviceCode(account)?.code
  const { code, page } = await waitingIn(home)
  expect(seen).toBe(code)
  await fetch(`${page}/enter`)
  await done
})

test('codex: an older Codex without codes has only the browser', async () => {
  vi.stubEnv('FAKE_OLD_CLI', '1')
  const { adapter, account, home, begin, state } = signingIn()
  const done = begin()
  const { page } = await waitingIn(home)
  // Longer than its help takes, which says that it knows none.
  await new Promise((resolve) => setTimeout(resolve, 1_500))
  expect(state()).toBeNull()
  await expect(adapter.signInByCode(account)).rejects.toThrow('No sign-in of Codex waits for a code')
  await fetch(page)
  await done
})

test('codex: Vecdo takes only a whole code, from the one page of OpenAI that it knows', () => {
  const [blue, grey, plain] = ['\u001b[94m', '\u001b[90m', '\u001b[0m']
  const said = (page: string, code: string, counts = '(expires in 15 minutes)') =>
    [
      `Welcome to Codex [v${grey}0.180.0${plain}]`,
      `1. Open this link in your browser\n   ${blue}${page}${plain}\n`,
      `2. Enter this one-time code ${grey}${counts}${plain}\n   ${blue}${code}${plain}\n`,
      `${grey}Continue only if you started this login in Codex.${plain}\n`,
    ].join('\n')
  const whole = said(DEVICE_PAGE, 'MADE-UPC0D')
  expect(deviceCodeIn(whole)).toEqual({ code: 'MADE-UPC0D', minutes: 15 })
  expect(deviceCodeIn(whole.replaceAll('\n', '\r\n'))).toEqual({ code: 'MADE-UPC0D', minutes: 15 })
  expect(deviceCodeIn(said(DEVICE_PAGE, 'MADE-UPC0D', '(expires in 10 minutes)'))).toMatchObject({ minutes: 10 })
  expect(deviceCodeIn(said(DEVICE_PAGE, 'MADE-UPC0D', ''))).toMatchObject({ minutes: 15 })
  expect(deviceCodeIn(whole.slice(0, whole.indexOf('UPC0D') + 3))).toBeNull()
  for (const none of ['not a code at all', 'made-upc0d', 'MADEUPC0D', 'MADE-UPC0D now', '\u202eMADE-UPC0D', ''])
    expect(deviceCodeIn(said(DEVICE_PAGE, none)), none).toBeNull()
  for (const [page, elsewhere] of [
    ['http://auth.openai.com/codex/device', 'http://auth.openai.com'],
    ['https://auth.openai.com.example.net/codex/device', 'https://auth.openai.com.example.net'],
    ['https://auth.openai.com@example.net/codex/device', 'https://example.net'],
    ['https://auth.openai.com:8443/codex/device', 'https://auth.openai.com:8443'],
    ['https://auth.openai.com/oauth/authorize?client_id=another', 'https://auth.openai.com'],
    ['https://auth.openai.com/codex/device?user_code=MADE-UPC0D', 'https://auth.openai.com'],
    ['http://127.0.0.1:1455/codex/device', 'http://127.0.0.1:1455'],
    ['file:///Applications/Calculator.app', 'file://'],
  ] as const)
    expect(deviceCodeIn(said(page, 'MADE-UPC0D')), page).toEqual({ elsewhere })
})
