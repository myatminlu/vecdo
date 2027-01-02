import { describe, expect, test } from 'vitest'
import {
  ChatMasker,
  formsOf,
  hideInChat,
  isSignIn,
  KEY_SHAPES,
  type Keep,
  KnownValues,
  type WordsPlace as Place,
  secretMark,
  secretsIn,
} from '../src/secrets.ts'

// Made of parts, so that no key of a known format is in the repository as it is.
const GITHUB = `ghp_${'A1b2C3d4'.repeat(5)}`
const OPENAI = `sk-proj-${'x9Y8'.repeat(8)}`
const SLACK = `xoxb-${'1234567890'}-${'abcdefghij'}`
const AWS = 'AKIAIOSFODNN7EXAMPLE'
const GOOGLE = `AIza${'Sy0123456789abcdefghijklmnopqrstu_-'.slice(0, 35)}`
const CLAUDE_SIGN_IN = `sk-ant-oat01-${'Zz9'.repeat(10)}`
const PEM = ['-----BEGIN OPENSSH PRIVATE KEY-----', 'b3BlbnNzaC1rZXk', 'AAAA', '-----END OPENSSH PRIVATE KEY-----']

/**
 * The time in ms that this thread has worked, as it counts it. A computer that is busy with other work does not stretch
 * it, as it does the wall clock: at a load of 300, words that take 0.8 s of work took 5.7 s by the clock.
 */
