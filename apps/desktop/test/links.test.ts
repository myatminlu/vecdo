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
  // Brackets that were opened in it stay, and those of the sentence around it go, with what follows them.
  expect(bareUrl('https://example.com/a_(b)_[c])].')).toBe('https://example.com/a_(b)_[c]')
  expect(bareUrl('https://example.com/a(b))),')).toBe('https://example.com/a(b)')
  expect(bareUrl('https://example.com/[a](b)။')).toBe('https://example.com/[a](b)')
  expect(bareUrl('https://example.com/a]')).toBe('https://example.com/a')
})

test('an address ends where it ended before it was read in one pass', () => {
  // As it was read before: the brackets counted in all that is left, again for each bracket at its end.
  const before = (written: string) => {
    let url = written
    while (url) {
      const last = url.at(-1) ?? ''
      const opened = (open: string, close: string) => url.split(open).length - 1 >= url.split(close).length - 1
      if ('.,;:!?\'"။၊'.includes(last)) url = url.slice(0, -1)
      else if (last === ')' && !opened('(', ')')) url = url.slice(0, -1)
      else if (last === ']' && !opened('[', ']')) url = url.slice(0, -1)
      else break
    }
    return url
  }
  // Every mix of brackets, stops and letters, the same each run.
  const marks = ['(', ')', '[', ']', '.', ',', '။', '၊', '?', '"', 'a', '/', 'မ']
  let seed = 20261211
  const next = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed
  }
  for (let run = 0; run < 5_000; run++) {
    const length = next() % 14
    let written = next() % 2 ? 'https://example.com/' : ''
    for (let at = 0; at < length; at++) written += marks[next() % marks.length]
    expect(bareUrl(written), written).toBe(before(written))
  }
})

test('what is no address at all ends at once, and an address of very many brackets is read once', () => {
  // Only what a sentence ends with: nothing is left, and it does not go on for ever.
  expect(bareUrl('')).toBe('')
  expect(bareUrl('.')).toBe('')
  expect(bareUrl('...။၊?!')).toBe('')
  expect(bareUrl(')]')).toBe('')
  // 200 000 brackets of the sentence after it, like in the review of #197, where 20 000 took 1.7 s to draw: each
  // bracket was counted in the whole address again.
  for (const [end, left] of [
    [')'.repeat(200_000), ''],
    [']'.repeat(200_000), ''],
    [`${'('.repeat(100_000)}${')'.repeat(200_000)}.`, `${'('.repeat(100_000)}${')'.repeat(100_000)}`],
  ] as const) {
    const started = performance.now()
    expect(bareUrl(`https://example.com/a${end}`)).toBe(`https://example.com/a${left}`)
    expect(performance.now() - started).toBeLessThan(2_000)
  }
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
