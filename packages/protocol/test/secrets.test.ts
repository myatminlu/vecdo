import { describe, expect, test } from 'vitest'
import { ChatMasker, hideInChat, isSignIn, type Keep, type WordsPlace as Place, secretsIn } from '../src/secrets.ts'

// Made of parts, so that no key of a known format is in the repository as it is.
const GITHUB = `ghp_${'A1b2C3d4'.repeat(5)}`
const OPENAI = `sk-proj-${'x9Y8'.repeat(8)}`
const SLACK = `xoxb-${'1234567890'}-${'abcdefghij'}`
const AWS = 'AKIAIOSFODNN7EXAMPLE'
const GOOGLE = `AIza${'Sy0123456789abcdefghijklmnopqrstu_-'.slice(0, 35)}`
const CLAUDE_SIGN_IN = `sk-ant-oat01-${'Zz9'.repeat(10)}`
const PEM = ['-----BEGIN OPENSSH PRIVATE KEY-----', 'b3BlbnNzaC1rZXk', 'AAAA', '-----END OPENSSH PRIVATE KEY-----']

/** A store of secrets for the tests: the same value gets the same name, and a name is not used twice. */
function store() {
  const kept: { value: string; name: string; note: string }[] = []
  const keep: Keep = (value, name, note) => {
    const same = kept.find((secret) => secret.value === value)
    if (same) return same.name
    let unique = name
    for (let n = 2; kept.some((secret) => secret.name === unique); n++) unique = `${name}-${n}`
    kept.push({ value, name: unique, note })
    return unique
  }
  return { kept, keep }
}

const prose: Place = { fence: null }

/** Words as base64url, like in a JSON web token. */
const base64url = (words: string) => btoa(words).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

/** The words hidden as they stream in, in pieces of `size`, and every piece that was shown on the way. */
function streamed(text: string, size: number) {
  const { kept, keep } = store()
  const masker = new ChatMasker(keep)
  const pieces: string[] = []
  for (let i = 0; i < text.length; i += size) pieces.push(masker.push(text.slice(i, i + size)))
  pieces.push(masker.flush())
  return { shown: pieces.join(''), pieces, kept }
}

