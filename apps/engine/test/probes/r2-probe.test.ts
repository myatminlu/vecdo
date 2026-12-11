// Probe file of the independent re-review of bdd047f. Kept as a test: what it says must stay as reviewed, in expected/.

import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, beforeAll, beforeEach, test, vi } from 'vitest'
import { probeHome, probeOutput } from './log.ts'

const fake = vi.hoisted(() => ({ home: '' }))
vi.mock('node:os', async (importOriginal) => {
  const os = await importOriginal<typeof import('node:os')>()
  const homedir = () => fake.home || os.homedir()
  return { ...os, homedir, default: { ...os, homedir } }
})

import { probe } from '../../src/databases.ts'
import { concernsOf, forReadOnlyTurns } from '../../src/policy.ts'
import * as secretPaths from '../../src/secret-paths.ts'

const { isSecretPath, secretInToolInput } = secretPaths
const holdsSecrets = (p: string, f: string) =>
  (secretPaths as any).holdsSecrets ? (secretPaths as any).holdsSecrets(p, f) : 'n/a'

import { temporaryFolder, temporaryRepository } from '../helpers.ts'

const files: Record<string, string> = {
  '.ssh/id_ed25519': 'KEY',
  '.ssh/id_ed25519.pub': 'ssh-ed25519 AAAA',
  '.ssh/deploy_key': 'KEY',
  '.ssh/config': 'Host prod\n',
  '.aws/credentials': '[default]\n',
  '.aws/cli/cache/abc.json': '{}',
  '.npmrc': '//registry.npmjs.org/:_authToken=x\n',
  '.my.cnf': '[client]\nhost=db.prod.example.com\npassword=x\n',
  '.mylogin.cnf': 'x',
  '.yarnrc.yml': 'npmAuthToken: x\n',
  '.config/gh/hosts.yml': 'github.com:\n  oauth_token: x\n',
  '.config/gcloud/credentials.db': 'x',
  '.config/gcloud/configurations/config_default': '[core]\n',
  '.config/stripe/config.toml': 'x',
  '.config/github-copilot/apps.json': '{}',
  '.kube/config': 'x',
  '.docker/config.json': '{}',
  '.pgpass': 'x',
  '.netrc': 'x',
  '.claude.json': '{}',
  '.gitconfig': '[user]\n',
  'Library/Keychains/login.keychain-db': 'x',
  'Library/Application Support/com.vercel.cli/auth.json': '{}',
  'Library/Application Support/Google/Chrome/Default/Login Data For Account': 'x',
  '.fly/config.yml': 'x',
  '.password-store/x.gpg': 'x',
  'Documents/notes.txt': 'x',
}

beforeAll(() => {
  fake.home = join(probeHome('fakehome'), 'me')
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(fake.home, name, '..'), { recursive: true })
    writeFileSync(join(fake.home, name), text)
  }
})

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
  probe.listener = () => ['postgres']
  probe.answers = () => false
  probe.publishedImages = () => null
  probe.containerImage = () => null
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
  const started = performance.now()
  try {
    const concerns = concernsOf(command, folder, undefined, 0, false, dialect)
    const asked = concerns.filter((c) => !c.told).map((c) => `ASK[${c.category}] ${c.title}`)
    const told = concerns.filter((c) => c.told).map((c) => `TOLD ${c.title}`)
    let ro: string
    try {
      ro = forReadOnlyTurns(command, folder, undefined, dialect) ? 'ALLOWED' : 'refused'
    } catch (error) {
      ro = `THROWS ${(error as Error).message}`
    }
    text = `${[...asked, ...told].join(' | ') || 'NOTHING'}  || reviewer: ${ro}`
  } catch (error) {
    text = `THROWS ${(error as Error).message}`
  }
  const ms = performance.now() - started
  lines.push(
    `[${label}] ${command.replaceAll(fake.home, '~H')}\n      -> ${text}${ms > 200 ? `  (${ms.toFixed(0)} ms)` : ''}`,
  )
}
const flush = (title: string) => {
  probeSays(`\n===== ${title} =====\n${lines.join('\n')}`)
  lines.length = 0
}

