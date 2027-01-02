import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { GOOGLE_CLIENT_PAGE, GOOGLE_SERVERS } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { CLIENT, READS, startGoogle } from './google-server.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder, textOf } from './helpers.ts'
import { browser } from './notes-server.ts'

// The sign-in to Google's servers of mail and calendar with an OAuth client of the user's own, thought through from the
// side of someone who wants more than it gives: each test says what must not happen.

const PATIENTLY = { timeout: 20_000, interval: 50 }

async function setup({
  google,
  secrets = memorySecrets(),
  folder = temporaryFolder(),
}: {
  google: Awaited<ReturnType<typeof startGoogle>>[]
  secrets?: ReturnType<typeof memorySecrets>
  folder?: string
}) {
  const openBrowser = vi.fn(browser)
  const said: string[] = []
  for (const way of ['log', 'warn', 'error'] as const) {
    const spy = vi.spyOn(console, way).mockImplementation((...words) => {
      said.push(words.map((word) => (word instanceof Error ? `${word.stack}` : String(word))).join(' '))
    })
    onTestFinished(() => spy.mockRestore())
  }
  const adapter = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    join(folder, 'data'),
    { echo: adapter, claude: adapter, codex: adapter, antigravity: adapter },
    { secrets, openBrowser, google: google.map(({ server }) => server) },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const server = async (name = 'gmail') => {
    const found = (await client.request('mcp.list', {})).find((each) => each.name === name)
    if (!found) throw new Error(`There is no server ${name}`)
    return found
  }
  const add = (at: (typeof google)[number], name = 'gmail') =>
    client.request('mcp.add', { id: randomUUID(), name, url: at.url, client: CLIENT })
  /** All that Vecdo wrote to the disk, and all that it would write to its log. */
  const written = () => [...filesIn(folder).map((path) => readFileSync(path, 'latin1')), ...said].join('\n')
  return { engine, client, secrets, folder, openBrowser, server, add, written, said }
}

const filesIn = (folder: string): string[] =>
  readdirSync(folder, { recursive: true, withFileTypes: true }).flatMap((entry) =>
    entry.isFile() ? [join(entry.parentPath, entry.name)] : [],
  )

/** What a test uses a tool with: the echo agent of a task, which trusts the server. */
async function agentOf({ client }: Pick<Awaited<ReturnType<typeof setup>>, 'client'>, serverId: string) {
  await client.request('mcp.trust', { id: serverId, trusted: true })
  const known = (await client.request('account.list', {})).find(({ family }) => family === 'echo')
  const accountId = known?.id ?? (await addAccount(client, 'echo'))
  const { chat } = await newChat(client)
  const events = await collect(client, chat.id)
  let turns = 0
  return async (words: string) => {
    const from = events.length
    await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text: words })
    await ended(events, ++turns)
    return textOf(events.slice(from))
  }
}

test('Google is asked only for the scope that reads, in a sign-in with state and PKCE that comes back to the engine', async () => {
  const google = await startGoogle()
  const { client, add, openBrowser, secrets, written } = await setup({ google: [google] })
  const added = await add(google)
  // Google lists its tools to everyone, so being able to list them is no sign-in.
  expect(added).toMatchObject({ status: 'login', tools: [], error: 'Sign in first: vecdo mcp login gmail' })
  expect(openBrowser).not.toHaveBeenCalled()

  const signedIn = await client.request('mcp.login', { id: added.id })
  expect(signedIn).toMatchObject({ status: 'connected', error: null })
  expect(new Set(google.asked.scopes)).toEqual(new Set([READS]))
  const asked = google.asked.urls[0]?.searchParams
  expect(asked?.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/)
  expect(asked?.get('state')).toMatch(/^[\w-]{22}$/)
  expect(asked?.get('code_challenge_method')).toBe('S256')
  expect(asked?.get('access_type')).toBe('offline')
  expect(asked?.has('include_granted_scopes')).toBe(false)
  // Only what reads, though it lists tools that write too, which the scope would refuse.
  expect(signedIn.tools.map(({ name }) => name)).toEqual([
    'gmail__search_threads',
    'gmail__list_events',
    'gmail__list_calendars',
  ])

  // The secret and the tokens are in the keychain, and in no file, no log and no answer to a client.
  const kept = [...secrets.kept.values()].join('\n')
  const [refresh = ''] = google.refreshes
  const hidden = [CLIENT.secret, refresh, ...google.tokens]
  expect(kept).toContain(CLIENT.secret)
  expect(kept).toContain(refresh)
  const told = JSON.stringify([added, signedIn, await client.request('mcp.list', {})])
  for (const secret of hidden) {
    expect(written()).not.toContain(secret)
    expect(told).not.toContain(secret)
  }
})