describe('what is hidden and kept', () => {
  test('a value after a word like password, with ":" or "=", in English and Burmese', () => {
    const cases: [string, string, string][] = [
      ['password: hunter22', 'password: 🔑 password (hidden)', 'password'],
      ['**Password:** Xy7!pq9Z', '**Password:** 🔑 password (hidden)', 'password'],
      ['- **Password**: `Xy7!pq9Z`', '- **Password**: 🔑 password (hidden)', 'password'],
      ['DB_PASSWORD=s3cr3t-value', 'DB_PASSWORD=🔑 db-password (hidden)', 'db-password'],
      ['client_secret = "q8Wv-2xLp"', 'client_secret = "🔑 client-secret (hidden)"', 'client-secret'],
      ['"apiKey": "k-29fj2-a8"', '"apiKey": "🔑 api-key (hidden)"', 'api-key'],
      ['စကားဝှက်: Ab12cd34', 'စကားဝှက်: 🔑 password (hidden)', 'password'],
      ['The PIN is set. passcode: 482913', 'The PIN is set. passcode: 🔑 passcode (hidden)', 'passcode'],
    ]
    for (const [text, hidden, name] of cases) {
      const { kept, keep } = store()
      expect(hideInChat(text, prose, keep), text).toBe(hidden)
      expect(kept.map((secret) => secret.name)).toEqual([name])
    }
  })

  test('keys and tokens of a known format, named by what they are', () => {
    const cases: [string, string][] = [
      [`export GITHUB_TOKEN=${GITHUB}`, 'github-token'],
      [`token: ${GITHUB}`, 'github-token'],
      [`OPENAI_API_KEY=${OPENAI}`, 'openai-api-key'],
      [`It is ${SLACK} now`, 'slack-token'],
      [`AWS key ${AWS}.`, 'aws-access-key'],
      [`"apiKey": "${GOOGLE}"`, 'google-api-key'],
    ]
    for (const [text, name] of cases) {
      const { kept, keep } = store()
      const hidden = hideInChat(text, prose, keep)
      expect(hidden, text).toContain(`🔑 ${name} (hidden)`)
      expect(kept[0]?.value).toMatch(/^(ghp_|sk-proj-|xoxb-|AKIA|AIza)/)
    }
  })

  test('a full stop after a value is not part of it, but ! and _ may be', () => {
    const { kept, keep } = store()
    expect(hideInChat('password: Pa55word. Then sign in.', prose, keep)).toBe(
      'password: 🔑 password (hidden). Then sign in.',
    )
    expect(hideInChat('password: Pa55word!', prose, keep)).toBe('password: 🔑 password-2 (hidden)')
    expect(hideInChat('token: _abc123_def', prose, keep)).toBe('token: 🔑 token (hidden)')
    expect(kept.map(({ value }) => value)).toEqual(['Pa55word', 'Pa55word!', '_abc123_def'])
  })

  test('the value is kept before it is hidden, with the words before it', () => {
    const { kept, keep } = store()
    hideInChat('Test login: admin@example.com / password: Xy7!pq9Z', prose, keep)
    expect(kept).toEqual([{ value: 'Xy7!pq9Z', name: 'password', note: 'Test login: admin@example.com / password' }])
  })

  test('the note is the words before it, without the colon or the start of the address that led to it', () => {
    const notes = (words: string) => {
      const { kept, keep } = store()
      hideInChat(words, prose, keep)
      return kept.map(({ note }) => note)
    }
    // The card goes on with who kept it after the note: "Staging DB · kept by the agent".
    expect(notes('Staging DB: `postgres://app:hunter2-Xk9!@localhost:5432/shop`')).toEqual(['Staging DB'])
    expect(notes('Staging DB: postgres://app:hunter2-Xk9!@localhost:5432/shop')).toEqual(['Staging DB'])
    expect(notes('- **Staging DB**: <postgres://app:hunter2-Xk9!@localhost:5432/shop>')).toEqual(['Staging DB'])
    expect(notes('**Host**: db.example.com, **password**: `hunter2-Xk9!`')).toEqual(['Host: db.example.com, password'])
    expect(notes('Staging DB password: hunter2-Xk9!')).toEqual(['Staging DB password'])
    expect(notes('စမ်းသပ် server ရဲ့ စကားဝှက်: hunter2-Xk9!')).toEqual(['စမ်းသပ် server ရဲ့ စကားဝှက်'])
    expect(notes(`GitHub token： ${GITHUB}`)).toEqual(['GitHub token'])
    expect(notes(`The key (${GITHUB}) is set`)).toEqual(['The key'])
    // An address alone is all that says what it is.
    expect(notes('postgres://app:hunter2-Xk9!@localhost:5432/shop')).toEqual(['postgres://app'])
    // Only the start of the address the password is in, never an address in the words before it.
    expect(notes('See https://example.com/docs: password: hunter2-Xk9!')).toEqual([
      'See https://example.com/docs: password',
    ])
  })

  test('the note of a very long line is its end, at once, also after a long run of marks', () => {
    for (const mark of ['=', '(', ' :', '🔑']) {
      const { kept, keep } = store()
      const started = performance.now()
      hideInChat(`${mark.repeat(200_000)} the admin password: hunter2-Xk9!`, prose, keep)
      expect(performance.now() - started, mark).toBeLessThan(2_000)
      const [note = ''] = kept.map((secret) => secret.note)
      expect(note.length, mark).toBeLessThanOrEqual(80)
      expect(note.startsWith('…') && note.endsWith(' the admin password'), `${mark}: ${note}`).toBe(true)
      // Never half of a letter of two parts.
      expect(note.isWellFormed(), mark).toBe(true)
    }
  })

  test('the same value has one name, and another value a new one', () => {
    const { kept, keep } = store()
    const text = 'password: one-1111\npassword: two-2222\nagain password: one-1111'
    expect(hideInChat(text, prose, keep)).toBe(
      'password: 🔑 password (hidden)\npassword: 🔑 password-2 (hidden)\nagain password: 🔑 password (hidden)',
    )
    expect(kept.map(({ name }) => name)).toEqual(['password', 'password-2'])
  })

  test('a password in a link, and in the target of a link of Markdown, which a space would break', () => {
    const { keep } = store()
    expect(hideInChat('Use postgres://app:Xy7pq9zz@localhost:5432/db', prose, keep)).toBe(
      'Use postgres://app:🔑 postgres-password (hidden)@localhost:5432/db',
    )
    expect(hideInChat('[the database](https://app:Xy7pq9zz@db.example.com/app)', prose, keep)).toBe(
      '[the database](https://app:•••@db.example.com/app)',
    )
  })

  test('a sign-in of Claude, ChatGPT or Google is hidden and never kept', () => {
    const { kept, keep } = store()
    const google = `ya29.${'a0Af'.repeat(8)}`
    expect(hideInChat(`token: ${CLAUDE_SIGN_IN} and ${google}`, prose, keep)).toBe(
      'token: [hidden sign-in] and [hidden sign-in]',
    )
    expect(kept).toEqual([])
    const claims = base64url(JSON.stringify({ iss: 'https://auth.openai.com' }))
    expect(isSignIn(`eyJhbGciOiJSUzI1NiJ9.${claims}.c2lnbmF0dXJlLXRoYXQtaXMtbG9uZw`)).toBe(true)
    const other = base64url(JSON.stringify({ iss: 'https://example.com' }))
    expect(isSignIn(`eyJhbGciOiJSUzI1NiJ9.${other}.c2lnbmF0dXJlLXRoYXQtaXMtbG9uZw`)).toBe(false)
  })

  test('in code, values in quotes, and values of a .env file or YAML', () => {
    const { keep } = store()
    expect(hideInChat('const password = "hunter22"', { fence: { mark: '```', language: 'ts' } }, keep)).toBe(
      'const password = "🔑 password (hidden)"',
    )
    expect(hideInChat('password: hunter22', { fence: { mark: '```', language: 'yaml' } }, keep)).toBe(
      'password: 🔑 password (hidden)',
    )
    expect(hideInChat('DB_PASSWORD=hunter22', { fence: { mark: '```', language: '' } }, keep)).toBe(
      'DB_PASSWORD=🔑 password (hidden)',
    )
    expect(hideInChat('Set `DB_PASSWORD=hunter22` in .env', prose, keep)).toBe(
      'Set `DB_PASSWORD=🔑 password (hidden)` in .env',
    )
  })
})

