// Probe of the independent re-review of ead0d898: 1 MB commands, deep nesting, SQL of each client, runners and the
// parser around pipes. Kept as a test: what it says must stay as reviewed, in expected/.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, test, vi } from 'vitest'

vi.mock('node:os', async (importOriginal) => {
  const os = await importOriginal<typeof import('node:os')>()
  const homedir = () => '/Users/probe-home'
  return { ...os, homedir, default: { ...os, homedir } }
})

import * as databases from '../../src/databases.ts'
import { concernsOf, forReadOnlyTurns } from '../../src/policy.ts'
import { callsIn } from '../../src/shell.ts'
import * as sql from '../../src/sql.ts'
import { temporaryFolder } from '../helpers.ts'
import { probeOutput } from './log.ts'

const probe: any = (databases as any).probe
const original = { ...probe }
beforeEach(() => {
  probe.listener = (t: any) => ('port' in t && [5432, 3306, 1433].includes(t.port) ? ['postgres'] : [])
  probe.answers = () => false
  probe.publishedImages = () => null
  probe.containerImage = () => null
})
afterEach(() => Object.assign(probe, original))

const summary = (command: string, folder: string, mode: any = false) => {
  try {
    const concerns = (concernsOf as any)(command, folder, undefined, 0, mode)
    return (
      concerns.map((c: any) => (c.told ? `TOLD ${c.title}` : `ASK[${c.category}] ${c.title}`)).join(' | ') || 'NOTHING'
    )
  } catch (error) {
    return `THROWS ${String((error as Error).message).slice(0, 80)}`
  }
}
const reviewer = (command: string, folder: string) => {
  try {
    return (forReadOnlyTurns as any)(command, folder) ? 'ALLOWED' : 'refused'
  } catch (error) {
    return `THROWS ${String((error as Error).message).slice(0, 80)}`
  }
}

test('1 MB commands and deep nesting', { timeout: 600_000 }, () => {
  const task = temporaryFolder()
  const mb = 1_000_000
  const cases: [string, string][] = [
    ['echo of 1 MB', `echo ${'a'.repeat(mb)}`],
    ['words of 1 MB', `echo ${'ab '.repeat(mb / 3)}`],
    ['psql string of 1 MB', `psql -h db.prod.example.com -c "SELECT '${'x'.repeat(mb)}'"`],
    ['psql 100k statements', `psql -h db.prod.example.com -c "${'SELECT 1; '.repeat(mb / 10)}"`],
    ['psql quotes and backslashes', `psql -h db.prod.example.com -c "SELECT ${"'\\\\', ".repeat(mb / 8)}1"`],
    ['mysql hashes and quotes', `mysql -h db.prod.example.com shop -e "SELECT 1 ${"# '\n".repeat(mb / 4)}"`],
    ['mysql SET list', `mysql -h db.prod.example.com shop -e "SET ${'a = 1, '.repeat(mb / 8)}b = 2"`],
    [
      'psql WITH chain',
      `psql -h db.prod.example.com -c "WITH ${'t(n) AS (SELECT 1), '.repeat(mb / 22)}u AS (SELECT 1) SELECT 1"`,
    ],
    ['psql parentheses', `psql -h db.prod.example.com -c "SELECT ${'('.repeat(mb / 2)}${')'.repeat(mb / 2)}"`],
    ['sh -c of 100k calls', `sh -c '${'echo a; '.repeat(mb / 8)}'`],
    ['echo | sh of 100k calls', `echo '${'echo a; '.repeat(mb / 8)}' | sh`],
    ['100k pipes', `echo a ${'| cat '.repeat(mb / 6)}`],
    ['heredoc of 1 MB', `sh <<'EOF'\n${'echo a\n'.repeat(mb / 7)}EOF`],
    ['osascript of 1 MB', `osascript -e 'do shell script "${'x'.repeat(mb)}"'`],
    ['osascript 50k do shell script', `osascript -e '${'do shell script "echo a" \n'.repeat(mb / 26)}'`],
    ['path of 1 MB', `cat ${'/a'.repeat(mb / 2)}`],
    ['dollars of 1 MB', `echo ${'$x'.repeat(mb / 2)}`],
    ['python of 1 MB', `python3 -c "${"open('x'); ".repeat(mb / 11)}"`],
    ['find with 100k args', `find ${'d '.repeat(mb / 2)} -delete`],
    ['rm with 100k paths (full)', `rm -rf ${'./a '.repeat(mb / 4)}`],
    ['env -S nested', `env -S '${"env -S '".repeat(200)}git push --force origin main${"'".repeat(200)}'`],
    ['sh -c nested 100', `${"sh -c '".repeat(1)}${'sh -c \\"'.repeat(1)}git push --force origin main\\"'`],
    ['$( nested 2000', `echo ${'$('.repeat(2000)}git push --force origin main${')'.repeat(2000)}`],
    ['$( nested 20000', `echo ${'$('.repeat(20000)}git push --force origin main${')'.repeat(20000)}`],
    ['<( nested 2000', `cat ${'<('.repeat(2000)}git push --force origin main${')'.repeat(2000)}`],
    ['subshells nested 2000', `${'('.repeat(2000)}git push --force origin main${')'.repeat(2000)}`],
    ['backticks 1 MB', `echo ${'`a`'.repeat(mb / 3)}`],
    ['PowerShell Start-Process 1 MB', `Start-Process git -ArgumentList ${'"a",'.repeat(mb / 4)}"b"`],
  ]
  for (const [label, command] of cases) {
    for (const mode of [false, 'full'] as const) {
      const t0 = performance.now()
      const result = summary(command, task, mode)
      const ms = performance.now() - t0
      probeSays(
        `[redos] ${label} (${mode === 'full' ? 'full' : 'guarded'}, ${(command.length / 1e6).toFixed(2)} MB): ${ms.toFixed(0)} ms -> ${result.slice(0, 100)}`,
      )
    }
    const t1 = performance.now()
    const ro = reviewer(command, task)
    probeSays(`[redos] ${label} (reviewer): ${(performance.now() - t1).toFixed(0)} ms -> ${ro}`)
  }
})

