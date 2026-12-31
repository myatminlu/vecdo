import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { probe } from '../src/databases.ts'
import { fateOfLine } from '../src/full-permission.ts'
import { moreIn } from '../src/full-permission-lines.ts'
import { concernsOf } from '../src/policy.ts'
import { temporaryFolder } from './helpers.ts'
import { ASKED, RUNS } from './word-by-word-lines.ts'

// Each kind in all of the ways in which its words may be written: with other options, behind what runs it, and in quotes.

// No server of a database runs on this computer, whatever listens there.
probe.listener = () => null

let folder = ''
beforeEach(() => {
  folder = temporaryFolder()
  mkdirSync(join(folder, '.ssh'))
  writeFileSync(join(folder, '.ssh/known_hosts'), 'shop-1,203.0.113.7 ssh-ed25519 AAAA\n')
  for (const name of ['HOME', 'USERPROFILE']) vi.stubEnv(name, folder)
  onTestFinished(() => {
    vi.unstubAllEnvs()
  })
})

/** Whether a line goes by itself with full permission, in the data guard and with Full access. */
const goes = (line: string, held: boolean) => {
  const asked = concernsOf(line, [folder], folder, 0, held ? false : 'full').filter(({ told }) => !told)
  const more = moreIn(line, { folders: [folder], folder, held }, 'sh')
  return fateOfLine([...asked, ...more], held).does === 'runs'
}

for (const [kind, lines] of Object.entries(ASKED))
  test(`${kind} never goes by itself`, () => {
    expect(lines.filter((line) => goes(line, true) || goes(line, false))).toEqual([])
  })

for (const [kind, lines] of Object.entries(RUNS))
  test(`${kind} goes by itself`, () => {
    expect(lines.filter((line) => !goes(line, true))).toEqual([])
  })

test('a script with a variable in its name counts as each script of the project that it may be', () => {
  const scripts = {
    'check:lint': 'biome check',
    'check:types': 'tsc --noEmit',
    'db:seed': 'node seed.js',
    'db:clear': 'dropdb -h db.example.com shop',
  }
  writeFileSync(join(folder, 'package.json'), JSON.stringify({ scripts }))
  const names = (start: string) => [`${start}:$X`, `"${start}:$X"`, `${start}:\${X}`]
  const free = names('check').flatMap((name) => [
    `pnpm ${name}`,
    `yarn ${name} > "$LOGS/$X.log"`,
    `cd . && npm run ${name}`,
  ])
  expect(free.filter((line) => !goes(line, true))).toEqual([])
  // One of them is asked, none is called so, nobody can read them first, or the line may write others.
  const asked = [...names('db'), ...names('web'), '$X', 'c$X'].flatMap((name) => [
    ...[`pnpm ${name}`, `X=$(cat x); pnpm ${name}`, `read X < x; yarn ${name} > out.log`],
  ])
  const written = ['cat a > package.json', 'cat a > "$F"', 'cp a package.json', 'node a.js', 'pnpm pkg set a=b']
  asked.push(...written.map((before) => `${before}; pnpm check:$X`), 'X=$(cat x); pnpm check:$X')
  expect(asked.filter((line) => goes(line, true))).toEqual([])
})
