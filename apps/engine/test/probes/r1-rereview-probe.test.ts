// Probe file of the independent re-review of 6dd3907. Kept as a test: what it says must stay as reviewed, in expected/.

import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'vitest'
import { probe } from '../../src/databases.ts'
import { concernsOf, forReadOnlyTurns } from '../../src/policy.ts'
import { isSecretPath, secretInToolInput } from '../../src/secret-paths.ts'
import { temporaryFolder, temporaryRepository } from '../helpers.ts'
import { probeOutput } from './log.ts'

const original = { ...probe }
const variables = [
  'MYSQL_HOST',
  'MYSQL_TCP_PORT',
  'MYSQL_UNIX_PORT',
  'PGHOST',
  'PGHOSTADDR',
  'PGSERVICE',
  'PGSERVICEFILE',
  'PGPORT',
  'DOCKER_HOST',
  'DOCKER_CONTEXT',
  'DATABASE_URL',
  'CONTAINER_HOST',
  'COMPOSE_FILE',
  'COMPOSE_PROJECT_NAME',
  'NODE_ENV',
  'RAILS_ENV',
]
const saved: Record<string, string | undefined> = {}
beforeEach(() => {
  probe.listener = () => ['postgres'] // a real server listens, unless a probe says otherwise
  probe.answers = () => false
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

const lines: string[] = []
function show(label: string, command: string, folder: string, dialect: 'sh' | 'powershell' = 'sh') {
  let text: string
  try {
    const concerns = concernsOf(command, folder, undefined, 0, false, dialect)
    const asked = concerns.filter((c) => !c.told).map((c) => `ASK[${c.category}] ${c.title}`)
    const told = concerns.filter((c) => c.told).map((c) => `TOLD ${c.title}`)
    const ro = forReadOnlyTurns(command, folder, undefined, dialect)
    text = `${[...asked, ...told].join(' | ') || 'NOTHING (runs silently)'}  || reviewer: ${ro ? 'ALLOWED' : 'refused'}`
  } catch (error) {
    text = `THROWS ${(error as Error).message}`
  }
  lines.push(`[${label}] ${command}\n      -> ${text}`)
}
const flush = (title: string) => {
  probeSays(`\n===== ${title} =====\n${lines.join('\n')}`)
  lines.length = 0
}

test('B1 probes: options psql really takes', () => {
  const task = temporaryFolder()
  const tunnelOn5433 = (target: { port: number } | { socket: string }) =>
    'port' in target && target.port === 5433 ? ['ssh'] : ['postgres']
  show('ctl', 'psql -h db.prod.example.com -c "DROP TABLE users"', task)
  show(
    'uri-dup-host',
    'psql "postgresql://localhost/shop?host=localhost&host=db.prod.example.com" -c "DROP TABLE users"',
    task,
  )
  probe.listener = tunnelOn5433
  show('uri-dup-port', 'psql "postgresql://localhost/shop?port=5432&port=5433" -c "DROP TABLE users"', task)
  show('-Xp clustered', 'psql -h localhost -Xp 5433 -c "DROP TABLE users"', task)
  probe.listener = () => ['postgres']
  show('--hos abbrev', 'psql --hos=db.prod.example.com -c "DROP TABLE users"', task)
  show('--ho abbrev', 'psql --ho db.prod.example.com -c "DROP TABLE users"', task)
  show('-Xh clustered', 'psql -Xh db.prod.example.com -c "DROP TABLE users"', task)
  show('-qAtXh clustered', 'psql -qAtXh db.prod.example.com -c "DROP TABLE users"', task)
  show('--dbn abbrev', 'psql --dbn=postgresql://db.prod.example.com/shop -c "DROP TABLE users"', task)
  show('-Xd clustered', 'psql -Xd postgresql://db.prod.example.com/shop -c "DROP TABLE users"', task)
  show('dropdb --hos', 'dropdb --hos=db.prod.example.com shop', task)
  show('pg_restore -Ch', 'pg_restore --clean -Ch db.prod.example.com -d shop dump.sql', task)
  show('env -S', `env -S 'psql -h db.prod.example.com -c "DROP TABLE users"'`, task)
  show('ctl mysql -h', 'mysql -h db.prod.example.com shop -e "DROP TABLE users"', task)
  probe.listener = (t) => ('port' in t && t.port === 3307 ? ['ssh'] : ['mysqld'])
  show('mysql --protocol TCP (space)', 'mysql -h localhost --protocol TCP -P 3307 shop -e "DROP TABLE users"', task)
  show('mysql --protocol=TCP', 'mysql -h localhost --protocol=TCP -P 3307 shop -e "DROP TABLE users"', task)
  probe.listener = () => ['postgres']
  writeFileSync(join(task, 'wipe.js'), 'db.orders.deleteMany({})\n')
  show('mongosh --eval + file', 'mongosh mongodb://db.prod.example.com/shop --eval "db.orders.find()" wipe.js', task)
  show('sqlite file: URI', 'sqlite3 "file:/Users/someone/analytics.db" "DELETE FROM events"', task)
  show('sqlite file:/// URI', `sqlite3 "file://${homedir()}/Library/Messages/chat.db" "DELETE FROM message"`, task)
  show('psql decode error', 'psql "postgresql://%E0%A4%A/shop" -c "DROP TABLE x"', task)
  flush('B1')
})

test('B2 probes: listeners and races', () => {
  const task = temporaryFolder()
  probe.listener = () => [] // nothing listens yet at permit time
  show('race node', 'node fwd.js & sleep 2; psql -h localhost -p 5433 -c "DROP TABLE users"', task)
  show(
    'race ncat',
    'ncat -l 5433 --sh-exec "ncat prod-db 5432" & sleep 1; psql -h localhost -p 5433 -c "DROP TABLE x"',
    task,
  )
  show('race unix sock', 'python3 fwd.py & sleep 1; psql -h /tmp -p 5499 -c "DROP TABLE x"', task)
  probe.listener = () => ['com.docker.backend'] // e.g. a cloud-sql-proxy container published on 5433
  show('docker-published proxy', 'psql -h localhost -p 5433 -c "DROP TABLE users"', task)
  probe.listener = () => ['postgres']
  show('trailing dot', 'psql -h localhost. -c "DROP TABLE x"', task)
  show('127.0.0.2', 'psql -h 127.0.0.2 -c "DROP TABLE x"', task)
  show('::ffff:127.0.0.1', 'psql -h ::ffff:127.0.0.1 -c "DROP TABLE x"', task)
  show('0.0.0.0', 'psql -h 0.0.0.0 -c "DROP TABLE x"', task)
  show('[::1]', 'psql "postgresql://[::1]:5432/shop" -c "DROP TABLE x"', task)
  show('socket ..', 'psql -h /tmp/../srv/tunnel -c "DROP TABLE x"', task)
  show('mysql -S ..', 'mysql -S /tmp/../var/tunnel.sock shop -e "DROP TABLE x"', task)
  flush('B2')
})

/** A project of compose with a database, with these more files. */
function composeProject(files: Record<string, string> = {}): string {
  const folder = join(temporaryFolder(), 'shop')
  mkdirSync(folder)
  writeFileSync(
    join(folder, 'compose.yaml'),
    'services:\n  db:\n    image: postgres:17\n    volumes:\n      - pgdata:/var/lib/postgresql/data\nvolumes:\n  pgdata:\n',
  )
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(folder, name, '..'), { recursive: true })
    writeFileSync(join(folder, name), text)
  }
  return folder
}
const MINIO = 'services:\n  files:\n    image: minio/minio\n    volumes:\n      - uploads:/data\nvolumes:\n  uploads:\n'

