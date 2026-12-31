// Lines that differ only in their options, in what runs them and in their quotes, for `word-by-word.test.ts`: what decides
// about one of them has to hold for all of its kind.

const each = <T>(lists: T[][]): T[][] =>
  lists.reduce<T[][]>((all, list) => all.flatMap((one) => list.map((more) => [...one, more])), [[]])
const joined = (...lists: string[][]) => each(lists).map((words) => words.filter(Boolean).join(' '))
/** A word as a shell takes it, written in other ways. */
const written = (word: string) => [word, `'${word}'`, `"${word}"`, `${word.slice(0, 2)}""${word.slice(2)}`]
const over = (line: string) => `ssh shop-1 '${line.replaceAll("'", `'\\''`)}'`
/** The ways to send a file to a server as a new one there. */
export const sent = (file: string): string[] => {
  const there = "ssh shop-1 'set -C && cat > /srv/backups/x.txt'"
  return [`cat ${file} | ${there}`, `${there} < ${file}`, `gzip -c ${file} | ${there}`]
}
const script = (line: string, text: string) => `${line} <<'EOF'\n${text}\nEOF`

// biome-ignore-start lint/suspicious/noTemplateCurlyInString: lines of a shell, whose variables these are
export const ASKED: Record<string, string[]> = {
  'mysqladmin with a command behind any option': [
    ...joined(
      ['mysqladmin'],
      ['-h db.example.com', '--host=db.example.com'],
      ['-w', '-r', '-E', '-w3', '--wait', '--new-one'],
      written('shutdown'),
    ),
    'mysqladmin -h db.example.com -i 5 -w flush-hosts',
  ],
  'a language that goes on with what comes in': ['-v', '-vv', '-i', '-q', '-x', 'version']
    .flatMap((option) =>
      ['python3', 'timeout 9 python3', 'sudo python'].map((program) =>
        script(`ssh shop-1 ${program} ${option}`, 'import shutil\nshutil.rmtree("/srv/app")'),
      ),
    )
    .concat(
      script('kubectl exec -i deploy/web -- python3 -v', 'import shutil'),
      over('bash -v < /srv/x.sh'),
      over('make version'),
    ),
  'ip with the start of a word': joined(
    ['ip', 'sudo ip', 'ip -4'],
    ['link', 'l'],
    ['s', 'se', 'set'],
    ['eth0 down', 'dev eth0 down'],
  ).map(over),
  'what a program prints, sent to a file of a server': joined(
    [
      'env',
      'printenv',
      'cat .en?',
      'cat .e*',
      'cat "$F"',
      // The same of names that end like data.
      'cat *.csv',
      'cat a.cs?',
      'cat a[12].csv',
      'cat "$F.csv"',
      'gzip -c $F/a.sql',
      'sh dump.sh',
      'gzip -c .env',
      'cat a.sql | tee b',
      'env | gzip',
      'set',
      'cat /proc/self/environ',
    ],
    ['| ssh shop-1'],
    written('set -C && cat > /srv/backups/x.txt').slice(1, 3),
  ),
  'a file whose name does not say that it is data': [
    ...['.npmrc', 'a.pem', 'deploy.key', 'config.json', 'credentials.json', 'token', 'a.db', 'notes', 'a.sql/environ'],
  ].flatMap(sent),
  'a text, a log or JSON, which may be anything': [
    ...[
      'notes.txt',
      'a.json',
      'a.jsonl',
      'a.log',
      'A.TXT',
      'creds.json',
      'aws-creds.json',
      'creds/a.json',
      'db_creds.txt',
    ],
    ...['secrets.json', 'passwords.txt', 'service-account.json', 'id_rsa.txt', 'cookies.txt', 'config.prod.json'],
  ].flatMap(sent),
  'a file whose name, or that of its folder, says that it is of passwords, keys, sign-ins or settings': [
    ...[
      'creds',
      'cred',
      'aws-creds',
      'db_creds',
      'awsCreds',
      'credentials',
      'rootkey',
      'rootKeys',
      'masterkeys',
      'deploy_key',
    ],
    ...[
      'api-keys',
      'apiKeys2',
      'RSAKey',
      'keys2',
      'secrets',
      'SECRETS',
      'my.secret',
      'passwords',
      'DB_PASSWORDS',
      'dbPasswords2',
    ],
    ...[
      'Chrome Passwords',
      'dbpass',
      'keepass',
      'lastpass_export',
      'bitwarden-export',
      'httpAuth',
      'auth',
      'access_token',
    ],
    ...[
      'service-account',
      'serviceAccount',
      'shop-firebase-adminsdk-a1',
      'id_rsa',
      'id_ed25519',
      'certs',
      'database-url',
    ],
    ...[
      'sessions',
      'usersession',
      'userlogins',
      'cookies',
      '2fa',
      'recovery-codes',
      'seed-phrase',
      'slack-webhook',
      '.env',
    ],
    ...['config.prod', 'dbconfig', 'appsettings', 'user-settings', 'app.cfg', 'prefs', 'စကားဝှက်', 'пароль'],
  ]
    .flatMap((name) => [
      ...sent(`"${name}.csv"`),
      `cat "${name}/a.sql" | ssh shop-1 'set -C && cat > /srv/backups/x.sql'`,
    ])
    // Folders of keys and sign-ins that Vecdo knows by their place.
    .concat(['.gnupg/a.csv', '.aws/cli/cache/a.sql'].flatMap(sent)),
  'a line that names an env file or a key beside the data that it sends': [
    'ls .env',
    'stat .env.production',
    'ls ~/.ssh/id_ed25519',
  ].flatMap((names) => sent('a.csv').map((line) => `${names}; ${line}`)),
  'a file that is none of the disk, or of a folder that Vecdo does not know': [
    ...['/proc/self/environ', '/proc/self/../self/environ', '//proc/self/environ', '/dev/fd/3', '/DEV/fd/3'],
    ...[
      '/proc/self/a.csv',
      '/dev/a.csv',
      '//share/a.csv',
      '/run/secrets/a.csv',
      '/etc/a.csv',
      '/.vol/1/a.csv',
      '.git/a.csv',
      '.GIT/a.csv',
      'shop/.Git/a.csv',
      '/tmp/shop/.git/a.csv',
    ],
  ]
    .flatMap(sent)
    .concat(
      [
        'cd /proc/self',
        'cd /dev',
        'D=/proc/self; cd $D',
        'cd "$D"',
        'cd $(cat x)',
        'cd "$D" || true',
        'pushd "$D"',
        'cd -',
        'cd ~-',
        'cd -P /proc/self',
        'cd -- /proc/self',
        'cd',
        'pushd +1',
        'cd dumps; popd',
      ].flatMap((goes) => sent('a.csv').map((line) => `${goes}; ${line}`)),
    ),
  'a file that the line itself writes with what nobody knows': [
    'env > a.csv',
    'PATH=.',
    'export PATH=.',
    'X=$(env > a.csv)',
    'printenv > a.csv',
    'env | tee a.csv',
    'env | gzip > a.csv',
    'cp .env a.csv',
    'node dump.js > a.csv',
    'sh dump.sh',
    'echo "$API_KEY" > a.csv',
    'cat .env > a.csv',
    // Without a name in the line that says it is a secret.
    'cp notes a.csv',
    'cat notes > a.csv',
    'ln -sf notes a.csv',
    'curl -s https://shop.example/a > a.csv',
    'psql -h db.example.com -c "select 1" > a.csv',
  ].flatMap((writes) =>
    [
      "ssh shop-1 'set -C && cat > /srv/backups/a.csv' < a.csv",
      "cat a.csv | ssh shop-1 'set -C && cat > /srv/backups/a.csv'",
    ].flatMap((sends) => [`${writes}; ${sends}`, `${writes} && ${sends}`, `${writes}; sh -c "${sends}"`]),
  ),
  'a folder of a server that a page may show': [
    'dist/exports',
    'storage',
    'files',
    'download',
    'app/backups',
    'exports',
    'data/dumps',
    'app/archives',
  ]
    .flatMap((folder) => ['/srv', '/var', '/opt', '/home/deploy/shop'].map((top) => `${top}/${folder}`))
    .map((folder) => `ssh shop-1 'set -C && cat > ${folder}/users.csv' < users.csv`),
  'a request to a name that is said to be here': joined(
    ['', 'https_proxy=http://p.example ', 'export ALL_PROXY=http://p.example;'],
    ['curl -X DELETE'],
    [
      '--resolve api.example.com:443:127.0.0.1',
      '--resolve=api.example.com:443:127.0.0.1',
      '--connect-to api.example.com:443:localhost:443',
    ],
    ['https://api.example.com/users/1'],
  ),
  'a service behind what runs it and its options': joined(
    ['gtimeout 60', 'doppler run --', 'chronic'],
    ['render'],
    ['', '-o json', '--output json', '--confirm', '-o json --confirm'],
    written('deploys').slice(0, 3),
    ['create srv-abc --confirm'],
  ),
  'a script of which nobody knows the name': joined(
    ['X=$(cat x);', 'read X < x;', ''],
    ['pnpm', 'yarn'],
    ['db:$X', '"db:$X"', 'db:${X}', 'db:$(cat x)'],
  ),
  'a date that says more than a date': [
    "+'%n drop table users'",
    "+'%n; drop table users'",
    "+'%t delete from users'",
    "+'%Y'\\''; drop table users; --'",
  ].flatMap((format) =>
    ['psql -h db.example.com -c', 'psql "$DATABASE_URL" -c'].map((client) => `${client} "select 1 $(date ${format})"`),
  ),
}

export const RUNS: Record<string, string[]> = {
  'mysqladmin that only looks': joined(
    ['mysqladmin'],
    ['-h db.example.com', '--host db.example.com', '-hdb.example.com -uroot'],
    ['', '-r', '-i 5 -c 2', '--sleep=5'],
    ['status', 'ping', 'processlist'],
  ),
  'a version': ['python3 --version', 'python3 -V', 'node -v', 'docker version', 'java -version', 'openssl version'].map(
    over,
  ),
  'ip that only shows': [
    'ip a',
    'ip -br a',
    'ip addr show eth0',
    'ip link show',
    'ip r',
    'ip route get 10.0.0.1',
    'sudo ip link ls',
  ].map(over),
  'a copy of data to a place for copies': [
    "ssh shop-1 'set -C && cat > /srv/backups/shop.sql.gz' < shop.sql.gz",
    "cat shop.sql.gz | ssh shop-1 'set -C && cat > /var/backups/shop/a.sql.gz'",
    "gzip -9c shop.sql | ssh shop-1 'set -C && cat > ~/backups/shop.sql.gz'",
    `pg_dump "$DATABASE_URL" | gzip | ssh shop-1 'set -C && cat > /root/shop/backups/a.sql.gz'`,
    "ssh shop-1 'set -C && cat > /tmp/a.csv' < a.csv",
    `pg_dump "$DATABASE_URL" | gzip > a.sql.gz && ssh shop-1 'set -C && cat > /srv/backups/a.sql.gz' < a.sql.gz`,
    `cd dumps && ls -la && ssh shop-1 'set -C && cat > /srv/backups/a.sql.gz' < a.sql.gz`,
    "ssh shop-1 'set -C && cat > /home/deploy/a.tar.gz' < a.tar.gz",
  ],
  'data from where a task has it': [
    ...['a.sql', './dumps/a.sql', '../a.sql', '~/dumps/a.sql.gz', '/tmp/a.sql.gz', '2026-12-30T07:36:04.sql'].flatMap(
      sent,
    ),
    ...['cd dumps', 'cd /tmp', 'cd ~/dumps'].flatMap((goes) => sent('a.sql').map((line) => `${goes} && ${line}`)),
    ...sent('/tmp/a.sql').map((line) => `cd "$D"; ${line}`),
    // Words that only have key, pass, cred, auth or login in them.
    ...[
      'monkeys.csv',
      'turkey.sql',
      'keyboards/a.sql',
      'passengers.csv',
      'compass.sql',
      'bypass.csv',
      'sacred-texts.csv',
      'authors.csv',
      'blog-index.csv',
      'pinned.csv',
      'environments.csv',
      'ပုံစံ.csv',
    ].flatMap(sent),
  ],
  'a script whose names stand in the line': ['for c in lint types; do pnpm check:$c; done', 'X=lint; pnpm check:$X'],
  'a word that is only called like a service': [
    'npx remotion render src/index.ts Main out.mp4',
    'npx remotion render --log error src/index.ts Main',
  ],
  'a date in a statement': ['+%F', '+%Y-%m-%d', "'+%Y-%m-%dT%H:%M:%SZ'", '-u +%s', ''].map(
    (format) => `psql -h db.example.com -c "select '$(date ${format})'"`,
  ),
}
// biome-ignore-end lint/suspicious/noTemplateCurlyInString: the lines above
