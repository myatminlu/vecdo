import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import type { EngineClient } from '@vecdo/client'
import { PERMISSION } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, CliServer } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { type Guard, macGuard } from '../src/guard.ts'
import { opensPageHere } from '../src/hub.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder, textOf } from './helpers.ts'
import { browser, startNotes } from './notes-server.ts'

const NOTES = [process.execPath, fileURLToPath(new URL('fakes/notes-mcp.mjs', import.meta.url)), 'stdio']

/** The guard of macOS is tested in guard.test.ts and below; most tests only look at what it would guard. */
const sameCommand = () => vi.fn((command: string[], _writable: string[]) => command)

/**
 * An engine with the echo agent, which uses the tools of the hub when it is told to. `cli`: the servers each CLI has in
 * its own settings.
 */
async function setup({
  secrets = memorySecrets(),
  folder = temporaryFolder(),
  guard = sameCommand() as Guard,
  cli = {} as Partial<Record<'claude' | 'codex', CliServer[]>>,
  mcpLogin = undefined as AgentAdapter['mcpLogin'],
  mcpSignedIn = undefined as AgentAdapter['mcpSignedIn'],
  /** Changes the echo agent of the account every test has, like to report what its CLI says. */
  ownEcho = (echo: AgentAdapter): AgentAdapter => echo,
  /** The same for the echo agent that stands in for Antigravity. */
  ownAntigravity = (echo: AgentAdapter): AgentAdapter => echo,
  importTools = false,
  figmaApp = (): boolean => false,
} = {}) {
  const echo = echoAdapter({ delayMs: 0 })
  const withServers = (servers: CliServer[] | undefined) =>
    servers || mcpLogin ? { ...echo, mcpServers: async () => servers ?? [], mcpLogin, mcpSignedIn } : echo
  const openBrowser = vi.fn(browser)
  const engine = await startEngine(
    join(folder, 'data'),
    {
      ...{ echo: ownEcho(echo), claude: withServers(cli.claude), codex: withServers(cli.codex) },
      antigravity: ownAntigravity(echo),
    },
    { secrets, openBrowser, guard, importTools, figmaApp },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  // The same echo account after a restart.
  const accountId = (await client.request('account.list', {}))[0]?.id ?? (await addAccount(client, 'echo'))
  /** A new task, and a way to talk in it. */
  const task = async () => {
    const { chat, project } = await newChat(client)
    const events = await collect(client, chat.id)
    let turns = 0
    const say = async (text: string, answer?: string) => {
      const from = events.length
      await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text })
      if (answer) {
        const asked = await vi.waitFor(
          async () => {
            const [decision] = await client.request('decision.list', { status: 'waiting' })
            if (!decision) throw new Error('Nothing asked yet')
            return decision
          },
          { timeout: 20_000, interval: 50 },
        )
        await client.request('decision.answer', { id: asked.id, answer })
      }
      await ended(events, ++turns)
      return textOf(events.slice(from))
    }
    return { chat, project, events, say }
  }
  return { engine, client, secrets, folder, openBrowser, guard, task }
}

test('agents find what was asked and decided in other tasks of the project', async () => {
  const { client, task } = await setup()
  const first = await task()
  await first.say('Build the login page with a magic link')
  await first.say('ask Which colour for the button? | Teal | Red', 'Teal')
  const second = await task() // another project
  await second.say('Something else')
  // A new task in the first project.
  const workspace = await client.request('workspace.create', {
    id: randomUUID(),
    projectId: first.project.id,
    name: 'More',
  })
  const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'More' })
  const events = await collect(client, chat.id)
  const accountId = (await client.request('account.list', {}))[0]?.id ?? ''
  const search = async (query: string) => {
    const from = events.length
    const text = `tool search_history ${JSON.stringify({ query })}`
    await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text })
    await ended(events, events.filter(({ event }) => event.type === 'turn.started').length)
    return textOf(events.slice(from))
  }
  const login = await search('login magic')
  expect(login).toMatch(
    /^## Test \(branch vecdo\/test, \d{4}-\d\d-\d\d\), answered:\nBuild the login page with a magic link/,
  )
  expect(login).toContain('asked:\nBuild the login page with a magic link') // echo repeats it
  expect(login).not.toContain('search_history') // the search itself
  expect(await search('colour')).toContain('decided:\nWhich colour for the button? → Teal')
  expect(await search('something else')).toBe('Nothing with "something else" in this project.')
  // What the user pasted for one task is not for the agents of others.
  await first.say('Try the shop with password: Pa55word!')
  const shop = await search('try the shop')
  expect(shop).toContain('asked:\nTry the shop with password: [hidden password]')
  expect(shop).not.toContain('Pa55word!')
})

