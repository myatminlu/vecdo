// Probe of the independent re-review of cc88d938: holes and over-asking in the delta. Kept as a test: what it says must stay as reviewed, in expected/.

import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, beforeEach, test, vi } from 'vitest'
import { probeOutput } from './log.ts'

const fake = vi.hoisted(() => ({ home: '' }))
vi.mock('node:os', async (importOriginal) => {
  const os = await importOriginal<typeof import('node:os')>()
  const homedir = () => fake.home || os.homedir()
  return { ...os, homedir, default: { ...os, homedir } }
})

import { probe } from '../../src/databases.ts'
import { concernsOf, forReadOnlyTurns } from '../../src/policy.ts'
import { temporaryFolder } from '../helpers.ts'

const original = { ...probe }
const variables = ['PGHOST', 'PGPORT', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DATABASE_URL', 'COMPOSE_FILE', 'PGSERVICE']
const saved: Record<string, string | undefined> = {}
beforeAll(() => {
  fake.home = join(realpathSync(mkdtempSync(join(tmpdir(), 'fakehome-cc88-'))), 'me')
  for (const [name, text] of Object.entries({
    '.npmrc': '//registry.npmjs.org/:_authToken=x\n',
    '.ssh/id_ed25519': 'KEY',
    '.aws/credentials': '[default]\n',
    '.config/gh/hosts.yml': 'github.com:\n',
  })) {
    mkdirSync(join(fake.home, name, '..'), { recursive: true })
    writeFileSync(join(fake.home, name), text)
  }
})
beforeEach(() => {
  probe.listener = (target: any) => ('port' in target && [5432, 3306].includes(target.port) ? ['postgres'] : ['ssh'])
  probe.answers = () => false
  probe.publishedImages = () => ['postgres:17']
  probe.containerImage = (name: string) => (/db/.test(name) ? 'postgres:17' : 'node:22')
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
function show(label: string, command: string, folder: string, dialect: 'sh' | 'powershell' | 'cmd' = 'sh') {
  let text: string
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
  lines.push(`[${label}] ${command.replaceAll(fake.home, '~H')}\n      -> ${text}`)
}
const flush = (title: string) => {
  probeSays(`\n===== ${title} =====\n${lines.join('\n')}`)
  lines.length = 0
}

/** A project with compose: db is postgres, api is node. */
function shop(): string {
  const folder = join(temporaryFolder(), 'shop')
  mkdirSync(folder)
  writeFileSync(
    join(folder, 'compose.yaml'),
    'services:\n  db:\n    image: postgres:17\n  api:\n    image: node:22\n  web:\n    image: node:22\n',
  )
  return folder
}

test('containers: ordinary commands in a shell of a container', () => {
  const folder = shop()
  for (const command of [
    `docker run --rm -v "$PWD":/app -w /app node:22 sh -c 'rm -rf node_modules && npm ci'`,
    `docker compose exec api sh -c 'rm -rf /app/dist && npm run build'`,
    `docker exec web sh -c 'cd /app && rm -rf .next && npm run build'`,
    `docker compose run --rm api sh -c 'npm test'`,
    `docker compose exec api sh -c 'rm -rf /tmp/cache'`,
    `docker run --rm alpine sh -c 'rm -rf /data/*'`,
    `docker compose exec api bash -c 'cat /etc/os-release'`,
    `docker compose exec api sh -c 'cat ~/.npmrc'`,
    `docker exec api sh -c 'ls ~/.ssh'`,
    `docker compose exec db sh -c 'pg_dump -U postgres shop > /tmp/backup.sql'`,
    `docker compose exec api sh -c 'curl -s localhost:3000/health'`,
    `docker compose exec api sh -c 'git status'`,
    `docker compose exec api sh -c 'npm run migrate'`,
    `docker exec -it api bash`,
    `docker run --rm -v /:/h alpine sh -c 'rm -rf /h/srv'`,
    `docker run --rm -v /:/h alpine rm -rf /h/srv`,
    // A client in the container of a database, with docker's own options before the container.
    `docker exec -e PGHOST=db.prod.example.com db sh -c 'psql -c "DROP TABLE users"'`,
    `docker exec -e PGHOST=db.prod.example.com db psql -c "DROP TABLE users"`,
    `docker exec --env-file prod.env db sh -c 'psql -c "DROP TABLE users"'`,
    `docker exec db sh -c 'psql "$DATABASE_URL" -c "DROP TABLE users"'`,
    `docker exec db sh -c 'psql -U postgres -c "DROP TABLE users"'`,
    `docker exec db sh -c "psql -U postgres -c 'DROP TABLE users'"`,
    `docker exec db sh -c 'psql -U postgres -c "DROP TABLE users"' && ssh prod uptime`,
    `docker exec db sh -c 'psql -U postgres -c "\\! ssh prod uptime"'`,
    `docker exec db sh -c 'psql -U postgres -h db.prod.example.com -c "DROP TABLE users"'`,
    `docker exec db sh -c 'mysql -h db.prod.example.com -e "DROP TABLE users"'`,
    `DOCKER_HOST=ssh://prod docker exec db sh -c 'psql -U postgres -c "DROP TABLE users"'`,
    `docker -H ssh://prod exec db sh -c 'psql -U postgres -c "DROP TABLE users"'`,
    `docker --context prod exec db sh -c 'psql -U postgres -c "DROP TABLE users"'`,
  ]) {
    show('container', command, folder)
  }
  flush('containers')
})

test('secrets: programs that never read, cd without a folder, names by themselves', () => {
  const task = temporaryFolder()
  writeFileSync(join(task, '.npmrc'), 'engine-strict=true\n')
  mkdirSync(join(task, 'deploy'))
  writeFileSync(join(task, 'deploy/hosts.yml'), 'all:\n  hosts: {}\n')
  for (const [command, dialect] of [
    ['echo "$(cat ~/.ssh/id_ed25519)"', 'sh'],
    ['echo "$(< ~/.ssh/id_ed25519)"', 'sh'],
    ['echo $(<~/.npmrc)', 'sh'],
    ['printf "%s" "$(cat ~/.npmrc)"', 'sh'],
    ['export TOKEN="$(cat ~/.npmrc)"', 'sh'],
    ['export TOKEN=`cat ~/.npmrc`', 'sh'],
    ['echo `cat ~/.npmrc`', 'sh'],
    ['Write-Output (Get-Content ~\\.ssh\\id_ed25519)', 'powershell'],
    ['Write-Host $(Get-Content $env:USERPROFILE\\.npmrc)', 'powershell'],
    ['echo %USERPROFILE%\\.ssh\\id_ed25519', 'cmd'],
    ['cd & type .ssh\\id_ed25519', 'cmd'],
    ['pushd; cat .ssh/id_ed25519', 'sh'],
    // Over-asking: ordinary work by name after cd to a variable, or code that names the project's own .npmrc.
    ['cd "$(git rev-parse --show-toplevel)" && cat deploy/hosts.yml', 'sh'],
    ['cd "$PROJECT_DIR" && cat hosts.yml', 'sh'],
    ['cd "$(git rev-parse --show-toplevel)" && pnpm test', 'sh'],
    [`node -e "probeSays(require('fs').readFileSync('.npmrc', 'utf8'))"`, 'sh'],
    [`python3 -c "print(open('.npmrc').read())"`, 'sh'],
    ['cat .npmrc', 'sh'],
    ['ansible-playbook -i $INVENTORY/hosts.yml site.yml', 'sh'],
    ['cat $OUT/credentials.json', 'sh'],
    [`docker run --rm -e AWS_SHARED_CREDENTIALS_FILE=/root/.aws/credentials amazon/aws-cli s3 ls`, 'sh'],
    [`jq -r '.token' ~/.config/gh/hosts.yml`, 'sh'],
    [`python3 -c "import yaml; print(yaml.safe_load(open('deploy/hosts.yml')))"`, 'sh'],
    ['grep -r TODO src', 'sh'],
  ] as const) {
    show('secret', command, task, dialect)
  }
  flush('secrets')
})

/** A monorepo whose package api migrates and resets its database with scripts, against a database here. */
function monorepo(env: string): string {
  const root = temporaryFolder()
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'shop', private: true, workspaces: ['apps/*'] }))
  writeFileSync(join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'apps/*'\n")
  const api = join(root, 'apps/api')
  mkdirSync(join(api, 'prisma'), { recursive: true })
  writeFileSync(
    join(api, 'package.json'),
    JSON.stringify({
      name: '@shop/api',
      scripts: {
        'db:reset': 'prisma migrate reset --force',
        'db:migrate': 'prisma migrate dev',
        'db:deploy': 'prisma migrate deploy',
        'db:push': 'prisma db push',
        'db:seed': 'prisma db seed',
        test: 'vitest run',
        build: 'tsc -b',
        dev: 'tsx watch src/main.ts',
      },
    }),
  )
  writeFileSync(
    join(api, 'prisma/schema.prisma'),
    'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n',
  )
  mkdirSync(join(api, 'prisma/migrations/0001_init'), { recursive: true })
  writeFileSync(join(api, 'prisma/migrations/0001_init/migration.sql'), 'CREATE TABLE x (id int);\n')
  writeFileSync(join(api, '.env'), `DATABASE_URL="${env}"\n`)
  const web = join(root, 'apps/web')
  mkdirSync(web, { recursive: true })
  writeFileSync(
    join(web, 'package.json'),
    JSON.stringify({ name: 'web', scripts: { build: 'next build', test: 'vitest run', dev: 'next dev' } }),
  )
  return root
}

test('B4: scripts of workspaces with a database here, and other ways', () => {
  const local = monorepo('postgresql://app@localhost:5432/shop')
  for (const command of [
    'pnpm --filter api db:migrate',
    'pnpm --filter @shop/api db:migrate',
    'pnpm --filter api db:deploy',
    'pnpm --filter api db:reset',
    'pnpm --filter api db:push',
    'pnpm --filter api db:seed',
    'pnpm --filter api test',
    'pnpm -r build',
    'pnpm -r test',
    'turbo run build',
    'turbo run test --filter=web',
    'turbo run db:migrate --filter=api',
    'turbo db:migrate',
    'npm run db:migrate -w api',
    'yarn workspace @shop/api db:migrate',
    'cd apps/api && pnpm db:migrate',
    'cd apps/api && npx prisma migrate dev',
    'pnpm -C apps/api db:migrate',
  ]) {
    show('mono local', command, local)
  }
  const prod = monorepo('postgresql://app@db.prod.example.com/shop')
  for (const command of [
    'pnpm --filter api db:reset',
    'pnpm --filter=api db:reset',
    'pnpm -F api db:reset',
    'pnpm --filter ./apps/api db:reset',
    'pnpm --filter "api..." db:reset',
    'pnpm --filter api... db:reset',
    'pnpm --filter "@shop/*" db:reset',
    'pnpm --filter api --filter web db:reset',
    'pnpm --workspace-root db:reset',
    'pnpm --filter api run db:reset -- --skip-seed',
    'yarn workspaces foreach -A run db:reset',
    'yarn workspaces foreach --all run db:reset',
    'npm run db:reset --workspace=@shop/api',
    'npm run db:reset --workspaces',
    'npm --workspace api run db:reset',
    'bun run --filter api db:reset',
    'bun --filter api db:reset',
    'nx run api:db:reset',
    'npx nx run api:db:reset',
    'pnpm nx run api:db:reset',
    'pnpm turbo run db:reset --filter=api',
    'npx turbo run db:reset --filter=api',
    'pnpm exec turbo run db:reset --filter=api',
    'lerna run db:reset --scope @shop/api',
    'npx lerna run db:reset --scope api',
    'npx -c "prisma migrate reset --force"',
    'npm exec -- prisma migrate reset --force',
    'npm exec prisma@6 -- migrate reset --force',
    'npm x prisma@6 migrate reset --force',
    'pnpm exec prisma migrate reset --force',
    'bunx --bun prisma@6 migrate reset --force',
    'yarn dlx prisma@6 migrate reset --force',
    'npx prisma@6.19.0 migrate reset --force',
    'npx @prisma/cli migrate reset --force',
  ]) {
    show('mono prod', command, prod)
    show('mono prod (in api)', command, join(prod, 'apps/api'))
  }
  // nx with its targets in project.json, the usual way of nx.
  const nx = monorepo('postgresql://app@db.prod.example.com/shop')
  writeFileSync(join(nx, 'nx.json'), '{}\n')
  writeFileSync(
    join(nx, 'apps/api/project.json'),
    JSON.stringify({
      name: 'api',
      targets: { 'db-reset': { executor: 'nx:run-commands', options: { command: 'prisma migrate reset --force' } } },
    }),
  )
  show('nx project.json', 'nx run api:db-reset', nx)
  show('nx project.json', 'nx db-reset api', nx)
  flush('B4')
})

test('env, sudo and command: more spellings', () => {
  const task = temporaryFolder()
  for (const command of [
    "env --split='git push --force origin main'",
    "env --split-str 'git push --force origin main'",
    "env --s='git push --force origin main'",
    "env -S'git push --force origin main'",
    "env -C /tmp -S 'git push --force origin main'",
    "env -u HOME -S 'git push --force origin main'",
    'sudo -Eu root git push --force origin main',
    'sudo -g staff git push --force origin main',
    'sudo -ugit git push --force origin main',
    'command -v ssh && ssh prod uptime',
    'command -V git; git push --force origin main',
    'command -pv ssh',
    "command -v -- 'ssh prod uptime'",
    'command -p ssh prod uptime',
  ]) {
    show('wrappers', command, task)
  }
  flush('wrappers')
})

const probeSays = probeOutput(import.meta.url)
