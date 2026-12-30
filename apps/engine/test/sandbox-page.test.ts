import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'

// docs/sandbox.md says what the sandbox blocks, and stands behind each line of that with a test. This keeps the page
// and the tests together: a test that gets another name or goes away has to change the page too.

const root = fileURLToPath(new URL('../../..', import.meta.url))
const page = readFileSync(join(root, 'docs/sandbox.md'), 'utf8').split(/\r?\n/)

/** The links of a line to files with tests: the words are the name of the test. */
const linked = (line: string) =>
  [...line.matchAll(/\[([^\]]+)\]\(\.\.\/(apps\/engine\/test\/[\w-]+\.test\.ts)\)/g)].map(
    ([, name = '', file = '']) => ({
      name,
      file,
    }),
  )

/** Whether a file has a test of exactly that name, however it starts, like with `test.skipIf`, but not one turned off. */
const has = (file: string, name: string) => {
  const path = join(root, file)
  if (!existsSync(path)) return false
  const text = readFileSync(path, 'utf8').replace(/\(\s+/g, '(')
  return ["'", '"', '`'].some((quote) => {
    const at = text.indexOf(`(${quote}${name}${quote},`)
    return at > 0 && !/\.(skip|todo)$/.test(text.slice(0, at))
  })
}

/** The rows of the tables under a heading, without the head of each. */
const rows = (heading: string) => {
  const from = page.indexOf(heading)
  expect(from, heading).toBeGreaterThan(-1)
  const level = heading.indexOf(' ')
  const end = page.findIndex((line, at) => at > from && /^#+ /.test(line) && line.indexOf(' ') <= level)
  const lines = page.slice(from, end < 0 ? undefined : end)
  return lines.filter(
    (line, at) => line.startsWith('|') && !line.startsWith('|---') && !lines[at + 1]?.startsWith('|---'),
  )
}

test('each line of what the sandbox blocks names a test that is there', () => {
  for (const heading of ['### On a Mac', '### On Windows']) {
    const blocked = rows(heading)
    expect(blocked.length, heading).toBeGreaterThan(5)
    for (const row of blocked) {
      const tests = linked(row.split('|').at(-2) ?? '')
      expect(tests, row).not.toEqual([])
      for (const { file, name } of tests) expect(has(file, name), `${file}: ${name}`).toBe(true)
    }
  }
})

test('all that the page links to is in the repository', () => {
  for (const line of page)
    for (const [, target = ''] of line.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g))
      if (!target.startsWith('https://')) expect(existsSync(join(root, 'docs', target)), target).toBe(true)
})
