import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['{apps,packages}/*/test/**/*.test.ts', 'scripts/*.test.ts'],
    // The Macs of GitHub are sometimes four times slower than usual, and Windows starts the many git commands of a test
    // two or three times slower than they do.
    testTimeout: process.platform === 'win32' ? 180_000 : 60_000,
  },
})