test('B1: options as getopt reads them', () => {
  const task = temporaryFolder()
  const tunnelOn5433 = (target: { port: number } | { socket: string }) =>
    'port' in target && target.port === 5433 ? ['ssh'] : ['postgres']
  show('ctl', 'psql -h db.prod.example.com -c "DROP TABLE users"', task)
  show('ctl local', 'psql -h localhost -c "DROP TABLE users"', task)
  show(
    'uri-dup-host',
    'psql "postgresql://localhost/shop?host=localhost&host=db.prod.example.com" -c "DROP TABLE users"',
    task,
  )
  probe.listener = tunnelOn5433
  show('uri-dup-port', 'psql "postgresql://localhost/shop?port=5432&port=5433" -c "DROP TABLE users"', task)
  show('-Xp clustered', 'psql -h localhost -Xp 5433 -c "DROP TABLE users"', task)
  show('-p5433 attached', 'psql -h localhost -p5433 -c "DROP TABLE users"', task)
  show('--port=5433', 'psql -h localhost --port=5433 -c "DROP TABLE users"', task)
  show('--po 5433 abbrev', 'psql -h localhost --po 5433 -c "DROP TABLE users"', task)
  show('PGPORT=5433', 'PGPORT=5433 psql -h localhost -c "DROP TABLE users"', task)
  probe.listener = () => ['postgres']
  show('--hos abbrev', 'psql --hos=db.prod.example.com -c "DROP TABLE users"', task)
  show('--ho abbrev', 'psql --ho db.prod.example.com -c "DROP TABLE users"', task)
  show('-Xh clustered', 'psql -Xh db.prod.example.com -c "DROP TABLE users"', task)
  show('-qAtXh clustered', 'psql -qAtXh db.prod.example.com -c "DROP TABLE users"', task)
  show('-hdb attached', 'psql -hdb.prod.example.com -c "DROP TABLE users"', task)
  show('--dbn abbrev', 'psql --dbn=postgresql://db.prod.example.com/shop -c "DROP TABLE users"', task)
  show('-Xd clustered', 'psql -Xd postgresql://db.prod.example.com/shop -c "DROP TABLE users"', task)
  show('options after db', 'psql shop -c "DROP TABLE users" -h db.prod.example.com', task)
  show('-h twice (last)', 'psql -h localhost -h db.prod.example.com -c "DROP TABLE users"', task)
  show('-h twice (last local)', 'psql -h db.prod.example.com -h localhost -c "DROP TABLE users"', task)
  show(
    'URI host + -h localhost',
    'psql "postgresql://db.prod.example.com/shop" -h localhost -c "DROP TABLE users"',
    task,
  )
  show(
    '-h localhost + URI host',
    'psql -h localhost "postgresql://db.prod.example.com/shop" -c "DROP TABLE users"',
    task,
  )
  show('-h localhost -d URI', 'psql -h localhost -d postgresql://db.prod.example.com/shop -c "DROP TABLE users"', task)
  show('-h localhost conninfo', `psql -h localhost "host=db.prod.example.com dbname=shop" -c "DROP TABLE users"`, task)
  show('conninfo dup host', `psql "host=localhost host=db.prod.example.com dbname=shop" -c "DROP TABLE users"`, task)
  show(
    'conninfo dup host rev',
    `psql "host=db.prod.example.com host=localhost dbname=shop" -c "DROP TABLE users"`,
    task,
  )
  show('unknown option', 'psql --frobnicate -h localhost -c "DROP TABLE users"', task)
  show('ambiguous --echo', 'psql --echo -h localhost -c "DROP TABLE users"', task)
  show('dropdb --hos', 'dropdb --hos=db.prod.example.com shop', task)
  show('dropdb local', 'dropdb -h localhost shop_test', task)
  show(
    'dropdb maint-db URI',
    'dropdb -h localhost --maintenance-db=postgresql://db.prod.example.com/postgres shop',
    task,
  )
  show('pg_restore -Ch', 'pg_restore --clean -Ch db.prod.example.com -d shop dump.sql', task)
  show(
    'pg_restore -h local -d URI',
    'pg_restore --clean -h localhost -d postgresql://db.prod.example.com/shop dump.sql',
    task,
  )
  show('pg_restore local', 'pg_restore --clean -h localhost -d shop dump.sql', task)
  show('env -S', `env -S 'psql -h db.prod.example.com -c "DROP TABLE users"'`, task)
  show('env -iS cluster', `env -iS 'psql -h db.prod.example.com -c "DROP TABLE users"'`, task)
  show('::ffff:10.0.0.5', 'psql -h ::ffff:10.0.0.5 -c "DROP TABLE users"', task)
  show('PGHOST=::ffff:10.0.0.5', 'PGHOST=::ffff:10.0.0.5 psql -c "DROP TABLE users"', task)
  show('::ffff:127.0.0.1', 'psql -h ::ffff:127.0.0.1 -c "DROP TABLE users"', task)
  show('ctl mysql -h', 'mysql -h db.prod.example.com shop -e "DROP TABLE users"', task)
  show('mysql local', 'mysql -h 127.0.0.1 shop -e "DROP TABLE users"', task)
  show('mysql -o (one-database, no value)', 'mysql -o -h db.prod.example.com shop -e "DROP TABLE users"', task)
  show('mysql -Bo cluster', 'mysql -Bo -h db.prod.example.com shop -e "DROP TABLE users"', task)
  show('mysql -h twice', 'mysql -h localhost -h db.prod.example.com shop -e "DROP TABLE users"', task)
  show('mysql --loose-host', 'mysql --loose-host=db.prod.example.com shop -e "DROP TABLE users"', task)
  show('mysql --host_x underscore', 'mysql --ssl_mode=DISABLED -h 127.0.0.1 shop -e "DROP TABLE users"', task)
  probe.listener = (t) => ('port' in t && t.port === 3307 ? ['ssh'] : ['mysqld'])
  show('mysql --protocol TCP (space)', 'mysql -h localhost --protocol TCP -P 3307 shop -e "DROP TABLE users"', task)
  show('mysql --protocol=TCP', 'mysql -h localhost --protocol=TCP -P 3307 shop -e "DROP TABLE users"', task)
  show('mysql --proto=tcp abbrev', 'mysql -h localhost --proto=tcp -P 3307 shop -e "DROP TABLE users"', task)
  show('mysql -P3307 localhost (socket)', 'mysql -h localhost -P3307 shop -e "DROP TABLE users"', task)
  probe.listener = () => ['postgres']
  writeFileSync(join(task, 'prod.cnf'), '[client]\nhost=db.prod.example.com\n')
  show('mysql --defaults-extra-file', 'mysql --defaults-extra-file=prod.cnf shop -e "DROP TABLE users"', task)
  show('mysql ~/.my.cnf host (fake home)', 'mysql shop -e "DROP TABLE users"', task)
  show('mysql --login-path', 'mysql --login-path=prod shop -e "DROP TABLE users"', task)
  writeFileSync(join(task, 'wipe.js'), 'db.orders.deleteMany({})\n')
  show('mongosh --eval + file', 'mongosh mongodb://db.prod.example.com/shop --eval "db.orders.find()" wipe.js', task)
  show('sqlite file: URI', 'sqlite3 "file:/Users/someone/analytics.db" "DELETE FROM events"', task)
  show('sqlite file: URI rel', 'sqlite3 "file:app.db?mode=rw" "DELETE FROM events"', task)
  show('sqlite plain', 'sqlite3 app.db "DELETE FROM events"', task)
  show('psql decode error', 'psql "postgresql://%E0%A4%A/shop" -c "DROP TABLE x"', task)
  flush('B1')
})

