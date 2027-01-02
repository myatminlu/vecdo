import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Account } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { ClaudeAdapter, codePageIn } from '../src/adapters/claude.ts'
import { needOf } from '../src/levels.ts'
import { systemProgram } from '../src/platform.ts'
import { fake, setup } from './adapters-setup.ts'
import { isAlive, temporaryFolder, timeLeft } from './helpers.ts'

// Where the browser cannot come back to this computer, Claude Code goes on waiting without a word. It also prints a page
// that shows a code, and takes that code from its input. What the stand-in (fakes/sign-in.mjs) says and does with one is
// what 2.1.358 was seen to on 2026-12-27.

const left = timeLeft()
const until = <T>(look: () => T | Promise<T>) => vi.waitFor(look, { timeout: left() })

function waitForBrowser() {
  vi.stubEnv('FAKE_SIGNED_OUT', '1')
  vi.stubEnv('FAKE_BROWSER', 'never')
  onTestFinished(() => void vi.unstubAllEnvs())
}

interface Waiting {
  pids: number[]
  /** Where the browser comes back to. */
  page: string
  /** The right code of this one sign-in. */
  code: string
  /** The BROWSER with which it would open its own page. */
  browser: string | null
}

/** The sign-in that waits in this folder. */
const waitingIn = (home: string) =>
  until(() => {
    const file = join(home, 'signing-in.json')
    const found = JSON.parse(readFileSync(file, 'utf8')) as Waiting
    rmSync(file)
    return found
  })

/** The adapter alone, for a login in a folder of its own. */
function signingIn({ loginTimeoutMs }: { loginTimeoutMs?: number } = {}) {
  waitForBrowser()
  const folder = temporaryFolder()
  const pages: string[] = []
  const broken = { why: null as Error | null }
  const adapter = new ClaudeAdapter({
    ...{ guard: (command) => command, historyDir: folder, linkDir: folder, checkDir: folder, tmpDir: folder },
    command: fake('claude'),
    open: async (url) => {
      if (broken.why) throw broken.why
      pages.push(url)
    },
    ...(loginTimeoutMs ? { loginTimeoutMs } : {}),
  })
  const accountOf = (id: string) => ({ id, family: 'claude', kind: 'login', home: temporaryFolder() }) as Account
  const begin = (account: Account, signal?: AbortSignal) => {
    const done = adapter.login(account, signal)
    done.catch(() => {}) // looked at later
    return done
  }
  /** Until the user can go on with a code. */
  const offered = (account: Account) =>
    until(() => expect(adapter.signInState(account)).toEqual({ by: 'browser', why: null }))
  const times = ({ home }: Account) => readFileSync(join(home ?? '', 'signed-in-times'), 'utf8')
  return { adapter, pages, broken, account: accountOf('one'), accountOf, begin, offered, times }
}

test('claude: the app goes on with a code through the engine, of which nothing is left anywhere', async () => {
  waitForBrowser()
  const { folder, client, opened, close } = await setup()
  const logged = (['error', 'warn', 'log'] as const).map((how) => vi.spyOn(console, how).mockImplementation(() => {}))
  onTestFinished(() => void vi.restoreAllMocks())
  const id = randomUUID()
  await client.request('account.add', { id, family: 'claude', label: 'New' })
  const home = join(folder, 'data', 'accounts', id)
  const stateOf = () => client.request('account.signInState', { id })
  expect(await stateOf()).toBeNull()

  const wrong = client.request('account.login', { id }).catch((error: Error) => error)
  const first = await waitingIn(home)
  await until(async () => expect(await stateOf()).toEqual({ by: 'browser', why: null }))
  expect(opened).toEqual([]) // the browser is the first way, and Claude Code opens that page itself
  await client.request('account.signInByCode', { id })
  expect(await stateOf()).toEqual({ by: 'code', why: 'asked' })
  expect(opened).toEqual([expect.stringMatching(/^https:\/\/claude\.ai\/oauth\/authorize\?[\w-]+$/)])
  // One that Claude Code does not take ends this sign-in, which says why and what to do.
  const [half] = first.code.split('#')
  await client.request('account.signInCode', { id, code: `${half}#made-up-half` })
  const { message } = (await wrong) as Error
  expect(message).toBe(
    "The sign-in of Claude Code did not finish: Couldn't log in: That code wasn't accepted (…). Sign in again to get a new code. Try again, and paste the new code that the browser shows.",
  )
  expect(await stateOf()).toBeNull()

  // Try again asks for a new code at once.
  const signedIn = client.request('account.login', { id })
  const second = await waitingIn(home)
  await until(async () => expect(await stateOf()).toEqual({ by: 'code', why: 'asked' }))
  await until(() => expect(opened).toHaveLength(2))
  await client.request('account.signInCode', { id, code: `  ${second.code.replace('#', '#\r\n')}\n` })
  expect((await signedIn).info?.signedIn).toBe(true)
  expect(await stateOf()).toBeNull()

  // Never a terminal, nor a request that waits for a yes, where the code would stand.
  expect(needOf('account.signInCode', { id, code: 'a-code' })).toBe('app')
  await close()
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
  const kept = files.map((entry) => readFileSync(join(entry.parentPath, entry.name), 'latin1'))
  expect(kept.some((text) => text.startsWith('SQLite format 3'))).toBe(true)
  for (const text of [...kept, message, JSON.stringify(logged.map(({ mock }) => mock.calls))])
    for (const part of [...first.code.split('#'), ...second.code.split('#'), 'made-up-half'])
      expect(text).not.toContain(part)
})

