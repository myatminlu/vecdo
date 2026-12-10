import type { Chat, ChatEvent, Delivered, TurnEvent, Workspace } from '@vecdo/protocol'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import type { Member } from '../src/renderer/shell/lead.ts'
import { DeliveredList } from '../src/renderer/task/Delivered.tsx'
import {
  factsOf,
  keptFiles,
  lastHandedOver,
  nameOf,
  pathsOf,
  shortAddress,
  titleOf,
} from '../src/renderer/task/delivered.ts'
import { familyLines } from '../src/renderer/task/family.ts'
import { Markdown } from '../src/renderer/task/Markdown.tsx'
import { transcript } from '../src/renderer/task/transcript.ts'

// What an agent handed over at the end of an answer shows in one place of the last message, as the owner asked on
// 2026-12-10: the files it made, the addresses to open and the pages it showed, each with what opens it.

const pdf = {
  id: crypto.randomUUID(),
  name: 'support-guide-2026-12.pdf',
  mediaType: 'application/pdf',
  size: 2_516_582,
}
const items: Delivered[] = [
  { kind: 'file', file: pdf, from: '/work/shop-app/docs/support-guide-2026-12.pdf', title: 'လမ်းညွှန်၊ ၁၈ မျက်နှာ' },
  { kind: 'link', url: 'https://github.com/acme/shop-app/pull/31', title: 'Pull request #31' },
  { kind: 'link', url: 'https://shop.example.com/', title: null },
  { kind: 'page', name: 'guide-outline', title: 'Guide outline', artifactKind: 'html' },
  { kind: 'folder', from: '/work/shop-app/docs/guide-screenshots', title: null },
  { kind: 'large', name: 'demo.mov', size: 80 * 1024 * 1024, from: '/work/shop-app/demo.mov', title: 'A recording' },
  { kind: 'missing', named: 'docs/gone.pdf', title: null },
]
const whereOf = (disk: string) => disk.replace('/work/', '').split('/').slice(0, -1).join(' › ')

let seq = 0
const at = (time: number, event: TurnEvent): ChatEvent => ({ seq: ++seq, chatId: 'c', turnId: 't', at: time, event })
const started = (time: number, text: string) =>
  at(time, { type: 'turn.started', accountId: crypto.randomUUID(), model: 'echo', text })
const status = (points: object) => `\`\`\`vecdo-status\n${JSON.stringify(points)}\n\`\`\``

test('a row names the thing and says what it is, how big and where', () => {
  expect(items.map(nameOf)).toEqual([
    'support-guide-2026-12.pdf',
    'Pull request #31',
    'shop.example.com',
    'Guide outline',
    'guide-screenshots',
    'demo.mov',
    'docs/gone.pdf',
  ])
  expect(items.map((item) => factsOf(item, whereOf))).toEqual([
    'လမ်းညွှန်၊ ၁၈ မျက်နှာ · 2.4 MB · shop-app › docs',
    'github.com/acme/shop-app/pull/31',
    // The address is the name already.
    '',
    'Page',
    'Folder · shop-app › docs',
    'A recording · 80.0 MB · shop-app · too large to open here',
    'Not found',
  ])
  expect(shortAddress('http://localhost:3000/orders/')).toBe('localhost:3000/orders')
  expect(titleOf({ title: null })).toBe('Files and links')
  expect(titleOf({ title: 'ဖိုင်နဲ့ link များ' })).toBe('ဖိုင်နဲ့ link များ')
})

test('the files that the chat keeps open in the viewer, and the engine is asked about files and folders only', () => {
  expect(keptFiles(items)).toEqual([pdf])
  expect(pathsOf(items)).toEqual([
    '/work/shop-app/docs/support-guide-2026-12.pdf',
    '/work/shop-app/docs/guide-screenshots',
    '/work/shop-app/demo.mov',
  ])
})

test('what was handed over is a block of the chat after the words of its answer', () => {
  const blocks = transcript([
    started(1, 'Write the guide'),
    at(2, { type: 'text.delta', text: 'It is ready.' }),
    at(3, { type: 'delivered', title: null, items }),
    at(4, { type: 'check.started', name: 'test', command: 'pnpm test' }),
    at(5, { type: 'turn.finished' }),
  ])
  expect(blocks.map(({ type }) => type)).toEqual(['user', 'text', 'delivered', 'activity', 'worked'])
  expect(blocks[2]).toMatchObject({ type: 'delivered', title: null, items })
})

