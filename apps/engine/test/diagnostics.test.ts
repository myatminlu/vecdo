import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Decision } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { cleanedLine, isSecretName, redacted, secretAnswers } from '../src/diagnostics.ts'
import { startEngine } from '../src/engine.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder } from './helpers.ts'

// What a CLI writes into the log of a task, like Claude Code with stream-json, after the agent looked at a project with
// secrets in it: each line word for word, as the adapters keep it.
const ENV_FILE = [
  'DATABASE_URL=postgres://admin:S3cretPass@db.example.com:5432/app',
  'AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMIK7MDENGbPxRfiCYEXAMPLEKEY',
  `STRIPE_SECRET_KEY=sk_live_${'4eC39HqLyjWDarjtT1zdp7dc'}`,
  'SESSION_SECRET=correct-horse-battery-staple',
].join('\n')
const PEM = '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEAnotreal\nAAAA\n-----END RSA PRIVATE KEY-----'
const HOME_FOLDER = join(homedir(), 'vecdo-test')
const CLI_LOG = [
  JSON.stringify({
    type: 'system',
    subtype: 'init',
    cwd: HOME_FOLDER,
    session_id: 'f1d2c3b4-session',
    apiKeySource: 'none',
    account: { email: 'friend@example.com' },
    tools: Array.from({ length: 40 }, (_, n) => `Tool${n}`),
  }),
  JSON.stringify({
    type: 'assistant',
    message: {
      content: [
        { type: 'tool_use', name: 'Bash', input: { command: 'cat .env' } },
        { type: 'tool_use', name: 'Bash', input: { command: 'PGPASSWORD=hunter2 psql -h db -U admin app' } },
      ],
    },
  }),
  JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: ENV_FILE, is_error: false }] } }),
  JSON.stringify({
    type: 'user',
    message: {
      content: [
        {
          type: 'tool_result',
          content: `{"access_token":"ya29.a0AfH6SMBnotForAnyone1234567890","private_key":"${PEM.replaceAll('\n', '\\n')}"}`,
          is_error: true,
        },
        {
          type: 'tool_result',
          content:
            'commit 3c87aed4b1d2e5f60718293a4b5c6d7e8f901234\nAuthor: Aung Aung <aung.aung@example.com>\n\n    hello',
        },
        { type: 'image', source: { type: 'base64', data: 'iVBORw0KGgo'.repeat(5_000) } },
      ],
    },
  }),
  JSON.stringify({
    type: 'result',
    subtype: 'success',
    is_error: true,
    duration_ms: 1234,
    result: 'x'.repeat(1_000_000),
  }),
  `Error: authorization: bearer abcdefghijklmnop1234 at ${join(HOME_FOLDER, 'index.js')}`,
]

/** An agent that writes the log above, runs a command with a password, and fails on a key that was not accepted. */
function talkativeAdapter(): AgentAdapter {
  const echo = echoAdapter()
  return {
    ...echo,
    check: async (account, key) => ({ ...(await echo.check(account, key)), email: 'friend@example.com', plan: 'Max' }),
    run(input) {
      for (const line of CLI_LOG) input.log(line)
      return {
        stop: () => {},
        events: (async function* () {
          const title = 'curl -u alice:S3cretCurl https://api.example.com'
          yield { type: 'tool.started' as const, id: 'curl', kind: 'command' as const, title }
          yield { type: 'tool.finished' as const, id: 'curl', ok: false }
          yield {
            type: 'turn.failed' as const,
            reason: 'auth' as const,
            message: 'The API key "Aung Aung" was not accepted',
          }
        })(),
      }
    },
  }
}

test('the diagnostics keep what a CLI said without the secrets the agent saw, and without who the user is', async () => {
  const folder = temporaryFolder()
  const dataDir = join(folder, 'data')
  const echo = echoAdapter()
  // A CLI that cannot be found says why at length, with a key where the line is cut.
  const codex = {
    ...echo,
    detect: async () => {
      throw new Error(`${'x '.repeat(240)}sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz012345`)
    },
  }
  const engine = await startEngine(
    dataDir,
    { echo, claude: talkativeAdapter(), codex, antigravity: echo },
    { secrets: memorySecrets(), guard: (command) => command },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'claude', 'Aung Aung')
  const { chat } = await newChat(client)
  const events = await collect(client, chat.id)
  const turnId = randomUUID()
  await client.request('turn.start', {
    ...{ id: turnId, chatId: chat.id, accountId, model: 'echo' },
    text: 'Sign in with admin@example.com / Pa55word! and make hello.txt',
  })
  await ended(events)
  // What the log of the engine could hold by mistake.
  mkdirSync(dataDir, { recursive: true })
  writeFileSync(
    join(dataDir, 'engine.log'),
    [
      'started',
      `connected with ${engine.token}`,
      'Error: 401 for sk-ant-api03-abcdefghijklmnopqrstuvwxyz',
      '{"access_token":"ya29.not-for-anyone","user":"x"}',
      `at ${join(homedir(), 'vecdo', 'logs')}`,
      `in ${JSON.stringify({ cwd: HOME_FOLDER })}`,
    ].join('\n'),
  )

  expect(await client.request('diagnostics.task', {})).toEqual({ turnId, title: expect.any(String) })
  const { name, text } = await client.request('diagnostics.collect', { client: 'Vecdo 0.1.0, Electron 45.6.1' })
  expect(name).toMatch(/^vecdo-diagnostics-\d{4}-\d{2}-\d{2}\.txt$/)
  for (const part of ['== Vecdo', '== System', '== Data guard', '== Agents', '== Accounts', '== Last task']) {
    expect(text).toContain(part)
  }
  expect(text).toContain('app: Vecdo 0.1.0, Electron 45.6.1')
  expect(text).toContain(`Node.js: ${process.version}`)
  // What happened stays: the kinds of the events, an error, its times, and the account as its number.
  expect(text).toContain('account 1, Claude: ')
  expect(text).toContain(
    '"type":"turn.failed","reason":"auth","message":"The API key \\"account 1\\" was not accepted"',
  )
  expect(text).toContain('"subtype":"init"')
  expect(text).toContain('"apiKeySource":"none"')
  expect(text).toContain('"is_error":true,"duration_ms":1234')
  expect(text).toContain('Author: [person]')
  expect(text).toContain('"data":"[55000 characters]"')
  expect(text).toContain('Error: 401 for [hidden key]')
  expect(text).toContain(join('~', 'vecdo', 'logs'))
  // Nothing secret, and nobody's name.
  const secrets = [
    ...[engine.token, 'sk-ant-api03', 'ya29.', 'S3cretPass', 'wJalrXUtnFEMI', 'sk_live_', 'correct-horse'],
    ...['hunter2', 'S3cretCurl', 'Pa55word!', 'MIIEowIBAAKCAQEA', 'abcdefghijklmnop1234', 'f1d2c3b4-session'],
    ...['friend@example.com', 'admin@example.com', 'aung.aung@example.com', 'Aung Aung'],
    ...[homedir(), JSON.stringify(homedir()).slice(1, -1)],
  ]
  for (const secret of secrets) expect(text, secret).not.toContain(secret)
  // Short lines: the text of a megabyte was cut.
  for (const line of text.split('\n')) expect(line.length).toBeLessThanOrEqual(2_001)

  // Without the task, when the user leaves it out.
  const without = await client.request('diagnostics.collect', { turnId: null })
  expect(without.text).toContain('not included')
  expect(without.text).not.toContain('turn.failed')
  expect(without.text).not.toContain('Log of the task')
})

test('the secrets of the tasks never show in the file, wherever a CLI or the agent repeated one', async () => {
  const folder = temporaryFolder()
  const dataDir = join(folder, 'data')
  // Values that no rule knows by their shape: a password that the agent made, a short one, one with signs that JSON and
  // a shell write with a \, and one of another task that the user used here again.
  const made = 'Xk3pq9zLmnTv'
  const short = 'ab12'
  const signs = 'p@ss "w0rd" \\x!'
  const elsewhere = 'tulip-meadow-lantern'
  // And one of two lines, which a log has as JSON and a tool that reads its file line by line.
  const lines = 'first-line-fake-77\nsecond-line-fake-88'
  const said = [
    JSON.stringify({
      type: 'assistant',
      message: {
        content: [
          { type: 'tool_use', name: 'mcp__vecdo__save_secret', input: { name: 'test-admin', value: made, note: 'x' } },
          { type: 'tool_use', name: 'Bash', input: { command: `curl -u admin:${short} http://localhost:3000` } },
          { type: 'tool_use', name: 'Bash', input: { command: `mysql -u root -p${JSON.stringify(signs)} shop` } },
        ],
      },
    }),
    JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: `${made}\n` }] } }),
    // A tool that writes JSON as a text of JSON, and a plain line.
    JSON.stringify({
      type: 'user',
      message: { content: [{ type: 'tool_result', content: JSON.stringify({ out: signs }) }] },
    }),
    `logged in with ${elsewhere} and ${made}`,
    `{"type":"result","result":${JSON.stringify(lines)}}`,
    '     1\tfirst-line-fake-77',
    '     2\tsecond-line-fake-88',
  ]
  const echo = echoAdapter()
  const talks: AgentAdapter = {
    ...echo,
    run(input) {
      for (const line of said) input.log(line)
      return {
        stop: () => {},
        events: (async function* () {
          yield { type: 'text.delta' as const, text: `I signed in with ${made} and the other one, ${elsewhere}.` }
          yield { type: 'turn.finished' as const }
        })(),
      }
    },
  }
  const engine = await startEngine(
    dataDir,
    { echo, claude: talks, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard: (command) => command },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'claude', 'Work')
  const { chat } = await newChat(client)
  const other = await newChat(client)
  await client.request('secret.add', { chatId: chat.id, name: 'test-admin', value: made })
  await client.request('secret.add', { chatId: chat.id, name: 'pin', value: short })
  await client.request('secret.add', { chatId: chat.id, name: 'db', value: `${signs}\n` })
  await client.request('secret.add', { chatId: chat.id, name: 'two-lines', value: lines })
  await client.request('secret.add', { chatId: other.chat.id, name: 'staging', value: elsewhere })
  const events = await collect(client, chat.id)
  await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text: 'Sign in' })
  await ended(events)
  writeFileSync(join(dataDir, 'engine.log'), `started\nsomething said ${made}\n`)

  const { text } = await client.request('diagnostics.collect', {})
  expect(text).toContain('== Log of the task')
  expect(text).toContain('mcp__vecdo__save_secret')
  expect(text).toContain('"name":"test-admin"')
  expect(text).toContain('http://localhost:3000')
  for (const value of [made, signs, 'w0rd', elsewhere, `admin:${short}`, `:${short} `, ...lines.split('\n')])
    expect(text, value).not.toContain(value)
  expect(text).toMatch(/something said \[hidden (key|answer)\]/)
  // A secret that was removed is no longer looked for, and the file is made without any, too.
  await client.request('secret.remove', { chatId: other.chat.id, name: 'staging' })
  expect((await client.request('diagnostics.collect', {})).text).toContain(elsewhere)
})

