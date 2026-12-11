import { spawnSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, onTestFinished, test } from 'vitest'
import { macGuard } from '../src/guard.ts'

// Temporary folders are always writable, so the folder of the test is somewhere else.
const base = fileURLToPath(new URL('../node_modules', import.meta.url))

test.runIf(process.platform === 'darwin')('nothing in the guard asks the system to open something with an app', () => {
  const folder = realpathSync(mkdtempSync(join(base, '.guard-outside-')))
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
  writeFileSync(join(folder, 'note.txt'), 'a note')
  const guarded = (...command: string[]) => {
    const [file = '', ...args] = macGuard(command, [folder])
    return spawnSync(file, args, { cwd: folder, encoding: 'utf8' })
  }

  // The guard itself starts, and a program that a command starts itself runs in it as before.
  expect(guarded('/bin/sh', '-c', '/bin/echo started > made.txt && /bin/cat made.txt').stdout).toBe('started\n')
  // `open` asks the system, which would start the app outside the guard: the system refuses the asking. Hidden and
  // in the background, so that nothing would come up on a screen where the rule is missing.
  const opened = guarded('/usr/bin/open', '-g', '-j', join(folder, 'note.txt'))
  expect(opened.status).not.toBe(0)
  expect(opened.stderr).toMatch(/LSOpenURLs\w*\(\) failed with error -54\b/)
})

test.runIf(process.platform === 'darwin')('the guard refuses events to apps and jobs of launchd too', () => {
  // Only the rule is looked at: sending an event to see it refused could make the system ask the user about it.
  const profile = macGuard(['/usr/bin/true'], [])[2] ?? ''
  const rules = profile.split('\n')
  for (const rule of ['(deny lsopen)', '(deny appleevent-send)', '(deny job-creation)']) expect(rules).toContain(rule)
  // After "(allow default)", so that they win against it.
  expect(rules.indexOf('(deny lsopen)')).toBeGreaterThan(rules.indexOf('(allow default)'))
})