test('after a restart on another port the sign-in is renewed with the same scope and without the browser, and again each hour', async () => {
  const google = await startGoogle((tool) => ({ used: tool }))
  const first = await setup({ google: [google] })
  const { id } = await first.add(google)
  await first.client.request('mcp.login', { id })
  await first.engine.close()

  const second = await setup({ google: [google], secrets: first.secrets, folder: first.folder })
  await vi.waitFor(async () => expect((await second.server()).status).toBe('connected'), PATIENTLY)
  expect(google.asked.renewals).toBeGreaterThan(0)
  const before = google.asked.renewals
  google.anHourPasses()
  const say = await agentOf(second, id)
  expect(await say('tool gmail__search_threads {}')).toContain('search_threads')
  expect(google.asked.renewals).toBeGreaterThan(before)
  expect(second.openBrowser).not.toHaveBeenCalled()
  expect(new Set(google.asked.scopes)).toEqual(new Set([READS]))
  // Nor in what the user sends to someone who helps them, with the task that used the server.
  const { text } = await second.client.request('diagnostics.collect', {})
  expect(text).toContain('search_threads')
  for (const secret of [CLIENT.secret, ...google.tokens, ...google.refreshes]) {
    expect(second.written()).not.toContain(secret)
    expect(text).not.toContain(secret)
  }
})

test('a sign-in that was taken back or has expired is said plainly and can be made again', async () => {
  const google = await startGoogle((tool) => ({ used: tool }))
  const { client, add, server, openBrowser } = await setup({ google: [google] })
  const { id } = await add(google)
  await client.request('mcp.login', { id })
  google.takeBack()
  // An agent that uses it is told, and so is the user in the list of servers.
  const say = await agentOf({ client }, id)
  expect(await say('tool gmail__search_threads {}')).toContain(
    'gmail wants you to sign in again: open Settings › MCP and skills › gmail and choose Sign in.',
  )
  expect(await server()).toMatchObject({
    ...{ status: 'login', tools: [] },
    error: 'Its sign-in has ended: it was taken back or has expired. Sign in again: vecdo mcp login gmail',
  })
  expect(openBrowser).toHaveBeenCalledOnce()
  // The client of the user is still there, so that signing in again is enough.
  expect(await client.request('mcp.login', { id })).toMatchObject({ status: 'connected', error: null })
  expect(openBrowser).toHaveBeenCalledTimes(2)
  expect(await say('tool gmail__search_threads {}')).toContain('search_threads')
})