describe('what is never hidden', () => {
  const untouched = (text: string, place: Place = prose) => {
    const { kept, keep } = store()
    expect(hideInChat(text, place, keep), text).toBe(text)
    expect(kept, text).toEqual([])
  }

  test('commit SHAs, also after a word like token', () => {
    untouched('Merged as 05d5780, then 3f9a1b2c4d5e6f708192a3b4c5d6e7f8091a2b3c.')
    untouched('token: 05d5780abc')
    untouched('secret = 3f9a1b2c4d5e6f708192a3b4c5d6e7f8091a2b3c')
    untouched('`git checkout 05d5780`')
  })

  test('UUIDs, also after a word like token', () => {
    untouched('id: 6f1a9c3e-2d84-4b7a-9e15-8c0b3d7f2a46')
    untouched('token: 6f1a9c3e-2d84-4b7a-9e15-8c0b3d7f2a46')
    untouched('"secret": "6F1A9C3E-2D84-4B7A-9E15-8C0B3D7F2A46"')
  })

  test('hashes of lockfiles, also when one seems to have a key in it', () => {
    const hash = `${'q83vEjbHn5S2KQ9V'.repeat(3)}/${AWS}+${'kE8u3Lw0aZ'.repeat(3)}==`
    untouched(`  resolution: {integrity: sha512-${hash}}`, { fence: { mark: '```', language: 'yaml' } })
    untouched(`integrity sha512-${hash}`)
    untouched('checksum = "8f4c2a9d6e1b3f5a7c9e0d2b4f6a8c1e3d5b7f9a0c2e4d6b8f0a1c3e5d7b9f1a"', {
      fence: { mark: '```', language: 'toml' },
    })
    untouched(
      '{file = "pkg-1.0.tar.gz", hash = "sha256:8f4c2a9d6e1b3f5a7c9e0d2b4f6a8c1e3d5b7f9a0c2e4d6b8f0a1c3e5d7b9f1a"}',
    )
    untouched('"@octokit/auth-token": "^5.1.1",', { fence: { mark: '```', language: 'json' } })
    untouched("'@octokit/auth-token@5.1.1':", { fence: { mark: '```', language: 'yaml' } })
    untouched('"js-tokens": "workspace:*"')
  })

  test('base64 of images, also when it seems to have a key in it', () => {
    const image = `iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk${AWS}+AAAABJRU5ErkJggg==`
    untouched(`![screenshot](data:image/png;base64,${image})`)
    untouched(`<img src="data:image/png;base64,${image}">`)
    // Only keys with letters and digits alone can be there by chance: base64 has no _ or -.
    untouched(
      `data:image/png;base64,${'iVBORw0K'.repeat(8)}/AIza${'Sy0123456789abcdefghijklmnopqrstuAB'}+${'Qm9va3M'.repeat(10)}`,
    )
  })

  test('links without a password', () => {
    untouched('See https://github.com/myatminlu/vecdo/pull/166 and http://localhost:3000/api/token')
    untouched('Open https://example.com/reset-password?code=abc')
    untouched('[the page](https://example.com/settings/tokens)')
    untouched('postgres://postgres:postgres@localhost:5432/app')
    untouched('postgres://user:pass@localhost/app and mysql://root:<password>@db/app')
    untouched('token: https://example.com/oauth/token')
  })

  test('code that only names a variable, a type or a call', () => {
    const ts = { fence: { mark: '```', language: 'ts' } }
    for (const line of [
      'const token = process.env.API_TOKEN',
      'const password = getPassword()',
      'const apiKey = config.apiKey',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: code that an agent writes, not a template
      'headers: { Authorization: `Bearer ${token}` },',
      'password: string',
      'token?: string',
      '{ token: myToken, secret }',
      'if (token == expected) return',
      'const API_KEY = apiKey',
      'password: z.string().min(8),',
    ]) {
      untouched(line, ts)
    }
    const py = { fence: { mark: '```', language: 'python' } }
    untouched('api_key = os.environ["API_KEY"]', py)
    untouched('password = input("Password: ")', py)
    untouched('token = request.headers.get("Authorization")', py)
    const yaml = { fence: { mark: '```', language: 'yaml' } }
    // biome-ignore lint/suspicious/noTemplateCurlyInString: YAML of GitHub Actions, not a template
    untouched('password: ${{ secrets.DB_PASSWORD }}', yaml)
    untouched('token: !vault |', yaml)
    untouched('api_key: <your api key>', yaml)
    untouched('Read `token: string` and `password = hashPassword(raw)` in the code.')
    untouched('The field `secret: Secret` is set by `config.secret`.')
  })

  test('words that only name or count, and placeholders', () => {
    for (const text of [
      'max_tokens: 4096',
      'token: string',
      'The password is wrong.',
      'token count: 1200',
      'nextPageToken: CAoQAA',
      'pad_token: "<pad>"',
      'password: ********',
      'api_key: YOUR_API_KEY',
      'API_KEY=your_api_key_here',
      'token: null',
      'password: password',
      'secret: ~/.ssh/id_ed25519',
      'token_file: ./token.txt',
      'password: 1234',
      'version: 1.2.3',
      'email: someone@example.com',
    ]) {
      untouched(text)
    }
  })
})

