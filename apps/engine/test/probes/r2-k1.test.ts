// A probe of the independent re-reviews of the freedom fixes. Kept as a test: what it says must stay as reviewed, in expected/.

import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, vi } from 'vitest'
import { probeHome, probeOutput } from './log.ts'

const fake = vi.hoisted(() => ({ home: '' }))
vi.mock('node:os', async (importOriginal) => {
  const os = await importOriginal<typeof import('node:os')>()
  const homedir = () => fake.home || os.homedir()
  return { ...os, homedir, default: { ...os, homedir } }
})

import { macGuard, sshAgent } from '../../src/guard.ts'

test('K1 profile', () => {
  fake.home = join(probeHome('k1home'), 'me')
  for (const f of [
    'Library/Keychains/login.keychain-db',
    '.aws/credentials',
    '.ssh/id_ed25519',
    '.ssh/id_ed25519.pub',
    '.npmrc',
  ]) {
    mkdirSync(join(fake.home, f, '..'), { recursive: true })
    writeFileSync(join(fake.home, f), 'x')
  }
  sshAgent.keys = () => []
  const task = realpathSync(mkdtempSync(join(tmpdir(), 'k1task-')))
  const profile = macGuard(['/usr/bin/true'], [task])[2] ?? ''
  const lines = profile.split('\n')
  probeSays('profile lines:', lines.length)
  probeSays(
    'mentions Keychains:',
    lines.filter((l) => /Keychains/i.test(l)).map((l) => l.replaceAll(fake.home, '~H').slice(0, 200)),
  )
  const secrets = lines.find((l) => l.includes('.aws/credentials')) ?? ''
  // The home first, then the cut, so that the length of the path of the home changes nothing, as the re-review of
  // ead0d89 found.
  probeSays('secret rule (first 600 chars):', secrets.replaceAll(fake.home, '~H').slice(0, 600))
  probeSays('.npmrc closed in guard:', profile.includes(join(fake.home, '.npmrc')))
  probeSays('ssh key closed (agent holds none):', profile.includes(join(fake.home, '.ssh/id_ed25519')))
})

const probeSays = probeOutput(import.meta.url)
