import { expect, test } from 'vitest'
import { hideSecrets, maskedIn, safeJson, secretsOf, withoutSecrets } from '../src/masking.ts'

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
  expect(withoutSecrets(putty)).toBe('Public-Lines: 1\nAAAAC3NzaC1lZDI1NTE5AAAAIOpqr\n[hidden key]\nPrivate-MAC: 9c2f')
  // The end of a key with the name of its file and the number of the line in front, as grep -rn shows it.
  const found = tail.split('\n').map((line, n) => `keys/id_rsa:${n + 20}:${line}`)
  expect(withoutSecrets(`${found.join('\n')}\ndone`)).toBe('[hidden key]\ndone')
  const onWindows = tail.split('\n').map((line, n) => `C:\\keys\\id_rsa:${n + 20}:${line}`)
  expect(withoutSecrets(`${onWindows.join('\r\n')}\r\ndone`)).toBe('[hidden key]\r\ndone')
})

test('the link of a webhook is a key, also with the slashes of JSON as PHP writes them', () => {
  // Made of pieces, as the push protection of GitHub would take a whole one in a file for a real one.
  const hooks = [
    ['https://hooks.slack.com/services', 'T024BE7LD', 'B01234ABCDE', 'Zq8xVb3nM4kL9pR2tY6wE1uI'],
    ['https://discord.com/api/webhooks', '123456789012345678', 'AbCdEf0123'.repeat(6)],
    ['https://contoso.webhook.office.com/webhookb2', 'abc-123@def', 'IncomingWebhook', '0a1b2c', 'd3e4f5'],
    [
      'https://outlook.office.com/webhook',
      '0a1b2c3d-1111-2222-3333-444455556666@abc',
      'IncomingWebhook',
      'a1b2',
      'f6a7',
    ],
    ['https://hooks.zapier.com/hooks/catch', '1234567', 'abcdefg'],
  ]
  for (const pieces of hooks) {
    const hook = pieces.join('/')
    expect(withoutSecrets(`curl -X POST ${hook} -d x`), hook).toBe('curl -X POST [hidden key] -d x')
    expect(withoutSecrets(`{"hook":"${pieces.join(String.raw`\/`)}"}`), hook).toBe('{"hook":"[hidden key]"}')
  }
  // A link to the documentation of one is none.
  const plain = 'See https://api.slack.com/messaging/webhooks and https://zapier.com/apps/webhook/integrations'
  expect(withoutSecrets(plain)).toBe(plain)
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
  // Words with dots between them are a password too, after a colon and in quotes. Only after an = and without quotes
  // they are a property of code, like in "const token = response.data.token". Not after the key of a properties file,
  // which has dots itself, starts its line and has no space at its =, nor after a name of two words, which no code has.
  const dotted: [string, string][] = [
    ['password: correct.horse.battery', 'password: [hidden password]'],
    ['    password = "correct.horse.battery"', '    password = [hidden password]'],
    ['password := "Correct.Horse.Battery"', 'password := [hidden password]'],
    ['the password is Correct.Horse.Battery', 'the password is [hidden password]'],
    ['{"password":"correct.horse.battery"}', '{"password":[hidden password]}'],
    ['token: response.data.token', 'token: [hidden key]'],
    ['spring.datasource.password=correct.horse.battery', 'spring.datasource.password=[hidden password]'],
    [
      'quarkus.http.port=8080\n  quarkus.datasource.password=correct.horse.battery\n',
      'quarkus.http.port=8080\n  quarkus.datasource.password=[hidden password]\n',
    ],
    // As a file tool, cat -n and grep -n show the line, and in a text of JSON.
    ['    12→db.password=correct.horse.battery', '    12→db.password=[hidden password]'],
    ['12:mail.smtp.password=correct.horse.battery', '12:mail.smtp.password=[hidden password]'],
    [
      String.raw`"     3\tdb.port=5432\n     4\tdb.password=correct.horse.battery\n"`,
      String.raw`"     3\tdb.port=5432\n     4\tdb.password=[hidden password]\n"`,
    ],
    ['client secret = correct.horse.battery', 'client secret = [hidden key]'],
    ['The api key = correct.horse.battery', 'The api key = [hidden key]'],
  ]
  for (const [text, hidden] of dotted) expect(withoutSecrets(text), text).toBe(hidden)
  expect(withoutSecrets('token: 9f8e7d6c5b4a')).toBe('token: [hidden key]')
  // A header named like a token, whose secret is short.
  expect(withoutSecrets('curl -H "X-Token: Bearer abc123def456"')).toBe('curl -H "X-Token: Bearer [hidden key]"')
  expect(withoutSecrets('ပတ်စ်ဝဒ်က Sunshine2026 ပါ')).toBe('ပတ်စ်ဝဒ်က [hidden password] ပါ')
  // Burmese has no space before the next word, like ပါ or လို့: the password ends where the letters of such a script
  // begin, and those stay. So do Thai and the others that are written without spaces.
  const beforeTheNextWord: [string, string][] = [
    ['staging ရဲ့ password က hunter-two!ပါ', 'staging ရဲ့ password က [hidden password]ပါ'],
    ['စကားဝှက်က correcthorsebatteryပါ', 'စကားဝှက်က [hidden password]ပါ'],
    ['password က correcthorsebatteryပါ', 'password က [hidden password]ပါ'],
    [
      'admin account ရဲ့ password က Pa$$word!ပါ၊ login ဝင်ပြီး စစ်ပေးပါ',
      'admin account ရဲ့ password က [hidden password]ပါ၊ login ဝင်ပြီး စစ်ပေးပါ',
    ],
    ['password က Pa$$word! ပါ', 'password က [hidden password] ပါ'],
    ['password ကို Pa$$word!လို့ ပြောင်းထားတယ်', 'password ကို [hidden password]လို့ ပြောင်းထားတယ်'],
    ['staging ရဲ့ password က Hunter2ပါ', 'staging ရဲ့ password က [hidden password]ပါ'],
    ['token is abcd1234efghပါ', 'token is [hidden key]ပါ'],
    ['password is hunter-two!ครับ', 'password is [hidden password]ครับ'],
    // A word right before ပါ, လို့, ။ or ၊ is the password that was named, also a weak one that looks like a word.
    ['staging ရဲ့ password က sunshineပါ', 'staging ရဲ့ password က [hidden password]ပါ'],
    ['password ကို qwertလို့ ပြောင်းထားတယ်', 'password ကို [hidden password]လို့ ပြောင်းထားတယ်'],
    ['admin ရဲ့ password က Sunshine!ပါ', 'admin ရဲ့ password က [hidden password]ပါ'],
    ['စကားဝှက်က sunshineပါ', 'စကားဝှက်က [hidden password]ပါ'],
    ['password က 54321ပါ။', 'password က [hidden password]ပါ။'],
    // The same before what ends a sentence in Thai, ครับ, ค่ะ and คะ, and in Japanese, です.
    ['password is sunshineครับ', 'password is [hidden password]ครับ'],
    ['the password is sunshineค่ะ', 'the password is [hidden password]ค่ะ'],
    ['password is qwertคะ', 'password is [hidden password]คะ'],
    ['password => Sunshine!です', 'password => [hidden password]です'],
    // After a : or an = all of it is the value, also in such a script, and so is a word with a digit after its letters.
    ['password=パスワード123', 'password=[hidden password]'],
    ['password: 密码abc123', 'password: [hidden password]'],
    ['password: ရွှေ12345', 'password: [hidden password]'],
    ['စကားဝှက်က ရွှေ12345ပါ', 'စကားဝှက်က [hidden password]'],
    ['password: hunter2ပါword', 'password: [hidden password]'],
    ['password က Sunshineပါ2026', 'password က [hidden password]'],
  ]
  for (const [text, hidden] of beforeTheNextWord) expect(withoutSecrets(text), text).toBe(hidden)
  // The notice that a message seems to have a password counts on this.
  expect(hideSecrets('admin ရဲ့ password က hunter-two!ပါ').kinds).toEqual(['password'])
  expect(hideSecrets('staging ရဲ့ password က sunshineပါ').kinds).toEqual(['password'])
  expect(hideSecrets('password ကို qwertလို့ ပြောင်းထားတယ်').kinds).toEqual(['password'])
  expect(hideSecrets('password is sunshineครับ').kinds).toEqual(['password'])
  expect(hideSecrets('spring.datasource.password=correct.horse.battery').kinds).toEqual(['password'])
  expect(withoutSecrets('api key = abcd-efgh-ijkl')).toBe('api key = [hidden key]')
  expect(withoutSecrets('curl -H "Authorization: Bearer abcdefghijklmnop1234"')).toBe(
    'curl -H "Authorization: Bearer [hidden key]"',
  )
})

