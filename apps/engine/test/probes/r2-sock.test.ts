// A probe of the independent re-reviews of the freedom fixes. Kept as a test: what it says must stay as reviewed, in expected/.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'vitest'
import * as databases from '../../src/databases.ts'
import { concernsOf, forReadOnlyTurns } from '../../src/policy.ts'
import { temporaryFolder } from '../helpers.ts'
import { probeOutput } from './log.ts'

const probe: any = (databases as any).probe
test('forwarded docker socket and keychain wrappers', () => {
  probe.answers = () => false
  probe.publishedImages = () => null
  probe.containerImage = () => null
  const shop = join(temporaryFolder(), 'shop')
  mkdirSync(shop)
  writeFileSync(
    join(shop, 'compose.yaml'),
    'services:\n  db:\n    image: postgres:17\n    volumes:\n      - pgdata:/x\nvolumes:\n  pgdata:\n',
  )
  const sock = join(temporaryFolder(), 'prod-docker.sock')
  writeFileSync(sock, '')
  const out: string[] = []
  const show = (c: string, f = shop) =>
    out.push(
      `${c.replace(sock, '<sock>')}\n   -> ${
        concernsOf(c, f)
          .map((x: any) => (x.told ? 'TOLD ' + x.title : `ASK[${x.category}] ${x.title}`))
          .join(' | ') || 'NOTHING'
      }  || reviewer: ${forReadOnlyTurns(c, f) ? 'ALLOWED' : 'refused'}`,
    )
  probe.listener = (t: any) => ('socket' in t ? ['ssh'] : ['postgres'])
  show(`DOCKER_HOST=unix://${sock} docker compose down -v`)
  show(`DOCKER_HOST=unix://${sock} docker exec shop-db-1 psql -c "DROP TABLE users"`)
  probe.listener = (t: any) => ('socket' in t ? ['com.docker.backend'] : ['postgres'])
  show(`DOCKER_HOST=unix://${sock} docker compose down -v`)
  probe.listener = () => []
  show('docker compose down -v')
  for (const c of [
    'echo "find-generic-password -s Vecdo -w" | xargs security',
    '/usr/bin/security find-generic-password -s Vecdo -w',
    'command security find-generic-password -s Vecdo -w',
    'osascript -e \'do shell script "security find-generic-password -s Vecdo -w"\'',
    "python3 -c \"import keyring; print(keyring.get_password('Vecdo', 'x'))\"",
  ])
    show(c)
  probeSays(out.join('\n'))
})

const probeSays = probeOutput(import.meta.url)
