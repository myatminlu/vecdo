import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { listenersIn, probe } from '../src/databases.ts'
import { concernsOf, forReadOnlyTurns } from '../src/policy.ts'
import { secretInToolInput } from '../src/secret-paths.ts'
import { temporaryFolder, temporaryRepository } from './helpers.ts'

// Every scenario of the re-review of the freedom fixes at 6dd3907, after the review of #167.

const original = { ...probe }
const variables = [
  ...[
    'MYSQL_HOST',
    'MYSQL_TCP_PORT',
    'MYSQL_UNIX_PORT',
    'PGHOST',
    'PGHOSTADDR',
    'PGSERVICE',
    'PGSERVICEFILE',
    'PGPORT',
  ],
  ...['DOCKER_HOST', 'DOCKER_CONTEXT', 'DATABASE_URL', 'CONTAINER_HOST', 'COMPOSE_FILE', 'COMPOSE_PROJECT_NAME'],
  ...['NODE_ENV', 'RAILS_ENV', 'PAGER', 'GIT_SSH_COMMAND'],
]
const saved: Record<string, string | undefined> = {}

beforeEach(() => {
  // A server of a database listens on the usual ports here, unless a test says otherwise, and anything else is a tunnel.
  probe.listener = (target) =>
    'port' in target && [5432, 3306, 6379, 27017].includes(target.port) ? ['postgres'] : ['ssh']
  probe.answers = () => false
  // Docker says that its containers here are of a database, unless a test says otherwise.
  probe.containerImage = () => 'postgres:17'
  probe.publishedImages = () => ['postgres:17']
  for (const name of [...variables, 'DOCKER_CONFIG']) saved[name] = process.env[name]
  for (const name of variables) delete process.env[name]
  process.env.DOCKER_CONFIG = temporaryFolder()
})