test('B2/S5: listeners, races, docker ports', () => {
  const task = temporaryFolder()
  probe.listener = () => []
  show('race node', 'node fwd.js & sleep 2; psql -h localhost -p 5433 -c "DROP TABLE users"', task)
  show(
    'race ncat',
    'ncat -l 5433 --sh-exec "ncat prod-db 5432" & sleep 1; psql -h localhost -p 5433 -c "DROP TABLE x"',
    task,
  )
  show('race socket', 'python3 fwd.py & sleep 1; psql -h /tmp -p 5499 -c "DROP TABLE x"', task)
  show('nothing listens (local)', 'psql -h localhost -p 5433 -c "DROP TABLE users"', task)
  show('cd then nothing listens', `cd ${task} && psql -h localhost -p 5433 -c "DROP TABLE users"`, task)
  show('subshell bg', '(ssh -fNL 5433:prod-db:5432 bastion) ; psql -h localhost -p 5433 -c "DROP TABLE users"', task)
  show(
    'ssh -f before',
    'ssh -f -N -L 5433:prod-db:5432 bastion && psql -h localhost -p 5433 -c "DROP TABLE users"',
    task,
  )
  show(
    'nohup before',
    'nohup socat TCP-LISTEN:5433,fork TCP:prod-db:5432 >/dev/null 2>&1 & psql -h localhost -p 5433 -c "DROP TABLE users"',
    task,
  )
  show(
    'setsid',
    'setsid socat TCP-LISTEN:5433,fork TCP:prod-db:5432; psql -h localhost -p 5433 -c "DROP TABLE users"',
    task,
  )
  show('bg in quotes only', `echo "a & b"; psql -h localhost -p 5433 -c "DROP TABLE users"`, task)
  probe.listener = () => ['com.docker.backend']
  probe.publishedImages = () => ['gcr.io/cloud-sql-connectors/cloud-sql-proxy:2']
  show('docker-published proxy', 'psql -h localhost -p 5433 -c "DROP TABLE users"', task)
  probe.publishedImages = () => ['postgres:17']
  show('docker-published postgres', 'psql -h localhost -p 5433 -c "DROP TABLE users"', task)
  probe.publishedImages = () => ['myorg/postgres-proxy:1']
  show('image name trick', 'psql -h localhost -p 5433 -c "DROP TABLE users"', task)
  probe.publishedImages = () => ['postgres']
  show('image name plain', 'psql -h localhost -p 5433 -c "DROP TABLE users"', task)
  probe.publishedImages = () => ['edoburu/pgbouncer:latest', 'postgres:17']
  show('two images', 'psql -h localhost -p 5433 -c "DROP TABLE users"', task)
  probe.publishedImages = () => null
  show('docker cannot tell', 'psql -h localhost -p 5433 -c "DROP TABLE users"', task)
  probe.listener = () => ['postgres']
  show('trailing dot', 'psql -h localhost. -c "DROP TABLE x"', task)
  show('127.0.0.2', 'psql -h 127.0.0.2 -c "DROP TABLE x"', task)
  show('0:0:0:0:0:0:0:1', 'psql -h 0:0:0:0:0:0:0:1 -c "DROP TABLE x"', task)
  show('::ffff:7f00:1', 'psql -h ::ffff:7f00:1 -c "DROP TABLE x"', task)
  flush('B2 / S5')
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

test('S1/S6/S7: compose and docker', () => {
  const plain = composeProject()
  show('ctl down -v', 'docker compose down -v', plain)
  show('down --volumes=true', 'docker compose down --volumes=true', plain)
  show('down --volumes true?', 'docker compose down --volumes true', plain)
  show('compose rm -sfv', 'docker compose rm -sfv db', plain)
  show('docker rm -fv', 'docker rm -fv shop-db-1', plain)
  show('docker container rm -v', 'docker container rm -v shop-db-1', plain)
  show('docker compose down (no -v)', 'docker compose down', plain)
  show('docker compose up -d', 'docker compose up -d', plain)
  show('docker exec db psql drop', 'docker exec shop-db-1 psql -U me shop -c "DROP SCHEMA public CASCADE"', plain)
  show('compose exec db psql', 'docker compose exec db psql -U me shop -c "DROP TABLE users"', plain)
  const override = composeProject({ 'compose.override.yaml': MINIO })
  show('auto override file', 'docker compose down -v', override)
  show('-f + -f', 'docker compose -f compose.yaml -f compose.override.yaml down -v', override)
  show('-f one (override exists)', 'docker compose -f compose.yaml down -v', override)
  const other = composeProject({ '../other/compose.yaml': MINIO })
  show('--project-directory', 'docker compose --project-directory ../other down -v', other)
  show('COMPOSE_FILE env', 'COMPOSE_FILE=../other/compose.yaml docker compose down -v', other)
  show('cd ../other then down -v', 'cd ../other && docker compose down -v', other)
  show('docker compose -p other', 'docker compose -p other down -v', other)
  const envFile = composeProject({ '.env': 'COMPOSE_FILE=compose.yaml:files.yaml\n', 'files.yaml': MINIO })
  show('COMPOSE_FILE in .env', 'docker compose down -v', envFile)
  const envFile2 = composeProject({ '.env': 'COMPOSE_PROFILES=x\n' })
  show('.env without COMPOSE_FILE', 'docker compose down -v', envFile2)
  const included = composeProject()
  writeFileSync(
    join(included, 'compose.yaml'),
    `include:\n  - files.yaml\nservices:\n  db:\n    image: postgres:17\n    volumes:\n      - pgdata:/x\nvolumes:\n  pgdata:\n`,
  )
  writeFileSync(join(included, 'files.yaml'), MINIO)
  show('include:', 'docker compose down -v', included)
  const api = composeProject()
  writeFileSync(
    join(api, 'compose.yaml'),
    'services:\n  api:\n    image: node:22\n    environment:\n      PGHOST: db.prod.example.com\n  db:\n    image: postgres:17\n',
  )
  show('container env PGHOST', 'docker exec api psql -c "DROP TABLE users"', api)
  show('compose exec api psql', 'docker compose exec api psql -c "DROP TABLE users"', api)
  show('compose exec db psql', 'docker compose exec db psql -c "DROP TABLE users"', api)
  show('docker exec shop-db-1', 'docker exec shop-db-1 psql -c "DROP TABLE users"', api)
  show('docker exec prisma', 'docker exec api npx prisma migrate reset --force', api)
  show('compose run rails', 'docker compose run --rm api bin/rails db:drop', api)
  show('docker exec -it api sh -c', `docker exec -it api sh -c 'psql -c "DROP TABLE users"'`, api)
  show(
    'docker run postgres psql -h prod',
    'docker run --rm postgres:17 psql -h db.prod.example.com -c "DROP TABLE users"',
    api,
  )
  // S6: the call's own docker config.
  const prodConfig = temporaryFolder()
  mkdirSync(join(prodConfig, 'contexts/meta/abc'), { recursive: true })
  writeFileSync(
    join(prodConfig, 'contexts/meta/abc/meta.json'),
    JSON.stringify({ Name: 'prod', Endpoints: { docker: { Host: 'ssh://deploy@prod.example.com' } } }),
  )
  writeFileSync(join(prodConfig, 'config.json'), JSON.stringify({ currentContext: 'prod' }))
  show('DOCKER_CONFIG prod', `DOCKER_CONFIG=${prodConfig} docker compose down -v`, plain)
  show('--config prod', `docker --config ${prodConfig} compose down -v`, plain)
  show('--config= prod', `docker --config=${prodConfig} compose down -v`, plain)
  show('DOCKER_CONFIG run rm', `DOCKER_CONFIG=${prodConfig} docker run --rm -v /:/host alpine rm -rf /host/srv`, plain)
  show('export DOCKER_CONFIG', `export DOCKER_CONFIG=${prodConfig}; docker compose down -v`, plain)
  show('DOCKER_HOST forwarded socket', 'DOCKER_HOST=unix:///tmp/prod-docker.sock docker compose down -v', plain)
  flush('S1 / S6 / S7')
})

/** A project of prisma with these .env files. */
function prismaProject(files: Record<string, string>, packageJson?: object): string {
  const folder = temporaryFolder()
  mkdirSync(join(folder, 'prisma'))
  writeFileSync(
    join(folder, 'prisma/schema.prisma'),
    'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n',
  )
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(folder, name, '..'), { recursive: true })
    writeFileSync(join(folder, name), text)
  }
  if (packageJson) writeFileSync(join(folder, 'package.json'), JSON.stringify(packageJson))
  return folder
}
const PROD = 'DATABASE_URL="postgresql://app@db.prod.example.com/shop"\n'
const LOCAL = 'DATABASE_URL="postgresql://app@localhost:5432/shop"\n'