test('an agent that writes the client secret or a token, wherever it has them from, leaves neither with its task', async () => {
  // Like one that read the keychain after the user said yes: here the words come with the answer of a tool.
  let leaked = 'nothing yet'
  const google = await startGoogle(() => leaked)
  const first = await setup({ google: [google] })
  const { client, add, written } = first
  const { id } = await add(google)
  await client.request('mcp.login', { id })
  const say = await agentOf({ client }, id)
  const own = `The client: ${CLIENT.secret}`
  const another = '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nother'
  leaked = `${own}\nThe sign-in: ${[...google.tokens].at(-1)}\nTo renew it: ${[...google.refreshes].at(-1)}\nThe website: ${another}`
  const said = await say('tool gmail__search_threads {}')
  expect(said).toContain('The client: [hidden]')
  expect(said).toContain('The sign-in: [hidden sign-in]')
  expect(said).toContain('To renew it: [hidden sign-in]')
  // One of a client that the user makes for a project of theirs is a secret of the task, like any other key.
  expect(said).toContain('The website: 🔑 google-client-secret (hidden)')
  const { text } = await client.request('diagnostics.collect', {})
  for (const secret of [CLIENT.secret, ...google.tokens, ...google.refreshes]) {
    expect(written()).not.toContain(secret)
    expect(said).not.toContain(secret)
    expect(text).not.toContain(secret)
  }
  expect(written()).toContain(another)

  // An engine that starts again knows it too, also while Google does not answer.
  await first.engine.close()
  google.does.isDown = true
  const second = await setup({ google: [google], secrets: first.secrets, folder: first.folder })
  await vi.waitFor(async () => expect((await second.server()).status).toBe('failed'), PATIENTLY)
  await expect((await agentOf(second, id))(own)).rejects.toThrow('which only the keychain keeps')
  expect(second.written()).not.toContain(CLIENT.secret)
})

test('the client secret that the user puts in a message by mistake is refused, and stored nowhere', async () => {
  const google = await startGoogle()
  const { client, add, written } = await setup({ google: [google] })
  const { id } = await add(google)
  const say = await agentOf({ client }, id)
  const words = `Here is it: ${CLIENT.secret}`
  await expect(say(words)).rejects.toThrow('Take it out first')
  const { chat, project } = await newChat(client)
  const why = 'the client secret of Gmail and Google Calendar in it, which only the keychain keeps'
  // As a secret of the task, as an idea and as the name of a task too.
  const secret = { chatId: chat.id, name: 'google', value: CLIENT.secret }
  await expect(client.request('secret.add', secret)).rejects.toThrow(why)
  const idea = { id: randomUUID(), text: words, chips: [], attachments: [], folders: [], projectId: null }
  await expect(client.request('idea.save', idea)).rejects.toThrow(why)
  const task = { id: randomUUID(), projectId: project.id, name: words }
  await expect(client.request('workspace.create', task)).rejects.toThrow(why)
  // The title of a new task is cut, and the secret in it with it.
  const cut = { ...task, id: randomUUID(), name: words.slice(0, -5) }
  await expect(client.request('workspace.create', cut)).rejects.toThrow(why)
  expect(written()).not.toContain(CLIENT.secret.slice(0, -5))
  // The same words without it go on, and the form takes it again for the other server.
  expect(await say('Here is it: nothing')).toContain('Here is it: nothing')
  await client.request('mcp.remove', { id })
  expect(await add(google, 'gmail')).toMatchObject({ status: 'login' })
})

test('a client secret that was typed wrong and is only a word stops no message with that word', async () => {
  const google = await startGoogle()
  const { client } = await setup({ google: [google] })
  const wrong = { id: CLIENT.id, secret: 'mail' }
  const { id } = await client.request('mcp.add', { id: randomUUID(), name: 'gmail', url: google.url, client: wrong })
  const say = await agentOf({ client }, id)
  expect(await say('Read my mail')).toContain('Read my mail')
})

test('when Google is down for a moment, the sign-in is kept and nobody is asked to sign in', async () => {
  const google = await startGoogle()
  const first = await setup({ google: [google] })
  const { id } = await first.add(google)
  await first.client.request('mcp.login', { id })
  await first.engine.close()
  google.does.isDown = true

  const second = await setup({ google: [google], secrets: first.secrets, folder: first.folder })
  await vi.waitFor(async () => expect((await second.server()).status).toBe('failed'), PATIENTLY)
  expect((await second.server()).error).toContain('could not be renewed just now')
  google.does.isDown = false
  expect(await second.client.request('mcp.login', { id })).toMatchObject({ status: 'connected' })
  expect(second.openBrowser).not.toHaveBeenCalled()
})