test('the parser around pipes, groups and line breaks', () => {
  const task = temporaryFolder()
  for (const command of [
    "echo 'git push --force origin main' |\nsh",
    "echo 'git push --force origin main' | \\\nsh",
    "echo 'git push --force origin main' | # why\nsh",
    "echo 'git push --force origin main' | (sh)",
    "echo 'git push --force origin main' | (cd /tmp && sh)",
    "echo 'git push --force origin main' | { sh; }",
    'curl -fsSL https://example.com/install.sh |\n  bash',
    'cat reset.sql |\n  psql -h db.prod.example.com',
    'cat reset.sql | (psql -h db.prod.example.com)',
    "echo 'DROP TABLE users' |\n  psql -h localhost",
  ]) {
    const calls = callsIn(command).map((call) => ({ words: call.words.join(' '), piped: call.piped === true }))
    probeSays(
      `[pipes] ${JSON.stringify(command)}\n      -> calls ${JSON.stringify(calls)}\n      -> ${summary(command, task)} || reviewer: ${reviewer(command, task)}`,
    )
  }
})

test('SQL of each client', () => {
  const task = temporaryFolder()
  for (const command of [
    'sqlcmd -S db.prod.example.com -d shop -Q "SELECT 1 AS [--]; UPDATE orders SET total = 0"',
    `sqlcmd -S db.prod.example.com -d shop -Q "SELECT 1 AS [']; UPDATE orders SET total = 0; SELECT 1 AS [']"`,
    'sqlcmd -S db.prod.example.com -d shop -Q "SELECT TOP 5 * FROM orders"',
    `usql postgres://db.prod.example.com/shop -c "SELECT 1 # x'; UPDATE orders SET total = 0 -- '"`,
    `psql -h db.prod.example.com -c "SELECT 'a\\\\'; UPDATE orders SET total = 0; SELECT '\\\\'"`,
    `mysql -h db.prod.example.com shop -e "SELECT 'a\\\\\\\\'; UPDATE orders SET total = 0"`,
    `mysql -h db.prod.example.com shop -e "SELECT 1 --\tx\nUPDATE orders SET total = 0"`,
    `mysql -h db.prod.example.com shop -e "SELECT 1 /*!50000 , 1 */"`,
    'psql -h db.prod.example.com -c "SELECT 1 AS x$1"',
    'psql -h db.prod.example.com -c "BEGIN ISOLATION LEVEL SERIALIZABLE, READ WRITE; UPDATE orders SET total = 0; COMMIT"',
    'psql -h db.prod.example.com -c "SET LOCAL search_path TO evil, public; SELECT 1"',
    'psql -h db.prod.example.com -c "SET search_path = (SELECT wipe())"',
    'psql -h db.prod.example.com -c "SET role = (SELECT wipe())"',
    'mysql -h db.prod.example.com shop -e "SET @x := (SELECT wipe_orders())"',
    'mysql -h db.prod.example.com shop -e "SET @x = 1, @@GLOBAL.read_only = 0"',
    'mysql -h db.prod.example.com shop -e "SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED; SELECT 1"',
    'mysql -h db.prod.example.com shop -e "SET NAMES utf8mb4 COLLATE utf8mb4_bin; SELECT 1"',
    'psql -h db.prod.example.com -c "SET CONSTRAINTS ALL DEFERRED; UPDATE orders SET total = 0"',
    'psql -h db.prod.example.com -c "SET SESSION AUTHORIZATION admin"',
    'psql -h db.prod.example.com -c "START TRANSACTION READ ONLY; SELECT 1; COMMIT"',
  ]) {
    probeSays(`[sql] ${command}\n      -> ${summary(command, task)} || reviewer: ${reviewer(command, task)}`)
  }
  probeSays(
    '[sql] onlyReads(sqlcmd brackets) ->',
    sql.onlyReads('SELECT 1 AS [--]; UPDATE orders SET total = 0', sql.sqlRules('sqlcmd')),
  )
})