test('the passwords and keys of a text are given as they stand there, so that the same ones are found elsewhere', () => {
  const key = `ghp_${'A1b2C3d4'.repeat(5)}`
  const tail = 'MIIEowIBAAKCAQEAu1SU1LfVLPHCozMxH2Mo4lgOEePzNm0t\nIzW7yWR7QkrmBL7jTKEn5u\n-----END RSA PRIVATE KEY-----'
  const found: [string, string[]][] = [
    [`Use ${key} here, and password: Hunter2! there`, [key, 'Hunter2']],
    ['db_password = "correct horse 1"\nport = 5432', ['correct horse 1']],
    ['DATABASE_URL=postgres://admin:pa55@db.example.com/app', ['pa55']],
    ['staging ရဲ့ password က hunter-two!ပါ', ['hunter-two']],
    [`output: ${tail}\ndone`, [tail]],
    ['The password is wrong, and password: <yours>', []],
  ]
  for (const [text, values] of found) {
    expect(secretsOf(text), text).toEqual(values)
    expect(values.filter((value) => !text.includes(value))).toEqual([])
  }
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
  // The address of a server by its number counts like one with a name.
  expect(withoutSecrets('use root@10.0.0.5, Hunter2Hunter2 to get in')).toBe(
    'use root@10.0.0.5, [hidden password] to get in',
  )
  // Of a repository only the address stays, not a login that is called git.
  for (const login of ['git@example.com, Hunter2Hunter2', 'git@example.com Hunter2Hunter2', 'git@example.com:Hunter2x'])
    expect(withoutSecrets(login)).toMatch(/^git@example\.com[,: ]+\[hidden password\]$/)
  expect(withoutSecrets('me@example.com:team2/shop.git')).toBe('me@example.com:[hidden password]')
  // A comma or a semicolon is a sign of a password like any other: in an .env file, after export, after ENV of a
  // Dockerfile, in the list and the map of Compose, in quotes, and in the Env of docker inspect. Also after the set of
  // cmd.exe, and with spaces around the = as in an INI file.
  const lines: [string, string][] = [
    ['DB_PASSWORD=pa,ss;word99', 'DB_PASSWORD=[hidden password]'],
    ['DB_PASSWORD_PROD=pa,ss99word', 'DB_PASSWORD_PROD=[hidden password]'],
    ['export DB_PASSWORD=pa,ss99word', 'export DB_PASSWORD=[hidden password]'],
    ['ENV DB_PASSWORD=pa,ss99word', 'ENV DB_PASSWORD=[hidden password]'],
    [
      '    environment:\n      - DB_PASSWORD=pa,ss99word\n',
      '    environment:\n      - DB_PASSWORD=[hidden password]\n',
    ],
    ['    environment:\n      DB_PASSWORD: pa,ss99word\n', '    environment:\n      DB_PASSWORD: [hidden password]\n'],
    ['DB_PASSWORD="pa ss,word99" # staging', 'DB_PASSWORD=[hidden password] # staging'],
    [
      '"Env": ["DB_PASSWORD=pa,ss;word99", "PATH=/usr/bin"]',
      '"Env": ["DB_PASSWORD=[hidden password]", "PATH=/usr/bin"]',
    ],
    [String.raw`"a\nexport DB_PASSWORD=pa,ss99word\nb"`, String.raw`"a\nexport DB_PASSWORD=[hidden password]\nb"`],
    ['set DB_PASSWORD=pa,ss99word', 'set DB_PASSWORD=[hidden password]'],
    ['SET DB_PASSWORD=pa,ss99word', 'SET DB_PASSWORD=[hidden password]'],
    ['C:\\app> echo on\r\nset SMTP_PASS=pa;ss99word\r\n', 'C:\\app> echo on\r\nset SMTP_PASS=[hidden password]\r\n'],
    ['DB_PASSWORD = pa,ss99word', 'DB_PASSWORD = [hidden password]'],
    ['[client]\nMYSQL_PWD= pa,ss99word\n', '[client]\nMYSQL_PWD= [hidden password]\n'],
    [String.raw`"a\nset DB_PASSWORD = pa,ss99word\nb"`, String.raw`"a\nset DB_PASSWORD = [hidden password]\nb"`],
  ]
  for (const [text, hidden] of lines) expect(withoutSecrets(text), text).toBe(hidden)
})

