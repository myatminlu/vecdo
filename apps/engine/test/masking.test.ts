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
    // A JWT cut after its second part still tells who it is of.
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0',
    `xoxe-1-${'abcdef1234'.repeat(2)}`,
    `xapp-1-${'A0B1C2D3E4'.repeat(2)}`,
    `ya29.${'a0AfH6SMB'.repeat(3)}`,
    `whsec_${'MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw'}`,
    `hf_${'aBcD1234'.repeat(5)}`,
    '1234567890:AAHabcdefghijklmnopqrstuvwxyz012345',
    '1//0gAbCdEfGhIjKlMnOpQrStUvWxYz0123456789',
  ]
  for (const key of keys) {
    expect(withoutSecrets(`use ${key} for it`), key).toBe('use [hidden key] for it')
  }
  const pem = '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXk\nAAAA\n-----END OPENSSH PRIVATE KEY-----'
  expect(withoutSecrets(`key:\n${pem}\nthanks`)).toBe('key:\n[hidden key]\nthanks')
  const pgp = '-----BEGIN PGP PRIVATE KEY BLOCK-----\n\nlQOYBGX1abcdEFGHijkl\n-----END PGP PRIVATE KEY BLOCK-----'
  expect(withoutSecrets(`a ${pgp} b`)).toBe('a [hidden key] b')
  // The end of a key whose start was cut off, like the last lines of an output.
  const tail = `${'MIIEowIBAAKCAQEAu1SU1LfVLPHCozMxH2Mo4lgOEePzNm0t'.repeat(1)}\n7onLRnrq0/IzW7yWR7QkrmBL7jTKEn5u+qKhbwKfBstIs+bM\n-----END RSA PRIVATE KEY-----`
  expect(withoutSecrets(`output: ${tail}\ndone`)).toBe('output: [hidden key]\ndone')
  const putty =
    'Public-Lines: 1\nAAAAC3NzaC1lZDI1NTE5AAAAIOpqr\nPrivate-Lines: 1\nAAAAIGxQ9mNz4V8bS2pR7tY1uW3eX5cZ0aB6dF8gH2jK4lM\nPrivate-MAC: 9c2f'
  expect(withoutSecrets(putty)).toBe('Public-Lines: 1\nAAAAC3NzaC1lZDI1NTE5AAAAIOpqr\n[hidden key]Private-MAC: 9c2f')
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
    'OPENAI_API_KEY=[hidden key]\nDB_PASSWORD=[hidden password]\nMAX_TOKENS=4096',
  )
  expect(withoutSecrets('use this account test all tester@example.com, Pa55word!')).toBe(
    'use this account test all tester@example.com, [hidden password]',
  )
  expect(withoutSecrets('login: tester@example.com / Secr3t99')).toBe('login: tester@example.com / [hidden password]')
})