describe('words that stream in', () => {
  const text = [
    '# Test server',
    '',
    'Sign in with **admin@example.com** and password: Xy7!pq9Z, then open the page.',
    '',
    '```env',
    `GITHUB_TOKEN=${GITHUB}`,
    'PORT=3000',
    '```',
    '',
    'The key of the server:',
    ...PEM,
    `Done. Commit 05d5780, request 6f1a9c3e-2d84-4b7a-9e15-8c0b3d7f2a46, and ${OPENAI} for OpenAI.`,
  ].join('\n')

  test('in pieces of any size, the same as all at once, and never a piece of a secret', () => {
    const { keep } = store()
    const lines = text.split('\n')
    const whole = hideInChat(lines.slice(0, 4).join('\n'), prose, keep)
    for (const size of [1, 2, 3, 7, 16, 64, text.length]) {
      const { shown, pieces, kept } = streamed(text, size)
      expect(shown.startsWith(whole), `size ${size}`).toBe(true)
      for (const secret of ['Xy7!pq9Z', GITHUB, 'b3BlbnNzaC1rZXk', OPENAI]) {
        expect(shown, `size ${size}`).not.toContain(secret)
        // Not even in part: a piece never ends inside a secret that the next piece finishes.
        expect(
          pieces.some((piece) => secret.length > 6 && piece.includes(secret.slice(0, 6))),
          `size ${size}`,
        ).toBe(false)
      }
      expect(kept.map(({ name }) => name)).toEqual(['password', 'github-token', 'private-key', 'openai-key'])
      // The rest is as it was, in its order, with the fence and the lines of Markdown whole.
      expect(shown).toContain('```env\nGITHUB_TOKEN=🔑 github-token (hidden)\nPORT=3000\n```\n')
      expect(shown).toContain('The key of the server:\n🔑 private-key (hidden)\nDone. Commit 05d5780, request 6f1a9c3e')
    }
  })

  test('words without a secret show at once, but for their last word', () => {
    const masker = new ChatMasker(store().keep)
    expect(masker.push('Hello wor')).toBe('Hello ')
    expect(masker.push('ld, all good')).toBe('world, all ')
    expect(masker.push('\n')).toBe('good\n')
  })

  test('a line that may have a secret waits until it ends, and what came before it shows', () => {
    const masker = new ChatMasker(store().keep)
    expect(masker.push('Done. The password')).toBe('Done. The ')
    expect(masker.push(' is reset')).toBe('password is ')
    expect(masker.push(' and password: ')).toBe('reset and ')
    expect(masker.push('hunter')).toBe('')
    expect(masker.push('22 for now')).toBe('')
    expect(masker.push('\nNext')).toBe('password: 🔑 password (hidden) for now\n')
  })

  test('a long word streams on, but for its end, and costs no more for each piece', () => {
    const masker = new ChatMasker(store().keep)
    const piece = 'x'.repeat(4_096)
    let shown = ''
    const started = performance.now()
    for (let n = 0; n < 2_000; n++) shown += masker.push(piece)
    expect(performance.now() - started).toBeLessThan(2_000)
    expect(shown.length).toBe(piece.length * 2_000 - 64)
    expect(shown + masker.flush()).toBe(piece.repeat(2_000))
  })

  test('a key at the end of a long word is hidden too', () => {
    const { kept, keep } = store()
    const masker = new ChatMasker(keep)
    let shown = ''
    for (const piece of [
      `${'x'.repeat(500)}-${GITHUB.slice(0, 3)}`,
      GITHUB.slice(3, 10),
      GITHUB.slice(10),
      ' and on\n',
    ]) {
      shown += masker.push(piece)
    }
    expect(shown).toBe(`${'x'.repeat(500)}-🔑 github-token (hidden) and on\n`)
    expect(kept[0]?.value).toBe(GITHUB)
  })

  test('what waits goes before anything else of the agent, hidden', () => {
    const masker = new ChatMasker(store().keep)
    expect(masker.push('token: abc-12345')).toBe('')
    expect(masker.flush()).toBe('token: 🔑 token (hidden)')
    expect(masker.flush()).toBe('')
  })

  test('a private key that never ends is hidden from its start, and kept', () => {
    const { kept, keep } = store()
    const masker = new ChatMasker(keep)
    expect(masker.push(`Here:\n${PEM.slice(0, 3).join('\n')}\n`)).toBe('Here:\n')
    expect(masker.flush()).toBe('🔑 private-key (hidden)\n')
    expect(kept[0]?.value).toBe(PEM.slice(0, 3).join('\n'))
  })
})

