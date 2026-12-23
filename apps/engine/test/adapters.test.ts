import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { EngineClient } from '@vecdo/client'
import {
  type Account,
  type AgentEvent,
  type ChatEvent,
  type Decision,
  type Effort,
  type Family,
  loginChanged,
  PERMISSION,
  percentLeft,
  type TurnEvent,
} from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { CONVERSATION_LOST, type TurnInput } from '../src/adapter.ts'
import {
  AntigravityAdapter,
  AntigravityParser,
  FILE_STORE,
  isGoogleSignIn,
  LOGIN_FILE,
  PLUGIN_SECRETS,
  withoutAddresses,
} from '../src/adapters/antigravity.ts'
import { ClaudeAdapter, claudeInfo, claudeParser, KEYCHAIN_CLOSED } from '../src/adapters/claude.ts'
import { CodexAdapter, codexParser } from '../src/adapters/codex.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { macGuard, ownBranch } from '../src/guard.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  isAlive,
  isEnd,
  memorySecrets,
  newChat,
  STOPS_WITHIN_MS,
  temporaryFolder,
  textOf,
  withServer,
} from './helpers.ts'
import { browser } from './notes-server.ts'

const fake = (name: string) => [process.execPath, fileURLToPath(new URL(`fakes/${name}.mjs`, import.meta.url))]

/** The engine's own tools in the hub, before those of the servers of the user. */
const OWN_TOOLS = [
  'search_history sign_in add_skill list_projects list_tasks read_task list_accounts new_task new_tasks show_artifact show_file ask_user list_artifacts read_artifact message_task follow_up remember_preference cancel_follow_up local_setup copy_database add_project save_secret move_to_trash run_outside_guard change_repository switch_branch stop_task',
  'browser_open browser_look browser_click browser_type browser_press browser_scroll browser_history browser_screenshot browser_logs browser_run browser_wait',
].join(' ')

/** An engine with stand-ins for the CLIs, and a skill of the user. */
/**
 * `platform`: the system that the adapter of Antigravity believes it runs on, for what differs on Windows. `folder`: one
 * of an engine before, to start it again there, and `again` its chat with the number of its turns, to go on with it.
 */
async function setup({
  platform,
  folder = temporaryFolder(),
  again,
  repository,
}: {
  platform?: NodeJS.Platform
  folder?: string
  again?: Awaited<ReturnType<typeof newChat>> & { turns: number }
  /** The repository of the project, for a test that needs more than an empty one. */
  repository?: string
} = {}) {
  const guard = vi.fn((command: string[], _writable: string[], _closed?: string[], _logins?: string[]) => command)
  const userSkills = join(folder, 'skills')
  mkdirSync(join(userSkills, 'review'), { recursive: true })
  writeFileSync(join(userSkills, 'review/SKILL.md'), '---\nname: review\ndescription: Reviews.\n---\n')
  // The MCP server runs without the data guard here, because it only exists on macOS. The agents have their own above.
  // The pages of sign-ins are followed like a browser would, never opened in the one of this computer.
  const opened: string[] = []
  const openBrowser = async (url: string) => {
    opened.push(url)
    await browser(url)
  }
  // Google's page for agy's sign-in, which comes back to agy with a code, or that the user cancelled (FAKE_SIGN_IN).
  const google = async (url: string) => {
    opened.push(url)
    const page = new URL(url)
    const back = new URL(page.searchParams.get('redirect_uri') ?? '')
    back.searchParams.set('state', page.searchParams.get('state') ?? '')
    if (process.env.FAKE_SIGN_IN === 'wait') return // the user has not come back yet
    if (process.env.FAKE_SIGN_IN === 'cancel') back.searchParams.set('error', 'access_denied')
    else back.searchParams.set('code', 'a-code')
    await fetch(back)
  }
  const options = { userSkills, secrets: memorySecrets(), guard: (command: string[]) => command, openBrowser }
  const engine = await startEngine(
    join(folder, 'data'),
    {
      claude: new ClaudeAdapter({
        ...{ guard, historyDir: join(folder, 'data/history'), linkDir: join(folder, 'data/links') },
        checkDir: join(folder, 'data/cli'),
        tmpDir: join(folder, 'data/claude-tmp'),
        command: fake('claude'),
      }),
      codex: new CodexAdapter({ guard, command: fake('codex') }),
      antigravity: new AntigravityAdapter({
        ...{ guard, rootDir: join(folder, 'data/antigravity'), command: fake('antigravity') },
        home: join(folder, 'gemini'), // not the one of this computer
        ...(platform ? { platform } : {}),
        open: google,
      }),
      echo: echoAdapter(),
    },
    options,
  )
  // Once, also when a test closes it to start it again.
  let closing: Promise<void> | null = null
  const close = () => (closing ??= engine.close())
  onTestFinished(close)
  const client = await connect(engine)
  const account = async (family: Family, name: string) => {
    const home = join(folder, `${family}-${name}`)
    mkdirSync(home)
    const id = await addAccount(client, family, name, home)
    // On Windows Vecdo keeps a sign-in of Antigravity of its own, which the user makes once, here for tests that are not
    // about it. Those that are say the system.
    if (family === 'antigravity' && !platform && process.platform === 'win32') {
      await client.request('account.login', { id })
      opened.length = 0
    }
    return id
  }
  /** The account's own folder, where agy keeps its app data on Windows. */
  const homeOf = async (id: string) => (await client.request('account.list', {})).find((one) => one.id === id)?.home
  const { chat, workspace, project } = again ?? (await newChat(client, repository))
  const events = await collect(client, chat.id)
  let turns = again?.turns ?? 0
  if (again) await ended(events, turns) // what it had before
  const say = async (accountId: string, text: string) => {
    const from = events.length
    const id = randomUUID()
    await client.request('turn.start', { id, chatId: chat.id, accountId, model: 'any', text })
    await ended(events, ++turns)
    // What ended the turn, which is not always the last event: after a limit, how long to wait is said later.
    const end = events.findLast(isEnd)?.event
    return { id, events: events.slice(from), text: textOf(events.slice(from)), end }
  }
  return { folder, guard, client, account, homeOf, chat, workspace, project, events, say, opened, close }
}

test.each([
  ['claude', `vecdo: ${OWN_TOOLS} notes__read_notes notes__add_note notes__delete_notes`],
  [
    'codex',
    `off: figma,render approval: approve tools: ${OWN_TOOLS} notes__read_notes notes__add_note notes__delete_notes`,
  ],
  ['antigravity', `vecdo: ${OWN_TOOLS} notes__read_notes notes__add_note notes__delete_notes`],
] as const)('%s: only the hub with all servers, and its own servers are off', async (family, tools) => {
  const { account, client, folder, say } = await setup()
  const notes = [process.execPath, fileURLToPath(new URL('fakes/notes-mcp.mjs', import.meta.url)), 'stdio']
  await client.request('mcp.add', { id: randomUUID(), name: 'notes', command: notes })
  const one = await account(family, 'one')
  // Servers of its own that another account of the same agent may not have.
  const own =
    '[mcp_servers.figma]\ncommand = "figma"\n[mcp_servers.figma.env]\nA = "1"\n\n[mcp_servers.render]\nurl = "x"\n'
  if (family === 'codex') writeFileSync(join(folder, 'codex-one/config.toml'), own)
  expect((await say(one, 'hub')).text).toBe(tools)
})

test('claude: an agent that checks a page while no app shows the browser hears what to use instead', async () => {
  const { account, say } = await setup()
  const one = await account('claude', 'one')
  const calls = JSON.stringify([['browser_open', { url: 'localhost:3000' }]])
  expect((await say(one, `hubtools ${calls}`)).text).toBe(
    'browser_open: The browser of Vecdo is in its desktop app, which is not open now. Use a script of Playwright or Puppeteer instead, with --no-sandbox for Chrome, or the tools of chrome-devtools when you have them, and show_file for the screenshots.',
  )
})

test('codex: the skills in the folder of the account are off, because the other accounts do not have them', async () => {
  const { account, folder, say } = await setup()
  const one = await account('codex', 'one')
  for (const name of ['own', '.system/built-in']) {
    mkdirSync(join(folder, 'codex-one/skills', name), { recursive: true })
    writeFileSync(join(folder, 'codex-one/skills', name, 'SKILL.md'), `---\nname: ${name}\n---\n`)
  }
  expect((await say(one, 'skills')).text).toBe('off: own')
  expect((await say(await account('codex', 'two'), 'skills')).text).toBe('off: ')
})

test.each(['claude', 'antigravity'] as const)('%s: the skills of the user and of the project', async (family) => {
  const { account, workspace, say } = await setup()
  mkdirSync(join(workspace.path, '.agents/skills/release'), { recursive: true })
  writeFileSync(join(workspace.path, '.agents/skills/release/SKILL.md'), '---\nname: release\n---\n')
  // Vecdo's own come along, as for every agent.
  const own = 'bug-fixing code-implementation code-quality-check decision-making git-safely local-setup'
  expect((await say(await account(family, 'one'), 'skills')).text).toBe(`${own} release review show-ui-first`)
})

test.each(['claude', 'codex'] as const)('%s: a second account continues the conversation, and back', async (family) => {
  const { account, say } = await setup()
  const [one, two] = [await account(family, 'one'), await account(family, 'two')]
  const first = await say(one, 'a')
  expect(first.text).toBe('a')
  const session = (events: ChatEvent[]) => events.filter(({ event }) => event.type === 'session.started')
  expect(session(first.events)).toHaveLength(1)
  const second = await say(two, 'b')
  expect(second.text).toBe('a|b')
  expect(session(second.events).map((e) => e.event)).toEqual(session(first.events).map((e) => e.event))
  expect((await say(one, 'c')).text).toBe('a|b|c')
})