test('a secret given to a command, in a header, a cookie or a link is hidden', () => {
  const cases: [string, string][] = [
    ['curl -H "authorization: bearer abcdefghijklmnop1234"', 'curl -H "authorization: bearer [hidden key]"'],
    ['AUTHORIZATION: basic YWxpY2U6c2VjcmV0', 'AUTHORIZATION: basic [hidden key]'],
    ['https://x.dev/?auth=Bearer%20abcdefghijklmnop1234', 'https://x.dev/?auth=Bearer%20[hidden key]'],
    ['Cookie: session=abc123; theme=dark', 'Cookie: [hidden key]'],
    ['Set-Cookie: id=a3fWa; Path=/; HttpOnly', 'Set-Cookie: [hidden key]; HttpOnly'],
    ['curl --cookie "sid=abc123" https://x.dev', 'curl --cookie [hidden key] https://x.dev'],
    ['https://x.dev/cb?access_token=abcd1234efgh&state=1', 'https://x.dev/cb?access_token=[hidden key]&state=1'],
    ['PGPASSWORD=hunter2 psql -h db', 'PGPASSWORD=[hidden password] psql -h db'],
    ['MYSQL_PWD=abc mysql', 'MYSQL_PWD=[hidden password] mysql'],
    ['mysql -u root -pS3cret app', 'mysql -u root -p[hidden password] app'],
    ['curl -u alice:S3cret https://x.dev', 'curl -u alice:[hidden password] https://x.dev'],
    ['deploy --password=hunter2 --api-key abc123', 'deploy --password=[hidden password] --api-key [hidden password]'],
    ['sshpass -p S3cretSsh99 ssh pi@raspberrypi.local', 'sshpass -p [hidden password] ssh pi@raspberrypi.local'],
    ['docker login -u aung -p S3cretPass99 ghcr.io', 'docker login -u aung -p [hidden password] ghcr.io'],
    ['redis-cli -h cache -a S3cretRedis99 ping', 'redis-cli -h cache -a [hidden password] ping'],
    ['sqlcmd -S . -U sa -P "Str0ng!Passw0rd" -Q "select 1"', 'sqlcmd -S . -U sa -P [hidden password] -Q "select 1"'],
    ['Server=db;UID=sa;PWD=Str0ngPassw0rd;', 'Server=db;UID=sa;PWD=[hidden password];'],
    ['openssl pkcs12 -export -passout pass:S3cretP12', 'openssl pkcs12 -export -passout pass:[hidden password]'],
    [
      '$password = ConvertTo-SecureString "P@ssw0rd99" -AsPlainText -Force',
      '$password = ConvertTo-SecureString [hidden password] -AsPlainText -Force',
    ],
    [
      'https://app.example.com/cb#access_token=opaqueAbCdEf0123456789',
      'https://app.example.com/cb#access_token=[hidden key]',
    ],
    [
      'https://b.blob.core.windows.net/c?sv=2024&sig=AbCdEf012345%3D',
      'https://b.blob.core.windows.net/c?sv=2024&sig=[hidden key]',
    ],
    [
      'mongodb+srv://aung:S3cretMongo@cluster0.mongodb.net/test',
      'mongodb+srv://aung:[hidden password]@cluster0.mongodb.net/test',
    ],
    // After the \n of a text in JSON, where no word starts.
    [
      String.raw`"a\nAWS_SECRET_ACCESS_KEY=wJalrXUtnFEMIK7MDENG\nDB_PASS=x1y"`,
      String.raw`"a\nAWS_SECRET_ACCESS_KEY=[hidden key]\nDB_PASS=[hidden password]"`,
    ],
  ]
  for (const [text, hidden] of cases) expect(withoutSecrets(text), text).toBe(hidden)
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
    'git checkout -b feature && git push -u origin main',
    'docker run -u 1000:1000 node:24',
    'mysql -u root -p app',
    'npm test -- --passWithNoTests',
    'USE_PASSWORD=true',
    'PWD=/home/me OLDPWD=/tmp',
    'Use basic authentication for the API.',
    'Authorization: required for every request',
    // What the review of the rules for links, cookies and commands found that must stay.
    'docker run --rm -u node:node -v "$PWD":/app node:24 npm test',
    'docker exec -it -u root:root web bash',
    'curl --cookie cookies.txt --cookie-jar cookies.txt https://example.com',
    'const authorization = req.headers.authorization',
    'let authorization = request.headers.get("authorization")',
    'Set up a basic python-3.12.1-slim image for the API',
    'The response sets Set-Cookie: SameSite=Lax by default, which is fine',
    'Cookie: name=value pairs are separated by semicolons',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a placeholder of code or CI, which stays
    'fetch(`/api/items?token=${token}`)',
    'See https://example.com/docs?token=YOUR_TOKEN for the format',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a placeholder of code or CI, which stays
    'PGPASSWORD: ${{ secrets.DB_PASSWORD }}',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a placeholder of code or CI, which stays
    'POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}',
    'MYSQL_ROOT_PASSWORD=<your password>',
    'DB_PASSWORD=changeme',
    'docker build --secret id=npmrc,src=$HOME/.npmrc .',
    'gcloud secrets versions access latest --secret=db-password',
    'npx vercel deploy --prod --token $VERCEL_TOKEN',
    'Use --password-stdin rather than --password because it is safer',
    'Run it with --token and the CLI asks for the rest',
    'Install mysql, then cp -pr backups/ /srv/backups',
    'kubectl create secret generic db --from-file=password.txt',
    'WIFI_PASSPHRASE: string',
    '$password = Read-Host -AsSecureString',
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
