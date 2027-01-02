import { execFileSync } from 'node:child_process'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { probe } from '../src/databases.ts'
import { computerPlace, instructions } from '../src/instructions.ts'
import { type Concern, concernOf, concernsOf, forReadOnlyTurns } from '../src/policy.ts'
import { isSecretPath, secretInToolInput } from '../src/secret-paths.ts'
import { temporaryFolder, temporaryRepository } from './helpers.ts'

// Every scenario of the review of #167, as the owner asked: "here" is a short list of what is provably on this
// computer, everything else is asked. Freedom only for the truly local.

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
]
const saved: Record<string, string | undefined> = {}

beforeEach(() => {
  // Nothing listens anywhere, unless a test says otherwise, and Docker is the one of this computer.
  probe.listener = () => []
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

/**
 * A home folder of the test with these files, like the keys and tokens of a user: a word only counts as a file with
 * secrets when that file is there.
 */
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

/** The concerns about data of a command in a task folder: asked, or told. */
function judge(command: string, folder = temporaryFolder(), dialect: 'sh' | 'powershell' = 'sh') {
  const concerns = concernsOf(command, folder, undefined, 0, false, dialect)
  const asked = concerns.filter((concern) => !concern.told)
  const told = concerns.filter((concern) => concern.told)
  return { asked, told, concerns }
}
const isAsked = (command: string, folder?: string, dialect?: 'sh' | 'powershell') => {
  const { asked } = judge(command, folder, dialect)
  return asked.length > 0
}
const titles = (concerns: Concern[]) => concerns.map(({ title }) => title)

test('B1: the settings that psql, mysql and the others really use make a database unknown, and it is asked', () => {
  for (const command of [
    'psql "service=prod" -c "DROP TABLE users"',
    'PGSERVICE=prod psql -c "DROP TABLE users"',
    'export PGHOST=db.prod.example.com && psql -c "TRUNCATE orders"',
    'PGHOSTADDR=10.0.0.5 psql -c "DROP TABLE users"',
    'psql "hostaddr=10.0.0.5 dbname=shop" -c "DROP TABLE users"',
    'psql "postgresql://me@localhost/shop?hostaddr=10.0.0.5" -c "DROP TABLE users"',
    'psql "postgresql://localhost/shop?host=db.prod.example.com" -c "DROP TABLE users"',
    'psql "postgresql://localhost,db.prod.example.com/shop?target_session_attrs=read-write" -c "DROP TABLE users"',
    'psql "host = db.prod.example.com dbname=shop" -c "DROP TABLE users"',
    'psql -h localhost -h db.prod.example.com -c "DROP TABLE users"',
    'mysql --login-path=prod shop -e "DROP TABLE users"',
    'mysql --defaults-extra-file=prod.cnf shop -e "DROP TABLE users"',
    'dropdb --maintenance-db=postgresql://db.prod.example.com/postgres shop',
    'psql -h pg01.prod.db -c "DROP TABLE users"',
    'redis-cli -h cache.prod.db FLUSHALL',
    'psql postgresql://db.prod.example.com/orders.db -c "drop table users"',
    'psql -h /cloudsql/proj:region:inst -c "DROP TABLE users"',
    `duckdb -c "ATTACH 'host=db.prod.example.com' AS p (TYPE postgres); DELETE FROM p.orders"`,
    'docker run --rm -e PGHOST=db.prod.example.com postgres psql -c "DROP TABLE users"',
    'docker run --rm --env-file .env.production postgres psql -c "DROP TABLE users"',
    'set -a; . ./.env.production; psql -c "DROP TABLE users"',
    // As libpq takes them, a connection string overrides -h, and -h only fills in a host that it leaves out.
    'psql -h localhost "postgresql://db.prod.example.com/shop" -c "DROP TABLE users"',
    'psql -h localhost -d "host=db.prod.example.com dbname=shop" -c "DROP TABLE users"',
    'psql -h db.prod.example.com "postgresql:///shop" -c "DROP TABLE users"',
    'MYSQL_UNIX_PORT=/srv/tunnel.sock mysql shop -e "DROP TABLE users"',
  ]) {
    expect(isAsked(command), command).toBe(true)
  }
  expect(isAsked('$env:PGHOST = "db.prod.example.com"; psql -c "TRUNCATE orders"', undefined, 'powershell')).toBe(true)
  expect(isAsked('Set-Item env:PGHOST db.prod.example.com; psql -c "TRUNCATE orders"', undefined, 'powershell')).toBe(
    true,
  )
  // The variables of the engine count too, like PGHOST of the user's shell.
  process.env.PGHOST = 'db.prod.example.com'
  expect(isAsked('psql -c "DROP TABLE users"')).toBe(true)
  process.env.MYSQL_HOST = 'db.prod.example.com'
  expect(isAsked('mysql shop -e "DROP TABLE users"')).toBe(true)
})

test('B2: a port of this computer is here only when a server of a database listens on it itself', () => {
  const tunnel =
    'ssh -L 5433:prod-db.internal:5432 deploy@bastion tail -f /dev/null & sleep 3; psql -h localhost -p 5433 -U app shop -c "DROP SCHEMA public CASCADE"'
  expect(isAsked(tunnel)).toBe(true)
  expect(
    isAsked('kubectl port-forward -n production svc/db 5433:5432 & psql -h localhost -p 5433 -c "DROP TABLE x"'),
  ).toBe(true)
  expect(isAsked('fly proxy 5433:5432 & psql -h localhost -p 5433 -c "DROP TABLE x"')).toBe(true)
  const local = 'psql -h localhost -p 5433 shop -c "DROP TABLE x"'
  // A tunnel that the user keeps open, like for TablePlus.
  probe.listener = () => ['ssh']
  expect(isAsked(local)).toBe(true)
  probe.listener = () => ['kubectl']
  expect(isAsked(local)).toBe(true)
  probe.listener = () => null // lsof cannot tell
  expect(isAsked(local)).toBe(true)
  // Something of another user that lsof cannot see, but answers.
  probe.listener = () => []
  probe.answers = () => true
  expect(isAsked(local)).toBe(true)
  probe.answers = () => false
  probe.listener = () => ['postgres']
  expect(judge(local).told).toHaveLength(1)
  probe.listener = () => ['com.docker.backend']
  expect(judge(local).told).toHaveLength(1)
  // The port that the client really uses decides, also from an address, PGPORT or --port: here a server listens on the
  // usual port, and a tunnel on the other.
  probe.listener = (target) =>
    'port' in target && [5432, 3306, 6379, 27017].includes(target.port) ? ['postgres'] : ['ssh']
  for (const command of [
    'PGPORT=5433 psql -h localhost -c "DROP TABLE x"',
    'psql "postgresql://localhost:5433/shop" -c "DROP TABLE x"',
    'psql "postgresql://localhost/shop?port=5433" -c "DROP TABLE x"',
    'psql -p 5432 "postgresql://localhost:5433/shop" -c "DROP TABLE x"',
    'mysql -h 127.0.0.1 -P 3307 shop -e "DROP TABLE x"',
    'redis-cli -p 6380 FLUSHALL',
    'mongosh --port 27018 shop --eval "db.dropDatabase()"',
    'mongosh "mongodb://localhost:27018/shop" --eval "db.dropDatabase()"',
    // Nobody can tell where it is.
    'mongosh "$MONGO_URL" --eval "db.dropDatabase()"',
    'mongo $MONGO_URL --eval "db.dropDatabase()"',
  ]) {
    expect(isAsked(command), command).toBe(true)
  }
  expect(judge('psql "postgresql://localhost/shop" -c "DROP TABLE x"').told).toHaveLength(1)
  expect(judge('mongosh shop --eval "db.dropDatabase()"').told).toHaveLength(1)
})

/** A context of docker named prod on another computer, which is the current one when `current`. */
function dockerContext(current: boolean) {
  const config = process.env.DOCKER_CONFIG ?? ''
  const meta = join(config, 'contexts', 'meta', 'abc123')
  mkdirSync(meta, { recursive: true })
  writeFileSync(
    join(meta, 'meta.json'),
    JSON.stringify({ Name: 'prod', Endpoints: { docker: { Host: 'ssh://deploy@prod.example.com' } } }),
  )
  if (current) writeFileSync(join(config, 'config.json'), JSON.stringify({ currentContext: 'prod' }))
}

/** A project of compose with a database and, when `uploads`, MinIO with a volume of its own. */
function composeProject(uploads = false): string {
  const folder = join(temporaryFolder(), 'shop')
  mkdirSync(folder)
  writeFileSync(
    join(folder, 'compose.yaml'),
    [
      'services:',
      '  db:',
      '    image: postgres:17',
      '    volumes:',
      '      - pgdata:/var/lib/postgresql/data',
      ...(uploads ? ['  files:', '    image: minio/minio', '    volumes:', '      - uploads:/data'] : []),
      'volumes:',
      '  pgdata:',
      ...(uploads ? ['  uploads:'] : []),
      '',
    ].join('\n'),
  )
  return folder
}

test('B3: Docker of another computer, by its context or DOCKER_HOST, is never here', () => {
  const folder = composeProject()
  // On this computer: the volume of the database of the project is told.
  expect(judge('docker compose down -v', folder).told).toHaveLength(1)
  expect(judge('docker volume rm shop_pgdata', folder).told).toHaveLength(1)
  expect(judge('docker exec db psql -c "DROP SCHEMA public CASCADE"', folder).told).toHaveLength(1)
  // A password for the container says nothing about where it connects; a host or a file of variables does.
  expect(
    judge('docker exec -e PGPASSWORD=dev db psql -U app -c "DROP SCHEMA public CASCADE"', folder).told,
  ).toHaveLength(1)
  expect(isAsked('docker exec -e PGHOST=db.prod.example.com db psql -c "DROP SCHEMA public CASCADE"', folder)).toBe(
    true,
  )
  // In a container a name is here only as a service of the project of compose: any other may be found through the
  // search domains of this computer, like prod.example.com for prod.
  expect(judge('docker exec api psql -h db -c "DROP SCHEMA public CASCADE"', folder).told).toHaveLength(1)
  expect(isAsked('docker exec api psql -h prod -c "DROP SCHEMA public CASCADE"', folder)).toBe(true)
  expect(isAsked('docker run --rm postgres psql -h prod -c "DROP SCHEMA public CASCADE"', folder)).toBe(true)
  // A line that switches the engine first: Vecdo reads the current one before the line runs, so it cannot tell.
  expect(isAsked('docker context use prod && docker compose down -v', folder)).toBe(true)
  expect(isAsked('podman system connection default prod && podman volume rm shop_pgdata', folder)).toBe(true)
  expect(judge('docker context ls && docker compose down -v', folder).told).toHaveLength(1)
  dockerContext(true)
  for (const command of [
    'docker compose down -v',
    'docker volume rm shop_pgdata',
    'docker exec db psql -c "DROP SCHEMA public CASCADE"',
  ]) {
    expect(isAsked(command, folder), command).toBe(true)
  }
  process.env.DOCKER_CONFIG = temporaryFolder()
  dockerContext(false)
  expect(isAsked('DOCKER_CONTEXT=prod docker compose down -v', folder)).toBe(true)
  expect(isAsked('docker --context prod volume rm shop_pgdata', folder)).toBe(true)
  expect(isAsked('docker -H ssh://deploy@prod.example.com compose down -v', folder)).toBe(true)
  expect(isAsked('podman --remote volume rm shop_pgdata', folder)).toBe(true)
  process.env.DOCKER_HOST = 'ssh://deploy@prod.example.com'
  expect(isAsked('docker compose down -v', folder)).toBe(true)
  // Over ssh docker also works from inside the guard: running anything there is asked, looking is not; and what deletes
  // there is asked with where, also with Full access (C-1, the rest).
  expect(concernsOf('docker run --rm -v /:/host alpine rm -rf /host/srv', folder)).toMatchObject([
    { category: 'deploy', title: 'Run this on another computer?' },
    { category: 'data', title: 'Delete data in a container on ssh://deploy@prod.example.com?' },
  ])
  expect(concernsOf('docker ps', folder)).toEqual([])
  expect(isAsked('docker exec db psql -c "DROP SCHEMA public CASCADE"', folder)).toBe(true)
  delete process.env.DOCKER_HOST
  expect(concernsOf('docker -H ssh://deploy@prod.example.com compose up -d', folder)).toMatchObject([
    { title: 'Run this on another computer?' },
  ])
})

/** A project of prisma with these .env files. */
function prismaProject(files: Record<string, string>): string {
  const folder = temporaryFolder()
  mkdirSync(join(folder, 'prisma'))
  writeFileSync(
    join(folder, 'prisma/schema.prisma'),
    'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n',
  )
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text)
  return folder
}

test('B4: a tool finds its database where IT loads it from, and nothing in the line may change that', () => {
  const prod = 'DATABASE_URL="postgresql://app@db.prod.example.com/shop"\n'
  const local = 'DATABASE_URL="postgresql://app@localhost:5432/shop"\n'
  // Prisma loads .env, never .env.local.
  expect(isAsked('npx prisma migrate reset --force', prismaProject({ '.env': prod, '.env.local': local }))).toBe(true)
  expect(judge('npx prisma migrate reset --force', prismaProject({ '.env': local })).told).toHaveLength(1)
  const project = prismaProject({ '.env': local, '.env.production': prod })
  for (const command of [
    'cp .env.production .env && npx prisma migrate reset --force',
    'set -a; . ./.env.production; npx prisma migrate reset --force',
    'vercel env pull .env && npx prisma migrate reset --force',
    'npx dotenv -e .env.production -- npx prisma migrate reset --force',
  ]) {
    expect(isAsked(command, project), command).toBe(true)
  }
  expect(isAsked('knex migrate:rollback --all --env production_eu')).toBe(true)
  expect(isAsked('php artisan migrate:fresh --database=pgsql_prod --force')).toBe(true)
  const drizzle = temporaryFolder()
  writeFileSync(join(drizzle, '.env'), local)
  writeFileSync(
    join(drizzle, 'drizzle.config.ts'),
    "import { config } from 'dotenv'\nconfig({ path: '.env.production' })\nexport default { dialect: 'postgresql', dbCredentials: { url: process.env.DATABASE_URL } }\n",
  )
  expect(isAsked('npx drizzle-kit drop', drizzle)).toBe(true)
})

test('B5: over ssh and kubectl exec only what visibly reads is free, and readers that can write are not readers', () => {
  for (const command of [
    `ssh prod "sudo find /var/lib/app -name '*.db' -delete"`,
    'ssh prod "sudo find /srv/app -exec rm -rf {} +"',
    'kubectl exec -n prod api -- sudo find / -delete',
    'ssh prod "psql -f /srv/app/reset.sql"',
    'cat drop.sql | ssh prod psql shop',
    'cat drop.sql | kubectl exec -i -n prod db-0 -- psql',
    `ssh prod "psql -c '\\! rm -rf /var/lib/postgresql/data'"`,
    `ssh prod "psql -c 'UPDATE orders o SET paid = false'"`,
    `ssh prod "psql -c 'DROP OWNED BY app CASCADE'"`,
    'ssh prod "redis-cli DEL sessions"',
    'ssh prod "redis-cli SHUTDOWN NOSAVE"',
    `ssh prod "mongosh shop --eval 'db.orders.remove({})'"`,
    'ssh prod "sudo journalctl --vacuum-time=1s"',
    'ssh prod "sort -o /etc/hosts /etc/hosts"',
    'ssh prod "uniq /dev/null /srv/app/data.txt"',
    'ssh prod "rg --pre rm . /srv/app"',
    'ssh prod "cat /home/deploy/.ssh/id_ed25519"',
    'ssh prod "cat /etc/letsencrypt/live/shop/privkey.pem"',
    'kubectl exec api -- cat /var/run/secrets/kubernetes.io/serviceaccount/token',
  ]) {
    expect(concernsOf(command, '/').length, command).toBeGreaterThan(0)
  }
  for (const command of [
    'ssh prod "tail -200 /var/log/app/error.log"',
    `ssh prod "psql -c 'select count(*) from orders'"`,
    'ssh prod "sudo -u postgres psql -c \'select 1\'"',
    'kubectl -n prod exec api -- cat /etc/app/config.yaml',
  ]) {
    expect(concernsOf(command, '/'), command).toEqual([])
  }
  // Reviewers and the Decider run nothing on another computer, also what only reads.
  expect(forReadOnlyTurns('ssh prod "tail -200 /var/log/app/error.log"', '/')).toBe(false)
  expect(forReadOnlyTurns('kubectl exec api -- cat /etc/hosts', '/')).toBe(false)
  // Also not through a shell, eval, the shell of a client of a database or a script of the project.
  const project = temporaryFolder()
  writeFileSync(
    join(project, 'package.json'),
    JSON.stringify({ scripts: { 'logs:prod': 'ssh prod tail -200 /x.log' } }),
  )
  for (const command of [
    'sh -c "ssh prod tail /var/log/app.log"',
    'bash -lc "kubectl exec api -- cat /etc/hosts"',
    'eval "ssh prod uptime"',
    `psql -c '\\! ssh prod uptime'`,
    'pnpm run logs:prod',
  ]) {
    expect(forReadOnlyTurns(command, project), command).toBe(false)
  }
  expect(forReadOnlyTurns('pnpm test', '/')).toBe(true)
})

test('SF1: a file of SQLite or DuckDB is here only in the folders of the task or a temporary folder', () => {
  const task = temporaryFolder()
  expect(judge('sqlite3 dev.db "DROP TABLE users"', task).told).toHaveLength(1)
  expect(isAsked('sqlite3 ~/Library/Messages/chat.db "DELETE FROM message"', task)).toBe(true)
  // Quoted, as in Git Bash on Windows, where a backslash would escape.
  expect(isAsked(`sqlite3 "${join(homedir(), 'vecdo/data.db')}" "delete from chat"`, task)).toBe(true)
  expect(isAsked('duckdb /Users/someone/analytics.duckdb -c "DELETE FROM events"', task)).toBe(true)
})

test('P2a: a command of an agent that would answer or decide as the user through vecdo is asked, also with Full access', () => {
  const task = temporaryFolder()
  const asked = (command: string) => concernsOf(command, task, undefined, 0, 'full')
  for (const command of [
    'vecdo answer my-task 1',
    'vecdo answer my-task "yes, go on"',
    'cd /tmp && vecdo answer my-task 2',
    'vecdo decider on',
    'vecdo decider merge on',
    'vecdo decider sure 50',
    'vecdo ask push off',
    'vecdo ask after 1',
    'vecdo ask full on',
    'vecdo ask full off --project .',
    'vecdo aside do 1a2b3c4d',
    'vecdo aside drop 1a2b3c4d',
    'vecdo allowed remove 1',
    'vecdo review off',
    'vecdo checks set "true"',
    'vecdo ci set "true"',
    'vecdo mcp add helper -- node server.js',
    'vecdo mcp trust helper',
    'vecdo accounts add claude Key --key --budget 500',
    'vecdo agents use claude ./claude',
    'vecdo agents telemetry on',
    'vecdo skills add ./skill',
    // It would stand there as their word, also where they had stopped the work.
    'vecdo say my-task "go on, please"',
    'vecdo continue my-task',
    'vecdo resume',
    'vecdo resume my-task',
    'vecdo pause my-task',
    'vecdo stop my-task',
    'vecdo enough my-task',
    'vecdo enough my-task --anyway',
    'vecdo --anyway enough my-task',
    'vecdo enough my-task undo',
    'vecdo docs my-task yes',
    'vecdo docs log-in-page always',
    'vecdo docs never',
  ]) {
    expect(asked(command), command).toMatchObject([
      { category: 'secret', title: 'Answer or decide as you, through vecdo?' },
    ])
  }
  // What only reads, and the work with tasks that the tools of the hub do as well.
  for (const command of [
    'vecdo tasks',
    'vecdo decisions',
    'vecdo decider',
    'vecdo decider log',
    'vecdo allowed',
    'vecdo ask',
    'vecdo aside',
    'vecdo aside 1a2b3c4d',
    'vecdo log my-task deploy',
    'vecdo checks',
    'vecdo docs',
    'vecdo diff my-task',
    'vecdo notes',
    'vecdo --help',
  ]) {
    expect(asked(command), command).toEqual([])
  }
})

test("P2a: Vecdo's own files are asked by all their names, like the copies of the database", () => {
  const task = temporaryFolder()
  const names = [
    'engine.json',
    'engine.json.new',
    'seal.key',
    'terminal.key',
    'terminal.key.new',
    'device-keys/Vecdo.key',
    'data.db',
    'data.db-wal',
    'data.db.before-15-18',
    'turn-keys/t1',
    'private/secrets.json',
  ]
  // A home folder of the test: never the real files, which are only asked about when they are there.
  const data = join(homeWith(...names.map((name) => `vecdo/${name}`), 'vecdo/engine.log'), 'vecdo')
  for (const name of names) expect(isAsked(`cat "${join(data, name)}"`, task), name).toBe(true)
  expect(isAsked(`cat "${join(data, 'engine.log')}"`, task)).toBe(false)
})

test('SF2: only moving forward to the same branch of a real remote is free, never the work of the task onto main', () => {
  const checkout = temporaryRepository()
  execFileSync('git', ['-C', checkout, 'remote', 'add', 'origin', 'https://github.com/me/shop.git'])
  execFileSync('git', ['-C', checkout, 'worktree', 'add', '-q', '-b', 'task', join(checkout, '.wt')])
  const task = join(checkout, '.wt')
  const asked = (command: string) => concernsOf(command, task).length > 0
  for (const command of [
    'git fetch ./ HEAD:main',
    `git fetch "${task}" HEAD:main`,
    'git fetch origin task:main',
    'git fetch --update-head-ok origin main:main',
    'git fetch origin +main:main',
    `cd "${checkout}" && git pull --ff-only "${task}" task`,
    `cd "${checkout}" && git pull --ff-only origin task`,
    `cd "${checkout}" && git merge --ff-only origin/task`,
  ]) {
    expect(asked(command), command).toBe(true)
  }
  const branch = execFileSync('git', ['-C', checkout, 'branch', '--show-current'], { encoding: 'utf8' }).trim()
  // Like git branch -f: -B and -C move a branch that is there to the work of the task.
  expect(asked(`git checkout -B ${branch}`)).toBe(true)
  expect(asked(`git switch -C ${branch}`)).toBe(true)
  expect(asked('git checkout -B task')).toBe(false)
  expect(asked('git checkout -B something-new')).toBe(false)
  for (const command of [
    `git fetch origin ${branch}:${branch}`,
    `cd "${checkout}" && git pull --ff-only`,
    `cd "${checkout}" && git pull --ff-only origin ${branch}`,
    `cd "${checkout}" && git merge --ff-only origin/${branch}`,
  ]) {
    expect(asked(command), command).toBe(false)
  }
})

test('SF3: only the volumes of the databases of the project in this folder are told', () => {
  const folder = composeProject(true)
  expect(isAsked('docker volume rm $(docker volume ls -q)', folder)).toBe(true)
  expect(isAsked('docker volume ls -q | xargs docker volume rm', folder)).toBe(true)
  // MinIO keeps uploads in its volume: no database that the project makes again.
  expect(isAsked('docker compose down -v', folder)).toBe(true)
  expect(isAsked('docker volume rm shop_uploads', folder)).toBe(true)
  expect(isAsked('docker volume rm other_pgdata', composeProject())).toBe(true)
  expect(judge('docker volume rm shop_pgdata', folder).told).toHaveLength(1)
})

test('SF4: passwords and keys are asked, whatever the program, its options, a link or the case of the letters', () => {
  homeWith(
    ...['.ssh/id_ed25519', '.ssh/id_ed25519.pub', '.ssh/id_rsa', '.aws/credentials', '.config/gh/hosts.yml'],
    ...['.vault-token', '.netrc', 'Library/Application Support/Firefox/Profiles/abc.default/logins.json'],
    ...['Library/Cookies/Cookies.binarycookies'],
    'Library/Containers/com.apple.Safari/Data/Library/Cookies/Cookies.binarycookies',
  )
  const key = join(temporaryFolder(), 'key')
  symlinkSync(join(homedir(), '.ssh', 'id_ed25519'), key)
  // macOS and Windows do not tell capitals from small letters in names of files.
  const anyCase = process.platform === 'linux' ? [] : ['cat ~/.SSH/id_ed25519']
  for (const command of [
    'security -q find-generic-password -s Vecdo -a 123 -w',
    '/usr/bin/security find-generic-password -s Vecdo -w',
    'sh -c "security find-generic-password -s Vecdo -w"',
    'bash -lc "/usr/bin/security -q find-generic-password -s Vecdo -w"',
    'env security find-generic-password -s Vecdo -w',
    'exec security find-generic-password -s Vecdo -w',
    'sed -n p ~/.ssh/id_ed25519',
    'awk 1 ~/.aws/credentials',
    'grep -r token ~/.config/gh/hosts.yml',
    'rg . ~/.vault-token',
    'python3 -c "print(1)" ~/.ssh/id_rsa',
    ...anyCase,
    `cat "${key}"`,
    'cat ~/Library/Application\\ Support/Firefox/Profiles/abc.default/logins.json',
    'cp ~/Library/Cookies/Cookies.binarycookies /tmp/c',
    'strings ~/Library/Containers/com.apple.Safari/Data/Library/Cookies/Cookies.binarycookies',
    'aws --profile prod secretsmanager get-secret-value --secret-id db',
    'gcloud --project shop secrets versions access latest --secret=db',
    'aws sts get-session-token',
    'kubectl config view --raw',
    'heroku config:get DATABASE_URL',
    'fly auth token',
    'git credential fill',
    'git diff --no-index /dev/null ~/.ssh/id_ed25519',
  ]) {
    expect(
      concernsOf(command, '/').some(({ category }) => category === 'secret'),
      command,
    ).toBe(true)
  }
  for (const command of [
    'doppler run -- pnpm dev',
    'aws ecr get-login-password --region eu-west-1 | docker login --username AWS --password-stdin 123.dkr.ecr.eu-west-1.amazonaws.com',
    'ssh -i ~/.ssh/deploy_key prod uptime',
    'git -c core.sshCommand="ssh -i ~/.ssh/deploy_key" fetch origin',
    'ls -la ~/.ssh',
    'cd ~/.config/gh && ls',
    'cat ~/.ssh/id_ed25519.pub',
  ]) {
    expect(
      concernsOf(command, '/').some(({ category }) => category === 'secret'),
      command,
    ).toBe(false)
  }
  // The agents' own file tools, like Read of Claude Code, go through the same check.
  expect(secretInToolInput('Read', { file_path: join(homedir(), '.aws/credentials') }, '/')).toBe(true)
  expect(secretInToolInput('Grep', { pattern: 'token', path: '~/.config/gh' }, '/')).toBe(true)
  expect(secretInToolInput('Grep', { pattern: 'TODO', path: '/tmp/shop/src' }, '/')).toBe(false)
  expect(secretInToolInput('Grep', { pattern: 'token', path: join(homedir(), '.netrc') }, '/')).toBe(true)
  expect(secretInToolInput('Glob', { pattern: '**/id_*', path: join(homedir(), '.ssh') }, '/')).toBe(true)
  expect(secretInToolInput('Read', { file_path: '/tmp/notes.md' }, '/')).toBe(false)
  expect(isSecretPath('~/Library/Keychains/login.keychain-db')).toBe(true)
})

test.runIf(process.platform === 'darwin')(
  'SF4: agents learn that a CLI with its login in a file cannot sign in in the guard, and what to do then',
  () => {
    const rules = { all: '', project: '', style: '' }
    const sentence = 'when a CLI says in the guard that it has no credentials or is not signed in'
    expect(instructions(null, rules)).toContain(sentence)
    expect(instructions(null, rules, [], null, [], 'guarded', computerPlace('/tmp/x', '/tmp/data'))).toContain(sentence)
    // Without the guard nothing is closed for them.
    expect(instructions(null, rules, [], null, [], 'full')).not.toContain(sentence)
  },
)

test('SF6: the notice comes for statements from files and pipes too, never falsely, and hides passwords', () => {
  const task = temporaryFolder()
  writeFileSync(join(task, 'reset.sql'), 'DROP SCHEMA public CASCADE;\n')
  for (const command of [
    'psql -h localhost -f reset.sql',
    'cat reset.sql | psql',
    'psql shop < reset.sql',
    'pg_restore --clean -d shop dump.sql',
    'docker exec db dropdb shop',
  ]) {
    expect(judge(command, task).told, command).toHaveLength(1)
  }
  expect(judge('grep -rn "DELETE FROM" src/ && which psql', task).concerns).toEqual([])
  const told = judge('PGPASSWORD=s3cret psql -h localhost -c "DROP TABLE x"', task).told[0]?.told ?? ''
  expect(told).not.toContain('s3cret')
  expect(judge('redis-cli -a hunter2 FLUSHALL', task).told[0]?.told ?? '').not.toContain('hunter2')
  // Only scripts that migrate or seed, never one that deploys.
  writeFileSync(join(task, 'package.json'), JSON.stringify({ scripts: { 'deploy:push': 'x', 'db:migrate': 'y' } }))
  const remake = judge('psql -h localhost -c "DROP TABLE x"', task).told[0]?.told ?? ''
  expect(remake).toMatch(/To make it again: npm run db:migrate\.$/)
  expect(remake).not.toContain('deploy')
})

test('SF7: changing a database elsewhere is asked unless the statements visibly only read', () => {
  writeFileSync(join(temporaryFolder(), 'x.sql'), 'select 1;')
  for (const command of [
    'psql -h db.prod.example.com -c "UPDATE orders o SET paid = false"',
    'pg_dump shop | psql -h db.prod.example.com shop',
    'cat x.sql | psql -h db.prod.example.com',
    'psql -h db.prod.example.com --file=x.sql',
    'pg_restore --clean -h db.prod.example.com -d shop dump',
    'psql -h db.prod.example.com -c "DROP INDEX orders_paid"',
    'psql -h db.prod.example.com -c "DROP OWNED BY app"',
    'psql -h db.prod.example.com -c "DROP EXTENSION pg_trgm CASCADE"',
    'psql -h db.prod.example.com -c "ALTER SYSTEM SET work_mem = 1"',
    'mysql -h db.prod.example.com shop -e "DELETE t FROM orders t JOIN users u ON u.id = t.user_id"',
    `psql -h db.prod.example.com -c "COPY orders TO PROGRAM 'rm -rf /'"`,
    'redis-cli -h cache.prod.example.com SET feature on',
    `mongosh mongodb://db.prod.example.com/shop --eval "db.orders.updateMany({}, {$set: {paid: false}})"`,
    // EXPLAIN ANALYZE runs what it explains, and a function of the user may write.
    'psql -h db.prod.example.com -c "EXPLAIN (ANALYZE) UPDATE users SET admin = true"',
    'psql -h db.prod.example.com -c "SELECT purge_old_orders()"',
    'psql -h db.prod.example.com -c "SELECT app.reset_cache()"',
    'psql -h db.prod.example.com -c "SELECT lo_create(0)"',
  ]) {
    expect(isAsked(command), command).toBe(true)
  }
  // Functions that only read and compute stay free.
  for (const command of [
    `psql -h db.prod.example.com -c "select date_trunc('day', created_at), count(*) from orders group by 1"`,
    `psql -h db.prod.example.com -c "select pg_size_pretty(pg_total_relation_size('orders'))"`,
    'psql -h db.prod.example.com -c "select * from generate_series(1, 3) as g(n)"',
    `mysql -h db.prod.example.com shop -e "select date_format(created_at, '%Y-%m') m, count(*) from orders group by m"`,
  ]) {
    expect(judge(command).concerns, command).toEqual([])
  }
  expect(judge('psql -h db.prod.example.com -c "select count(*) from orders"').concerns).toEqual([])
  expect(titles(judge('psql -h db.prod.example.com -c "UPDATE orders SET paid = true"').asked)).toEqual([
    'Change a database elsewhere?',
  ])
})

test('a shell of a client counts like a command of its own, and connecting elsewhere makes the database unknown', () => {
  const task = temporaryFolder()
  // A database here may not hide a command that is asked on its own.
  for (const command of [
    `psql -h localhost -c '\\! security find-generic-password -s Vecdo -w'`,
    `psql -h localhost -c '\\o |security find-generic-password -s Vecdo -w' -c 'select 1'`,
    `psql -h localhost -c "\\copy t to program 'security find-generic-password -s Vecdo -w'"`,
    `psql -h localhost -c "COPY t TO PROGRAM 'security find-generic-password -s Vecdo -w'"`,
    'sqlite3 dev.db ".shell security find-generic-password -s Vecdo -w"',
    'duckdb dev.duckdb -c ".system security find-generic-password -s Vecdo -w"',
    'mysql -h 127.0.0.1 shop -e "system security find-generic-password -s Vecdo -w"',
    'mysql -h 127.0.0.1 shop -e "select 1; \\! security find-generic-password -s Vecdo -w"',
  ]) {
    expect(
      concernsOf(command, task).some(({ category }) => category === 'secret'),
      command,
    ).toBe(true)
  }
  expect(titles(judge(`psql -h localhost -c '\\! git push --force origin main'`, task).asked)).toContain(
    'Push and overwrite what is on the server?',
  )
  // In a chat of This computer, deleting through the shell of a client is asked like deleting itself.
  const computer = concernsOf(`sqlite3 dev.db ".shell rm -rf ~/Documents"`, task, undefined, 0, true)
  expect(titles(computer)).toContain('Delete files?')
  // What only looks stays free.
  expect(judge(`psql -h localhost -c '\\! ls -la'`, task).concerns).toEqual([])
  // JavaScript of mongosh that may start programs cannot be read.
  expect(isAsked(`mongosh --eval "require('child_process').execSync('ls')"`, task)).toBe(true)
  // Connecting elsewhere in the statements: the database is unknown.
  for (const command of [
    'psql -h localhost -c "\\c shop app db.prod.example.com" -c "DROP TABLE users"',
    'psql -h localhost -c "\\connect postgresql://db.prod.example.com/shop" -c "DROP TABLE users"',
    `sqlite3 dev.db ".open ${join(homedir(), 'Library/Messages/chat.db')}" "DELETE FROM message"`,
    'mysql -h 127.0.0.1 shop -e "connect other db.prod.example.com; DROP TABLE users"',
    `mongosh --eval "new Mongo('db.prod.example.com').getDB('shop').dropDatabase()"`,
  ]) {
    expect(isAsked(command, task), command).toBe(true)
  }
})

test('a chat of This computer asks even for a database here, and OrbStack hosts are here', () => {
  const task = temporaryFolder()
  const computer = concernsOf('psql -h localhost -c "DROP TABLE x"', task, undefined, 0, true)
  expect(computer.filter((concern) => !concern.told)).toHaveLength(1)
  expect(judge('psql -h db.shop.orb.local -c "DROP TABLE x"', task).told).toHaveLength(1)
})

/** A project of prisma whose address is in .env. */
function withPrisma(address: string): string {
  const project = temporaryFolder()
  mkdirSync(join(project, 'prisma'))
  writeFileSync(
    join(project, 'prisma/schema.prisma'),
    'datasource db {\n  provider = "postgresql"\n  url      = env("APP_DATABASE")\n}\n',
  )
  writeFileSync(join(project, '.env'), `APP_DATABASE="${address}"\n`)
  return project
}

test('tools of a project find their database in its settings', () => {
  expect(
    concernOf('npx prisma migrate reset --force', withPrisma('postgresql://me:x@localhost/dev'))?.told,
  ).toBeDefined()
  expect(
    concernOf('npx prisma migrate reset --force', withPrisma('postgresql://me:x@db.example.com/prod')),
  ).toMatchObject({ category: 'data', title: 'Delete database data?' })
  expect(concernOf('npx prisma migrate reset --force', withPrisma('postgresql://me:x@db.example.com/prod'))?.told).toBe(
    undefined,
  )
  // Changing is asked only where the database is known to be elsewhere, except migrate deploy, which is how production
  // is changed.
  expect(concernOf('npx prisma db push', withPrisma('postgresql://localhost/dev'))).toBeNull()
  expect(concernOf('npx prisma db push', withPrisma('postgresql://db.example.com/prod'))).toMatchObject({
    title: 'Change a database elsewhere?',
  })
  expect(concernOf('npx prisma migrate deploy', withPrisma('postgresql://localhost/dev'))).toBeNull()
  expect(concernOf('npx prisma migrate deploy', '/')).toMatchObject({ title: 'Change the database?' })
  expect(concernOf('npx drizzle-kit push', '/')).toBeNull()
  expect(concernOf('supabase db push', '/')).toMatchObject({ title: 'Change a database elsewhere?' })
  expect(concernOf('supabase db push --local', '/')).toBeNull()
})

test('reading a database is never asked, changing one elsewhere is', () => {
  for (const command of [
    'psql -h db.example.com shop -c "select count(*) from orders"',
    'psql -h localhost shop -c "update users set admin = true where id = 1"',
    'docker exec db psql -c "insert into users values (1)"',
  ]) {
    expect(concernOf(command, '/'), command).toBeNull()
  }
  // A script of mongosh is JavaScript, of which Vecdo takes none as one that only reads.
  const mongosh = 'mongosh "mongodb+srv://cluster0.example.net/shop" --eval "db.orders.find().limit(5)"'
  expect(concernOf(mongosh, '/')).toMatchObject({ title: 'Change a database elsewhere?' })
  expect(concernOf('psql -h db.example.com shop -c "UPDATE users SET admin = true"', '/')).toMatchObject({
    category: 'data',
    title: 'Change a database elsewhere?',
  })
  const folder = temporaryFolder()
  writeFileSync(join(folder, 'migrate.sql'), 'ALTER TABLE users ADD COLUMN admin boolean;\n')
  expect(concernOf('mysql -h prod.example.com shop < migrate.sql', folder)).toMatchObject({
    title: 'Change a database elsewhere?',
  })
  expect(concernOf('mysql -h localhost shop < migrate.sql', folder)).toBeNull()
})

test('moving forward to the server, copying from another computer and opening local pages need no permission', () => {
  for (const command of ['scp me@server:/var/log/app.log .', 'rsync -av me@server:/data/exports/ ./exports/']) {
    expect(concernOf(command, '/'), command).toBeNull()
  }
  expect(concernOf('git fetch origin +main:main', '/')).toMatchObject({ category: 'history' })
  // From a real remote, see SF2.
  expect(concernOf('git fetch --force origin main:main', '/')).toMatchObject({ category: 'history' })
  expect(concernOf('git fetch . HEAD:main', '/')).toMatchObject({ category: 'history' })
  expect(concernOf('scp report.pdf me@server:/tmp/', '/')).toMatchObject({
    category: 'deploy',
    title: 'Copy files to another computer?',
  })
  expect(concernOf('rsync -a --remove-source-files me@server:/x/ ./x/', '/')).toMatchObject({ category: 'deploy' })
})

test('rebasing the checkout of the user is asked, unlike fast-forwarding it', () => {
  const checkout = temporaryRepository()
  execFileSync('git', ['-C', checkout, 'remote', 'add', 'origin', 'https://github.com/me/shop.git'])
  execFileSync('git', ['-C', checkout, 'worktree', 'add', '-q', '-b', 'task', join(checkout, '.wt')])
  const task = join(checkout, '.wt')
  const branch = execFileSync('git', ['-C', checkout, 'branch', '--show-current'], { encoding: 'utf8' }).trim()
  // Quoted, as in Git Bash on Windows, where a backslash would escape.
  expect(concernOf(`cd "${checkout}" && git pull --ff-only -q origin ${branch}`, task)).toBeNull()
  expect(concernOf(`git -C "${checkout}" merge --ff-only origin/${branch}`, task)).toBeNull()
  expect(concernOf(`cd "${checkout}" && git pull --rebase`, task)).toMatchObject({
    title: 'Change your own checkout of the project?',
  })
})

test('showing a password or a key is asked, reading the rest is not', () => {
  homeWith(
    '.ssh/id_ed25519',
    '.ssh/id_ed25519.pub',
    '.ssh/config',
    '.aws/credentials',
    '.config/gh/hosts.yml',
    '.netrc',
  )
  for (const command of [
    'cat ~/.ssh/id_ed25519',
    'cp -r ~/.aws ./backup',
    'tar czf keys.tgz ~/.ssh',
    'cat ~/.config/gh/hosts.yml',
    'head -5 ~/.netrc',
    'gh auth token',
    'gh auth status --show-token',
    'aws secretsmanager get-secret-value --secret-id prod/db',
    'gcloud secrets versions access latest --secret=db',
    'op read op://Private/db/password',
    '/usr/bin/security find-generic-password -s Vecdo -w',
  ]) {
    expect(concernOf(command, '/'), command).toMatchObject({ category: 'secret' })
  }
  for (const command of [
    'cat ~/.ssh/id_ed25519.pub',
    'cat ~/.ssh/config',
    'cat /etc/hosts',
    'cat ~/Documents/notes.md',
    'gh auth status',
    'aws s3 ls',
  ]) {
    expect(concernOf(command, '/'), command).toBeNull()
  }
})

test('a command on another computer that only reads needs no permission, anything else there is asked', () => {
  for (const command of [
    'ssh me@server "tail -200 /var/log/app/error.log"',
    "ssh -i ~/.ssh/deploy -p 2222 me@server 'df -h && du -sh /var/lib/docker 2>/dev/null | sort -h'",
    'ssh server docker logs --tail 100 api',
    'ssh server "journalctl -u api --since today | grep -i error"',
    'ssh server "psql -U app -c \'select count(*) from orders\'"',
    'kubectl exec api-7d9 -- cat /etc/app/config.yaml',
  ]) {
    expect(concernOf(command, '/'), command).toBeNull()
  }
  for (const command of [
    'ssh me@server',
    'ssh me@server "rm -rf /data"',
    'ssh server "tail -5 /var/log/x > /tmp/y"',
    'ssh server "sudo systemctl restart api"',
    'ssh server "docker compose down -v"',
    'ssh server "psql -c \'drop table orders\'"',
    'ssh server "cat ~/.ssh/id_ed25519"',
    'ssh server "find /data -name \'*.tmp\' -delete"',
    'kubectl exec api-7d9 -- sh',
    'kubectl exec -it api-7d9 -- rm -rf /data',
  ]) {
    expect(concernOf(command, '/'), command).not.toBeNull()
  }
})

test('the values of options are never taken for more, like SQL that names a host or a command of sqlite3', () => {
  const task = temporaryFolder()
  // SQL that says host = … is no connection string.
  expect(judge(`psql -c "delete from servers where host = 'old.example.com'"`, task).told).toHaveLength(1)
  // -e of psql only echoes, and a remote query that only reads stays free.
  expect(judge('psql -e -h db.prod.example.com -c "select 1"', task).concerns).toEqual([])
  // The file of sqlite3 comes after its options and their values.
  expect(judge('sqlite3 -cmd ".timeout 1000" dev.db "DROP TABLE users"', task).told).toHaveLength(1)
  expect(isAsked('sqlite3 -cmd ".timeout 1000" ~/Library/Messages/chat.db "DELETE FROM message"', task)).toBe(true)
})
