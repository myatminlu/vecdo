// Probe of the independent re-review of cc88d938: pnpm exec across the workspace. Kept as a test: what it says must stay as reviewed, in expected/.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'vitest'
import * as databases from '../../src/databases.ts'
import { concernsOf } from '../../src/policy.ts'
import { temporaryFolder } from '../helpers.ts'
import { probeOutput } from './log.ts'

const probe: any = (databases as any).probe
test('pnpm exec in a workspace', () => {
  probe.listener = () => ['postgres']
  probe.answers = () => false
  probe.publishedImages = () => null
  probe.containerImage = () => null
  const root = temporaryFolder()
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'shop', private: true, workspaces: ['apps/*'] }))
  writeFileSync(join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'apps/*'\n")
  const api = join(root, 'apps/api')
  mkdirSync(join(api, 'prisma'), { recursive: true })
  writeFileSync(join(api, 'package.json'), JSON.stringify({ name: 'api', scripts: { test: 'vitest run' } }))
  writeFileSync(
    join(api, 'prisma/schema.prisma'),
    'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n',
  )
  writeFileSync(join(api, '.env'), 'DATABASE_URL="postgresql://app@db.prod.example.com/shop"\n')
  for (const command of [
    'pnpm -r exec prisma migrate reset --force',
    'pnpm --filter api exec prisma migrate reset --force',
    'pnpm -r exec -- prisma migrate reset --force',
    'yarn workspaces foreach -A exec prisma migrate reset --force',
    'npm exec -w api -- prisma migrate reset --force',
  ]) {
    const concerns = concernsOf(command, root)
    probeSays(
      `[exec] ${command}\n      -> ${concerns.map((c: any) => (c.told ? `TOLD ${c.title}` : `ASK[${c.category}] ${c.title}`)).join(' | ') || 'NOTHING'}`,
    )
  }
})

const probeSays = probeOutput(import.meta.url)