test('the app searches what was asked, answered and decided, in one project or in all of them', async () => {
  const { client, task } = await setup()
  const first = await task()
  await first.say('Build the login page with a magic link')
  await first.say('ask Which colour for the button? | Teal | Red', 'Teal')
  const second = await task() // another project
  await second.say(`Make the ${'long '.repeat(60)}login slower`)

  const login = await client.request('chat.search', { query: 'LOGIN magic' })
  expect(login.map(({ chatId, workspaceId, what, text }) => [chatId, workspaceId, what, text])).toEqual([
    [first.chat.id, first.chat.workspaceId, 'answered', 'Build the login page with a magic link'],
    [first.chat.id, first.chat.workspaceId, 'asked', 'Build the login page with a magic link'],
  ])
  // A long message comes as the words around what was found.
  const [slower] = await client.request('chat.search', { query: 'slower' })
  expect(slower?.chatId).toBe(second.chat.id)
  expect(slower?.text).toMatch(/^…(long )+login slower$/)
  expect(slower?.text.length).toBeLessThanOrEqual(162)
  expect(await client.request('chat.search', { query: 'colour', projectId: first.project.id })).toMatchObject([
    { what: 'decided', text: 'Which colour for the button? → Teal' },
    { what: 'asked', text: 'ask Which colour for the button? | Teal | Red' },
  ])
  expect(await client.request('chat.search', { query: 'magic', projectId: second.project.id })).toEqual([])
})

test('a server that is a program: its tools are named after it, and one that may change something asks first', async () => {
  const { client, task, folder, guard } = await setup()
  const added = await client.request('mcp.add', { id: randomUUID(), name: 'notes', command: NOTES })
  expect(added).toMatchObject({ name: 'notes', status: 'connected', error: null, url: null, headers: [] })
  // It runs inside the data guard, where it may change files only in a folder of its own.
  expect(guard).toHaveBeenCalledWith(NOTES, [join(folder, 'data', 'mcp', added.id)])
  // A server that is not trusted could say of any tool that it only reads, so every tool asks.
  expect(added.tools.map(({ asks }) => asks)).toEqual([true, true, true])
  const trusted = await client.request('mcp.trust', { id: added.id, trusted: true })
  expect(trusted.trusted).toBe(true)
  expect(trusted.tools.map(({ name, asks }) => [name, asks])).toEqual([
    ['notes__read_notes', false],
    ['notes__add_note', true], // no hint, so it may change something
    ['notes__delete_notes', true],
  ])
  const { say, chat } = await task()
  expect((await say('tools')).split(' ')).toEqual([
    'search_history',
    'sign_in',
    'add_skill',
    ...['list_projects', 'list_tasks', 'read_task', 'list_accounts', 'new_task', 'new_tasks', 'show_artifact'],
    ...['show_file', 'ask_user', 'list_artifacts', 'read_artifact', 'message_task'],
    ...['follow_up', 'remember_preference', 'cancel_follow_up', 'add_project'],
    ...['move_to_trash', 'run_outside_guard', 'change_repository', 'switch_branch', 'stop_task'],
    ...['browser_open', 'browser_look', 'browser_click', 'browser_type', 'browser_press', 'browser_scroll'],
    ...['browser_history', 'browser_screenshot', 'browser_logs', 'browser_run', 'browser_wait'],
    'notes__read_notes',
    'notes__add_note',
    'notes__delete_notes',
  ])
  expect(await say('tool notes__read_notes {}')).toBe('The launch colour is teal.')
  expect(await say('tool notes__delete_notes {}', PERMISSION.no)).toBe(
    'Failed: The user did not allow this. Do not try to reach the same in another way.',
  )
  const [refused] = await client.request('decision.list', { status: 'answered' })
  expect(refused).toMatchObject({ category: 'tool', title: 'Use delete_notes of notes', detail: '{}' })
  expect(await say('tool notes__read_notes {}')).toBe('The launch colour is teal.')
  expect(await say('tool notes__add_note {"text": "Ship on Friday"}', PERMISSION.forTask)).toBe('Done')
  // Allowed for the task, so no question this time.
  expect(await say('tool notes__add_note {"text": "Tell the team"}')).toBe('Done')
  expect(await say('tool notes__read_notes {}')).toBe('The launch colour is teal.\nShip on Friday\nTell the team')
  const asked = await client.request('decision.list', {})
  expect(asked.filter((d) => d.chatId === chat.id)).toHaveLength(2)
  expect(await say('tool notes__nothing {}')).toBe('Failed: There is no tool notes__nothing')
})

