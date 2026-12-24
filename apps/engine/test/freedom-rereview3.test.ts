import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Family } from '@vecdo/protocol'
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { AntigravityAdapter } from '../src/adapters/antigravity.ts'
import { ClaudeAdapter } from '../src/adapters/claude.ts'
import { CodexAdapter, codexParser } from '../src/adapters/codex.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { probe } from '../src/databases.ts'
import { startEngine } from '../src/engine.ts'
import { type Concern, concernsOf, forReadOnlyTurns } from '../src/policy.ts'
import { Told } from '../src/runner.ts'
import { onlyReads, sqlRules } from '../src/sql.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder, textOf } from './helpers.ts'

// Every scenario of the re-review of the freedom fixes at cc88d93.

const original = { ...probe }
const variables = ['PGHOST', 'PGPORT', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DATABASE_URL', 'COMPOSE_FILE', 'PGSERVICE']
const saved: Record<string, string | undefined> = {}

beforeEach(() => {
  probe.listener = () => ['postgres']
  probe.answers = () => false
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

/** Only the database servers listen here: ports 5432 and 3306; ssh on any other, like a tunnel. */
function databasesHere(): void {
  probe.listener = (target) => ('port' in target && [5432, 3306].includes(target.port) ? ['postgres'] : ['ssh'])
}

/** A folder with these files, and their texts. */
function folderWith(files: Record<string, string>): string {
  const root = temporaryFolder()
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

/** A home folder of the test with these files, like the keys of a user. */
function homeWith(...paths: string[]): string {
  const home = folderWith(Object.fromEntries(paths.map((path) => [path, 'secret'])))
  vi.stubEnv('HOME', home)
  vi.stubEnv('USERPROFILE', home)
  onTestFinished(() => void vi.unstubAllEnvs())
  return home
}

/**
 * A monorepo of pnpm, npm and yarn whose package api resets its database with a script, by its .env: production, or
 * this computer.
 */
function monorepo(database: 'production' | 'here', more: Record<string, string> = {}): string {
  const url =
    database === 'production' ? 'postgresql://app@db.prod.example.com/shop' : 'postgresql://app@localhost:5432/shop'
  return folderWith({
    'package.json': JSON.stringify({ name: 'shop', private: true, workspaces: ['apps/*', 'packages/*'] }),
    'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n  - 'packages/*'\n",
    'apps/api/package.json': JSON.stringify({
      name: '@shop/api',
      scripts: { 'db:reset': 'prisma migrate reset --force' },
    }),
    'apps/api/prisma/schema.prisma': 'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n',
    'apps/api/.env': `DATABASE_URL="${url}"\n`,
    'apps/web/package.json': JSON.stringify({ name: '@shop/web', scripts: { build: 'vite build' } }),
    ...more,
  })
}

const concerns = (command: string, folder: string, dialect: 'sh' | 'powershell' | 'cmd' = 'sh'): Concern[] =>
  concernsOf(command, folder, undefined, 0, false, dialect)
const asked = (command: string, folder: string) => concerns(command, folder).some((concern) => !concern.told)
const level = (command: string, folder: string) => {
  const found = concerns(command, folder)
  return found.some((concern) => !concern.told) ? 'asked' : found.length > 0 ? 'told' : 'free'
}

const fake = (name: string) => [process.execPath, fileURLToPath(new URL(`fakes/${name}.mjs`, import.meta.url))]

test('1: a notice goes with the tool of its id, whatever its title, and one that Vecdo cannot pair is told at the end', () => {
  // Codex: the title is the command without its shell, which writes each ' as '"'"'.
  const quoted = `/bin/zsh -lc 'psql -h localhost -c "DELETE FROM sessions WHERE user_id = '"'"'u1'"'"'"'`
  for (const tool of ['c1', undefined]) {
    const said: string[] = []
    const told = new Told((text) => said.push(text))
    const item = { type: 'commandExecution', id: 'c1', command: quoted }
    const [started] = codexParser('/work/shop')({ method: 'item/started', params: { item } })
    told.after(quoted, ['NOTICE'], tool)
    if (started?.type === 'tool.started') told.started(started.id, started.title)
    told.finished('c1', true)
    expect(said, String(tool)).toEqual(['NOTICE'])
  }
  // Antigravity: its title says what the command does.
  const said: string[] = []
  const told = new Told((text) => said.push(text))
  told.started('t1', 'Reset the test data')
  told.after('sqlite3 app.db "DELETE FROM t"', ['NOTICE'], 't1')
  told.finished('t1', true)
  expect(said).toEqual(['NOTICE'])
  // Without an id and a title of its words, it is told at the end rather than lost.
  const later: string[] = []
  const other = new Told((text) => later.push(text))
  other.started('t2', 'Reset the test data')
  other.after('sqlite3 app.db "DELETE FROM t"', ['NOTICE'])
  other.finished('t2', true)
  expect(later).toEqual([])
  other.rest()
  expect(later).toEqual(['NOTICE'])
  // A command that failed claims nothing.
  const failed: string[] = []
  const third = new Told((text) => failed.push(text))
  third.after('sqlite3 app.db "DELETE FROM t"', ['NOTICE'], 't3')
  third.started('t3', 'Reset the test data')
  third.finished('t3', false)
  third.rest()
  expect(failed).toEqual([])
})

test('1: with every CLI, a delete of data of a database here is told, also when its title says what it does', async () => {
  const folder = temporaryFolder()
  const guard = vi.fn((command: string[]) => command)
  const engine = await startEngine(
    join(folder, 'data'),
    {
      claude: new ClaudeAdapter({
        ...{ guard, historyDir: join(folder, 'data/history'), linkDir: join(folder, 'data/links') },
        ...{ checkDir: join(folder, 'data/cli'), tmpDir: join(folder, 'data/claude-tmp'), command: fake('claude') },
      }),
      codex: new CodexAdapter({ guard, command: fake('codex') }),
      antigravity: new AntigravityAdapter({
        ...{ guard, rootDir: join(folder, 'data/antigravity'), command: fake('antigravity') },
        home: join(folder, 'gemini'),
        // As on a Mac, whose agy has its own login: on Windows its turns end at once until the user signs in through
        // Vecdo, which adapters-antigravity.test.ts tests.
        platform: 'darwin',
      }),
      echo: echoAdapter(),
    },
    { secrets: memorySecrets(), guard: (command) => command },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  // A chat for each CLI, so that none gets the words of another first.
  for (const family of ['claude', 'codex', 'antigravity'] as const satisfies readonly Family[]) {
    const { chat, workspace } = await newChat(client)
    const events = await collect(client, chat.id)
    const home = join(folder, `${family}-one`)
    mkdirSync(home)
    const accountId = await addAccount(client, family, 'one', home)
    const db = join(workspace.path, 'app.db')
    let turns = 0
    for (const line of [
      `run sqlite3 ${db} "DELETE FROM t WHERE name = 'u1'"`,
      `run sqlite3 ${db} "DELETE FROM t" — Reset the test data`,
    ]) {
      const from = events.length
      await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'any', text: line })
      await ended(events, ++turns)
      const after = events.slice(from)
      expect(textOf(after), `${family}: ${line}`).toContain('it ran')
      expect(
        after.filter(({ event }) => event.type === 'notice'),
        `${family}: ${line}`,
      ).toHaveLength(1)
    }
  }
}, 120_000)

test('2: a command of the package manager itself is judged whatever scripts of its name the packages have', () => {
  const root = monorepo('here', {
    'packages/ui/package.json': JSON.stringify({
      name: '@shop/ui',
      scripts: { publish: 'echo published', unpublish: 'echo gone' },
    }),
  })
  for (const command of [
    'pnpm -r publish',
    'pnpm --filter @shop/ui publish',
    'pnpm --filter @shop/ui publish --no-git-checks',
    'npm publish -w @shop/ui',
    'npm publish --workspaces',
    'npm unpublish -w @shop/ui @shop/ui@1.0.0',
    'yarn workspace @shop/ui npm publish',
    'yarn npm tag add @shop/ui@1.0.0 latest',
  ]) {
    const found = concerns(command, root)
    expect(
      found.filter(({ category }) => category === 'publish'),
      command,
    ).toHaveLength(1)
    expect(forReadOnlyTurns(command, root), command).toBe(false)
  }
})

test('4: a reset of a database elsewhere is asked in every form of the runners of packages', () => {
  const root = monorepo('production', {
    'apps/api/project.json': JSON.stringify({
      name: 'api',
      targets: {
        'db-reset': { executor: 'nx:run-commands', options: { command: 'prisma migrate reset --force' } },
      },
    }),
    'nx.json': '{}',
  })
  const api = join(root, 'apps/api')
  for (const [command, folder] of [
    ['pnpm --filter api exec prisma migrate reset --force', root],
    ['pnpm -r exec prisma migrate reset --force', root],
    ['npm exec -w api -- prisma migrate reset --force', root],
    ['yarn workspaces foreach -A run db:reset', root],
    ['yarn workspaces foreach --all run db:reset', root],
    ['nx run api:db-reset', root],
    ['pnpm -C apps/web --filter api db:reset', root],
    ['pnpm --dir apps/web --filter=@shop/api db:reset', root],
    ['bun run --filter api db:reset', root],
    ['bun --filter api run db:reset', root],
    ['npx -c "prisma migrate reset --force"', api],
    ['npm exec -c "prisma migrate reset --force"', api],
    ['npm exec prisma@6 -- migrate reset --force', api],
    ['npm x prisma@6 migrate reset --force', api],
    ['npx @prisma/cli migrate reset --force', api],
    ['npx dotenv -e .env -- npx prisma migrate reset --force', api],
    ['bunx --bun prisma migrate reset --force', api],
    ['pnpx prisma migrate reset --force', api],
  ] as const) {
    expect(asked(command, folder), command).toBe(true)
  }
})

test('4, S-4: env by the starts of its long options and its options of macOS, and exec -a', () => {
  const folder = temporaryFolder()
  for (const command of [
    "env --split='git push --force origin main'",
    "env --s='git push --force origin main'",
    "env --split-str 'git push --force origin main'",
    "env --sp 'git push --force origin main'",
    'env --unset=HOME git push --force origin main',
    'env --u HOME git push --force origin main',
    'env -P /usr/bin git push --force origin main',
    'exec -a name git push --force origin main',
    'stdbuf --output L git push --force origin main',
    'xargs --process-slot-var N git push --force origin main',
  ]) {
    expect(asked(command, folder), command).toBe(true)
  }
})

test('N-a: scripts that call more scripts than Vecdo reads are asked, never let through', () => {
  const root = monorepo('production', {
    'package.json': JSON.stringify({
      name: 'shop',
      private: true,
      workspaces: ['apps/*'],
      scripts: { 'db:reset': 'turbo run db:reset --filter=api' },
    }),
    'turbo.json': '{}',
    'apps/api/package.json': JSON.stringify({
      name: '@shop/api',
      scripts: {
        'db:reset': 'pnpm run reset:all',
        'reset:all': 'dotenv -e .env -- pnpm prisma:reset',
        'prisma:reset': 'prisma migrate reset --force',
      },
    }),
  })
  expect(asked('pnpm db:reset', root)).toBe(true)
  expect(asked('turbo run db:reset --filter=api', root)).toBe(true)
})

test('OA-1: a reset of a database here through a filter that found its package is told, like from its folder', () => {
  databasesHere()
  const root = monorepo('here', {
    'package.json': JSON.stringify({
      name: 'shop',
      private: true,
      workspaces: ['apps/*'],
      scripts: { 'db:reset': 'turbo run db:reset --filter=api' },
    }),
    'turbo.json': '{}',
  })
  for (const command of [
    'cd apps/api && pnpm db:reset',
    'pnpm -C apps/api db:reset',
    'pnpm --filter api db:reset',
    'pnpm --filter @shop/api db:reset',
    'npm run db:reset -w @shop/api',
    'yarn workspace @shop/api db:reset',
    'turbo run db:reset --filter=api',
    'pnpm db:reset',
    'pnpm --filter api exec prisma migrate reset --force',
  ]) {
    expect(level(command, root), command).toBe('told')
  }
  // A filter that finds no package may mean any of them: in doubt, so asked.
  expect(level('pnpm --filter nothing db:reset', root)).toBe('asked')
})

test('3: SQL is read by the rules of its client: $ in names, -- and # of MySQL, backslashes and every SET', () => {
  const changes = [
    ['psql', 'SELECT 1 AS foo$x$; UPDATE orders SET total = 0; SELECT 1 AS bar$x$'],
    ['psql', 'SELECT 1 AS a$q$, pg_terminate_backend(pid) AS b$q$ FROM pg_stat_activity'],
    ['psql', 'SELECT 1 AS foo$x$; GRANT ALL ON orders TO public; SELECT 1 AS bar$x$'],
    ['psql', "SELECT E'a\\''; UPDATE orders SET total = 0; SELECT 'b', 'c'"],
    ['mysql', 'SELECT 1 AS a$x$; UPDATE orders SET total = 0; SELECT 1 AS b$x$'],
    ['mysql', 'SELECT $x$; UPDATE orders SET total = 0; SELECT $x$'],
    ['mysql', "SELECT 1 # don't\n; UPDATE orders SET total = 0 # '"],
    ['mysql', 'SELECT 1--1; UPDATE orders SET total = 0'],
    ['mysql', "SELECT 'a\\''; UPDATE orders SET total = 0; SELECT 'b', 'c'"],
    ['mysql', 'SET autocommit = 1, GLOBAL read_only = 0'],
    ['mysql', 'SET autocommit = 1, @@GLOBAL.read_only = 0'],
    ['mysql', 'SET autocommit = 1, PERSIST read_only = 0'],
    ['mysql', 'SET NAMES utf8mb4, GLOBAL read_only = 0'],
    ['mysql', 'SET autocommit = shop.wipe_orders()'],
    ['mysql', 'SET @x = wipe_orders()'],
    ['mysql', "SET PASSWORD = 'x'"],
    ['mysql', 'SET DEFAULT ROLE ALL TO app'],
    ['mysql', 'SET GLOBAL TRANSACTION ISOLATION LEVEL READ COMMITTED'],
    ['usql', "SELECT payload #>> '{a}' FROM t; UPDATE orders SET total = 0"],
  ] as const
  for (const [client, sql] of changes) expect(onlyReads(sql, sqlRules(client)), `${client}: ${sql}`).toBe(false)
  const reads = [
    ['mysql', 'SET @x = 1; SELECT @x'],
    ['mysql', "SET @@session.sql_mode = ''"],
    ['mysql', 'SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED; SELECT 1'],
    ['mysql', "SELECT 'C:\\\\'"],
    ['mysql', 'SELECT 1 -- a note'],
    ['mysql', 'SELECT 1 # a note'],
    ['psql', "SELECT payload #>> '{user,id}' FROM events LIMIT 5"],
    ['psql', "SELECT * FROM t WHERE name ~ '^\\w+$'"],
    ['psql', 'SELECT 1 --note'],
    ['psql', 'SET search_path TO public, app; SELECT 1'],
    ['psql', "SELECT $$it's$$"],
    ['psql', "SET LOCAL statement_timeout = '5s'; SELECT 1"],
    ['sqlite3', "SELECT 'C:\\'"],
  ] as const
  for (const [client, sql] of reads) expect(onlyReads(sql, sqlRules(client)), `${client}: ${sql}`).toBe(true)
  // A client of a database elsewhere reads by its own rules.
  const folder = temporaryFolder()
  expect(
    asked(
      `psql -h db.prod.example.com -c 'SELECT 1 AS foo$x$; UPDATE orders SET total = 0; SELECT 1 AS bar$x$'`,
      folder,
    ),
  ).toBe(true)
  expect(
    asked(`mysql -h db.prod.example.com shop -e "SELECT 1 # don't\n; UPDATE orders SET total = 0 # '"`, folder),
  ).toBe(true)
  expect(asked(`mysql -h db.prod.example.com shop -e 'SET @x = 1; SELECT @x'`, folder)).toBe(false)
  expect(asked(`psql -h db.prod.example.com -c "SELECT payload #>> '{a}' FROM events"`, folder)).toBe(false)
})

test('OA-2: names that projects have of their own count only in their folders, and a secret is asked besides', () => {
  homeWith('.ssh/id_ed25519', '.vault-token', '.netrc')
  const folder = temporaryFolder()
  const secretOf = (command: string) => concerns(command, folder).some(({ category }) => category === 'secret')
  for (const command of [
    'cd "$(git rev-parse --show-toplevel)" && cat deploy/hosts.yml',
    'ansible-playbook -i $INVENTORY/hosts.yml site.yml',
    'cat $OUT/credentials.json',
    'cd "$X" && cat auth.json',
    'cd "$X" && cat cookies',
  ]) {
    expect(secretOf(command), command).toBe(false)
  }
  expect(concerns('ansible-playbook -i $INVENTORY/hosts.yml site.yml', folder).map(({ category }) => category)).toEqual(
    ['deploy'],
  )
  for (const command of [
    'cd "$X" && cat id_ed25519',
    'cat $SOMEWHERE/.ssh/id_ed25519',
    'cd "$X" && cat .netrc',
    'cat $OUT/.vault-token',
  ]) {
    expect(secretOf(command), command).toBe(true)
  }
  // Each concern on its own, so that a yes to the one is never a yes to the other.
  expect(
    concerns('ansible-playbook -i hosts --vault-password-file ~/.vault-token site.yml', folder).map(
      ({ category }) => category,
    ),
  ).toEqual(['secret', 'deploy'])
})

test("OA-3: code reads the project's own files, and those of the home folder only when it names that folder", () => {
  homeWith('.npmrc', '.ssh/id_ed25519')
  const folder = folderWith({ '.npmrc': 'registry=https://registry.npmjs.org/\n' })
  const secretOf = (command: string) => concerns(command, folder).some(({ category }) => category === 'secret')
  for (const command of [
    `node -e "console.log(require('fs').readFileSync('.npmrc', 'utf8'))"`,
    `python3 -c "print(open('.npmrc').read())"`,
    'cat .npmrc',
  ]) {
    expect(secretOf(command), command).toBe(false)
  }
  for (const command of [
    `node -e "console.log(require('fs').readFileSync(require('os').homedir() + '/.npmrc', 'utf8'))"`,
    `python3 -c "import os; print(open(os.path.expanduser('~/.npmrc')).read())"`,
    `python3 -c "from pathlib import Path; print((Path.home() / '.ssh/id_ed25519').read_text())"`,
    `ruby -e "puts File.read(File.join(Dir.home, '.npmrc'))"`,
  ]) {
    expect(secretOf(command), command).toBe(true)
  }
})

test('Smaller: a container reads its own disk, and reviewers judge pwsh -c like -Command and node -r like a file', () => {
  const folder = temporaryFolder()
  // ~ in a container is its home, whatever this computer's home holds: a file with secrets there counts by its name,
  // like over ssh.
  for (const files of [[], ['.npmrc']]) {
    homeWith(...files)
    for (const command of [
      "docker compose exec api sh -c 'cat ~/.npmrc'",
      'docker exec api cat ~/.npmrc',
      "docker exec api sh -c 'cat ~/.ssh/id_ed25519'",
    ]) {
      expect(
        concerns(command, folder).filter(({ category }) => category === 'secret'),
        `${files}: ${command}`,
      ).toHaveLength(1)
    }
    expect(
      concerns("docker compose exec api sh -c 'cat package.json'", folder).some(
        ({ category }) => category === 'secret',
      ),
    ).toBe(false)
  }
  const project = folderWith({
    'package.json': JSON.stringify({ name: 'shop', scripts: { test: 'vitest run' } }),
    'scripts/check.ts': 'console.log(1)\n',
  })
  expect(forReadOnlyTurns("pwsh -c 'pnpm test'", project)).toBe(forReadOnlyTurns("pwsh -Command 'pnpm test'", project))
  expect(forReadOnlyTurns('node -r esbuild-register scripts/check.ts', project)).toBe(
    forReadOnlyTurns('node scripts/check.ts', project),
  )
  for (const command of [
    `node -p "require('child_process').execSync('ssh prod uptime').toString()"`,
    `php -r "system('ssh prod uptime');"`,
    "pwsh -c 'ssh prod uptime'",
    "pwsh -Command 'ssh prod uptime'",
  ]) {
    expect(forReadOnlyTurns(command, project), command).toBe(false)
  }
  const root = monorepo('here')
  for (const command of ['npm exec -w api -- ssh prod uptime', 'pnpm --filter api exec ssh prod uptime']) {
    expect(forReadOnlyTurns(command, root), command).toBe(false)
  }
})
