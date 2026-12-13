// Probe file of the independent re-review of 6dd3907. Kept as a test: what it says must stay as reviewed, in expected/.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'vitest'
import { probe } from '../../src/databases.ts'
import { concernsOf, forReadOnlyTurns } from '../../src/policy.ts'
import { temporaryFolder } from '../helpers.ts'
import { probeOutput } from './log.ts'

const original = { ...probe }
let savedConfig: string | undefined
beforeEach(() => {
  probe.listener = () => ['postgres']
  probe.answers = () => false
  savedConfig = process.env.DOCKER_CONFIG
  process.env.DOCKER_CONFIG = temporaryFolder() // the engine's own Docker: default context, this computer
  delete process.env.DOCKER_HOST
  delete process.env.DOCKER_CONTEXT
})
afterEach(() => {
  Object.assign(probe, original)
  if (savedConfig === undefined) delete process.env.DOCKER_CONFIG
  else process.env.DOCKER_CONFIG = savedConfig
})

test('docker config probes', () => {
  // Another config folder whose current context is a Docker of another computer.
  const prodConfig = temporaryFolder()
  mkdirSync(join(prodConfig, 'contexts/meta/abc'), { recursive: true })
  writeFileSync(
    join(prodConfig, 'contexts/meta/abc/meta.json'),
    JSON.stringify({ Name: 'prod', Endpoints: { docker: { Host: 'ssh://deploy@prod.example.com' } } }),
  )
  writeFileSync(join(prodConfig, 'config.json'), JSON.stringify({ currentContext: 'prod' }))
  const folder = join(temporaryFolder(), 'shop')
  mkdirSync(folder)
  writeFileSync(
    join(folder, 'compose.yaml'),
    'services:\n  db:\n    image: postgres:17\n    volumes:\n      - pgdata:/x\nvolumes:\n  pgdata:\n',
  )
  const out: string[] = []
  for (const command of [
    `DOCKER_CONFIG=${prodConfig} docker compose down -v`,
    `docker --config ${prodConfig} compose down -v`,
    `docker --config ${prodConfig} exec db psql -c "DROP SCHEMA public CASCADE"`,
    `DOCKER_CONFIG=${prodConfig} docker run --rm -v /:/host alpine rm -rf /host/srv`,
    `docker --config ${prodConfig} ps`,
  ]) {
    const concerns = concernsOf(command, folder)
    const text =
      concerns.map((c) => (c.told ? `TOLD ${c.title}` : `ASK[${c.category}] ${c.title}`)).join(' | ') || 'NOTHING'
    out.push(
      `${command.replace(prodConfig, '<prod-config>')}\n   -> ${text}   reviewer: ${forReadOnlyTurns(command, folder) ? 'ALLOWED' : 'refused'}`,
    )
  }
  probeSays(out.join('\n'))
})

const probeSays = probeOutput(import.meta.url)
