import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { cleanedLine, isSecretName, redacted } from '../src/diagnostics.ts'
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

test('what the user answered to a question about a password is hidden everywhere, also where the agent repeats it', async () => {
  const dataDir = join(temporaryFolder(), 'data')
  const echo = echoAdapter()
  const adapters = { echo, claude: echo, codex: echo, antigravity: echo }
  const engine = await startEngine(dataDir, adapters, { secrets: memorySecrets(), guard: (command) => command })
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'echo')
  const { chat } = await newChat(client)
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
})

test('the home folder is ~ however a path writes it, and the folders and names of users go', () => {
  const who = { home: String.raw`C:\Users\Friend Name`, user: 'Friend', computer: 'FRIEND-LAPTOP.local' }
  const lines: [string, string][] = [
    [String.raw`cwd C:\Users\Friend Name\vecdo\worktrees\a`, String.raw`cwd ~\vecdo\worktrees\a`],
    [String.raw`{"cwd":"C:\\Users\\Friend Name\\vecdo-test"}`, String.raw`{"cwd":"~\\vecdo-test"}`],
    ['from c:/users/friend name/Desktop', 'from ~/Desktop'],
    ['/c/Users/Friend Name/.claude.json', '~/.claude.json'],
    // A link is read with its signs, which the file then shows.
    ['file:///C%3A%5CUsers%5CFriend%20Name%5Cx', String.raw`file:///~\x`],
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
    ['GET /?h=Bearer%20abcdefghijklmnop1234', 'GET /?h=Bearer [hidden key]'],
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
    ['2→db_password=Sunshine2026', '2→db_password=[hidden key]'],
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
const inTheFile = (line: string, who = FRIEND, answers: string[] = []) => {
  const hide = (text: string) => redacted(text, [], { ...who, accounts: FRIENDS_ACCOUNTS, answers })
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
  ]
  for (const [line, text] of kept) expect(inTheFile(line), line).toContain(text)
})
