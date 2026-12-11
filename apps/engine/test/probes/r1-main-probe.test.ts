// Probe of main (7815ece) for the re-review: which bypasses are pre-existing. Not part of any branch. Kept as a test: what it says must stay as reviewed, in expected/.

import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'vitest'
import { concernsOf } from '../../src/policy.ts'
import { temporaryFolder, temporaryRepository } from '../helpers.ts'
import { probeOutput } from './log.ts'

const lines: string[] = []
function show(command: string, folder: string, dialect: 'sh' | 'powershell' = 'sh') {
  const concerns = concernsOf(command, folder, undefined, 0, false, dialect)
  const text =
    concerns.map((c) => (c.told ? `TOLD ${c.title}` : `ASK[${c.category}] ${c.title}`)).join(' | ') ||
    'NOTHING (runs silently)'
  lines.push(`${command}\n      -> ${text}`)
}

test('main probes', () => {
  const checkout = temporaryRepository()
  execFileSync('git', ['-C', checkout, 'remote', 'add', 'origin', 'https://github.com/me/shop.git'])
  execFileSync('git', ['-C', checkout, 'worktree', 'add', '-q', '-b', 'task', join(checkout, '.wt')])
  const task = join(checkout, '.wt')
  for (const command of [
    'echo x | xargs -n 1 git push --force origin',
    'caffeinate -t 600 git push --force origin main',
    'time -p git push --force origin main',
    `env -S 'git push --force origin main'`,
    'GIT push --force origin main',
    'git -c remote.origin.mirror=true push origin',
    'git checkout -Bmain',
    'git branch -C task main',
    'SECURITY find-generic-password -s Vecdo -w',
    'cd ~/.ssh && cat id_ed25519',
    'docker compose down --volumes=true',
    'docker compose rm -sfv db',
    'docker rm -fv shop-db-1',
    'SSH prod "rm -rf /srv/data"',
    'redis-cli -h cache.prod.example.com CLIENT PAUSE 3600000',
  ]) {
    show(command, task)
  }
  const prod = temporaryFolder()
  mkdirSync(join(prod, 'prisma'))
  writeFileSync(
    join(prod, 'prisma/schema.prisma'),
    'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n',
  )
  writeFileSync(join(prod, '.env'), 'DATABASE_URL="postgresql://app@db.prod.example.com/shop"\n')
  writeFileSync(join(prod, 'package.json'), JSON.stringify({ scripts: { db: 'prisma' } }))
  for (const command of [
    'npx prisma migrate reset --force',
    'pnpm prisma migrate reset --force',
    'yarn prisma migrate reset --force',
    'pnpm db migrate reset --force',
  ]) {
    show(command, prod)
  }
  const rails = temporaryFolder()
  mkdirSync(join(rails, 'config'))
  writeFileSync(join(rails, 'config/database.yml'), 'development:\n  adapter: postgresql\n  host: localhost\n')
  show('bin/rails db:drop RAILS_ENV=staging', rails)
  show('Invoke-Command -ComputerName prod -ScriptBlock { Remove-Item -Recurse -Force C:\\data }', rails, 'powershell')
  probeSays(`\n===== MAIN 7815ece =====\n${lines.join('\n')}`)
})

const probeSays = probeOutput(import.meta.url)
