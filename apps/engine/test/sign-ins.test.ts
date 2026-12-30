import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import type { Account, Family } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter } from '../src/adapter.ts'
import { didNotFinish, finishedLogin, runLogin } from '../src/agent-process.ts'
import { SignIns } from '../src/sign-ins.ts'
import { fake, setup } from './adapters-setup.ts'
import { connect, isAlive, temporaryFolder, timeLeft } from './helpers.ts'

// A browser that refuses an account, like one without a plan, never comes back to the CLI, and Vecdo hears nothing of it:
// on 2026-12-26 users of Windows stood before "Signing in…" for good, with nothing to press. The stand-ins of the CLIs
// wait for such a browser here (fakes/sign-in.mjs), as on every system of the CI, because each ends programs in its own way.

const left = timeLeft()

/** How soon somebody who presses Cancel is let go, on a slow computer too: long before a program is ended for sure. */
const AT_ONCE_MS = 1_000

const browser = (how: 'never' | 'ignores' | 'fails' | '') => vi.stubEnv('FAKE_BROWSER', how)

async function signInSetup() {
  vi.stubEnv('FAKE_SIGNED_OUT', '1')
  onTestFinished(() => void vi.unstubAllEnvs())
  const all = await setup()
  const { client, folder } = all
  /** An account in a folder that Vecdo makes for it, as "Add account" does. */
  const add = async (family: Family) => {
    const id = randomUUID()
    await client.request('account.add', { id, family, label: `${family} ${id.slice(0, 4)}` })
    return { id, home: join(folder, 'data', 'accounts', id) }
  }
  /** The programs of the sign-in that waits in this folder, and where its browser comes back to. */
  const waiting = async (home: string) => {
    const file = join(home, 'signing-in.json')
    const found = await vi.waitFor(() => JSON.parse(readFileSync(file, 'utf8')) as { pids: number[]; page: string }, {
      timeout: left(),
    })
    rmSync(file)
    expect(found.pids.every(isAlive)).toBe(true)
    return found
  }
  const infoOf = async (id: string) => (await client.request('account.list', {})).find((one) => one.id === id)?.info
  return { ...all, add, waiting, infoOf }
}

const gone = (pids: number[]) => vi.waitFor(() => expect(pids.filter(isAlive)).toEqual([]), { timeout: left() })

test.each([
  ['claude', 'never'],
  ['claude', 'ignores'],
  ['codex', 'never'],
  ['codex', 'ignores'],
] as const)('%s: a sign-in whose browser never comes back is cancelled at once (%s)', async (family, how) => {
  const { client, add, waiting, infoOf } = await signInSetup()
  browser(how)
  const { id, home } = await add(family)
  const answer = client.request('account.login', { id }).catch((error: Error) => error.message)
  const { pids, page } = await waiting(home)

  const before = performance.now()
  await client.request('account.stopLogin', { id })
  expect(await answer).toBe('The sign-in was cancelled.')
  expect(performance.now() - before).toBeLessThan(AT_ONCE_MS)

  // Behind it all of its programs end, and nobody listens for the browser any more.
  await gone(pids)
  await expect(fetch(page)).rejects.toThrow()
  expect(existsSync(join(home, 'signed-in'))).toBe(false)
  expect((await infoOf(id))?.signedIn ?? false).toBe(false)
  // To stop it once more changes nothing.
  expect(await client.request('account.stopLogin', { id })).toEqual({})
})

test('what the browser brings after the cancel is not taken, and leaves no login', async () => {
  const { client, add, waiting, infoOf } = await signInSetup()
  browser('ignores')
  const { id, home } = await add('claude')
  const answer = client.request('account.login', { id }).catch((error: Error) => error.message)
  const { pids, page } = await waiting(home)
  // The browser comes back in the moment of the cancel, to a program that does not hear that it should end.
  const stopped = client.request('account.stopLogin', { id })
  await fetch(page).catch(() => {})
  await stopped
  expect(await answer).toBe('The sign-in was cancelled.')
  await gone(pids)
  await vi.waitFor(() => expect(existsSync(join(home, 'signed-in'))).toBe(false), { timeout: left() })
  expect((await infoOf(id))?.signedIn ?? false).toBe(false)
  expect((await client.request('account.check', { id })).info?.signedIn).toBe(false)
})

