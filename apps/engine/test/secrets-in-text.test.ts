import { expect, onTestFinished, test, vi } from 'vitest'
import { HeardOf, seenIn } from '../src/secrets-in-text.ts'

// What of a text holds up a push of documents, or a message of Vecdo Bot to a task (secrets-in-text.ts): what has the shape
// of a password or a key always does, what only stands there as one until who wrote it has looked at it, and a word of the
// text never.

const KEY = `sk-ant-api03-${'Ab3xK9'.repeat(8)}`

/** A word of the text, the name of something in code, or what only stands for a password. */
const NONE = [
  'Password manager၊ hardware key နဲ့ offline မိတ္တူ',
  'one master key (Telegram webhook secret = HMAC of the connection id).',
  'fetchFile(fileRef: string, token: string): Promise<{ bytes: Uint8Array }>;',
  'verify(raw: Uint8Array, headers: Headers, secret: string, checkAge: boolean): boolean;',
  'another key is needed, which takes the password (`410 SET_UP_AGAIN`); an open session',
  'one `{ password }` (`sessions.password_confirmed_at`, `D-153`); the other one',
  '- **The own password** (`own-password.ts`): wherever somebody',
  'asked as any password (`withOwnSecrets` in `apps/engine/src/secret-paths.ts`).',
  'Passwords: Argon2id with 64 MB',
  'Password: Argon2id',
  'Token: JWT',
  'password: required, at least 12 letters',
  '| password | varchar(255) |',
  'The token is kept in a cookie, and the password is optional.',
  'SESSION_SECRET: 32 random bytes in base64',
  'the token: a random UUID',
  'client secret -> Settings',
  // Two names of a thing beside each other, and a word with a joint.
  'ငွေ, sign-in, password/key, backup မရှိတဲ့ ဖျက်တာတွေက အရင်အတိုင်း။',
  'Email + password sign-in. Returns tokens at once.',
  'the link token is single-use, and the secret is one-time',
  'The first login asks for a new password (D-097); 2FA is optional (D-098)',
  'The password is a 12-letter word, and the token is 32-byte long',
  '~1.5k token: name၊ task၊ ခရီး၊ VIP',
  // What stands between two that are in quotes.
  'the button says "Set password" and "Change password"',
  'wrong "Invalid email or password", and adds no "ACCOUNT_SUSPENDED"',
  'labels "Username" / "Password"; button "ဝင်မည်"',
  '# Output: @e1 [input type="email"], @e2 [input type="password"], @e3 [button] "Submit"',
  '3. Forgot-password: "Too many attempts. Try again in 15 minutes."',
  // Code that hands one on, and what stands for one.
  'password: user.password, // NEVER include password!',
  'socket.auth = { token: accessToken };',
  'password: hashedPassword,',
  'token: access_token,',
  "secret: config.getOrThrow<string>('JWT_SECRET'),",
  'password: Joi.string().required(),',
  'const SENSITIVE_KEY = /password|token|secret|api[_-]?key/i;',
  '-H "Authorization: Bearer YOUR_JWT_TOKEN" \\',
  '-H "Authorization: Bearer $TOKEN" \\',
  'DB_PASSWORD=<your password>',
  'DB_PASSWORD=changeme',
  'DATABASE_URL=postgresql://username:password@localhost:5432/shop',
  'POSTGRES_PASSWORD=postgres',
  `STRIPE_SECRET_KEY=sk_live_${'X'.repeat(24)}`,
  // The beginning of one, of which the rest is left out.
  'STRIPE_SECRET_KEY=sk_live_...',
  'STRIPE_WEBHOOK_SECRET=whsec_1234567890...',
  '"accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."',
  'Password:\n\n```bash\npnpm start\n```',
  '-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----',
]

/** What may be one: only who knows what the text means can tell. */
const MAYBE = [
  'password: sunshine',
  'Of staging, password: sunshine, user: admin',
  'Business accounts share the password `seed-password-local-only` and each',
  'owner `shop`, password `local-only`; application role `shop_api`',
  'Demo accounts have the password `yec2026` (like `owner@example.com`)',
  'with the module: demo@example.com / demo1234',
  'password: "correct.horse.battery"',
  'password: "correct horse battery staple"',
  'password: "Correct Horse 42"',
  'DATABASE_URL=postgres://shop:local_test_pass@postgres:5432/shop',
  'GF_SECURITY_ADMIN_PASSWORD=admin',
  'DB_PASSWORD=pa,ss;word9',
  'password က Sunshine2026 ပါ',
  'The password is Sunshine2026.',
  'token: 86400',
  'password: 12345678',
  'mysql -pSECRET1 shop',
  'The first account is root (hunter2).\nIts password (hunter2) has to go.',
  'Password:\nsunny2026',
]

