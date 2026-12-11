import { expect, test } from 'vitest'
import {
  Delivered,
  deliveredLine,
  lastStatusJson,
  MOST_DELIVERED,
  namedIn,
  readNamed,
  readStatus,
  TurnEvent,
} from '../src/index.ts'

// What an agent hands over at the end of an answer: it names the files, addresses and pages itself in its status.

const fence = (status: object) => `\`\`\`vecdo-status\n${JSON.stringify(status)}\n\`\`\``

test('what the agent names as handed over is read as it wrote it: files, addresses and pages', () => {
  const deliver = {
    title: 'ဖိုင်နဲ့ link များ',
    items: [
      { file: 'docs/support-guide.pdf', title: 'လမ်းညွှန်၊ ၁၈ မျက်နှာ' },
      { link: 'https://github.com/acme/shop-app/pull/31', title: 'Pull request #31' },
      { page: 'guide-outline', title: 'Guide outline' },
      { folder: ' docs/guide-screenshots ' },
    ],
  }
  expect(readNamed(JSON.stringify({ done: ['The guide'], deliver }))).toEqual({
    title: 'ဖိုင်နဲ့ link များ',
    items: [
      { kind: 'path', path: 'docs/support-guide.pdf', title: 'လမ်းညွှန်၊ ၁၈ မျက်နှာ' },
      { kind: 'link', url: 'https://github.com/acme/shop-app/pull/31', title: 'Pull request #31' },
      { kind: 'page', name: 'guide-outline', title: 'Guide outline' },
      { kind: 'path', path: 'docs/guide-screenshots', title: null },
    ],
  })
})

test('a list alone and words alone are fine too: an address is a link, anything else a path', () => {
  expect(readNamed(JSON.stringify({ deliver: ['report.pdf', 'https://example.com/run/7', '  ', 12] }))).toEqual({
    title: null,
    items: [
      { kind: 'path', path: 'report.pdf', title: null },
      { kind: 'link', url: 'https://example.com/run/7', title: null },
    ],
  })
})

test('what names nothing is left out, and so is more than a list holds', () => {
  const items = [{ title: 'Nothing named' }, null, [], { link: '  ' }, 7]
  expect(readNamed(JSON.stringify({ deliver: { items } }))).toEqual({ title: null, items: [] })
  const many = Array.from({ length: MOST_DELIVERED + 5 }, (_, n) => `file-${n}.txt`)
  expect(readNamed(JSON.stringify({ deliver: many }))?.items).toHaveLength(MOST_DELIVERED)
  // What the agent calls a link is one as it wrote it: the engine says whether it is an address of the web.
  expect(readNamed(JSON.stringify({ deliver: [{ link: 'localhost:3000' }, { url: 'mailto:a@b.c' }] }))?.items).toEqual([
    { kind: 'link', url: 'localhost:3000', title: null },
    { kind: 'link', url: 'mailto:a@b.c', title: null },
  ])
})

test('a status without the part names nothing, and one that cannot be read neither', () => {
  expect(readNamed(JSON.stringify({ done: ['x'] }))).toBeNull()
  expect(readNamed(JSON.stringify({ deliver: 'report.pdf' }))).toBeNull()
  expect(readNamed('{"deliver": [')).toBeNull()
  expect(readNamed('[1]')).toBeNull()
})

test('the last whole status of an answer counts, with or without the part', () => {
  const first = fence({ done: ['a'], deliver: ['old.pdf'] })
  const second = fence({ done: ['b'], deliver: [{ file: 'new.pdf', title: 'The report' }] })
  expect(namedIn(`Done.\n\n${first}\n`)?.items).toEqual([{ kind: 'path', path: 'old.pdf', title: null }])
  expect(namedIn(`Done.\n\n${first}\nFixed.\n\n${second}\n`)?.items).toEqual([
    { kind: 'path', path: 'new.pdf', title: 'The report' },
  ])
  // A status that is still being written does not count yet.
  expect(namedIn(`${first}\nFixed.\n\n${second.slice(0, 40)}`)?.items).toEqual([
    { kind: 'path', path: 'old.pdf', title: null },
  ])
  // The last one has no such part: the one before does not speak for it.
  expect(namedIn(`${first}\nFixed.\n\n${fence({ done: ['b'] })}`)).toBeNull()
  expect(namedIn('No status at all.')).toBeNull()
  expect(lastStatusJson(`${first}\nFixed.\n\n${second}\n`)).toBe(
    `${JSON.stringify({ done: ['b'], deliver: [{ file: 'new.pdf', title: 'The report' }] })}\n`,
  )
  expect(lastStatusJson('No status at all.')).toBeNull()
})