test('claude: what is not the whole code is said at once, and the sign-in goes on waiting for the right one', async () => {
  const { adapter, account, begin, offered } = signingIn()
  const done = begin(account)
  const { code } = await waitingIn(account.home ?? '')
  await offered(account)
  await expect(adapter.giveSignInCode(account, code)).rejects.toThrow('No sign-in of Claude Code waits for a code')
  await adapter.signInByCode(account)
  const [half = ''] = code.split('#')
  for (const [pasted, why] of [
    [half, 'That is not the whole code. Copy all of it, including the # in the middle.'],
    [`${half}#`, 'That is not the whole code.'],
    [`${code}#more`, 'That is not the whole code.'],
    ['123 456', 'That is a code for the browser, like one from an e-mail.'],
    ['http://localhost:4321/callback?code=a&state=b#c', 'That is an address.'],
    ['   ', 'That is not the code of the page.'],
    [`${half}\u0003#half`, 'That is not the code of the page.'],
    [`${half}\u001b[2J#half`, 'That is not the code of the page.'],
    [`${half}–half#half`, 'That is not the code of the page.'],
    [`${'a'.repeat(2_100)}#half`, 'That is not the code of the page.'],
    // One that only Claude Code finds something wrong with: in its words, without the code.
    [
      'again-half#other-half',
      "That doesn't look like the full code (…). Copy all of it, including the # in the middle.",
    ],
  ] as const) {
    await expect(adapter.giveSignInCode(account, pasted), pasted).rejects.toThrow(why)
    expect(adapter.signInState(account)).toEqual({ by: 'code', why: 'asked' })
  }
  // Only one at a time.
  const given = adapter.giveSignInCode(account, code)
  await expect(adapter.giveSignInCode(account, 'made#up')).rejects.toThrow('The code before this one is still checked.')
  await given
  await done
  expect(existsSync(join(account.home ?? '', 'signed-in'))).toBe(true)
  await expect(adapter.giveSignInCode(account, code)).rejects.toThrow('No sign-in of Claude Code waits for a code')
})

test('claude: the browser and a code at once sign in one time', async () => {
  const { adapter, accountOf, begin, offered, times } = signingIn()
  for (const order of ['browser', 'code'] as const) {
    const account = accountOf(order)
    const done = begin(account)
    const { page, code, pids } = await waitingIn(account.home ?? '')
    await offered(account)
    await adapter.signInByCode(account)
    const comesBack = () => fetch(page).catch(() => {})
    const paste = () => adapter.giveSignInCode(account, code)
    // Neither of them fails because of the other.
    await Promise.all(order === 'browser' ? [comesBack(), paste()] : [paste(), comesBack()])
    await done
    expect(times(account)).toBe('.')
    await until(() => expect(pids.filter(isAlive)).toEqual([]))
  }
  // The browser may also come back after all while the page with a code is open.
  const account = accountOf('after all')
  const done = begin(account)
  const { page } = await waitingIn(account.home ?? '')
  await offered(account)
  await adapter.signInByCode(account)
  await fetch(page)
  await done
  expect(times(account)).toBe('.')
})

test('claude: a code goes only to the sign-in of its own account', async () => {
  const { adapter, accountOf, begin, offered, times } = signingIn()
  const [one, two] = [accountOf('one'), accountOf('two')]
  const [first, second] = [begin(one), begin(two)]
  const { code } = await waitingIn(one.home ?? '')
  const { page } = await waitingIn(two.home ?? '')
  await Promise.all([offered(one), offered(two)])
  await adapter.signInByCode(one)
  await expect(adapter.giveSignInCode(two, code)).rejects.toThrow('No sign-in of Claude Code waits for a code')
  await adapter.giveSignInCode(one, code)
  await first
  expect(times(one)).toBe('.')
  expect(adapter.signInState(two)).toEqual({ by: 'browser', why: null })
  await fetch(page)
  await second
})