test('a secret is hidden as a log writes it: in JSON, line by line, with a tab or a letter that is not ASCII', () => {
  // Each with the parts of it that would show when only the value as it is were looked for.
  const values: [value: string, parts: string[]][] = [
    ['line-one-secret\nline-two-secret', ['line-one-secret', 'line-two-secret']],
    ['quote"inside-secret-1', ['inside-secret-1']],
    ['back\\slash-secret-2', ['slash-secret-2']],
    ['tab\tsecret-value-3', ['secret-value-3']],
    ['ünïcødé-sëcret-4', ['cret-4', 'sëcret']],
    [
      '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\nAAAAAAAAAAAAAAAAAAAAAAAA\n-----END OPENSSH PRIVATE KEY-----',
      ['b3BlbnNzaC1rZXktdjEAAAAA', 'AAAAAAAAAAAAAAAAAAAAAAAA'],
    ],
  ]
  for (const [value, parts] of values) {
    const secrets = [value]
    const use = { type: 'tool_use', name: 'mcp__vecdo__save_secret', input: { name: 'x', value } }
    const json = JSON.stringify({ type: 'assistant', message: { content: [use] } })
    const ascii = json.replace(/[\u007f-\uffff]/g, (sign) => `\\u${sign.charCodeAt(0).toString(16).padStart(4, '0')}`)
    const numbered = value
      .split('\n')
      .map((line, n) => `     ${n + 1}\t${line}`)
      .join('\n')
    for (const text of [json, ascii, `cat said: ${value} and more`, numbered]) {
      const shown = redacted(text, secrets, FRIEND)
      for (const part of parts) expect(shown, `${part} of ${text}`).not.toContain(part)
    }
    expect(redacted(json, secrets, FRIEND)).toContain('mcp__vecdo__save_secret')
    expect(redacted(`cat said: ${value} and more`, secrets, FRIEND)).toMatch(/^cat said: .* and more$/s)
  }
  // Nothing of it is looked for when the task has no such secret, and a short line of a value is no secret alone.
  expect(redacted('line-one-secret and yes', [], FRIEND)).toBe('line-one-secret and yes')
  expect(redacted('yes and more', ['yes\nline-two-secret'], FRIEND)).toBe('yes and more')
})

test('what the user answered to a question about a password is hidden everywhere, also after its task was deleted', async () => {
  const dataDir = join(temporaryFolder(), 'data')
  const echo = echoAdapter()
  const adapters = { echo, claude: echo, codex: echo, antigravity: echo }
  const engine = await startEngine(dataDir, adapters, { secrets: memorySecrets(), guard: (command) => command })
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'echo')
  const { project, workspace, chat } = await newChat(client)
  const events = await collect(client, chat.id)
  // The turn starts and the echo agent asks: slow on the runners of Windows, like the end of a turn.
  const waiting = () => client.request('decision.list', { status: 'waiting' })
  const askAndAnswer = async (question: string, answer: string, turns: number) => {
    await client.request('turn.start', {
      ...{ id: randomUUID(), chatId: chat.id, accountId, model: 'echo' },
      text: `ask ${question}`,
    })
    await vi.waitFor(async () => expect(await waiting()).toHaveLength(1), { timeout: 20_000 })
    const [decision] = await waiting()
    await client.request('decision.answer', { id: decision?.id ?? '', answer })
    await ended(events, turns)
  }
  await askAndAnswer('What is the password of the staging admin? | Ask me later', 'admin / Sunshine2026', 1)
  // An option of a question about a password is no secret, like Allow of a permission.
  await askAndAnswer('Which password manager do you use? | Bitwarden | 1Password', 'Bitwarden', 2)
  // A later task of the same chat, the one that the file holds: the agent uses the password again.
  await client.request('turn.start', {
    ...{ id: randomUUID(), chatId: chat.id, accountId, model: 'echo' },
    text: 'Log in again as admin with Sunshine2026 from Bitwarden',
  })
  await ended(events, 3)
  expect(JSON.stringify(events)).toContain('Sunshine2026')

  const { text } = await client.request('diagnostics.collect', {})
  expect(text).toContain('message: Log in again as admin with [hidden answer] from Bitwarden')
  expect(text).not.toContain('Sunshine2026')

  // The task is deleted, and the app no longer lists its answers. Another task of the project still knows the password,
  // as project/decisions.md keeps what was decided, and uses it.
  const other = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name: 'Other' })
  const otherChat = await client.request('chat.create', { id: randomUUID(), workspaceId: other.id, title: 'Other' })
  const otherEvents = await collect(client, otherChat.id)
  await client.request('workspace.delete', { id: workspace.id })
  expect(await client.request('decision.list', { status: 'answered' })).toEqual([])
  await client.request('turn.start', {
    ...{ id: randomUUID(), chatId: otherChat.id, accountId, model: 'echo' },
    text: 'Log in again as admin with Sunshine2026, as decisions.md says',
  })
  await ended(otherEvents)
  const later = await client.request('diagnostics.collect', {})
  expect(later.text).toContain('message: Log in again as admin with [hidden answer], as decisions.md says')
  expect(later.text).not.toContain('Sunshine2026')
})

test('the answer to a question about a login is never shown in its task, and its password goes where it is used again', async () => {
  const dataDir = join(temporaryFolder(), 'data')
  const echo = echoAdapter()
  const adapters = { echo, claude: echo, codex: echo, antigravity: echo }
  const engine = await startEngine(dataDir, adapters, { secrets: memorySecrets(), guard: (command) => command })
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'echo')
  const { chat } = await newChat(client)
  const events = await collect(client, chat.id)
  const start = (text: string) =>
    client.request('turn.start', { ...{ id: randomUUID(), chatId: chat.id, accountId, model: 'echo' }, text })
  const waiting = () => client.request('decision.list', { status: 'waiting' })
  // What the question was, what the user answered, and the password in it: of words only, as a password manager makes
  // them, without the word "password" in the question, or in a sentence.
  const asked = [
    ['What are the login credentials for staging?', 'admin / sunshinedaisy', 'sunshinedaisy'],
    ['Which account should I sign in with on staging?', 'admin / subway-uncle-patio-frisk', 'subway-uncle-patio-frisk'],
    ['What is the password of the staging admin?', 'The password is moonlightdaisy.', 'moonlightdaisy'],
    // A token of letters only, and a code that was sent, with letters.
    ['Which token should the bot use?', 'xoxbsecretword', 'xoxbsecretword'],
    ['What is the code you received by email?', 'X7K9P2', 'X7K9P2'],
    // A password of words, each of which is a word of the file too: it goes where the whole answer is repeated, as in
    // the task of its question.
    ['How should I sign in to the admin panel?', 'user admin, purple monkey dishwasher', 'purple monkey dishwasher'],
  ] as const
  const reused = asked.slice(0, 5).map(([, , secret]) => secret)
  const turnIds: string[] = []
  const askAndAnswer = async (question: string, answer: string) => {
    await start(`ask ${question} | Ask me later`)
    await vi.waitFor(async () => expect(await waiting()).toHaveLength(1), { timeout: 20_000 })
    const [decision] = await waiting()
    await client.request('decision.answer', { id: decision?.id ?? '', answer })
    turnIds.push(decision?.turnId ?? '')
    await ended(events, turnIds.length)
  }
  for (const [question, answer] of asked) await askAndAnswer(question, answer)
  // An answer that is about no secret, which the file shows.
  await askAndAnswer('Which branch should the fix go to?', 'release-candidate')
  // A later task, the one that the file holds: the agent uses the passwords again.
  await start(`Try node scripts/login.js admin ${reused.join(' and then ')}`)
  await ended(events, turnIds.length + 1)
  expect(JSON.stringify(events)).toContain('subway-uncle-patio-frisk')

  const { text } = await client.request('diagnostics.collect', {})
  expect(text).toContain(
    `message: Try node scripts/login.js admin ${reused.map(() => '[hidden answer]').join(' and then ')}\n`,
  )
  for (const secret of reused) expect(text, secret).not.toContain(secret)

  // With the task of each question as the one of the file: its event shows no answer, and neither do the words of the
  // agent after it, "You said: admin / sunshinedaisy" or "You said: user admin, purple monkey dishwasher".
  const answeredIn = (file: string) => file.split('\n').filter((line) => line.includes('"decision.answered"'))
  for (const [at, [question, , secret]] of asked.entries()) {
    const ofQuestion = await client.request('diagnostics.collect', { turnId: turnIds[at] ?? null })
    expect(ofQuestion.text, question).toContain('"type":"decision.asked"')
    expect(answeredIn(ofQuestion.text), question).toEqual([expect.stringContaining('"answer":"[hidden answer]"')])
    expect(ofQuestion.text, question).not.toContain(secret)
  }
  const ofBranch = await client.request('diagnostics.collect', { turnId: turnIds.at(-1) ?? null })
  expect(answeredIn(ofBranch.text)).toEqual([expect.stringContaining('"answer":"release-candidate"')])
})

test('the home folder is ~ however a path writes it, and the folders and names of users go', () => {
  const who = { home: String.raw`C:\Users\Friend Name`, user: 'Friend', computer: 'FRIEND-LAPTOP.local' }
  const lines: [string, string][] = [
    [String.raw`cwd C:\Users\Friend Name\vecdo\worktrees\a`, String.raw`cwd ~\vecdo\worktrees\a`],
    [String.raw`{"cwd":"C:\\Users\\Friend Name\\vecdo-test"}`, String.raw`{"cwd":"~\\vecdo-test"}`],
    ['from c:/users/friend name/Desktop', 'from ~/Desktop'],
    ['/c/Users/Friend Name/.claude.json', '~/.claude.json'],
    // A link stays as it was written.
    ['file:///C%3A%5CUsers%5CFriend%20Name%5Cx', 'file:///~%5Cx'],
    [String.raw`TEMP C:\Users\FRIEND~1\AppData\Local\Temp`, String.raw`TEMP ~\AppData\Local\Temp`],
    [String.raw`C:\Users\Friend Names\x and C:\Users\Public\y`, String.raw`C:\Users\[user]\x and C:\Users\Public\y`],
    ['/home/someone/x, /Users/Shared/y', '/home/[user]/x, /Users/Shared/y'],
    ['signed in as Friend, a Friendship', 'signed in as [user], a Friendship'],
    // A space escaped like in Git Bash, a share, JSON within JSON, and the folders of WSL and of Linux on /var/home.
    [String.raw`cd /c/Users/Friend\ Name/proj`, 'cd ~/proj'],
    [String.raw`\\localhost\c$\Users\Friend Name\proj`, String.raw`\\localhost\~\proj`],
    [String.raw`{\"cwd\":\"C:\\\\Users\\\\Friend Name\\\\proj\"}`, String.raw`{\"cwd\":\"~\\\\proj\"}`],
    [
      String.raw`\\wsl.localhost\Ubuntu\home\friend\proj and /var/home/friend/x`,
      String.raw`\\wsl.localhost\Ubuntu\home\[user]\proj and /var/home/[user]/x`,
    ],
    // The folders that Claude Code names after a project, every sign as -.
    [
      String.raw`~\.claude\projects\C--Users-Friend-Name-vecdo-worktrees-a1`,
      String.raw`~\.claude\projects\~-vecdo-worktrees-a1`,
    ],
  ]
  for (const [line, shown] of lines) expect(redacted(line, [], who), line).toBe(shown)
  // The name of this computer, like in the prompt of Git Bash or in whoami.
  expect(redacted('friend@FRIEND-LAPTOP MINGW64 ~/proj; friend-laptop\\friend', [], who)).toBe(
    '[user]@[computer] MINGW64 ~/proj; [computer]\\[user]',
  )
  expect(
    redacted('/Users/friend/.claude/projects/-Users-friend-vecdo-a1 and -Users-friend2-x', [], {
      home: '/Users/friend',
    }),
  ).toBe('~/.claude/projects/~-vecdo-a1 and -Users-friend2-x')
  // A home that is only the root takes nothing out.
  expect(redacted(String.raw`C:\data and /data`, [], { home: 'C:\\', user: '' })).toBe(String.raw`C:\data and /data`)
  expect(redacted('/data', [], { home: '/', user: '' })).toBe('/data')
})