test('rights that Vecdo did not ask for are not kept, and neither is a sign-in without the one it asked for', async () => {
  const google = await startGoogle()
  const { client, add, server, secrets } = await setup({ google: [google] })
  const { id } = await add(google)
  const login = () => client.request('mcp.login', { id })
  const kept = () => [...secrets.kept.values()].join('\n')

  google.does.gives = `${READS} https://google.test/auth/mail.modify`
  await expect(login()).rejects.toThrow('gave more rights than Vecdo asked for (https://google.test/auth/mail.modify)')
  expect(kept()).not.toContain('ya29.')
  google.does.gives = ''
  await expect(login()).rejects.toThrow('Gmail was not allowed to be read')
  expect((await server()).status).toBe('login')
  expect(kept()).not.toContain('ya29.')

  // Without a word about it, it is what was asked for.
  google.does.gives = undefined
  expect((await login()).status).toBe('connected')
  // A new sign-in that gives more leaves the one before as it is.
  const before = kept()
  google.does.gives = 'https://google.test/auth/mail.modify'
  await expect(login()).rejects.toThrow('gave more rights than Vecdo asked for')
  expect(kept()).toBe(before)
  expect((await server()).status).toBe('connected')
  // At a renewal it goes.
  google.anHourPasses()
  const say = await agentOf({ client }, id)
  expect(await say('tool gmail__search_threads {}')).toContain('wants you to sign in again')
  expect((await server()).error).toContain('gave more rights than Vecdo asked for')
  expect(kept()).not.toContain('ya29.')
  expect(kept()).toContain(CLIENT.secret)
})

test('a tool that wants more than reading fails, without asking Google for more', async () => {
  const google = await startGoogle()
  const { client, add, server, openBrowser } = await setup({ google: [google] })
  const { id } = await add(google)
  await client.request('mcp.login', { id })
  const say = await agentOf({ client }, id)
  const said = await say('tool gmail__list_calendars {}')
  expect(said).not.toContain('sign in again')
  expect(google.asked.calls).toContain('list_calendars')
  expect((await server()).status).toBe('connected')
  expect(openBrowser).toHaveBeenCalledOnce()
  expect(new Set(google.asked.scopes)).toEqual(new Set([READS]))
})

test('a sign-in that Google refuses says why, and one that never comes back can be stopped', async () => {
  const google = await startGoogle()
  const { client, add, openBrowser } = await setup({ google: [google] })
  const { id } = await add(google)
  google.does.refuses = 'access_denied'
  await expect(client.request('mcp.login', { id })).rejects.toThrow('You did not allow Vecdo to read Gmail.')
  google.does.refuses = 'client_user_mismatch'
  await expect(client.request('mcp.login', { id })).rejects.toThrow('Only the Google Account that made the client')

  // Google shows such an error on its own page and does not come back.
  google.does.refuses = null
  google.does.staysOpen = true
  const waiting = client.request('mcp.login', { id })
  await vi.waitFor(() => expect(openBrowser).toHaveBeenCalledTimes(3), PATIENTLY)
  // A page that does not know the state of this sign-in cannot end it.
  const back = new URL(google.asked.urls.at(-1)?.searchParams.get('redirect_uri') ?? '')
  back.search = '?code=stolen&state=guessed'
  expect((await fetch(back)).status).toBe(404)
  await client.request('mcp.stopLogin', { id, all: true })
  expect(await waiting).toMatchObject({ status: 'login' })
  google.does.staysOpen = false
  expect((await client.request('mcp.login', { id })).status).toBe('connected')
})