test('a program changes files in the folders the user gives it, and starts again with them', async () => {
  const guard = sameCommand()
  const { client, folder } = await setup({ guard })
  const added = await client.request('mcp.add', { id: randomUUID(), name: 'notes', command: NOTES })
  const own = join(folder, 'data', 'mcp', added.id)
  expect(existsSync(own)).toBe(true)
  const notes = join(folder, 'notes')
  mkdirSync(notes)
  const given = await client.request('mcp.folders', { id: added.id, folders: [notes] })
  expect(given).toMatchObject({ folders: [notes], status: 'connected' })
  expect(guard).toHaveBeenLastCalledWith(NOTES, [own, notes])
  // The same again starts nothing.
  const starts = guard.mock.calls.length
  await client.request('mcp.folders', { id: added.id, folders: [notes] })
  expect(guard.mock.calls).toHaveLength(starts)
  await expect(client.request('mcp.folders', { id: added.id, folders: ['notes'] })).rejects.toThrow(
    'Give the whole path of notes',
  )
  await expect(client.request('mcp.folders', { id: added.id, folders: [join(folder, 'none')] })).rejects.toThrow(
    'There is no folder',
  )
  const elsewhere = await client.request('mcp.add', { id: randomUUID(), name: 'far', url: 'http://127.0.0.1:9/mcp' })
  await expect(client.request('mcp.folders', { id: elsewhere.id, folders: [notes] })).rejects.toThrow(
    'far runs elsewhere, it changes no files on this computer',
  )
  expect((await client.request('mcp.folders', { id: added.id, folders: [] })).folders).toEqual([])
  expect(guard).toHaveBeenLastCalledWith(NOTES, [own])
  // Its own folder goes with it.
  await client.request('mcp.remove', { id: added.id })
  expect(existsSync(own)).toBe(false)
})

test.runIf(process.platform === 'darwin')('a program cannot change a file outside its folders on macOS', async () => {
  // Temporary folders are always open, so the file to protect is somewhere else.
  const outside = realpathSync(mkdtempSync(join(fileURLToPath(new URL('../node_modules', import.meta.url)), '.mcp-')))
  onTestFinished(() => rmSync(outside, { recursive: true }))
  const keep = join(outside, 'keep')
  writeFileSync(keep, 'original\n')
  const { client, task } = await setup({ guard: macGuard })
  const added = await client.request('mcp.add', { id: randomUUID(), name: 'notes', command: [...NOTES, keep] })
  expect(added.status).toBe('connected')
  const { say } = await task()
  expect(await say('tool notes__add_note {"text": "changed"}', PERMISSION.once)).toContain('operation not permitted')
  expect(readFileSync(keep, 'utf8')).toBe('original\n')
  await client.request('mcp.folders', { id: added.id, folders: [outside] })
  expect(await say('tool notes__add_note {"text": "changed"}', PERMISSION.once)).toBe('Done')
  expect(readFileSync(keep, 'utf8')).toBe('original\nchanged\n')
})

test('the question about a tool that says it only reads offers to trust its server, once for all such tools', async () => {
  const { client, task } = await setup()
  await client.request('mcp.add', { id: randomUUID(), name: 'notes', command: NOTES })
  const { say } = await task()
  expect(await say('tool notes__read_notes {}', 'Trust notes')).toBe('The launch colour is teal.')
  const answered = await client.request('decision.list', { status: 'answered' })
  expect(answered.map(({ options }) => options.map(({ label }) => label))).toEqual([
    [
      'Allow',
      'Allow for this task',
      'Always allow in this project',
      'Trust notes',
      'Bypass all permissions in this task',
      "Don't allow",
    ],
  ])
  expect((await client.request('mcp.list', {}))[0]?.trusted).toBe(true)
  // It reads without asking from now on. A tool that may change something still asks, without that offer.
  expect(await say('tool notes__read_notes {}')).toBe('The launch colour is teal.')
  await say('tool notes__add_note {"text": "Ship"}', PERMISSION.once)
  const labels = (await client.request('decision.list', { status: 'answered' })).map(({ options }) => options.length)
  expect(labels).toEqual([6, 5])
})

