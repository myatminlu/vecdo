import { readFileSync, writeFileSync } from 'node:fs'
import { type FileHandle, open } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { expect, onTestFinished, test } from 'vitest'
import { runTool } from '../src/database-servers.ts'
import { temporaryFolder } from './helpers.ts'

// The copy of a database is what a program of its server prints, like pg_dump, one part after another. Once that program
// has ended, Node lets its output go on by itself, also while a part of it is still being written: two parts then came
// into the file in the wrong order, or the last one not at all, so that now and then a database was not kept.
test.each([
  ['first', 1],
  ['last', 2],
])(
  'a copy has all that its program printed, in that order, also when the %s part takes long to write',
  async (_, slow) => {
    const folder = temporaryFolder()
    const [begun, copy] = [join(folder, 'begun'), join(folder, 'copy')]
    // It prints the second part once the first one is being written, and ends.
    const program = `
      const { existsSync, writeSync } = require('node:fs')
      writeSync(1, 'one, ')
      while (!existsSync(process.argv[1])) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5)
      writeSync(1, 'two')`

    const any = await open(join(folder, 'any'), 'w')
    const files = Object.getPrototypeOf(any) as FileHandle
    await any.close()
    const { write } = files
    onTestFinished(() => void Object.assign(files, { write }))
    let writes = 0
    files.write = async function (this: FileHandle, ...part: Parameters<typeof write>) {
      writeFileSync(begun, '')
      if (++writes === slow) await wait(500)
      return write.apply(this, part)
    } as typeof write

    const start = { file: process.execPath, args: ['-e', program, begun], env: process.env }
    await runTool(start, AbortSignal.timeout(60_000), { into: copy })
    expect(readFileSync(copy, 'utf8')).toBe('one, two')
  },
)