test('what the user pastes is offered as a secret by the same rules, never a sign-in', () => {
  expect(secretsIn('Staging login: admin / password: Pa55-w0rd!2026')).toEqual([
    { value: 'Pa55-w0rd!2026', name: 'password' },
  ])
  expect(secretsIn(`Here is the key ${GITHUB}`)).toEqual([{ value: GITHUB, name: 'github-token' }])
  expect(secretsIn('Merged in 05d5780, see https://github.com/someone/shop/pull/1')).toEqual([])
  expect(secretsIn(`token: ${CLAUDE_SIGN_IN}`)).toEqual([])
})

test('in a command only keys, passwords in links and assignments like API_TOKEN=… count, never a pattern', () => {
  const command: Place = { fence: { mark: '```', language: 'sh' }, command: true }
  const { kept, keep } = store()
  expect(hideInChat("sed -i 's/token: .*/token: REDACTED/' config.yml", command, keep)).toBe(
    "sed -i 's/token: .*/token: REDACTED/' config.yml",
  )
  expect(hideInChat('grep -rn "password: " src', command, keep)).toBe('grep -rn "password: " src')
  expect(hideInChat("jq '.token' auth.json", command, keep)).toBe("jq '.token' auth.json")
  expect(hideInChat('export API_TOKEN=abc-12345 && npm test', command, keep)).toBe(
    'export API_TOKEN=🔑 api-token (hidden) && npm test',
  )
  expect(hideInChat(`curl -H "Authorization: token ${GITHUB}" api`, command, keep)).toContain(
    '🔑 github-token (hidden)',
  )
  expect(hideInChat('psql postgres://app:Xy7pq9zz@localhost/shop', command, keep)).toBe(
    'psql postgres://app:🔑 postgres-password (hidden)@localhost/shop',
  )
  expect(kept.map(({ name }) => name)).toEqual(['api-token', 'github-token', 'postgres-password'])
})