test('a password under a name in small letters is hidden where a : or = follows the name', () => {
  // db_password counts like password itself: in a file of settings, in YAML, in JSON, in an array of PHP, in a call and
  // after a flag. At the start of a line all of it up to a space goes, also with a comma or a semicolon.
  const hidden: [string, string][] = [
    ['db_password=Hunter2Hunter2', 'db_password=[hidden password]'],
    ['db_password: Hunter2Hunter2', 'db_password: [hidden password]'],
    ['admin_password = Hunter2Hunter2', 'admin_password = [hidden password]'],
    ['db_password=sunshine', 'db_password=[hidden password]'],
    ['mysql_root_password: sunshine', 'mysql_root_password: [hidden password]'],
    ['db_passwd=Hunter2Hunter2', 'db_passwd=[hidden password]'],
    ['export db_password=pa,ss99word', 'export db_password=[hidden password]'],
    ['set db_password=pa;ss99word\r\nport=5432', 'set db_password=[hidden password]\r\nport=5432'],
    ['    - db_password=pa,ss99word', '    - db_password=[hidden password]'],
    ['  redis_password: "s3cr3t Value9" # staging', '  redis_password: [hidden password] # staging'],
    ['{"db_password":"Hunter2Hunter2","port":5432}', '{"db_password":[hidden password],"port":5432}'],
    ["  'db_password' => 'Hunter2Hunter2',", "  'db_password' => [hidden password],"],
    ['connect(host, db_password="Hunter2Hunter2")', 'connect(host, db_password=[hidden password])'],
    ['run it with --db_password=Hunter2Hunter2 once', 'run it with --db_password=[hidden password] once'],
    ['    12→db_password=Sunshine2026', '    12→db_password=[hidden password]'],
    [String.raw`"a\ndb_password=Hunter2Hunter2\nb"`, String.raw`"a\ndb_password=[hidden password]\nb"`],
    // After its object or section, and the _password of an object.
    ['config.db_password=pa,ss99word', 'config.db_password=[hidden password]'],
    ['app-db_password = pa;ss99word', 'app-db_password = [hidden password]'],
    ['self._password = "Hunter2Hunter2"', 'self._password = [hidden password]'],
    ['_password: Hunter2Hunter2', '_password: [hidden password]'],
    // As a flag with a space, and in a sentence: a word with a letter and a digit.
    ['run it with --db_password Hunter2Hunter2 once', 'run it with --db_password [hidden password] once'],
    ['the db_password is Hunter2Hunter2', 'the db_password is [hidden password]'],
    ['db_password က Hunter2Hunter2ပါ', 'db_password က [hidden password]ပါ'],
    ['staging ရဲ့ db_password ကို Xy12345z လို့ ပြောင်းထားတယ်', 'staging ရဲ့ db_password ကို [hidden password] လို့ ပြောင်းထားတယ်'],
    // A shorter name, which code has too: a text in quotes, or a word with a letter and a digit.
    ['{"smtp_pass":"Hunter2Hunter2","port":587}', '{"smtp_pass":[hidden password],"port":587}'],
    ['smtp_pass=Hunter2Hunter2', 'smtp_pass=[hidden password]'],
    ['smtp_pass: Hunter2Hunter2', 'smtp_pass: [hidden password]'],
    ['db_pwd=Hunter2Hunter2', 'db_pwd=[hidden password]'],
    ['$db_pass = "sunshine";', '$db_pass = [hidden password];'],
    // A text in quotes is a value, also where it reads like the name of one.
    ["tls_password = 'somepass'", 'tls_password = [hidden password]'],
    ['db_password: "password"', 'db_password: [hidden password]'],
  ]
  for (const [text, masked] of hidden) expect(hideSecrets(text), text).toEqual({ text: masked, kinds: ['password'] })

  // Code and what only stands for a value stay: a call, a comparison, a column, a type, a property, a variable of the
  // environment, a name that goes on, and the shorter names with a plain word, a number, a folder or code.
  const plain = [
    'def reset_password(user):',
    'validate_password(value, strict=True)',
    'if user_password == other_password:',
    'user_password==other_value',
    'user_password VARCHAR(255) NOT NULL,',
    'SELECT id FROM users WHERE user_password = ?',
    'user_password: str',
    'user_password: string;',
    'confirm_password: required',
    'old_password: <your old password>',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a placeholder of code or CI, which stays
    'db_password=${DB_PASSWORD}',
    'db_password: "{{ vault_db_password }}"',
    'db_password = config.db.password',
    'db_password = os.environ["DB_PASSWORD"]',
    'user_password = request.form.get("password")',
    'let user_password = read_line()?;',
    'db_password = null',
    'db_password=',
    'require_password: true',
    'min_password_length: 12',
    'password_hash = digest(password)',
    'forgot_password_url = "/forgot"',
    'validates :user_password, presence: true',
    'the reset_password field is required',
    'first_pass = result',
    'second_pass = self.transform(tree)',
    'last_pass = tokens[-1]',
    'is_pass = score >= 50',
    'test_pass: 12 of 12',
    'by_pass=false',
    'smtp_pass=sunshine',
    'cur_pwd = os.getcwd()',
    'old_pwd=/home/me/project2',
    // Code that hands a password on: a variable named like one, an element of a map, the None of a default, a type.
    'self.key_password = key_password',
    'self._password = password',
    'self._password = hash_password(password)',
    '    key_password=key_password,',
    'tls_cert=tls_cert, tls_key=tls_key, tls_password=tls_password,',
    "'tls_password': self.tls_password,",
    'def wrap(tls_cert=None, tls_key=None, tls_password=None):',
    'new_password = old_password',
    'username, secret_password = user_pass',
    'new_password = params[:password]',
    'db_password = settings.DATABASES["default"]["PASSWORD"]',
    '    proxy_password=self._socks_options["password"],',
    '    strip_user_password: bool = True,',
    'user_password: Optional[str] = None',
    // The command of a shell, the tag of YAML before where the value is, and the word that begins a description.
    'db_password=`pass show db`',
    'mqtt_password: !secret mqtt_password',
    ':param db_password: Password of the database',
    // A flag and a sentence without a word that looks like a password.
    'app --db_password secret',
    'app --db_password --verbose',
    'if new_password is None:',
    'the new_password is too_short',
    'the db_password is wrong',
    'db_password ကို ပြောင်းပေးပါ',
    // The start of a value with a comma under a shorter name is left to the diagnostics, which take it whole.
    'smtp_pass=pa55,word99',
    // What stands on the next line is not its value: the map under a name of YAML, or the next setting after an empty one.
    'secrets:\n  db_password:\n    file: ./db_password.txt',
    'new_password:\n  type: string\n  minLength: 12',
    'db_password:\n  secretKeyRef: database1',
    'db_password=\nport=5432',
    'db_password =   \nhost = db1.internal',
    'smtp_pass=\nsmtp_port=587',
    'smtp_pass:\n  from_secret: smtp1',
  ]
  for (const text of plain) expect(hideSecrets(text), text).toEqual({ text, kinds: [] })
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
    // The port and the path of a repository, with a letter and a digit.
    'git clone ssh://git@example.com:2222/team/shop.git',
    'git@ssh.dev.azure.com:v3/team/My%20Project/shop',
    'origin git@example.com:shop2.git (fetch)',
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
    // What the re-check of the rules for diagnostics found that must stay.
    'const token = response.data.token',
    'this.password = options.password',
    'oauth: token received from the server',
    'ပတ်စ်ဝဒ် ပြောင်းတဲ့ စာမျက်နှာ ထည့်ပေးပါ',
    'login page မှာ password ပြောင်းလို့ရအောင် လုပ်ပေး',
    'password က မှားနေလို့ login ဝင်မရပါ',
    'password က <STAGING_PASSWORD>ပါ',
    // An English word that goes on in Burmese is a word of the sentence, and so is what only stands for a password.
    'password က resetလုပ်ဖို့ လိုတယ်',
    'password ကို hashလုပ်ပြီးမှ သိမ်းပါ',
    'password က expireဖြစ်သွားပြီ',
    'password ကို updateလုပ်ပေးပါ',
    'password က requiredပါ',
    'scp -r dist root@10.0.0.5:/srv/app2',
    'ssh root@10.0.0.5 ls /srv/app2',
    'PASSWORD_HASH_ROUNDS=100000',
    'PASSWORD_MIN_LENGTH: 12',
    // What the check of 910402d found that must stay: a property that code assigns, also to one with dots, a constant
    // of code about passwords, a word that only stands for a password, and a word that goes on in Thai or Japanese.
    'this.password=req.body.password',
    '    self.token=response.data.token',
    'user.password = req.body.password',
    'if (user.password=req.body.password) {',
    'return user.token = response.data.token',
    'const next = { ...state, auth.token=response.data.token }',
    'token = response.data.token',
    'MAX_PASSWORD_AGE_DAYS = 365',
    'set USE_PASSWORD=true',
    'DB_PASSWORD = None',
    'password is requiredです',
    'password is resetしてください',
    'password is resetแล้วนะ',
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
  const spaces = [' '.repeat(200_000), '\t'.repeat(200_000), `${' '.repeat(8_000)}x\n`.repeat(25)]
  const words = ['x'.repeat(200_000), 'A'.repeat(200_000), 'a.b'.repeat(70_000), 'a-b_c'.repeat(40_000)]
  for (const text of [...words, ...spaces]) {
    const started = performance.now()
    expect(withoutSecrets(text)).toBe(text)
    expect(performance.now() - started, text.slice(0, 5)).toBeLessThan(500)
  }
})

