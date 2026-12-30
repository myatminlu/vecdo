import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { connect, memorySecrets, temporaryFolder, timeLeft } from './helpers.ts'
import { browser, startNotes } from './notes-server.ts'

// The sign-in to a server with tools that Vecdo connects to itself, whose page is open in the browser of the user: they
// cancel it, begin it anew, or its page says no.

const left = timeLeft()

/**
 * An engine with the server that wants a sign-in, whose pages do nothing in the browser until a test goes on in one.
 * `opening`: until then what opens the browser runs.
 */
async function setup({ before, opening }: { before?: (path: string) => unknown; opening?: Promise<void> } = {}) {
  const secrets = memorySecrets()
  const pages: string[] = []
  const openBrowser = async (url: string) => {
    pages.push(url)
    await opening
  }
  const echo = echoAdapter()
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: echo, codex: echo, antigravity: echo },
    { secrets, openBrowser },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const notes = await startNotes('oauth', before)
  const { id } = await client.request('mcp.add', { id: randomUUID(), name: 'notes', url: notes.url })
  /** The last page of `count` that Vecdo opened. */
  const opened = (count = 1) =>
    vi.waitFor(
      () => {
        expect(pages).toHaveLength(count)
        return pages.at(-1) ?? ''
      },
      { timeout: left(), interval: 10 },
    )
  const server = async () => (await client.request('mcp.list', {}))[0]
  const cancel = () => client.request('mcp.stopLogin', { id, all: true })
  const kept = () => Object.fromEntries(secrets.kept)
  return { engine, client, secrets, pages, notes, id, opened, server, cancel, kept }
}

/** Long enough for what a late answer would still do. */
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 150))

test('a sign-in is cancelled from every window: its page does nothing any more, and the next try begins at once', async () => {
  const { engine, client, id, opened, server, cancel, kept } = await setup()
  const other = await connect(engine)
  const told: (boolean | undefined)[] = []
  await other.watchEngine((change) => {
    if (change.kind === 'mcp') told.push(change.server.signingIn)
  })
  const before = kept()
  const first = client.request('mcp.login', { id })
  const page = await opened()
  // Every window says so, also one that did not begin it or that the user comes back to.
  expect((await other.request('mcp.list', {}))[0]).toMatchObject({ status: 'login', signingIn: true })

  // Twice at once, like from two windows.
  await Promise.all([other.request('mcp.stopLogin', { id, all: true }), cancel()])
  const after = await first
  expect(after).toMatchObject({ status: 'login' })
  expect(after).not.toHaveProperty('signingIn')
  expect(await server()).not.toHaveProperty('signingIn')
  expect(told).toEqual([true, undefined])

  // The user goes on in the page that is still open in the browser.
  await browser(page)
  await aWhile()
  expect(await server()).toMatchObject({ status: 'login' })
  expect(kept()).toEqual(before)

  const second = client.request('mcp.login', { id })
  await browser(await opened(2))
  expect(await second).toMatchObject({ status: 'connected', error: null })
  // Nothing is open any more: a late Cancel takes nothing away.
  await cancel()
  expect(await server()).toMatchObject({ status: 'connected' })
})

test('a sign-in that is begun again takes the place of the one before, whose page comes back too late', async () => {
  const { engine, client, id, opened, server } = await setup()
  const other = await connect(engine)
  const first = client.request('mcp.login', { id })
  const older = await opened()
  const second = other.request('mcp.login', { id })
  const newer = await opened(2)
  // The first one is let go at once, and hears that another one is open.
  expect(await first).toMatchObject({ status: 'login', signingIn: true })
  await browser(older)
  await aWhile()
  expect(await server()).toMatchObject({ status: 'login', signingIn: true })
  await browser(newer)
  expect(await second).toMatchObject({ status: 'connected', error: null })
})

