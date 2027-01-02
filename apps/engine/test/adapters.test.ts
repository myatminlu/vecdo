import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { EngineClient } from '@vecdo/client'
import { type Account, type Decision, type Effort, loginChanged, PERMISSION } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { TurnInput } from '../src/adapter.ts'
import { AntigravityParser } from '../src/adapters/antigravity.ts'
import { ClaudeAdapter, claudeInfo, claudeParser, KEYCHAIN_CLOSED } from '../src/adapters/claude.ts'
import { codexParser } from '../src/adapters/codex.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { ownBranch } from '../src/guard.ts'
import { fake, setup } from './adapters-setup.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  memorySecrets,
  newChat,
  STOPS_WITHIN_MS,
  temporaryFolder,
  textOf,
  withServer,
} from './helpers.ts'

/** The engine's own tools in the hub, before those of the servers of the user. */
const OWN_TOOLS = [
  'search_history sign_in add_skill list_projects list_tasks read_task list_accounts new_task new_tasks show_artifact show_file ask_user list_artifacts read_artifact message_task follow_up remember_preference cancel_follow_up local_setup copy_database open_docker add_project save_secret move_to_trash run_outside_guard change_repository switch_branch stop_task user_stops_work',
  'browser_open browser_look browser_click browser_type browser_press browser_scroll browser_history browser_screenshot browser_logs browser_run browser_wait',
].join(' ')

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

test.each(['claude', 'codex', 'antigravity'] as const)(
  '%s: an end without a word and without a step is not the end, but the message comes once more',
  async (family) => {
    const { account, say } = await setup()
    const id = await account(family, 'one')
    await say(id, 'Hello')
    const { text, end, events } = await say(id, 'nothing')
    expect(end).toEqual({ type: 'turn.finished' })
    expect(events.filter(({ event }) => event.type === 'retry')).toHaveLength(1)
    // In the same conversation, with why.
    expect(text).toMatch(/^Hello\|/)
    expect(text).toContain('You ended without a word and without a step.')
    expect(text).toMatch(/nothing$/)
  },
)

