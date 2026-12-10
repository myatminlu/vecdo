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
  const engine = await startEngine(
    dataDir,
    { echo, claude: talkativeAdapter(), codex: echo, antigravity: echo },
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
  await client.request('turn.start', {
    ...{ id: randomUUID(), chatId: chat.id, accountId, model: 'echo' },
    text: 'ask What is the password of the staging admin? | Ask me later',
  })
  // The turn starts and the echo agent asks: slow on the runners of Windows, like the end of a turn.
  const waiting = () => client.request('decision.list', { status: 'waiting' })
  await vi.waitFor(async () => expect(await waiting()).toHaveLength(1), { timeout: 20_000 })
  const [decision] = await waiting()
  await client.request('decision.answer', { id: decision?.id ?? '', answer: 'Sunshine2026' })
  await ended(events)
  // The echo agent says the answer again.
  expect(JSON.stringify(events)).toContain('Sunshine2026')

  const { text } = await client.request('diagnostics.collect', {})
  expect(text).toContain('"type":"decision.answered"')
  expect(text).toContain('[hidden answer]')
  expect(text).not.toContain('Sunshine2026')
})

test('the home folder is ~ however a path writes it, and the folders and names of users go', () => {
  const who = { home: String.raw`C:\Users\Friend Name`, user: 'Friend', computer: 'FRIEND-LAPTOP.local' }
  const lines: [string, string][] = [
    [String.raw`cwd C:\Users\Friend Name\vecdo\worktrees\a`, String.raw`cwd ~\vecdo\worktrees\a`],
    [String.raw`{"cwd":"C:\\Users\\Friend Name\\vecdo-test"}`, String.raw`{"cwd":"~\\vecdo-test"}`],
    ['from c:/users/friend name/Desktop', 'from ~/Desktop'],
    ['/c/Users/Friend Name/.claude.json', '~/.claude.json'],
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
  ]
  for (const [line, shown] of lines) expect(redacted(line, [], who), line).toBe(shown)
  // The name of this computer, like in the prompt of Git Bash or in whoami.
  expect(redacted('friend@FRIEND-LAPTOP MINGW64 ~/proj; friend-laptop\\friend', [], who)).toBe(
    '[user]@[computer] MINGW64 ~/proj; [computer]\\[user]',
  )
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
        { type: 'tool_result', content: ENV_FILE, is_error: false },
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
  expect(long.content.length).toBeLessThanOrEqual(301)
  expect(long.content.endsWith('…')).toBe(true)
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
