import { expect, test } from 'vitest'
import { ComesBack } from '../src/shared/window-back.ts'

test('a page that stopped comes back by itself, and one that keeps stopping asks first', () => {
  const back = new ComesBack()
  expect([0, 1_000, 2_000].map((at) => back.stopped(at))).toEqual(['reload', 'reload', 'reload'])
  expect(back.stopped(3_000)).toBe('ask')
  back.startOver()
  expect(back.stopped(4_000)).toBe('reload')
})

test('stops that are long ago do not count', () => {
  const back = new ComesBack()
  for (let at = 0; at < 10; at++) expect(back.stopped(at * 30_000)).toBe('reload')
})
