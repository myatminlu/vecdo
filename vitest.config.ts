import { hash } from 'node:crypto'
import { relative } from 'node:path'
import { configDefaults, defineConfig } from 'vitest/config'
import { BaseSequencer, type TestSpecification } from 'vitest/node'

/**
 * How many minutes each test file takes that needs three or more on a Mac of GitHub, the longest first, as measured on
 * 2026-12-30 and 31. It only makes the parts of the CI even (`partOf`): where a name is gone or a number is wrong, every
 * file still runs once, and one part takes longer than the others.
 */
export const LONG: Record<string, number> = {
  'apps/engine/test/vecdo-bot-merges.test.ts': 22,
  'apps/engine/test/left-steps.test.ts': 9,
  'apps/engine/test/managing.test.ts': 8,
  'apps/engine/test/vecdo-bot-keys.test.ts': 7,
  'apps/engine/test/vecdo-bot-brakes.test.ts': 7,
  'apps/engine/test/standing-order.test.ts': 7,
  'apps/engine/test/said-outside.test.ts': 5,
  'apps/engine/test/cards-automation.test.ts': 5,
  'apps/engine/test/vecdo-bot-learned.test.ts': 5,
  'apps/engine/test/vecdo-bot-tried.test.ts': 5,
  'apps/engine/test/vecdo-bot-aside.test.ts': 5,
  'apps/engine/test/adapters.test.ts': 5,
  'apps/engine/test/vecdo-bot-let-do.test.ts': 5,
  'apps/engine/test/vecdo-bot-adversary.test.ts': 4,
  'apps/engine/test/vecdo-bot-switch.test.ts': 4,
  'apps/engine/test/limit-reset.test.ts': 4,
  'apps/cli/test/cli.test.ts': 4,
  'apps/engine/test/adapters-conversations.test.ts': 4,
  'apps/engine/test/vecdo-bot-outside.test.ts': 3,
  'apps/engine/test/kept.test.ts': 3,
  'apps/engine/test/vecdo-bot-scripts.test.ts': 3,
  'apps/engine/test/vecdo-bot-left.test.ts': 3,
  'apps/engine/test/enough-bot.test.ts': 3,
  'apps/engine/test/enough-rounds.test.ts': 3,
  'apps/engine/test/merging.test.ts': 3,
  'apps/engine/test/task-tools.test.ts': 3,
  'apps/engine/test/full-permission-tasks.test.ts': 3,
}

/**
 * In which of `count` parts a test file runs, from 1 on: each long one in the part with the fewest minutes until then, and
 * all others by the hash of their path. Nothing but the path decides, so the machines of the CI, of which each runs one
 * part, neither leave a file out nor run it twice, whatever other files each of them sees.
 */
function partOf(path: string, count: number): number {
  const parts = Array.from({ length: count }, (_, index) => ({ part: index + 1, minutes: 0 }))
  for (const [long, minutes] of Object.entries(LONG)) {
    const least = parts.reduce((one, other) => (other.minutes < one.minutes ? other : one))
    if (long === path) return least.part
    least.minutes += minutes
  }
  return (Number.parseInt(hash('sha1', path).slice(0, 8), 16) % count) + 1
}

/**
 * The parts of `--shard`, by `partOf`. Those of vitest itself have the same number of files, however long these take: on
 * 2026-12-31 the first of the two on the Mac took 74 minutes and the second 39.
 */
export class Parts extends BaseSequencer {
  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { root, shard } = this.ctx.config
    if (!shard) return files
    const pathOf = ({ moduleId }: TestSpecification) => relative(root, moduleId).replaceAll('\\', '/')
    return files.filter((file) => partOf(pathOf(file), shard.count) === shard.index)
  }
}

export default defineConfig({
  test: {
    include: ['{apps,packages}/*/test/**/*.test.ts', 'scripts/*.test.ts'],
    // The probes of the re-reviews of the freedom fixes say what they found in the paths of macOS and Linux, which
    // Windows writes otherwise; its own tests judge its commands.
    // The app for phones is installed on its own, so its tests run on their own: `vitest run --root apps/phone`.
    exclude: [
      ...configDefaults.exclude,
      'apps/phone/**',
      ...(process.platform === 'win32' ? ['apps/engine/test/probes/**'] : []),
    ],
    sequence: { sequencer: Parts },
    setupFiles: ['apps/engine/test/setup.ts'],
    // No test asks the internet whether it is there: those of the tries after an error bring their own answer. And a
    // turn that fails is tried again after 5 ms, then 10 ms and so on, not after 5 s.
    env: { VECDO_NET_PROBE: 'off', VECDO_RETRY_MS: '5' },
    // The Macs of GitHub are sometimes four times slower than usual, and some tests take half a minute there when they are
    // not. Windows starts the many git commands of a test two or three times slower than they do.
    testTimeout: process.platform === 'win32' || process.env.CI ? 180_000 : 60_000,
    // Closing an engine after a test took up to 6.5 s on the Windows of GitHub, measured with the whole suite running:
    // up to 5.2 s until a turn that was stopped has ended, and up to 3.8 s for SQLite to close the database, which writes
    // what is in its WAL into the file and deletes it. Once that came to more than the 10 s of the hooks (#225).
    hookTimeout: process.platform === 'win32' ? 60_000 : 10_000,
  },
})
