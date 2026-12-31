import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['{apps,packages}/*/test/**/*.test.ts', 'scripts/*.test.ts'],
    // The probes of the re-reviews of the freedom fixes say what they found in the paths of macOS and Linux, which
    // Windows writes otherwise; its own tests judge its commands.
    // The app for phones is installed on its own, so its tests run on their own: `vitest run --root apps/phone`.
    exclude: [
      ...[...configDefaults.exclude, 'apps/phone/**'],
      ...(process.platform === 'win32' ? ['apps/engine/test/probes/**'] : []),
    ],
    setupFiles: ['apps/engine/test/setup.ts'],
    // The Macs of GitHub are sometimes four times slower than usual, and Windows starts the many git commands of a test
    // two or three times slower than they do.
    // No test asks the internet whether it is there: those of the tries after an error bring their own answer. And a
    // turn that fails is tried again after 5 ms, then 10 ms and so on, not after 5 s.
    env: { VECDO_NET_PROBE: 'off', VECDO_RETRY_MS: '5' },
    testTimeout: process.platform === 'win32' ? 180_000 : 60_000,
    // Closing an engine after a test took up to 6.5 s on the Windows of GitHub, measured with the whole suite running:
    // up to 5.2 s until a turn that was stopped has ended, and up to 3.8 s for SQLite to close the database, which writes
    // what is in its WAL into the file and deletes it. Once that came to more than the 10 s of the hooks (#225).
    hookTimeout: process.platform === 'win32' ? 60_000 : 10_000,
  },
})