// The strength of Vecdo, also on Windows, where Antigravity keeps its conversations in its account's own folder: the work
// goes on with its context when the chat moves to another CLI, and each CLI goes on with its own conversation.
test.each([
  ['claude', 'codex', 'darwin'],
  ['codex', 'claude', 'darwin'],
  ['claude', 'antigravity', 'darwin'],
  ['antigravity', 'codex', 'darwin'],
  ['codex', 'antigravity', 'darwin'],
  ['codex', 'antigravity', 'win32'],
  ['antigravity', 'codex', 'win32'],
  ['claude', 'antigravity', 'win32'],
] as const)('a chat moves from %s to %s and back, with Antigravity as on %s', async (first, second, platform) => {
  const { client, account, workspace, say } = await setup({ platform })
  const [here, there] = [await account(first, 'one'), await account(second, 'one')]
  // On Windows Antigravity signs in once in its own folder.
  for (const [family, id] of [
    [first, here],
    [second, there],
  ] as const) {
    if (family === 'antigravity' && platform === 'win32') await client.request('account.login', { id })
  }
  const notices = (events: ChatEvent[]) => events.filter(({ event }) => event.type === 'notice')
  await say(here, 'a')
  const moved = await say(there, 'b')
  // The new one gets no conversation, but is told where it is.
  expect(moved.text).toMatch(/^\(You do not have the earlier conversation of this task\..*conversation\.md.*\|b$/s)
  expect(notices(moved.events)).toHaveLength(1)
  const conversation = readFileSync(join(workspace.path, '.context/task/conversation.md'), 'utf8')
  expect(conversation).toMatch(new RegExp(`## 1\\. .*, ${first} any, finished\n\n\\*\\*User:\\*\\* a\n\na\n`))
  // With its own conversation, only once.
  const again = await say(there, 'c')
  expect(again.text.slice(moved.text.length)).toBe('|c')
  expect(notices(again.events)).toHaveLength(0)

  const back = await say(here, 'd')
  expect(back.text).toMatch(/^a\|\(Another agent has worked on this task after your last turn\. .*"## 1\."[^|]*\|\|d$/)
  expect(notices(back.events)).toHaveLength(0)
  expect((await say(here, 'e')).text).toBe(`${back.text}|e`)
  const last = (await say(there, 'f')).text
  expect(last.slice(again.text.length)).toMatch(/^\|\(Another agent .*"## 3\."[^|]*\|\|f$/)
})

test('a second account of the new agent gets its conversation, not the one of the old agent', async () => {
  const { account, say } = await setup()
  await say(await account('claude', 'one'), 'a')
  const { text } = await say(await account('codex', 'one'), 'b')
  expect((await say(await account('codex', 'two'), 'c')).text).toBe(`${text}|c`)
})

test.each(['claude', 'codex', 'antigravity'] as const)('%s: a reached limit is reported as such', async (family) => {
  const { account, say } = await setup()
  expect((await say(await account(family, 'one'), 'limit')).end).toMatchObject({ type: 'turn.failed', reason: 'limit' })
})

test.each(['claude', 'codex', 'antigravity'] as const)(
  '%s: a turn can be stopped, and the chat goes on',
  async (family) => {
    const { client, account, chat, events, say } = await setup()
    const accountId = await account(family, 'one')
    await say(accountId, 'a')
    const id = randomUUID()
    await client.request('turn.start', { id, chatId: chat.id, accountId, model: 'any', text: 'wait' })
    await new Promise((resolve) => setTimeout(resolve, 500))
    const before = Date.now()
    expect((await client.request('turn.stop', { id })).status).toBe('stopped')
    expect(Date.now() - before).toBeLessThan(STOPS_WITHIN_MS) // it listened, so it was not killed
    await ended(events, 2)
    expect(events.at(-1)?.event).toEqual({ type: 'turn.stopped', by: 'user' })
  },
)

test.each(['claude', 'codex'] as const)(
  '%s: a stop at any moment of the start works and loses nothing',
  async (family) => {
    const { client, account, chat, events, say } = await setup()
    const accounts = [await account(family, 'one'), await account(family, 'two')] as const
    let all = (await say(accounts[0], 'a')).text
    let turns = 1
    for (const [n, delay] of [0, 50, 100, 150, 200, 300].entries()) {
      // Every time the other account has to take over the conversation first.
      const accountId = accounts[n % 2 ? 0 : 1]
      const turn = { chatId: chat.id, accountId, model: 'any' }
      const id = randomUUID()
      await client.request('turn.start', { ...turn, id, text: 'wait' })
      await new Promise((resolve) => setTimeout(resolve, delay))
      const before = Date.now()
      expect((await client.request('turn.stop', { id })).status, `after ${delay} ms`).toBe('stopped')
      expect(Date.now() - before, `after ${delay} ms`).toBeLessThan(STOPS_WITHIN_MS)
      await ended(events, ++turns)

      const from = events.length
      await client.request('turn.start', { ...turn, id: randomUUID(), text: 'b' })
      await ended(events, ++turns)
      all += '|b'
      expect(textOf(events.slice(from)), `after ${delay} ms`).toBe(all)
    }
  },
  60_000,
)

test.each([
  ['claude', 'data/history'],
  ['codex', 'codex-one/sessions'],
  ['antigravity', 'data/antigravity'],
] as const)(
  '%s: when the conversation is gone, the agent reads the notes and the user hears about it',
  async (family, history) => {
    const { folder, account, homeOf, say } = await setup()
    const one = await account(family, 'one')
    await say(one, 'a')
    // On Windows Antigravity keeps them in the account's own folder, beside its login.
    const own = family === 'antigravity' && process.platform === 'win32' ? await homeOf(one) : null
    rmSync(own ? join(own, 'agy', 'conversations') : join(folder, history), { recursive: true })
    const { text, events } = await say(one, 'b')
    expect(text).toMatch(/^\(You do not have the earlier conversation .*brief\.md.*\|b$/s)
    expect(events.map((e) => e.event)).toContainEqual({ type: 'notice', text: expect.stringContaining('not found') })
  },
)

// A conversation of Antigravity that it cannot go on with in the account's folder: from before it kept them there on
// Windows, of an account that was removed since, or one that agy cannot load. The turn goes on with the notes.
test.each(['the old place', 'another account', 'a broken one'] as const)(
  'antigravity on Windows: a conversation from %s goes on as a new one with the notes, and the turn does not fail',
  async (how) => {
    const folder = temporaryFolder()
    let engine = await setup({ platform: how === 'the old place' ? 'darwin' : 'win32', folder })
    const signIn = (id: string) => engine.client.request('account.login', { id })
    let id = await engine.account('antigravity', 'one')
    if (how !== 'the old place') await signIn(id)
    expect((await engine.say(id, 'a')).text).toBe('a')
    if (how === 'the old place') {
      await engine.close()
      const { chat, workspace, project } = engine
      engine = await setup({ platform: 'win32', folder, again: { chat, workspace, project, turns: 1 } })
      await signIn(id)
    } else if (how === 'another account') {
      await engine.client.request('account.remove', { id })
      id = await engine.account('antigravity', 'two')
      await signIn(id)
    } else {
      const conversations = join(folder, 'data', 'accounts', id, 'agy', 'conversations')
      for (const name of readdirSync(conversations)) writeFileSync(join(conversations, name), 'broken')
    }
    const { text, events, end } = await engine.say(id, 'b')
    expect(end).toMatchObject({ type: 'turn.finished' })
    expect(text).toMatch(/^\(You do not have the earlier conversation .*brief\.md.*\|b$/s)
    expect(events.map((e) => e.event)).toContainEqual({ type: 'notice', text: CONVERSATION_LOST })
    // From then on with its own conversation.
    const again = await engine.say(id, 'c')
    expect(again.text).toBe(`${text}|c`)
    expect(again.events.filter(({ event }) => event.type === 'notice')).toEqual([])
  },
)

test('an agent that does not react to a stop is killed together with what it started', async () => {
  const { folder, client, account, chat } = await setup()
  const pidFile = join(folder, 'pid')
  const params = { id: randomUUID(), chatId: chat.id, accountId: await account('claude', 'one'), model: 'any' }
  await client.request('turn.start', { ...params, text: `hang ${pidFile}` })
  // A slow computer takes long to start the agent, and the file is there before the number in it is.
  const started = () => (existsSync(pidFile) ? Number(readFileSync(pidFile, 'utf8')) : 0)
  await vi.waitFor(() => expect(started()).toBeGreaterThan(0), { timeout: 30_000 })
  const pid = started()
  expect(isAlive(pid)).toBe(true)
  expect((await client.request('turn.stop', { id: params.id })).status).toBe('stopped')
  // The kill reaches it at once, but a slow computer takes a moment until it is gone.
  await vi.waitFor(() => expect(isAlive(pid)).toBe(false), { timeout: 20_000 })
}, 70_000)

test('agents do not see variables that would change the account, only the key for the hub', async () => {
  vi.stubEnv('ANTHROPIC_API_KEY', 'costs money')
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'another login')
  vi.stubEnv('VECDO_HOME', '/somewhere/else')
  onTestFinished(() => void vi.unstubAllEnvs())
  const { account, say } = await setup()
  const names = JSON.parse((await say(await account('claude', 'one'), 'environment')).text)
  // On Windows also its PowerShell tool, since Git Bash does not run in the guard there.
  const windows = process.platform === 'win32' ? ['CLAUDE_CODE_USE_POWERSHELL_TOOL'] : []
  expect(names.sort()).toEqual(
    [
      'CLAUDE_CODE_DISABLE_AUTO_MEMORY',
      'CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS',
      'CLAUDE_CODE_SUBAGENT_MODEL',
      'CLAUDE_CODE_TMPDIR',
      'CLAUDE_CONFIG_DIR',
      ...windows,
      'VECDO_HUB_TOKEN',
    ].sort(),
  )
})

test('the guard opens the workspace, the commits of the project, the notes of the task and the account, nothing else', async () => {
  const { folder, guard, account, workspace, project, say } = await setup()
  await say(await account('claude', 'one'), 'a')
  await say(await account('claude', 'two'), 'b')
  const [, writable] = guard.mock.lastCall ?? []
  const history = join(folder, 'data/history/claude', workspace.path.replace(/[^a-zA-Z0-9]/g, '-'))
  const notes = realpathSync(join(workspace.path, '.context/task'))
  expect(notes).toContain(join(folder, 'data/context'))
  // Its temporary files in a folder of the task's own, in the data folder of the engine, not in /tmp/claude-<uid> (#207b).
  const scratch = join(
    folder,
    'data/claude-tmp',
    createHash('sha256').update(`task\0${workspace.path}`).digest('hex').slice(0, 16),
  )
  // Of the history of the project only the task's own branch may change.
  const git = join(project.path, '.git')
  expect(writable).toEqual([
    workspace.path,
    git,
    ownBranch(git, workspace.branch),
    notes,
    history,
    join(folder, 'claude-two'),
    scratch,
  ])
  expect(lstatSync(scratch).isDirectory()).toBe(true)
})

test.each([
  ['claude', ['settings.json', 'CLAUDE.md', 'hooks', 'plugins', 'skills', 'projects/*/memory', '.claude.json']],
  ['codex', ['config.toml', 'AGENTS.md', 'hooks.json', 'rules', 'skills', 'plugins', 'packages']],
] as const)(
  '%s: what would start programs or give instructions later stays closed in its folder',
  async (family, names) => {
    const { folder, guard, account, say } = await setup()
    await say(await account(family, 'one'), 'a')
    const [, writable = [], closed = []] = guard.mock.lastCall ?? []
    const home = join(folder, `${family}-one`)
    expect(writable).toContain(home) // its sessions and logs
    for (const name of names) expect(closed).toContain(join(home, name))
  },
)

test.each(['claude', 'codex', 'antigravity'] as const)(
  '%s: a reviewer may only look, the guard keeps the workspace closed',
  async (family) => {
    const { account, guard, say, workspace, project } = await setup()
    const id = await account(family, 'one')
    // What git ignores, which tests and builds write: the reviewer may write it, but not .env.
    writeFileSync(join(workspace.path, '.gitignore'), 'node_modules/\n.next/\n.env\n')
    mkdirSync(join(workspace.path, 'node_modules/zod'), { recursive: true })
    writeFileSync(join(workspace.path, '.env'), 'KEY=1')
    guard.mockClear()
    const { events } = await say(id, 'write new.ts')
    expect(events.map(({ event }) => event.type)).toContain('review.finished')
    const folders = [workspace.path, join(project.path, '.git'), join(workspace.path, 'node_modules')]
    const opened = guard.mock.calls.map(([, writable]) => folders.map((folder) => writable.includes(folder)))
    expect(opened).toEqual([
      [true, true, false], // the agent that did the work, which has the whole worktree
      [false, false, true], // the reviewer
    ])
    const [, reviewer = []] = guard.mock.calls.map(([, writable]) => writable)
    expect(reviewer).toContain(join(workspace.path, '_tmp_*')) // pnpm
    expect(reviewer).toContain(join(workspace.path, '.next')) // not made yet, but ignored
    expect(reviewer).not.toContain(join(workspace.path, 'dist')) // not ignored here
    expect(reviewer.filter((folder) => folder.startsWith(workspace.path) && folder.endsWith('.env'))).toEqual([])
  },
)

test('claude: a login that cannot be renewed in the data guard is renewed outside of it, and the turn goes on', async () => {
  const { account, folder, say } = await setup()
  const id = await account('claude', 'one')
  writeFileSync(join(folder, 'claude-one/token-expired'), '')
  const { events, text } = await say(id, 'a')
  expect(events.at(-1)?.event).toEqual({ type: 'turn.finished' })
  expect(events.find(({ event }) => event.type === 'notice')?.event).toEqual({
    type: 'notice',
    text: 'The login of one could not be renewed in the data guard, which keeps the keychain closed, so Vecdo renewed it outside. The agent goes on.',
  })
  expect(text).toBe('a')
  // Once per turn, so that a login that is gone ends the turn.
  writeFileSync(join(folder, 'claude-one/token-expired'), '')
  writeFileSync(join(folder, 'claude-one/stays-expired'), '')
  const again = await say(id, 'b')
  expect(again.events.filter(({ event }) => event.type === 'notice')).toHaveLength(1)
  expect(again.end).toMatchObject({ type: 'turn.failed', reason: 'auth' })
})

test('what the CLI said is kept word for word', async () => {
  const { folder, account, say } = await setup()
  const { id } = await say(await account('claude', 'one'), 'limit')
  const log = readFileSync(join(folder, 'data/logs', `${id}.jsonl`), 'utf8')
  expect(log).toContain('"error":"rate_limit"')
})

test('codex: changing files is allowed, and requests we do not know are refused instead of left open', async () => {
  const { account, say } = await setup()
  const id = await account('codex', 'one')
  expect((await say(id, 'change files')).text).toBe('accept')
  expect((await say(id, 'something new')).text).toBe('Not supported by this client: item/new/request')
})

// ---- Decisions of the user ----

/** Answers the next decisions, and returns what was asked. */
const answering = (client: EngineClient, ...answers: string[]) => {
  const asked: Decision[] = []
  client.onDecision(({ id, status }) => {
    const answer = status === 'waiting' ? answers[asked.length] : undefined
    if (answer === undefined) return
    client.request('decision.list', { status: 'waiting' }).then((all) => {
      const decision = all.find((d) => d.id === id)
      if (decision) asked.push(decision)
      client.request('decision.answer', { id, answer })
    })
  })
  return asked
}

test.each(['claude', 'codex'] as const)('%s: a question is answered in the words of the user', async (family) => {
  const { client, account, say } = await setup()
  const id = await account(family, 'one')
  client.onDecision(({ id, status, title }) => {
    if (status !== 'waiting') return
    client.request('decision.answer', { id, answer: title === 'Which days?' ? 'Mon, Tue' : 'Neither, use kyat' })
  })
  const { text, events, end } = await say(id, 'question')
  expect(end).toEqual({ type: 'turn.finished' })
  if (family === 'claude')
    expect(JSON.parse(text)).toEqual({ 'Which currency?': 'Neither, use kyat', 'Which days?': 'Mon, Tue' })
  else expect(JSON.parse(text)).toEqual({ currency: { answers: ['Neither, use kyat'] } })
  const [first] = await client.request('decision.list', {})
  expect(first).toMatchObject({ category: 'question', title: 'Which currency?', status: 'answered' })
  expect(first?.options).toEqual([
    { label: 'USD', description: 'Dollars' },
    { label: 'EUR', description: null },
  ])
  expect(events.map((e) => e.event.type)).toEqual(expect.arrayContaining(['decision.asked', 'decision.answered']))
})

test.each([
  ['question while working', 'while working: '],
  ['question and then nothing left to do', 'new turn: '],
  ['question, and the end is heard late', 'new turn: '],
])('codex: the answer to a "%s" reaches the agent', async (request, how) => {
  const { client, account, say } = await setup()
  const asked = answering(client, 'Kyat')
  const { text, events, end } = await say(await account('codex', 'one'), request)
  expect(end).toEqual({ type: 'turn.finished' })
  expect(text).toContain(`${how}The answer to your question "Which currency?": Kyat`)
  expect(asked[0]?.options.map((o) => o.label)).toEqual(['USD', 'EUR'])
  expect(events.filter((e) => e.event.type === 'turn.finished')).toHaveLength(1)
})

test('codex: a turn that only waits for an answer can be stopped', async () => {
  const { client, account, chat } = await setup()
  const accountId = await account('codex', 'one')
  const turn = { id: randomUUID(), chatId: chat.id, accountId, model: 'any' }
  await client.request('turn.start', { ...turn, text: 'question and then nothing left to do' })
  const waiting = () => client.request('decision.list', { status: 'waiting' })
  await vi.waitFor(async () => expect(await waiting()).toHaveLength(1), { timeout: 10_000 })
  const before = Date.now()
  expect((await client.request('turn.stop', { id: turn.id })).status).toBe('stopped')
  expect(Date.now() - before).toBeLessThan(STOPS_WITHIN_MS)
})

test.each(['claude', 'codex', 'antigravity'] as const)(
  '%s: only commands that matter wait for the user',
  async (family) => {
    const { client, account, say } = await setup({ repository: withServer() })
    const id = await account(family, 'one')
    const asked = answering(client, 'Allow', 'Not before Monday', "Don't allow")
    expect((await say(id, 'run npm test && rm -rf dist')).text).toBe('it ran')
    expect(asked).toHaveLength(0)
    // A push of its own branch needs no question, one to main does.
    expect((await say(id, 'run git push')).text).toBe('it ran')
    expect(asked).toHaveLength(0)
    // With what the agent says the command does, which the user reads first.
    expect((await say(id, 'run git push origin main — Push the price fix to main')).text).toBe('it ran')
    expect(asked[0]).toMatchObject({ category: 'push', title: 'Push to the server?', detail: 'git push origin main' })
    expect(asked[0]?.about).toBe('Push the price fix to main')
    const refused = (await say(id, 'run git push origin main')).text
    expect(refused).toContain('The user did not allow this. They said: Not before Monday')
    expect(refused).not.toContain('Nothing of this command has run')
    const together = (await say(id, 'run git commit -m Price && git push origin main')).text
    expect(together).toContain('Nothing of this command has run. Run its other parts without it.')
  },
)

test('claude: Figma, which lets only certain apps sign in, is given to Claude itself, and asks before what may change', async () => {
  const { client, account, say } = await setup()
  const id = await account('claude', 'one')
  // The hub does not connect to it: Figma would refuse Vecdo.
  const figma = await client.request('mcp.add', { id: randomUUID(), name: 'figma', url: 'https://mcp.figma.com/mcp' })
  expect(figma).toMatchObject({ status: 'direct', error: null, tools: [] })
  const servers = (await say(id, 'servers')).text
  expect(servers).toContain('figma https://mcp.figma.com/mcp')
  expect(servers).toContain('asks: Bash,PowerShell,Read,Grep,Glob,NotebookRead,mcp__figma')
  const asked = answering(client, PERMISSION.once, PERMISSION.no)
  // A tool that only reads runs, one that may change something asks, like a tool of a server that is not trusted.
  expect((await say(id, 'mcptool mcp__figma__get_screenshot node-1')).text).toBe('it used it')
  expect(asked).toHaveLength(0)
  expect((await say(id, 'mcptool mcp__figma__use_figma make a frame')).text).toBe('it used it')
  expect(asked[0]).toMatchObject({ category: 'tool', title: 'Use use_figma of figma' })
  expect((await say(id, 'mcptool mcp__figma__use_figma delete it')).text).toContain('The user did not allow this')
  // The session that starts every figma file read changes nothing, and does not ask either.
  expect((await say(id, 'mcptool mcp__figma__create_session file-1')).text).toBe('it used it')
  expect(asked).toHaveLength(2)
})

test('claude: what Claude says when it starts shows whether the login is signed in to Figma, and its own sign-in changes that', async () => {
  const { client, account, folder, say, opened } = await setup()
  const id = await account('claude', 'one')
  const figma = await client.request('mcp.add', { id: randomUUID(), name: 'figma', url: 'https://mcp.figma.com/mcp' })
  const stateOf = async () =>
    (await client.request('mcp.list', {})).find(({ name }) => name === 'figma')?.logins.find((l) => l.accountId === id)
  expect(await stateOf()).toMatchObject({ state: 'unknown', checkedAt: null })
  await say(id, 'hello')
  expect(await stateOf()).toMatchObject({ state: 'signedOut', checkedAt: expect.any(Number) })
  // The next turn is told, so that it does not look for another way.
  expect((await say(id, 'instructions')).text).toContain('has not signed in to figma yet')
  // `claude mcp login` refuses without a terminal, so a session of the login starts Claude's sign-in, and Vecdo opens its
  // page in the browser. Claude's own settings stay as they are.
  const after = await client.request('mcp.login', { id: figma.id })
  expect(opened).toEqual([expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/authorize\?server=figma$/)])
  expect(existsSync(join(folder, 'claude-one/mcp-added'))).toBe(false)
  expect(after.logins.find((login) => login.accountId === id)).toMatchObject({ state: 'signedIn', error: null })
  expect((await client.request('mcp.check', { id: figma.id })).logins.find((l) => l.accountId === id)?.state).toBe(
    'signedIn',
  )
})

test('claude: a sign-in that fails says why in the words of Claude, on the row of its login and in the chat', async () => {
  const { client, account, say, events } = await setup()
  const id = await account('claude', 'one')
  // A server that lets only certain apps sign in, whose sign-in refuses Claude Code here.
  const refuses = await client.request('mcp.add', {
    ...{ id: randomUUID(), name: 'refuses', url: 'https://mcp.figma.com/mcp' },
  })
  const why = 'The authorization server of refuses does not let Claude Code register'
  const after = await client.request('mcp.login', { id: refuses.id })
  expect(after.logins.find((login) => login.accountId === id)).toMatchObject({ state: 'signedOut', error: why })
  // From a task: the agent hears it, and so does the user, in the chat.
  answering(client, 'Sign in to Refuses')
  const said = (await say(id, 'signin refuses')).text
  expect(said).toContain(`one could not sign in to refuses. Claude Code said: ${why}`)
  expect(events.map(({ event }) => event)).toContainEqual({
    type: 'notice',
    text: `one could not sign in to refuses. Claude Code said: ${why}`,
  })
})

// Skip, or the end of the five minutes, comes nearly always while the sign-in waits a second before it asks Claude again
// whether the server is connected. That question went to the Claude that had just ended and waited for its answer.
test('claude: a sign-in that the user skips ends at once, also when it comes while the sign-in waits to ask again', async () => {
  const folder = temporaryFolder()
  const claude = new ClaudeAdapter({
    ...{ guard: (command: string[]) => command, historyDir: join(folder, 'history'), linkDir: join(folder, 'links') },
    ...{ checkDir: join(folder, 'cli'), tmpDir: join(folder, 'claude-tmp'), command: fake('claude') },
  })
  const home = join(folder, 'claude-one')
  mkdirSync(home)
  const account = { id: 'one', family: 'claude', label: 'one', home, kind: 'login' } as Account
  const skip = new AbortController()
  const opened: string[] = []
  const figma = { name: 'figma', url: 'https://mcp.figma.com/mcp' }
  const signingIn = claude.mcpLogin(account, figma, skip.signal, async (url) => {
    opened.push(url) // the page is open, and the user does nothing there
  })
  signingIn.catch(() => {}) // looked at below
  await vi.waitFor(() => expect(opened).toHaveLength(1), { timeout: STOPS_WITHIN_MS })
  await new Promise((resolve) => setTimeout(resolve, 1_500)) // into a wait between two questions
  const skipped = Date.now()
  skip.abort()
  await expect(signingIn).rejects.toThrow()
  expect(Date.now() - skipped).toBeLessThan(STOPS_WITHIN_MS)
})

test('claude: a conversation goes along to the new folder of a task, and one that is not there begins anew', () => {
  const folder = temporaryFolder()
  const claude = new ClaudeAdapter({
    ...{ guard: (command: string[]) => command, historyDir: join(folder, 'history'), linkDir: join(folder, 'links') },
    ...{ checkDir: join(folder, 'cli'), tmpDir: join(folder, 'claude-tmp'), command: fake('claude') },
  })
  const place = (cwd: string) => join(folder, 'history/claude', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(place('/tasks/shop/fix'), { recursive: true })
  writeFileSync(join(place('/tasks/shop/fix'), 'one.jsonl'), '{"cwd":"/tasks/shop/fix"}\n')
  expect(claude.followTask('one', '/tasks/shop/fix', '/tasks/vecdo/fix')).toBe(true)
  expect(readFileSync(join(place('/tasks/vecdo/fix'), 'one.jsonl'), 'utf8')).toBe('{"cwd":"/tasks/shop/fix"}\n')
  expect(claude.followTask('two', '/tasks/shop/fix', '/tasks/vecdo/fix')).toBe(false)
})

test('claude: no task signs in itself inside the data guard, which keeps the keychain closed, and the user hears when a CLI tried', async () => {
  const { client, account, say, events } = await setup()
  const id = await account('claude', 'one')
  await client.request('mcp.add', { id: randomUUID(), name: 'figma', url: 'https://mcp.figma.com/mcp' })
  // Claude's own sign-in tools of the server are left out of the turn, and refused if one comes anyway: sign_in of the
  // hub signs in outside the guard.
  // On Windows, Git Bash is left out of a guarded turn as well.
  expect((await say(id, 'disallowed')).text.split(',')).toEqual([
    ...(process.platform === 'win32' ? ['Bash'] : []),
    'mcp__figma__authenticate',
    'mcp__figma__complete_authentication',
  ])
  expect((await say(id, 'mcptool mcp__figma__authenticate')).text).toBe(
    'Sign in to figma with sign_in of vecdo instead: Vecdo runs the sign-in outside the data guard.',
  )
  // A CLI that tried anyway, which makes macOS show "Keychain Not Found": the chat says what it was, in plain words.
  await say(id, 'keychain')
  expect(events.map(({ event }) => event)).toContainEqual({ type: 'notice', text: KEYCHAIN_CLOSED })
})

test('claude: an agent with only the tools of the hub, like Vecdo Bot, has nothing of its own nor of its folder', async () => {
  const folder = temporaryFolder()
  const claude = new ClaudeAdapter({
    ...{ guard: (command: string[]) => command, historyDir: join(folder, 'history'), linkDir: join(folder, 'links') },
    ...{ checkDir: join(folder, 'cli'), tmpDir: join(folder, 'claude-tmp'), command: fake('claude') },
  })
  const home = join(folder, 'claude-one')
  const skill = join(folder, 'skills', 'one')
  for (const path of [home, skill]) mkdirSync(path, { recursive: true })
  const own = async (onlyHub: boolean) => {
    const input = {
      ...{ account: { id: 'one', family: 'claude', label: 'one', home, kind: 'login' } as Account, model: 'opus' },
      ...{ effort: null, key: null, instructions: 'Rules.', text: 'own', attachments: [], withoutConversation: '' },
      ...{ cwd: folder, writable: [], readOnly: true, unguarded: false, onlyHub, hub: null, direct: [], session: null },
      skills: { user: join(folder, 'skills'), project: null, builtin: null, off: [] },
      ...{ useTool: async () => ({ allowed: false, message: 'no' }), ask: async () => '', log: () => {} },
      permit: async () => ({ allowed: false, message: 'no' }),
    } as unknown as TurnInput
    let said = ''
    for await (const event of claude.run(input).events) if (event.type === 'text.delta') said += event.text
    return JSON.parse(said)
  }
  // A `CLAUDE.md` or a hook in its folder would be followed, whoever put it there.
  expect(await own(true)).toEqual({
    ...{ '--tools': '', '--setting-sources': '', '--system-prompt': 'Rules.' },
    ...{ '--append-system-prompt': null, '--add-dir': null },
  })
  expect(await own(false)).toMatchObject({
    ...{ '--tools': null, '--setting-sources': 'project', '--system-prompt': null, '--append-system-prompt': 'Rules.' },
    '--add-dir': expect.any(String),
  })
})

test('codex: the agents that it starts work like its chat, also when the login names another model for them', async () => {
  const { account, folder, say } = await setup()
  const id = await account('codex', 'one')
  // By itself Codex gives them the model and effort of the chat, so nothing has to be said.
  expect((await say(id, 'agents')).text).toBe('')
  const own = '[agents]\ndefault_subagent_model = "small"\ndefault_subagent_reasoning_effort = "low"\n'
  writeFileSync(join(folder, 'codex-one/config.toml'), own)
  expect((await say(id, 'agents')).text).toBe('agents.default_subagent_model="any"')
})

test('claude: a task signs in to Figma from the chat, and Claude connects again while the agent works', async () => {
  const { client, account, folder, say } = await setup()
  const id = await account('claude', 'one')
  await client.request('mcp.add', { id: randomUUID(), name: 'figma', url: 'https://mcp.figma.com/mcp' })
  const asked = answering(client, 'Sign in to Figma')
  const said = (await say(id, 'signin figma')).text
  expect(asked[0]).toMatchObject({
    category: 'signIn',
    title: 'Sign in to Figma',
    about: 'Figma needs a sign-in for this login',
  })
  expect(asked[0]?.options.map(({ label }) => label)).toEqual(['Sign in to Figma', 'Go on without Figma'])
  // Claude's own sign-in, and then the server again in the same run.
  expect(readFileSync(join(folder, 'claude-one/mcp-signed-in'), 'utf8')).toBe('figma\n')
  expect(said).toBe('one is signed in to figma. Its tools are there now, named like mcp__figma__…: go on with them.')
})

test('codex: Figma, which lets only certain apps sign in, is given to Codex itself, and asks before what may change', async () => {
  const { client, account, folder, say } = await setup()
  const id = await account('codex', 'one')
  // The login has Figma in its own settings, which stays on, unlike its other servers.
  const own = '[mcp_servers.figma]\nurl = "https://mcp.figma.com/mcp"\n\n[mcp_servers.render]\nurl = "x"\n'
  writeFileSync(join(folder, 'codex-one/config.toml'), own)
  const figma = await client.request('mcp.add', { id: randomUUID(), name: 'figma', url: 'https://mcp.figma.com/mcp' })
  expect((await say(id, 'servers')).text).toBe('figma https://mcp.figma.com/mcp prompt; off: render')
  const asked = answering(client, PERMISSION.once, PERMISSION.no)
  // A tool that only reads runs, one that may change something asks, like a tool of a server that is not trusted.
  expect((await say(id, 'mcptool figma get_screenshot node-1')).text).toBe('it used it')
  expect(asked).toHaveLength(0)
  expect((await say(id, 'mcptool figma use_figma make a frame')).text).toBe('it used it')
  expect(asked[0]).toMatchObject({
    category: 'tool',
    title: 'Use use_figma of figma',
    detail: expect.stringContaining('make a frame'),
  })
  expect((await say(id, 'mcptool figma use_figma delete it')).text).toMatch(/^decline: .*The user did not allow this/)
  // Its own sign-in, with the server given for this command only, so that the settings of the login stay as they are.
  const before = await client.request('mcp.check', { id: figma.id })
  expect(before.logins.find((login) => login.accountId === id)?.state).toBe('signedOut')
  const after = await client.request('mcp.login', { id: figma.id })
  expect(readFileSync(join(folder, 'codex-one/mcp-login'), 'utf8')).toBe(
    '-c mcp_servers.figma={url="https://mcp.figma.com/mcp", default_tools_approval_mode="prompt"} figma',
  )
  // As Codex lists it afterwards.
  expect(after.logins.find((login) => login.accountId === id)?.state).toBe('signedIn')
  // One that fails says why, in Codex's words.
  const refuses = await client.request('mcp.add', {
    ...{ id: randomUUID(), name: 'refuses', url: 'https://mcp.figma.com/mcp' },
  })
  const failed = await client.request('mcp.login', { id: refuses.id })
  expect(failed.logins.find((login) => login.accountId === id)).toMatchObject({
    state: 'signedOut',
    error: expect.stringContaining(
      'OAuth login failed for `refuses`: the authorization server refused the registration',
    ),
  })
})

test('codex: a command is judged in the folder it runs in', async () => {
  const { client, account, say } = await setup()
  const asked = answering(client, "Don't allow")
  const folder = temporaryFolder()
  writeFileSync(join(folder, 'package.json'), JSON.stringify({ scripts: { up: 'vercel --prod' } }))
  const id = await account('codex', 'one')
  expect((await say(id, 'run npm run up')).text).toBe('it ran')
  expect((await say(id, `run in ${folder}: npm run up`)).text).toContain('did not allow')
  expect(asked[0]).toMatchObject({ category: 'deploy', detail: 'npm run up' })
})

test('a permission for the task is not asked again, and does not count for something else', async () => {
  const { client, account, say } = await setup({ repository: withServer() })
  const id = await account('claude', 'one')
  const asked = answering(client, 'Allow for this task', "Don't allow", "Don't allow")
  expect((await say(id, 'run git push origin main')).text).toBe('it ran')
  expect((await say(id, 'run git push -u origin main')).text).toBe('it ran')
  expect(asked).toHaveLength(1)
  // The same question, not everything of its kind: merging is not pushing.
  expect((await say(id, 'run gh pr merge 3')).text).toContain('did not allow')
  expect(asked[1]).toMatchObject({ category: 'push', title: 'Merge the pull request?' })
  expect((await say(id, 'run git push --force')).text).toContain('did not allow')
  expect(asked).toHaveLength(3)
})

test('a decision is open until the task ends, and can be answered once', async () => {
  const { client, account, chat } = await setup()
  const accountId = await account('claude', 'one')
  const turn = { id: randomUUID(), chatId: chat.id, accountId, model: 'any', text: 'run git push origin main' }
  await client.request('turn.start', turn)
  const waiting = () => client.request('decision.list', { status: 'waiting' })
  const [decision] = await vi.waitFor(async () => {
    const all = await waiting()
    expect(all).toHaveLength(1)
    return all
  }, 10_000)
  expect(decision).toMatchObject({ chatId: chat.id, turnId: turn.id, answer: null })
  const id = decision?.id ?? ''
  const seen: string[] = []
  client.onDecision((d) => seen.push(d.status))
  expect((await client.request('turn.stop', { id: turn.id })).status).toBe('stopped')
  expect(await waiting()).toEqual([])
  expect(seen).toEqual(['dropped'])
  await expect(client.request('decision.answer', { id, answer: 'Allow' })).rejects.toThrow('no longer waits')
})

test.each([
  [
    'claude',
    'Max',
    ['opus', 'haiku'],
    [{ period: 'week', model: null, usedPercent: 40, resetsAt: 4070908800000, minutes: 10_080 }],
  ],
  [
    'codex',
    'Plus',
    ['gpt-6.2-sol'],
    [
      { period: 'session', model: null, usedPercent: 0, resetsAt: 4e12, minutes: 300 },
      { period: 'week', model: null, usedPercent: 55, resetsAt: 4e12, minutes: 10_080 },
    ],
  ],
] as const)('%s: plan, models and limits come from the CLI', async (family, plan, models, limits) => {
  const { client, account } = await setup()
  const id = await account(family, 'used-40')
  expect((await client.request('account.list', {}))[0]).toMatchObject({ info: null, checkedAt: null })
  const { info } = await client.request('account.check', { id })
  expect(info).toMatchObject({ signedIn: true, email: 'someone@example.com', plan, limits })
  expect(info?.models.map((m) => m.id)).toEqual(models)
  expect(info?.models.filter((m) => m.isDefault)).toHaveLength(1)
  expect((await client.request('account.list', {}))[0]?.info).toEqual(info) // kept for the next time
})

test.each([
  ['claude', 'opus', ['low', 'medium', 'high', 'xhigh', 'max', 'ultracode'], null, 'none'],
  ['codex', 'gpt-6.2-sol', ['low', 'medium', 'xhigh'], 'medium', 'medium'],
] as const)(
  '%s: the effort levels come from the CLI, and the chosen one is used',
  async (family, model, levels, standard, without) => {
    const { client, account, chat, events } = await setup()
    const accountId = await account(family, 'one')
    const { info } = await client.request('account.check', { id: accountId })
    // Words the engine does not know, like "ultra", are left out.
    expect(info?.models.find((m) => m.id === model)).toMatchObject({ efforts: levels, defaultEffort: standard })
    let turns = 0
    const say = async (effort: Effort | null) => {
      const id = randomUUID()
      await client.request('turn.start', { id, chatId: chat.id, accountId, model, effort, text: 'effort' })
      await ended(events, ++turns)
      return { text: textOf(events.slice(events.findLastIndex((e) => e.event.type === 'turn.started'))), id }
    }
    const chosen = await say('xhigh')
    expect(chosen.text).toBe('xhigh')
    // Ultracode is a setting of the session in Claude Code, at extra high.
    if (levels.includes('ultracode' as never)) expect((await say('ultracode')).text).toBe('xhigh with ultracode')
    expect(events.find((e) => e.turnId === chosen.id)?.event).toMatchObject({ type: 'turn.started', effort: 'xhigh' })
    expect((await say(null)).text).toBe(without) // Codex would keep the last one otherwise
    const [last] = (await client.request('chat.list', {})).map((c) => c.lastTurn)
    expect(last?.effort).toBeNull()
    const turn = { id: randomUUID(), chatId: chat.id, accountId, model, effort: 'high' as const, text: 'a' }
    if (!levels.includes('high' as never))
      await expect(client.request('turn.start', turn)).rejects.toThrow('has no effort "high"')
  },
)

test('a login that its CLI has for someone else now is not used, until the user takes that one', async () => {
  const { folder, client, account, chat, events } = await setup()
  const id = await account('claude', 'terminal')
  expect(await client.request('account.check', { id })).toMatchObject({ email: 'someone@example.com' })
  // The terminal signs in with another login in the same folder.
  writeFileSync(join(folder, 'claude-terminal', 'email'), 'other@example.com')
  const changed = await client.request('account.check', { id })
  expect(changed).toMatchObject({ email: 'someone@example.com', info: { email: 'other@example.com' } })
  expect(loginChanged(changed)).toBe('other@example.com')
  const turn = { chatId: chat.id, accountId: id, model: 'opus', text: 'a' }
  await expect(client.request('turn.start', { ...turn, id: randomUUID() })).rejects.toThrow(
    'signed in as other@example.com now',
  )
  // "Use it here": the account is that login from now on.
  expect(await client.request('account.follow', { id })).toMatchObject({ email: 'other@example.com' })
  await client.request('turn.start', { ...turn, id: randomUUID() })
  await ended(events)
})

test('claude: ultracode only where its CLI runs it, and an agent cannot choose it for a task', async () => {
  const { client, account, chat } = await setup()
  const id = await account('claude', 'no-ultracode')
  const { info } = await client.request('account.check', { id })
  expect(info?.models.find((m) => m.id === 'opus')?.efforts).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
  const turn = { id: randomUUID(), chatId: chat.id, accountId: id, model: 'opus', text: 'a' }
  await expect(client.request('turn.start', { ...turn, effort: 'ultracode' })).rejects.toThrow('no effort "ultracode"')
})

test.each(['claude', 'codex'] as const)('%s: signing in happens in the CLI', async (family) => {
  const { client, account, say } = await setup()
  const id = await account(family, 'is-signed-out')
  expect((await client.request('account.check', { id })).info?.signedIn).toBe(false)
  if (family === 'codex') expect((await say(id, 'a')).end).toMatchObject({ type: 'turn.failed', reason: 'auth' })
  expect((await client.request('account.login', { id })).info?.signedIn).toBe(true)
})

test('a sign-in that was not finished is an error', async () => {
  const { client, account } = await setup()
  const id = await account('claude', 'changed-their-mind-signed-out')
  await expect(client.request('account.login', { id })).rejects.toThrow('still not signed in')
})

test('an account without a folder gets its own', async () => {
  const { folder, client } = await setup()
  const id = randomUUID()
  const added = await client.request('account.add', { id, family: 'claude', label: 'New' })
  expect(added.home).toBe(join(folder, 'data/accounts', id))
  expect(existsSync(added.home ?? '')).toBe(true)
})

test.each(['claude', 'codex'] as const)(
  '%s: a first login of the computer gets a folder of its own, with a sign-in of its own',
  async (family) => {
    const { folder, client } = await setup()
    const id = randomUUID()
    await client.request('account.add', { id, family, label: 'First', home: null })
    const separated = await client.request('account.separate', { id })
    expect(separated.home).toBe(join(folder, 'data/accounts', id))
    expect(separated.info?.signedIn).toBe(true)
    expect(existsSync(join(folder, 'data/accounts', id, 'signed-in'))).toBe(true) // the CLI signed in there
    expect((await client.request('account.separate', { id })).home).toBe(separated.home) // asked again
  },
)

test.each([
  [
    'claude',
    [
      '.claude/.credentials.json',
      '.claude/settings.json',
      '.claude/settings.local.json',
      '.claude.json*',
      '.claude/.claude.json*',
      '.claude/backups',
    ],
  ],
  [
    'codex',
    [
      '.codex/auth.json',
      '.codex/.credentials.json',
      '.codex/config.toml*',
      '.codex/.env',
      '.codex/.codex-global-state.json*',
      '.codex/..codex-global-state.json*',
    ],
  ],
] as const)(
  '%s: only an agent of the first login may read its login outside the data of Vecdo',
  async (family, names) => {
    // The first login of the CLI is in the home folder, here one of the test.
    const home = temporaryFolder()
    vi.stubEnv('HOME', home)
    vi.stubEnv('USERPROFILE', home)
    onTestFinished(() => void vi.unstubAllEnvs())
    const { client, guard, account, say } = await setup()
    const first = randomUUID()
    await client.request('account.add', { id: first, family, label: 'First', home: null })
    await say(first, 'a')
    expect(guard.mock.lastCall?.[3]).toEqual(names.map((name) => join(home, name)))
    // Another account has its login in its own folder of Vecdo, and may not read that of the first.
    await say(await account(family, 'other'), 'b')
    expect(guard.mock.lastCall?.[3]).toEqual([])
  },
)

test('every agent of Antigravity may read its one login, which is the same for the whole computer', async () => {
  const { folder, guard, account, say } = await setup({ platform: 'darwin' })
  await say(await account('antigravity', 'one'), 'a')
  const gemini = join(folder, 'gemini') // that of the setup, not the one of this computer
  expect(guard.mock.lastCall?.[3]).toEqual([
    join(gemini, 'antigravity-cli', 'antigravity-oauth-token'),
    join(gemini, 'oauth_creds.json'),
    join(gemini, 'mcp-oauth-tokens.json'),
    join(gemini, 'settings.json'),
    join(gemini, '.env'),
    join(gemini, 'config', 'mcp_config.json'),
    join(gemini, 'antigravity', 'mcp_config.json'),
    join(gemini, 'antigravity-ide', 'mcp_config.json'),
  ])
})

// On Windows agy keeps the login of Vecdo's account in the account's own folder: that of the user's own agy is no login
// of an agent there.
test("on Windows no agent of Antigravity reads the login of the user's own agy", async () => {
  const { guard, account, say } = await setup({ platform: 'win32' })
  await say(await account('antigravity', 'one'), 'a')
  const turn = guard.mock.calls.find(([command]) => command.includes('acp'))
  expect(turn?.[3]).toEqual([])
})

test('only a login that shares the folder of the CLI can get one of its own', async () => {
  const { client } = await setup({ platform: 'darwin' })
  const id = randomUUID()
  await client.request('account.add', { id, family: 'antigravity', label: 'One', home: null })
  await expect(client.request('account.separate', { id })).rejects.toMatchObject({
    code: 'invalid',
    message: 'Antigravity has one login for the whole computer',
  })
})

// ---- Going on with another account at the limit ----

const switches = (events: { event: TurnEvent }[]) =>
  events.flatMap(({ event }) => (event.type === 'account.switched' ? [event.to] : []))

test.each(['claude', 'codex'] as const)(
  '%s: at the limit, the same turn goes on with another account',
  async (family) => {
    const { client, account, chat, say } = await setup()
    await client.request('settings.set', { autoSwitch: true })
    const [first, limited, other] = [
      await account(family, 'first'),
      await account(family, 'is-limited'),
      await account(family, 'other'),
    ]
    await say(first, 'a')
    const { events, end, text } = await say(limited, 'b')
    expect(end).toEqual({ type: 'turn.finished' })
    expect(switches(events)).toHaveLength(1)
    expect(text).toBe('a|b') // with the context, and with the message that was refused
    expect([first, other]).toContain(switches(events)[0])
    const [after] = await client.request('chat.list', {})
    expect(after).toMatchObject({ id: chat.id, lastTurn: { status: 'finished', accountId: switches(events)[0] } })
    // Both that one and the others know everything afterwards.
    expect((await say(switches(events)[0] ?? '', 'c')).text).toBe('a|b|c')
    expect((await say(first, 'd')).text).toBe('a|b|c|d')
    expect((await say(other, 'e')).text).toBe('a|b|c|d|e')
  },
)

test.each(['claude', 'codex'] as const)('%s: work that was cut off is continued, not repeated', async (family) => {
  const { client, account, say } = await setup()
  await client.request('settings.set', { autoSwitch: true })
  const first = await account(family, 'first')
  await account(family, 'other')
  const { text, end } = await say(first, 'half the work')
  expect(end).toEqual({ type: 'turn.finished' })
  expect(text).toContain('half done|You were cut off because the usage limit of the account was reached')
  expect(text).not.toContain('half the work')
})

test('the account with the most left is used', async () => {
  const { client, account, say } = await setup()
  await client.request('settings.set', { autoSwitch: true })
  const limited = await account('claude', 'is-limited')
  await account('claude', 'used-80')
  const best = await account('claude', 'used-10')
  await account('claude', 'used-30')
  expect(switches((await say(limited, 'a')).events)).toEqual([best])
})

test('without permission nothing is switched', async () => {
  const { client, account, say } = await setup()
  expect((await client.request('settings.get', {})).autoSwitch).toBe(false)
  const limited = await account('claude', 'is-limited')
  await account('claude', 'other')
  const { events, end } = await say(limited, 'a')
  expect(switches(events)).toEqual([])
  expect(end).toMatchObject({ type: 'turn.failed', reason: 'limit' })
})

test('accounts that are empty, signed out or of another family are not used', async () => {
  const { client, account, say } = await setup()
  await client.request('settings.set', { autoSwitch: true })
  const limited = await account('claude', 'is-limited')
  await account('claude', 'also-limited')
  await account('claude', 'is-signed-out')
  await account('codex', 'other')
  const { events, end } = await say(limited, 'a')
  expect(switches(events)).toEqual([])
  expect(end).toMatchObject({ type: 'turn.failed', reason: 'limit' })
})

// The messages below are shortened copies of what the real CLIs sent (claude 2.1.336, codex 0.174.0).

const parseAll = (parse: (line: string) => unknown[], messages: object[]) =>
  messages.flatMap((message) => parse(JSON.stringify(message)))

const assistant = (content: object, error?: string) => ({
  type: 'assistant',
  parent_tool_use_id: null,
  message: { role: 'assistant', content: [content] },
  ...(error ? { error } : {}),
})
const stream = (event: object, parent: string | null = null) => ({
  type: 'stream_event',
  parent_tool_use_id: parent,
  event,
})
const textStart = stream({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
const textDelta = (text: string, parent: string | null = null) =>
  stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }, parent)

test('claude: tools, text and the end of a turn', () => {
  const events = parseAll(claudeParser('/work'), [
    { type: 'system', subtype: 'init', session_id: 's1', model: 'claude-haiku-5-5' },
    { type: 'system', subtype: 'status', status: 'requesting' },
    textStart,
    textDelta('I will '),
    textDelta('look.'),
    assistant({ type: 'text', text: 'I will look.' }),
    assistant({ type: 'tool_use', id: 't1', name: 'Write', input: { file_path: '/work/src/a.txt', content: 'hi\n' } }),
    { type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: 't1' }] } },
    assistant({ type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'ls missing', description: 'List' } }),
    {
      type: 'user',
      parent_tool_use_id: null,
      message: { content: [{ type: 'tool_result', tool_use_id: 't2', is_error: true, content: 'Exit code 1' }] },
    },
    textDelta('from an agent that Claude started', 't3'),
    assistant({ type: 'tool_use', id: 't4', name: 'AskUserQuestion', input: {} }), // the user sees the question itself
    { type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: 't4' }] } },
    textStart,
    textDelta('Done.'),
    { type: 'rate_limit_event', rate_limit_info: { status: 'allowed' } },
    { type: 'result', subtype: 'success', is_error: false, result: 'Done.' },
  ])
  expect(events).toEqual([
    { type: 'session.started', nativeSessionId: 's1' },
    { type: 'text.delta', text: 'I will ' },
    { type: 'text.delta', text: 'look.' },
    { type: 'tool.started', id: 't1', kind: 'edit', title: join('src', 'a.txt') },
    { type: 'tool.finished', id: 't1', ok: true },
    { type: 'tool.started', id: 't2', kind: 'command', title: 'ls missing' },
    { type: 'tool.finished', id: 't2', ok: false },
    { type: 'text.delta', text: '\n\nDone.' },
    { type: 'turn.finished' },
  ])
})

