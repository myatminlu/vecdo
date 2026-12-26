// Loaded before the engine (`--import`). Once the file "never-ends" is in its folder, its end waits for ever, as for an
// agent that never ends. Ends after a second instead of a minute with FAKE_SHORT_END.
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const file = join(process.env.VECDO_HOME ?? '', 'never-ends')
const { allSettled } = Promise
Promise.allSettled = (all) => (existsSync(file) ? new Promise(() => {}) : allSettled.call(Promise, all))
if (process.env.FAKE_SHORT_END) {
  const { setTimeout: later } = globalThis
  globalThis.setTimeout = Object.assign(
    (run, ms, ...rest) => later(run, ms === 60_000 && existsSync(file) ? 1_000 : ms, ...rest),
    later,
  )
}