test('the names and emails of the accounts become their numbers, and email addresses and people of commits go', () => {
  const accounts = [
    { label: 'Aung Aung', email: 'aung@example.com', info: null },
    {
      label: 'Claude',
      email: null,
      info: { signedIn: true, email: 'Work.Me@Example.com', plan: null, models: [], limits: [] },
    },
  ]
  const who = { home: '/home/me', user: 'me', accounts }
  expect(redacted('The API key "Aung Aung" was not accepted; work.me@example.com signed in', [], who)).toBe(
    'The API key "account 1" was not accepted; account 2 signed in',
  )
  // A label that is a word of the file stays, like "Claude" in "Claude Code".
  expect(redacted('Claude Code ran', [], who)).toBe('Claude Code ran')
  expect(redacted('Author: Aung Aung <aung.aung@example.com>\nCo-authored-by: X <x@y.org>', [], who)).toBe(
    'Author: [person]\nCo-authored-by: [person]',
  )
  expect(redacted('ask tester@gmail.com; git@github.com:o/r.git; electron@39.2.0; @vecdo/engine@1.0.0', [], who)).toBe(
    'ask [email]; git@github.com:o/r.git; electron@39.2.0; @vecdo/engine@1.0.0',
  )
  // A label in other case, an email in a link, the name of the user in git as git blame and git config show it, and
  // the login that gh auth status shows.
  const people = { ...who, people: ['Mya Mya'] }
  expect(redacted('using aung aung now; ?login_hint=a.b%40outlook.com', [], people)).toBe(
    'using account 1 now; ?login_hint=[email]',
  )
  expect(redacted('^3c87aed (Mya Mya 2026-12-10 1) hi\nuser.name=Mya Mya', [], people)).toBe(
    '^3c87aed ([person] 2026-12-10 1) hi\nuser.name=[person]',
  )
  expect(redacted('✓ Logged in to github.com account aungaung99 (keyring)', [], who)).toBe(
    '✓ Logged in to github.com account [user] (keyring)',
  )
})

test('every kind of secret a log holds is hidden', () => {
  const who = { home: '/home/me', user: 'me' }
  const cases: [string, string][] = [
    ['https://alice:Pa55word99@github.com/o/r.git', 'https://alice:[hidden password]@github.com/o/r.git'],
    [`https://oauth2:glpat-${'abcd1234'.repeat(3)}@gitlab.com/o/r`, 'https://oauth2:[hidden key]@gitlab.com/o/r'],
    ['postgres://u:p@db/app', 'postgres://u:[hidden password]@db/app'],
    ['authorization: bearer abcdefghijklmnop1234', 'authorization: bearer [hidden key]'],
    ['AUTHORIZATION: basic YWxpY2U6c2VjcmV0', 'AUTHORIZATION: basic [hidden key]'],
    ['GET /?h=Bearer%20abcdefghijklmnop1234', 'GET /?h=Bearer%20[hidden key]'],
    ['Cookie: session=abc123; theme=dark', 'Cookie: [hidden key]'],
    ['Set-Cookie: id=a3fWa; Path=/; HttpOnly', 'Set-Cookie: [hidden key]; HttpOnly'],
    ['GET /cb?state=x&access_token=abcd1234efgh', 'GET /cb?state=x&access_token=[hidden key]'],
    ['GET /maps?key=abcdefgh&sig=12345678', 'GET /maps?key=[hidden key]&sig=[hidden key]'],
    ['PGPASSWORD=hunter2 psql -h db', 'PGPASSWORD=[hidden password] psql -h db'],
    ['MYSQL_PWD=abc mysql -u root', 'MYSQL_PWD=[hidden password] mysql -u root'],
    ['mysql -u root -pS3cret app', 'mysql -u root -p[hidden password] app'],
    ['curl -u alice:S3cret https://x.dev', 'curl -u alice:[hidden password] https://x.dev'],
    ['deploy --password=hunter2 --token abc123', 'deploy --password=[hidden password] --token [hidden password]'],
    [`NPM_TOKEN=npm_${'a1b2c3d4e5'.repeat(4).slice(0, 36)}`, 'NPM_TOKEN=[hidden key]'],
    [`HF_TOKEN=hf_${'aBcD1234'.repeat(5)}`, 'HF_TOKEN=[hidden key]'],
    [`ghr_${'A1b2C3d4'.repeat(5)} ASIAIOSFODNN7EXAMPLE`, '[hidden key] [hidden key]'],
    [`xoxe-1-${'abcdef1234'.repeat(2)}`, '[hidden key]'],
    [PEM, '[hidden key]'],
    [
      String.raw`{\"access_token\":\"ya29.a0AfH6SMB\",\"user\":\"x\"}`,
      String.raw`{\"access_token\":\"[hidden key]\",\"user\":\"x\"}`,
    ],
    [
      '{"connectionString":"Server=db;Password=x1","sid":"abc"}',
      '{"connectionString":"[hidden key]","sid":"[hidden key]"}',
    ],
    // A JWT cut after its second part, whose part tells an email and a name.
    ['eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0', '[hidden key]'],
    // The value after the name of a secret, outside of JSON too, like in ~/.aws/credentials, .npmrc or YAML.
    ['aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', 'aws_secret_access_key = [hidden key]'],
    [
      '//registry.npmjs.org/:_authToken=12345678-90ab-cdef-1234-567890abcdef',
      '//registry.npmjs.org/:_authToken=[hidden key]',
    ],
    ['development:\n  secret_key_base: 3b7cd727ee24e844', 'development:\n  secret_key_base: [hidden key]'],
    ["{'access_token': 'opaque-AbCdEf0123456789xyz'}", "{'access_token': [hidden key]}"],
    ['2→db_password=Sunshine2026', '2→db_password=[hidden password]'],
    [
      '{"otp": 482913, "pin": 1234, "max_tokens": 4096}',
      '{"otp": [hidden key], "pin": [hidden key], "max_tokens": 4096}',
    ],
    // What a user wrote, which masking.ts leaves, as it may be a sentence.
    [
      'the password for it is Sunshine! and the user is test',
      'the password for it is [hidden password] and the user is test',
    ],
    ['my password is sunshine', 'my password is [hidden password]'],
    ['စကားဝှက်က sunshine ပါ', 'စကားဝှက်က [hidden password] ပါ'],
    // Burmese has no space before the next word: the password ends where its letters begin.
    ['စကားဝှက်က sunshineပါ', 'စကားဝှက်က [hidden password]ပါ'],
    ['စကားဝှက်က hunter-two!ပါ၊ login ဝင်ပြီး စစ်ပေးပါ', 'စကားဝှက်က [hidden password]ပါ၊ login ဝင်ပြီး စစ်ပေးပါ'],
    ['admin ရဲ့ password က correcthorsebatteryပါ', 'admin ရဲ့ password က [hidden password]ပါ'],
    // A weak password right before ပါ or လို့, and one in the letters of another script with a digit.
    ['staging ရဲ့ password က sunshineပါ', 'staging ရဲ့ password က [hidden password]ပါ'],
    ['password ကို qwertလို့ ပြောင်းထားတယ်', 'password ကို [hidden password]လို့ ပြောင်းထားတယ်'],
    ['admin ရဲ့ password က Sunshine!ပါ', 'admin ရဲ့ password က [hidden password]ပါ'],
    ['the password for staging is パスワード123', 'the password for staging is [hidden password]'],
    // Not an English word that goes on in Burmese, nor what only stands for a password.
    ['password က resetလုပ်ဖို့ လိုတယ်', 'password က resetလုပ်ဖို့ လိုတယ်'],
    ['password က requiredပါ', 'password က requiredပါ'],
    // Code stays.
    [
      '$password = Read-Host -AsSecureString; token_type=bearer',
      '$password = Read-Host -AsSecureString; token_type=bearer',
    ],
  ]
  for (const [line, shown] of cases) expect(redacted(line, [], who), line).toBe(shown)
})

test('of a line of JSON its kind stays and every text is hidden of its secrets, then cut', () => {
  const hide = (text: string) => redacted(text, [], { home: String.raw`C:\Users\Friend`, user: 'Friend' })
  const line = JSON.stringify({
    type: 'user',
    session_id: 'abc-123',
    apiKeySource: 'none',
    usage: { input_tokens: 12, output_tokens: 34 },
    message: {
      content: [
        { type: 'tool_result', content: ENV_FILE, is_error: true },
        { type: 'tool_result', content: `cd C:\\Users\\Friend\\vecdo-test && ${'word '.repeat(200)}` },
      ],
    },
    headers: { Authorization: 'Bearer abc', 'x-api-key': 'abc', token_type: 'Bearer' },
    private_key: PEM,
    // Under the name of a secret every text is one, but counts and what only says something about it stay.
    tokens: { input: 1200, output: 340 },
    cookies: { session: 'abc', theme: 'dark' },
    auth: { type: 'oauth', code: 123456, refresh: 'xyz' },
  })
  const shown = JSON.parse(cleanedLine(line, hide))
  expect(shown.type).toBe('user')
  expect(shown.session_id).toBe('[hidden key]')
  expect(shown.apiKeySource).toBe('none')
  expect(shown.usage).toEqual({ input_tokens: 12, output_tokens: 34 })
  expect(shown.headers).toEqual({ Authorization: '[hidden key]', 'x-api-key': '[hidden key]', token_type: 'Bearer' })
  expect(shown.private_key).toBe('[hidden key]')
  expect(shown.tokens).toEqual({ input: 1200, output: 340 })
  expect(shown.cookies).toEqual({ session: '[hidden key]', theme: '[hidden key]' })
  expect(shown.auth).toEqual({ type: 'oauth', code: '[hidden key]', refresh: '[hidden key]' })
  const [env, long] = shown.message.content
  expect(env.content).toBe(
    [
      'DATABASE_URL=postgres://admin:[hidden password]@db.example.com:5432/app',
      'AWS_SECRET_ACCESS_KEY=[hidden key]',
      'STRIPE_SECRET_KEY=[hidden key]',
      'SESSION_SECRET=[hidden key]',
    ].join('\n'),
  )
  expect(long.content.startsWith(String.raw`cd ~\vecdo-test && word`)).toBe(true)
  expect(long.content.endsWith('…')).toBe(true)
  // In a line that failed, like this one with is_error, longer; in one that did not, only the start.
  expect(long.content.length).toBeLessThanOrEqual(301)
  const quiet = JSON.parse(cleanedLine(JSON.stringify({ type: 'user', content: 'word '.repeat(200) }), hide))
  expect(quiet.content.length).toBeLessThanOrEqual(121)
  const failedLine = JSON.parse(
    cleanedLine(JSON.stringify({ type: 'user', is_error: true, content: 'word '.repeat(200) }), hide),
  )
  expect(failedLine.content.length).toBeGreaterThan(200)
  expect(failedLine.content.length).toBeLessThanOrEqual(301)
  // A line that is no JSON, like a stack trace, is hidden and cut too.
  expect(cleanedLine(`at C:\\Users\\Friend\\x.js ${'y'.repeat(600)}`, hide)).toBe(String.raw`at ~\x.js …`)
})

test('a field is secret by its name, not by what only says something about a secret', () => {
  for (const name of ['access_token', 'clientSecret', 'DB_PASSWORD', 'sessionId', 'sid', 'pass', 'auth', 'key']) {
    expect(isSecretName(name), name).toBe(true)
  }
  for (const name of ['private_key', 'accessKey', 'connectionString', 'Set-Cookie', 'x-api-key']) {
    expect(isSecretName(name), name).toBe(true)
  }
  for (const name of ['apiKeySource', 'token_type', 'keyHint', 'author', 'passed', 'monkey', 'type', 'turnId']) {
    expect(isSecretName(name), name).toBe(false)
  }
})