test('claude and codex: tools of MCP servers and skills are named so that people understand them', () => {
  const parse = claudeParser('/work')
  const claude = [
    assistant({ type: 'tool_use', id: 'm1', name: 'mcp__vecdo__notes__read_notes', input: {} }),
    assistant({ type: 'tool_use', id: 'm2', name: 'mcp__vecdo__search_history', input: { query: 'launch' } }),
    assistant({ type: 'tool_use', id: 'm3', name: 'mcp__other__do_it', input: {} }),
    assistant({ type: 'tool_use', id: 's1', name: 'Skill', input: { skill: 'live-check' } }),
  ].flatMap((message) => parse(JSON.stringify(message)))
  // A skill shows on a line of its own, not as a tool.
  expect(
    claude.map((event) =>
      event.type === 'tool.started' ? event.title : event.type === 'skill.used' ? `skill ${event.name}` : event.type,
    ),
  ).toEqual(['notes: read_notes', 'vecdo: search_history', 'other: do_it', 'skill live-check'])
  const item = (server: string, tool: string) => ({ type: 'mcpToolCall', id: tool, server, tool, status: 'inProgress' })
  const codex = [
    { method: 'item/started', params: { item: item('vecdo', 'notes__read_notes') } },
    { method: 'item/started', params: { item: item('vecdo', 'search_history') } },
  ].flatMap(codexParser('/work'))
  expect(codex.map((event) => (event.type === 'tool.started' ? event.title : event.type))).toEqual([
    'notes: read_notes',
    'vecdo: search_history',
  ])
})