test('a login that was there before stays when signing in again is cancelled', async () => {
  const { client, add, waiting } = await signInSetup()
  browser('')
  const { id, home } = await add('claude')
  expect((await client.request('account.login', { id })).info?.signedIn).toBe(true)
  browser('never')
  const answer = client.request('account.login', { id }).catch((error: Error) => error.message)
  const { pids } = await waiting(home)
  await client.request('account.stopLogin', { id })
  await answer
  await gone(pids)
  expect((await client.request('account.check', { id })).info?.signedIn).toBe(true)
})

test('trying again right after the cancel works, also while the program before it does not want to end', async () => {
  const { client, add, waiting } = await signInSetup()
  browser('ignores')
  const { id, home } = await add('codex')
  const first = client.request('account.login', { id }).catch((error: Error) => error.message)
  const { pids } = await waiting(home)
  browser('')
  await client.request('account.stopLogin', { id })
  expect((await client.request('account.login', { id })).info?.signedIn).toBe(true)
  expect(pids.filter(isAlive)).toEqual([]) // it began only then
  expect(await first).toBe('The sign-in was cancelled.')
})

test('a sign-in that is asked for twice is one', async () => {
  const { client, add, waiting } = await signInSetup()
  browser('never')
  const { id, home } = await add('claude')
  const twice = [1, 2].map(() => client.request('account.login', { id }))
  const { page } = await waiting(home)
  await fetch(page)
  for (const answer of twice) expect((await answer).info?.signedIn).toBe(true)
  expect(existsSync(join(home, 'signing-in.json'))).toBe(false) // no second one began
})

test('one that fails at once says why without the address, and one that waits does not hold up the others', async () => {
  const { client, add, waiting } = await signInSetup()
  browser('never')
  const waits = await add('claude')
  const answer = client.request('account.login', { id: waits.id }).catch((error: Error) => error.message)
  const { pids } = await waiting(waits.home)
  browser('fails')
  const fails = await add('codex')
  const failed = await client.request('account.login', { id: fails.id }).catch((error: Error) => error.message)
  expect(failed).toBe(
    'The sign-in of Codex did not finish: Login failed: 403 from https://claude.ai/…. Try again, and finish it in the browser.',
  )
  browser('')
  expect((await client.request('account.login', { id: fails.id })).info?.signedIn).toBe(true)
  expect(pids.every(isAlive)).toBe(true)
  await client.request('account.stopLogin', { id: waits.id })
  await answer
})

test('what a CLI said is one short line of plain text, and the next step fits what is in the way', () => {
  const why = (said: string) => didNotFinish('Codex', said)
  // Colours of a terminal, a letter that turns the others around, and one that nobody sees.
  expect(why('Opening…\n\u001b[31mLogin failed:\u001b[0m \u202ethis\u200b account  has no plan.')).toBe(
    'The sign-in of Codex did not finish: Login failed: this account has no plan. Try again, and finish it in the browser.',
  )
  const long = why(`Login failed: ${'not a word '.repeat(500)}`)
  expect(long.length).toBeLessThan(350)
  expect(long).toMatch(/… Try again, and finish it in the browser\.$/)
  // An address has no end that may hold a code, and no sentence ends twice.
  expect(why('Login failed: 403 from https://auth.openai.com/oauth/token?code=never-show-this')).toBe(
    'The sign-in of Codex did not finish: Login failed: 403 from https://auth.openai.com/… Try again, and finish it in the browser.',
  )
  // Two that Vecdo knows are said in plain words, without those of the program.
  const offline = 'Codex could not reach its server. Check the internet connection, then try again.'
  expect(why('Error: getaddrinfo ENOTFOUND auth.openai.com')).toBe(offline)
  expect(why('dial tcp: lookup auth.openai.com: no such host')).toBe(offline)
  const full = 'The disk is full, so the sign-in of Codex did not finish. Make room, then try again.'
  expect(why('Error: ENOSPC: no space left on device, write')).toBe(full)
  expect(why('There is not enough space on the disk. (os error 112)')).toBe(full)
  // A server that has nothing to do with it, like one for statistics that the user blocks, is not why.
  expect(why('Error: getaddrinfo ENOTFOUND statistics.example\nLogin failed: this account has no plan')).toBe(
    'The sign-in of Codex did not finish: Login failed: this account has no plan. Try again, and finish it in the browser.',
  )
  // A program on Node.js that broke off ends with where in its code that was, and with its version.
  const brokeOff = [
    ...['/usr/lib/codex.js:7', "throw new Error('No browser was found')", '^', ''],
    ...[
      'Error: No browser was found',
      '    at Object.<anonymous> (/usr/lib/codex.js:7:7)',
      '    at node:internal:33:47 {',
    ],
    ...["  code: 'ENOBROWSER'", '}', '', 'Node.js v26.7.0'],
  ].join('\n')
  expect(why(brokeOff)).toBe(
    'The sign-in of Codex did not finish: Error: No browser was found. Try again, and finish it in the browser.',
  )
})