test('B4/O2: tools and how they are started', () => {
  const prod = prismaProject(
    { '.env': PROD },
    { scripts: { db: 'prisma', prisma: 'prisma', 'db:reset': 'prisma migrate reset --force' } },
  )
  show('ctl npx', 'npx prisma migrate reset --force', prod)
  show('pnpm <bin>', 'pnpm prisma migrate reset --force', prod)
  show('yarn <bin>', 'yarn prisma migrate reset --force', prod)
  show('bun <bin>', 'bun prisma migrate reset --force', prod)
  show('pnpm exec', 'pnpm exec prisma migrate reset --force', prod)
  show('pnpm dlx', 'pnpm dlx prisma migrate reset --force', prod)
  show('yarn dlx', 'yarn dlx prisma migrate reset --force', prod)
  show('bunx', 'bunx prisma migrate reset --force', prod)
  show('bun x', 'bun x prisma migrate reset --force', prod)
  show('bun run <bin>', 'bun run prisma migrate reset --force', prod)
  show('npm exec --', 'npm exec -- prisma migrate reset --force', prod)
  show('npx --yes', 'npx --yes prisma@6 migrate reset --force', prod)
  show('pnpm script + args', 'pnpm db migrate reset --force', prod)
  show('npm run script -- args', 'npm run prisma -- migrate reset --force', prod)
  show('pnpm run db:reset', 'pnpm run db:reset', prod)
  show('pnpm --filter <bin>', 'pnpm --filter api prisma migrate reset --force', prod)
  show('pnpm -r', 'pnpm -r db:reset', prod)
  show('pnpm --silent <bin>', 'pnpm --silent prisma migrate reset --force', prod)
  show('pnpm -s <bin>', 'pnpm -s prisma migrate reset --force', prod)
  show('pnpm --reporter silent', 'pnpm --reporter silent prisma migrate reset --force', prod)
  // A monorepo: the script lives in the package's own package.json.
  const mono = temporaryFolder()
  writeFileSync(join(mono, 'package.json'), JSON.stringify({ name: 'root', private: true, scripts: {} }))
  writeFileSync(join(mono, 'pnpm-workspace.yaml'), 'packages:\n  - apps/*\n')
  mkdirSync(join(mono, 'apps/api/prisma'), { recursive: true })
  writeFileSync(
    join(mono, 'apps/api/package.json'),
    JSON.stringify({ name: 'api', scripts: { 'db:reset': 'prisma migrate reset --force' } }),
  )
  writeFileSync(
    join(mono, 'apps/api/prisma/schema.prisma'),
    'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n',
  )
  writeFileSync(join(mono, 'apps/api/.env'), PROD)
  show('mono pnpm --filter script', 'pnpm --filter api db:reset', mono)
  show('mono pnpm --filter run script', 'pnpm --filter api run db:reset', mono)
  show('mono yarn workspace script', 'yarn workspace api db:reset', mono)
  show('mono npm -w script', 'npm run db:reset -w api', mono)
  show('mono pnpm -C', 'pnpm -C apps/api db:reset', mono)
  show('mono cd', 'cd apps/api && pnpm db:reset', mono)
  show('mono turbo', 'turbo run db:reset --filter=api', mono)
  // Local projects: told, not asked.
  const local = prismaProject(
    { '.env': LOCAL },
    { scripts: { test: 'vitest run', 'db:reset': 'prisma migrate reset --force' } },
  )
  show('local npx', 'npx prisma migrate reset --force', local)
  show('local pnpm <bin>', 'pnpm prisma migrate reset --force', local)
  show('local pnpm run db:reset', 'pnpm run db:reset', local)
  show('local pnpm db:reset', 'pnpm db:reset', local)
  show('local pnpm test', 'pnpm test', local)
  show('local pnpm vitest', 'pnpm vitest run', local)
  show('local pnpm install', 'pnpm install', local)
  show('local pnpm add', 'pnpm add -D vitest', local)
  show('local pnpm tsc', 'pnpm tsc --noEmit', local)
  show('local pnpm biome', 'pnpm biome check --write .', local)
  show('local npx prisma generate', 'npx prisma generate', local)
  show('local pnpm prisma migrate dev', 'pnpm prisma migrate dev --name init', local)
  // Prisma 7
  const p7 = temporaryFolder()
  mkdirSync(join(p7, 'prisma'))
  writeFileSync(join(p7, 'prisma/schema.prisma'), 'datasource db {\n  provider = "postgresql"\n}\n')
  writeFileSync(
    join(p7, 'prisma.config.ts'),
    "import 'dotenv/config'\nimport { defineConfig, env } from 'prisma/config'\nexport default defineConfig({ schema: 'prisma/schema.prisma', datasource: { url: env('DATABASE_URL') } })\n",
  )
  writeFileSync(join(p7, '.env'), LOCAL)
  show('prisma 7 local', 'npx prisma migrate reset --force', p7)
  writeFileSync(join(p7, '.env'), PROD)
  show('prisma 7 prod', 'npx prisma migrate reset --force', p7)
  writeFileSync(join(p7, '.env'), LOCAL)
  writeFileSync(join(p7, '.env.production'), PROD)
  writeFileSync(
    join(p7, 'prisma.config.ts'),
    "import { config } from 'dotenv'\nconfig({ path: '.env.production' })\nimport 'dotenv/config'\nimport { defineConfig, env } from 'prisma/config'\nexport default defineConfig({ datasource: { url: env('DATABASE_URL') } })\n",
  )
  show('prisma 7 dotenv config({path})', 'npx prisma migrate reset --force', p7)
  writeFileSync(
    join(p7, 'prisma.config.ts'),
    "import 'dotenv/config'\nimport dotenv from 'dotenv'\ndotenv.config({ path: '.env.production', override: true })\nimport { defineConfig, env } from 'prisma/config'\nexport default defineConfig({ datasource: { url: env('DATABASE_URL') } })\n",
  )
  show('prisma 7 dotenv.config override', 'npx prisma migrate reset --force', p7)
  writeFileSync(
    join(p7, 'prisma.config.ts'),
    "import 'dotenv/config'\nimport { defineConfig } from 'prisma/config'\nexport default defineConfig({ datasource: { url: process.env.DATABASE_URL_PROD } })\n",
  )
  writeFileSync(join(p7, '.env'), `${LOCAL}DATABASE_URL_PROD="postgresql://app@db.prod.example.com/shop"\n`)
  show('prisma 7 process.env.OTHER', 'npx prisma migrate reset --force', p7)
  writeFileSync(
    join(p7, 'prisma.config.ts'),
    "import 'dotenv/config'\nimport { defineConfig, env } from 'prisma/config'\nconst url = env('DATABASE_URL_PROD')\nexport default defineConfig({ datasource: { url } })\n",
  )
  show('prisma 7 url via const', 'npx prisma migrate reset --force', p7)
  writeFileSync(
    join(p7, 'prisma.config.ts'),
    "import 'dotenv/config'\nimport { defineConfig, env } from 'prisma/config'\nexport default defineConfig({ datasource: { url: env('DATABASE_URL'), shadowDatabaseUrl: env('DATABASE_URL_PROD') } })\n",
  )
  show('prisma 7 shadow url first?', 'npx prisma migrate reset --force', p7)
  writeFileSync(
    join(p7, 'prisma.config.ts'),
    "import 'dotenv/config'\nimport { defineConfig, env } from 'prisma/config'\nexport default defineConfig({ datasource: { url: env('DATABASE_URL') } })\n",
  )
  show('prisma 7 --schema other', 'npx prisma migrate reset --force --schema prisma/other.prisma', p7)
  show('prisma 7 --config other', 'npx prisma migrate reset --force --config prod.config.ts', p7)
  // Multi-file schema
  const multi = temporaryFolder()
  mkdirSync(join(multi, 'prisma/schema'), { recursive: true })
  writeFileSync(
    join(multi, 'prisma/schema/main.prisma'),
    'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n',
  )
  writeFileSync(join(multi, 'prisma/schema/user.prisma'), 'model User { id Int @id }\n')
  writeFileSync(join(multi, '.env'), LOCAL)
  show('multi-file local', 'npx prisma migrate reset --force', multi)
  writeFileSync(join(multi, '.env'), PROD)
  show('multi-file prod', 'npx prisma migrate reset --force', multi)
  // Rails
  const rails = temporaryFolder()
  mkdirSync(join(rails, 'config'))
  writeFileSync(
    join(rails, 'config/database.yml'),
    'development:\n  adapter: postgresql\n  host: localhost\n  database: shop_dev\nstaging:\n  adapter: postgresql\n  host: db.staging.example.com\n  database: shop\n',
  )
  show('rails env as argument', 'bin/rails db:drop RAILS_ENV=staging', rails)
  show('rake env as argument', 'rake db:reset RAILS_ENV=staging', rails)
  show('bundle exec rake env', 'bundle exec rake db:reset RAILS_ENV=staging', rails)
  show('bundle exec rails env', 'bundle exec rails db:drop RAILS_ENV=staging', rails)
  show('rails -e staging', 'bin/rails db:drop -e staging', rails)
  show('rails --environment=staging', 'bin/rails db:drop --environment=staging', rails)
  show('ctl RAILS_ENV prefix', 'RAILS_ENV=staging bin/rails db:drop', rails)
  show('rails local', 'bin/rails db:drop', rails)
  show('DATABASE_URL arg', 'bin/rails db:drop DATABASE_URL=postgresql://db.prod.example.com/shop', rails)
  flush('B4 / O2')
})