test('claude: a sign-in with a code is stopped as one with the browser, also while its code is checked', async () => {
  const { adapter, pages, account, begin, offered } = signingIn()
  const stop = new AbortController()
  const done = begin(account, stop.signal)
  const { pids, code, browser } = await waitingIn(account.home ?? '')
  await offered(account)
  await adapter.signInByCode(account)
  await adapter.signInByCode(account) // a second press changes nothing
  expect(pages).toHaveLength(1)
  const given = adapter.giveSignInCode(account, 'made#up')
  stop.abort()
  await given // it ended, and nobody waits for its answer
  expect(adapter.signInState(account)).toBeNull()
  await expect(adapter.giveSignInCode(account, code)).rejects.toThrow('No sign-in of Claude Code waits for a code')
  await done
  await until(() => expect(pids.filter(isAlive)).toEqual([]))
  expect(existsSync(join(account.home ?? '', 'signed-in'))).toBe(false)
  await expect(adapter.signInByCode(account)).rejects.toThrow('No sign-in of Claude Code waits for a code')

  // The next one opens only the page with a code, until the user is signed in.
  expect(browser).toBe(process.env.BROWSER ?? null)
  const again = begin(account)
  const next = await waitingIn(account.home ?? '')
  expect(next.browser).toBe(systemProgram('true'))
  await until(() => expect(pages).toHaveLength(2))
  await until(() => expect(adapter.signInState(account)).toEqual({ by: 'code', why: 'asked' }))
  await adapter.giveSignInCode(account, next.code)
  await again
  const last = begin(account)
  const { page, ...usual } = await waitingIn(account.home ?? '')
  expect(usual.browser).toBe(process.env.BROWSER ?? null)
  await fetch(page)
  await last
  expect(pages).toHaveLength(2)
})

test('claude: the wait for a code begins anew when it is asked for, and ends too', async () => {
  const { adapter, account, begin, offered } = signingIn({ loginTimeoutMs: 3_000 })
  const done = begin(account)
  await waitingIn(account.home ?? '')
  await offered(account)
  await adapter.signInByCode(account)
  const asked = performance.now()
  await expect(done).rejects.toThrow(
    'The sign-in of Claude Code waited 1 minute for the code, so Vecdo ended it. Try again, and paste the code that the browser shows.',
  )
  expect(performance.now() - asked).toBeGreaterThan(2_900)
})

test('claude: a page with a code that does not open leaves the browser as it was', async () => {
  const { adapter, pages, broken, account, begin, offered } = signingIn()
  const done = begin(account)
  const { page } = await waitingIn(account.home ?? '')
  await offered(account)
  broken.why = new Error('Vecdo could not open your browser for the sign-in. Try again.')
  await expect(adapter.signInByCode(account)).rejects.toThrow('Vecdo could not open your browser')
  expect(adapter.signInState(account)).toEqual({ by: 'browser', why: null })
  await fetch(page)
  await done

  // Where it was to open at once, the sign-in ends and says so: nothing else would open.
  broken.why = null
  const stop = new AbortController()
  const stopped = begin(account, stop.signal)
  await waitingIn(account.home ?? '')
  await offered(account)
  await adapter.signInByCode(account)
  stop.abort()
  await stopped
  broken.why = new Error('Vecdo could not open your browser for the sign-in. Try again.')
  await expect(begin(account)).rejects.toThrow('Vecdo could not open your browser')
  expect(pages).toHaveLength(1)
})

test('claude: an older Claude Code that takes no code has only the browser', async () => {
  const { adapter, account, begin } = signingIn()
  vi.stubEnv('FAKE_OLD_CLI', '1')
  const done = begin(account)
  const { page } = await waitingIn(account.home ?? '')
  expect(adapter.signInState(account)).toBeNull()
  await expect(adapter.signInByCode(account)).rejects.toThrow('No sign-in of Claude Code waits for a code')
  await fetch(page)
  await done
})

test('claude: Vecdo opens only a page of Anthropic that shows a code', () => {
  const said = (page: string) =>
    `Opening browser to sign in…\nIf the browser didn't open, visit:\n${page}\nPaste code here if prompted > `
  const back = (to: string) => `redirect_uri=${encodeURIComponent(to)}`
  for (const page of [
    'https://claude.ai/oauth/authorize?z-EcqRfQpuCj3B9a4tBlMYOba', // as 2.1.358 prints it
    `https://claude.com/cai/oauth/authorize?code=true&${back('https://platform.claude.com/oauth/code/callback')}`,
    `https://platform.claude.com/oauth/authorize?${back('https://console.anthropic.com/oauth/code/callback')}`,
  ])
    expect(codePageIn(said(page)), page).toBe(page)
  for (const page of [
    `https://claude.ai/oauth/authorize?${back('http://localhost:4321/callback')}`,
    `https://claude.ai/oauth/authorize?${back('https://claude.ai.example.net/oauth/code/callback')}`,
    `https://claude.ai/oauth/authorize?${back('https://platform.claude.com/oauth/code/callback')}&${back('http://localhost:1/')}`,
    'https://claude.ai.example.net/oauth/authorize?x',
    'https://claude.ai@example.net/oauth/authorize?x',
    'https://someone@claude.ai/oauth/authorize?x',
    'https://claude.ai:8443/oauth/authorize?x',
    'http://claude.ai/oauth/authorize?x',
    'https://claude.ai/redirect?to=/oauth/authorize',
  ])
    expect(codePageIn(said(page)), page).toBeNull()
  // Not before it asks for a code, as an older one never does.
  expect(codePageIn("If the browser didn't open, visit:\nhttps://claude.ai/oauth/authorize?x\n")).toBeNull()
})
