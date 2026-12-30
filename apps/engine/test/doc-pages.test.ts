import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'

// docs/privacy.md and docs/faq.md say where data goes and answer what people ask first. What they say was checked in the
// code by hand. This keeps only their links to this repository alive, also when a file or a heading gets another name.

const root = fileURLToPath(new URL('../../..', import.meta.url))
const pages = ['docs/privacy.md', 'docs/faq.md']
const read = (path: string) => readFileSync(path, 'utf8')

/** The links of a page that lead into the repository, with the heading that they name. */
const links = (text: string) =>
  [...text.matchAll(/\]\(([^)#\s]*)(?:#([^)\s]+))?\)/g)]
    .map(([, file = '', heading]) => ({ file, heading }))
    .filter(({ file }) => !file.startsWith('https://'))

/** The names by which GitHub links to the headings of a page. */
const headings = (text: string) =>
  [...text.matchAll(/^#+ (.+)$/gm)].map(([, words = '']) =>
    words
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .replaceAll(' ', '-'),
  )

test.each(pages)('all that %s links to in the repository is there', (page) => {
  const own = join(root, page)
  const found = links(read(own))
  expect(found.length).toBeGreaterThan(0)
  for (const { file, heading } of found) {
    const path = file ? join(dirname(own), file) : own
    expect(existsSync(path), file).toBe(true)
    if (heading) expect(headings(read(path)), `${file}#${heading}`).toContain(heading)
  }
})

test('the README links to both pages', () => {
  const linked = links(read(join(root, 'README.md'))).map(({ file }) => file)
  expect(linked).toEqual(expect.arrayContaining(pages))
})