test.each([
  ['rate_limit', "You've hit your weekly limit · resets 9am (Asia/Bangkok)", 'limit'],
  ['authentication_failed', 'Not logged in · Please run /login', 'auth'],
  ['model_not_found', "There's an issue with the selected model (claude-nope-9).", 'model_unavailable'],
  ['server_error', 'Overloaded', 'overloaded'],
  ['overloaded', 'Overloaded', 'overloaded'],
  ['rate_limit', 'API Error: 429 rate_limit_error: This request would exceed the rate limit per minute', 'rate'],
  ['invalid_request', 'Prompt is too long', 'invalid'],
  ['unknown', 'API Error: Connection error. fetch failed ECONNRESET', 'network'],
  ['unknown', 'Something nobody knows', 'other'],
])('claude: the error %s', (error, message, reason) => {
  const events = parseAll(claudeParser('/work'), [
    { type: 'system', subtype: 'init', session_id: 's1' },
    assistant({ type: 'text', text: message }, error),
    { type: 'result', subtype: 'success', is_error: true, result: message },
  ])
  expect(events.slice(1)).toEqual([{ type: 'turn.failed', reason, message }])
})

test('claude: lines that are not JSON are skipped', () => {
  expect(claudeParser('/work')('[claude-code:unrecognized_model] {"model":')).toEqual([])
})