test('only what the last turn of a chat handed over counts as its newest', () => {
  const first = at(2, { type: 'delivered', title: 'Files', items: items.slice(0, 1) })
  const second = at(4, { type: 'delivered', title: null, items: items.slice(1, 2) })
  expect(lastHandedOver([started(1, 'Go'), first])).toEqual({ title: 'Files', items: items.slice(0, 1) })
  // After a fix, the answer that came last.
  expect(lastHandedOver([started(1, 'Go'), first, second])).toEqual({ title: null, items: items.slice(1, 2) })
  expect(lastHandedOver([started(1, 'Go'), first, started(3, 'Go on')])).toBeNull()
  expect(lastHandedOver([])).toBeNull()
})

test('a main chat shows what a task handed over under what it said, once its turn has ended', () => {
  const workspace = { id: 'w3', name: 'Guide' } as Workspace
  const member = { number: 3, task: { workspace, chat: { title: 'Guide for the support team' } as Chat } } as Member
  const events = [
    started(100, 'Write the guide'),
    at(110, { type: 'text.delta', text: 'The guide is ready.' }),
    at(120, { type: 'delivered', title: 'Files', items: items.slice(0, 2) }),
    at(130, { type: 'check.started', name: 'test', command: 'pnpm test' }),
    at(140, { type: 'turn.finished' }),
    started(150, 'Add a cover'),
    at(160, { type: 'text.delta', text: 'Added.' }),
    at(170, { type: 'delivered', title: null, items: items.slice(0, 1) }),
    at(180, { type: 'turn.failed', reason: 'checks', message: 'These checks fail: test' }),
  ]
  const lines = familyLines(member, events, new Map())
  // The checks of Vecdo run after the answer: it is still what the task said. A turn that did not end well shows that,
  // and what it said and handed over stays in the task.
  expect(lines.map(({ kind, at: time }) => [kind, time])).toEqual([
    ['said', 140],
    ['delivered', 140],
    ['to', 150],
    ['ended', 180],
  ])
  expect(lines[1]).toMatchObject({
    member: 3,
    workspaceId: 'w3',
    handedOver: { title: 'Files', items: items.slice(0, 2) },
  })
})

const read = async () => ({ mediaType: 'application/pdf', data: '' })

test('the list has a row for each thing, with what opens it', () => {
  const html = renderToStaticMarkup(
    createElement(DeliveredList, { handedOver: { title: 'ဖိုင်နဲ့ link များ', items }, read, onArtifact: () => {} }),
  )
  expect(html).toMatch(/<section[^>]*aria-label="ဖိုင်နဲ့ link များ"/)
  expect(html).toContain('>7</span>')
  // A file opens in the viewer, an address in the browser, a page beside the chat.
  expect(html).toMatch(
    /<button[^>]*title="\/work\/shop-app\/docs\/support-guide-2026-12\.pdf"[^>]*>.*?PDF.*?support-guide-2026-12\.pdf.*?Open<\/span><\/button>/,
  )
  expect(html).toMatch(
    /<button[^>]*title="https:\/\/github\.com\/acme\/shop-app\/pull\/31"[^>]*>.*?Pull request #31.*?github\.com\/acme\/shop-app\/pull\/31.*?Open<\/span><\/button>/,
  )
  expect(html).toMatch(/<button[^>]*>.*?Guide outline.*?Page.*?Open<\/span><\/button>/)
  // What is too large for the chat, a folder without the app around the window, and what is not there open nothing.
  expect(html.match(/<button/g)).toHaveLength(4)
  expect(html).toMatch(/demo\.mov<\/span>.*?too large to open here/)
  expect(html).toMatch(/docs\/gone\.pdf<\/span>.*?Not found/)
})

test('the list is the last group of the card of the status it came with', () => {
  const text = `Ready.\n\n${status({ done: ['The guide is written'], deliver: ['docs/support-guide-2026-12.pdf'] })}`
  const handedOver = { title: null, items: items.slice(0, 2) }
  const html = renderToStaticMarkup(createElement(Markdown, { text, handedOver }))
  const card = /<section[^>]*aria-label="Where the task stands"[^>]*>(.*)<\/section>/s.exec(html)?.[1] ?? ''
  expect(card).toContain('The guide is written')
  expect(card.indexOf('The guide is written')).toBeLessThan(card.indexOf('aria-label="Files and links"'))
  expect(card).toContain('Pull request #31')
  // A status that only names what is handed over shows it, and one with nothing at all shows no card.
  const only = renderToStaticMarkup(createElement(Markdown, { text: status({ deliver: ['a.pdf'] }), handedOver }))
  expect(only).toContain('aria-label="Files and links"')
  expect(renderToStaticMarkup(createElement(Markdown, { text: status({ deliver: ['a.pdf'] }) }))).not.toContain(
    '<section',
  )
  // What the agent wrote under deliver is never drawn as points.
  expect(html).not.toContain('deliver')
})