test('keys of every known format are held while they stream in, and hidden whole', () => {
  const keys = [
    `hf_${'Ab1Cd2Ef3G'.repeat(4)}`,
    `whsec_${'Zm9vYmFy'.repeat(4)}`,
    `xapp-1-${'A1B2C3D4E5'.repeat(3)}`,
    `xoxe-${'1234567890'}-${'abcdefghij'}`,
    `123456789:AA${'Hh7Kk9Mm2Pp4'.repeat(3)}`,
  ]
  for (const key of keys) {
    const { shown, pieces } = streamed(`The token is ${key} for now\nnext`, 3)
    expect(shown, key).not.toContain(key)
    expect(
      pieces.some((piece) => piece.includes(key.slice(0, 8))),
      key,
    ).toBe(false)
    expect(shown, key).toMatch(/The token is 🔑 [a-z-]+ \(hidden\) for now\nnext/)
  }
})

// Made of pieces, as the push protection of GitHub would take a whole one in a file for a real one.
const HOOKS: [name: string, pieces: string[]][] = [
  ['slack-webhook', ['https://hooks.slack.com/services', 'T024BE7LD', 'B01234ABCDE', 'Zq8xVb3nM4kL9pR2tY6wE1uI']],
  ['discord-webhook', ['https://discord.com/api/webhooks', '123456789012345678', 'AbCdEf0123'.repeat(6)]],
  // The longest start that a link of Discord has.
  ['discord-webhook', ['https://canary.discordapp.com/api/webhooks', '123456789012345678', 'AbCdEf0123'.repeat(6)]],
  [
    'teams-webhook',
    ['https://contoso.webhook.office.com/webhookb2', 'abc-123@def', 'IncomingWebhook', '0a1b2c', 'd3e4f5'],
  ],
  // The longest name that an organisation has in front of it.
  [
    'teams-webhook',
    [`https://${'o'.repeat(27)}.webhook.office.com/webhookb2`, 'abc-123@def', 'IncomingWebhook', '0a1b2c', 'd3e4f5'],
  ],
  ['teams-webhook', ['https://outlook.office365.com/webhook', '0a1b2c3d-1111@abc', 'IncomingWebhook', 'a1b2', 'f6a7']],
  ['zapier-webhook', ['https://hooks.zapier.com/hooks/catch', '1234567', 'abcdefg']],
]
const AGE = `AGE-SECRET-KEY-1${'QYQSZQGP'.repeat(7)}3HX8TL`
const GOOGLE_CLIENT = `GOCSPX-${'AbCdEfGhIjKlMnOpQrStUvWxYz12'}`

