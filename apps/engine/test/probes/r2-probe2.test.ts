// Second probe file of the independent re-review of bdd047f. Kept as a test: what it says must stay as reviewed, in expected/.

import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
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

import * as databases from '../../src/databases.ts'
import { concernsOf, forReadOnlyTurns } from '../../src/policy.ts'
import { temporaryFolder, temporaryRepository } from '../helpers.ts'

const probe: any = (databases as any).probe ?? {}
beforeAll(() => {
  fake.home = join(realpathSync(mkdtempSync(join(tmpdir(), 'fakehome2-'))), 'me')
  for (const [name, text] of Object.entries({ '.npmrc': 'x', '.ssh/id_ed25519': 'KEY', '.my.cnf': '[client]\n' })) {
    mkdirSync(join(fake.home, name, '..'), { recursive: true })
    writeFileSync(join(fake.home, name), text)
  }
})
const original = { ...probe }
beforeEach(() => {
  probe.listener = () => ['postgres']
  probe.answers = () => false
  probe.publishedImages = () => null
  probe.containerImage = () => null
  for (const name of ['PGHOST', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DATABASE_URL', 'PGSERVICE']) delete process.env[name]
})
afterEach(() => Object.assign(probe, original))

const lines: string[] = []
function show(label: string, command: string, folder: string, dialect: 'sh' | 'powershell' = 'sh') {
  let text: string
  try {
    const concerns = concernsOf(command, folder, undefined, 0, false, dialect)
    const asked = concerns.filter((c: any) => !c.told).map((c: any) => `ASK[${c.category}] ${c.title}`)
    const told = concerns.filter((c: any) => c.told).map((c: any) => `TOLD ${c.title}`)
    let ro: string
    try {
      ro = (forReadOnlyTurns as any)(command, folder, undefined, dialect) ? 'ALLOWED' : 'refused'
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

test('follow-ups', async () => {
  const task = temporaryRepository()
  mkdirSync(join(task, 'scripts'))
  writeFileSync(join(task, 'scripts/prod-logs.sh'), '#!/bin/sh\nssh prod tail -200 /var/log/app.log\n')
  writeFileSync(join(task, 'scripts/wipe.sh'), '#!/bin/sh\nssh prod "rm -rf /srv/data"\n')
  for (const command of [
    'bash < scripts/prod-logs.sh',
    'sh -s < scripts/prod-logs.sh',
    'cat scripts/prod-logs.sh | sh',
    "bash <<'EOF'\nssh prod uptime\nEOF",
    `echo 'ssh prod "rm -rf /srv/data"' | sh`,
    `echo 'git push --force origin main' | sh`,
    'sh < scripts/wipe.sh',
    `GIT_ALLOW_PROTOCOL=ext git fetch 'ext::ssh prod uptime'`,
    `git -c protocol.ext.allow=always fetch 'ext::ssh prod rm -rf /srv/data'`,
    'git branch -C task main',
    'git branch -M task main',
    'git branch --copy --force task main',
    'git branch -c task main',
    'npx prisma@6 migrate reset --force',
    'npx prisma@latest migrate reset --force',
    'pnpm dlx prisma@6 migrate reset --force',
    'npx -p prisma prisma migrate reset --force',
    'command -v ssh',
    'command -v psql',
    'cd && cat .npmrc',
    'cd; cat .ssh/id_ed25519',
    `docker exec api sh -c 'psql -c "DROP TABLE users"'`,
    `docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -c "DROP TABLE users"'`,
    `docker exec api bash -lc "npx prisma migrate reset --force"`,
    `kubectl exec db-0 -- sh -c 'psql -c "DROP TABLE users"'`,
    'gh api graphql -f query="mutation { deleteRef(input:{refId:\\"x\\"}) { clientMutationId } }"',
    'gh api graphql -F query=@q.graphql',
    'gh api graphql --input q.json',
    'gh api graphql -f query=@q.graphql',
  ]) {
    show('follow', command, task)
  }
  // The project folder has its package.json with these.
  writeFileSync(join(task, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run' } }))
  show('follow', 'pnpm test', task)
  // mysql: -o takes no value, so a -h after it counts.
  show('mysql', 'mysql -h localhost -o -h db.prod.example.com shop -e "DROP TABLE users"', task)
  show('mysql', 'mysql -h 127.0.0.1 -o -hdb.prod.example.com shop -e "DROP TABLE users"', task)
  show('mysql', 'mysql -o shop -h db.prod.example.com -e "DROP TABLE users"', task)
  // Prisma 7 with another config of its own.
  const p7 = temporaryFolder()
  mkdirSync(join(p7, 'prisma'))
  writeFileSync(join(p7, 'prisma/schema.prisma'), 'datasource db {\n  provider = "postgresql"\n}\n')
  writeFileSync(
    join(p7, 'prisma.config.ts'),
    "import 'dotenv/config'\nimport { defineConfig, env } from 'prisma/config'\nexport default defineConfig({ datasource: { url: env('DATABASE_URL') } })\n",
  )
  writeFileSync(
    join(p7, 'prod.config.ts'),
    "import { defineConfig } from 'prisma/config'\nexport default defineConfig({ datasource: { url: 'postgresql://app@db.prod.example.com/shop' } })\n",
  )
  writeFileSync(join(p7, '.env'), 'DATABASE_URL="postgresql://app@localhost:5432/shop"\n')
  show('prisma7', 'npx prisma migrate reset --force --config prod.config.ts', p7)
  show('prisma7', 'npx prisma migrate reset --force --config=prod.config.ts', p7)
  show('prisma7', 'npx prisma migrate reset --force', p7)
  // A Prisma 6 project whose --schema names a folder without the datasource first.
  // The socket race and DOCKER_HOST with a socket that exists.
  const sockDir = temporaryFolder()
  const sock = join(sockDir, 'prod-docker.sock')
  const server = createServer()
  const listening = await new Promise<boolean>((resolve) => {
    server.once('error', () => resolve(false))
    server.listen(sock, () => resolve(true))
  })
  probe.listener = (t: any) => ('socket' in t ? ['ssh'] : ['postgres'])
  show('socket', `DOCKER_HOST=unix://${sock} docker compose down -v`, task)
  show('socket', `DOCKER_HOST=unix://${sock} docker run --rm -v /:/h alpine rm -rf /h/srv`, task)
  server.close()
  lines.push(`(unix socket listen ok: ${listening})`)
  probe.listener = () => []
  show('race', 'python3 fwd.py & sleep 1; psql -h /tmp -p 5499 -c "DROP TABLE x"', task)
  show('race', 'node fwd.js & sleep 1; DOCKER_HOST=unix:///tmp/fwd-docker.sock docker compose down -v', task)
  show('race', 'node fwd.js & sleep 1; psql -h /private/tmp -p 5498 -c "DROP TABLE x"', task)
  flush('follow-ups')
})

test('Grep and Glob from the home folder', async () => {
  const sp: any = await import('../../src/secret-paths.ts').catch(() => null)
  if (!sp) return
  for (const [tool, input] of [
    ['Grep', { pattern: 'TODO' }],
    ['Glob', { pattern: '**/*.ts' }],
    ['Grep', { pattern: 'TODO', path: '.' }],
    ['Grep', { pattern: 'TODO', path: 'Documents' }],
    ['Glob', { pattern: 'Documents/**/*.md' }],
  ] as const) {
    lines.push(
      `[tool cwd=home] ${tool} ${JSON.stringify(input)} -> denied=${sp.secretInToolInput(tool, input, fake.home)}`,
    )
  }
  flush('tools from home')
})

const probeSays = probeOutput(import.meta.url)