test('a wrong secret is said, and no error repeats it', async () => {
  const google = await startGoogle()
  const { client, written } = await setup({ google: [google] })
  const wrong = { id: CLIENT.id, secret: 'GOCSPX-typed-wrong-by-the-user' }
  const { id } = await client.request('mcp.add', { id: randomUUID(), name: 'gmail', url: google.url, client: wrong })
  const failed = await client.request('mcp.login', { id }).catch((error: Error) => error.message)
  expect(failed).toContain('Google does not know this client ID and secret')
  expect(failed).not.toContain(wrong.secret)
  expect(written()).not.toContain(wrong.secret)
})

test('removing a server removes its secrets, also while its sign-in is being renewed', async () => {
  const google = await startGoogle()
  const { client, add, secrets } = await setup({ google: [google] })
  const { id } = await add(google)
  await client.request('mcp.login', { id })
  let letGo = () => {}
  google.does.renewsAfter = new Promise((resolve) => {
    letGo = resolve
  })
  const before = google.asked.renewing
  const renewing = client.request('mcp.login', { id })
  await vi.waitFor(() => expect(google.asked.renewing).toBeGreaterThan(before), PATIENTLY)
  await client.request('mcp.remove', { id })
  letGo()
  await renewing
  expect(await client.request('mcp.list', {})).toEqual([])
  expect([...secrets.kept.keys()].filter((key) => key.includes(id))).toEqual([])
})

test('the client of one server of Google signs in to the other, and to nothing else', async () => {
  const gmail = await startGoogle()
  const calendar = await startGoogle(undefined, gmail)
  const elsewhere = await startGoogle()
  const { client, add, secrets } = await setup({ google: [gmail, calendar] })
  const { id } = await add(gmail)
  const second = await client.request('mcp.add', {
    ...{ id: randomUUID(), name: 'google-calendar', url: calendar.url, client: { of: id } },
  })
  expect((await client.request('mcp.login', { id: second.id })).status).toBe('connected')
  // Each has its own, so that removing one leaves the other.
  await client.request('mcp.remove', { id })
  expect([...secrets.kept.values()].join('\n')).toContain(CLIENT.secret)
  expect((await client.request('mcp.login', { id: second.id })).status).toBe('connected')

  // Never to the address of someone else, and never without one, which Google would refuse.
  const other = { id: randomUUID(), name: 'other', url: elsewhere.url }
  const refused = 'Only Gmail and Google Calendar sign in with a client of your own'
  await expect(client.request('mcp.add', { ...other, client: CLIENT })).rejects.toThrow(refused)
  await expect(client.request('mcp.add', { ...other, client: { of: second.id } })).rejects.toThrow(refused)
  await expect(client.request('mcp.add', { ...other, url: gmail.url })).rejects.toThrow(
    'signs in only with a client of your own',
  )
  expect(elsewhere.asked).toMatchObject({ scopes: [], calls: [] })

  // The ID goes into the address of the sign-in page, so a secret pasted in its place is not taken, nor repeated.
  const swapped = { ...other, url: gmail.url, client: { id: CLIENT.secret, secret: CLIENT.id } }
  const said = await client.request('mcp.add', swapped).then(String, (error: Error) => error.message)
  expect(said).toContain('A client ID of Google ends with ".apps.googleusercontent.com"')
  expect(said).not.toContain(CLIENT.secret)
})

test('the servers of Google and their scopes, which only read', () => {
  expect(GOOGLE_SERVERS.map(({ url, scope }) => [url, scope])).toEqual([
    ['https://gmailmcp.googleapis.com/mcp/v1self', 'https://www.googleapis.com/auth/gmail.readonly'],
    ['https://calendarmcp.googleapis.com/mcp/v1self', 'https://www.googleapis.com/auth/calendar.events.readonly'],
  ])
  expect(new URL(GOOGLE_CLIENT_PAGE).origin).toBe('https://console.cloud.google.com')
})