// The probes of the re-check of #177 by the main session: each line goes through the steps of a line of a log, the
// line itself and then the whole file. Not in it, as the re-check left them: base64 of a key, and the names of
// repositories in their links.
const FRIEND = { home: '/Users/friend', user: 'friend', computer: 'Friends-MacBook-Pro.local', people: ['Friend Name'] }
const FRIEND_ON_WINDOWS = { ...FRIEND, home: String.raw`C:\Users\Friend`, user: 'Friend', computer: 'FRIEND-PC' }
const FRIENDS_ACCOUNTS = [
  { label: 'Work Max', email: 'friend.work@example.com', info: null },
  {
    label: 'Claude',
    email: null,
    info: { signedIn: true, email: 'friend.personal@gmail.com', plan: null, models: [], limits: [] },
  },
]
const inTheFile = (line: string, who = FRIEND, answers: string[] = [], passwords: string[] = []) => {
  const hide = (text: string) => redacted(text, [], { ...who, accounts: FRIENDS_ACCOUNTS, answers, passwords })
  return redacted(cleanedLine(line, hide), [], who)
}
const toolResult = (content: string, failed = false) =>
  JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content, is_error: failed }] } })
const bashCommand = (command: string) =>
  JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command } }] } })
// Webhooks made of pieces, as the push protection of GitHub would take a whole one in a file for a real one.
const SLACK_HOOK = ['https://hooks.slack.com/services', 'T024BE7LD', 'B01234ABCDE', 'Zq8xVb3nM4kL9pR2tY6wE1uI'].join(
  '/',
)
const DISCORD_HOOK = ['https://discord.com/api/webhooks', '123456789012345678', 'AbCdEf0123'.repeat(6)].join('/')
const OFFICE_HOOK = [
  'https://contoso.webhook.office.com/webhookb2',
  'abc-123@def',
  'IncomingWebhook',
  '0a1b2c',
  'd3e4f5',
].join('/')
const KEY_LINES = [
  'MIIEowIBAAKCAQEAu1SU1LfVLPHCozMxH2Mo4lgOEePzNm0tRgeLezV6ffAt0gun',
  'VTLw7onLRnrq0/IzW7yWR7QkrmBL7jTKEn5u+qKhbwKfBstIs+bMY2Zkp18gnTxK',
  'LxoS2tFczGkPLPgizskuemMghRniWaoLcyehkd3qqGElvW/VDL5AaWTg0nLVkjRo',
]

test('what the re-check found goes: links without a user, webhooks, pairs, cookie jars, :=, key ends, the user', () => {
  const gone: [line: string, secret: string, who?: typeof FRIEND, answers?: string[]][] = [
    ['REDIS_URL=redis://:S3cretRedisPass@cache.example.com:6379/0', 'S3cretRedisPass'],
    [JSON.stringify({ env: { REDIS_URL: 'redis://:S3cretRedisPass@cache:6379' } }), 'S3cretRedisPass'],
    [toolResult('REDIS_URL=redis://:S3cretRedisPass@localhost:6379'), 'S3cretRedisPass'],
    [toolResult('redis://:pw@h'), ':pw@'],
    [toolResult('rediss://default:S3cretRedisPass@cache:6379'), 'S3cretRedisPass'],
    [toolResult(`SLACK_WEBHOOK_URL=${SLACK_HOOK}`), 'Zq8xVb3nM4'],
    [toolResult(`curl -X POST ${DISCORD_HOOK} -d x`), 'AbCdEf0123'],
    [toolResult(`POST ${OFFICE_HOOK}`), 'IncomingWebhook'],
    [
      toolResult(
        '[{"name":"DB_PASSWORD","value":"Hunter2Hunter2"},{"name":"OPENAI_API_KEY","value":"opaque0123456789abcdef"}]',
      ),
      'Hunter2Hunter2',
    ],
    [
      JSON.stringify({ type: 'item.completed', env: [{ name: 'DB_PASSWORD', value: 'Hunter2Hunter2' }] }),
      'Hunter2Hunter2',
    ],
    [toolResult('env:\n- name: DB_PASSWORD\n  value: Hunter2Hunter2\n'), 'Hunter2Hunter2'],
    [toolResult('{"headers":[{"name":"Cookie","value":"session=q8Zx3vB7nM2kL9pR4tY6wE1u"}]}'), 'q8Zx3vB7nM2k'],
    [
      toolResult(
        '# Netscape HTTP Cookie File\n.example.com\tTRUE\t/\tTRUE\t1893456000\tsession\tq8Zx3vB7nM2kL9pR4tY6wE1u',
        true,
      ),
      'q8Zx3vB7nM2k',
    ],
    [JSON.stringify({ cookies: [{ name: 'session', value: 'q8Zx3vB7nM2kL9pR4tY6wE1u' }] }), 'q8Zx3vB7nM2k'],
    [toolResult('\tpassword := "Hunter2Hunter2"\n'), 'Hunter2Hunter2'],
    [toolResult('\tapiKey := "opaque0123456789abcdef"\n'), 'opaque0123456789abcdef'],
    [toolResult('DB_PASSWORD=pa,ss;word99\n'), 'ss;word99'],
    [toolResult('password: >-\n  Hunter2Hunter2\n'), 'Hunter2Hunter2'],
    [toolResult('api_key:\n  opaque0123456789abcdef\n'), 'opaque0123456789abcdef'],
    [JSON.stringify({ type: 'tool_use', input: { verification_code: 482913 } }), '482913'],
    // The ends of keys, with the numbers of the lines of a file tool or of grep -n in front, and a long PGP block.
    [
      toolResult(
        [...KEY_LINES.map((line, n) => `    ${n + 20}→${line}`), '    23→-----END RSA PRIVATE KEY-----'].join('\n'),
        true,
      ),
      'MIIEowIBAAKCAQEAu1SU1',
    ],
    [
      toolResult(
        [...KEY_LINES.map((line, n) => `${n + 20}:${line}`), '23:-----END RSA PRIVATE KEY-----'].join('\n'),
        true,
      ),
      'MIIEowIBAAKCAQEAu1SU1',
    ],
    [
      toolResult(
        [
          '-----BEGIN PGP PRIVATE KEY BLOCK-----',
          '',
          ...Array.from({ length: 140 }, () => KEY_LINES[0]),
          '-----END PGP PRIVATE KEY BLOCK-----',
        ].join('\n'),
        true,
      ),
      'MIIEowIBAAKCAQEAu1SU1',
    ],
    [toolResult('AGE-SECRET-KEY-1QYQSZQGPQYQSZQGPQYQSZQGPQYQSZQGPQYQSZQGPQYQSZQGPQYQS3HX8TL'), 'QYQSZQGPQYQSZQGP'],
    [toolResult('secret GOCSPX-AbCdEfGhIjKlMnOpQrStUvWxYz12'), 'GOCSPX-AbCdEf'],
    [toolResult('{"note":"\\u0073k-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz012345"}', true), 'k-ant-api03-AbCdEf'],
    [toolResult('GET /cb?state=%7B%22api_key%22%3A%22opaque0123456789abcdef%22%7D'), 'opaque0123456789abcdef'],
    [bashCommand('curl -H "X-Token: Bearer abc123def456" https://x.dev'), 'abc123def456'],
    [toolResult('ပတ်စ်ဝဒ်က Sunshine2026 ပါ'), 'Sunshine2026'],
    // An answer about a secret by its words, as a later command uses only the password of "admin / Sunshine2026".
    [bashCommand('node scripts/login.js admin Sunshine2026'), 'Sunshine2026', FRIEND, ['admin / Sunshine2026']],
    // Who the user is: the folders of Claude Code, also in an error of Vecdo, and home folders in links.
    [toolResult('Wrote /Users/friend/.claude/projects/-Users-friend-vecdo-worktrees-abc/123.jsonl'), '-friend-'],
    [
      toolResult(String.raw`C:\Users\Friend\.claude\projects\C--Users-Friend-vecdo-worktrees-abc`),
      '-Friend-',
      FRIEND_ON_WINDOWS,
    ],
    [
      JSON.stringify({
        type: 'turn.failed',
        reason: 'other',
        message:
          'Work Max already has conversations for this folder in /Users/friend/.claude/projects/-Users-friend-vecdo-worktrees-a1. Move them away to continue.',
      }),
      '-friend-',
    ],
    [toolResult('GET /open?path=%252FUsers%252Ffriend%252Fproj'), 'friend'],
    [toolResult('ls ~friend/proj; HOME=/Users/friend; /USERS/FRIEND/proj'), 'friend'],
    [toolResult('file:///Users/friend/My%20Secret%20Plans/x.md'), '/Users/friend'],
    [toolResult('From: "Aung Dev" <aung.dev@gmail.com>'), 'Aung Dev'],
  ]
  for (const [line, secret, who, answers] of gone) expect(inTheFile(line, who, answers), line).not.toContain(secret)
})

test('what helps to find a problem stays: hashes, ids, code, keys of a keyboard, paths of packages and git remotes', () => {
  const kept: [line: string, text: string][] = [
    [
      toolResult('commit 3c87aed4b1d2e5f60718293a4b5c6d7e8f901234 fixed it'),
      '3c87aed4b1d2e5f60718293a4b5c6d7e8f901234',
    ],
    [
      toolResult('image node@sha256:9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08 pulled'),
      '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
    ],
    [
      toolResult('"integrity": "sha512-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abc=="'),
      'sha512-AbCd',
    ],
    [toolResult('const token = response.data.token'), 'response.data.token'],
    [toolResult('const password = form.get("password")'), 'form.get'],
    [
      JSON.stringify({
        type: 'assistant',
        message: {
          content: [
            {
              type: 'tool_use',
              name: 'Edit',
              input: {
                old_string: 'if (token.expired) refresh()',
                new_string: 'if (token.isExpired()) await refresh()',
              },
            },
          ],
        },
      }),
      'token.isExpired()',
    ],
    ["Error: ENOENT: no such file or directory, open '/Users/friend/proj/.env'", "open '~/proj/.env'"],
    [
      JSON.stringify({
        type: 'result',
        request_id: 'req_011CUaZ8xL1mN2',
        uuid: '0b8c9d1e-2f3a-4b5c-8d9e-0f1a2b3c4d5e',
      }),
      '0b8c9d1e-2f3a-4b5c-8d9e-0f1a2b3c4d5e',
    ],
    [JSON.stringify({ type: 'tool_use', input: { key: 'Enter' } }), 'Enter'],
    [
      JSON.stringify({ type: 'system', subtype: 'init', session_id: '0b8c9d1e-2f3a-4b5c-8d9e-0f1a2b3c4d5e' }),
      '0b8c9d1e-2f3a-4b5c-8d9e-0f1a2b3c4d5e',
    ],
    [
      '    at run (/Users/friend/proj/node_modules/.pnpm/react-dom@18.2.0_react@18.2.0/node_modules/react-dom/cjs/x.js:123:45)',
      'react-dom@18.2.0_react@18.2.0/node_modules/react-dom',
    ],
    [toolResult('origin\tgit@github.com:o/r.git (fetch)'), 'git@github.com:o/r.git'],
    [toolResult('Bearer token expired at 2026-12-10, signing in again'), 'Bearer token expired'],
    // What the re-check of c97ca60 found: the tab before git@ in JSON within a text, the name of a pair, the words
    // from: and to: of code, a map of YAML under a name like tokens:, a sentence after a header named like a token, a
    // link as it was written, Burmese after the word for password, a count of an .env file, and pairs without a secret.
    [toolResult('{"remote":"origin\\tgit@github.com:o/r.git"}'), 'git@github.com:o/r.git'],
    [toolResult('[{"name":"DB_PASSWORD","value":"Hunter2Hunter2"}]'), 'DB_PASSWORD'],
    [
      toolResult('function move(from: Point<number>, to: Point<number>): void {}'),
      'from: Point<number>, to: Point<number>',
    ],
    [toolResult('Changed the type to: Array<string>'), 'to: Array<string>'],
    [toolResult('tokens:\n  input: 1200\n  output: 340'), 'input: 1200'],
    [toolResult('auth:\n  provider: github\n  callback: /auth/callback'), 'provider: github'],
    [toolResult('oauth: token received from the server'), 'token received from the server'],
    [toolResult('GET /search?q=a%20b%2Fc&page=2'), 'q=a%20b%2Fc&page=2'],
    [toolResult('ပတ်စ်ဝဒ် ပြောင်းတဲ့ စာမျက်နှာ ထည့်ပေးပါ'), 'ပတ်စ်ဝဒ် ပြောင်းတဲ့ စာမျက်နှာ ထည့်ပေးပါ'],
    [toolResult('login page မှာ password ပြောင်းလို့ရအောင် လုပ်ပေး'), 'password ပြောင်းလို့ရအောင် လုပ်ပေး'],
    [toolResult('PASSWORD_HASH_ROUNDS=100000'), 'PASSWORD_HASH_ROUNDS=100000'],
    [toolResult('[{"name":"color","value":"red"},{"Key":"team","Value":"web"}]'), 'red'],
    [toolResult('env:\n- name: COLOR\n  value: red\n'), 'value: red'],
    [bashCommand('aws ssm put-parameter --name /app/color --value red'), '--value red'],
    [bashCommand('gh pr create --title x --body "Fixes the login"'), 'Fixes the login'],
    [bashCommand('scp -r dist root@10.0.0.5:/srv/app2'), 'root@10.0.0.5:/srv/app2'],
    [
      toolResult('see https://host:8080/x@y and http://[::1]:8080/a@b now'),
      'https://host:8080/x@y and http://[::1]:8080/a@b',
    ],
  ]
  for (const [line, text] of kept) expect(inTheFile(line), line).toContain(text)
  // And as it was written, sign for sign.
  const same = [
    '[{"name":"color","value":"red"},{"Key":"team","Value":"web"}]',
    'tokens:\n  input: 1200\n  output: 340',
    'auth:\n  provider: github\n  callback: /auth/callback',
    'function move(from: Point<number>, to: Point<number>): void {}',
    'GET /search?q=a%20b%2Fc&page=2',
    'origin\tgit@github.com:o/r.git (fetch)',
    String.raw`{"remote":"origin\tgit@github.com:o/r.git"}`,
  ]
  for (const line of same) expect(redacted(line, [], FRIEND), line).toBe(line)
})

