import { expect, test } from 'vitest'
import { bareUrl, decodedUrl } from '../src/renderer/task/markdown.ts'

test('an address in a sentence ends before the full stop, comma or bracket of the sentence', () => {
  expect(bareUrl('https://github.com/me/shop/pull/5')).toBe('https://github.com/me/shop/pull/5')
  expect(bareUrl('https://github.com/me/shop/pull/5.')).toBe('https://github.com/me/shop/pull/5')
  expect(bareUrl('https://example.com/a,')).toBe('https://example.com/a')
  expect(bareUrl('https://example.com/a)')).toBe('https://example.com/a') // (see https://example.com/a)
  expect(bareUrl('https://en.wikipedia.org/wiki/Go_(game)')).toBe('https://en.wikipedia.org/wiki/Go_(game)')
  expect(bareUrl('https://example.com/x။')).toBe('https://example.com/x') // the Burmese full stop
  expect(bareUrl('http://localhost:3000/')).toBe('http://localhost:3000/')
})

test('the %-codes of an address are read back as letters, also around one that is no letter', () => {
  // As `decodeURI` reads them: letters come back, and what would change where the address leads stays a code.
  expect(decodedUrl('https://example.com/%E1%80%99%E1%80%BC%E1%80%94%E1%80%BA')).toBe('https://example.com/မြန်')
  expect(decodedUrl('https://example.com/a%2Fb?q=%5Bx%5D%20y')).toBe('https://example.com/a%2Fb?q=[x] y')
  expect(decodedUrl('https://example.com/100%25')).toBe('https://example.com/100%')
  // A code that was cut off stays as it was written, and the letters after it are read all the same.
  expect(decodedUrl('https://example.com/%E1%80/%E1%80%99')).toBe('https://example.com/%E1%80/မ')
  expect(decodedUrl('https://example.com/%E1%80%E1%80%99')).toBe('https://example.com/%E1%80မ')
  expect(decodedUrl('https://example.com/caf%C3/%C3%A9')).toBe('https://example.com/caf%C3/é')
  expect(decodedUrl('https://example.com/%F0%9F%98/%F0%9F%98%80')).toBe('https://example.com/%F0%9F%98/😀')
  // What is no code at all, and bytes that never are a letter.
  expect(decodedUrl('https://example.com/100%/%zz/%E1%80%99')).toBe('https://example.com/100%/%zz/မ')
  expect(decodedUrl('https://example.com/%80%FF%C0%AF/%E1%80%99')).toBe('https://example.com/%80%FF%C0%AF/မ')
  expect(decodedUrl('https://example.com/%e1%80/a%2fb/%e1%80%99')).toBe('https://example.com/%e1%80/a%2fb/မ')
  expect(decodedUrl('%')).toBe('%')
  expect(decodedUrl('')).toBe('')
})
