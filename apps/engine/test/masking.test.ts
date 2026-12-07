import { expect, test } from 'vitest'
import { hideSecrets, withoutSecrets } from '../src/masking.ts'

test('keys with a known format are hidden wherever they are', () => {
  const keys = [
    `sk-ant-api03-${'a1B2'.repeat(10)}`,
    `sk-proj-${'x9Y8'.repeat(8)}`,
    `ghp_${'A1b2C3d4'.repeat(5)}`,
    `github_pat_${'11ABCDEFG0'.repeat(5)}`,
    `glpat-${'abcd1234'.repeat(3)}`,
    'xoxb-1234567890-abcdefghij',
    'AKIAIOSFODNN7EXAMPLE',
    `AIza${'Sy0123456789abcdefghijklmnopqrstu_-'.slice(0, 35)}`,
    `sk_live_${'4eC39HqLyjWDarjtT1zdp7dc'}`,
    `npm_${'a1b2c3d4e5'.repeat(4).slice(0, 36)}`,
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
  ]
  for (const key of keys) {
    expect(withoutSecrets(`use ${key} for it`), key).toBe('use [hidden key] for it')
  }
  const pem = '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXk\nAAAA\n-----END OPENSSH PRIVATE KEY-----'
  expect(withoutSecrets(`key:\n${pem}\nthanks`)).toBe('key:\n[hidden key]\nthanks')
})

test('a password after what names it is hidden, in English and Burmese', () => {
  expect(hideSecrets('the password is Hunter2!')).toEqual({
    text: 'the password is [hidden password]',
    kinds: ['password'],
  })
  expect(withoutSecrets('password: sunshine')).toBe('password: [hidden password]')
  expect(withoutSecrets('Password = "my secret 1"')).toBe('Password = [hidden password]')
  expect(withoutSecrets('set the password to Abc12345 please')).toBe('set the password to [hidden password] please')
  expect(withoutSecrets('{"password":"s3cret!x"}')).toBe('{"password":[hidden password]}')
  expect(withoutSecrets('password က Abc12345 ပါ')).toBe('password က [hidden password] ပါ')
  expect(withoutSecrets('စကားဝှက်က Qwe!2345')).toBe('စကားဝှက်က [hidden password]')
  expect(withoutSecrets('token: 9f8e7d6c5b4a')).toBe('token: [hidden key]')
  expect(withoutSecrets('api key = abcd-efgh-ijkl')).toBe('api key = [hidden key]')
  expect(withoutSecrets('curl -H "Authorization: Bearer abcdefghijklmnop1234"')).toBe(
    'curl -H "Authorization: Bearer [hidden key]"',
  )
})

test('a login in a link, in an .env file and after an email address is hidden', () => {
  expect(withoutSecrets('DATABASE_URL=postgres://admin:pa55@db.example.com/app')).toBe(
    'DATABASE_URL=postgres://admin:[hidden password]@db.example.com/app',
  )
  expect(withoutSecrets('OPENAI_API_KEY=abcdefghijklmnop\nDB_PASSWORD=supersecretvalue\nMAX_TOKENS=4096')).toBe(
    'OPENAI_API_KEY=[hidden key]\nDB_PASSWORD=[hidden key]\nMAX_TOKENS=4096',
  )
  expect(withoutSecrets('use this account test all tester@example.com, Pa55word!')).toBe(
    'use this account test all tester@example.com, [hidden password]',
  )
  expect(withoutSecrets('login: tester@example.com / Secr3t99')).toBe('login: tester@example.com / [hidden password]')
})

test('words of a sentence and code stay as they are', () => {
  const plain = [
    'Reset the password flow and show an error when the password is wrong.',
    'The token count is 4096, and max_tokens = 128000.',
    'const tokenLimit = 10',
    'MAX_TOKENS=4096',
    'Write to tester@example.com tomorrow, thanks!',
    'echo $(pwd)/build2 && cat /etc/passwd',
    'password: <your password>',
    'password: ********',
    'The secret is out.',
    'Ask the client for the api key first.',
    'Use git@github.com:myatminlu/vecdo.git',
    'The commit 3c87aed4b1d2e5f60718293a4b5c6d7e8f901234 fixed it.',
    'a task-specific-name-that-is-very-long-indeed',
  ]
  for (const text of plain) expect(hideSecrets(text), text).toEqual({ text, kinds: [] })
})

test('a secret is hidden once, and what was hidden is told', () => {
  const key = `sk-ant-api03-${'q1W2'.repeat(10)}`
  expect(hideSecrets(`token: ${key}`)).toEqual({ text: 'token: [hidden key]', kinds: ['key'] })
  expect(hideSecrets(withoutSecrets('password: Hunter2!'))).toEqual({ text: 'password: [hidden password]', kinds: [] })
  expect(hideSecrets(`password: Hunter2! and ${key}`).kinds.sort()).toEqual(['key', 'password'])
})

test('long words of the notes take no time, since no pattern starts again inside them', () => {
  for (const text of ['x'.repeat(200_000), 'A'.repeat(200_000), 'a.b'.repeat(70_000), 'a-b_c'.repeat(40_000)]) {
    const started = performance.now()
    expect(withoutSecrets(text)).toBe(text)
    expect(performance.now() - started, text.slice(0, 5)).toBeLessThan(500)
  }
})