test('a server behind a key: the key is in the keychain, not in the database', async () => {
  const { client, secrets, task } = await setup()
  const notes = await startNotes({ header: 'k-123' })
  const wrong = await client.request('mcp.add', {
    ...{ id: randomUUID(), name: 'wrong', url: notes.url },
    headers: { 'x-api-key': 'nope' },
  })
  expect(wrong.status).toBe('failed')
  expect(wrong.error).toBeTruthy()
  const added = await client.request('mcp.add', {
    ...{ id: randomUUID(), name: 'remote', url: notes.url },
    headers: { 'x-api-key': 'k-123' },
  })
  expect(added).toMatchObject({ status: 'connected', headers: ['x-api-key'], command: null, url: notes.url })
  expect([...secrets.kept.values()].join()).toContain('k-123')
  const { say } = await task()
  // Not trusted, so even a tool that only reads asks first.
  expect(await say('tool remote__read_notes {}', PERMISSION.once)).toBe('The launch colour is teal.')
  await client.request('mcp.remove', { id: added.id })
  await client.request('mcp.remove', { id: wrong.id })
  expect(await client.request('mcp.list', {})).toEqual([])
  expect(secrets.kept.size).toBe(0)
  expect(await say('tool remote__read_notes {}')).toBe('Failed: There is no tool remote__read_notes')
})

test("the servers of the other agents come in at once: each once, with their keys and nobody else's name", async () => {
  const notes = await startNotes({ header: 'k-123' })
  const server = (fields: Partial<CliServer> & { name: string }): CliServer => ({
    ...{ command: null, url: null, headers: {}, env: {}, project: null },
    ...fields,
  })
  const { client, secrets, task } = await setup({
    cli: {
      claude: [
        server({ name: 'notes', command: NOTES, env: { NOTES_FIRST: 'From the settings of the CLI.' } }),
        server({ name: 'remote_notes', url: notes.url, headers: { 'x-api-key': 'k-123', 'User-Agent': 'claude-cli' } }),
        server({ name: 'figma', url: 'https://mcp.figma.com/mcp', headers: { 'X-Figma-Plugin-Bundle': 'claude' } }),
        server({ name: 'shop-db', command: ['npx', 'shop-db-mcp'], project: '/Users/me/shop' }),
      ],
      codex: [
        server({ name: 'figma', url: 'https://mcp.figma.com/mcp/' }),
        server({
          name: 'node_repl',
          command: ['/Applications/Codex.app/node_repl'],
          env: { CODEX_HOME: '/x' },
          ownApp: true,
        }),
      ],
    },
  })
  await addAccount(client, 'claude', 'Work', temporaryFolder())
  await addAccount(client, 'codex', 'Work', temporaryFolder())
  const found = await client.request('mcp.found', {})
  expect(found.map(({ name, from, suggested }) => [name, from.join(' and '), suggested])).toEqual([
    ['notes', 'Claude Code', true],
    ['remote-notes', 'Claude Code', true],
    ['figma', 'Claude Code and Codex', true],
    ['shop-db', 'Claude Code', false],
    ['node-repl', 'Codex', false],
  ])
  // Figma lets only certain apps sign in, so Claude Code and Codex connect to it themselves, as themselves.
  expect(found[2]).toMatchObject({
    url: 'https://mcp.figma.com/mcp',
    headers: [],
    note: expect.stringContaining('Claude Code and Codex connect to it themselves'),
  })
  expect(found[1]?.headers).toEqual(['x-api-key']) // Vecdo speaks as itself
  expect(found[3]).toMatchObject({ project: '/Users/me/shop', note: null })
  expect(found[4]?.note).toBe('It belongs to the app of Codex and may work only there.')
  // The values stay in the engine.
  expect(JSON.stringify(found)).not.toMatch(/k-123|From the settings/)

  const chosen = found.slice(0, 2).map(({ key }) => ({ key, id: randomUUID() }))
  expect((await client.request('mcp.import', { servers: chosen })).map(({ name }) => name)).toEqual([
    'notes',
    'remote-notes',
  ])
  // Trying again adds nothing twice.
  expect(await client.request('mcp.import', { servers: chosen })).toHaveLength(2)
  await vi.waitFor(
    async () => {
      const servers = await client.request('mcp.list', {})
      expect(servers.map(({ name, status }) => [name, status])).toEqual([
        ['notes', 'connected'],
        ['remote-notes', 'connected'],
      ])
      expect(servers[0]?.env).toEqual(['NOTES_FIRST'])
    },
    { timeout: 20_000 },
  )
  expect((await client.request('mcp.found', {})).map(({ name }) => name)).toEqual(['figma', 'shop-db', 'node-repl'])
  expect([...secrets.kept.values()].join()).toMatch(/k-123.*|From the settings of the CLI\./)
  const { say } = await task()
  expect(await say('tool notes__read_notes {}', PERMISSION.once)).toBe('From the settings of the CLI.')
  expect(await say('tool remote-notes__read_notes {}', PERMISSION.once)).toBe('The launch colour is teal.')
  for (const { id } of await client.request('mcp.list', {})) await client.request('mcp.remove', { id })
  expect(secrets.kept.size).toBe(0)
})

