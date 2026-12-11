import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['{apps,packages}/*/test/**/*.test.ts', 'scripts/*.test.ts'],
    // The probes of the re-reviews of the freedom fixes say what they found in the paths of macOS and Linux, which
    // Windows writes otherwise; its own tests judge its commands.
    exclude: [...configDefaults.exclude, ...(process.platform === 'win32' ? ['apps/engine/test/probes/**'] : [])],
    // The Macs of GitHub are sometimes four times slower than usual, and Windows starts the many git commands of a test
    // two or three times slower than they do.
    testTimeout: process.platform === 'win32' ? 180_000 : 60_000,
  },
})