/** What has the shape of one, whatever anybody says of it. */
const SURE = [
  'password: Hunter2Hunter2',
  'Password: `Sunshine2026!`',
  'postgres://app:s3cretpw@db.example.com/shop',
  'API_KEY=abcd1234efgh5678',
  '"password": "StrongPass123!"',
  'NOTION_OAUTH_CLIENT_SECRET=secret_Ab3xK9Ab3xK9Ab3xK9Ab3xK9',
  `Use ${KEY}`,
  `Use ${KEY}...`,
  `-----BEGIN PRIVATE KEY-----\n${'MIIEvQIBADANBgkqhkiG9w0BAQEFAASC'.repeat(6)}\n-----END PRIVATE KEY-----`,
]

test('a word of the text, a name of code and what only stands for a password are none', () => {
  for (const text of NONE) expect(seenIn(text), text).toEqual([])
})

test('a plain word that stands there as a password may be one, and who wrote it hears of it', () => {
  for (const text of MAYBE) expect(seenIn(text), text).toMatchObject([{ isSure: false }])
})

test('what has the shape of a password or a key is one', () => {
  for (const text of SURE) expect(seenIn(text), text).toMatchObject([{ isSure: true }])
})

test('it is told where it stands, without it and without another one beside it', () => {
  const text = `# Shop\n\nKeep in mind: nothing.\n\nThe staging password: sunshine, and the key ${KEY} of it.\n`
  const seen = seenIn(text)
  expect(seen.map(({ line, isSure }) => ({ line, isSure }))).toEqual([
    { line: 5, isSure: true },
    { line: 5, isSure: false },
  ])
  for (const { shown } of seen) {
    expect(shown).toContain('[hidden]')
    expect(shown).toContain('The staging password')
    expect(shown).not.toContain('sunshine')
    expect(shown).not.toContain(KEY)
  }
  // A long line says only what is around it.
  const long = `${'The shop has many orders. '.repeat(400)}Its password: sunshine. ${'And more. '.repeat(400)}`
  expect(seenIn(long)[0]?.shown.length).toBeLessThan(200)
})

test('a word counts only where it stands as a password, and each one once', () => {
  const text = 'You are welcome.\n\nA welcome mail is sent.\n\nDefault password: welcome\nAgain, password: welcome\n'
  expect(seenIn(text)).toMatchObject([{ value: 'welcome', line: 5, isSure: false }])
  expect(seenIn('You are welcome.\n\nA welcome mail is sent.\n')).toEqual([])
  // Two rules find the same one, one of them without its last sign.
  expect(seenIn('{ "password": "StrongPass123!" }\n\nlogin({ password: \'StrongPass123!\' })')).toHaveLength(1)
})

test('a document of many lines with many of them is read in no time', () => {
  const many = Array.from(
    { length: 20_000 },
    (_, n) => `| user${n}@example.com | password: word${n}x | token: string |`,
  )
  const begin = performance.now()
  expect(seenIn(many.join('\n'))).toHaveLength(50)
  expect(performance.now() - begin).toBeLessThan(5_000)
})

test('what may be one holds its writer up once, and what is one always does', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  onTestFinished(() => void vi.useRealTimers())
  const heard = new HeardOf()
  const [maybe, other, sure] = [
    { isSure: false, mark: 'a' },
    { isSure: false, mark: 'b' },
    { isSure: true, mark: 'c' },
  ]
  expect(heard.unheard('chat', [maybe, sure])).toEqual([maybe, sure])
  heard.tells('chat', [maybe, sure])
  // What the same answer wanted besides, before anybody could read that, does not go by it.
  expect(heard.unheard('chat', [maybe, sure])).toEqual([maybe, sure])
  const asked = Date.now()
  vi.advanceTimersByTime(5_000)
  expect(heard.unheard('chat', [maybe, other, sure])).toEqual([other, sure])
  // Nor does it once Vecdo had looked for long: it counts when the answer wanted that.
  expect(heard.unheard('chat', [maybe, other, sure], asked)).toEqual([maybe, other, sure])
  // Nobody else has heard of it.
  expect(heard.unheard('another', [maybe])).toEqual([maybe])
  for (let n = 0; n < 200; n++) heard.tells(`chat ${n}`, [maybe])
  expect(heard.unheard('chat', [maybe])).toEqual([maybe])
})