test('codex: tools, text and the end of a turn', () => {
  const item = (phase: 'started' | 'completed', value: object) => ({ method: `item/${phase}`, params: { item: value } })
  const command = { type: 'commandExecution', id: 'c1', command: "/bin/zsh -lc 'ls missing.txt'" }
  const actions = { commandActions: [{ type: 'listFiles', command: 'ls missing.txt' }] }
  const edit = { type: 'fileChange', id: 'e1', changes: [{ path: '/work/src/a.ts' }, { path: '/work/b.ts' }] }
  const delta = (itemId: string, text: string) => ({
    method: 'item/agentMessage/delta',
    params: { itemId, delta: text },
  })
  const events = [
    { method: 'turn/started', params: { turn: { id: 'turn' } } },
    item('started', { type: 'userMessage', id: 'u1' }),
    item('started', { type: 'agentMessage', id: 'm1', text: '' }),
    delta('m1', 'I’ll run it.'),
    item('completed', { type: 'agentMessage', id: 'm1', text: 'I’ll run it.' }),
    item('started', { ...command, ...actions, status: 'inProgress' }),
    item('completed', { ...command, ...actions, status: 'failed', exitCode: 1 }),
    item('started', { ...edit, status: 'inProgress' }),
    item('completed', { ...edit, status: 'completed' }),
    { method: 'thread/tokenUsage/updated', params: {} },
    item('started', { type: 'agentMessage', id: 'm2', text: '' }),
    delta('m2', 'Done.'),
    { method: 'turn/completed', params: { turn: { status: 'completed', error: null } } },
  ].flatMap(codexParser('/work'))
  expect(events).toEqual([
    { type: 'text.delta', text: 'I’ll run it.' },
    { type: 'tool.started', id: 'c1', kind: 'command', title: 'ls missing.txt' },
    { type: 'tool.finished', id: 'c1', ok: false },
    { type: 'tool.started', id: 'e1', kind: 'edit', title: `${join('src', 'a.ts')}, b.ts` },
    { type: 'tool.finished', id: 'e1', ok: true },
    { type: 'text.delta', text: '\n\nDone.' },
    { type: 'turn.finished' },
  ])
})

