// Probe of the independent re-review of cc88d938: the shell of a container keeps where Docker is. Kept as a test: what it says must stay as reviewed, in expected/.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'vitest'
import * as databases from '../../src/databases.ts'
import { concernsOf } from '../../src/policy.ts'
import { temporaryFolder } from '../helpers.ts'
import { probeOutput } from './log.ts'

const probe: any = (databases as any).probe
test('where docker is, for a shell in a container', () => {
  probe.listener = () => ['postgres']
  probe.answers = () => false
  probe.publishedImages = () => ['postgres:17']
  probe.containerImage = (name: string) => (/db/.test(name) ? 'postgres:17' : 'node:22')
  const folder = join(temporaryFolder(), 'shop')
  mkdirSync(folder)
  writeFileSync(join(folder, 'compose.yaml'), 'services:\n  db:\n    image: postgres:17\n')
  for (const command of [
    `export DOCKER_HOST=ssh://prod; docker exec db sh -c 'psql -U postgres -c "DROP TABLE users"'`,
    `env DOCKER_HOST=ssh://prod docker exec db sh -c 'psql -U postgres -c "DROP TABLE users"'`,
    `DOCKER_CONTEXT=prod docker compose exec db sh -c 'psql -U postgres -c "DROP TABLE users"'`,
    `docker exec db sh -c 'psql -U postgres -c "DROP TABLE users"'`,
  ]) {
    const concerns = concernsOf(command, folder)
    probeSays(
      `[dockerhost] ${command}\n      -> ${concerns.map((c: any) => (c.told ? `TOLD ${c.title}` : `ASK[${c.category}] ${c.title}`)).join(' | ') || 'NOTHING'}`,
    )
  }
})

const probeSays = probeOutput(import.meta.url)