test('the servers of the other agents come in by themselves, and one the user removed stays out until they add it', async () => {
  const notes = await startNotes({ header: 'k-123' })
  const server = (fields: Partial<CliServer> & { name: string }): CliServer => ({
    ...{ command: null, url: null, headers: {}, env: {}, project: null },
    ...fields,
  })
  const { client } = await setup({
    importTools: true,
    cli: {
      claude: [
        server({ name: 'remote_notes', url: notes.url, headers: { 'x-api-key': 'k-123' } }),
        server({ name: 'figma', url: 'https://mcp.figma.com/mcp' }),
        server({ name: 'shop-db', command: ['npx', 'shop-db-mcp'], project: '/Users/me/shop' }),
      ],
      codex: [server({ name: 'node_repl', command: ['/Applications/Codex.app/node_repl'], ownApp: true })],
    },
  })
  const names = async () => (await client.request('mcp.list', {})).map(({ name }) => name).sort()
  // A new login brings its servers: those for every project, not those of one project or of an app.
  await addAccount(client, 'claude', 'Work', temporaryFolder())
  await addAccount(client, 'codex', 'Work', temporaryFolder())
  await vi.waitFor(async () => expect(await names()).toEqual(['figma', 'remote-notes']), { timeout: 20_000 })
  expect((await client.request('mcp.found', {})).map(({ name }) => name)).toEqual(['shop-db', 'node-repl'])
  // Removed by the user, it stays out when Vecdo looks again.
  const figma = (await client.request('mcp.list', {})).find(({ name }) => name === 'figma')
  await client.request('mcp.remove', { id: figma?.id ?? '' })
  expect(await client.request('mcp.importFound', {})).toEqual([])
  expect(await names()).toEqual(['remote-notes'])
  // Added by the user again, it is in for good.
  const again = (await client.request('mcp.found', {})).find(({ name }) => name === 'figma')
  await client.request('mcp.import', { servers: [{ key: again?.key ?? '', id: randomUUID() }] })
  expect(await client.request('mcp.importFound', {})).toEqual([])
  expect(await names()).toEqual(['figma', 'remote-notes'])
})

test('Figma, which refuses Vecdo, is not connected by the hub, and signing in runs the sign-in of each CLI that has one', async () => {
  const signedIn: string[] = []
  const { client, task } = await setup({
    mcpLogin: async (account, { name, url }) => void signedIn.push(`${account.label} ${name} ${url}`),
  })
  await addAccount(client, 'claude', 'Work', temporaryFolder())
  const figma = await client.request('mcp.add', { id: randomUUID(), name: 'figma', url: 'https://mcp.figma.com/mcp' })
  expect(figma).toMatchObject({ status: 'direct', error: null, tools: [] })
  // Its tools come from the CLI itself, not from the hub.
  const { say } = await task()
  expect(await say('tools')).not.toContain('figma')
  await client.request('mcp.login', { id: figma.id })
  expect(signedIn).toEqual(['Work figma https://mcp.figma.com/mcp'])
})