function worked(): number {
  const { user, system } = typeof process.threadCpuUsage === 'function' ? process.threadCpuUsage() : process.cpuUsage()
  return (user + system) / 1000
}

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
function streamed(text: string, size: number, known: KnownValues | null = null) {
  const { kept, keep } = store()
  const masker = new ChatMasker(keep, () => known)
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
      const started = worked()
      hideInChat(`${mark.repeat(200_000)} the admin password: hunter2-Xk9!`, prose, keep)
      expect(worked() - started, mark).toBeLessThan(2_000)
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

  test('the last word of a sentence shows at once, but not where a secret may go on after it', () => {
    const known = new KnownValues([{ name: 'db-password', value: 'Tr0.ub4dor-fake' }])
    /** What shows of words after which the agent works on in silence. */
    const shownOf = (text: string) =>
      new ChatMasker(
        () => 'key',
        () => known,
      ).push(text)
    for (const whole of ['Reading.', 'Step 0.', 'Is it live?', 'Done!', 'It says "no."', '**Done.**', 'ပြီးပါပြီ။'])
      expect(shownOf(whole)).toBe(whole)
    // A word that ends nothing may still become a key, and what looks like the start of a secret waits as before.
    for (const [text, shown] of [
      ['Reading', ''],
      ['Reading the', 'Reading '],
      ['It is https://hooks.', 'It is '],
      [String.raw`It is https:\/\/hooks.`, 'It is '],
      ['It is postgres://app:pa.', 'It is '],
      ['It is ya29.', 'It is '],
      ['It is eyJhbGciOiJIUzI1NiJ9.', 'It is '],
      ['It is Tr0.', 'It is '],
      ['The password: Xy7.', 'The '],
      ['DB_PASSWORD=Xy7!', ''],
    ])
      expect(shownOf(text ?? ''), text).toBe(shown)
    // And a secret right after one is hidden as if all came at once.
    const masker = new ChatMasker(() => 'github-token')
    const token = ['ghp', 'Fake1'.padEnd(36, 'xY7')].join('_')
    expect(masker.push('Done.')).toBe('Done.')
    expect(masker.push(token.slice(0, 9)) + masker.push(`${token.slice(9)} `) + masker.flush()).toBe(
      `${secretMark('github-token')} `,
    )
  })

  test('a long word streams on, but for its end, and costs no more for each piece', () => {
    const masker = new ChatMasker(store().keep)
    const piece = 'x'.repeat(4_096)
    let shown = ''
    const started = worked()
    for (let n = 0; n < 2_000; n++) shown += masker.push(piece)
    expect(worked() - started).toBeLessThan(2_000)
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

// Made of parts, like the others.
const PGP = [
  '-----BEGIN PGP PRIVATE KEY BLOCK-----',
  '',
  `lQOYBGVhZXQBCADQ${'0x5y7Y9Kq1Zr2Xw3'.repeat(3)}`,
  `QWERTYUIOPASDFGH${'JKLZXCVBNMqwerty'.repeat(3)}`,
  '=AbCd',
  '-----END PGP PRIVATE KEY BLOCK-----',
]
const PUTTY = ['Private-Lines: 3', `AAABAQC${'private1'.repeat(7)}`, `AAABAQC${'private2'.repeat(7)}`, 'QUJDRA==']
const hook = (name: string) => (HOOKS.find(([hooks]) => hooks === name)?.[1] ?? []).join('/')

test('every known format is held while it streams in, also one of many lines, in pieces of 1, 7 and 1000', () => {
  // One of each format of KEY_SHAPES, in its order: a new format without one here fails.
  const samples: [value: string, shown: string][] = [
    [PEM.join('\n'), '🔑 private-key (hidden)'],
    [PUTTY.join('\n'), '🔑 private-key (hidden)'],
    [`sk-ant-api03-${'Ab1'.repeat(10)}`, '🔑 anthropic-key (hidden)'],
    [OPENAI, '🔑 openai-key (hidden)'],
    [GITHUB, '🔑 github-token (hidden)'],
    [`github_pat_${'A1b2C3d4E5'.repeat(5)}`, '🔑 github-token (hidden)'],
    [`glpat-${'Ab1Cd2Ef3G'.repeat(2)}`, '🔑 gitlab-token (hidden)'],
    [SLACK, '🔑 slack-token (hidden)'],
    [`xapp-1-${'A1B2C3D4E5'.repeat(3)}`, '🔑 slack-token (hidden)'],
    [AWS, '🔑 aws-access-key (hidden)'],
    [GOOGLE, '🔑 google-api-key (hidden)'],
    [`${'sk'}_${'live'}_${'Ab1Cd2Ef3G'.repeat(2)}`, '🔑 stripe-key (hidden)'],
    [`whsec_${'Zm9vYmFy'.repeat(4)}`, '🔑 stripe-webhook-secret (hidden)'],
    [`npm_${'Ab1Cd2Ef3'.repeat(4)}`, '🔑 npm-token (hidden)'],
    [`hf_${'Ab1Cd2Ef3G'.repeat(4)}`, '🔑 huggingface-token (hidden)'],
    [`123456789:AA${'Hh7Kk9Mm2Pp4'.repeat(3)}`, '🔑 telegram-bot-token (hidden)'],
    [
      `eyJ${'hbGciOiJIUzI1NiJ9'}.${base64url(JSON.stringify({ sub: '1234567890' }))}.${'c2lnbmF0dXJl'}`,
      '🔑 token (hidden)',
    ],
    [`ya29.${'a0Af'.repeat(8)}`, '[hidden sign-in]'],
    [`1//0${'gAbCdEf1'.repeat(4)}`, '[hidden sign-in]'],
    [hook('slack-webhook'), '🔑 slack-webhook (hidden)'],
    [hook('discord-webhook'), '🔑 discord-webhook (hidden)'],
    [hook('teams-webhook'), '🔑 teams-webhook (hidden)'],
    [
      ['https://outlook.office365.com/webhook', '0a1b2c3d-1111@abc', 'IncomingWebhook', 'a1b2', 'f6a7'].join('/'),
      '🔑 teams-webhook (hidden)',
    ],
    [hook('zapier-webhook'), '🔑 zapier-webhook (hidden)'],
    [AGE, '🔑 age-key (hidden)'],
    [GOOGLE_CLIENT, '🔑 google-client-secret (hidden)'],
  ]
  expect(samples.length).toBe(KEY_SHAPES.length)
  samples.forEach(([value, hidden], index) => {
    const shape = KEY_SHAPES[index]
    expect(value.match(new RegExp(shape?.find.source ?? '^$'))?.[0], `${shape?.name} ${index}`).toBe(value)
    for (const size of [1, 7, 1000]) {
      const { shown, pieces } = streamed(`Here it is:\n${value}\nand on\n`, size)
      expect(shown, `${shape?.name} ${index} in pieces of ${size}`).toBe(`Here it is:\n${hidden}\nand on\n`)
      // Not even a part of it on the way: its end, or a line in its middle.
      for (const part of [
        value.slice(-8),
        ...value
          .split('\n')
          .slice(1, -1)
          .filter((line) => line.length >= 8),
      ]) {
        expect(
          pieces.some((piece) => piece.includes(part)),
          `${shape?.name} ${index} in pieces of ${size}`,
        ).toBe(false)
      }
    }
  })
  // A private key of PGP, which has "BLOCK" in its first and last line, an empty line and a checksum.
  for (const size of [1, 7, 1000]) {
    const { shown, kept } = streamed(`Here is the key:\n${PGP.join('\n')}\ndone\n`, size)
    expect(shown, `PGP in pieces of ${size}`).toBe('Here is the key:\n🔑 private-key (hidden)\ndone\n')
    expect(kept.map(({ value }) => value)).toEqual([PGP.join('\n')])
  }
  // The file of a key of PuTTY: its private lines go, whatever the length of the last one, and the rest stays.
  const file = [
    'PuTTY-User-Key-File-3: ssh-rsa',
    'Encryption: none',
    'Public-Lines: 1',
    `AAAAB3NzaC1yc2E${'public'.repeat(4)}`,
    ...PUTTY,
    'Private-MAC: 0a1b2c',
    '',
  ]
  for (const size of [1, 5, 1000]) {
    const { shown, kept } = streamed(file.join('\n'), size)
    expect(shown, `PuTTY in pieces of ${size}`).toBe(
      [...file.slice(0, 4), '🔑 private-key (hidden)', 'Private-MAC: 0a1b2c', ''].join('\n'),
    )
    expect(kept.map(({ value }) => value)).toEqual([PUTTY.join('\n')])
  }
  expect(hideInChat(file.join('\n'), prose, store().keep)).toBe(
    [...file.slice(0, 4), '🔑 private-key (hidden)', 'Private-MAC: 0a1b2c', ''].join('\n'),
  )
})

test('a private key longer than any pattern looks is still hidden whole while it streams in', () => {
  const body = Array.from({ length: 600 }, (_, line) => `${String(line).padStart(4, '0')}${'Ab1Cd2Ef3G'.repeat(6)}`)
  const key = ['-----BEGIN PGP PRIVATE KEY BLOCK-----', ...body, '-----END PGP PRIVATE KEY BLOCK-----'].join('\n')
  expect(key.length).toBeGreaterThan(30_000)
  const { shown, kept } = streamed(`The key:\n${key} password: hunter22\nand on\n`, 4_096)
  expect(shown).toBe('The key:\n🔑 private-key (hidden) password: 🔑 password (hidden)\nand on\n')
  expect(kept.map(({ value }) => value)).toEqual([key, 'hunter22'])
})

describe('ordinary words after a word like password', () => {
  const untouched = (text: string) => {
    const { kept, keep } = store()
    expect(hideInChat(text, prose, keep), text).toBe(text)
    expect(streamed(`${text}\n`, 3).shown, text).toBe(`${text}\n`)
    expect(secretsIn(text), text).toEqual([])
    expect(kept, text).toEqual([])
  }

  test('a sentence about a password stays as it is, in English and Burmese', () => {
    for (const text of [
      '**Password:** must be at least 12 characters long.',
      'Password: Must contain a digit',
      'Secret: Remember to rotate keys every month.',
      'Token: Authentication tokens expire after one hour.',
      '- **API key**: required for the paid plan',
      '- `api_key`: required for the paid plan',
      'The token: abcdefgh was rejected',
      'စကားဝှက်: အနည်းဆုံး ၈ လုံးရှိရမယ်',
      'စကားဝှက်: ပြောင်းလဲပြီးပါပြီ',
      'Reset password: Click the link in the email',
      'access_token: expires_in 3600',
      'password: getpass()',
      'Set the password= option in config',
      'The secret: keep it out of git',
      'passphrase: optional, defaults to empty',
      // Numbers with what they count, and the names of ways to sign and encrypt, which have digits too.
      'Password: 12-character minimum, 64bit salt',
      'password: 8-64 characters',
      'Token: HMAC-SHA256 signed, valid for 30s',
      'Token: RS256-signed JWT',
      'token: OAuth2 access tokens of the user',
      'Private key: RSA-4096, or ed25519 where it works',
      'secret key: AES-256-GCM',
      'Token: base64url without padding',
      'Password: bcrypt (cost 12)',
      'စကားဝှက်: မှားနေပါတယ်။ ပြန်စစ်ပါ',
    ]) {
      untouched(text)
    }
  })

  test('a value that looks like a password is still kept and hidden: letters with digits, or a sign inside it', () => {
    const cases: [string, string, string][] = [
      ['Login: admin / password: test123', 'Login: admin / password: 🔑 password (hidden)', 'test123'],
      ['password: abc123', 'password: 🔑 password (hidden)', 'abc123'],
      ['Password: p@ssword!', 'Password: 🔑 password (hidden)', 'p@ssword!'],
      ['The token: Tr0ub4dor&3 was rejected', 'The token: 🔑 token (hidden) was rejected', 'Tr0ub4dor&3'],
      // In Burmese a value ends where the script begins, which has no spaces.
      ['စကားဝှက်: hunter22ပါ', 'စကားဝှက်: 🔑 password (hidden)ပါ', 'hunter22'],
      ['စကားဝှက်က password: Xy7!pq9Zလို့ ပေးထားပါတယ်', 'စကားဝှက်က password: 🔑 password (hidden)လို့ ပေးထားပါတယ်', 'Xy7!pq9Z'],
      // In quotes or as code it is the value, whatever it looks like.
      ['Password: `correct-horse-battery`', 'Password: 🔑 password (hidden)', '`correct-horse-battery`'],
      ['password: "open sesame"', 'password: "🔑 password (hidden)"', 'open sesame'],
      // And so is what a line of a .env file or a shell gives a name, also among words.
      ['DB_PASSWORD=changeit', 'DB_PASSWORD=🔑 db-password (hidden)', 'changeit'],
      ['  export API_TOKEN=plainvalue', '  export API_TOKEN=🔑 api-token (hidden)', 'plainvalue'],
    ]
    for (const [text, hidden, value] of cases) {
      const { kept, keep } = store()
      expect(hideInChat(text, prose, keep), text).toBe(hidden)
      expect(kept.map((secret) => secret.value)).toEqual([value])
      expect(streamed(`${text}\n`, 3).shown, text).toBe(`${hidden}\n`)
    }
    // Only the name that begins the line is of a .env file: not one after other words.
    untouched('Set PORT=3000 and API_TOKEN=required')
    untouched('Then DB_PASSWORD=changes with each deploy')
  })

  test('a fence of code in a list or a quote, which is further in, is still code', () => {
    const text = [
      '1. Set it up:',
      '',
      '    ```ts',
      '    password: getPassword()',
      '    const token = uuid()',
      '    const secret = "hunter22"',
      '    ```',
      '',
      '- ```yaml',
      '  password: changeit',
      '  ```',
      '> ```env',
      '> API_TOKEN=plainvalue',
      '> ```',
      'password: changeit',
      '',
    ].join('\n')
    for (const size of [1, 7, 1000]) {
      const { shown, kept } = streamed(text, size)
      expect(shown, `in pieces of ${size}`).toBe(
        text
          .replace('"hunter22"', '"🔑 secret (hidden)"')
          .replace('  password: changeit', '  password: 🔑 password (hidden)')
          .replace('API_TOKEN=plainvalue', 'API_TOKEN=🔑 api-token (hidden)'),
      )
      expect(kept.map(({ value }) => value)).toEqual(['hunter22', 'changeit', 'plainvalue'])
    }
  })
})

test('a sign-in of Claude, ChatGPT or Google is one also inside other words, and the token that gets a new one', () => {
  const refresh = `sk-ant-ort01-${'Zz9'.repeat(10)}`
  const google = `ya29.${'a0Af'.repeat(8)}`
  const openai = `eyJhbGciOiJSUzI1NiJ9.${base64url(JSON.stringify({ iss: 'https://auth.openai.com' }))}.c2lnbmF0dXJl`
  for (const value of [
    refresh,
    `Bearer ${google}`,
    `Authorization: Bearer ${openai}`,
    JSON.stringify({ claudeAiOauth: { accessToken: CLAUDE_SIGN_IN, refreshToken: refresh } }),
    `GOOGLE_REFRESH=1//0${'gAbCdEf1'.repeat(4)}`,
  ]) {
    expect(isSignIn(value), value).toBe(true)
  }
  const other = `eyJhbGciOiJSUzI1NiJ9.${base64url(JSON.stringify({ iss: 'https://example.com' }))}.c2lnbmF0dXJl`
  for (const value of [
    'hunter22',
    `sk-ant-api03-${'Ab1'.repeat(10)}`,
    OPENAI,
    `Bearer ${other}`,
    'ya29. is how it starts',
  ]) {
    expect(isSignIn(value), value).toBe(false)
  }
  const { kept, keep } = store()
  expect(hideInChat(`refresh token: ${refresh}`, prose, keep)).toBe('refresh token: [hidden sign-in]')
  expect(hideInChat(`"auth": "Bearer ${google}"`, prose, keep)).toBe('"auth": "Bearer [hidden sign-in]"')
  expect(kept).toEqual([])
  expect(secretsIn(`refresh token: ${refresh}`)).toEqual([])
})

describe('what the task has as a secret already', () => {
  const VALUE = 'Hunter2-xyz-999'
  const known = new KnownValues([{ name: 'staging-db', value: VALUE }])
  const MARK = '🔑 staging-db (hidden)'
  const command: Place = { fence: { mark: '```', language: 'sh' }, command: true }

  test('is hidden under its name wherever an agent writes it again, in an answer or a command, and nothing new is kept', () => {
    const { kept, keep } = store()
    for (const text of [
      `Signed in as admin with the password ${VALUE}.`,
      `The admin password is ${VALUE}, as you gave it.`,
      `I used ${VALUE} for the test account.`,
      `password: ${VALUE}`,
    ]) {
      expect(hideInChat(text, prose, keep, 0, known), text).toBe(text.replace(VALUE, MARK))
      expect(streamed(`${text}\n`, 3, known).shown, text).toBe(`${text.replace(VALUE, MARK)}\n`)
    }
    for (const text of [
      `curl -u admin:${VALUE} https://example.test/api`,
      `mysql -uroot -p${VALUE} app`,
      `echo ${VALUE} | gh auth login --with-token`,
      `psql "postgres://admin:${VALUE}@localhost/app"`,
      `PGPASSWORD=${VALUE} psql -h db app`,
    ]) {
      expect(hideInChat(text, command, keep, 0, known), text).toBe(text.replace(VALUE, MARK))
    }
    expect(kept).toEqual([])
    // In the target of a link, where a space would break it.
    expect(hideInChat(`[the page](https://example.test/?key=${VALUE})`, prose, keep, 0, known)).toBe(
      '[the page](https://example.test/?key=•••)',
    )
    // Without them it stays, like before: only its shape is no secret.
    expect(hideInChat(`I used ${VALUE} for the test account.`, prose, keep)).toContain(VALUE)
  })

  test('also as JSON, a link and base64 have it, and the lines of a key of many lines', () => {
    const odd = 'pä"ss wörd/1+2'
    const key = [
      PEM[0],
      `b3BlbnNzaC1rZXktdjE${'AbCd'.repeat(10)}`,
      `AAAAB3NzaC1yc2E${'EfGh'.repeat(10)}`,
      'QUJD',
      PEM[3],
    ]
    const many = new KnownValues([
      { name: 'odd', value: odd },
      { name: 'deploy-key', value: `${key.join('\n')}\n` },
      { name: 'staging-db', value: VALUE },
    ])
    const hidden = (text: string) => hideInChat(text, prose, () => null, 0, many)
    expect(hidden(`{"password":${JSON.stringify(odd)}}`)).toBe('{"password":"🔑 odd (hidden)"}')
    // As JSON has it with ASCII alone, like `json.dumps` of Python and the logs of some CLIs.
    expect(hidden(String.raw`{"password":"p\u00e4\"ss w\u00f6rd/1+2"}`)).toBe('{"password":"🔑 odd (hidden)"}')
    expect(hidden(`https://example.test/?p=${encodeURIComponent(odd)}&x=1`)).toBe(
      'https://example.test/?p=🔑 odd (hidden)&x=1',
    )
    expect(hidden(`Authorization: Basic ${btoa(VALUE)}`)).toBe('Authorization: Basic 🔑 staging-db (hidden)')
    expect(hidden(`echo ${btoa(`${VALUE}\n`)} | base64 -d`)).toBe('echo 🔑 staging-db (hidden) | base64 -d')
    // A line of the key, like in the output of head, but not its first and last line, which every such key has.
    expect(hidden(`The second line is ${key[2]}.`)).toBe('The second line is 🔑 deploy-key (hidden).')
    expect(hidden(`It begins with ${key[0]}`)).toBe(`It begins with ${key[0]}`)
    expect(hidden(key.join('\n'))).toBe('🔑 deploy-key (hidden)')
    expect(formsOf(key.join('\n'))).not.toContain(key[0])
    // Only a line that is long and has no spaces: never a word or a sentence of a value of many lines.
    const lines = formsOf(`first line\nSECOND-LINE-OF-IT\nwords with spaces in a long line\n${key[2]}`)
    expect(lines.filter((form) => !/[\n\\%]|^[A-Za-z0-9+/_=-]{40,}$/.test(form))).toEqual(['SECOND-LINE-OF-IT'])
    // What hides more than the chat, like a diagnostics file, takes shorter lines and lines of words too.
    expect(formsOf('first line\nwords with spaces', { line: 8, spaced: true })).toEqual(
      expect.arrayContaining(['first line', 'words with spaces']),
    )
  })

  test('while it streams in no piece shows a part of it, also of a phrase with spaces, in pieces of any size', () => {
    const phrase = 'correct horse battery staple'
    const both = new KnownValues([
      { name: 'staging-db', value: VALUE },
      { name: 'phrase', value: phrase },
    ])
    const text = `I ran mysql -uroot -p${VALUE} app, and the phrase is ${phrase}. It worked.\nThat is correct, the horse won.\n`
    for (const size of [1, 2, 3, 5, 7, 8, 9, 16, 64, 1000]) {
      const { shown, pieces, kept } = streamed(text, size, both)
      expect(shown, `in pieces of ${size}`).toBe(
        'I ran mysql -uroot -p🔑 staging-db (hidden) app, and the phrase is 🔑 phrase (hidden). It worked.\nThat is correct, the horse won.\n',
      )
      expect(kept).toEqual([])
      for (const part of ['Hunt', 'xyz', 'correct horse', 'battery']) {
        expect(
          pieces.some((piece) => piece.includes(part)),
          `${part} in pieces of ${size}`,
        ).toBe(false)
      }
    }
    // Words that only begin like one go on at once when they turn out to be others.
    const masker = new ChatMasker(store().keep, () => both)
    expect(masker.push('That is correct')).toBe('That is ')
    expect(masker.push(', the horse')).toBe('correct, the ')
    expect(masker.push(' won.\n')).toBe('horse won.\n')
  })

  test('a secret that is kept while the words come is known from then on', () => {
    const kept: { name: string; value: string }[] = []
    const masker = new ChatMasker(
      (value, name) => {
        kept.push({ name, value })
        return name
      },
      () => new KnownValues(kept),
    )
    const shown =
      masker.push('The password: Zx81-made-now\nThen I ran login --pass Zx81-made-now again.\n') + masker.flush()
    expect(shown).toBe('The password: 🔑 password (hidden)\nThen I ran login --pass 🔑 password (hidden) again.\n')
    expect(kept).toEqual([{ name: 'password', value: 'Zx81-made-now' }])
  })

  test('a value of fewer than 8 characters is not looked for, which would take words of the answer', () => {
    const short = new KnownValues([{ name: 'pin', value: 'abc1234' }])
    expect(hideInChat('The id abc1234 is in the list.', prose, store().keep, 0, short)).toBe(
      'The id abc1234 is in the list.',
    )
  })

  test('with many secrets, long words take no longer for each of them', () => {
    const secrets = Array.from({ length: 500 }, (_, n) => ({
      name: `key-${n}`,
      value: `Value-${n}-${'x9Y8'.repeat(8)}`,
    }))
    const many = new KnownValues(secrets)
    const text = `${'Some words of an answer, with Value- and others. '.repeat(20_000)}${secrets[499]?.value}`
    const started = worked()
    expect(hideInChat(text, prose, store().keep, 0, many).endsWith('🔑 key-499 (hidden)')).toBe(true)
    expect(worked() - started).toBeLessThan(2_000)
  })
})

test('long words with a secret at every step take no longer for each one, whole or as they stream in', () => {
  const MB = 1024 * 1024
  const inputs = [
    'a password='.repeat(Math.ceil(MB / 11)).slice(0, MB),
    'password: hunter22 '.repeat(Math.ceil(MB / 19)).slice(0, MB),
    'x://u:'.repeat(Math.ceil(MB / 6)).slice(0, MB),
    'data:'.repeat(Math.ceil(MB / 5)).slice(0, MB),
  ]
  for (const text of inputs) {
    const name = text.slice(0, 19)
    let started = worked()
    secretsIn(text)
    expect(worked() - started, `${name} whole`).toBeLessThan(4_000)
    started = worked()
    const masker = new ChatMasker(() => 'x')
    for (let at = 0; at < text.length; at += 64 * 1024) masker.push(text.slice(at, at + 64 * 1024))
    masker.flush()
    expect(worked() - started, `${name} as it streams in`).toBeLessThan(8_000)
  }
})
