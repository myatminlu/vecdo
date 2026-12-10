import { expect, test } from 'vitest'
import { bareUrl, decodedUrl, readableUrl } from '../src/renderer/task/markdown.ts'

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

test('an address in letters has the codes of every letter that does not show or turns the words around', () => {
  // The letters of the codes, and codes that mean something in an address as they are.
  expect(readableUrl('https://my.wikipedia.org/wiki/%E1%80%99%E1%80%BC%E1%80%94%E1%80%BA%E1%80%99%E1%80%AC')).toBe(
    'https://my.wikipedia.org/wiki/မြန်မာ',
  )
  expect(readableUrl('https://example.com/a%20b?x=1%2F2&y=100%25')).toBe('https://example.com/a%20b?x=1%2F2&y=100%25')
  // The letter itself and its codes, small or large, give the same: its codes.
  for (const [unseen, codes] of [
    ['\u202E', '%E2%80%AE'], // right to left, over what follows
    ['\u202D', '%E2%80%AD'],
    ['\u2066', '%E2%81%A6'],
    ['\u2067', '%E2%81%A7'],
    ['\u2068', '%E2%81%A8'],
    ['\u2069', '%E2%81%A9'],
    ['\u200E', '%E2%80%8E'],
    ['\u200F', '%E2%80%8F'],
    ['\u061C', '%D8%9C'],
    ['\u200B', '%E2%80%8B'], // zero width: a space, and what joins letters or keeps them apart
    ['\u200C', '%E2%80%8C'],
    ['\u200D', '%E2%80%8D'],
    ['\u2060', '%E2%81%A0'],
    ['\uFEFF', '%EF%BB%BF'],
    ['\u00AD', '%C2%AD'], // a soft hyphen
    ['\u00A0', '%C2%A0'], // spaces
    ['\u3000', '%E3%80%80'],
    ['\u2028', '%E2%80%A8'],
    ['\u3164', '%E3%85%A4'], // fillers of Hangul, which are letters
    ['\u115F', '%E1%85%9F'],
    ['\uFFA0', '%EF%BE%A0'],
    ['\u2800', '%E2%A0%80'], // the blank of Braille, which is a sign
    ['\uFE0F', '%EF%B8%8F'], // says how the letter before it looks
    ['\u{E0041}', '%F3%A0%81%81'], // a tag, of two halves
    ['\u0007', '%07'],
    ['\n', '%0A'],
    [' ', '%20'],
  ] as const) {
    const safe = `https://files.example/a${codes}fdp.exe?q=${codes}`
    expect(readableUrl(`https://files.example/a${unseen}fdp.exe?q=${unseen}`)).toBe(safe)
    expect(readableUrl(safe)).toBe(safe)
    // Codes of a letter in small letters are read too; one code that is no letter of its own stays as written.
    if (codes.length > 3) expect(readableUrl(safe.toLowerCase())).toBe(safe)
    // Read again, it is the same.
    expect(readableUrl(readableUrl(safe))).toBe(safe)
  }
  // Each by itself: the letters around it that show stay letters, in codes and as they are.
  expect(readableUrl('https://x.example/%E1%80%99%E2%80%8B%E1%80%AC')).toBe('https://x.example/မ%E2%80%8Bာ')
  expect(readableUrl('https://x.example/မ\u200Bာ')).toBe('https://x.example/မ%E2%80%8Bာ')
  expect(readableUrl('https://x.example/မ%E2%80%AE\u2066ာ')).toBe('https://x.example/မ%E2%80%AE%E2%81%A6ာ')
  // A letter of two halves that shows stays; half of one has no codes, and is what a browser sends for it.
  expect(readableUrl('https://x.example/%F0%9F%98%80/😀')).toBe('https://x.example/😀/😀')
  expect(readableUrl('https://x.example/a\uD83Db')).toBe('https://x.example/a%EF%BF%BDb')
  expect(readableUrl('https://x.example/a\uDE00b\uD83D')).toBe('https://x.example/a%EF%BF%BDb%EF%BF%BD')
  // Codes that are no letter stay as they are, with what does not show beside them as its codes.
  expect(readableUrl('https://x.example/%E1%80/\u202E%FF')).toBe('https://x.example/%E1%80/%E2%80%AE%FF')
  // Very many of them are read once.
  const many = '\u202E'.repeat(100_000)
  const started = performance.now()
  expect(readableUrl(`https://x.example/${many}`)).toBe(`https://x.example/${'%E2%80%AE'.repeat(100_000)}`)
  expect(performance.now() - started).toBeLessThan(2_000)
})