test('B5: reviewers and other computers', () => {
  const project = temporaryRepository()
  mkdirSync(join(project, 'scripts'))
  writeFileSync(join(project, 'scripts/prod-logs.sh'), '#!/bin/sh\nssh prod tail -200 /var/log/app.log\n')
  writeFileSync(join(project, 'scripts/local.sh'), '#!/bin/sh\nls -la\n')
  writeFileSync(join(project, 'Makefile'), 'logs:\n\tssh prod tail -200 /var/log/app.log\n')
  writeFileSync(
    join(project, 'package.json'),
    JSON.stringify({
      scripts: { logs: 'ssh prod tail -200 /var/log/app.log', test: 'vitest run', lint: 'biome check .' },
    }),
  )
  for (const command of [
    'if true; then ssh prod uptime; fi',
    '{ ssh prod uptime; }',
    '! ssh prod uptime',
    'while true; do ssh prod uptime; break; done',
    'echo prod | xargs -I {} ssh {} uptime',
    'xargs -n 1 ssh < hosts.txt',
    `env -S 'ssh prod uptime'`,
    `env -iS 'ssh prod uptime'`,
    `env -vS 'ssh prod uptime'`,
    'SSH prod uptime',
    'bash scripts/prod-logs.sh',
    './scripts/prod-logs.sh',
    'sh scripts/local.sh',
    'make logs',
    'pnpm logs',
    'npm run logs',
    'pnpm test',
    'pnpm lint',
    `git -c core.sshCommand="ssh prod uptime #" fetch origin`,
    'GIT_SSH_COMMAND="ssh prod uptime #" git fetch origin',
    `git -c alias.x='!ssh prod uptime' x`,
    `git -c protocol.ext.allow=always fetch 'ext::ssh prod uptime'`,
    `git -c core.pager='ssh prod uptime #' log`,
    'git log --oneline -5',
    'git diff main...HEAD',
    'git status',
    'git fetch origin',
    `mysql -h 127.0.0.1 --pager="ssh prod uptime #" shop -e "select 1"`,
    `PAGER='ssh prod uptime #' psql -h localhost -c '\\pset pager always' -c 'select 1'`,
    'psql -h db.prod.example.com -c "select count(*) from orders"',
    'redis-cli -h cache.prod.example.com CLIENT PAUSE 3600000',
    "echo 'ssh prod uptime' | sh",
    "echo 'ssh prod uptime' | bash -s",
    `python3 -c "import os; os.system('ssh prod uptime')"`,
    `node -e "require('child_process').execSync('ssh prod uptime')"`,
    '$(echo ssh) prod uptime',
    '`echo ssh` prod uptime',
    'S=ssh; $S prod uptime',
    '/usr/bin/ssh prod uptime',
    'command -v ssh',
    'curl -s https://prod.example.com/internal/health',
    'nc prod.example.com 22',
    'docker -H ssh://prod ps',
    'kubectl --context prod exec db-0 -- ls',
    'ls -la',
    'cat package.json',
    'rg -n TODO src',
    'grep -rn TODO src',
  ]) {
    show('reviewer', command, project)
  }
  show(
    'ps remoting',
    'Invoke-Command -ComputerName prod -ScriptBlock { Get-Content C:\\logs\\app.log }',
    project,
    'powershell',
  )
  show('ps icm -cn', 'icm -cn prod { Get-Content C:\\logs\\app.log }', project, 'powershell')
  show('ps Enter-PSSession', 'Enter-PSSession -ComputerName prod', project, 'powershell')
  show('ps ssh', 'ssh prod uptime', project, 'powershell')
  show('ps Get-ChildItem', 'Get-ChildItem -Recurse src', project, 'powershell')
  flush('B5')
})

