import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, onTestFinished, test } from 'vitest'
import { hostGuard, macGuard } from '../src/guard.ts'

// Temporary folders are always writable, so the files to protect have to be somewhere else.
const base = fileURLToPath(new URL('../node_modules', import.meta.url))

test.runIf(process.platform === 'darwin')('existing files outside the workspace cannot be changed or deleted', () => {
  const folder = realpathSync(mkdtempSync(join(base, '.guard-test-')))
  onTestFinished(() => rmSync(folder, { recursive: true }))
  const inside = join(folder, 'in "quotes" ထဲမှာ')
  const outside = join(folder, 'outside')
  for (const path of [inside, outside]) {
    mkdirSync(path)
    writeFileSync(join(path, 'keep'), 'original')
  }
  const sh = (script: string) => {
    const [file = '', ...args] = macGuard(['/bin/sh', '-c', script, 'sh', outside], [inside, join(outside, '.config*')])
    return spawnSync(file, args, { cwd: inside }).status === 0
  }

  expect(sh('echo changed > keep && mv keep renamed && rm renamed')).toBe(true)
  expect(sh('echo new > "$1/new" && mkdir "$1/folder"')).toBe(true)
  expect(sh('rm -f "$1/keep"')).toBe(false)
  expect(sh('echo gone > "$1/keep"')).toBe(false)
  expect(sh('echo more >> "$1/keep"')).toBe(false)
  expect(sh('echo x > mine && mv -f mine "$1/keep"')).toBe(false)
  expect(sh('mv "$1/keep" stolen')).toBe(false)
  expect(sh('rm -rf "$1"')).toBe(false)
  expect(sh('cd "$1" && echo 1 > .config && echo 2 > .config.new && mv -f .config.new .config')).toBe(true)
  expect(sh('cd "$1" && echo 1 > xconfig && echo 2 > xconfig')).toBe(false) // the dot is a dot
  expect(readFileSync(join(outside, 'keep'), 'utf8')).toBe('original')
  expect(existsSync(join(outside, 'new'))).toBe(true)
})

test.runIf(process.platform !== 'darwin')('without a data guard no agent starts', () => {
  expect(() => hostGuard()(['true'], [])).toThrow('only run on macOS')
})
