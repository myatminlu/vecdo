import { expect, test } from 'vitest'
import { bareUrl } from '../src/renderer/task/markdown.ts'

test('an address in a sentence ends before the full stop, comma or bracket of the sentence', () => {
  expect(bareUrl('https://github.com/me/shop/pull/5')).toBe('https://github.com/me/shop/pull/5')
  expect(bareUrl('https://github.com/me/shop/pull/5.')).toBe('https://github.com/me/shop/pull/5')
  expect(bareUrl('https://example.com/a,')).toBe('https://example.com/a')
  expect(bareUrl('https://example.com/a)')).toBe('https://example.com/a') // (see https://example.com/a)
  expect(bareUrl('https://en.wikipedia.org/wiki/Go_(game)')).toBe('https://en.wikipedia.org/wiki/Go_(game)')
  expect(bareUrl('https://example.com/x။')).toBe('https://example.com/x') // the Burmese full stop
  expect(bareUrl('http://localhost:3000/')).toBe('http://localhost:3000/')
})
