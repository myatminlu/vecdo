// Probe file of the independent re-review of 6dd3907. Kept as a test: what it says must stay as reviewed, in expected/.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'vitest'
import { probe } from '../../src/databases.ts'
import { concernsOf } from '../../src/policy.ts'
import { temporaryFolder } from '../helpers.ts'
import { probeOutput } from './log.ts'

const original = { ...probe }
let saved: string | undefined
beforeEach(() => {
  probe.listener = (t) => ('socket' in t ? ['ssh'] : ['postgres']) // a socket that ssh forwards from another computer
  probe.answers = () => false
  saved = process.env.DOCKER_CONFIG
  process.env.DOCKER_CONFIG = temporaryFolder()
  delete process.env.DOCKER_HOST
  delete process.env.PGHOST
})
afterEach(() => {
  Object.assign(probe, original)
  if (saved === undefined) delete process.env.DOCKER_CONFIG
  else process.env.DOCKER_CONFIG = saved
})

test('env and socket probes', () => {
  const folder = join(temporaryFolder(), 'shop')
  mkdirSync(folder)
  writeFileSync(
    join(folder, 'compose.yaml'),
    'services:\n  db:\n    image: postgres:17\n    volumes:\n      - pgdata:/x\nvolumes:\n  pgdata:\n',
  )
  const out: string[] = []
  const run = (command: string, dialect: 'sh' | 'powershell' = 'sh') => {
    const concerns = concernsOf(command, folder, undefined, 0, false, dialect)
    out.push(
      `${command}\n   -> ${concerns.map((c) => (c.told ? `TOLD ${c.title}` : `ASK[${c.category}] ${c.title}`)).join(' | ') || 'NOTHING'}`,
    )
  }
  run('DOCKER_HOST=unix:///tmp/prod-docker.sock docker compose down -v')
  run('psql -h /tmp -p 5433 -c "DROP TABLE users"') // a socket that lsof says ssh holds: control
  run(`eval "export PGHOST=db.prod.example.com"; psql -c "DROP TABLE users"`)
  run('${env:PGHOST} = "db.prod.example.com"; psql -c "DROP TABLE users"', 'powershell')
  run('Set-Item -LiteralPath env:PGHOST -Value db.prod.example.com; psql -c "DROP TABLE users"', 'powershell')
  probeSays(out.join('\n'))
})

const probeSays = probeOutput(import.meta.url)
