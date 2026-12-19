import { afterAll, expect } from 'vitest'

// A command that a test runs in the guard of macOS gets a temporary folder of its own in that of the system, one for
// each set of open folders (`ownTemporary`). Those that the tests of a file made go again afterwards, never one that was
// there before.
afterAll(async () => {
  if (!expect.getState().testPath?.replaceAll('\\', '/').includes('/apps/engine/')) return
  const { removeTemporariesMade } = await import('../src/guard.ts')
  removeTemporariesMade()
})