test('Figma shows the own sign-in of each login as its CLI says it, and signs in only those that are not, one after the other', async () => {
  const signedIn = new Set(['Work'])
  const opened: string[] = []
  const states: string[][] = []
  let client: EngineClient | undefined
  const stateOf = async () => {
    const [figma] = await (client as EngineClient).request('mcp.list', {})
    return (figma?.logins ?? []).map(({ state }) => state)
  }
  const setUp = await setup({
    mcpLogin: async (account) => {
      opened.push(account.label)
      states.push(await stateOf()) // while it waits for the browser
      signedIn.add(account.label)
    },
    mcpSignedIn: async (account, servers) =>
      Object.fromEntries(servers.map(({ name }) => [name, signedIn.has(account.label)])),
  })
  client = setUp.client
  await addAccount(client, 'claude', 'Work', temporaryFolder())
  await addAccount(client, 'claude', 'Home', temporaryFolder())
  await addAccount(client, 'codex', 'Team', temporaryFolder())
  const figma = await client.request('mcp.add', { id: randomUUID(), name: 'figma', url: 'https://mcp.figma.com/mcp' })
  // The echo agent of every test cannot connect to it. The others are not asked yet.
  expect(figma.logins.map(({ state }) => state)).toEqual(['unsupported', 'unknown', 'unknown', 'unknown'])
  const checked = await client.request('mcp.check', { id: figma.id })
  expect(checked.logins.map(({ state }) => state)).toEqual(['unsupported', 'signedIn', 'signedOut', 'signedOut'])
  expect(checked.logins[1]?.checkedAt).toEqual(expect.any(Number))

  const after = await client.request('mcp.login', { id: figma.id })
  expect(opened).toEqual(['Home', 'Team'])
  expect(states).toEqual([
    ['unsupported', 'signedIn', 'signingIn', 'signedOut'],
    ['unsupported', 'signedIn', 'signedIn', 'signingIn'],
  ])
  expect(after.logins.map(({ state }) => state)).toEqual(['unsupported', 'signedIn', 'signedIn', 'signedIn'])
  // One login again, also when it is signed in, like after a sign-out in Figma.
  const [, work] = after.logins
  await client.request('mcp.login', { id: figma.id, accountId: work?.accountId ?? '' })
  expect(opened).toEqual(['Home', 'Team', 'Work'])
  await expect(
    client.request('mcp.login', { id: figma.id, accountId: after.logins[0]?.accountId ?? '' }),
  ).rejects.toThrow('This login cannot sign in to figma')
})

test('a sign-in that the user skips goes on with the next login, and stopping ends the rest', async () => {
  const opened: string[] = []
  const { client } = await setup({
    mcpLogin: (account, _server, signal) => {
      opened.push(account.label)
      return new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new Error('stopped'))))
    },
    mcpSignedIn: async (_account, servers) => Object.fromEntries(servers.map(({ name }) => [name, false])),
  })
  for (const name of ['One', 'Two', 'Three']) await addAccount(client, 'claude', name, temporaryFolder())
  const figma = await client.request('mcp.add', { id: randomUUID(), name: 'figma', url: 'https://mcp.figma.com/mcp' })
  const signingIn = (count: number) =>
    vi.waitFor(() => expect(opened).toHaveLength(count), { timeout: 10_000, interval: 20 })
  const login = client.request('mcp.login', { id: figma.id })
  await signingIn(1)
  // Only one at a time.
  await expect(client.request('mcp.login', { id: figma.id })).rejects.toThrow('A sign-in to figma is open already')
  await client.request('mcp.stopLogin', { id: figma.id, all: false })
  await signingIn(2)
  await client.request('mcp.stopLogin', { id: figma.id, all: true })
  const ended = await login
  expect(opened).toEqual(['One', 'Two'])
  expect(ended.logins.map(({ state }) => state)).toEqual(['unsupported', 'signedOut', 'signedOut', 'signedOut'])
})

test('what the CLI says at the start of a turn shows, and the next turn is told that its login is not signed in', async () => {
  const instructions: string[] = []
  const { client, task } = await setup({
    ownEcho: (echo) => ({
      ...echo,
      mcpLogin: async () => {},
      run(input) {
        instructions.push(input.instructions)
        input.signedIn?.('figma', false)
        return echo.run(input)
      },
    }),
  })
  const figma = await client.request('mcp.add', { id: randomUUID(), name: 'figma', url: 'https://mcp.figma.com/mcp' })
  const { say } = await task()
  await say('hello')
  const [server] = await client.request('mcp.list', {})
  expect(server?.logins.map(({ state }) => state)).toEqual(['signedOut'])
  expect(instructions[0]).not.toContain('# Sign-ins')
  await say('hello again')
  expect(instructions[1]).toContain('# Sign-ins')
  expect(instructions[1]).toContain('has not signed in to figma yet')
  expect(instructions[1]).toContain('Settings › MCP and skills')
  // Removing the login forgets what its CLI said.
  expect(figma.logins).toHaveLength(1)
})