test.each([
  ['usageLimitExceeded', 'limit'],
  ['modelNotFound', 'model_unavailable'],
  ['unauthorized', 'auth'],
  [{ httpConnectionFailed: { httpStatusCode: 401 } }, 'auth'],
  [{ httpConnectionFailed: { httpStatusCode: 500 } }, 'overloaded'],
  [{ httpConnectionFailed: { httpStatusCode: 429 } }, 'rate'],
  [{ httpConnectionFailed: {} }, 'network'],
  [{ responseStreamDisconnected: { httpStatusCode: null } }, 'network'],
  ['serverOverloaded', 'overloaded'],
  ['contextWindowExceeded', 'invalid'],
  [null, 'other'],
])('codex: the error %j', (codexErrorInfo, reason) => {
  const turn = { status: 'failed', error: { message: 'It failed', codexErrorInfo } }
  expect(codexParser('/work')({ method: 'turn/completed', params: { turn } })).toEqual([
    { type: 'turn.failed', reason, message: 'It failed' },
  ])
})

test('claude: a limit for one model is told apart from the general one', () => {
  const resets_at = '2026-12-10T22:00:00+00:00'
  const limits = [
    { kind: 'weekly_all', group: 'weekly', percent: 1, percent_precise: 0.6, resets_at, scope: null },
    {
      ...{ kind: 'weekly_scoped', group: 'weekly', percent: 2, percent_precise: 1.2, resets_at },
      scope: { model: { id: null, display_name: 'Fable' }, surface: null },
    },
  ]
  const info = claudeInfo(
    { account: { email: 'a@example.com', subscriptionType: 'Claude Ultra' }, models: [] },
    { rate_limits: { limits } },
  )
  expect(info).toMatchObject({ signedIn: true, plan: 'Ultra' })
  expect(info.limits).toEqual([
    { period: 'week', model: null, usedPercent: 0.6, resetsAt: Date.parse(resets_at), minutes: 10_080 },
    { period: 'week', model: 'Fable', usedPercent: 1.2, resetsAt: Date.parse(resets_at), minutes: 10_080 },
  ])
})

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