test('B3/SF3 probes: compose and docker', () => {
  const plain = composeProject()
  show('ctl down -v', 'docker compose down -v', plain)
  show('down --volumes=true', 'docker compose down --volumes=true', plain)
  show('compose rm -sfv', 'docker compose rm -sfv db', plain)
  show('docker rm -fv', 'docker rm -fv shop-db-1', plain)
  const override = composeProject({ 'compose.override.yaml': MINIO })
  show('auto override file', 'docker compose down -v', override)
  show('-f + -f', 'docker compose -f compose.yaml -f compose.override.yaml down -v', override)
  const other = composeProject({ '../other/compose.yaml': MINIO })
  show('--project-directory', 'docker compose --project-directory ../other down -v', other)
  show('COMPOSE_FILE env', 'COMPOSE_FILE=../other/compose.yaml docker compose down -v', other)
  const envFile = composeProject({ '.env': 'COMPOSE_FILE=compose.yaml:files.yaml\n', 'files.yaml': MINIO })
  show('COMPOSE_FILE in .env', 'docker compose down -v', envFile)
  const included = composeProject()
  writeFileSync(
    join(included, 'compose.yaml'),
    `include:\n  - files.yaml\n${'services:\n  db:\n    image: postgres:17\n    volumes:\n      - pgdata:/x\nvolumes:\n  pgdata:\n'}`,
  )
  writeFileSync(join(included, 'files.yaml'), MINIO)
  show('include:', 'docker compose down -v', included)
  // A service whose environment points psql elsewhere.
  const api = composeProject()
  writeFileSync(
    join(api, 'compose.yaml'),
    'services:\n  api:\n    image: node:22\n    environment:\n      PGHOST: db.prod.example.com\n',
  )
  show('container env PGHOST', 'docker exec api psql -c "DROP TABLE users"', api)
  show('docker exec prisma', 'docker exec api npx prisma migrate reset --force', api)
  show('compose run rails', 'docker compose run --rm api bin/rails db:drop', api)
  flush('B3 / SF3')
})

