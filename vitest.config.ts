import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['{apps,packages}/*/test/**/*.test.ts', 'scripts/*.test.ts'],
    // The Macs of GitHub are sometimes four times slower than usual, and Windows starts the many git commands of a test
    // two or three times slower than they do.
    testTimeout: process.platform === 'win32' ? 180_000 : 60_000,
    // Closing an engine after a test took up to 6.5 s on the Windows of GitHub, measured with the whole suite running:
    // up to 5.2 s until a turn that was stopped has ended, and up to 3.8 s for SQLite to close the database, which writes
    // what is in its WAL into the file and deletes it. Once that came to more than the 10 s of the hooks (#225).
    hookTimeout: process.platform === 'win32' ? 60_000 : 10_000,
  },
})
