import { expect, test } from 'vitest'
import { placeWords, pullLine } from '../src/bot-pull-line.ts'
import type { KnownPull } from '../src/store.ts'

// In which order the open pull requests of a project go into their branch best. It is advice and merges nothing.

const pull = (number: number, paths: string[], more: Partial<KnownPull> = {}): KnownPull => ({
  ...{
    workspaceId: `w${number}`,
    project: 'shop',
    number,
    title: 'It',
    url: `https://github.com/o/shop/pull/${number}`,
  },
  ...{ state: 'green', sha: 'a', at: 0, since: 0, base: 'main', branch: `vecdo/${number}`, repo: 'o/shop' },
  files: { count: paths.length, paths },
  ...more,
})
const said = (pulls: KnownPull[]) => {
  const line = pullLine(pulls)
  return pulls.map(({ number, url, base }) => {
    const place = line.get(url)
    return `#${number} ${place ? placeWords(base, place) : 'none'}`
  })
}

test('the small ones go first, and each says which others change the same files', () => {
  const large = pull(
    1,
    Array.from({ length: 40 }, (_, n) => `src/${n}.ts`),
  )
  expect(said([large, pull(2, ['src/1.ts', 'src/2.ts']), pull(3, ['README.md'])])).toEqual([
    '#1 the 3rd to go into main, changes the same files as #2 (2)',
    '#2 the 2nd to go into main, changes the same files as #1 (2)',
    '#3 the 1st to go into main',
  ])
})

test('one that is not ready is in no place, and one built on another goes in after it', () => {
  const pulls = [
    pull(1, ['a.ts'], { conflicts: true }),
    pull(2, ['b.ts'], { draft: true }),
    pull(3, ['c.ts'], { state: 'red' }),
    pull(4, ['d.ts']),
    pull(5, ['d.ts', 'e.ts'], { base: 'vecdo/4' }),
    pull(6, ['d.ts'], { state: 'merged' }),
  ]
  expect(said(pulls)).toEqual([
    '#1 ',
    '#2 ',
    '#3 ',
    '#4 the 1st to go into main',
    '#5 goes in after #4, on which it is built',
    '#6 none',
  ])
})

test('those of another repository or another branch are in a line of their own', () => {
  const other = pull(2, ['a.ts'], { url: 'https://github.com/o/api/pull/2' })
  expect(said([pull(1, ['a.ts', 'b.ts']), other, pull(3, ['a.ts'], { base: 'next' })])).toEqual([
    '#1 the 1st to go into main, changes the same files as #3 (1)',
    '#2 the 1st to go into main',
    '#3 the 1st to go into next, changes the same files as #1 (1)',
  ])
  // Files that GitHub did not say hold nothing up: only the order is not as good.
  const { files: _files, ...unknown } = pull(4, [])
  expect(said([unknown, pull(5, ['a.ts'])])).toEqual(['#4 the 2nd to go into main', '#5 the 1st to go into main'])
})