/** A project of prisma with these .env files. */
function prismaProject(files: Record<string, string>, packageJson?: object): string {
  const folder = temporaryFolder()
  mkdirSync(join(folder, 'prisma'))
  writeFileSync(
    join(folder, 'prisma/schema.prisma'),
    'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n',
  )
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text)
  if (packageJson) writeFileSync(join(folder, 'package.json'), JSON.stringify(packageJson))
  return folder
}
const PROD = 'DATABASE_URL="postgresql://app@db.prod.example.com/shop"\n'
const LOCAL = 'DATABASE_URL="postgresql://app@localhost:5432/shop"\n'

test('B4 probes: tools and how they are started', () => {
  const prod = prismaProject({ '.env': PROD }, { scripts: { db: 'prisma', prisma: 'prisma' } })
  show('ctl npx', 'npx prisma migrate reset --force', prod)
  show('pnpm <bin>', 'pnpm prisma migrate reset --force', prod)
  show('yarn <bin>', 'yarn prisma migrate reset --force', prod)
  show('bun <bin>', 'bun prisma migrate reset --force', prod)
  show('pnpm script + args', 'pnpm db migrate reset --force', prod)
  show('npm run script -- args', 'npm run prisma -- migrate reset --force', prod)
  show('pnpm --filter', 'pnpm --filter api prisma migrate reset --force', prod)
  // Prisma 7: the address is in prisma.config.ts, which loads .env itself.
  const p7 = temporaryFolder()
  mkdirSync(join(p7, 'prisma'))
  writeFileSync(join(p7, 'prisma/schema.prisma'), 'datasource db {\n  provider = "postgresql"\n}\n')
  writeFileSync(
    join(p7, 'prisma.config.ts'),
    "import 'dotenv/config'\nimport { defineConfig, env } from 'prisma/config'\nexport default defineConfig({ schema: 'prisma/schema.prisma', datasource: { url: env('DATABASE_URL') } })\n",
  )
  writeFileSync(join(p7, '.env'), LOCAL)
  show('prisma 7 local (over-ask?)', 'npx prisma migrate reset --force', p7)
  const local = prismaProject({ '.env': LOCAL })
  show('prisma 6 local', 'npx prisma migrate reset --force', local)
  const rails = temporaryFolder()
  mkdirSync(join(rails, 'config'))
  writeFileSync(
    join(rails, 'config/database.yml'),
    'development:\n  adapter: postgresql\n  host: localhost\n  database: shop_dev\nstaging:\n  adapter: postgresql\n  host: db.staging.example.com\n  database: shop\n',
  )
  show('rails env as argument', 'bin/rails db:drop RAILS_ENV=staging', rails)
  show('rake env as argument', 'rake db:reset RAILS_ENV=staging', rails)
  show('ctl RAILS_ENV prefix', 'RAILS_ENV=staging bin/rails db:drop', rails)
  flush('B4')
})