test('two accounts of Claude sign in side by side', async () => {
  const { client, add, waiting } = await signInSetup()
  browser('never')
  const [one, two] = [await add('claude'), await add('claude')]
  const first = client.request('account.login', { id: one.id })
  const older = await waiting(one.home)
  const second = client.request('account.login', { id: two.id })
  // Its page comes at once, while the other one waits on.
  const newer = await waiting(two.home)
  expect(older.pids.every(isAlive)).toBe(true)
  await fetch(newer.page)
  expect((await second).info?.signedIn).toBe(true)
  await fetch(older.page)
  expect((await first).info?.signedIn).toBe(true)
})

test('a sign-in waits only for a stopped one that is in its way, whose program does not want to end', async () => {
  const began: string[] = []
  const ends = new Map<string, () => void>()
  const adapter = (signsInOneAtATime: boolean) =>
    ({
      signsInOneAtATime,
      login: ({ id, home }: Account) => {
        began.push(`${id} in ${home}`)
        return new Promise<void>((resolve) => ends.set(`${id} in ${home}`, resolve))
      },
    }) as unknown as AgentAdapter
  const [claude, codex] = [adapter(false), adapter(true)]
  const signIns = new SignIns({ claude, codex, antigravity: claude, echo: claude })
  const start = (family: Family, id: string, home: string | null) => {
    const account = { id, home, family, label: id } as Account
    const answer = signIns.start(account, {}, { fresh: false, finish: async () => account })
    answer.catch(() => {})
    return new Promise((resolve) => setImmediate(resolve))
  }
  await start('claude', 'one', '/one')
  signIns.stop('one')
  // Another account, and the same one in another folder, have nothing to do with it.
  await start('claude', 'two', '/two')
  await start('claude', 'one', null)
  expect(began).toEqual(['one in /one', 'two in /two', 'one in null'])
  // One of the same account for a folder of its own is no second one of this: it does not sign in for the terminal.
  await start('claude', 'one', '/new')
  expect(began.at(-1)).toBe('one in /new')
  signIns.stop('one')
  // The same folder has: two programs would write into it.
  await start('claude', 'one', '/one')
  expect(began).toHaveLength(4)
  ends.get('one in /one')?.()
  await vi.waitFor(() => expect(began).toHaveLength(5))
  // And with Codex every one, because of its port.
  await start('codex', 'three', '/three')
  signIns.stop('three')
  await start('codex', 'four', '/four')
  expect(began.at(-1)).toBe('three in /three')
  ends.get('three in /three')?.()
  await vi.waitFor(() => expect(began.at(-1)).toBe('four in /four'))
})

test('a cancel while Vecdo still looks who signed in leaves no login, and says of none that it is there', async () => {
  const { client, folder, add, waiting, infoOf } = await signInSetup()
  browser('never')
  const { id, home } = await add('claude')
  const answer = client.request('account.login', { id }).catch((error: Error) => error.message)
  const { page } = await waiting(home)
  const goOn = join(folder, 'go-on')
  vi.stubEnv('FAKE_CHECK_WAITS', goOn)
  await fetch(page)
  await vi.waitFor(() => expect(existsSync(`${goOn}.began`)).toBe(true), { timeout: left() })
  expect(existsSync(join(home, 'signed-in'))).toBe(true)
  await client.request('account.stopLogin', { id })
  expect(await answer).toBe('The sign-in was cancelled.')
  writeFileSync(goOn, '')
  await vi.waitFor(() => expect(existsSync(join(home, 'signed-in'))).toBe(false), { timeout: left() })
  await vi.waitFor(async () => expect((await infoOf(id))?.signedIn ?? false).toBe(false), { timeout: 5_000 })
  expect((await client.request('account.list', {})).find((one) => one.id === id)?.email).toBeNull()
})