test('what the re-check of c97ca60 found goes: passwords of words, emails in paths of Windows, pairs, commas, rare forms', () => {
  const onWindows = FRIEND_ON_WINDOWS
  const gcloud = String.raw`C:\Users\Friend\AppData\Roaming\gcloud\legacy_credentials\aung.dev@gmail.com\adc.json`
  const zapier = ['https://hooks.zapier.com/hooks/catch', '1234567', 'abcdefg'].join('/')
  const teams = ['https://outlook.office.com/webhook', '0a1b2c3d-1111@abc', 'IncomingWebhook', 'a1b2c3d4e5', 'f6a7']
  const googleKey = `AIza${'Sy0123456789abcdefghijklmnopqrstu_-'.slice(0, 35)}`
  const gone: [line: string, secret: string, who?: typeof FRIEND][] = [
    // A password of words with dots between them, which is no property of code after a colon or in quotes.
    [toolResult('password: correct.horse.battery'), 'correct.horse.battery'],
    [toolResult('  db_password: Correct.Horse.Battery'), 'Correct.Horse.Battery'],
    [toolResult('    password = "correct.horse.battery"'), 'correct.horse.battery'],
    [toolResult('\tpassword := "Correct.Horse.Battery"'), 'Correct.Horse.Battery'],
    [toolResult('the password is Correct.Horse.Battery'), 'Correct.Horse.Battery'],
    [toolResult('{"password":"correct.horse.battery"}'), 'correct.horse.battery'],
    // An email right after the \ of a path of Windows, like the folder that gcloud names after an account, also in JSON
    // within a text, where the \ is written twice, and with a name that starts like the t of a tab.
    [toolResult(gcloud), 'aung.dev@gmail.com', onWindows],
    [toolResult(JSON.stringify({ path: gcloud })), 'aung.dev@gmail.com', onWindows],
    [`Error: EPERM ${gcloud}`, 'aung.dev@gmail.com', onWindows],
    [
      toolResult(String.raw`dir "C:\Users\Friend\Documents\Outlook Files\aung.dev@contoso.com.pst"`),
      'aung.dev@contoso',
      onWindows,
    ],
    [
      toolResult(String.raw`{"path":"C:\\Users\\Friend\\mail\\tom.dev@gmail.com\\inbox"}`),
      'tom.dev@gmail.com',
      onWindows,
    ],
    [toolResult(String.raw`C:\Users\Friend\mail\tom.dev@gmail.com\inbox`), 'om.dev@gmail.com', onWindows],
    [toolResult('{"out":"a\\nbob@example.com"}'), 'bob@example.com'],
    // A pair of a name and a value in more forms: AWS SSM, Postman, tags, CloudFormation, the value before its name, a
    // number, quotes in YAML, and as a command takes them.
    [
      toolResult(
        '{"Parameters":[{"Name":"/prod/db/password","Type":"SecureString","Value":"Hunter2Hunter2","Version":1}]}',
      ),
      'Hunter2Hunter2',
    ],
    [toolResult('[{"Name":"/prod/db/password","Value":"Hunter2Hunter2"}]'), 'Hunter2Hunter2'],
    [toolResult('{"values":[{"key":"db_password","value":"Hunter2Hunter2","enabled":true}]}'), 'Hunter2Hunter2'],
    [toolResult('[{"Key":"DB_PASSWORD","Value":"Hunter2Hunter2"}]'), 'Hunter2Hunter2'],
    [toolResult('[{"ParameterKey":"DBPassword","ParameterValue":"Hunter2Hunter2"}]'), 'Hunter2Hunter2'],
    [
      JSON.stringify({ type: 'x', Parameters: [{ ParameterKey: 'DBPassword', ParameterValue: 'Hunter2Hunter2' }] }),
      'Hunter2Hunter2',
    ],
    [toolResult('[{"value":"Hunter2Hunter2","name":"DB_PASSWORD"}]'), 'Hunter2Hunter2'],
    [JSON.stringify({ type: 'x', env: [{ value: 'Hunter2Hunter2', name: 'DB_PASSWORD' }] }), 'Hunter2Hunter2'],
    [JSON.stringify({ type: 'x', item: { name: 'otp', value: 482913 } }), '482913'],
    [toolResult('- name: "DB_PASSWORD"\n  value: "Hunter2Hunter2"'), 'Hunter2Hunter2'],
    [
      bashCommand(
        'aws cloudformation deploy --parameter-overrides ParameterKey=DBPassword,ParameterValue=Hunter2Hunter2',
      ),
      'Hunter2Hunter2',
    ],
    [
      bashCommand('aws ssm put-parameter --name "/prod/db/password" --type SecureString --value "Hunter2Hunter2"'),
      'Hunter2Hunter2',
    ],
    [bashCommand('gh secret set DB_PASSWORD --body "Hunter2Hunter2"'), 'Hunter2Hunter2'],
    // A comma in a password, after export, ENV of a Dockerfile, in the list and the map of Compose, and in docker inspect.
    [toolResult('export DB_PASSWORD=pa,ss99word\n'), 'ss99word'],
    [toolResult('ENV DB_PASSWORD=pa,ss99word\n'), 'ss99word'],
    [toolResult('    environment:\n      - DB_PASSWORD=pa,ss99word\n'), 'ss99word'],
    [toolResult('    environment:\n      DB_PASSWORD: pa,ss99word\n'), 'ss99word'],
    [toolResult('"Env": ["DB_PASSWORD=pa,ss;word99", "PATH=/usr/bin"]'), 'ss;word99'],
    // A login after the address of a server by its number.
    [toolResult('use root@10.0.0.5, Hunter2Hunter2 to get in'), 'Hunter2Hunter2'],
    // Rare forms: the end of a key as grep -rn shows it, webhooks with the \/ of JSON, of Zapier, of Teams with its old
    // address and of Google Chat, an email written with %2540 or \u0040, and the folder that Claude Code names in WSL.
    [
      toolResult(
        [
          ...KEY_LINES.map((line, n) => `keys/id_rsa:${n + 20}:${line}`),
          'keys/id_rsa:23:-----END RSA PRIVATE KEY-----',
        ].join('\n'),
        true,
      ),
      'MIIEowIBAAKCAQEAu1SU1',
    ],
    [toolResult(`{"webhook":"${SLACK_HOOK.replaceAll('/', String.raw`\/`)}"}`), 'Zq8xVb3nM4'],
    [toolResult(`curl -X POST ${zapier}/ -d x`), 'abcdefg'],
    [toolResult(`POST ${teams.join('/')}`), 'IncomingWebhook/a1b2c3d4e5'],
    [
      toolResult(`https://chat.googleapis.com/v1/spaces/AAAAxyz/messages?key=${googleKey}&token=abcDEF123ghiJKL456`),
      'abcDEF123ghiJKL456',
    ],
    [toolResult('GET /invite?email=aung.dev%2540gmail.com'), 'aung.dev'],
    [toolResult(String.raw`mail aung.dev\u0040gmail.com`), 'aung.dev'],
    [toolResult('/home/friend/.claude/projects/-home-friend-proj/x.jsonl'), 'friend', { ...onWindows, user: 'friend' }],
  ]
  for (const [line, secret, who] of gone) expect(inTheFile(line, who), line).not.toContain(secret)

  // Of a pair only the value goes: its name stays, and the JSON is still JSON.
  const pairs: [string, string][] = [
    ['[{"name":"DB_PASSWORD","value":"Hunter2Hunter2"}]', '[{"name":"DB_PASSWORD","value":"[hidden key]"}]'],
    [
      '{"Parameters":[{"Name":"/prod/db/password","Type":"SecureString","Value":"Hunter2Hunter2","Version":1}]}',
      '{"Parameters":[{"Name":"/prod/db/password","Type":"SecureString","Value":"[hidden key]","Version":1}]}',
    ],
    [
      '[{"ParameterKey":"DBPassword","ParameterValue":"Hunter2Hunter2"}]',
      '[{"ParameterKey":"DBPassword","ParameterValue":"[hidden key]"}]',
    ],
    ['[{"value":"Hunter2Hunter2","name":"DB_PASSWORD"}]', '[{"value":"[hidden key]","name":"DB_PASSWORD"}]'],
    [
      String.raw`{\"name\":\"DB_PASSWORD\",\"value\":\"Hunter2Hunter2\"}`,
      String.raw`{\"name\":\"DB_PASSWORD\",\"value\":\"[hidden key]\"}`,
    ],
    ['- name: "DB_PASSWORD"\n  value: "Hunter2Hunter2"', '- name: "DB_PASSWORD"\n  value: [hidden key]'],
    ['password: >-\n  Hunter2Hunter2\n  more\nnext: 1', 'password: >-\n  [hidden key]\nnext: 1'],
    ['api_key:\n  opaque0123456789abcdef\nnext: 1', 'api_key:\n  [hidden key]\nnext: 1'],
    ['gh secret set DB_PASSWORD --body "Hunter2Hunter2"', 'gh secret set DB_PASSWORD --body [hidden key]'],
    // A key in a link is hidden once.
    [`GET /maps?key=${googleKey}&x=1`, 'GET /maps?key=[hidden key]&x=1'],
    // The people of a mail, not what code names from: and to:.
    ['From: "Aung Dev" <aung.dev@gmail.com>\nTo: Bo <bo@example.com>', 'From: [person]\nTo: [person]'],
  ]
  for (const [line, shown] of pairs) expect(redacted(line, [], FRIEND), line).toBe(shown)
  const inJson = JSON.parse(
    inTheFile(JSON.stringify({ type: 'x', env: [{ name: 'DB_PASSWORD', value: 'Hunter2Hunter2' }] })),
  )
  expect(inJson.env).toEqual([{ name: 'DB_PASSWORD', value: '[hidden key]' }])
})