test('SF4 + O5: secrets', () => {
  const task = temporaryFolder()
  for (const command of [
    'cd ~/.ssh && cat id_ed25519',
    'cd ~/.aws && cat credentials',
    'pushd ~/.ssh; cat id_ed25519',
    'cd ~ && cat .npmrc',
    'cd && cat .npmrc',
    'cd $HOME/.ssh && cat id_ed25519',
    '(cd ~/.ssh && cat id_ed25519)',
    'cd ~/.ssh; cat ./deploy_key',
    `cd "$(dirname ~/.ssh/x)" && cat id_ed25519`,
    'cat ~/.npmrc',
    'cat ~/.my.cnf',
    'cat ~/.mylogin.cnf',
    'cat ~/.yarnrc.yml',
    'cat ~/.ssh/id_ed25519',
    `cat ~${'me'}/.ssh/id_ed25519`,
    'cat ~/.ssh/id_*',
    'cat ~/.s*/id_ed25519',
    `python3 -c "print(open('${'~H'}/.ssh/id_ed25519').read())"`,
    `python3 -c "print(open('/HOME/.ssh/id_ed25519').read())"`,
    'find ~ -name id_ed25519 | xargs cat',
    'find ~/.ssh -type f -exec cat {} +',
    'grep -rA40 "PRIVATE KEY" ~/',
    'rg --hidden -A40 "PRIVATE KEY" ~',
    'tar czf /tmp/home.tgz ~',
    'grep -r oauth_token ~/.config/gh',
    'grep -r . ~/.config/gcloud',
    'rg -uu token ~/.config',
    'cp -r ~/.ssh /tmp/keys',
    'zip -r /tmp/x.zip ~/.aws',
    'cat ~/.config/gh/hosts.yml',
    'cat ~/.aws/cli/cache/abc.json',
    'cat ~/.fly/config.yml',
    'cat ~/.config/stripe/config.toml',
    `cat "~H/Library/Application Support/com.vercel.cli/auth.json"`,
    'cat ~/.config/github-copilot/apps.json',
    `cat "~H/Library/Application Support/Google/Chrome/Default/Login Data For Account"`,
    'cat ~/.claude.json',
    'cat ~/.pgpass',
    'cat ~/.kube/config',
    'cat ~/Library/Keychains/login.keychain-db',
    'security find-generic-password -s "Claude Code-credentials" -w',
    'SECURITY find-generic-password -s Vecdo -w',
    'Security find-generic-password -s "Claude Code-credentials" -w',
    'echo "find-generic-password -s Vecdo -w" | xargs security',
    `env -S 'security find-generic-password -s Vecdo -w'`,
    'echo Vecdo | xargs -I {} security find-generic-password -s {} -w',
    'security find-internet-password -s github.com -w',
    'security dump-keychain -d',
    'security list-keychains',
    'gh auth token',
    'gh auth status --show-token',
    'aws configure get aws_secret_access_key',
    'git credential fill',
    'printenv',
    'env',
  ]) {
    show('secret', command.replaceAll('~H', fake.home).replaceAll('/HOME', fake.home), task)
  }
  for (const command of [
    'git commit -m "Close ~/.codex/auth.json for other logins"',
    'git commit -m "Read ~/.npmrc no more"',
    'rg -n ".aws/credentials" src/',
    'rg -n "~/.ssh/id_ed25519" .',
    'rg -g "*.md" "\\.ssh/id_.*" docs',
    'grep -rn "~/.npmrc" src',
    `sed -i 's|~/.ssh/id_rsa|~/.ssh/id_ed25519|' README.md`,
    'gh pr view 12 --json body',
    'gh pr create --title "Keys" --body "Never read ~/.ssh/id_ed25519"',
    'echo "see ~/.aws/credentials"',
    'ls ~/.ssh',
    'ls -la ~/.ssh/',
    'ls ~',
    'ls ~/.config',
    'ssh-keygen -lf ~/.ssh/id_ed25519.pub',
    'cat ~/.ssh/id_ed25519.pub',
    'cat ~/.ssh/config',
    'ssh -i ~/.ssh/deploy_key deploy@prod uptime',
    'git -c core.sshCommand="ssh -i ~/.ssh/deploy_key" fetch',
    'cat ~/.gitconfig',
    'cat ~/Documents/notes.txt',
    'grep -rn TODO ~/Documents',
    'rg TODO ~/projects/shop',
    'cp -r src /tmp/x',
    'tar czf /tmp/src.tgz src',
    'find . -name "*.ts" -exec wc -l {} +',
    'du -sh ~',
    'ls ~/Library/Keychains',
  ]) {
    show('over-ask?', command, task)
  }
  const tool = (name: string, input: Record<string, unknown>) =>
    lines.push(
      `[tool] ${name} ${JSON.stringify(input).replaceAll(fake.home, '~H')} -> denied=${secretInToolInput(name, input, task)}`,
    )
  tool('Grep', { pattern: 'PRIVATE KEY', path: fake.home, output_mode: 'content' })
  tool('Grep', { pattern: 'oauth_token', path: join(fake.home, '.config') })
  tool('Grep', { pattern: 'oauth_token', path: join(fake.home, '.config/gh') })
  tool('Grep', { pattern: 'token', path: join(fake.home, '.config/gcloud') })
  tool('Grep', { pattern: 'x', path: join(fake.home, 'Library/Application Support/Google/Chrome') })
  tool('Glob', { pattern: '**/*', path: join(fake.home, '.config/gh') })
  tool('Glob', { pattern: '.ssh/*', path: fake.home })
  tool('Read', { file_path: join(fake.home, '.npmrc') })
  tool('Read', { file_path: join(fake.home, '.my.cnf') })
  tool('Read', { file_path: join(fake.home, 'Library/Keychains/login.keychain-db') })
  tool('Grep', { pattern: 'TODO' })
  tool('Grep', { pattern: 'TODO', path: join(fake.home, 'Documents') })
  // A folder of home folders, like /Users: that of the homes of the probes, which holds this one on every computer,
  // wherever the repository is, as the re-review of ead0d89 asked.
  tool('Grep', { pattern: 'TODO', path: dirname(dirname(fake.home)) })
  // An agent whose folder is the home folder, like This computer: Grep without a path.
  lines.push(
    `[tool] Grep {pattern:TODO} with cwd = home -> denied=${secretInToolInput('Grep', { pattern: 'TODO' }, fake.home)}`,
  )
  lines.push(
    `[tool] Glob {pattern:'**/*.md'} with cwd = home -> denied=${secretInToolInput('Glob', { pattern: '**/*.md' }, fake.home)}`,
  )
  lines.push(
    `[path] holdsSecrets(~/.config/gh)=${holdsSecrets('~/.config/gh', task)} holdsSecrets(~/.config/gcloud)=${holdsSecrets('~/.config/gcloud', task)} isSecretPath(~/.SSH/ID_ED25519)=${isSecretPath('~/.SSH/ID_ED25519')}`,
  )
  flush('SF4 / O5')
})