test('names in small letters take no time either, however many stand in a row', () => {
  const texts = [
    'a_'.repeat(100_000),
    'a_password '.repeat(18_000),
    'db_password=\n'.repeat(15_000),
    `db_password = ${' '.repeat(40)}\n`.repeat(3_600),
    `${'a_'.repeat(40)}password=x `.repeat(2_200),
    `db_password"'"'":`.repeat(11_000),
    // Each name is followed by a value that goes on beyond what a value may be long: it is read once, not from every name again.
    'a_pass=b_pass=c_pass='.repeat(9_500),
    'a_password=b_password='.repeat(9_000),
  ]
  for (const text of texts) {
    const started = performance.now()
    withoutSecrets(text)
    expect(performance.now() - started, text.slice(0, 24)).toBeLessThan(500)
  }
})

test('in a value each text is looked at by itself, before it becomes JSON and before it is cut', () => {
  const quoted = 'Set password="Hunter2 two" there'
  const key = `ghp_${'a1B2'.repeat(9)}`
  const value = {
    note: quoted,
    args: [{ password: 'sunshine' }, `use ${key}`],
    header: 'Authorization: Bearer abcdef1234',
  }
  // What the JSON of it hides nothing of.
  expect(withoutSecrets(JSON.stringify({ note: quoted }))).toContain('Hunter2')
  const all = safeJson(value)
  for (const secret of ['Hunter2', 'two', 'sunshine', key, 'abcdef1234']) expect(all).not.toContain(secret)
  expect(JSON.parse(all)).toEqual({
    ...{ note: 'Set password=[hidden password] there', args: [{ password: '[hidden password]' }, 'use [hidden key]'] },
    header: 'Authorization: Bearer [hidden key]',
  })
  // Half of a key looks like none, so what is cut is cut after that.
  const short = safeJson(value.args[1], (text) => String(text).slice(0, 12))
  expect(short).toBe('"use [hidden "')
  expect(maskedIn({ count: 3, on: true, none: null, name: 'Shop' })).toEqual({
    count: 3,
    on: true,
    none: null,
    name: 'Shop',
  })
})