test('what the check of 910402d found goes: a pair with fields between, what says it is sensitive, pw in a link, set lines', () => {
  // The secret of az keyvault secret show, whose "tags": {} stands between the name and the value, and an output of
  // Terraform, which says of its value that it is a secret, whatever its name: on one line and as the two print them.
  const vault = {
    attributes: { enabled: true },
    contentType: null,
    id: 'https://kv.vault.azure.net/secrets/db-password/0a1b',
    name: 'db-password',
    tags: {},
    value: 'Hunter2Hunter2',
  }
  const outputs = {
    admin_login: { sensitive: true, type: 'string', value: 'Hunter2Hunter2' },
    region: { sensitive: false, type: 'string', value: 'eu-west-1' },
    port: { sensitive: false, type: 'number', value: 5432 },
  }
  const gone: [line: string, secret: string][] = [
    ['{"name":"db-password","tags":{},"value":"Hunter2Hunter2"}', 'Hunter2Hunter2'],
    ['{"name":"db-password","tags":{"env":"prod"},"contentType":null,"value":"Hunter2Hunter2"}', 'Hunter2Hunter2'],
    ['{"Name":"db-password","Labels":["a","b"],"Version":3,"Value":"Hunter2Hunter2"}', 'Hunter2Hunter2'],
    [JSON.stringify(vault), 'Hunter2Hunter2'],
    [JSON.stringify(vault, null, 2), 'Hunter2Hunter2'],
    [JSON.stringify(JSON.stringify(vault)), 'Hunter2Hunter2'],
    // In JSON within JSON too, with texts between the name and the value.
    [
      String.raw`{\"name\":\"db-password\",\"contentType\":\"text/plain\",\"enabled\":true,\"tags\":{},\"value\":\"Hunter2Hunter2\"}`,
      'Hunter2Hunter2',
    ],
    [JSON.stringify(outputs), 'Hunter2Hunter2'],
    [JSON.stringify(outputs, null, 2), 'Hunter2Hunter2'],
    [JSON.stringify(JSON.stringify(outputs)), 'Hunter2Hunter2'],
    // A password in a link under a short name.
    ['GET /login?user=admin&pw=Hunter2Hunter2', 'Hunter2Hunter2'],
    ['https://staging.example.com/cb?next=/home&pw=Hunter2Hunter2#top', 'Hunter2Hunter2'],
    // A line that sets a name to a value with a comma or a semicolon: after the set of cmd.exe, with a name in small
    // letters, with spaces around the =, and in an INI file.
    ['set DB_PASSWORD=pa,ss99word', 'ss99word'],
    ['db_password=pa,ss99word', 'ss99word'],
    ['SET db_password=pa,ss99word', 'ss99word'],
    ['DB_PASSWORD = pa,ss99word', 'ss99word'],
    ['[client]\nuser = root\npassword = pa;ss99word\n', 'ss99word'],
    ['      - api_token=abc,def456ghi', 'def456ghi'],
    // Words with dots after the key of a properties file, and after a name of two words.
    ['spring.datasource.password=correct.horse.battery', 'correct.horse.battery'],
    ['     4\tdb.password=correct.horse.battery', 'correct.horse.battery'],
    ['client secret = correct.horse.battery', 'correct.horse.battery'],
  ]
  for (const [line, secret] of gone) expect(redacted(line, [], FRIEND), line).not.toContain(secret)
  // And as a line of JSON of a CLI, in which only the value goes.
  const parsed = JSON.parse(inTheFile(JSON.stringify({ type: 'x', secret: vault, outputs })))
  expect(parsed.secret).toMatchObject({ name: 'db-password', tags: {}, value: '[hidden key]' })
  expect(parsed.outputs).toEqual({ ...outputs, admin_login: { ...outputs.admin_login, value: '[hidden key]' } })

  // Only the value goes, and what stands around it stays as it was written.
  const shown: [string, string][] = [
    [
      '{"name":"db-password","tags":{},"value":"Hunter2Hunter2"}',
      '{"name":"db-password","tags":{},"value":"[hidden key]"}',
    ],
    [
      String.raw`{\"name\":\"db-password\",\"tags\":{},\"value\":\"Hunter2Hunter2\"}`,
      String.raw`{\"name\":\"db-password\",\"tags\":{},\"value\":\"[hidden key]\"}`,
    ],
    [
      '{"admin_login":{"sensitive":true,"type":"string","value":"Hunter2Hunter2"}}',
      '{"admin_login":{"sensitive":true,"type":"string","value":"[hidden key]"}}',
    ],
    ['GET /login?user=admin&pw=Hunter2Hunter2', 'GET /login?user=admin&pw=[hidden key]'],
    ['set DB_PASSWORD=pa,ss99word', 'set DB_PASSWORD=[hidden password]'],
    ['db_password=pa,ss99word\nport=5432', 'db_password=[hidden password]\nport=5432'],
    // Also after its object or section, where the start of the value alone would leave the rest to be read.
    ['config.db_password=pa,ss99word\nport=5432', 'config.db_password=[hidden password]\nport=5432'],
    ['self.db_password = pa;ss99word', 'self.db_password = [hidden password]'],
  ]
  for (const [line, hidden] of shown) expect(redacted(line, [], FRIEND), line).toBe(hidden)

  // What only looks like these stays: a pair and an output without a secret, a short word in a link, a tag and a list
  // of schemes with a comma, an argument with a comma after it, and a property that code assigns.
  const same = [
    '{"name":"region","tags":{},"value":"eu-west-1"}',
    '{"region":{"sensitive":false,"type":"string","value":"eu-west-1"}}',
    '{"port":{"sensitive":false,"type":"number","value":5432}}',
    'https://x.dev/cb?pw=1&next=/home',
    'Key=team,Value=web',
    'auth=basic,digest',
    'this.password=req.body.password',
    '    self.token=response.data.token',
    'user.password = req.body.password',
    'if (user.password=req.body.password) {',
  ]
  for (const line of same) expect(redacted(line, [], FRIEND), line).toBe(line)
  expect(redacted('connect(host=h, password=pw, port=p)', [], FRIEND)).toContain(', port=p)')
})

test('an answer that is a server or a file is no password, and a password goes with the \\ of a shell before its signs', () => {
  // One word about a login that has a digit, as a password does, but names a server or a file: it stays in the file.
  const kept: [question: string, answer: string, said: string][] = [
    ['Which URL should the login callback use?', 'localhost:3000', 'Server listening on http://localhost:3000'],
    ['Which host has the login page?', 'staging-02.example.com', 'curl https://staging-02.example.com/login'],
    ['Which host has the login page?', 'db-2.internal', 'psql -h db-2.internal app'],
    ['Which file has the login form?', 'login2.ts', 'Read src/login2.ts'],
    ['Which file has the login form?', 'src/login2.ts', 'Read src/login2.ts'],
    ['Which file holds the credentials?', 'config/secrets2.yml', 'cat config/secrets2.yml'],
  ]
  for (const [title, answer, said] of kept) {
    const told = secretAnswers([answered('question', title, ['Ask me later'], answer)])
    expect(told.answers, title).toEqual([answer])
    expect(redacted(said, [], { ...FRIEND, ...told }), answer).toBe(said)
  }
  // The answer to a question for the password itself goes, whatever it looks like, and so does a password with dots.
  const gone: [question: string, answer: string, said: string, shown: string][] = [
    [
      'What is the password of the test user?',
      'localhost:3000',
      'login admin localhost:3000 now',
      'login admin [hidden answer] now',
    ],
    [
      'What is the password of the test user?',
      'Pa55.word',
      'login admin Pa55.word now',
      'login admin [hidden answer] now',
    ],
    [
      'What are the login credentials for staging?',
      'admin / Pa55.word.com',
      'curl -u admin:Pa55.word.com https://x.dev',
      'curl -u admin:[hidden answer] https://x.dev',
    ],
    // A login whose password looks like a file goes as the two together.
    [
      'What are the login credentials for staging?',
      'admin / hunter2.ts',
      'curl -u admin:hunter2.ts https://x.dev',
      'curl -u [hidden answer] https://x.dev',
    ],
    // As a shell takes a password of words or with signs: a \ before each space and sign, also in JSON, where it is two.
    [
      'What is the passphrase of the key?',
      'correct horse battery staple',
      String.raw`echo correct\ horse\ battery\ staple | ssh-add -`,
      'echo [hidden answer] | ssh-add -',
    ],
    [
      'What is the passphrase of the key?',
      'correct horse battery staple',
      JSON.stringify({ command: String.raw`echo correct\ horse\ battery\ staple | ssh-add -` }),
      '{"command":"echo [hidden answer] | ssh-add -"}',
    ],
    [
      'What is the password of the test user?',
      'Pa$$ word!9',
      String.raw`node login.js admin Pa\$\$\ word\!9 --once`,
      'node login.js admin [hidden answer] --once',
    ],
    [
      'What is the password of the test user?',
      'Pa$$ word!9',
      'login admin "Pa$$ word!9"',
      'login admin "[hidden answer]"',
    ],
  ]
  for (const [title, answer, said, shown] of gone) {
    const told = secretAnswers([answered('question', title, ['Ask me later'], answer)])
    expect(redacted(said, [], { ...FRIEND, ...told }), `${answer} in ${said}`).toBe(shown)
  }
})

const PERMISSION = ['Allow', 'Allow for this task', 'Always allow in this project', "Don't allow"]
const answered = (
  category: Decision['category'],
  title: string,
  options: string[],
  answer: string,
  detail: string | null = null,
): Decision => ({
  ...{ id: randomUUID(), chatId: randomUUID(), turnId: randomUUID(), accountId: randomUUID() },
  ...{ category, title, detail, about: null, multiple: false, status: 'answered', answer, createdAt: 1, answeredAt: 2 },
  ...{ byVecdo: false, byDecider: false, deciding: false, trash: null, also: [], consequence: null },
  options: options.map((label) => ({ label, description: null })),
})

