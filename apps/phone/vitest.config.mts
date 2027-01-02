import { join } from 'node:path'
import { defineConfig } from 'vitest/config'

// Only what needs no phone: the rules of the app and its words. How it looks and works on a phone, CI shows on one.
export default defineConfig({
  resolve: { alias: { '@': join(import.meta.dirname, 'src') } },
  test: { include: ['test/**/*.test.ts'], env: { TZ: 'Asia/Yangon' } },
})