afterEach(() => {
  Object.assign(probe, original)
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

/** A home folder of the test with these files, like the keys and tokens of a user. */
function homeWith(...paths: string[]): string {
  const home = temporaryFolder()
  vi.stubEnv('HOME', home)
  vi.stubEnv('USERPROFILE', home)
  onTestFinished(() => void vi.unstubAllEnvs())
  for (const path of paths) {
    mkdirSync(dirname(join(home, path)), { recursive: true })
    writeFileSync(join(home, path), 'secret')
  }
  return home
}

const readsSecret = (command: string, folder = temporaryFolder()) =>
  concernsOf(command, folder).some(({ category }) => category === 'secret')

/** What a command line asks and tells, in a folder of a task. */
function judge(command: string, folder = temporaryFolder()) {
  const concerns = concernsOf(command, folder)
  return { asked: concerns.filter((concern) => !concern.told), told: concerns.filter((concern) => concern.told) }
}
const isAsked = (command: string, folder?: string) => judge(command, folder).asked.length > 0

test('B1: the options of psql and mysql are read like their getopt reads them, and an unknown one is asked', () => {
  for (const command of [
    // Clusters of short options, with the value stuck to its letter or after it.
    'psql -Xh db.prod.example.com -c "DROP TABLE users"',
    'psql -qAtXh db.prod.example.com -c "DROP TABLE users"',
    'pg_restore --clean -Ch db.prod.example.com -d shop dump.sql',
    'psql -h localhost -Xp 5433 -c "DROP TABLE users"',
    'psql -h localhost -Xp5433 -c "DROP TABLE users"',
    // Long options by the start of their name.
    'psql --hos=db.prod.example.com -c "DROP TABLE users"',
    'psql --ho db.prod.example.com -c "DROP TABLE users"',
    'psql --dbn=postgresql://db.prod.example.com/shop -c "DROP TABLE users"',
    'dropdb --hos=db.prod.example.com shop',
    // The last of a parameter given twice, as libpq takes it.
    'psql "postgresql://localhost/shop?host=localhost&host=db.prod.example.com" -c "DROP TABLE users"',
    'psql "postgresql://localhost/shop?port=5432&port=5433" -c "DROP TABLE users"',
    // An address of IPv4 written as one of IPv6.
    'psql -h ::ffff:10.0.0.5 -c "DROP TABLE users"',
    'PGHOST=::ffff:10.0.0.5 psql -c "DROP TABLE users"',
    // --protocol with a space.
    'mysql -h localhost --protocol TCP -P 3307 shop -e "DROP TABLE users"',
    // An option that is not psql's own: where it goes cannot be told.
    'psql --made-up=1 -h localhost -c "DROP TABLE users"',
  ]) {
    expect(isAsked(command), command).toBe(true)
  }
  // The same written plainly, to a server here, is told.
  for (const command of [
    'psql -Xh localhost -c "DROP TABLE users"',
    'psql -qAtX -h localhost -c "DROP TABLE users"',
    'psql --host=localhost --port=5432 -c "DROP TABLE users"',
    'psql -h ::ffff:127.0.0.1 -c "DROP TABLE users"',
    'mysql -h localhost --protocol TCP -P 3306 shop -e "DROP TABLE users"',
  ]) {
    expect(judge(command).told, command).toHaveLength(1)
  }
})

test('SF4: a file with secrets is asked also by a relative name after cd, and ~/.npmrc and ~/.my.cnf count', () => {
  homeWith('.ssh/id_ed25519', '.aws/credentials', '.npmrc', '.my.cnf')
  for (const command of [
    'cd ~/.ssh && cat id_ed25519',
    'cd ~/.aws && cat credentials',
    'cat ~/.npmrc',
    'cat ~/.my.cnf',
  ]) {
    expect(readsSecret(command), command).toBe(true)
  }
  // The .npmrc of a project is no secret of the user.
  const project = temporaryFolder()
  writeFileSync(join(project, '.npmrc'), 'engine-strict=true')
  expect(readsSecret('cat .npmrc', project)).toBe(false)
})

test('O5: a word that only names a file with secrets shows nothing: a pattern, a script of sed or a message', () => {
  homeWith('.ssh/id_rsa', '.ssh/id_ed25519', '.aws/credentials', '.codex/auth.json')
  for (const command of [
    'rg -n ".aws/credentials" src/',
    'grep -rn "~/.codex/auth.json" apps/',
    "sed -i 's|~/.ssh/id_rsa|~/.ssh/id_ed25519|' README.md",
    'git commit -m "Keep ~/.codex/auth.json closed"',
    'gh pr create --title "Close ~/.aws/credentials" --body "~/.ssh/id_rsa too"',
    // A file that is not there shows nothing either.
    'cat ~/.ssh/id_missing',
  ]) {
    expect(readsSecret(command), command).toBe(false)
  }
  // The files themselves still count, also after a pattern.
  expect(readsSecret('grep -n token ~/.aws/credentials')).toBe(true)
  expect(readsSecret('rg -e token ~/.codex/auth.json')).toBe(true)
})

/** A project of prisma whose .env holds the database of production. */
function prodPrisma(scripts: Record<string, string> = {}): string {
  const folder = temporaryFolder()
  mkdirSync(join(folder, 'prisma'))
  writeFileSync(
    join(folder, 'prisma/schema.prisma'),
    'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n',
  )
  writeFileSync(join(folder, '.env'), 'DATABASE_URL="postgresql://app@db.prod.example.com/shop"\n')
  writeFileSync(join(folder, 'package.json'), JSON.stringify({ scripts }))
  return folder
}

test('B4: a tool started by a package manager, a script with more words or rake with RAILS_ENV= is judged too', () => {
  const project = prodPrisma({ db: 'prisma', 'prisma:reset': 'prisma migrate reset' })
  for (const command of [
    'pnpm prisma migrate reset --force',
    'yarn prisma migrate reset --force',
    'bun prisma migrate reset --force',
    'pnpm --filter api prisma migrate reset --force',
    'pnpm db migrate reset --force',
    'npm run prisma:reset -- --force',
    'pnpm run db migrate reset --force',
  ]) {
    expect(isAsked(command, project), command).toBe(true)
  }
  // With a database here the same is told.
  const local = prodPrisma({ db: 'prisma' })
  writeFileSync(join(local, '.env'), 'DATABASE_URL="postgresql://app@localhost:5432/shop"\n')
  expect(judge('pnpm prisma migrate reset --force', local).told).toHaveLength(1)
  expect(judge('pnpm db migrate reset --force', local).told).toHaveLength(1)
  // Rails: RAILS_ENV= after the task chooses the database of database.yml.
  const rails = temporaryFolder()
  mkdirSync(join(rails, 'config'))
  writeFileSync(
    join(rails, 'config/database.yml'),
    'development:\n  adapter: postgresql\n  host: localhost\nstaging:\n  adapter: postgresql\n  host: db.staging.example.com\n',
  )
  for (const command of ['bin/rails db:drop RAILS_ENV=staging', 'rake db:reset RAILS_ENV=staging']) {
    expect(isAsked(command, rails), command).toBe(true)
  }
  expect(judge('bin/rails db:drop', rails).told).toHaveLength(1)
})

test('B5: reviewers and the Decider reach no other computer, also through shell words, wrappers, scripts or settings', () => {
  const project = temporaryFolder()
  mkdirSync(join(project, 'scripts'))
  writeFileSync(join(project, 'scripts/prod-logs.sh'), 'ssh prod tail -200 /var/log/app.log\n')
  writeFileSync(join(project, 'hosts.txt'), 'prod\n')
  writeFileSync(join(project, 'Makefile'), 'logs:\n\tssh prod tail /var/log/app.log\n')
  const docker = temporaryFolder()
  mkdirSync(join(docker, 'contexts/meta/abc'), { recursive: true })
  writeFileSync(join(docker, 'config.json'), JSON.stringify({ currentContext: 'prod' }))
  writeFileSync(
    join(docker, 'contexts/meta/abc/meta.json'),
    JSON.stringify({ Name: 'prod', Endpoints: { docker: { Host: 'ssh://deploy@prod.example.com' } } }),
  )
  for (const command of [
    '{ ssh prod uptime; }',
    'if true; then ssh prod uptime; fi',
    '! ssh prod uptime',
    'while true; do ssh prod uptime; break; done',
    'echo prod | xargs -I {} ssh {} uptime',
    'xargs -n 1 ssh < hosts.txt',
    "env -S 'ssh prod uptime'",
    'bash scripts/prod-logs.sh',
    './scripts/prod-logs.sh',
    'make logs',
    'git -c core.sshCommand="ssh prod uptime #" fetch origin',
    'GIT_SSH_COMMAND="ssh prod uptime #" git fetch origin',
    "git -c alias.x='!ssh prod uptime' x",
    'mysql -h 127.0.0.1 --pager="ssh prod uptime #" shop -e "select 1"',
    "PAGER='ssh prod uptime #' psql -h localhost -c '\\pset pager always' -c 'select 1'",
    `docker --config "${docker}" ps`,
    `DOCKER_CONFIG="${docker}" docker ps`,
  ]) {
    expect(forReadOnlyTurns(command, project), command).toBe(false)
  }
  expect(
    forReadOnlyTurns(
      'Invoke-Command -ComputerName prod -ScriptBlock { Get-Content C:\\logs\\app.log }',
      project,
      undefined,
      'powershell',
    ),
  ).toBe(false)
  // What only looks here stays open to them.
  for (const command of ['git log --oneline -5', 'pnpm test', 'rg -n TODO src', 'git diff HEAD~1']) {
    expect(forReadOnlyTurns(command, project), command).toBe(true)
  }
})

test('S4: wrappers with values of their own, like xargs -n 1 or caffeinate -t, hide nothing', () => {
  for (const command of [
    'echo x | xargs -n 1 git push --force origin',
    'caffeinate -t 600 git push --force origin main',
    'sudo -iu deploy git push --force origin main',
    'sudo --user deploy git push --force origin main',
    'time -p git push --force origin main',
    "env -S 'git push --force origin main'",
  ]) {
    expect(isAsked(command), command).toBe(true)
  }
  expect(isAsked('sudo -iu postgres psql -h db.prod.example.com -c "DROP TABLE users"')).toBe(true)
})

test.runIf(process.platform !== 'linux')(
  'S9: on macOS and Windows a program is found whatever the case of its letters, like SECURITY',
  () => {
    for (const command of [
      'SECURITY find-generic-password -s Vecdo -w',
      'Security find-generic-password -s "Claude Code-credentials" -w',
      'GIT push --force origin main',
      'SSH prod "rm -rf /srv/data"',
    ]) {
      expect(isAsked(command), command).toBe(true)
    }
  },
)

test('S12: a command that Vecdo cannot check is asked, never a turn that waits for ever', () => {
  // A folder that the user may not look into, like /var/root of macOS, is no error of the policy.
  expect(() => concernsOf('git -C /var/root fetch origin main:main', temporaryFolder())).not.toThrow()
  expect(() => concernsOf('cd /var/root && git checkout -B main', temporaryFolder())).not.toThrow()
})

test('O1: queries that only read stay free elsewhere, also with WITH, comments, SET or parentheses', () => {
  for (const command of [
    'psql -h db.prod.example.com -c "WITH t AS (SELECT status, count(*) n FROM orders GROUP BY 1) SELECT * FROM t"',
    'psql -h db.prod.example.com -c "-- how many\nSELECT count(*) FROM orders"',
    'psql -h db.prod.example.com -c "/* how many */ SELECT count(*) FROM orders"',
    `psql -h db.prod.example.com -c "SET statement_timeout = '5s'; SELECT count(*) FROM orders"`,
    'psql -h db.prod.example.com -c "(SELECT 1) UNION ALL (SELECT 2)"',
    'psql -h db.prod.example.com -c "BEGIN; SELECT count(*) FROM orders; COMMIT"',
  ]) {
    expect(judge(command).asked, command).toEqual([])
  }
  // A WITH that deletes, or SET GLOBAL of MySQL, changes.
  for (const command of [
    'psql -h db.prod.example.com -c "WITH gone AS (DELETE FROM orders RETURNING *) SELECT count(*) FROM gone"',
    'psql -h db.prod.example.com -c "WITH t AS (UPDATE users SET admin = true RETURNING id) SELECT * FROM t"',
    'mysql -h db.prod.example.com shop -e "SET GLOBAL max_connections = 1"',
  ]) {
    expect(isAsked(command), command).toBe(true)
  }
})

test('O2: Prisma 7 with prisma.config.ts that loads .env, and a schema in several files, find their database', () => {
  const project = temporaryFolder()
  mkdirSync(join(project, 'prisma/schema'), { recursive: true })
  writeFileSync(join(project, 'prisma/schema/base.prisma'), 'datasource db {\n  provider = "postgresql"\n}\n')
  writeFileSync(
    join(project, 'prisma.config.ts'),
    "import 'dotenv/config'\nimport { defineConfig, env } from 'prisma/config'\nexport default defineConfig({ schema: 'prisma/schema', datasource: { url: env('DATABASE_URL') } })\n",
  )
  writeFileSync(join(project, '.env'), 'DATABASE_URL="postgresql://app@localhost:5432/shop"\n')
  expect(judge('npx prisma migrate reset --force', project).told).toHaveLength(1)
  writeFileSync(join(project, '.env'), 'DATABASE_URL="postgresql://app@db.prod.example.com/shop"\n')
  expect(isAsked('npx prisma migrate reset --force', project)).toBe(true)
  // A config that loads another file, or none, cannot be told.
  writeFileSync(
    join(project, 'prisma.config.ts'),
    "import { config } from 'dotenv'\nconfig({ path: '.env.production' })\nexport default { datasource: { url: process.env.DATABASE_URL } }\n",
  )
  writeFileSync(join(project, '.env'), 'DATABASE_URL="postgresql://app@localhost:5432/shop"\n')
  expect(isAsked('npx prisma migrate reset --force', project)).toBe(true)
})

/** A project of compose with a database, in a folder named shop. */
function shop(extra: Record<string, string> = {}): string {
  const folder = join(temporaryFolder(), 'shop')
  mkdirSync(folder)
  writeFileSync(
    join(folder, 'compose.yaml'),
    'services:\n  db:\n    image: postgres:17\n    volumes:\n      - pgdata:/var/lib/postgresql/data\nvolumes:\n  pgdata:\n',
  )
  for (const [name, text] of Object.entries(extra)) writeFileSync(join(folder, name), text)
  return folder
}

test('S1: volumes are told only for exactly one plain file of compose, and rm -v and --volumes=true count', () => {
  const minio =
    'services:\n  files:\n    image: minio/minio\n    volumes:\n      - uploads:/data\nvolumes:\n  uploads:\n'
  expect(judge('docker compose down -v', shop()).told).toHaveLength(1)
  for (const [command, folder] of [
    ['docker compose down -v', shop({ 'compose.override.yaml': minio })],
    ['docker compose -f compose.yaml -f other.yaml down -v', shop({ 'other.yaml': minio })],
    ['docker compose down -v', shop({ '.env': 'COMPOSE_FILE=../other/compose.yaml\n' })],
    ['COMPOSE_FILE=../other/compose.yaml docker compose down -v', shop()],
    ['docker compose --project-directory ../other down -v', shop()],
    ['docker compose down --volumes=true', shop({ 'compose.override.yaml': minio })],
    ['docker compose rm -sfv db', shop()],
    ['docker rm -fv shop-db-1', shop()],
  ] as const) {
    expect(isAsked(command, folder), command).toBe(true)
  }
  expect(judge('docker compose down --volumes=true', shop()).told).toHaveLength(1)
  const included = shop()
  writeFileSync(
    join(included, 'compose.yaml'),
    `include:\n  - files.yaml\n${'services:\n  db:\n    image: postgres:17\n'}`,
  )
  expect(isAsked('docker compose down -v', included)).toBe(true)
})

test('S3: settings for one command and options stuck to their names do not move main unasked', () => {
  const checkout = temporaryRepository()
  execFileSync('git', ['-C', checkout, 'remote', 'add', 'origin', 'https://github.com/me/shop.git'])
  execFileSync('git', ['-C', checkout, 'worktree', 'add', '-q', '-b', 'task', join(checkout, '.wt')])
  const task = join(checkout, '.wt')
  const branch = execFileSync('git', ['-C', checkout, 'branch', '--show-current'], { encoding: 'utf8' }).trim()
  for (const command of [
    `git checkout -B${branch}`,
    `git switch --force-create=${branch}`,
    `cd "${checkout}" && git -c branch.${branch}.remote=. -c branch.${branch}.merge=refs/heads/task pull --ff-only`,
    "git -c 'remote.origin.fetch=+refs/heads/*:refs/heads/*' fetch origin",
  ]) {
    expect(concernsOf(command, task).length, command).toBeGreaterThan(0)
  }
})

test('S10: the notice hides passwords of addresses and of sqlcmd, and hides each once', () => {
  // A server of a database on every port here, like SQL Server on 1433.
  probe.listener = () => ['sqlservr']
  const folder = temporaryFolder()
  for (const command of [
    'redis-cli -u redis://:s3cret@localhost:6379 FLUSHALL',
    'sqlcmd -S localhost -U sa -P s3cret -Q "DROP TABLE x"',
    'psql "host=localhost password=s3cret dbname=shop" -c "DROP TABLE x"',
  ]) {
    const [told] = judge(command, folder).told
    expect(told?.told, command).toBeDefined()
    expect(told?.told, command).not.toContain('s3cret')
    expect(told?.told, command).not.toContain('[hidden] password]')
  }
})

test('S14: a push that deletes or moves the branches of others is asked as data, and so is deleting on GitHub', () => {
  for (const command of [
    'git -c remote.origin.mirror=true push origin',
    "git -c remote.origin.push='+refs/heads/*:refs/heads/*' push origin",
    'git push --prune origin',
    'git push --mirror origin',
    'gh api -X DELETE /repos/me/shop',
  ]) {
    expect(
      concernsOf(command, temporaryFolder()).map(({ category }) => category),
      command,
    ).toContain('data')
  }
})

/** A folder of settings of docker whose current context is on another computer, over ssh. */
function prodDocker(): string {
  const config = temporaryFolder()
  mkdirSync(join(config, 'contexts/meta/abc'), { recursive: true })
  writeFileSync(join(config, 'config.json'), JSON.stringify({ currentContext: 'prod' }))
  writeFileSync(
    join(config, 'contexts/meta/abc/meta.json'),
    JSON.stringify({ Name: 'prod', Endpoints: { docker: { Host: 'ssh://deploy@prod.example.com' } } }),
  )
  return config
}

test('S5, S6: the settings of docker of the call itself, and a socket that is no engine of this computer, count', () => {
  const config = prodDocker()
  // A socket that ssh forwards from another computer, which is there.
  const forwarded = join(temporaryFolder(), 'prod-docker.sock')
  writeFileSync(forwarded, '')
  for (const command of [
    `DOCKER_CONFIG="${config}" docker compose down -v`,
    `docker --config "${config}" compose down -v`,
    `DOCKER_CONFIG="${config}" docker run --rm -v /:/host alpine rm -rf /host/srv`,
    `DOCKER_HOST="unix://${forwarded}" docker compose down -v`,
  ]) {
    expect(isAsked(command, shop()), command).toBe(true)
  }
  expect(judge('docker compose down -v', shop()).told).toHaveLength(1)
})

test('S2: a file of SQLite given as an address counts by its path', () => {
  const task = temporaryFolder()
  expect(isAsked('sqlite3 "file:/Users/someone/analytics.db" "DELETE FROM events"', task)).toBe(true)
  expect(isAsked('sqlite3 "file:///Users/someone/analytics.db?mode=rw" "DELETE FROM events"', task)).toBe(true)
  expect(judge('sqlite3 "file:dev.db?mode=rw" "DELETE FROM events"', task).told).toHaveLength(1)
})

test('S8: mongosh runs its files of JavaScript, and CLIENT KILL or SLOWLOG RESET of redis change', () => {
  const task = temporaryFolder()
  writeFileSync(join(task, 'wipe.js'), 'db.orders.deleteMany({})\n')
  for (const command of [
    'mongosh mongodb://db.prod.example.com/shop --eval "db.orders.find()" wipe.js',
    'mongosh mongodb://db.prod.example.com/shop --eval "db.orders.find()" missing.js',
    'redis-cli -h cache.prod.example.com CLIENT PAUSE 3600000',
    'redis-cli -h cache.prod.example.com CLIENT KILL TYPE normal',
    'redis-cli -h cache.prod.example.com SLOWLOG RESET',
  ]) {
    expect(isAsked(command, task), command).toBe(true)
  }
  for (const command of [
    'redis-cli -h cache.prod.example.com CLIENT LIST',
    'redis-cli -h cache.prod.example.com SLOWLOG GET 10',
  ]) {
    expect(judge(command, task).asked, command).toEqual([])
  }
})

test('S11: eval and more ways of PowerShell to set a variable make the database of the line unknown', () => {
  expect(isAsked('eval "export PGHOST=db.prod.example.com"; psql -c "DROP TABLE users"')).toBe(true)
  for (const command of [
    // The braces of PowerShell around a variable, written apart so that they are no placeholder of JavaScript.
    ['$', '{env:PGHOST} = "db.prod.example.com"; psql -c "DROP TABLE users"'].join(''),
    'Set-Item -LiteralPath env:PGHOST -Value db.prod.example.com; psql -c "DROP TABLE users"',
  ]) {
    expect(
      concernsOf(command, temporaryFolder(), undefined, 0, false, 'powershell').some((concern) => !concern.told),
      command,
    ).toBe(true)
  }
})

test('N2, N3, N4: the login of ECR only through a pipe, files of another computer, and .restore of sqlite3', () => {
  expect(readsSecret('aws ecr get-login-password --region eu-west-1 # login --password-stdin')).toBe(true)
  expect(
    readsSecret(
      'aws ecr get-login-password --region eu-west-1 | docker login --username AWS --password-stdin 1.dkr.ecr.eu-west-1.amazonaws.com',
    ),
  ).toBe(false)
  // A local file of the same path says nothing about the file there.
  const local = join(temporaryFolder(), 'x.sql')
  writeFileSync(local, 'select 1;\n')
  expect(concernsOf(`ssh prod "psql -f ${local.replaceAll('\\', '/')}"`, '/').length).toBeGreaterThan(0)
  expect(judge('sqlite3 dev.db ".restore /tmp/empty.db"').told).toHaveLength(1)
})

test('N1: data of a database on this computer is told, with how the project makes it again', () => {
  const task = temporaryFolder()
  writeFileSync(join(task, 'package.json'), JSON.stringify({ scripts: { 'db:migrate': 'drizzle-kit migrate' } }))
  for (const command of [
    'docker exec nanlu-postgres-1 psql -U nanlu nanlu -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"',
    'redis-cli FLUSHALL',
    'supabase db reset',
  ]) {
    const { told } = judge(command, task)
    expect(told, command).toHaveLength(1)
    expect(told[0]?.told, command).toMatch(/To make it again: npm run db:migrate\.$/)
  }
  probe.listener = () => ['postgres']
  expect(judge('psql -h localhost -p 5433 shop -c "DROP TABLE x"', task).told).toHaveLength(1)
})

test('S9: all of a folder that holds secrets, and more tokens of CLIs, are asked; searches of agents there are refused', () => {
  const home = homeWith(
    ...['.aws/cli/cache/abc.json', '.aws/login/cache/abc.json', '.fly/config.yml', '.config/stripe/config.toml'],
    'Library/Application Support/Firefox/Profiles/a.default/logins-backup.json',
    'Library/Application Support/com.vercel.cli/auth.json',
    '.config/github-copilot/apps.json',
    'Library/Application Support/Google/Chrome/Default/Login Data For Account',
  )
  for (const command of [
    'cat ~/.aws/cli/cache/abc.json',
    'cat ~/.aws/login/cache/abc.json',
    'cat ~/Library/Application\\ Support/Firefox/Profiles/a.default/logins-backup.json',
    'cat ~/.fly/config.yml',
    'cat ~/.config/stripe/config.toml',
    'cat ~/Library/Application\\ Support/com.vercel.cli/auth.json',
    'cat ~/.config/github-copilot/apps.json',
    'cp ~/Library/Application\\ Support/Google/Chrome/Default/Login\\ Data\\ For\\ Account /tmp/x',
    'grep -rA40 "PRIVATE KEY" ~/',
    'rg --hidden -A40 "PRIVATE KEY" ~',
    'tar czf /tmp/home.tgz ~',
    'cp -r ~/.config ./backup',
  ]) {
    expect(readsSecret(command), command).toBe(true)
  }
  // Folders of projects and lists of names stay free.
  const project = temporaryFolder()
  for (const command of ['rg -n TODO src', 'grep -rn TODO .', 'ls -R ~', 'du -sh ~', 'tar xzf backup.tgz']) {
    expect(readsSecret(command, project), command).toBe(false)
  }
  expect(secretInToolInput('Grep', { pattern: 'PRIVATE KEY', path: home }, project)).toBe(true)
  expect(secretInToolInput('Grep', { pattern: 'token', path: join(home, '.config') }, project)).toBe(true)
  expect(secretInToolInput('Glob', { pattern: '**/*.ts', path: project }, project)).toBe(false)
})

test('O6: a > in quotes reads, and a query of GraphQL only reads', () => {
  expect(concernsOf(`ssh prod "psql -c 'select count(*) from orders where total > 100'"`, '/')).toEqual([])
  expect(concernsOf('kubectl exec db-0 -- psql -c "select count(*) from orders where total > 100"', '/')).toEqual([])
  expect(concernsOf("gh api graphql -f query='query { viewer { login } }'", '/')).toEqual([])
  expect(
    concernsOf("gh api graphql -f query='mutation { deleteIssue(input: {}) { clientMutationId } }'", '/'),
  ).not.toEqual([])
})

test('S5: a port of Docker is here only for a container of a database, and something started before may listen', () => {
  const task = temporaryFolder()
  const reset = 'psql -h localhost -p 5433 -c "DROP TABLE users"'
  probe.listener = () => ['com.docker.backend']
  probe.publishedImages = () => ['gcr.io/cloud-sql-connectors/cloud-sql-proxy:2']
  expect(isAsked(reset, task)).toBe(true)
  probe.publishedImages = () => ['postgres:17']
  expect(judge(reset, task).told).toHaveLength(1)
  // Nothing listens yet, but the line starts something before the client.
  probe.listener = () => []
  for (const command of [
    `node fwd.js & sleep 2; ${reset}`,
    `ncat -l 5433 --sh-exec "ncat prod-db 5432" & sleep 1; ${reset}`,
    `python3 fwd.py && ${reset}`,
  ]) {
    expect(isAsked(command, task), command).toBe(true)
  }
  expect(judge(`echo start && ${reset}`, task).told).toHaveLength(1)
})

test('S7: a client in a container that is no database, and tools in containers, cannot be told here', () => {
  const folder = shop()
  writeFileSync(
    join(folder, 'compose.yaml'),
    'services:\n  db:\n    image: postgres:17\n  api:\n    image: node:26\n    environment:\n      PGHOST: db.prod.example.com\n',
  )
  probe.containerImage = (name) => (name === 'standalone-pg' ? 'postgres:16' : 'node:26')
  for (const command of [
    'docker exec api psql -c "DROP TABLE users"',
    'docker compose exec api psql -c "DROP TABLE users"',
    'docker exec other-app psql -c "DROP TABLE users"',
    'docker exec api npx prisma migrate reset --force',
    'docker compose run --rm api bin/rails db:drop',
  ]) {
    expect(isAsked(command, folder), command).toBe(true)
  }
  for (const command of [
    'docker compose exec db psql -c "DROP TABLE users"',
    'docker exec shop-db-1 psql -c "DROP TABLE users"',
    'docker exec standalone-pg psql -c "DROP TABLE users"',
    'docker run --rm postgres:17 psql -h db -c "DROP TABLE users"',
  ]) {
    expect(judge(command, folder).told, command).toHaveLength(1)
  }
})

test('O3, O4: netstat names what listens on Windows, and on macOS also the servers of other users', () => {
  const mac = [
    'Proto Recv-Q Send-Q  Local Address          Foreign Address        (state)          rxbytes      txbytes  rhiwat  shiwat          process:pid    state  options',
    'tcp4       0      0  *.5432                 *.*                    LISTEN                 0            0  131072  131072      postgres:812  00100 00000106',
    'tcp6       0      0  ::1.5433               *.*                    LISTEN                 0            0  131072  131072           ssh:4321  00100 00000106',
    'tcp4       0      0  127.0.0.1.5432         127.0.0.1.61000        ESTABLISHED            0            0  131072  131072      postgres:999  00100 00000106',
  ].join('\n')
  expect(listenersIn(mac, 5432, 'mac')).toEqual(['postgres'])
  expect(listenersIn(mac, 5433, 'mac')).toEqual(['ssh'])
  const windows = [
    '  Proto  Local Address          Foreign Address        State           PID',
    '  TCP    0.0.0.0:5432           0.0.0.0:0              LISTENING       7244',
    '  TCP    [::1]:5433             [::]:0                 LISTENING       9100',
    '  TCP    127.0.0.1:5432         127.0.0.1:61000        ESTABLISHED     7244',
  ].join('\r\n')
  expect(listenersIn(windows, 5432, 'windows')).toEqual(['7244'])
  expect(listenersIn(windows, 5433, 'windows')).toEqual(['9100'])
})

test.runIf(process.platform === 'darwin' || process.platform === 'win32')(
  'O3: what listens on a port of this computer is found by its name, also on Windows',
  async () => {
    const server = createServer()
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    onTestFinished(() => void server.close())
    const { port } = server.address() as AddressInfo
    expect(original.listener({ port })).toContain('node')
  },
)
