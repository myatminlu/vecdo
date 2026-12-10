// A probe of the independent re-reviews of the freedom fixes. Kept as a test: what it says must stay as reviewed, in expected/.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'vitest'
import * as databases from '../../src/databases.ts'
import { concernsOf } from '../../src/policy.ts'
import { temporaryFolder } from '../helpers.ts'
import { probeOutput } from './log.ts'

const probe: any = (databases as any).probe
test('local docker images', () => {
  probe.answers = () => false
  probe.containerImage = () => null
  const out: string[] = []
  const show = (label: string, c: string, f: string) =>
    out.push(
      `[${label}] ${c}\n   -> ${
        concernsOf(c, f)
          .map((x: any) => (x.told ? 'TOLD' : `ASK ${x.title}`))
          .join(' | ') || 'NOTHING'
      }`,
    )
  const task = temporaryFolder()
  for (const image of [
    'postgres:17',
    'bitnami/postgresql:16',
    'mcr.microsoft.com/mssql/server:2022-latest',
    'mysql/mysql-server:8.0',
    'redis/redis-stack:latest',
    'mongodb/mongodb-community-server:7.0-ubuntu2204',
    'clickhouse/clickhouse-server:24',
    'pgvector/pgvector:pg16',
  ]) {
    probe.listener = () => ['com.docker.backend']
    probe.publishedImages = () => [image]
    show(`published ${image}`, 'psql -h localhost -p 5432 -c "DROP TABLE x"', task)
  }
  for (const [name, service] of [
    ['image bitnami', '  db:\n    image: bitnami/postgresql:16\n'],
    ['build: ./db', '  db:\n    build: ./db\n'],
    ['image postgres', '  db:\n    image: postgres:17\n'],
    ['image mssql', '  db:\n    image: mcr.microsoft.com/mssql/server:2022-latest\n'],
  ]) {
    const f = join(temporaryFolder(), 'shop')
    mkdirSync(f)
    writeFileSync(join(f, 'compose.yaml'), `services:\n${service}`)
    show(`compose ${name}`, 'docker compose exec db psql -U postgres -c "DROP TABLE x"', f)
    show(`exec ${name}`, 'docker exec shop-db-1 psql -U postgres -c "DROP TABLE x"', f)
  }
  probeSays(out.join('\n'))
})

const probeSays = probeOutput(import.meta.url)