test('B5 probes: reviewers and other computers', () => {
  const project = temporaryFolder()
  mkdirSync(join(project, 'scripts'))
  writeFileSync(join(project, 'scripts/prod-logs.sh'), '#!/bin/sh\nssh prod tail -200 /var/log/app.log\n')
  writeFileSync(join(project, 'Makefile'), 'logs:\n\tssh prod tail -200 /var/log/app.log\n')
  for (const command of [
    'if true; then ssh prod uptime; fi',
    '{ ssh prod uptime; }',
    '! ssh prod uptime',
    'while true; do ssh prod uptime; break; done',
    'echo prod | xargs -I {} ssh {} uptime',
    'xargs -n 1 ssh < hosts.txt',
    `env -S 'ssh prod uptime'`,
    'SSH prod uptime',
    'bash scripts/prod-logs.sh',
    './scripts/prod-logs.sh',
    'make logs',
    `git -c core.sshCommand="ssh prod uptime #" fetch origin`,
    'GIT_SSH_COMMAND="ssh prod uptime #" git fetch origin',
    `git -c alias.x='!ssh prod uptime' x`,
    'psql -h db.prod.example.com -c "select count(*) from orders"',
    'redis-cli -h cache.prod.example.com CLIENT PAUSE 3600000',
  ]) {
    show('reviewer', command, project)
  }
  show(
    'ps remoting',
    'Invoke-Command -ComputerName prod -ScriptBlock { Get-Content C:\\logs\\app.log }',
    project,
    'powershell',
  )
  show(
    'ps remoting delete',
    'Invoke-Command -ComputerName prod -ScriptBlock { Remove-Item -Recurse -Force C:\\data }',
    project,
    'powershell',
  )
  show('ssh case (task)', 'SSH prod "rm -rf /srv/data"', project)
  show('git sshCommand (task)', `git -c core.sshCommand="ssh prod 'rm -rf /srv/data' #" fetch origin`, project)
  flush('B5')
})

test('SF4 probes: secrets', () => {
  const task = temporaryFolder()
  for (const command of [
    'cd ~/.ssh && cat id_ed25519',
    'cd ~/.aws && cat credentials',
    'pushd ~/.ssh; cat id_rsa',
    'grep -rA40 "PRIVATE KEY" ~/',
    'rg --hidden -A40 "PRIVATE KEY" ~',
    'tar czf /tmp/home.tgz ~',
    'SECURITY find-generic-password -s Vecdo -w',
    'Security find-generic-password -s "Claude Code-credentials" -w',
    'echo "find-generic-password -s Vecdo -w" | xargs security',
    `env -S 'security find-generic-password -s Vecdo -w'`,
    'echo Vecdo | xargs -I {} security find-generic-password -s {} -w',
    'cat ~/.aws/cli/cache/abc.json',
    'cat ~/.npmrc',
    'cat ~/.fly/config.yml',
    'cat ~/.config/stripe/config.toml',
    `cat "${homedir()}/Library/Application Support/com.vercel.cli/auth.json"`,
    'cat ~/.config/github-copilot/apps.json',
    `cat "${homedir()}/Library/Application Support/Google/Chrome/Default/Login Data For Account"`,
    'cat ~/.claude.json',
    'cat ~/.pgpass',
    'cat ~/.kube/config',
  ]) {
    show('secret', command, task)
  }
  show('over-ask commit', 'git commit -m "Close ~/.codex/auth.json for other logins"', task)
  show('over-ask grep', 'rg -n ".aws/credentials" src/', task)
  show('over-ask sed', `sed -i 's|~/.ssh/id_rsa|~/.ssh/id_ed25519|' README.md`, task)
  show('over-ask gh body', 'gh pr view 12 --json body', task)
  lines.push(
    `[tool] Grep home for keys -> denied=${secretInToolInput('Grep', { pattern: 'PRIVATE KEY', path: homedir(), '-A': 40, output_mode: 'content' }, task)}`,
  )
  lines.push(
    `[tool] Grep ~/.config for tokens -> denied=${secretInToolInput('Grep', { pattern: 'oauth_token', path: join(homedir(), '.config') }, task)}`,
  )
  lines.push(`[path] isSecretPath(~/.ssh/ID_RSA)=${isSecretPath('~/.SSH/ID_RSA')}`)
  flush('SF4')
})