test('of a sign-in that is cancelled while the server answers it, nothing is kept', async () => {
  const asked = Promise.withResolvers<void>()
  const answers = Promise.withResolvers<void>()
  const { client, secrets, id, opened, server, cancel, kept } = await setup({
    before: (path) => {
      if (path !== '/token') return
      asked.resolve()
      return answers.promise
    },
  })
  // The sign-in of before, from an engine that listened at another address, so that the server has to know this one first.
  const older = { client: { client_id: 'older' }, redirectUrl: 'http://127.0.0.1:1/callback' }
  const tokens = { access_token: 'older', token_type: 'Bearer' }
  secrets.kept.set(`mcp.${id}.login`, JSON.stringify({ ...older, tokens }))
  const before = kept()
  const login = client.request('mcp.login', { id })
  const back = browser(await opened())
  await asked.promise
  await cancel()
  expect(await login).toMatchObject({ status: 'login' })
  answers.resolve()
  await back
  await aWhile()
  expect(kept()).toEqual(before)
  expect(await server()).toMatchObject({ status: 'login' })
})

test('a server that does not answer keeps nobody waiting, and opens no page after the Cancel', async () => {
  const silent = { is: false }
  const answers = Promise.withResolvers<void>()
  onTestFinished(() => answers.resolve())
  const asked = Promise.withResolvers<void>()
  const { client, pages, id, cancel } = await setup({
    before: () => {
      if (!silent.is) return
      asked.resolve()
      return answers.promise
    },
  })
  silent.is = true
  const login = client.request('mcp.login', { id })
  await asked.promise
  await cancel()
  expect(await login).toMatchObject({ status: 'login' })
  answers.resolve()
  await aWhile()
  expect(pages).toEqual([])
})

test('nobody waits for what opened the browser, which may run for as long as that does, as on Linux', async () => {
  const { client, id, opened, cancel } = await setup({ opening: new Promise(() => {}) })
  const first = client.request('mcp.login', { id })
  await opened()
  await cancel()
  expect(await first).toMatchObject({ status: 'login' })
  // Nor the one that takes its place, or the end of the engine.
  const second = client.request('mcp.login', { id })
  await opened(2)
  client.request('mcp.login', { id }).catch(() => {})
  await opened(3)
  expect(await second).toMatchObject({ status: 'login', signingIn: true })
})

test('a server that is removed ends its sign-in, and nothing of it stays', async () => {
  const { client, id, opened, kept } = await setup()
  const login = client.request('mcp.login', { id }).catch(() => null)
  const page = await opened()
  await client.request('mcp.remove', { id })
  await login
  await browser(page)
  await aWhile()
  expect(kept()).toEqual({})
  expect(await client.request('mcp.list', {})).toEqual([])
})

test('who asked for a sign-in and is gone, like a terminal after Ctrl+C, keeps none open', async () => {
  const { engine, id, opened, server } = await setup()
  const terminal = await connect(engine)
  terminal.request('mcp.login', { id }).catch(() => {})
  await opened()
  expect(await server()).toMatchObject({ signingIn: true })
  terminal.close()
  await vi.waitFor(async () => expect(await server()).not.toHaveProperty('signingIn'), { timeout: left() })
})

test('what a sign-in page says as its reason is shown short and as plain text, without addresses and keys', async () => {
  const { client, id, opened, server } = await setup()
  const refuse = async (count: number, said: Record<string, string>) => {
    const login = client.request('mcp.login', { id }).then(
      () => null,
      (error: Error) => error.message,
    )
    const { searchParams } = new URL(await opened(count))
    const back = new URL(searchParams.get('redirect_uri') ?? '')
    back.search = new URLSearchParams({ state: searchParams.get('state') ?? '', ...said }).toString()
    await fetch(back)
    return login
  }
  expect(await refuse(1, { error: 'access_denied' })).toBe('The sign-in page said: “access denied”')
  expect(await server()).toMatchObject({ status: 'login' })
  expect(await server()).not.toHaveProperty('signingIn')

  const key = `sk-ant-api03-${'q1W2'.repeat(10)}`
  const text = `Not\nallowed\u202e here: https://notes.example/why?code=abc123 ${key} <b>${'and so on '.repeat(100)}`
  const why = (await refuse(2, { error: 'invalid_scope', error_description: text })) ?? ''
  expect(why).toMatch(
    /^The sign-in page said: “Not allowed here: https:\/\/notes\.example\/… \[hidden key\] <b>and so on /,
  )
  expect(why).toMatch(/…”$/)
  expect(why.length).toBeLessThan(250)
})
