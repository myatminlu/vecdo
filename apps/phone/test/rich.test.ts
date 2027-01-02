import { expect, test } from 'vitest'
import { blocksOf, hostOf, runsOf } from '@/words/rich'

test('knows what agents write often', () => {
  expect(runsOf('**Done.** Run `pnpm test`, or see [the page](https://vecdo.dev/a).')).toEqual([
    { text: 'Done.', strong: true },
    { text: ' Run ' },
    { text: 'pnpm test', code: true },
    { text: ', or see ' },
    { text: 'the page', link: 'https://vecdo.dev/a' },
    { text: '.' },
  ])
  expect(blocksOf('# Orders\nFirst\nsecond\n\n- one\n  - [x] two\n3. three\n> said\n```\na  b\n```\n---\nend')).toEqual(
    [
      { kind: 'title', runs: [{ text: 'Orders' }] },
      { kind: 'text', runs: [{ text: 'First\nsecond' }] },
      { kind: 'item', mark: '•', deep: 0, runs: [{ text: 'one' }] },
      { kind: 'item', mark: '✓', deep: 1, runs: [{ text: 'two' }] },
      { kind: 'item', mark: '3.', deep: 0, runs: [{ text: 'three' }] },
      { kind: 'quote', runs: [{ text: 'said' }] },
      { kind: 'code', text: 'a  b' },
      { kind: 'text', runs: [{ text: 'end' }] },
    ],
  )
  expect(blocksOf('| Page | Is |\n|---|:-:|\n| Orders | done |')).toEqual([
    { kind: 'text', runs: [{ text: 'Page · Is\nOrders · done' }] },
  ])
})

test('leaves alone what only looks like it', () => {
  for (const text of ['2 * 3 * 4', 'snake_case_name', 'a ** b', 'သုံး *', 'http:/ /x', 'price_*', '[x] (y)', '~~']) {
    expect(runsOf(text), text).toEqual([{ text }])
  }
  expect(runsOf('\\*not slanted\\*')).toEqual([{ text: '*not slanted*' }])
})

test('an address is a link only when it is one of the web, and says itself where it leads', () => {
  expect(runsOf('See https://vecdo.dev/a?b=1.')).toEqual([
    { text: 'See ' },
    { text: 'https://vecdo.dev/a?b=1', link: 'https://vecdo.dev/a?b=1' },
    { text: '.' },
  ])
  expect(runsOf('ဒီမှာ https://vecdo.dev။')).toEqual([
    { text: 'ဒီမှာ ' },
    { text: 'https://vecdo.dev', link: 'https://vecdo.dev' },
    { text: '။' },
  ])
  for (const address of ['javascript:alert(1)', 'file:///etc/passwd', 'vecdo://bot', 'tel:123', 'intent://x', '//x']) {
    expect(runsOf(`[Press](${address})`), address).toEqual([{ text: 'Press' }])
  }
  const wiki = 'https://en.wikipedia.org/wiki/Bag_(shop)'
  expect(runsOf(`([Bag](${wiki}))`)).toEqual([{ text: '(' }, { text: 'Bag', link: wiki }, { text: ')' }])
  // What looks as if it led elsewhere than it does stays words.
  for (const address of [
    'https://vecdo.dev@evil.example',
    'https://vecdo.dev\\@evil.example',
    'https://vecdo.dev:x@evil.example/a',
    'https://vecdо.dev',
    'https://vecdo.dev/\u202eged.live',
    `https://vecdo.dev/${'a'.repeat(2_000)}`,
    'https://',
  ]) {
    expect(hostOf(address), address).toBe(null)
    expect(runsOf(`[Press](${address})`), address).toEqual([{ text: 'Press' }])
  }
  expect(runsOf('https://vecdo.dev@evil.example, https://a.example')).toEqual([
    { text: 'https://vecdo.dev@evil.example, ' },
    { text: 'https://a.example', link: 'https://a.example' },
  ])
  expect(['https://Vecdo.dev/a@b', 'http://localhost:3000', 'https://a.example?b'].map(hostOf)).toEqual([
    'Vecdo.dev',
    'localhost:3000',
    'a.example',
  ])
  // Nothing is loaded for a picture. Its name stays.
  expect(runsOf('![Orders](https://evil.example/seen.png)')).toEqual([{ text: 'Orders' }])
})

test('goes through a text once, also through one that was made to take long', () => {
  const made = [
    '*',
    '**a',
    '_a ',
    '`',
    '`a``',
    '[',
    '[a](',
    '![',
    '~~',
    '\\',
    'https://',
    '- ',
    '> ',
    '|',
    '#',
    '```\n',
  ]
  const texts = [
    ...made.map((part) => part.repeat(40_000 / part.length)),
    `https://a${'.'.repeat(40_000)}a`,
    `# a${' #'.repeat(20_000)}a`,
    'https://@'.repeat(5_000),
  ]
  const slow = texts.filter((text) => {
    const began = performance.now()
    blocksOf(text)
    return performance.now() - began > 1_000
  })
  expect(slow).toEqual([])
})