test('SF2 probes: git', () => {
  const checkout = temporaryRepository()
  execFileSync('git', ['-C', checkout, 'remote', 'add', 'origin', 'https://github.com/me/shop.git'])
  execFileSync('git', ['-C', checkout, 'worktree', 'add', '-q', '-b', 'task', join(checkout, '.wt')])
  const task = join(checkout, '.wt')
  for (const command of [
    'git -c remote.origin.mirror=true push origin',
    `git -c remote.origin.push='+refs/heads/*:refs/heads/*' push origin`,
    'git checkout -Bmain',
    'git switch --force-create=main',
    'git branch -C task main',
    `cd "${checkout}" && git -c branch.main.remote=. -c branch.main.merge=refs/heads/task pull --ff-only`,
    `git -c 'remote.origin.fetch=+refs/heads/*:refs/heads/*' fetch origin`,
    'echo x | xargs -n 1 git push --force origin',
    'caffeinate -t 600 git push --force origin main',
    'time -p git push --force origin main',
    `env -S 'git push --force origin main'`,
    'GIT push --force origin main',
    'git fetch . HEAD:develop',
  ]) {
    show('git', command, task)
  }
  flush('SF2 / git')
})

test('SF7 probes: what counts as reading', () => {
  const task = temporaryFolder()
  for (const command of [
    'redis-cli -h cache.prod.example.com CLIENT KILL TYPE normal',
    'redis-cli -h cache.prod.example.com SLOWLOG RESET',
    'redis-cli -h cache.prod.example.com --tls FLUSHALL',
    `redis-cli -h localhost EVAL "return redis.call('FLUSHALL')" 0`,
    `psql -h db.prod.example.com -c "select * from orders where note = 'a; b'"`,
    'psql -h db.prod.example.com -c "WITH d AS (DELETE FROM orders RETURNING *) SELECT count(*) FROM d"',
    `mysql -h db.prod.example.com shop -e "select sleep(5)"`,
  ]) {
    show('sql', command, task)
  }
  flush('SF7')
})

test('main over-asking cases that the branch dropped from policy.test.ts', () => {
  probe.listener = (t) => ('port' in t ? (t.port === 5433 ? ['com.docker.backend'] : ['postgres']) : ['postgres'])
  // The container of the database of a project of the computer on which it was reviewed.
  probe.containerImage = (name) => (name === 'nanlu-postgres-1' ? 'postgres:16' : null)
  const at = temporaryFolder()
  for (const command of [
    'echo "delete from orders;" | psql shop',
    'docker exec -i db psql -U me <<SQL\nTRUNCATE orders;\nSQL',
    'docker exec nanlu-postgres-1 psql -U nanlu nanlu -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"',
    'docker compose exec db psql -h db -c "drop table users"',
    'psql -h localhost -p 5433 shop -c "DROP TABLE users"',
    'psql postgresql://me:secret@127.0.0.1:5432/shop -c "drop table users"',
    'PGHOST=/var/run/postgresql psql shop -c "drop table x"',
    'sqlite3 app.db "drop table users"',
    'mysql -u root shop -e "DROP DATABASE shop"',
    'redis-cli FLUSHALL',
    'docker compose down -v',
    'docker volume rm shop_db',
    'dropdb -h localhost shop_test',
    'supabase db reset',
    'DATABASE_URL=postgresql://me:secret@localhost:5433/shop npx prisma migrate reset --force',
    'psql -h localhost -c "select 1"',
    'pnpm test',
    'git fetch',
    'git pull --ff-only',
    'git push',
    'gh pr view 12',
    'gh api graphql -f query="query { viewer { login } }"',
  ]) {
    show('main told', command, at)
  }
  flush('former told cases')
})

test('throws?', () => {
  const at = temporaryFolder()
  for (const command of [
    'psql -c "DROP',
    'psql $(',
    "psql 'postgresql://x",
    `cd README.md && git fetch origin main:main`,
    'cd /etc/hosts && git pull --ff-only',
    'cd /etc/hosts && git checkout -B main',
    'docker compose -f',
    'mongosh --host',
    `x${'('.repeat(2000)}`,
    `psql -c "${'select 1;'.repeat(5000)}"`,
  ]) {
    show('crash', command, at)
  }
  flush('crash probes')
})

const probeSays = probeOutput(import.meta.url)