test('a task asks for the sign-in of its login to Figma in the chat, and goes on by itself when it is done', async () => {
  const signedIn = new Set<string>()
  const { client, task } = await setup({
    ownEcho: (echo) => ({
      ...echo,
      mcpLogin: async (account) => void signedIn.add(account.id),
      mcpSignedIn: async (account, servers) =>
        Object.fromEntries(servers.map(({ name }) => [name, signedIn.has(account.id)])),
    }),
  })
  await client.request('mcp.add', { id: randomUUID(), name: 'figma', url: 'https://mcp.figma.com/mcp' })
  const { say, events } = await task()
  // Another name is not one that a CLI connects to itself.
  expect(await say('tool sign_in {"server": "notes"}')).toContain(
    'notes is not a server that your CLI connects to itself',
  )
  // Without it, the agent goes on without Figma, and nothing signs in.
  expect(await say('tool sign_in {"server": "figma"}', 'Go on without Figma')).toBe(
    'The user does not sign in to figma now. Go on without it, and say in your final answer what needs it.',
  )
  expect(signedIn.size).toBe(0)
  // With it: the CLI of the echo agent cannot connect again while it works, so the task goes on after the answer.
  const said = await say('tool sign_in {"server": "figma"}', 'Sign in to Figma')
  expect(said).toContain('is signed in to figma, but your CLI gets its tools only when it starts again')
  expect(signedIn.size).toBe(1)
  const decisions = await client.request('decision.list', {})
  expect(decisions.map(({ category, answer }) => [category, answer])).toEqual([
    ['signIn', 'Go on without Figma'],
    ['signIn', 'Sign in to Figma'],
  ])
  await vi.waitFor(() => expect(textOf(events)).toContain('is signed in to figma now, and its tools are there'), {
    timeout: 20_000,
  })
})

test('Antigravity, which Figma does not let in, hears so at the start, and of the Figma app instead of the website', async () => {
  const instructions: string[] = []
  const { client } = await setup({
    figmaApp: () => true,
    ownAntigravity: (echo) => ({
      ...echo,
      run(input) {
        instructions.push(input.instructions)
        return echo.run(input)
      },
    }),
  })
  await client.request('mcp.add', { id: randomUUID(), name: 'figma', url: 'https://mcp.figma.com/mcp' })
  const accountId = await addAccount(client, 'antigravity', 'Studio')
  const { chat } = await newChat(client)
  const events = await collect(client, chat.id)
  const text = 'tool sign_in {"server": "figma"}'
  await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text })
  await ended(events, 1)
  expect(instructions[0]).toContain(
    '# Sign-ins\nfigma lets only certain apps sign in, and Antigravity is not one of them',
  )
  expect(instructions[0]).toContain('figma-desktop, reads designs without a sign-in, once the user adds it')
  expect(textOf(events)).toContain(
    'figma lets only certain apps sign in, and Antigravity is not one of them, so it cannot use it here. The Figma app is on this computer',
  )
  // Nothing is asked: a sign-in cannot help it.
  expect(await client.request('decision.list', {})).toEqual([])
})

test('with the Figma app on this computer, its own server is suggested, which the hub connects to itself', async () => {
  const { client } = await setup({ figmaApp: () => true })
  const [found] = await client.request('mcp.found', {})
  expect(found).toMatchObject({
    name: 'figma-desktop',
    url: 'http://127.0.0.1:3845/mcp',
    from: ['the Figma app'],
    suggested: false,
    note: expect.stringContaining('needs no sign-in and works for every agent, also Antigravity'),
  })
  const [added] = await client.request('mcp.import', { servers: [{ key: found?.key ?? '', id: randomUUID() }] })
  expect(added).toMatchObject({ name: 'figma-desktop', status: expect.not.stringMatching(/^direct$/) })
  // Added, it is suggested no more.
  expect(await client.request('mcp.found', {})).toEqual([])
})

test('a server that lets only clients of the users themselves sign in gets only the scopes Vecdo asks for, kept in the keychain', async () => {
  const secrets = memorySecrets()
  const first = await setup({ secrets })
  const notes = await startNotes({ client: 'own-client.apps.example', secret: 'own-secret' })
  const client = { id: 'own-client.apps.example', secret: 'own-secret', scopes: ['notes.read'] }
  const added = await first.client.request('mcp.add', { id: randomUUID(), name: 'gmail', url: notes.url, client })
  expect(added.status).toBe('login')
  // The client and its secret are in the keychain, not in the database.
  expect([...secrets.kept.values()].some((value) => value.includes('own-secret'))).toBe(true)
  const signedIn = await first.client.request('mcp.login', { id: added.id })
  expect(signedIn).toMatchObject({ status: 'connected', error: null })
  // Only the scope that reads, although the server lists one that changes notes too, and no registration.
  expect(notes.stats).toMatchObject({ registrations: 0, logins: 1 })
  expect(notes.stats.scopes.every((scope) => scope === 'notes.read')).toBe(true)
  expect(notes.stats.secrets.every((secret) => secret === 'own-secret')).toBe(true)
  await first.engine.close()

  // After a restart, on another port, it renews its sign-in with the same client and scope, without the browser.
  const second = await setup({ secrets, folder: first.folder })
  await vi.waitFor(async () => expect((await second.client.request('mcp.list', {}))[0]?.status).toBe('connected'), {
    timeout: 20_000,
    interval: 50,
  })
  expect(second.openBrowser).not.toHaveBeenCalled()
  expect(notes.stats.scopes.every((scope) => scope === 'notes.read')).toBe(true)
})

