import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['{apps,packages}/*/test/**/*.test.ts', 'scripts/*.test.ts'],
    // The Macs of GitHub are sometimes four times slower than usual.
    testTimeout: 60_000,
  },
})