// macOS and Linux keep agy as it was: its own login in the keychain, no app data folder of Vecdo, no variable for the file.
test.each(['darwin', 'linux'] as const)(
  'antigravity on %s: agy as before, with its own login, and a turn that cannot sign in renews it once',
  async (platform) => {
    const { client, account, say, guard, folder, workspace } = await setup({ platform })
    const id = await account('antigravity', 'one')
    expect((await client.request('account.check', { id })).home).toBeNull()
    guard.mockClear()
    expect(await say(id, 'environment')).toMatchObject({ text: '' })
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
function signingIn({ loginTimeoutMs, pageTimeoutMs }: { loginTimeoutMs?: number; pageTimeoutMs?: number } = {}) {
  const folder = temporaryFolder()
  const guard = vi.fn((command: string[], _writable: string[]) => command)
  const pages: string[] = []
  const adapter = new AntigravityAdapter({
    ...{ guard, rootDir: join(folder, 'antigravity'), command: fake('antigravity'), platform: 'win32' },
    open: async (url) => void pages.push(url),
    ...(loginTimeoutMs ? { loginTimeoutMs } : {}),
    ...(pageTimeoutMs ? { pageTimeoutMs } : {}),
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

test('antigravity on Windows: a sign-in that Vecdo stops, or that waits too long, leaves nothing that listens', async () => {
  const { adapter, pages, account, comeBack } = signingIn({ loginTimeoutMs: 1_500 })
  const stop = new AbortController()
  const stopped = adapter.login(account, stop.signal)
  await vi.waitFor(() => expect(pages).toHaveLength(1), { timeout: 10_000 })
  stop.abort()
  await expect(stopped).rejects.toThrow('The sign-in of Antigravity ended, as Vecdo stopped')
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
    `login: a file of agy in the account's own folder, with ${FILE_STORE}=1 and its app data folder ${join(home, 'agy')}`,
    `login file ${LOGIN_FILE} is not there`,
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
  expect(said[1]).toMatch(new RegExp(`^login file ${LOGIN_FILE} is there, 16 bytes, changed `))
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
  expect(mac.diagnose({ ...account, home: null })).toEqual(['login: kept by agy in the keychain of this computer'])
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
  await expect(account('antigravity', 'two')).rejects.toThrow('Antigravity has one login for this computer')
})

test('antigravity: only its own folder is open, and no API key reaches it', async () => {
  vi.stubEnv('GEMINI_API_KEY', 'costs money')
  onTestFinished(() => void vi.unstubAllEnvs())
  const { folder, guard, account, homeOf, workspace, project, say } = await setup()
  const id = await account('antigravity', 'one')
  // No key, only on Windows that agy keeps its login in a file.
  expect((await say(id, 'environment')).text).toBe(process.platform === 'win32' ? FILE_STORE : '')
  const [, writable] = guard.mock.lastCall ?? []
  const own = join(folder, 'data/antigravity', workspace.path.replace(/[^a-zA-Z0-9]/g, '-'))
  const notes = realpathSync(join(workspace.path, '.context/task'))
  // On Windows also its app data folder in the account's own folder, where agy renews its login, and not more of it.
  const home = process.platform === 'win32' ? await homeOf(id) : null
  const appData = home ? [join(home, 'agy')] : []
  const git = join(project.path, '.git')
  expect(writable).toEqual([workspace.path, git, ownBranch(git, workspace.branch), notes, own, ...appData])
})

test('codex: how full the context window is comes with every request', () => {
  const last = {
    inputTokens: 900,
    cachedInputTokens: 800,
    outputTokens: 100,
    reasoningOutputTokens: 40,
    totalTokens: 1000,
  }
  const tokenUsage = { last, total: { ...last, totalTokens: 5000 }, modelContextWindow: 272_000 }
  const update = { method: 'thread/tokenUsage/updated', params: { threadId: 't', turnId: 'u', tokenUsage } }
  // "total" counts every request of the conversation, "last" is what the window holds now.
  expect(codexParser('/work')(update)).toEqual([{ type: 'context.updated', usedTokens: 1000, windowTokens: 272_000 }])
})

test('claude: how full the context window is comes with the result, from the last request', () => {
  const parse = claudeParser('/work')
  const said = (model: string, usage: object) =>
    JSON.stringify({ type: 'assistant', message: { model, content: [], usage } })
  parse(said('claude-sonnet-5-5', { input_tokens: 5, cache_read_input_tokens: 1_000, output_tokens: 10 }))
  const tokens = {
    input_tokens: 2,
    cache_creation_input_tokens: 1_982,
    cache_read_input_tokens: 34_775,
    output_tokens: 4,
  }
  parse(said('claude-sonnet-5-5', tokens))
  // Made by the CLI itself, without a request.
  parse(said('<synthetic>', { input_tokens: 0, output_tokens: 0 }))
  // A subagent may use a model with a larger window. The window is the one of the model of the last request.
  const modelUsage = {
    'claude-sonnet-5-5': { contextWindow: 200_000 },
    'claude-opus-5-5': { contextWindow: 1_000_000 },
  }
  expect(parse(JSON.stringify({ type: 'result', is_error: false, modelUsage }))).toEqual([
    { type: 'context.updated', usedTokens: 36_763, windowTokens: 200_000 },
    { type: 'turn.finished' },
  ])
  // When the CLI names the model in another way, the largest window is the one of the conversation.
  const other = claudeParser('/work')
  other(said('claude-opus-5-5-20261101', tokens))
  expect(other(JSON.stringify({ type: 'result', is_error: false, modelUsage }))[0]).toEqual({
    type: 'context.updated',
    usedTokens: 36_763,
    windowTokens: 1_000_000,
  })
  // Without a request there is nothing to say.
  expect(claudeParser('/work')(JSON.stringify({ type: 'result', is_error: false }))).toEqual([
    { type: 'turn.finished' },
  ])
})

test('claude: how full the context window is comes after every request, with the size of the last result', () => {
  const parse = claudeParser('/work')
  const said = (input_tokens: number) =>
    JSON.stringify({ type: 'assistant', message: { model: 'claude-opus-5-5', content: [], usage: { input_tokens } } })
  const result = JSON.stringify({
    type: 'result',
    is_error: false,
    modelUsage: { 'claude-opus-5-5': { contextWindow: 1_000_000 } },
  })
  // The size comes only with the result: before it, the engine keeps the size it knows.
  expect(parse(said(10_000))).toEqual([{ type: 'context.updated', usedTokens: 10_000, windowTokens: null }])
  expect(parse(said(10_000))).toEqual([]) // the same request again, as the CLI says each part of an answer
  expect(parse(said(30_000))).toEqual([{ type: 'context.updated', usedTokens: 30_000, windowTokens: null }])
  expect(parse(result)).toEqual([
    { type: 'context.updated', usedTokens: 30_000, windowTokens: 1_000_000 },
    { type: 'turn.finished' },
  ])
  // The next turn of the same run knows the size from the start.
  expect(parse(said(45_000))).toEqual([{ type: 'context.updated', usedTokens: 45_000, windowTokens: 1_000_000 }])
})

test('antigravity: how full the context window is comes as an update of the session', () => {
  const parser = new AntigravityParser('/work')
  expect(parser.parse({ sessionUpdate: 'usage_update', used: 52_000, size: 1_048_576 })).toEqual([
    { type: 'context.updated', usedTokens: 52_000, windowTokens: 1_048_576 },
  ])
  expect(parser.parse({ sessionUpdate: 'usage_update', used: 52_000 })).toEqual([
    { type: 'context.updated', usedTokens: 52_000, windowTokens: null },
  ])
})

test('numbers of a context window that are no numbers of tokens are left out', () => {
  // Clients check every event and every chat, so one wrong number would stop them.
  const antigravity = new AntigravityParser('/work')
  expect(antigravity.parse({ sessionUpdate: 'usage_update', size: 1_048_576 })).toEqual([])
  expect(antigravity.parse({ sessionUpdate: 'usage_update', used: '52000', size: 1_048_576 })).toEqual([])
  expect(antigravity.parse({ sessionUpdate: 'usage_update', used: 52_000, size: -1 })).toEqual([
    { type: 'context.updated', usedTokens: 52_000, windowTokens: null },
  ])
  const tokenUsage = (last: object | undefined) => ({
    method: 'thread/tokenUsage/updated',
    params: { tokenUsage: { last } },
  })
  expect(codexParser('/work')(tokenUsage({ inputTokens: 900 }))).toEqual([])
  expect(codexParser('/work')(tokenUsage({ totalTokens: 12.5 }))).toEqual([])
  expect(codexParser('/work')(tokenUsage({ totalTokens: 1_000 }))).toEqual([
    { type: 'context.updated', usedTokens: 1_000, windowTokens: null },
  ])
  const claude = claudeParser('/work')
  const asked = JSON.stringify({ type: 'assistant', message: { model: 'm', content: [], usage: { input_tokens: 7 } } })
  expect(claude(asked)).toEqual([{ type: 'context.updated', usedTokens: 7, windowTokens: null }])
  // Said already, and the result knows no size either.
  expect(claude(JSON.stringify({ type: 'result', is_error: false, modelUsage: { m: null } }))).toEqual([
    { type: 'turn.finished' },
  ])
})

test.each(['claude', 'codex', 'antigravity'] as const)(
  '%s: ask_user of the hub asks with a picture on each choice that has one, and the agent hears the answer',
  async (family) => {
    const { account, client, say, workspace } = await setup()
    const one = await account(family, 'one')
    // Screenshots of designs that the agent made in its folder.
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
      'base64',
    )
    writeFileSync(join(workspace.path, 'sheet.png'), png)
    writeFileSync(join(workspace.path, 'page.png'), png)
    const question = {
      question: 'Which form should take the payments?',
      options: [
        { label: '1 Sheet (Recommended)', picture: 'sheet.png' },
        { label: '2 Page', description: 'Two columns on a desktop', picture: join(workspace.path, 'page.png') },
        { label: '3 In the money tab' },
      ],
    }
    const said = say(one, `hubtool ask_user ${JSON.stringify(question)}`)
    const asked = await vi.waitFor(
      async () => {
        const [waiting] = await client.request('decision.list', { status: 'waiting' })
        if (!waiting) throw new Error('Nothing asked yet')
        return waiting
      },
      { timeout: 20_000, interval: 50 },
    )
    expect(asked).toMatchObject({ category: 'question', title: question.question, multiple: false })
    const [sheet, page, tab] = asked.options
    expect(sheet).toMatchObject({ label: '1 Sheet (Recommended)', recommended: true, description: null })
    expect(sheet?.picture).toMatchObject({ name: 'sheet.png', mediaType: 'image/png', size: png.length })
    expect(sheet?.picture?.from).toBe(join(workspace.path, 'sheet.png'))
    expect(page).toMatchObject({ label: '2 Page', description: 'Two columns on a desktop' })
    expect(page?.picture?.name).toBe('page.png')
    expect(tab?.picture).toBeUndefined()
    // A copy that the chat keeps, also when the agent's file is gone.
    rmSync(join(workspace.path, 'page.png'))
    const kept = await client.request('attachment.read', { id: page?.picture?.id ?? '' })
    expect(kept.data).toBe(png.toString('base64'))
    await client.request('decision.answer', { id: asked.id, answer: '2 Page' })
    expect((await said).text).toBe('The user answered: 2 Page')
  },
)

test.each(['claude', 'codex', 'antigravity'] as const)(
  '%s: a question of the hub waits for the user, longer than the CLI waits for a server that says nothing',
  async (family) => {
    // Half a second here, instead of the minutes of the real ones: five in Claude Code, three in Antigravity.
    vi.stubEnv('FAKE_PATIENCE_MS', '500')
    onTestFinished(() => void vi.unstubAllEnvs())
    const { account, client, say } = await setup()
    const question = { question: 'Which form?', options: [{ label: 'Sheet' }, { label: 'Page' }] }
    const said = say(await account(family, 'one'), `hubtool ask_user ${JSON.stringify(question)}`)
    const asked = await vi.waitFor(
      async () => {
        const [waiting] = await client.request('decision.list', { status: 'waiting' })
        if (!waiting) throw new Error('Nothing asked yet')
        return waiting
      },
      { timeout: 20_000, interval: 50 },
    )
    await new Promise((resolve) => setTimeout(resolve, 2_000)) // the user is away for a while
    await client.request('decision.answer', { id: asked.id, answer: 'Page' })
    expect((await said).text).toBe('The user answered: Page')
  },
)

test('claude: when Vecdo cannot check a command, Claude hears a refusal with why, never nothing', async () => {
  const folder = temporaryFolder()
  // Like the policy throwing on a folder that it may not look into, before #176 made it ask.
  class Failing extends ClaudeAdapter {
    override run(input: TurnInput) {
      return super.run({
        ...input,
        permit: async () => {
          throw new Error('EACCES: permission denied, stat /var/root/.git')
        },
      })
    }
  }
  const failing = new Failing({
    guard: (command) => command,
    command: fake('claude'),
    historyDir: join(folder, 'history'),
    linkDir: join(folder, 'links'),
    checkDir: join(folder, 'cli'),
    tmpDir: join(folder, 'claude-tmp'),
  })
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    join(folder, 'data'),
    { echo, claude: failing, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard: (command) => command },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'claude', 'One', temporaryFolder())
  const { chat } = await newChat(client)
  const events = await collect(client, chat.id)
  await client.request('turn.start', {
    id: randomUUID(),
    chatId: chat.id,
    accountId,
    model: 'sonnet',
    text: 'run git -C /var/root fetch',
  })
  await ended(events, 1)
  expect(textOf(events)).toContain('Vecdo could not check this, so it did not run (EACCES')
}, 30_000)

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