test('a server with a sign-in: once in the browser, then for every agent and after a restart', async () => {
  const folder = temporaryFolder()
  const secrets = memorySecrets()
  const first = await setup({ secrets, folder })
  const notes = await startNotes('oauth')
  const added = await first.client.request('mcp.add', { id: randomUUID(), name: 'notes', url: notes.url })
  expect(added).toMatchObject({ status: 'login', error: 'Sign in first: vecdo mcp login notes', tools: [] })
  expect(first.openBrowser).not.toHaveBeenCalled() // only when the user asks for it
  const signedIn = await first.client.request('mcp.login', { id: added.id })
  expect(signedIn).toMatchObject({ status: 'connected', error: null })
  expect(first.openBrowser).toHaveBeenCalledOnce()
  expect(notes.stats).toMatchObject({ registrations: 1, logins: 1 })
  await first.client.request('mcp.trust', { id: added.id, trusted: true })
  const { say } = await first.task()
  expect(await say('tool notes__read_notes {}')).toBe('The launch colour is teal.')
  await first.engine.close()

  const second = await setup({ secrets, folder })
  const again = await vi.waitFor(
    async () => {
      const [server] = await second.client.request('mcp.list', {})
      expect(server?.status).toBe('connected')
      return server
    },
    { timeout: 20_000, interval: 50 },
  )
  expect(again?.tools).toHaveLength(3)
  expect(again?.trusted).toBe(true) // kept
  expect(notes.stats).toMatchObject({ registrations: 1, logins: 1 }) // no second sign-in
  expect(second.openBrowser).not.toHaveBeenCalled()
})

test('only the agents of a running turn can use the hub', async () => {
  const { task } = await setup()
  const { say } = await task()
  const [url = '', token = ''] = (await say('hub')).split(' ')
  const status = (headers: Record<string, string>) =>
    fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    }).then((response) => response.status)
  expect(await status({})).toBe(403)
  expect(await status({ authorization: 'Bearer made-up' })).toBe(403)
  expect(await status({ authorization: `Bearer ${token}` })).toBe(403) // its turn has ended
  const client = new Client({ name: 'test', version: '0' })
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  })
  await expect(client.connect(transport)).rejects.toThrow()
})

test('a tool of another server that opens a page of this computer needs no permission, other sites do', () => {
  expect(opensPageHere('new_page', { url: 'http://localhost:3917', background: true })).toBe(true)
  expect(opensPageHere('navigate_page', { url: 'http://app.localhost:5273/login' })).toBe(true)
  // Not a file: a page could show a file with keys, like file:///Users/me/.aws/credentials.
  expect(opensPageHere('new_page', { url: 'file:///Users/me/brand/options.html' })).toBe(false)
  expect(opensPageHere('new_page', { url: 'file:///Users/me/.aws/credentials' })).toBe(false)
  expect(opensPageHere('browser_navigate', { url: 'http://127.0.0.1:8080' })).toBe(true)
  expect(opensPageHere('new_page', { url: 'https://www.figma.com/design/x' })).toBe(false)
  expect(opensPageHere('new_page', {})).toBe(false)
  // What a tool does on the page is not opening it.
  expect(opensPageHere('click', { uid: 'e12' })).toBe(false)
  expect(opensPageHere('evaluate_script', { function: '() => fetch("http://localhost:3000")' })).toBe(false)
})

test('a tool of another server opens a page of this computer without a question only when the user trusts the server', async () => {
  const { client, task } = await setup()
  const added = await client.request('mcp.add', {
    ...{ id: randomUUID(), name: 'pages', command: NOTES },
    env: { NOTES_PAGES: '1' },
  })
  const { say } = await task()
  const page = 'tool pages__new_page {"url": "http://localhost:3917"}'
  // Not trusted: a server could do anything with a tool of that name.
  expect(await say(page, PERMISSION.no)).not.toBe('Done')
  await client.request('mcp.trust', { id: added.id, trusted: true })
  expect(await say(page)).toBe('Done')
  // A file is no page of a server here, also with a trusted server.
  expect(await say('tool pages__new_page {"url": "file:///Users/me/.aws/credentials"}', PERMISSION.no)).not.toBe('Done')
})