test('a status that only names what is handed over is a status, with no points', () => {
  expect(readStatus(JSON.stringify({ deliver: ['report.pdf'] }))).toEqual([])
})

test('the event keeps what the engine found, and at least one thing', () => {
  const file = {
    id: '6f1c2a5e-3b7d-4c8a-9e0f-1a2b3c4d5e6f',
    name: 'report.pdf',
    mediaType: 'application/pdf',
    size: 12,
  }
  const items: Delivered[] = [
    { kind: 'file', file, from: '/work/report.pdf', title: 'The report' },
    { kind: 'large', name: 'demo.mov', size: 80_000_000, from: '/work/demo.mov', title: null },
    { kind: 'folder', from: '/work/out', title: null },
    { kind: 'link', url: 'https://example.com', title: null },
    { kind: 'page', name: 'plan', title: 'Plan', artifactKind: 'html' },
    { kind: 'missing', named: 'gone.pdf', title: null },
  ]
  expect(TurnEvent.parse({ type: 'delivered', title: null, items })).toEqual({ type: 'delivered', title: null, items })
  expect(TurnEvent.safeParse({ type: 'delivered', title: null, items: [] }).success).toBe(false)
  expect(Delivered.safeParse({ kind: 'page', name: 'Not A Name', title: 'x', artifactKind: 'html' }).success).toBe(
    false,
  )
})

test('a thing that was handed over is one line of plain words: what it is, and its whole path or its address', () => {
  const file = {
    id: '6f1c2a5e-3b7d-4c8a-9e0f-1a2b3c4d5e6f',
    name: 'report.pdf',
    mediaType: 'application/pdf',
    size: 12,
  }
  const lines = (items: Delivered[]) => items.map((item) => deliveredLine(item))
  expect(
    lines([
      { kind: 'file', file, from: '/work/shop/report.pdf', title: 'အစီရင်ခံစာ' },
      { kind: 'file', file, from: '/work/shop/report.pdf', title: null },
      // One that the engine made itself, like a picture of the browser, has no path: its name.
      { kind: 'file', file: { ...file, name: 'page.png' }, from: null, title: null },
      { kind: 'large', name: 'demo.mov', size: 80_000_000, from: '/work/shop/demo.mov', title: 'The demo' },
      { kind: 'folder', from: 'C:\\work\\shop\\out', title: null },
      { kind: 'link', url: 'https://github.com/acme/shop/pull/31', title: 'Pull request #31' },
      { kind: 'link', url: 'https://example.com/a?b=1', title: null },
      { kind: 'page', name: 'plan', title: 'The plan', artifactKind: 'html' },
      { kind: 'missing', named: 'docs/gone.pdf', title: 'The guide' },
    ]),
  ).toEqual([
    'အစီရင်ခံစာ: /work/shop/report.pdf',
    '/work/shop/report.pdf',
    'page.png',
    'The demo: /work/shop/demo.mov',
    'C:\\work\\shop\\out',
    'Pull request #31: https://github.com/acme/shop/pull/31',
    'https://example.com/a?b=1',
    'The plan (a page, in the app)',
    'The guide: docs/gone.pdf (not found)',
  ])
  // A terminal paints what is no path and no address.
  const quiet = (text: string) => `<${text}>`
  expect(deliveredLine({ kind: 'page', name: 'plan', title: 'The plan', artifactKind: 'html' }, quiet)).toBe(
    'The plan <(a page, in the app)>',
  )
  expect(deliveredLine({ kind: 'missing', named: 'docs/gone.pdf', title: null }, quiet)).toBe(
    '<docs/gone.pdf (not found)>',
  )
  // What is there, and closed to agents, like a key of Vecdo: not handed over, and it says why.
  expect(deliveredLine({ kind: 'missing', named: '~/.ssh/id_ed25519', title: 'Your key', closed: true })).toBe(
    'Your key: ~/.ssh/id_ed25519 (closed to agents)',
  )
})