test('of the answers, those about a secret count, and of these only what looks like a secret is hidden', () => {
  const decisions: Decision[] = [
    answered('question', 'What is the password of the staging admin?', ['Ask me later'], 'Sunshine2026'),
    // What was chosen is no secret: the Allow of a permission, the name of an app, a label with a comma.
    answered(
      'secret',
      'Read a password from the keychain?',
      PERMISSION,
      'Allow',
      'security find-generic-password -s x',
    ),
    answered('question', 'Which password manager do you use?', ['Bitwarden', '1Password'], 'Bitwarden'),
    answered('question', 'Should I keep the API key in 1Password?', ['Yes, use 1Password', 'No'], 'Yes, use 1Password'),
    // But an option that is a password itself.
    answered(
      'question',
      'Which of these passwords is the one of staging?',
      ['Starlight2028', 'Sunrise2029'],
      'Starlight2028',
    ),
    // A code that was sent, and an answer as a sentence.
    answered('question', 'What is the 2FA code?', [], '482913'),
    answered('question', 'Which login should the tests use?', ['Ask me later'], 'The password is Moonlight2027.'),
    answered(
      'question',
      'Should the login page remember the user?',
      ['Yes', 'No'],
      "No, that's not needed. Do the reset first.",
    ),
    // Not about a secret at all, though "code" is in it, and one that was not answered.
    answered('question', 'Which code style should the project use?', ['Tabs'], 'Spaces2'),
    { ...answered('question', 'What is the password?', [], ''), answer: null, status: 'dropped' },
    // A login without the word "password", and a permission that names a token.
    answered('question', 'What are the login credentials for staging?', ['Ask me later'], 'admin / sunshinedaisy'),
    answered('tool', 'Run gh auth token?', PERMISSION, 'Allow', 'gh auth token'),
    // An option that is a login with its password, and one that only names two ways to sign in.
    answered(
      'question',
      'Which login should the tests use?',
      ['admin / Daybreak2030', 'tester / sunshinedaisy'],
      'admin / Daybreak2030',
    ),
    answered(
      'question',
      'Which sign-in should the app offer?',
      ['email / password', 'Google / GitHub'],
      'Google / GitHub',
    ),
    // A code that was sent with letters, and the code of an error, which is no secret.
    answered('question', 'What is the code you received by email?', [], 'X7K9P2'),
    answered('question', 'Which error code does the build show?', [], 'TS2345'),
    // Words of the question itself are no secret in its answer.
    answered('question', 'Should I log in with the token or the password?', ['Ask me later'], 'token / password'),
  ]
  const told = secretAnswers(decisions)
  expect(told).toEqual({
    answers: [
      ...['Sunshine2026', 'Starlight2028', '482913', 'The password is Moonlight2027.'],
      "No, that's not needed. Do the reset first.",
      ...['admin / sunshinedaisy', 'admin / Daybreak2030', 'X7K9P2', 'token / password'],
    ],
    passwords: ['Sunshine2026', '482913', 'X7K9P2', 'token / password'],
    plain: new Map([['token / password', ['token', 'password']]]),
    // The questions whose answer the events of their task never show: what the user wrote to a question about a
    // secret, and what was chosen in one, where also 1Password names a password and "admin / Daybreak2030" is a login.
    // Not the Allow of a permission, nor an answer about no secret.
    ids: [0, 2, 3, 4, 5, 6, 7, 10, 12, 13, 14, 16].map((at) => decisions[at]?.id),
  })
  const who = { ...FRIEND, ...told }
  const said =
    'I log in again with Sunshine2026 as before, then Moonlight2027 for the tests, not Starlight2028. The key stays in ' +
    "1Password, from Bitwarden. I will do the reset first. that's all. Allow for this task was chosen. Your code 482913 " +
    'worked, with Spaces2.'
  expect(redacted(said, [], who)).toBe(
    'I log in again with [hidden answer] as before, then [hidden answer] for the tests, not [hidden answer]. The key ' +
      "stays in 1Password, from Bitwarden. I will do the reset first. that's all. Allow for this task was chosen. Your " +
      'code [hidden answer] worked, with Spaces2.',
  )
  expect(redacted('node scripts/login.js admin sunshinedaisy', [], who)).toBe(
    'node scripts/login.js admin [hidden answer]',
  )
  expect(redacted('Daybreak2030 and X7K9P2 worked. TS2345 is left, GitHub and the token are set up', [], who)).toBe(
    '[hidden answer] and [hidden answer] worked. TS2345 is left, GitHub and the token are set up',
  )
  expect(redacted('Signed in with the password, not with a token', [], who)).toBe(
    'Signed in with the password, not with a token',
  )
})

test('a code with letters counts as one that was sent unless every code of its question is that of an error or the like', () => {
  const codes: [question: string, answer: string, sent: boolean][] = [
    ['What is the code you received by email?', 'X7K9P2', true],
    // A question that names another code too, and the names that a card reader or a bank gives to what it sends.
    ['The build failed with exit code 1. What is the code you received by email?', 'X7K9P2', true],
    ['What is the response code from the SMS?', 'AB12CD', true],
    ['What is the result code shown in the authenticator?', 'K9P2X7', true],
    ['What is the source code access code?', 'ZX81QW', true],
    // What the file needs.
    ['Which error code does the build show?', 'TS2345', false],
    ['Which exit code should the script return on failure?', 'E2BIG1', false],
    ['What is the HTTP status code of the error page?', 'HTTP404', false],
    ['Which country code should the phone field use?', 'MM95', false],
    ['Which language code should the docs use?', 'MY1', false],
    ['What is the error code and the status code?', 'E1234', false],
  ]
  for (const [question, answer, sent] of codes) {
    const told = secretAnswers([answered('question', question, [], answer)])
    expect(told.passwords, question).toEqual(sent ? [answer] : [])
    expect(told.ids.length, question).toBe(sent ? 1 : 0)
    const said = `The agent tried ${answer} again`
    expect(redacted(said, [], { ...FRIEND, ...told }), question).toBe(
      sent ? 'The agent tried [hidden answer] again' : said,
    )
  }
})

test('an answer hides its password however it was written, and never the common words of the file', () => {
  const login = bashCommand('node scripts/login.js admin Sunshine2026')
  const written = [
    'admin / Sunshine2026',
    'The password is Sunshine2026.',
    'admin:Sunshine2026',
    'pass=Sunshine2026',
    'It is `Sunshine2026`',
    '"Sunshine2026"',
    '“Sunshine2026”!',
    'စကားဝှက်က Sunshine2026ပါ',
    'စကားဝှက်က Sunshine2026 ပါ။',
  ]
  for (const answer of written) expect(inTheFile(login, FRIEND, [answer]), answer).not.toContain('Sunshine2026')
  // As a command writes it, with a \ before a sign of the shell, and a long password of letters only.
  const escaped = bashCommand(String.raw`node scripts/login.js admin "Pa55word\!"`)
  expect(inTheFile(escaped, FRIEND, ['admin / Pa55word!'])).not.toContain('Pa55word')
  const letters = bashCommand('node scripts/login.js admin correcthorsebattery')
  expect(inTheFile(letters, FRIEND, ['admin / correcthorsebattery'])).not.toContain('correcthorsebattery')

  // What an answer has in common with the file stays: its words, names of files and folders, and addresses.
  const kept: [line: string, text: string, answer: string][] = [
    [JSON.stringify({ type: 'system', subtype: 'init', apiKeySource: 'none' }), '"apiKeySource":"none"', 'none'],
    [toolResult('npm test failed in src/app.test.ts'), 'npm test failed in src/app.test.ts', 'test'],
    [toolResult('git push origin main; open src/main.ts'), 'git push origin main; open src/main.ts', 'main'],
    [toolResult('git clone git@github.com:o/r.git'), 'git@github.com:o/r.git', 'github'],
    [toolResult("I will do that first. that's all"), "do that first. that's all", "Yes, that's fine. Do it first."],
    [
      toolResult('Read package.json and src/login.ts'),
      'package.json and src/login.ts',
      'Use package.json, see src/login.ts',
    ],
    [
      '    at x (/Users/friend/proj/node_modules/react/index.js:1:1)',
      'node_modules/react',
      'Delete node_modules and retry',
    ],
    [
      toolResult('Server listening on http://localhost:3000'),
      'localhost:3000',
      'Use http://localhost:3000 for the login callback',
    ],
  ]
  for (const [line, text, answer] of kept) expect(inTheFile(line, FRIEND, [answer]), answer).toContain(text)
  // A short word like none stays also when it was the answer to a question for the password itself.
  for (const [line, text, answer] of kept.slice(0, 3)) {
    expect(inTheFile(line, FRIEND, [answer], [answer]), answer).toContain(text)
  }

  // The answer to a question for the password itself goes as a whole, whatever it looks like: a word, the password of a
  // login, and a PIN of four digits.
  const strong: [said: string, answer: string, shown: string][] = [
    ['login admin sunshine now', 'sunshine', 'login admin [hidden answer] now'],
    ['login admin sunshinedaisy now', 'admin / sunshinedaisy', 'login admin [hidden answer] now'],
    ['login admin sunshinedaisy now', 'admin:sunshinedaisy', 'login admin [hidden answer] now'],
    ['unlock with 1234 now', '1234', 'unlock with [hidden answer] now'],
    ['unlock with 1234 now', 'The PIN is 1234.', 'unlock with [hidden answer] now'],
    ['the code 482 913 was sent', '482 913', 'the code [hidden answer] was sent'],
  ]
  for (const [said, answer, shown] of strong) {
    expect(redacted(said, [], { ...FRIEND, answers: [answer], passwords: [answer] }), answer).toBe(shown)
  }
  // Not so when the question only was about a login: the same words stay.
  expect(redacted('login admin sunshine now', [], { ...FRIEND, answers: ['sunshine'] })).toBe(
    'login admin sunshine now',
  )
})

test('the password of a login and a password after its label go where they are used again, whatever they look like', () => {
  // An answer that is a login and nothing else, to a question that only was about a login: its second part is the
  // password, of letters only, of words with dashes as a password manager makes them, or of digits.
  const logins: [answer: string, secret: string][] = [
    ['admin / sunshinedaisy', 'sunshinedaisy'],
    ['admin /sunshinedaisy', 'sunshinedaisy'],
    ['admin  |  sunshinedaisy.', 'sunshinedaisy'],
    ['admin:sunshinedaisy', 'sunshinedaisy'],
    ['admin / correct-horse-battery', 'correct-horse-battery'],
    ['admin / subway-uncle-patio-frisk', 'subway-uncle-patio-frisk'],
    ['tester@example.com / sunshinedaisy', 'sunshinedaisy'],
    ['staff / 54321', '54321'],
  ]
  for (const [answer, secret] of logins) {
    const used = [
      bashCommand(`node scripts/login.js admin ${secret}`),
      bashCommand(`curl -u admin:${secret} https://staging.example.com/login`),
      toolResult(`await page.fill('#password', '${secret}')`),
    ]
    for (const line of used) expect(inTheFile(line, FRIEND, [answer]), `${answer} in ${line}`).not.toContain(secret)
  }
  // Not what only has a / or a : in it: a file, a path of Windows, an address with its port, or two short words.
  const noLogins: [answer: string, line: string, text: string][] = [
    ['src/login.ts', toolResult('Read src/login.ts, then login.ts of the tests'), 'then login.ts of the tests'],
    // In a line of JSON, with its \\.
    [
      String.raw`C:\keys\login.json`,
      toolResult(String.raw`Read \keys\login.json on C:`),
      String.raw`\\keys\\login.json`,
    ],
    ['localhost:3000/login', toolResult('GET /login on port 3000'), 'GET /login on port 3000'],
    ['Yes / No', toolResult('No tests failed. Yes, all 12 passed'), 'No tests failed. Yes, all 12 passed'],
    ['at 12:30', toolResult('It ran at 12:30 for 30 seconds'), 'It ran at 12:30 for 30 seconds'],
  ]
  for (const [answer, line, text] of noLogins) expect(inTheFile(line, FRIEND, [answer]), answer).toContain(text)

  // In an answer to a question for the password itself, the word that a label gives as it, also of letters only.
  const labelled = [
    'The password is sunshinedaisy.',
    'user: admin, password: sunshinedaisy',
    'pw = "sunshinedaisy" (as on production)',
    'The passphrase was sunshinedaisy, the user is admin',
    'စကားဝှက်က sunshinedaisy ပါ',
    'password က sunshinedaisyပါ။',
  ]
  const again = bashCommand('node scripts/login.js admin sunshinedaisy')
  for (const answer of labelled) {
    expect(inTheFile(again, FRIEND, [answer], [answer]), answer).not.toContain('sunshinedaisy')
    expect(redacted('login admin sunshinedaisy now', [], { ...FRIEND, answers: [answer], passwords: [answer] })).toBe(
      'login admin [hidden answer] now',
    )
  }
  // Not a word that only goes on with the sentence, nor what stands for the password.
  const sentences: [answer: string, said: string][] = [
    ['The password is stored in the vault', 'It is stored in the vault of the team'],
    ['The password is whatever you set in .env', 'Do whatever is needed, then set it'],
    ['password reset is needed first', 'A reset is needed first'],
    ['The password is $STAGING_PASSWORD', 'echo $STAGING_PASSWORD | wc -c'],
  ]
  for (const [answer, said] of sentences) {
    expect(redacted(said, [], { ...FRIEND, answers: [answer], passwords: [answer] }), answer).toBe(said)
  }
})

