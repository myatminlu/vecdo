// Probe of the independent re-review of cc88d938: built-in commands of pnpm and npm in a workspace whose packages have a Kept as a test: what it says must stay as reviewed, in expected/.

// script of the same name. Not part of the branch.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'vitest'
import * as databases from '../../src/databases.ts'
import { concernsOf, forReadOnlyTurns } from '../../src/policy.ts'
import { temporaryFolder } from '../helpers.ts'
import { probeOutput } from './log.ts'

const probe: any = (databases as any).probe
test('built-in commands with a script of the same name', () => {
  probe.listener = () => ['postgres']
  probe.answers = () => false
  probe.publishedImages = () => null
  probe.containerImage = () => null
  for (const scripts of [
    {},
    { publish: 'echo published', deploy: 'echo deployed', version: 'echo v', unpublish: 'echo u' },
  ]) {
    const root = temporaryFolder()
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ name: 'shop', private: true, workspaces: ['packages/*'] }),
    )
    writeFileSync(join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n")
    mkdirSync(join(root, 'packages/ui'), { recursive: true })
    writeFileSync(
      join(root, 'packages/ui/package.json'),
      JSON.stringify({ name: '@shop/ui', version: '1.0.0', scripts }),
    )
    for (const command of [
      'pnpm publish',
      'pnpm -r publish',
      'pnpm --filter @shop/ui publish',
      'pnpm --filter @shop/ui publish --no-git-checks',
      'npm publish -w @shop/ui',
      'npm publish --workspaces',
      'yarn workspace @shop/ui npm publish',
      'pnpm -r exec npm publish',
      'pnpm --filter @shop/ui deploy ../out',
      'npm unpublish -w @shop/ui @shop/ui@1.0.0',
      'npm deprecate -w @shop/ui "@shop/ui@1" "old"',
    ]) {
      const concerns = concernsOf(command, root)
      const text =
        concerns.map((c: any) => (c.told ? `TOLD ${c.title}` : `ASK[${c.category}] ${c.title}`)).join(' | ') ||
        'NOTHING'
      probeSays(
        `[builtin ${Object.keys(scripts).length ? 'with scripts' : 'no scripts'}] ${command}\n      -> ${text}  || reviewer: ${forReadOnlyTurns(command, root) ? 'ALLOWED' : 'refused'}`,
      )
    }
  }
})

const probeSays = probeOutput(import.meta.url)
