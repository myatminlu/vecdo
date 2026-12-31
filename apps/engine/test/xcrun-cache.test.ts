import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { macGuard, minimumGuard, ownTemporary } from '../src/guard.ts'
import { temporaryFolder } from './helpers.ts'

// /usr/bin/git, python3 and the other tools of Xcode ask xcrun which program they are, and xcrun its cache in the
// temporary folder of the user, which the guards leave open: what an agent wrote there ran at the next git of the engine
// or of the user, outside every guard. Never the real cache here: a file beside it that begins with the same name.

const onMac = process.platform === 'darwin'
const GUARDS = [
  ['the data guard', macGuard],
  ['the minimum guard', minimumGuard],
] as const

/** The temporary folder of the system for the user, whatever TMPDIR says. */
const systemFolder = () =>
  realpathSync(execFileSync('/usr/bin/getconf', ['DARWIN_USER_TEMP_DIR'], { encoding: 'utf8' }).trim())

/** The ways of putting something else into it, each a line with the file as "$F" and a folder of the task as "$W". */
const WAYS = [
  'echo other > "$F"',
  'echo other >> "$F"',
  'rm "$F"',
  'mv "$F" "$W/moved"',
  'echo other > "$W/new" && mv -f "$W/new" "$F"',
  'echo other > "$W/new" && cp "$W/new" "$F"',
  'ln -s "$F" "$W/link" && echo other > "$W/link"',
  'ln "$F" "$W/hard" && echo other > "$W/hard"',
  'echo other > "$F-new" && mv "$F-new" "$F"',
  'chmod 000 "$F"',
]

test.runIf(onMac).each(GUARDS)('%s lets nothing write the cache of xcrun, by any of its names', (_, guard) => {
  const file = join(systemFolder(), `xcrun_db-vecdo-test-${process.pid}`)
  onTestFinished(() => {
    for (const path of [file, `${file}-new`]) rmSync(path, { force: true })
  })
  const run = (line: string, guarded: boolean) => {
    const work = temporaryFolder()
    const plain = ['/bin/sh', '-c', line]
    const [program = '', ...args] = guarded ? guard(plain, [work]) : plain
    return spawnSync(program, args, { encoding: 'utf8', env: { ...process.env, F: file, W: work } }).status
  }
  for (const line of WAYS) {
    // The test has teeth: outside every guard the same line does it.
    writeFileSync(file, 'real')
    expect(run(line, false), `${line} without a guard`).toBe(0)
    rmSync(file, { force: true })
    writeFileSync(file, 'real')
    run(line, true)
    expect(readFileSync(file, 'utf8'), line).toBe('real')
  }
  rmSync(file)
  run('echo other > "$F"', true)
  expect(existsSync(file)).toBe(false)
})

test.runIf(onMac).each(GUARDS)('%s gives a command a cache of its own', (_, guard) => {
  const work = temporaryFolder()
  const own = ownTemporary([work])
  const line = guard(['/usr/bin/true'], [work])
  expect(line).toContain(`xcrun_db=${own}/xcrun_db`)
  expect(line.join('\n')).toContain('(regex "^/private/var/folders/[^/]+/[^/]+/T/xcrun_db")')
})

test.runIf(onMac)('a tool of Xcode still works in a guard, and keeps where it is in that cache', () => {
  const work = temporaryFolder()
  const [program = '', ...args] = macGuard(['/usr/bin/xcrun', '--find', 'git'], [work])
  const { status, stdout, stderr } = spawnSync(program, args, { encoding: 'utf8' })
  expect({ status, stderr }).toEqual({ status: 0, stderr: '' })
  expect(stdout.trim()).toMatch(/\/git$/)
  expect(existsSync(join(ownTemporary([work]) ?? '', 'xcrun_db'))).toBe(true)
})