test('an answer about a secret goes wherever the agent or a CLI repeats it, whatever it looks like', () => {
  const question = 'What are the login credentials for staging?'
  // How an answer comes back in the log of its task: in the words of the agent, in the result of AskUserQuestion of
  // Claude Code, and in what Vecdo says to Codex.
  const repeated = (answer: string) => [
    JSON.stringify({ type: 'text', text: `You said: ${answer}` }),
    JSON.stringify({
      type: 'user',
      message: {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 'toolu_01',
            content: `User has answered your questions: "${question}"="${answer}". You can now continue.`,
          },
        ],
      },
      tool_use_result: { questions: [{ question, header: 'Login', options: [] }], answers: { [question]: answer } },
    }),
    JSON.stringify({
      method: 'item/completed',
      params: {
        item: {
          type: 'userMessage',
          content: [{ type: 'text', text: `The answer to your question "${question}": ${answer}` }],
        },
      },
    }),
  ]
  // Answers without a word that looks like a password: a password of words, a login without a sign between its parts,
  // a token of letters only, and a login of two short words.
  const answers: [answer: string, secret: string][] = [
    ['user admin, purple monkey dishwasher', 'purple monkey dishwasher'],
    ['admin sunshinedaisy', 'sunshinedaisy'],
    ['admin, sunshinedaisy', 'sunshinedaisy'],
    ['admin / correct horse battery', 'correct horse battery'],
    ['xoxbsecretword', 'xoxbsecretword'],
    ['admin / sunshine', 'sunshine'],
    ["Don't, use sunshinedaisy instead", 'sunshinedaisy'],
    // A login shorter than any phrase that is hidden as it was written: no words of the file look like it.
    ['sa / pass', 'sa / pass'],
    ['pi / rasp', 'pi / rasp'],
    ['sa:pass', 'sa:pass'],
  ]
  for (const [answer, secret] of answers) {
    for (const line of repeated(answer)) {
      expect(inTheFile(line, FRIEND, [answer]), `${answer} in ${line}`).not.toContain(secret)
    }
  }
  // The token of letters only goes where it is used again too, like a value of 12 letters and more in masking.ts.
  expect(inTheFile(bashCommand('SLACK=xoxbsecretword node bot.js'), FRIEND, ['xoxbsecretword'])).not.toContain(
    'xoxbsecretword',
  )

  // A login of two short words: its second part may be a word of the file, so only the two together go, as a command
  // takes them.
  const short = { ...FRIEND, answers: ['admin / sunshine'] }
  expect(redacted('curl -u admin:sunshine https://staging.example.com', [], short)).toBe(
    'curl -u [hidden answer] https://staging.example.com',
  )
  expect(redacted('node scripts/login.js admin sunshine', [], short)).toBe('node scripts/login.js [hidden answer]')
  expect(redacted('The sunshine theme of the admin page is done', [], short)).toBe(
    'The sunshine theme of the admin page is done',
  )
  // The same when the second part only stands for a password, which may be the real one, like changeme, and when the
  // question itself names it: alone it is a word of the file, together with the first part it is the login.
  const weak = { ...FRIEND, answers: ['admin / changeme'] }
  expect(redacted('curl -u admin:changeme https://staging.example.com', [], weak)).toBe(
    'curl -u [hidden answer] https://staging.example.com',
  )
  expect(redacted('node scripts/login.js admin changeme', [], weak)).toBe('node scripts/login.js [hidden answer]')
  expect(redacted('Set it to changeme in the example, the admin page says so', [], weak)).toBe(
    'Set it to changeme in the example, the admin page says so',
  )
  const named = secretAnswers([
    answered(
      'question',
      'The README says the staging login is admin / sunshinedaisy. Is that still right?',
      ['Ask me later'],
      'admin / sunshinedaisy',
    ),
  ])
  expect(named.plain.get('admin / sunshinedaisy')).toEqual(['admin', 'sunshinedaisy'])
  expect(redacted('node scripts/login.js admin sunshinedaisy', [], { ...FRIEND, ...named })).toBe(
    'node scripts/login.js [hidden answer]',
  )
  expect(redacted('curl -u admin:sunshinedaisy https://staging.example.com', [], { ...FRIEND, ...named })).toBe(
    'curl -u [hidden answer] https://staging.example.com',
  )

  // What a login only has in common with the file stays: the second word of two ways to sign in, a name, a word of the
  // question itself, and what only stands for a password.
  const kept: [question: string, answer: string, said: string][] = [
    ['Which sign-in should the tests use?', 'Google / GitHub', 'Signed in with GitHub, then pushed to GitHub'],
    ['Which credentials should the deploy use?', 'staging / production', 'Deployed to production at 12:30'],
    ['Which login should I fix first?', 'admin / reports', 'The reports page loads now'],
    ['Which user should I sign in as?', 'user:admin', 'Signed in as admin, the admin page loads'],
    ['Which login method should the app use?', 'email / password', 'The form asks for email, then password'],
    ['Should I log in with the token or the password?', 'token / password', 'Signed in with the password, no token'],
    ['Should the password page use the old layout?', 'old / layout', 'The layout of the page is done'],
    ['What should the password field say when it is empty?', 'The password is required.', 'The email is required'],
  ]
  for (const [title, answer, said] of kept) {
    const told = secretAnswers([answered('question', title, ['Ask me later'], answer)])
    expect(told.answers, title).toEqual([answer])
    expect(redacted(said, [], { ...FRIEND, ...told }), answer).toBe(said)
  }
})

test('an answer as long as a pasted log never breaks the file, and a password at its start still goes', () => {
  // Each word of an answer that looks like a password is a pattern: without a limit, they are too large together.
  const long = [
    `Sunshine2026 is it. ${'The log said word after word. '.repeat(1_500)}`,
    'pw: abc1 '.repeat(2_000),
    `x${'A1b2'.repeat(16_000)}`,
    `${'A1b2'.repeat(60)} ${'C3d4'.repeat(70)}`,
  ]
  for (const answer of long) {
    const who = { ...FRIEND, answers: [answer], passwords: [answer] }
    expect(() => redacted('login admin Sunshine2026 now', [], who), `${answer.length} signs`).not.toThrow()
  }
  const who = { ...FRIEND, answers: [long[0] ?? ''], passwords: [long[0] ?? ''] }
  expect(redacted('login admin Sunshine2026 now', [], who)).toBe('login admin [hidden answer] now')
  // A word of 240 signs is still a password.
  const key = 'A1b2'.repeat(60)
  expect(redacted(`use ${key} now`, [], { ...FRIEND, answers: [long[3] ?? ''] })).toBe('use [hidden answer] now')
})

test('long runs of spaces take no time, since no pattern looks at them twice', () => {
  const who = { home: '/home/me', user: 'me' }
  const texts: [text: string, limit: number][] = [
    [' '.repeat(100_000), 2_000],
    ['\t'.repeat(100_000), 2_000],
    [`token:${' '.repeat(100_000)}x`, 2_000],
    [`name:${' '.repeat(50_000)}\n${' '.repeat(50_000)}value: x`, 2_000],
    // A log of 600 lines that start with 8 000 spaces, as the whole file is looked at once more.
    [`${' '.repeat(8_000)}x\n`.repeat(600), 5_000],
  ]
  // The time that this work itself takes, not the time that passes: a computer that does much else at once gives the
  // test its turn late, and that is no pattern that looks twice.
  const worked = () => {
    const { user, system } = process.cpuUsage()
    return (user + system) / 1000
  }
  for (const [text, limit] of texts) {
    const started = worked()
    redacted(text, [], who)
    expect(worked() - started, JSON.stringify(text.slice(0, 12))).toBeLessThan(limit)
  }
})

test('a pair in JSON within JSON takes no time, however many fields follow its name', () => {
  const who = { home: '/home/me', user: 'me' }
  // A text of JSON within JSON can end at each later \" too. Every field between the name and the value is taken once,
  // as it first ends: trying every way to split them took 27 s for 64 fields, in 794 signs.
  const fields = (count: number) => String.raw`{\"name\":\"db_password\"${String.raw`,\"f\":\"x\"`.repeat(count)}}`
  const swallowed = (count: number) =>
    String.raw`{\"name\":\"db_password\",\"f\":\"${String.raw`\",\"f\":\"`.repeat(count)}x\"}`
  // What kubectl get configmap -o json prints for a config.json with a name and many settings, as the result of a tool
  // in the line of a CLI and as a line of a log: 38 settings took 1.5 s, and four more doubled it.
  const settings = Array.from({ length: 300 }, (_, n) => [`setting${n}`, `v${n}`])
  const config = JSON.stringify(Object.fromEntries([['name', 'billing-api'], ...settings]))
  const map = { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'billing' }, data: { 'config.json': config } }
  const printed = JSON.stringify(map, null, 2)
  const result = { type: 'user', message: { content: [{ type: 'tool_result', content: printed, is_error: false }] } }
  const hide = (text: string) => redacted(text, [], who)
  const runs: [what: string, run: () => string][] = [
    ['64 fields', () => hide(fields(64))],
    ['4 000 fields', () => hide(fields(4_000))],
    ['64 fields in one text', () => hide(swallowed(64))],
    ['4 000 fields in one text', () => hide(swallowed(4_000))],
    ['a ConfigMap in a log', () => hide(printed)],
    ['a ConfigMap as the result of a tool', () => hide(cleanedLine(JSON.stringify(result), hide))],
  ]
  for (const [what, run] of runs) {
    const started = performance.now()
    run()
    expect(performance.now() - started, what).toBeLessThan(2_000)
  }
  // Nothing of it is a secret, so it stays.
  expect(hide(printed)).toBe(printed)
})

test('the diagnostics say which files of secrets of the CLIs the guard closes and what a CLI says of its login, never what is in them', async () => {
  const folder = temporaryFolder()
  const dataDir = join(folder, 'data')
  const echo = echoAdapter()
  const missing = join(homedir(), '.vecdo-test-not-there', 'plugin-secrets.json')
  const there = join(folder, 'plugin-secrets.json')
  writeFileSync(there, 'the-plugin-secret')
  const antigravity: AgentAdapter = {
    ...echo,
    userSecrets: () => [missing, there],
    diagnose: () => ['login file antigravity-oauth-token is there, 2 bytes'],
  }
  const adapters = { echo, claude: echo, codex: echo, antigravity }
  const engine = await startEngine(dataDir, adapters, { secrets: memorySecrets(), guard: (command) => command })
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  await addAccount(client, 'antigravity')
  const { text } = await client.request('diagnostics.collect', {})
  // Paths in the home folder are shown from ~, also the temporary folder of Windows, which is in it.
  const shown = (path: string) => (path.startsWith(homedir()) ? `~${path.slice(homedir().length)}` : path)
  expect(text).toContain(`closed to every agent: ${shown(missing)}, not there`)
  expect(text).toContain(`closed to every agent: ${shown(there)}, there`)
  expect(text).toContain('== Sign-ins\naccount 1: login file antigravity-oauth-token is there, 2 bytes')
  expect(text).not.toContain('the-plugin-secret')
})