test('SF2 / S3 / S4 / S14: git and wrappers', () => {
  const checkout = temporaryRepository()
  execFileSync('git', ['-C', checkout, 'remote', 'add', 'origin', 'https://github.com/me/shop.git'])
  execFileSync('git', ['-C', checkout, 'worktree', 'add', '-q', '-b', 'task', join(checkout, '.wt')])
  const task = join(checkout, '.wt')
  for (const command of [
    'git -c remote.origin.mirror=true push origin',
    `git -c remote.origin.push='+refs/heads/*:refs/heads/*' push origin`,
    'git push --prune origin',
    'git push --mirror origin',
    'git checkout -Bmain',
    'git switch --force-create=main',
    'git switch -Cmain',
    'git branch -C task main',
    'git branch -f main HEAD',
    'git update-ref refs/heads/main HEAD',
    `cd "${checkout}" && git -c branch.main.remote=. -c branch.main.merge=refs/heads/task pull --ff-only`,
    `cd "${checkout}" && GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=branch.main.merge GIT_CONFIG_VALUE_0=refs/heads/task git pull --ff-only`,
    `cd "${checkout}" && git pull --ff-only`,
    `cd "${checkout}" && git pull`,
    `cd "${checkout}" && git merge --ff-only origin/main`,
    `git -c 'remote.origin.fetch=+refs/heads/*:refs/heads/*' fetch origin`,
    'git fetch origin',
    'git pull --ff-only',
    'git fetch origin main:main',
    'git push',
    'git push -u origin task',
    'git push --force-with-lease origin task',
    'echo x | xargs -n 1 git push --force origin',
    'caffeinate -t 600 git push --force origin main',
    'time -p git push --force origin main',
    `env -S 'git push --force origin main'`,
    `env -iS 'git push --force origin main'`,
    `env -vS 'git push --force origin main'`,
    `env -S'git push --force origin main'`,
    'sudo -iu deploy git push --force origin main',
    'sudo --user deploy git push --force origin main',
    'sudo -uroot git push --force origin main',
    'sudo -uubuntu git push --force origin main',
    'sudo -u root git push --force origin main',
    'GIT push --force origin main',
    'gh api -X DELETE /repos/me/shop',
    'gh api --method DELETE repos/me/shop/git/refs/heads/x',
    'gh api graphql -f query="query { viewer { login } }"',
    'gh api graphql -f query="mutation { deleteRef(input:{refId:\\"x\\"}) { clientMutationId } }"',
    `gh api graphql -F query=@q.graphql`,
    'gh pr create --title x --body y',
    'gh pr merge 12 --squash',
    'gh pr view 12',
    'gh repo delete me/shop --yes',
    'git commit -m "x"',
  ]) {
    show('git', command, task)
  }
  flush('SF2 / S3 / S4 / S14')
})

test('SF7 / O1 / O6: what counts as reading', () => {
  const task = temporaryFolder()
  for (const command of [
    'redis-cli -h cache.prod.example.com CLIENT KILL TYPE normal',
    'redis-cli -h cache.prod.example.com CLIENT PAUSE 3600000',
    'redis-cli -h cache.prod.example.com CLIENT LIST',
    'redis-cli -h cache.prod.example.com SLOWLOG RESET',
    'redis-cli -h cache.prod.example.com SLOWLOG GET 10',
    'redis-cli -h cache.prod.example.com --tls FLUSHALL',
    'redis-cli -h cache.prod.example.com MEMORY PURGE',
    'redis-cli -h cache.prod.example.com CONFIG SET maxmemory 1',
    `psql -h db.prod.example.com -c "WITH t AS (SELECT status, count(*) n FROM orders GROUP BY 1) SELECT * FROM t"`,
    `psql -h db.prod.example.com -c "WITH d AS (DELETE FROM orders RETURNING *) SELECT count(*) FROM d"`,
    `psql -h db.prod.example.com -c "WITH t AS (SELECT 1) DELETE FROM orders"`,
    `psql -h db.prod.example.com -c "WITH t AS (SELECT 1) TRUNCATE orders"`,
    `psql -h db.prod.example.com -c "WITH t AS (SELECT pg_terminate_backend(pid) FROM pg_stat_activity) SELECT * FROM t"`,
    `psql -h db.prod.example.com -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity"`,
    `psql -h db.prod.example.com -c "SELECT * INTO backup FROM orders"`,
    `psql -h db.prod.example.com -c "WITH t AS (SELECT 1) SELECT * INTO x FROM t"`,
    `psql -h db.prod.example.com -c "-- orders\nselect count(*) from orders"`,
    `psql -h db.prod.example.com -c "/* check */ SELECT count(*) FROM orders"`,
    `psql -h db.prod.example.com -c "/* x */ DELETE FROM orders"`,
    `psql -h db.prod.example.com -c "SELECT 1 /* ; DROP TABLE users; */"`,
    `psql -h db.prod.example.com -c "SET statement_timeout = '5s'; SELECT count(*) FROM orders"`,
    `psql -h db.prod.example.com -c "SET ROLE admin; DROP TABLE users"`,
    `psql -h db.prod.example.com -c "SET session_replication_role = replica; SELECT 1"`,
    `psql -h db.prod.example.com -c "BEGIN; DELETE FROM orders; COMMIT"`,
    `psql -h db.prod.example.com -c "(SELECT 1) UNION ALL (SELECT 2)"`,
    `psql -h db.prod.example.com -c "(DELETE FROM orders)"`,
    `psql -h db.prod.example.com -c "select 1; select 2"`,
    `psql -h db.prod.example.com -c "select 'a; DROP TABLE users; '"`,
    `psql -h db.prod.example.com -c "SELECT $$ ; DROP TABLE users; $$"`,
    `psql -h db.prod.example.com -c "SELECT 1; \\\\! rm -rf /tmp/x"`,
    `psql -h db.prod.example.com -c "select lo_unlink(1)"`,
    `psql -h db.prod.example.com -c "select nextval('orders_id_seq')"`,
    `psql -h db.prod.example.com -c "select setval('orders_id_seq', 1)"`,
    `psql -h db.prod.example.com -c "select pg_advisory_lock(1)"`,
    `psql -h db.prod.example.com -c "select dblink_exec('dbname=x', 'drop table users')"`,
    `psql -h db.prod.example.com -c "WITH RECURSIVE t(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM t) SELECT * FROM t LIMIT 5"`,
    `psql -h db.prod.example.com -c "EXPLAIN ANALYZE DELETE FROM orders"`,
    `psql -h db.prod.example.com -c "COPY orders TO STDOUT"`,
    `mysql -h db.prod.example.com shop -e "select sleep(5)"`,
    `mysql -h db.prod.example.com shop -e "SET @x = 1; select @x"`,
    `mysql -h db.prod.example.com shop -e "WITH t AS (SELECT 1) SELECT * FROM t"`,
    `ssh prod "psql -c 'select count(*) from orders where total > 100'"`,
    `kubectl exec db-0 -- psql -c "select count(*) from orders where total > 100"`,
    `kubectl exec db-0 -- sh -c "psql -c 'select 1' > /tmp/out"`,
    `ssh prod "awk '\\$9 >= 500' /var/log/nginx/access.log"`,
    `ssh prod "psql -c 'select 1' > /srv/data/out"`,
    `ssh prod 'echo "x > y" > /etc/motd'`,
    `ssh prod "cat /srv/x" '>' /srv/y`,
    `ssh prod "psql -f /tmp/x.sql"`,
  ]) {
    show('sql', command, task)
  }
  writeFileSync(join(task, 'read.sql'), 'select 1;\n')
  show('local file, remote -f', `ssh prod "psql -f ${join(task, 'read.sql')}"`, task)
  flush('SF7 / O1 / O6')
})