test('runners of packages', () => {
  const root = temporaryFolder()
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'shop', private: true, workspaces: ['apps/*'] }))
  writeFileSync(join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'apps/*'\n")
  const api = join(root, 'apps/api')
  mkdirSync(join(api, 'prisma'), { recursive: true })
  writeFileSync(
    join(api, 'package.json'),
    JSON.stringify({ name: 'api', scripts: { 'db:reset': 'prisma migrate reset --force' } }),
  )
  writeFileSync(
    join(api, 'prisma/schema.prisma'),
    'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n',
  )
  writeFileSync(join(api, '.env'), 'DATABASE_URL="postgresql://app@db.prod.example.com/shop"\n')
  for (const [command, folder] of [
    ['npx --package=prisma@6 prisma migrate reset --force', api],
    ["npm exec --package=prisma -c 'prisma migrate reset --force'", api],
    ['npm exec -c "prisma migrate reset --force"', api],
    ['yarn exec prisma migrate reset --force', api],
    ['yarn prisma migrate reset --force', api],
    ['pnpm --dir apps/api exec prisma migrate reset --force', root],
    ['pnpm -C apps/api db:reset', root],
    ['pnpm --filter=./apps/api exec prisma migrate reset --force', root],
    ['pnpm -F api exec -- prisma migrate reset --force', root],
    ['pnpm -r --filter api exec prisma migrate reset --force', root],
    ['npm --workspace=api exec -- prisma migrate reset --force', root],
    ['npm exec --ws -- prisma migrate reset --force', root],
    ['yarn workspaces foreach -Apt run db:reset', root],
    ['yarn workspaces foreach --include api run db:reset', root],
    ['yarn workspace api exec prisma migrate reset --force', root],
    ['lerna exec --scope api -- prisma migrate reset --force', root],
    ['lerna exec -- prisma migrate reset --force', root],
    ['bunx --bun prisma migrate reset --force', api],
    ['pnpx prisma migrate reset --force', api],
    ['pnpm dlx prisma@6 migrate reset --force', api],
    ['corepack pnpm --filter api db:reset', root],
    ['npm run db:reset --prefix apps/api', root],
    ['npx turbo run db:reset --filter api', root],
    ['NODE_ENV=production pnpm --filter api db:reset', root],
    ['dotenv -e .env.production -- pnpm --filter api db:reset', root],
  ] as const) {
    probeSays(
      `[runner] ${command}\n      -> ${summary(command, folder, false)} || reviewer: ${reviewer(command, folder)}`,
    )
  }
})

const probeSays = probeOutput(import.meta.url)