test('Codex, whose browser always comes back to the same port: the newer sign-in ends the older one first', async () => {
  const { client, add, waiting } = await signInSetup()
  const probe = createServer().listen(0, '127.0.0.1')
  await new Promise((resolve) => probe.once('listening', resolve))
  const { port } = probe.address() as { port: number }
  await new Promise((resolve) => probe.close(resolve))
  vi.stubEnv('FAKE_SIGN_IN_PORT', String(port))
  browser('ignores')
  const [older, newer] = [await add('codex'), await add('codex')]
  const first = client.request('account.login', { id: older.id }).catch((error: Error) => error.message)
  const { pids } = await waiting(older.home)
  browser('never')
  const second = client.request('account.login', { id: newer.id })
  expect(await first).toBe('Another sign-in of Codex began, and only one can be open at a time.')
  const { page } = await waiting(newer.home) // it got the port
  expect(pids.filter(isAlive)).toEqual([])
  await fetch(page)
  expect((await second).info?.signedIn).toBe(true)
})

test('a sign-in ends with the app that asked for it, but not while another one waits for it too', async () => {
  const { client, add, waiting, folder } = await signInSetup()
  const info = JSON.parse(readFileSync(join(folder, 'data', 'engine.json'), 'utf8'))
  const [closed, stays] = [await connect({ ...info, dataDir: join(folder, 'data') }), client]
  browser('never')
  const [one, both] = [await add('claude'), await add('codex')]
  const alone = closed.request('account.login', { id: one.id }).catch(() => {})
  const shared = closed.request('account.login', { id: both.id }).catch(() => {})
  const [lonely, kept] = [await waiting(one.home), await waiting(both.home)]
  const other = stays.request('account.login', { id: both.id })
  await stays.request('settings.get', {}) // the engine has it by now
  closed.close()
  await Promise.all([alone, shared, gone(lonely.pids)])
  await fetch(kept.page)
  expect((await other).info?.signedIn).toBe(true)
})

test('the sign-in of a login that gets a folder of its own is cancelled too, and one ends with its account', async () => {
  const { client, folder, add, waiting } = await signInSetup()
  browser('never')
  const id = randomUUID()
  await client.request('account.add', { id, family: 'claude', label: 'First', home: null })
  const separating = client.request('account.separate', { id }).catch((error: Error) => error.message)
  const { pids } = await waiting(join(folder, 'data', 'accounts', id))
  await client.request('account.stopLogin', { id })
  expect(await separating).toBe('The sign-in was cancelled.')
  await gone(pids)
  expect((await client.request('account.list', {}))[0]?.home).toBeNull() // it stays the login of the terminal

  const removed = await add('codex')
  const answer = client.request('account.login', { id: removed.id }).catch((error: Error) => error.message)
  const its = await waiting(removed.home)
  await client.request('account.remove', { id: removed.id })
  expect(await answer).toBe('The sign-in was cancelled.')
  await gone(its.pids)
})

test('the engine ends without a sign-in left behind', async () => {
  const { client, add, waiting, close } = await signInSetup()
  browser('ignores')
  const { id, home } = await add('claude')
  const answer = client.request('account.login', { id }).catch(() => {})
  const { pids } = await waiting(home)
  await close()
  await answer
  expect(pids.filter(isAlive)).toEqual([])
})

test('a CLI that hears nothing from the browser is ended after a while, and it says so', async () => {
  const home = temporaryFolder()
  const end = await runLogin(
    [...fake('codex'), 'login'],
    { ...process.env, CODEX_HOME: home, FAKE_BROWSER: 'never' },
    undefined,
    3_000,
  )
  expect(end.waited).toBe(3_000)
  expect(() => finishedLogin('Codex', end)).toThrow(
    'The sign-in of Codex waited 1 minute for the browser, so Vecdo ended it. Try again, and finish it in the browser.',
  )
})
