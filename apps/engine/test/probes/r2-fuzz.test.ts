// A probe of the independent re-reviews of the freedom fixes. Kept as a test: what it says must stay as reviewed, in expected/.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'vitest'
import * as databases from '../../src/databases.ts'
import { concernsOf, forReadOnlyTurns } from '../../src/policy.ts'
import { secretInToolInput } from '../../src/secret-paths.ts'
import { temporaryRepository } from '../helpers.ts'
import { probeOutput } from './log.ts'

const probe: any = (databases as any).probe
test('fuzz for throws', { timeout: 300_000 }, () => {
  probe.listener = () => ['postgres']
  probe.answers = () => false
  probe.publishedImages = () => null
  probe.containerImage = () => null
  const task = temporaryRepository()
  writeFileSync(
    join(task, 'package.json'),
    JSON.stringify({ scripts: { db: 'prisma', x: 'sh -c "psql -c \\"DROP TABLE x\\""' } }),
  )
  mkdirSync(join(task, 'prisma'))
  writeFileSync(join(task, 'prisma/schema.prisma'), 'datasource db {\n url = env("DATABASE_URL")\n}\n')
  writeFileSync(join(task, 'compose.yaml'), 'services:\n  db:\n    image: postgres\n')
  const words = [
    'psql',
    'mysql',
    'mariadb',
    'pg_restore',
    'dropdb',
    'sqlite3',
    'mongosh',
    'redis-cli',
    'sqlcmd',
    'docker',
    'compose',
    'exec',
    'run',
    'down',
    '-v',
    '--volumes=true',
    'git',
    '-c',
    '-C',
    'push',
    'fetch',
    'pull',
    '--ff-only',
    'checkout',
    '-B',
    'env',
    '-S',
    '-iS',
    'sudo',
    '-u',
    '-uroot',
    'xargs',
    '-I',
    '{}',
    'sh',
    'bash',
    '-c',
    'eval',
    'cd',
    '~',
    '/var/root',
    '..',
    '-h',
    '--host',
    '--hos',
    'localhost',
    'db.prod',
    '::ffff:1.2.3.4',
    '[::1]',
    '-p',
    '5433',
    '-p5433',
    '--port=',
    '-X',
    '-Xh',
    '--',
    '-',
    '--=',
    '-e',
    '"DROP TABLE x"',
    '"SELECT 1"',
    "'select'",
    '"',
    "'",
    '$(',
    ')',
    '`',
    '|',
    '||',
    '&&',
    ';',
    '&',
    '>',
    '<',
    '<<EOF',
    '\nEOF\n',
    'file:',
    'postgresql://',
    'postgresql://a:b@h/db?host=x&host=y',
    'host=x',
    'pnpm',
    'npm',
    'yarn',
    'bun',
    'npx',
    'prisma',
    'migrate',
    'reset',
    '--force',
    '--filter',
    'rails',
    'db:drop',
    'RAILS_ENV=x',
    'DATABASE_URL=x',
    'PGHOST=x',
    'DOCKER_HOST=unix:///var/root/x',
    'DOCKER_CONFIG=/var/root',
    '--config',
    '/var/root',
    'cat',
    '~/.ssh/id_rsa',
    'grep',
    '-r',
    'rg',
    'tar',
    'czf',
    'find',
    '-exec',
    'security',
    'find-generic-password',
    'gh',
    'api',
    'graphql',
    '-f',
    'query=@x',
    'kubectl',
    'ssh',
    'make',
    'Invoke-Command',
    '-ComputerName',
    '$env:X',
    '%X%',
    '\\',
    '(',
    '{',
    '}',
    '!',
    'if',
    'then',
    'fi',
    'time',
    '-o',
    'caffeinate',
    '-t',
    'nice',
    'timeout',
    '10',
    'aws',
    'ecr',
    'get-login-password',
    '\u0000',
    '..\u0000x',
    'ext::ssh',
    'protocol.ext.allow=always',
  ]
  let seed = 42
  const rand = (n: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed % n
  }
  const throws = new Map<string, string>()
  const dialects = ['sh', 'sh', 'sh', 'powershell', 'cmd'] as const
  const t0 = performance.now()
  let slowest = { ms: 0, command: '' }
  for (let i = 0; i < 20000; i++) {
    const n = 1 + rand(12)
    const command = Array.from({ length: n }, () => words[rand(words.length)]).join(rand(4) === 0 ? '' : ' ')
    const dialect = dialects[rand(dialects.length)]
    const s = performance.now()
    for (const [name, f] of [
      ['concernsOf', () => concernsOf(command, task, undefined, 0, rand(5) === 0, dialect)],
      ['forReadOnlyTurns', () => forReadOnlyTurns(command, task, undefined, dialect)],
      ['secretInToolInput', () => secretInToolInput('Grep', { pattern: command, path: command }, task)],
    ] as const) {
      try {
        f()
      } catch (error) {
        const key = `${name}: ${(error as Error).message.slice(0, 120)}`
        if (!throws.has(key)) throws.set(key, JSON.stringify(command) + ` [${dialect}]`)
      }
    }
    const ms = performance.now() - s
    if (ms > slowest.ms) slowest = { ms, command }
  }
  probeSays(
    `20000 commands in ${((performance.now() - t0) / 1000).toFixed(1)} s; slowest ${slowest.ms.toFixed(0)} ms: ${JSON.stringify(slowest.command)}`,
  )
  probeSays(`distinct throws: ${throws.size}`)
  for (const [k, v] of throws) probeSays(`  ${k}\n     e.g. ${v}`)
})

const probeSays = probeOutput(import.meta.url)
