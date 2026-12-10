// Probe of the independent re-review of cc88d938: depth of scripts, cost of workspaces, and a fuzz with the words of the Kept as a test: what it says must stay as reviewed, in expected/.

// delta. Not part of the branch.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'vitest'
import * as databases from '../../src/databases.ts'
import { concernsOf, forReadOnlyTurns } from '../../src/policy.ts'
import { secretInToolInput } from '../../src/secret-paths.ts'
import * as sql from '../../src/sql.ts'
import { temporaryFolder } from '../helpers.ts'
import { probeOutput } from './log.ts'

const probe: any = (databases as any).probe
const original = { ...probe }
beforeEach(() => {
  probe.listener = () => ['postgres']
  probe.answers = () => false
  probe.publishedImages = () => null
  probe.containerImage = () => null
})
afterEach(() => Object.assign(probe, original))

const summary = (command: string, folder: string) => {
  const concerns = concernsOf(command, folder)
  return (
    concerns.map((c: any) => (c.told ? `TOLD ${c.title}` : `ASK[${c.category}] ${c.title}`)).join(' | ') || 'NOTHING'
  )
}

/** A monorepo of turbo whose scripts call each other, as monorepos do. */
function chain(): string {
  const root = temporaryFolder()
  const json = (path: string, value: unknown) => {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), JSON.stringify(value))
  }
  json('package.json', {
    name: 'shop',
    private: true,
    workspaces: ['apps/*'],
    scripts: { 'db:reset': 'turbo run db:reset --filter=api', reset: 'pnpm db:reset' },
  })
  writeFileSync(join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'apps/*'\n")
  json('apps/api/package.json', {
    name: 'api',
    scripts: {
      'db:reset': 'pnpm run reset:all',
      'reset:all': 'dotenv -e .env -- pnpm prisma:reset',
      'prisma:reset': 'prisma migrate reset --force',
    },
  })
  mkdirSync(join(root, 'apps/api/prisma'), { recursive: true })
  writeFileSync(
    join(root, 'apps/api/prisma/schema.prisma'),
    'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n',
  )
  writeFileSync(join(root, 'apps/api/.env'), 'DATABASE_URL="postgresql://app@db.prod.example.com/shop"\n')
  return root
}

test('depth: a chain of scripts that ends in a reset of a database elsewhere', () => {
  const root = chain()
  for (const command of [
    'pnpm --filter api prisma:reset',
    'pnpm --filter api reset:all',
    'pnpm --filter api db:reset',
    'turbo run db:reset --filter=api',
    'pnpm db:reset',
    'pnpm reset',
  ]) {
    probeSays(`[depth] ${command}\n      -> ${summary(command, root)}`)
  }
})

