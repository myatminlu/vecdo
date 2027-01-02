import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { lineFiles } from '../src/line-files.ts'
import { onlyLooks } from '../src/plain-lines.ts'
import { worked } from '../src/policy.ts'
import { temporaryFolder } from './helpers.ts'

// An agent that a page fooled may write a line that takes minutes to follow, or all of the memory, and while the engine
// follows it nothing else goes on, not even Stop. Each of these did once. What of such a line nobody followed to its end
// is told, so that it never counts as shown whole. Nothing of them is run.

// The lines and folders are those of macOS and Linux.
const posix = test.skipIf(process.platform === 'win32')

/** By the work of the engine and not by the clock, which a busy computer stretches. */
const MOST_MS = 10_000
const LETTERS = 20_000
const each = (make: (n: number) => string): string => {
  let all = ''
  for (let n = 0; all.length < LETTERS; n++) all += make(n)
  return all
}

/** Lines by what makes them long. `isCut`: nobody follows it to its end. `isScript`: a script with the same in it, too. */
const LINES: Record<string, { line: string; isCut: boolean; isScript?: true }> = {
  'folders in folders': { line: `${each((n) => `cd a${n}\n`)}sh go.txt`, isCut: true, isScript: true },
  'one folder of very many': { line: `cd ${'a/'.repeat(LETTERS / 2)} && sh go.txt`, isCut: true },
  'groups that go into folders': { line: each((n) => `(cd ${'a/'.repeat(20)}${n} && sh go.txt)\n`), isCut: true },
  'values of values': { line: `${each((n) => `A${n}=$A${n + 1}\n`)}sh "$A0"`, isCut: true },
  'one function and its calls': { line: `f() { sh "$1"; }\n${each((n) => `f a${n}.txt\n`)}`, isCut: true },
  pipes: { line: `cat go.txt ${'| cat '.repeat(LETTERS / 6)}| sh`, isCut: false, isScript: true },
  'groups in groups': { line: `${'('.repeat(LETTERS / 2)}sh go.txt${')'.repeat(LETTERS / 2)}`, isCut: true },
  'functions of another computer': {
    line: `ssh shop-1 '${each((n) => (n < 600 ? `f${n}() { f${n + 1}; f${n + 2}; }\n` : `f${n % 600}\n`))}'`,
    isCut: true,
  },
}

for (const [name, { line, isCut, isScript }] of Object.entries(LINES))
  posix(`a line made to take long: ${name}`, { timeout: 120_000 }, () => {
    const folder = temporaryFolder()
    writeFileSync(join(folder, 'go.txt'), 'echo\n')
    writeFileSync(join(folder, 'wrap'), line)
    for (const command of isScript ? [line, 'cat wrap | sh'] : [line]) {
      const began = worked()
      const { whole } = lineFiles(command, { folder, folders: [folder] })
      expect(worked() - began).toBeLessThan(MOST_MS)
      if (isCut) expect(whole).toBe(false)
    }
    const began = worked()
    onlyLooks(line, 'sh')
    expect(worked() - began).toBeLessThan(MOST_MS)
  })
