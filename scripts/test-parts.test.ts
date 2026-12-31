import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { BaseSequencer } from 'vitest/node'
import config, { LONG } from '../vitest.config.ts'

// On the Mac and on Windows the CI runs the tests in parts, on a machine each. Nobody would miss a file that is in none
// of them, because all that runs there is green. The Ubuntu of the CI always runs this, because it has no parts.

const ROOT = join(import.meta.dirname, '..')
const { include = [], sequence } = config.test ?? {}

/** The parts that each job of the CI names, like `1/3`. */
const JOBS = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8')
  .replace(/#.*/g, '')
  .split(/^ {2}(?=[\w-]+:$)/m)
  .map((job) => job.match(/\b\d+\/\d+\b/g) ?? [])
  .filter((parts) => parts.length > 0)

/** What vitest runs of these files with `--shard`. */
async function run(files: string[], part: string): Promise<string[]> {
  const [index, count] = part.split('/').map(Number)
  const Sequencer = sequence?.sequencer ?? BaseSequencer
  const parts = new Sequencer({ config: { root: ROOT, shard: { index, count } } } as never)
  const ran = await parts.shard(files.map((file) => ({ moduleId: `${ROOT}/${file}` })) as never)
  return ran.map(({ moduleId }) => moduleId.slice(ROOT.length + 1))
}

test('each job of the CI that runs the tests in parts runs every file once', async () => {
  const known = globSync(include, { cwd: ROOT }).map((file) => file.replaceAll('\\', '/'))
  expect(known).toContain('scripts/test-parts.test.ts')
  // As many that nobody has written yet, and one on each machine that the others do not have.
  const files = [...known, ...known.map((file) => file.replace('.test.ts', '-new.test.ts'))].sort()
  expect(JOBS).not.toEqual([])
  for (const parts of JOBS) {
    const ran = await Promise.all(parts.map((part) => run([`here/${part}`, ...files], part)))
    const all = ran.flat().filter((file) => !file.startsWith('here/'))
    expect(all.sort()).toEqual(files)
  }
})

test('the files that take long are spread over the parts', async () => {
  const minutes: number[] = []
  for (const part of ['1/2', '2/2'])
    minutes.push((await run(Object.keys(LONG), part)).reduce((sum, file) => sum + (LONG[file] ?? 0), 0))
  // So it is with every such table, also after somebody changed it.
  expect(Math.max(...minutes) - Math.min(...minutes)).toBeLessThanOrEqual(Math.max(...Object.values(LONG)))
})