test('the link of a webhook, a key of age and a client secret of Google are kept and hidden, like in the notes', () => {
  for (const [name, pieces] of HOOKS) {
    const hook = pieces.join('/')
    const { kept, keep } = store()
    // A full stop or a bracket after the link is not part of it.
    expect(hideInChat(`Post to ${hook}. (or ${hook}) Done`, prose, keep), hook).toBe(
      `Post to 🔑 ${name} (hidden). (or 🔑 ${name} (hidden)) Done`,
    )
    expect(kept).toEqual([{ value: hook, name, note: 'Post to' }])
    // As the target of a link of Markdown, which a space would break, and with the slashes of JSON as PHP writes them.
    expect(hideInChat(`[the hook](${hook}) is set`, prose, keep), hook).toBe('[the hook](•••) is set')
    const escaped = pieces.join(String.raw`\/`).replace('https://', String.raw`https:\/\/`)
    expect(
      hideInChat(`{"hook":"${escaped}"}`, { fence: { mark: '\x60\x60\x60', language: 'json' } }, store().keep),
    ).toBe(`{"hook":"🔑 ${name} (hidden)"}`)
  }
  const { kept, keep } = store()
  expect(hideInChat(`age: ${AGE}\nGoogle: ${GOOGLE_CLIENT}, saved`, prose, keep)).toBe(
    'age: 🔑 age-key (hidden)\nGoogle: 🔑 google-client-secret (hidden), saved',
  )
  expect(kept.map(({ value, name }) => [name, value])).toEqual([
    ['age-key', AGE],
    ['google-client-secret', GOOGLE_CLIENT],
  ])
  // After a name that says less than its format, it gets the name of the format; a name that says more stays.
  expect(hideInChat(`secret: ${GOOGLE_CLIENT}`, prose, store().keep)).toBe('secret: 🔑 google-client-secret (hidden)')
  expect(hideInChat(`client_secret: ${GOOGLE_CLIENT}`, prose, store().keep)).toBe(
    'client_secret: 🔑 client-secret (hidden)',
  )
  // A link to the documentation of one, or to something else of the same site, is none.
  const plain = [
    'See https://api.slack.com/messaging/webhooks and https://zapier.com/apps/webhook/integrations',
    'Join https://discord.com/invite/abcdef or read https://discord.com/developers/docs/resources/webhook',
    'Mail is at https://outlook.office.com/mail/inbox and the docs at https://learn.microsoft.com/webhook.office.com',
    'The format is AGE-SECRET-KEY-1 and then the key, and GOCSPX- for a client secret',
  ].join('\n')
  expect(hideInChat(plain, prose, store().keep)).toBe(plain)
  expect(secretsIn(plain)).toEqual([])
})

test('they are held while they stream in, whatever the size of the pieces, and no piece shows a part of one', () => {
  const secrets: [name: string, value: string][] = [
    ...HOOKS.map(([name, pieces]): [string, string] => [name, pieces.join('/')]),
    // With the slashes of JSON, the longest that the start of a link gets.
    ...HOOKS.map(([name, pieces]): [string, string] => [
      name,
      pieces.join(String.raw`\/`).replace('https://', String.raw`https:\/\/`),
    ]),
    ['age-key', AGE],
    ['google-client-secret', GOOGLE_CLIENT],
  ]
  for (const [name, value] of secrets) {
    const text = `It is ${value} for now\nnext line`
    for (const size of [1, 2, 3, 5, 7, 16, 63, 64, 65, 200]) {
      const { shown, pieces, kept } = streamed(text, size)
      expect(shown, `${value} in pieces of ${size}`).toBe(`It is 🔑 ${name} (hidden) for now\nnext line`)
      expect(kept, `${value} in pieces of ${size}`).toEqual([{ value, name, note: 'It is' }])
      // Not even its start, which says whose it is, nor its end.
      for (const piece of pieces) {
        expect(piece.includes(value.slice(0, 12)), `${value} in pieces of ${size}`).toBe(false)
        expect(piece.includes(value.slice(-8)), `${value} in pieces of ${size}`).toBe(false)
      }
    }
  }
})
