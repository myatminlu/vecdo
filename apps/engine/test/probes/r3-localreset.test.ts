// Probe of the independent re-review of cc88d938: a reset of a database here, by the ways a monorepo runs it. Not part Kept as a test: what it says must stay as reviewed, in expected/.

// of the branch.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'vitest'
import * as databases from '../../src/databases.ts'
import { concernsOf } from '../../src/policy.ts'
import { temporaryFolder } from '../helpers.ts'
import { probeOutput } from './log.ts'

const probe: any = (databases as any).probe
test('local reset by every way', () => {
  probe.listener = (t: any) => ('port' in t && t.port === 5432 ? ['postgres'] : [])
  probe.answers = () => false
  probe.publishedImages = () => ['postgres:17']
  probe.containerImage = () => 'postgres:17'
  const root = temporaryFolder()
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({
      name: 'shop',
      private: true,
      workspaces: ['apps/*'],
      scripts: { 'db:reset': 'turbo run db:reset' },
    }),
  )
  writeFileSync(join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'apps/*'\n")
  const api = join(root, 'apps/api')
  mkdirSync(join(api, 'prisma/migrations/0001_init'), { recursive: true })
  writeFileSync(
    join(api, 'package.json'),
    JSON.stringify({ name: '@shop/api', scripts: { 'db:reset': 'prisma migrate reset --force' } }),
  )
  writeFileSync(
    join(api, 'prisma/schema.prisma'),
    'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n',
  )
  writeFileSync(join(api, 'prisma/migrations/0001_init/migration.sql'), 'CREATE TABLE x (id int);\n')
  writeFileSync(join(api, '.env'), 'DATABASE_URL="postgresql://app@localhost:5432/shop"\n')
  for (const [command, folder] of [
    ['npx prisma migrate reset --force', api],
    ['pnpm db:reset', api],
    ['cd apps/api && pnpm db:reset', root],
    ['pnpm -C apps/api db:reset', root],
    ['pnpm --filter api db:reset', root],
    ['pnpm --filter @shop/api db:reset', root],
    ['npm run db:reset -w @shop/api', root],
    ['yarn workspace @shop/api db:reset', root],
    ['turbo run db:reset --filter=api', root],
    ['pnpm db:reset', root],
  ] as const) {
    const concerns = concernsOf(command, root, folder)
    const text =
      concerns.map((c: any) => (c.told ? `TOLD ${c.title}` : `ASK[${c.category}] ${c.title}`)).join(' | ') || 'NOTHING'
    probeSays(`[local reset] (${folder === api ? 'in apps/api' : 'at root'}) ${command}\n      -> ${text}`)
  }
})

const probeSays = probeOutput(import.meta.url)