test('claude: its own commands show what they did, and are not taken for a turn in which nothing was done', async () => {
  const { account, say } = await setup()
  const id = await account('claude', 'one')
  await say(id, 'Hello')
  for (const [command, words] of [
    ['/cost', 'Estimated cost: $0.01'],
    ['/compact', 'Compacted'],
  ] as const) {
    const { text, end, events } = await say(id, command)
    expect([text, end]).toEqual([words, { type: 'turn.finished' }])
    expect(events.some(({ event }) => event.type === 'retry')).toBe(false)
  }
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

test('agents do not see variables that would change the account, only the key for the hub', async () => {
  vi.stubEnv('ANTHROPIC_API_KEY', 'costs money')
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'another login')
  vi.stubEnv('VECDO_HOME', '/somewhere/else')
  onTestFinished(() => void vi.unstubAllEnvs())
  const { account, say } = await setup()
  const names = JSON.parse((await say(await account('claude', 'one'), 'environment')).text)
  // On Windows also its PowerShell tool, since Git Bash does not run in the guard there, and that without its cmd.exe.
  const windows =
    process.platform === 'win32'
      ? ['CLAUDE_CODE_DISABLE_WINDOWS_SHELL_LAUNCHER', 'CLAUDE_CODE_USE_POWERSHELL_TOOL']
      : []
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
    text: 'The sign-in of one could not be renewed in the data guard, which keeps the keychain closed, so Vecdo renewed it outside. The agent goes on.',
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

test.each(['claude', 'codex'] as const)('%s: an answer that the user did not give says so', async (family) => {
  const { client, account, say } = await setup({ minuteMs: 100 })
  const id = await account(family, 'one')
  await client.request('settings.set', { answerAfter: 1 })
  const { text } = await say(id, 'ask Which one? | Sheet | Page (Recommended)')
  const said = 'Nobody answered in time, so Vecdo went on with the option you recommended: Page (Recommended)'
  const answers = family === 'claude' ? { 'Which one?': said } : { asked: { answers: [said] } }
  expect(JSON.parse(text)).toEqual(answers)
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

test.each([
  'question and then nothing left to do',
  // The stop and the end of its own turn cross on the way (run 52966220439).
  'question, and it ends just before it hears of the stop',
])('codex: a turn that only waits for an answer can be stopped: %s', async (text) => {
  const { client, account, chat } = await setup()
  const accountId = await account('codex', 'one')
  const turn = { id: randomUUID(), chatId: chat.id, accountId, model: 'any' }
  await client.request('turn.start', { ...turn, text })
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

test('claude: what is asked once, like about a command line, is kept nowhere', async () => {
  const folder = temporaryFolder()
  const historyDir = join(folder, 'history')
  const claude = new ClaudeAdapter({
    ...{ guard: (command: string[]) => command, historyDir, linkDir: join(folder, 'links') },
    ...{ checkDir: join(folder, 'cli'), tmpDir: join(folder, 'claude-tmp'), command: fake('claude') },
  })
  const home = join(folder, 'claude-one')
  mkdirSync(home)
  const says = async (once: boolean) => {
    const input = {
      ...{ account: { id: 'one', family: 'claude', label: 'one', home, kind: 'login' } as Account, model: 'opus' },
      ...{ effort: 'low', key: null, instructions: 'Rules.', text: 'effort', attachments: [], withoutConversation: '' },
      ...{ cwd: folder, writable: [], readOnly: true, unguarded: false, onlyHub: true, hub: null, direct: [], once },
      ...{ session: null, skills: { user: join(folder, 'skills'), project: null, builtin: null, off: [] } },
      ...{ useTool: async () => ({ allowed: false, message: 'no' }), ask: async () => '', log: () => {} },
      permit: async () => ({ allowed: false, message: 'no' }),
    } as unknown as TurnInput
    let said = ''
    for await (const event of claude.run(input).events) if (event.type === 'text.delta') said += event.text
    return said
  }
  const kept = () => readdirSync(historyDir, { recursive: true }).filter((name) => String(name).endsWith('.jsonl'))
  expect([await says(true), kept()]).toEqual(['low', []])
  expect([await says(false), kept().length]).toEqual(['low', 1])
})

test('claude: a Sonnet and an Opus read command lines, and none that was not measured', () => {
  const claude = new ClaudeAdapter({
    ...{ guard: (command: string[]) => command, historyDir: '', linkDir: '', checkDir: '', tmpDir: '' },
  })
  const readers = (...models: [id: string, name: string, older?: true][]) =>
    claude.readers({
      info: { models: models.map(([id, name, older]) => ({ id, name, ...(older ? { older } : {}) })) },
    } as unknown as Account)
  const now: [string, string][] = [
    ['opus', 'Opus 5.6'],
    ['fable', 'Fable 5.2'],
    ['sonnet', 'Sonnet 5.6'],
    ['haiku', 'Haiku 5.5'],
  ]
  expect(readers(...now, ['claude-opus-5-5', 'Opus 5.5', true])).toEqual(['sonnet', 'opus'])
  // Where the CLI has newer ones, those that were measured read as long as it has them too, and else nobody does.
  const newer: [string, string][] = [
    ['opus', 'Opus 6'],
    ['sonnet', 'Sonnet 5.10'],
  ]
  const [opus, sonnet] = [
    ['claude-opus-5-6', 'Opus 5.6', true] as const,
    ['claude-sonnet-5-6', 'Sonnet 5.6', true] as const,
  ]
  expect(readers(...newer, [...opus], [...sonnet])).toEqual(['claude-sonnet-5-6', 'claude-opus-5-6'])
  expect(readers(...newer)).toBeNull()
  expect(readers(...newer, [...opus])).toBeNull()
  // With one of them alone nothing is read, nor with one that is older, or that may cost extra.
  expect(readers(['opus', 'Opus 5.6'], ['haiku', 'Haiku 5.5'])).toBeNull()
  expect(readers(['opus', 'Opus 5.5'], ['sonnet', 'Sonnet 5.6'])).toBeNull()
  expect(readers(['opus', 'Opus 5.6'], ['sonnet', 'Sonnet 5'])).toBeNull()
  expect(readers(['opus', 'Opus'], ['sonnet', 'Sonnet 5.6'])).toBeNull()
  expect(readers(['opus[1m]', 'Opus 5.6 (1M context)'], ['sonnet', 'Sonnet 5.6'])).toBeNull()
  expect(claude.readers({ info: null } as Account)).toBeNull()
})

test('claude: starts with rules of any length, also where Windows takes no longer command line', async () => {
  const folder = temporaryFolder()
  const linkDir = join(folder, 'links')
  mkdirSync(join(folder, 'claude-one'))
  const heard = async (instructions: string, more: object, longestCommand?: number) => {
    const claude = new ClaudeAdapter({
      ...{ guard: (command: string[]) => command, historyDir: join(folder, 'history'), linkDir, longestCommand },
      ...{ checkDir: join(folder, 'cli'), tmpDir: join(folder, 'claude-tmp'), command: fake('claude') },
    })
    const input = {
      account: {
        id: 'one',
        family: 'claude',
        label: 'one',
        home: join(folder, 'claude-one'),
        kind: 'login',
      } as Account,
      ...{ model: 'opus', effort: null, key: null, instructions, attachments: [], withoutConversation: '' },
      ...{ cwd: folder, writable: [], readOnly: true, unguarded: false, onlyHub: false, hub: null, direct: [] },
      ...{ session: null, skills: { user: join(folder, 'skills'), project: null, builtin: null, off: [] } },
      ...{ useTool: async () => ({ allowed: false, message: 'no' }), ask: async () => '', log: () => {} },
      ...{ permit: async () => ({ allowed: false, message: 'no' }), ...more },
    } as unknown as TurnInput
    let said = ''
    for await (const event of claude.run(input).events) if (event.type === 'text.delta') said += event.text
    return said
  }
  const rules = `${'Say "yes" in Burmese, like ဟုတ်ကဲ့ \\ and no more.\n'.repeat(1000)}The end.`
  // What Windows takes is 32,767 characters: "spawn ENAMETOOLONG", in every task of who wrote long rules.
  expect(await heard(rules, { text: 'instructions' })).toBe(rules)
  // The same everywhere with a command line that is shorter still, and nothing of it stays.
  expect(await heard(rules, { text: 'instructions' }, 5000)).toBe(rules)
  expect(readdirSync(join(linkDir, 'told'))).toEqual([])
  const own = JSON.parse(await heard(rules, { text: 'own', onlyHub: true }, 5000))
  expect(own).toMatchObject({ '--tools': '', '--system-prompt': null, '--append-system-prompt': null })
  // Short ones stay in the command line.
  expect(await heard('Rules.', { text: 'own' }, 5000)).toContain('"--append-system-prompt":"Rules."')
})

test('codex: the agents that it starts work like its chat, also when the login names another model for them', async () => {
  const { account, folder, say } = await setup()
  const id = await account('codex', 'one')
  // By itself Codex gives them the model and effort of the chat, so nothing has to be said.
  expect((await say(id, 'agents')).text).toBe('nothing of its own')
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
    about: 'Figma needs a sign-in for this account',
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
    message: 'Antigravity has one account for the whole computer',
  })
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

test('claude: a limit says exactly when it resets, which the CLI tells apart from its words', () => {
  const words = "You've hit your weekly limit · resets 9am (Asia/Bangkok)"
  const reset = (status: string, resetsAt: unknown) => ({
    type: 'rate_limit_event',
    rate_limit_info: { status, resetsAt },
  })
  const failed = (...before: object[]) =>
    parseAll(claudeParser('/work'), [
      ...before,
      assistant({ type: 'text', text: words }, 'rate_limit'),
      { type: 'result', subtype: 'success', is_error: true, result: words },
    ])
  expect(failed(reset('rejected', 1_798_600_000))).toEqual([
    { type: 'turn.failed', reason: 'limit', message: words, resetsAt: 1_798_600_000_000 },
  ])
  // What it says of a window that is not full is no reset of this one, and what is no time is none.
  for (const other of [reset('allowed_warning', 1_798_600_000), reset('rejected', 'soon'), reset('rejected', null)])
    expect(failed(other)).toEqual([{ type: 'turn.failed', reason: 'limit', message: words }])
  // Only the last counts, and an error of another kind has none.
  expect(failed(reset('rejected', 1_798_600_000), reset('allowed', 1_798_700_000))).toEqual([
    { type: 'turn.failed', reason: 'limit', message: words },
  ])
  const [other] = parseAll(claudeParser('/work'), [
    reset('rejected', 1_798_600_000),
    assistant({ type: 'text', text: 'Overloaded' }, 'overloaded'),
    { type: 'result', subtype: 'success', is_error: true, result: 'Overloaded' },
  ])
  expect(other).toEqual({ type: 'turn.failed', reason: 'overloaded', message: 'Overloaded' })
})

test('claude: lines that are not JSON are skipped', () => {
  expect(claudeParser('/work')('[claude-code:unrecognized_model] {"model":')).toEqual([])
})

// As Claude Code 2.1.358 answers its own commands: it asks no model, so nothing of it is streamed.
test.each<[string, object[], string | null]>([
  ['/cost', [{ type: 'result', num_turns: 0, result: 'Estimated cost: $0.01\n' }], 'Estimated cost: $0.01'],
  [
    '/compact',
    [
      { type: 'user', message: { role: 'user', content: 'This session is being continued …' } },
      { type: 'user', message: { role: 'user', content: '<local-command-stdout>Compacted </local-command-stdout>' } },
      { type: 'result', num_turns: 0, result: '' },
    ],
    'Compacted',
  ],
  [
    '/clear',
    [
      { type: 'conversation_reset', trigger: 'clear' },
      { type: 'result', num_turns: 0, result: '' },
    ],
    'Cleared. The agent begins anew and does not know any more what was said here before.',
  ],
  ['/something', [{ type: 'result', num_turns: 0, result: '' }], 'Claude Code did this itself.'],
  // Any other message: the engine sees that nothing was done.
  ['Fix it', [{ type: 'result', num_turns: 0, result: '' }], null],
  // A round of its own, for a command that was left in the background: not the end of the message.
  ['/cost', [{ type: 'result', num_turns: 0, result: '', origin: { kind: 'task-notification' } }], null],
  // An answer of the model has been shown already.
  ['/review', [textStart, textDelta('Fine.'), { type: 'result', num_turns: 1, result: 'Fine.' }], 'Fine.'],
])('claude: what a command of its own did shows in the chat: %s', (text, lines, shown) => {
  expect(parseAll(claudeParser('/work', text), lines)).toEqual([
    ...(shown === null ? [] : [{ type: 'text.delta', text: shown }]),
    { type: 'turn.finished' },
  ])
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

test('claude: in which folder each command runs is known, also after a cd', async () => {
  const folder = temporaryFolder()
  const heard: [string, string | null | undefined][] = []
  class Listening extends ClaudeAdapter {
    override run(input: TurnInput) {
      const permit: TurnInput['permit'] = async (command, at) => {
        heard.push([command, at])
        return { allowed: true }
      }
      return super.run({ ...input, permit })
    }
  }
  const claude = new Listening({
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
    { echo, claude, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard: (command) => command },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'claude', 'One', temporaryFolder())
  const { chat, workspace } = await newChat(client)
  const events = await collect(client, chat.id)
  const { path } = workspace
  mkdirSync(join(path, 'docs'))
  const lines = [
    ['cd docs', path],
    ['make', join(path, 'docs')],
    ['cd .. && make', join(path, 'docs')],
    ['make', path],
  ]
  const text = `shell ${JSON.stringify(lines)}`
  await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'sonnet', text })
  await ended(events, 1)
  expect(heard).toEqual([
    ['cd docs', undefined],
    ['make', join(path, 'docs')],
    ['cd .. && make', join(path, 'docs')],
    ['make', undefined],
  ])
}, 30_000)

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
