import type { Check } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { startsIn, weakensChecks } from '../src/weakens-checks.ts'

// What a pull request changes of what its checks run, so that a green check says nothing.

const pkg = (scripts: object, more: object = {}) => JSON.stringify({ scripts, ...more })
const MAIN: Record<string, string> = {
  '.github/workflows/ci.yml':
    'jobs:\n  a:\n    steps:\n      - run: ./ci/all.sh\n      - run: |\n          node ci/more.mjs --all\n',
  ...{
    'ci/all.sh': '1',
    'ci/more.mjs': '1',
    'ci/other.mjs': '1',
    'bin/verify': '1',
    'src/a.ts': '1',
    'src/main.ts': '1',
  },
  'package.json': pkg({ check: 'pnpm lint && scripts/check.sh', dev: 'node src/main.ts', lint: 'biome check .' }),
  ...{ 'scripts/check.sh': '1', 'biome.json': '{}', 'pnpm-lock.yaml': '1', 'src/a.test.ts': '1' },
  'apps/web/package.json': pkg({ pretest: 'NODE_ENV=test node tools/before.mjs', test: 'vitest run' }),
  ...{ 'apps/web/tools/before.mjs': '1', 'examples/one/package.json': pkg({ test: 'x' }) },
}

/** What it finds when a pull request changes these files, or takes them out with `null`. */
async function finds(changes: Record<string, string | null>, checks: Check[] = [], main = MAIN) {
  const after = Object.fromEntries(Object.entries({ ...main, ...changes }).filter(([, text]) => text !== null))
  const sides = { parted: main, head: after as Record<string, string> }
  const files = (all: Record<string, string>) => new Map(Object.entries(all))
  return weakensChecks({
    ...{ parted: files(sides.parted), head: files(sides.head), checks },
    textAt: async (path, side) => sides[side][path] ?? '',
  })
}

test('most work changes nothing of it', async () => {
  const work = { 'src/a.ts': '2', 'src/b.ts': '1', 'src/main.ts': '2', 'src/a.test.ts': '2', 'pnpm-lock.yaml': '2' }
  expect(await finds(work)).toBeNull()
  // A package that it needs, a script that nothing starts, and an example.
  const needs = JSON.stringify({ ...JSON.parse(MAIN['package.json'] ?? ''), dependencies: { zod: '4' } })
  expect(await finds({ 'package.json': needs, 'ci/other.mjs': '2', 'scripts/new.mjs': '1' })).toBeNull()
  expect(await finds({ 'examples/one/package.json': pkg({ test: 'y' }) })).toBeNull()
})

test.each<[string, Record<string, string | null>, string]>([
  ['a script that does nothing', { 'package.json': pkg({ check: 'true' }) }, 'package.json'],
  ['a script that is gone', { 'apps/web/package.json': pkg({}) }, 'apps/web/package.json'],
  [
    'one before it',
    { 'package.json': pkg({ ...JSON.parse(MAIN['package.json'] ?? '').scripts, precheck: 'x' }) },
    'package.json',
  ],
  [
    'settings of a tool in it',
    { 'package.json': pkg(JSON.parse(MAIN['package.json'] ?? '').scripts, { jest: {} }) },
    'package.json',
  ],
  ['a package.json that is gone', { 'apps/web/package.json': null }, 'apps/web/package.json'],
  ['one that nobody can read', { 'package.json': '{' }, 'package.json'],
  ['the settings of a linter', { 'biome.json': '{ "files": { "includes": [] } }' }, 'biome.json'],
  ['new settings of the tests', { 'vitest.config.ts': 'x' }, 'vitest.config.ts'],
  ['the shell of all scripts', { '.npmrc': 'script-shell=/usr/bin/true' }, '.npmrc'],
  ['another kind of project', { 'Cargo.toml': 'x' }, 'Cargo.toml'],
  ['a file that a script starts', { 'scripts/check.sh': 'exit 0' }, 'scripts/check.sh'],
  ['one that a script of a package starts', { 'apps/web/tools/before.mjs': '' }, 'apps/web/tools/before.mjs'],
  ['one that the CI starts', { 'ci/all.sh': 'exit 0' }, 'ci/all.sh'],
  ['one of several lines there', { 'ci/more.mjs': '' }, 'ci/more.mjs'],
])('%s', async (_, changes, file) => {
  expect(await finds({ ...changes, 'src/a.ts': '2' })).toBe(file)
})

test('what a check of the user starts', async () => {
  const checks = [{ name: 'verify', command: 'cd . && bin/verify --all' }]
  expect(await finds({ 'bin/verify': 'exit 0' }, checks)).toBe('bin/verify')
  expect(await finds({ 'bin/verify': 'exit 0' })).toBeNull()
})

test('a project with a Makefile alone', async () => {
  const main = { Makefile: 'test:\n\tcc\n', 'a.c': '1' }
  expect(await finds({ 'a.c': '2' }, [], main)).toBeNull()
  expect(await finds({ Makefile: 'test:\n\ttrue\n' }, [], main)).toBe('Makefile')
})

test('the programs that a command starts, and not what it is told to look at', () => {
  expect(startsIn('tsc -p tsconfig.json && node --test scripts/a.mjs src/b.ts')).toEqual(['scripts/a.mjs'])
  expect(startsIn('biome check src/a.ts; CI=1 ./b.sh | bash c.sh')).toEqual(['./b.sh', 'c.sh'])
})
