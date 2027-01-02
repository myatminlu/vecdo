import { afterAll, expect } from 'vitest'

// An engine that a test starts as its own process leaves the keys of ssh alone that whoever runs the tests has
// (ssh-keys.ts).
process.env.VECDO_SSH_AGENT = 'off'

// A command that a test runs in the guard of macOS gets a temporary folder of its own in that of the system, one for
// each set of open folders (`ownTemporary`). Those that the tests of a file made go again afterwards, never one that was
// there before.
afterAll(async () => {
  if (!expect.getState().testPath?.replaceAll('\\', '/').includes('/apps/engine/')) return
  const { removeTemporariesMade } = await import('../src/guard.ts')
  removeTemporariesMade()
})