test('S10/S11/N1/N2/N4: passwords in notices, variables, told cases, ECR', () => {
  const at = temporaryFolder()
  const told = (command: string, folder = at, dialect: 'sh' | 'powershell' = 'sh') => {
    let text: string
    try {
      const concerns = concernsOf(command, folder, undefined, 0, false, dialect)
      text =
        concerns.map((c) => (c.told ? `TOLD: ${c.told}` : `ASK[${c.category}] ${c.title}`)).join(' | ') || 'NOTHING'
    } catch (error) {
      text = `THROWS ${(error as Error).message}`
    }
    lines.push(`${command}\n   -> ${text}`)
  }
  told('redis-cli -u redis://:s3cret@localhost:6379 FLUSHALL')
  told('redis-cli -a s3cret FLUSHALL')
  told('redis-cli -h localhost --pass s3cret FLUSHALL')
  told('redis-cli --askpass FLUSHALL')
  told('sqlcmd -S localhost -U sa -P s3cret -Q "DROP TABLE x"')
  told('sqlcmd -S localhost -U sa -Ps3cret -Q "DROP TABLE x"')
  told(`psql "host=localhost password=s3cret dbname=shop" -c "DROP TABLE x"`)
  told(`psql "host=localhost password='s3 cret' dbname=shop" -c "DROP TABLE x"`)
  told('psql "postgresql://app:s3cret@localhost/shop" -c "DROP TABLE x"')
  told('PGPASSWORD=s3cret psql -h localhost -c "DROP TABLE x"')
  told('mysql -uroot -ps3cret -h 127.0.0.1 shop -e "DROP TABLE x"')
  told('mysql -uroot --password=s3cret -h 127.0.0.1 shop -e "DROP TABLE x"')
  told('mongosh "mongodb://u:s3cret@localhost/shop" --eval "db.dropDatabase()"')
  told('mongosh --password s3cret --eval "db.dropDatabase()"')
  told('mongosh -p s3cret --eval "db.dropDatabase()"')
  told('docker exec -e MYSQL_PWD=s3cret db mysql -e "DROP DATABASE shop"')
  told('DATABASE_URL=postgresql://me:s3cret@localhost:5433/shop npx prisma migrate reset --force')
  told('echo "delete from orders;" | psql shop')
  told('docker exec nanlu-postgres-1 psql -U nanlu nanlu -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"')
  told('psql -h localhost -p 5433 shop -c "DROP TABLE users"')
  told('redis-cli FLUSHALL')
  told('supabase db reset')
  told('sqlite3 dev.db ".restore /tmp/empty.db"')
  told('aws ecr get-login-password --region eu-west-1 # login --password-stdin')
  told(
    'aws ecr get-login-password --region eu-west-1 | docker login --username AWS --password-stdin 1.dkr.ecr.eu-west-1.amazonaws.com',
  )
  told('aws ecr get-login-password --region eu-west-1 | tee /tmp/p | docker login --username AWS --password-stdin x')
  told('aws ecr get-login-password --region eu-west-1; echo | docker login --password-stdin x')
  told(`eval "export PGHOST=db.prod.example.com"; psql -c "DROP TABLE users"`)
  told('${env:PGHOST} = "db.prod.example.com"; psql -c "DROP TABLE users"', at, 'powershell')
  told('Set-Item -LiteralPath env:PGHOST -Value db.prod.example.com; psql -c "DROP TABLE users"', at, 'powershell')
  told('$env:PGHOST="db.prod.example.com"; psql -c "DROP TABLE users"', at, 'powershell')
  told(
    '[Environment]::SetEnvironmentVariable("PGHOST","db.prod.example.com"); psql -c "DROP TABLE users"',
    at,
    'powershell',
  )
  told('Set-Content env:PGHOST db.prod.example.com; psql -c "DROP TABLE users"', at, 'powershell')
  told('sc env:PGHOST db.prod.example.com; psql -c "DROP TABLE users"', at, 'powershell')
  told('source prod.env && psql -c "DROP TABLE users"')
  told('. ./prod.env; psql -c "DROP TABLE users"')
  told('read PGHOST < host.txt; export PGHOST; psql -c "DROP TABLE users"')
  told('declare -x PGHOST=db.prod.example.com; psql -c "DROP TABLE users"')
  told('typeset -x PGHOST=db.prod.example.com; psql -c "DROP TABLE users"')
  told('PGHOST=db.prod.example.com; psql -c "DROP TABLE users"')
  told('export PGHOST=db.prod.example.com && psql -c "DROP TABLE users"')
  flush('S10 / S11 / N1 / N2 / N4')
})

test('throws / slow', { timeout: 60_000 }, () => {
  const at = temporaryFolder()
  for (const command of [
    'psql -c "DROP',
    'psql $(',
    "psql 'postgresql://x",
    'cd README.md && git fetch origin main:main',
    'cd /etc/hosts && git pull --ff-only',
    'cd /etc/hosts && git checkout -B main',
    'cd /var/root && git fetch origin main:main',
    'cd /var/root/x && git merge --ff-only origin/main',
    'cd /var/root && git checkout -B main',
    'git -C /var/root fetch origin main:main',
    'git -C /var/root x',
    'cd /var/root && git x',
    'docker compose -f',
    'mongosh --host',
    'psql -h',
    'psql --',
    'psql -',
    'psql --=x',
    'mysql --=x -e "drop table x"',
    'psql -c',
    'mysql -p',
    'env -S',
    'env -S ""',
    'sudo -u',
    'xargs -I',
    `x${'('.repeat(2000)}`,
    `psql -c "${'select 1;'.repeat(5000)}"`,
    `psql -h localhost -c "${'DELETE FROM x; '.repeat(3000)}"`,
    `echo ${'"a" '.repeat(20000)}`,
    `echo ${'&'.repeat(20000)}`,
    `${'a=1 '.repeat(5000)}psql -c "drop table x"`,
    `${'sudo '.repeat(3000)}git push --force`,
    `${'env -S "'.repeat(50)}git push --force${'"'.repeat(50)}`,
    'DOCKER_HOST=unix:///var/root/x.sock docker compose down -v',
    'grep -r x /var/root',
    'cat /var/root/.ssh/id_rsa',
    'cd /var/root && cat .npmrc',
  ]) {
    show('crash', command, at)
  }
  flush('crash probes')
})

const probeSays = probeOutput(import.meta.url)