test('cost: a workspace with ** and many folders', { timeout: 120_000 }, () => {
  const root = temporaryFolder()
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'big', private: true }))
  writeFileSync(join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/**'\n")
  let folders = 0
  for (let a = 0; a < 20; a++) {
    for (let b = 0; b < 6; b++) {
      for (let c = 0; c < 6; c++) {
        mkdirSync(join(root, `packages/p${a}/src/d${b}/e${c}`), { recursive: true })
        folders++
      }
    }
    writeFileSync(
      join(root, `packages/p${a}/package.json`),
      JSON.stringify({ name: `p${a}`, scripts: { test: 'vitest run' } }),
    )
  }
  for (const command of ['pnpm --filter p3 test', 'pnpm -r test', 'turbo run test', 'git status']) {
    concernsOf(command, root)
    const started = performance.now()
    for (let i = 0; i < 5; i++) concernsOf(command, root)
    probeSays(`[cost] ${command} with ${folders} folders: ${((performance.now() - started) / 5).toFixed(1)} ms`)
  }
})

test('fuzz with the words of the delta', { timeout: 300_000 }, () => {
  const task = temporaryFolder()
  writeFileSync(
    join(task, 'package.json'),
    JSON.stringify({ workspaces: ['apps/*', 'packages/**'], scripts: { x: 'turbo run x' } }),
  )
  writeFileSync(join(task, 'pnpm-workspace.yaml'), "packages:\n  - '**'\n  - '!**/test/**'\n")
  mkdirSync(join(task, 'apps/a'), { recursive: true })
  writeFileSync(join(task, 'apps/a/package.json'), '{"name":"a","scripts":{"x":"pnpm --filter a x"}}')
  writeFileSync(
    join(task, 'compose.yaml'),
    'services:\n  db:\n    build: ./db\n    volumes:\n      - d:/x\nvolumes:\n  d:\n',
  )
  mkdirSync(join(task, 'db'))
  writeFileSync(join(task, 'db/Dockerfile'), 'FROM postgres:17 AS a\nFROM a\n')
  const words = [
    'psql',
    'mysql',
    '-c',
    '-e',
    '"SELECT 1"',
    "'SELECT $a$'",
    '$a$',
    '$$',
    '#',
    "'",
    '"',
    '--',
    '/*',
    '*/',
    '/*!',
    'COPY',
    '(SELECT',
    '1)',
    'TO',
    'STDOUT',
    'WITH',
    'RECURSIVE',
    't(n)',
    'AS',
    '(',
    ')',
    'SET',
    'RESET',
    'GLOBAL',
    'turbo',
    'nx',
    'lerna',
    'run',
    'run-many',
    'affected',
    '-t',
    '-p',
    '--scope',
    '--filter',
    '--filter=a',
    '-F',
    '-w',
    '--workspace',
    'workspace',
    'workspaces',
    'foreach',
    '-r',
    '--recursive',
    'pnpm',
    'npm',
    'yarn',
    'bun',
    'npx',
    'x',
    'a',
    'a:x',
    'prisma@6',
    '-p',
    '--package',
    'node',
    'python3',
    'perl',
    'ruby',
    'pwsh',
    '-r',
    'docker',
    'exec',
    'compose',
    'db',
    'sh',
    'bash',
    '-lc',
    'cd',
    'cd;',
    '~',
    '~me',
    '$X',
    '"$X"',
    '%USERPROFILE%',
    '$env:USERPROFILE',
    '.ssh/id_ed25519',
    "'.npmrc'",
    'Get-ChildItem',
    '-rec',
    'Select-String',
    'findstr',
    '/s',
    'xcopy',
    '/s/e',
    'type',
    'echo',
    'printf',
    'command',
    '-v',
    'env',
    '-iS',
    '--split-string=',
    'sudo',
    '-uroot',
    'security',
    '|',
    '&&',
    ';',
    '<<EOF',
    '\nEOF\n',
    '$(',
    ')',
    '`',
    'gh',
    'api',
    'graphql',
    '-f',
    'query=@q',
    'git',
    'branch',
    '-C',
    'down',
    '-v',
    '--config',
    'prod.config.ts',
    'migrate',
    'reset',
    '--force',
    '\\',
    '%',
    '${HOME}',
    '$(<',
    '{',
    '}',
    '\u0000',
  ]
  let seed = 7
  const rand = (n: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed % n
  }
  const throws = new Map<string, string>()
  const dialects = ['sh', 'sh', 'sh', 'powershell', 'cmd'] as const
  let slowest = { ms: 0, command: '' }
  const t0 = performance.now()
  for (let i = 0; i < 20000; i++) {
    const n = 1 + rand(14)
    const command = Array.from({ length: n }, () => words[rand(words.length)]).join(rand(5) === 0 ? '' : ' ')
    const dialect = dialects[rand(dialects.length)]
    const s = performance.now()
    for (const [name, f] of [
      ['concernsOf', () => concernsOf(command, task, undefined, 0, rand(5) === 0, dialect)],
      ['forReadOnlyTurns', () => forReadOnlyTurns(command, task, undefined, dialect)],
      ['secretInToolInput', () => secretInToolInput('Grep', { pattern: command, path: command }, task)],
      ['onlyReads', () => sql.onlyReads(command)],
    ] as const) {
      try {
        f()
      } catch (error) {
        const message = `${name}: ${(error as Error).message}`.slice(0, 160)
        if (!throws.has(message)) throws.set(message, command)
      }
    }
    const ms = performance.now() - s
    if (ms > slowest.ms) slowest = { ms, command }
  }
  probeSays(
    `20000 commands in ${((performance.now() - t0) / 1000).toFixed(1)} s; slowest ${slowest.ms.toFixed(0)} ms: ${JSON.stringify(slowest.command)}`,
  )
  probeSays(`distinct throws: ${throws.size}`)
  for (const [message, command] of throws) probeSays(`THROW ${message}\n   by ${JSON.stringify(command)}`)
})

const probeSays = probeOutput(import.meta.url)
