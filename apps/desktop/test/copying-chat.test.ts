// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { type Chip, CLIP_TYPE, outgoing, partsOfClip, textOf } from '../src/renderer/composer/chips.ts'
import { useOptionKey } from '../src/renderer/parts/optionKey.ts'
import { keysOf } from '../src/renderer/shell/shortcuts.ts'
import conversation from '../src/renderer/task/Conversation.module.css'
import { Conversation } from '../src/renderer/task/Conversation.tsx'
import { blocksOfElement, copiedOf, copiedOfBlocks, copySelection } from '../src/renderer/task/copying.ts'
import cards from '../src/renderer/task/DecisionCard.module.css'
import { DecisionCard } from '../src/renderer/task/DecisionCard.tsx'
import delivered from '../src/renderer/task/Delivered.module.css'
import { handedOverOf } from '../src/renderer/task/delivered.ts'
import left from '../src/renderer/task/LeftCard.module.css'
import type { CardLeft } from '../src/renderer/task/left.ts'
import { keep } from '../src/renderer/task/left-answers.ts'
import markdown from '../src/renderer/task/Markdown.module.css'
import { Linked, Markdown } from '../src/renderer/task/Markdown.tsx'
import secretCard from '../src/renderer/task/Secret.module.css'
import type { SecretActions } from '../src/renderer/task/Secret.tsx'
import shownFiles from '../src/renderer/task/ShownFiles.module.css'
import statusCard from '../src/renderer/task/StatusCard.module.css'
import type { Block } from '../src/renderer/task/transcript.ts'
import { loadCss } from './css.ts'

// What copying gives from the chat as the app draws it, with its real CSS, like an independent review of the copy found
// it (PR #179): addresses with Burmese letters, parts of links, the edges of tables, points under points, a selection
// that runs out of the chat, the lines of a main chat, the decision cards, and ⌥ of Copy.

beforeAll(() => {
  loadCss('task/Markdown.module.css', markdown as unknown as Record<string, string>)
  loadCss('task/Conversation.module.css', conversation as unknown as Record<string, string>)
  loadCss('task/DecisionCard.module.css', cards as unknown as Record<string, string>)
  loadCss('task/LeftCard.module.css', left as unknown as Record<string, string>)
  loadCss('task/Secret.module.css', secretCard as unknown as Record<string, string>)
  loadCss('task/StatusCard.module.css', statusCard as unknown as Record<string, string>)
  loadCss('task/Delivered.module.css', delivered as unknown as Record<string, string>)
  loadCss('task/ShownFiles.module.css', shownFiles as unknown as Record<string, string>)
})

afterEach(() => {
  document.body.innerHTML = ''
  document.getSelection()?.removeAllRanges()
})

/** An answer of an agent in the chat. */
function drawn(text: string): HTMLElement {
  const chat = document.createElement('div')
  chat.className = conversation.conversation as string
  chat.innerHTML = `<div data-said="x">${renderToStaticMarkup(createElement(Markdown, { text, onRun: () => {} }))}</div>`
  document.body.append(chat)
  return chat
}

function find(root: Node, words: string, from: Text | null = null): { node: Text; at: number } {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let started = from === null
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (!started) {
      started = node === from
      if (!started) continue
    }
    const at = node.data.indexOf(words)
    if (at >= 0) return { node, at }
  }
  throw new Error(`No "${words}" in ${root.textContent}`)
}

/** From the start of `from` to the end of `to`, like a drag. */
function selected(root: Node, from: string, to: string): Range {
  const start = find(root, from)
  const end = find(root, to, start.node)
  const range = document.createRange()
  range.setStart(start.node, start.at)
  range.setEnd(end.node, end.at + to.length)
  return range
}

/** From the start of `from` to the very start of `to`, like a triple click on what is before `to`. */
function upTo(root: Node, from: string, to: string): Range {
  const start = find(root, from)
  const end = find(root, to, start.node)
  const range = document.createRange()
  range.setStart(start.node, start.at)
  range.setEnd(end.node, end.at)
  return range
}

const all = (root: Element) => copiedOfBlocks(blocksOfElement(root))

test('an address with Burmese letters is copied once, with its letters, also as the words of a link', () => {
  const said = drawn('ဒီမှာ ဖတ်ပါ https://my.wikipedia.org/wiki/မြန်မာ နောက်ထပ်')
  expect(all(said).plain).toBe('ဒီမှာ ဖတ်ပါ https://my.wikipedia.org/wiki/မြန်မာ နောက်ထပ်')
  // Only the address, to share it.
  expect(copiedOf(selected(said, 'https://', 'မြန်မာ'))?.plain).toBe('https://my.wikipedia.org/wiki/မြန်မာ')
  const named = drawn('[ဝီကီ](https://my.wikipedia.org/wiki/မြန်မာ)')
  const copied = all(named)
  expect(copied.plain).toBe('ဝီကီ (https://my.wikipedia.org/wiki/မြန်မာ)')
  // The HTML keeps the address that works everywhere.
  expect(copied.html).toContain('<a href="https://my.wikipedia.org/wiki/%E1%80%99')
  // %-codes that mean something in an address stay.
  expect(all(drawn('[the file](https://example.com/a%20b?x=1%2F2)')).plain).toBe(
    'the file (https://example.com/a%20b?x=1%2F2)',
  )
})

test('part of a link is the letters that are selected; all of it gets its address', () => {
  const said = drawn('See [the docs page](https://example.com/docs) and https://example.com/a/b/c here.')
  expect(copiedOf(selected(said, 'docs', 'page'))?.plain).toBe('docs page')
  expect(copiedOf(selected(said, 'the docs', 'page'))?.plain).toBe('the docs page (https://example.com/docs)')
  const address = find(said, 'https://example.com/a')
  const domain = document.createRange()
  domain.setStart(address.node, address.at + 'https://'.length)
  domain.setEnd(address.node, address.at + 'https://example.com'.length)
  expect(copiedOf(domain)?.plain).toBe('example.com')
  expect(all(said).plain).toBe('See the docs page (https://example.com/docs) and https://example.com/a/b/c here.')
  // A drag that stops a few letters short of the end of an address.
  const short = drawn('The page is https://example.com/a/b/c now.')
  const start = find(short, 'The')
  const end = find(short, 'https://')
  const range = document.createRange()
  range.setStart(start.node, 0)
  range.setEnd(end.node, end.at + 'https://example.com/a/b/'.length)
  expect(copiedOf(range)?.plain).toBe('The page is https://example.com/a/b/')
  // As the chat shows them.
  expect(all(drawn('Open www.example.com today.')).plain).toBe('Open www.example.com today.')
  expect(all(drawn('Write to me@example.com today.')).plain).toBe('Write to me@example.com today.')
})

test('a selection that only reaches the edge of a table, a row or a cell adds none of it', () => {
  const prices = drawn('Prices below.\n\n| Item | Price |\n| --- | --- |\n| Hosting | 10 |')
  const above = copiedOf(upTo(prices, 'Prices', 'Item'))
  expect(above?.plain).toBe('Prices below.')
  expect(above?.html).not.toContain('<table>')
  const rows = drawn('| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |')
  const row = copiedOf(upTo(rows, '1', '3'))
  expect(row?.plain).toBe('1\t2')
  expect(row?.html).toBe('<meta charset="utf-8"><table><tr><td>1</td><td>2</td></tr></table>')
  expect(copiedOf(upTo(rows, '1', '2'))?.plain).toBe('1')
  // Starting at the end of the words of a cell.
  const cell = find(prices, 'Hosting')
  const after = document.createRange()
  after.setStart(cell.node, cell.at + 'Hosting'.length)
  after.setEnd(find(prices, '10').node, 2)
  expect(copiedOf(after)?.plain).toBe('10')
  // An empty cell that the selection goes through stays, so that the columns stay in their places.
  expect(all(drawn('| | Price |\n| --- | --- |\n| Hosting | 10 |')).plain).toBe('\tPrice\nHosting\t10')
})

test('a point under a point keeps the sign of the point it is in', () => {
  const questions = drawn(['2. Domain အသစ် ဝယ်မလား?', '   - ရှိပြီးသားဆိုရင် နာမည်ပို့ပေးပါ', '3. ဘယ်နေ့ စချင်လဲ?'].join('\n'))
  expect(copiedOf(selected(questions, 'ရှိပြီး', 'စချင်'))?.plain).toBe('2. - ရှိပြီးသားဆိုရင် နာမည်ပို့ပေးပါ\n3. ဘယ်နေ့ စချင်')
  const only = drawn(['1. first', '2. - nested a', '   - nested b', '3. third'].join('\n'))
  expect(all(only).plain).toBe('1. first\n2. - nested a\n  - nested b\n3. third')
})

test('headings keep the level of the Markdown in the HTML', () => {
  const copied = all(drawn('# Title\n\n## Part\n\n### Small\n\nWords.'))
  expect(copied.plain).toBe('Title\n\nPart\n\nSmall\n\nWords.')
  expect(copied.html).toBe('<meta charset="utf-8"><h1>Title</h1><h2>Part</h2><h3>Small</h3><p>Words.</p>')
})

test('a selection that runs out of the chat is cut at its edge; one around the whole page is left to the browser', () => {
  const chat = drawn('- one\n- two')
  const dock = document.createElement('div')
  dock.innerHTML = '<p>The composer comes back once you answer.</p>'
  document.body.append(dock)
  chat.addEventListener('copy', (event) => copySelection(event as ClipboardEvent, chat))
  const copy = (range: Range, target: Node) => {
    const selection = document.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    const data = new Map<string, string>()
    const event = new Event('copy', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', {
      value: { setData: (type: string, value: string) => data.set(type, value) },
    })
    target.dispatchEvent(event)
    return { handled: event.defaultPrevented, plain: data.get('text/plain') }
  }
  const out = document.createRange()
  out.setStart(find(chat, 'one').node, 0)
  out.setEnd(find(dock, 'composer').node, 4)
  expect(copy(out, find(chat, 'one').node.parentElement as Element)).toEqual({ handled: true, plain: '- one\n- two' })
  const into = document.createRange()
  into.setStart(document.body, 0)
  into.setEnd(find(chat, 'two').node, 3)
  expect(copy(into, find(chat, 'two').node.parentElement as Element)).toEqual({ handled: true, plain: '- one\n- two' })
  // Like ⌘A: neither end is in the chat.
  const page = document.createRange()
  page.selectNodeContents(document.body)
  expect(copy(page, find(chat, 'one').node.parentElement as Element).handled).toBe(false)
})

test('the HTML of anything an agent may write holds only structure', () => {
  document.body.innerHTML = [
    '<div id="c">',
    '<p>a <script>alert(1)</script><style>p{color:red}</style>',
    '<img src="https://tracker.example/pixel.gif" alt="pic" onerror="alert(2)">',
    '<a href="javascript:alert(3)">js</a> <a href=" JaVaScRiPt:alert(4)">js2</a>',
    '<a href="data:text/html,<script>alert(5)</script>">data</a>',
    '<a href=\'https://x.example/"onmouseover="alert(6)\'>quote</a>',
    '<a href="https://ok.example/?q=<b>&amp;r=1" onclick="alert(7)">ok</a>',
    '<b onclick="alert(8)" style="color:red" class="x">bold</b>',
    '<iframe src="https://evil.example"></iframe><svg><text>svgtext</text></svg>',
    '&lt;script&gt;text&lt;/script&gt;</p>',
    '<table><tr><td onclick="alert(9)">c</td></tr></table>',
    '<ol start="5&quot; onclick=&quot;x"><li>five</li></ol>',
    '</div>',
  ].join('')
  const { html } = all(document.getElementById('c') as Element)
  const parsed = new DOMParser().parseFromString(html, 'text/html')
  const structure = new Set(['HTML', 'HEAD', 'BODY', 'META', 'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI'])
  for (const tag of ['PRE', 'CODE', 'TABLE', 'TBODY', 'TR', 'TH', 'TD', 'BLOCKQUOTE', 'A', 'STRONG', 'EM', 'DEL', 'BR'])
    structure.add(tag)
  const other: string[] = []
  for (const element of parsed.querySelectorAll('*')) {
    if (!structure.has(element.tagName)) other.push(element.tagName)
    for (const { name, value } of element.attributes) {
      const allowed =
        (name === 'href' && /^(https?:|mailto:)/i.test(value)) ||
        name === 'start' ||
        (element.tagName === 'META' && name === 'charset')
      if (!allowed) other.push(`${element.tagName}[${name}=${value}]`)
    }
  }
  expect(other).toEqual([])
})

test('Burmese with zero-width letters, emoji and right-to-left words stays byte for byte, also in part', () => {
  const words = 'မြန်​မာ‌စာ‍ 👩🏽‍💻 שלום עולם ‏x ﻿y'
  const said = drawn(`- ${words}\n- next`)
  expect(all(said).plain.split('\n')[0]).toBe(`- ${words}`)
  const text = find(said, 'မာ').node
  const range = document.createRange()
  range.setStart(text, text.data.indexOf('မာ'))
  range.setEnd(text, text.data.indexOf('‌'))
  expect(copiedOf(range)?.plain).toBe('မာ')
})

/** The whole of a chat, selected, as `Conversation` draws it. */
function chatOf(blocks: Block[]): string | undefined {
  document.body.innerHTML = renderToStaticMarkup(
    createElement(Conversation, {
      blocks,
      nameOf: () => ({ name: 'Claude A', account: null }),
      turn: null,
      folder: null,
      onContinue: null,
      skills: [{ name: 'code-review', description: 'Reviews code' }],
      onOpenSkill: () => {},
    }),
  )
  const range = document.createRange()
  range.selectNodeContents(document.body.firstElementChild as Element)
  return copiedOf(range)?.plain
}

test('the line of a skill, numbers, times and arrows of the chat are no words of what was said', () => {
  expect(
    chatOf([
      { type: 'text', key: 'x1', text: 'First I look at the code.' },
      {
        type: 'skill',
        key: 's1',
        name: 'code-review',
        uses: [
          { id: 'a', ok: true },
          { id: 'b', ok: true },
        ],
      },
      { type: 'skill', key: 's2', name: 'unknown-skill', uses: [{ id: 'c', ok: true }] },
      {
        type: 'activity',
        key: 'a1',
        tools: [{ id: 't1', kind: 'read', title: 'src/a.ts', ok: true }],
        checks: [],
        review: null,
      },
      { type: 'text', key: 'x2', text: 'It looks fine.' },
    ] as Block[]),
  ).toBe('First I look at the code.\n\nIt looks fine.')
  const at = new Date('2026-12-10T14:15:00').getTime()
  expect(
    chatOf([
      {
        type: 'member',
        key: 'm1',
        line: { at, member: 3, title: 'Login page', kind: 'said', text: 'The login page works.' },
      },
      {
        type: 'member',
        key: 'm2',
        line: { at, member: 3, title: 'Login page', kind: 'answered', question: 'Merge it?', answer: 'Yes' },
      },
    ] as Block[]),
  ).toBe('Login page\n\nThe login page works.\n\nMerge it? → Yes')
  // In one line: a few words of it, or all of it.
  const chat = document.body.firstElementChild as Element
  expect(copiedOf(selected(chat, 'Merge', 'it?'))?.plain).toBe('Merge it?')
  expect(copiedOf(selected(chat, 'it?', 'Yes'))?.plain).toBe('Merge it? → Yes')
  const asked = Date.now() - 60_000
  expect(
    chatOf([
      { type: 'answer', key: 'q1', decisionId: 'd1', question: 'Which colour?', answer: 'Blue', at: asked },
      { type: 'answer', key: 'q2', decisionId: 'd2', question: 'Which size?', answer: 'Large', at: asked },
    ]),
  ).toBe('1. Which colour?\nBlue\n\n2. Which size?\nLarge')
})

const DECISION = {
  id: '00000000-0000-4000-8000-000000000001',
  chatId: '00000000-0000-4000-8000-000000000002',
  turnId: '00000000-0000-4000-8000-000000000003',
  accountId: '00000000-0000-4000-8000-000000000004',
  status: 'waiting',
  answer: null,
  createdAt: Date.now() - 5000,
  answeredAt: null,
  byVecdo: false,
  byDecider: false,
  deciding: false,
  trash: null,
  about: null,
  multiple: false,
  also: [],
}

/** A decision card, copied whole. */
function cardOf(decision: Record<string, unknown>, folded = false): string {
  document.body.innerHTML = renderToStaticMarkup(
    createElement(DecisionCard, {
      decision: { ...DECISION, ...decision } as unknown as Parameters<typeof DecisionCard>[0]['decision'],
      account: 'Claude A',
      task: 'Login page',
      position: 1,
      count: 1,
      onMove: () => {},
      onAnswer: async () => true,
      folded,
      onFold: () => {},
    }),
  )
  return all(document.body.firstElementChild as Element).plain
}

test('a decision card copies its question and its options as points, without its buttons', () => {
  expect(
    cardOf({
      category: 'question',
      title: 'Which colour should the button be?',
      detail: 'The design shows both.',
      options: [
        { label: 'Blue', description: 'like the links' },
        { label: 'Ember', description: null },
      ],
    }),
  ).toBe('Which colour should the button be?\n\nThe design shows both.\n\n- Blue\n- Ember')
  // Folded while the user reads, it is its question.
  expect(
    cardOf(
      {
        category: 'question',
        title: 'Which colour should the button be?',
        detail: 'The design shows both.',
        options: [{ label: 'Blue', description: null }],
      },
      true,
    ),
  ).toBe('Which colour should the button be?')
  const permission = cardOf({
    category: 'command',
    title: 'Run a command',
    detail: 'rm -rf node_modules && pnpm install',
    about: 'Installs the packages again',
    options: [
      { label: 'Allow once', description: null },
      { label: 'Always allow', description: null },
      { label: 'No', description: null },
    ],
  })
  expect(permission).toContain('Installs the packages again')
  for (const button of ['Allow once', 'Always allow', 'Don’t allow', 'Show all', 'Hide the command'])
    expect(permission).not.toContain(button)
})

test('a question with pictures copies its options and what its turn showed as words, without View or labels', () => {
  const file = (id: number, name: string, mediaType = 'image/png') => ({
    id: `00000000-0000-4000-8000-00000000010${id}`,
    ...{ name, mediaType, size: 70 },
  })
  const asked = (options: unknown[], shown: Parameters<typeof DecisionCard>[0]['shown']) => {
    document.body.innerHTML = renderToStaticMarkup(
      createElement(DecisionCard, {
        decision: {
          ...DECISION,
          ...{ category: 'question', title: 'Which checkout should it be?', detail: null, options },
        } as unknown as Parameters<typeof DecisionCard>[0]['decision'],
        ...{ account: 'Claude A', task: 'Checkout', position: 1, count: 1 },
        ...{ onMove: () => {}, onAnswer: async () => true, folded: false, onFold: () => {} },
        shown,
        read: async () => ({ mediaType: 'image/png', data: '' }),
      }),
    )
    return all(document.body.firstElementChild as Element).plain
  }
  const flow = { file: file(3, 'flow.pdf', 'application/pdf'), title: null, from: null }
  // Pictures on the options: the options as points, like those without pictures, and the rest that was shown.
  const choices = [
    { label: 'Dark', description: 'like the app', picture: file(1, 'dark.png') },
    { label: 'Light', description: null, picture: file(2, 'light.png') },
  ]
  expect(asked(choices, [flow])).toBe('Which checkout should it be?\n\n- Dark\n- Light\n\nflow.pdf')
  // Pictures shown before it asked: what they show and the names of the files, and the options.
  const before = [{ file: file(4, 'dark.png'), title: 'Checkout, dark', from: null }, flow]
  const plain = [
    { label: 'Dark', description: null },
    { label: 'Light', description: null },
  ]
  expect(asked(plain, before)).toBe('Which checkout should it be?\n\nCheckout, dark\n\nflow.pdf\n\n- Dark\n- Light')
})

function Label() {
  return createElement('span', null, useOptionKey() ? 'Copy as Markdown' : 'Copy')
}

test('⌥ counts as the keys and the pointer say, also when its keyup never came', async () => {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  await act(async () => root.render(createElement(Label)))
  const fire = (event: Event) =>
    act(() => {
      window.dispatchEvent(event)
    })
  await fire(new KeyboardEvent('keydown', { key: 'Alt', altKey: true }))
  expect(holder.textContent).toBe('Copy as Markdown')
  // Let go of while a menu of macOS had the keys: the pointer moves without it.
  await fire(new MouseEvent('pointermove', { altKey: false }))
  expect(holder.textContent).toBe('Copy')
  await fire(new MouseEvent('pointerdown', { altKey: true }))
  expect(holder.textContent).toBe('Copy as Markdown')
  await fire(new Event('blur'))
  expect(holder.textContent).toBe('Copy')
  await act(async () => root.unmount())
})

test('Copy at the end of a turn says what ⌥ does only while the pointer is on it, in the keys of the computer', async () => {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  const blocks: Block[] = [
    { type: 'text', key: 'x1', text: 'Done with **it**.' },
    { type: 'worked', key: 'w1', ms: 499_000 },
  ]
  await act(async () =>
    root.render(
      createElement(Conversation, {
        blocks,
        nameOf: () => ({ name: 'Claude A', account: null }),
        turn: null,
        folder: null,
        onContinue: null,
      }),
    ),
  )
  const copy = [...holder.querySelectorAll('button')].find((button) => button.textContent === 'Copy') as HTMLElement
  expect(copy.title).toBe('What it said, ready to paste into any app. ⌥-click copies the Markdown.')
  const fire = (target: EventTarget, event: Event) =>
    act(() => {
      target.dispatchEvent(event)
    })
  // ⌥ typed in the composer, like for –, changes no Copy of the chat.
  await fire(window, new KeyboardEvent('keydown', { key: 'Alt', altKey: true }))
  expect(copy.textContent).toBe('Copy')
  await fire(copy, new MouseEvent('pointerover', { bubbles: true, altKey: true }))
  expect(copy.textContent).toBe('Copy as Markdown')
  await fire(copy, new MouseEvent('pointerout', { bubbles: true, relatedTarget: holder }))
  expect(copy.textContent).toBe('Copy')
  await fire(window, new KeyboardEvent('keyup', { key: 'Alt', altKey: false }))
  await act(async () => root.unmount())
  // Outside a Mac it is Alt.
  expect(keysOf('⌥', false)).toBe('Alt')
  expect(`${keysOf('⌥', false)}-click`).toBe('Alt-click')
  expect(keysOf('⌥⌘K', false)).toBe('Alt+Ctrl+K')
  expect(keysOf('⌥', true)).toBe('⌥')
})

test('a wake-up of Vecdo is its own quiet line, which opens the tasks it tells of, and never a message of the user', async () => {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  const ids = [crypto.randomUUID(), crypto.randomUUID()] as const
  const woke = {
    tasks: [
      { kind: 'task.finished', workspaceId: ids[0], chatId: ids[0], name: 'Docs', detail: null },
      {
        kind: 'task.asks',
        workspaceId: ids[1],
        chatId: ids[1],
        name: 'Tests',
        detail: 'Which runner? — Vitest · Jest',
      },
    ],
  }
  const blocks: Block[] = [
    {
      type: 'user',
      key: 'u1',
      id: 'u1',
      text: 'Vecdo woke you. This message is from Vecdo.',
      about: null,
      at: 0,
      byVecdo: true,
      woke,
    },
  ]
  const opened: string[] = []
  await act(async () =>
    root.render(
      createElement(Conversation, {
        blocks,
        nameOf: () => ({ name: 'Claude A', account: null }),
        turn: null,
        folder: null,
        onContinue: null,
        onOpenTask: (workspaceId: string) => opened.push(workspaceId),
      }),
    ),
  )
  const line = holder.querySelector('button[aria-expanded]') as HTMLElement
  expect(line.textContent).toContain('Vecdo woke this chat: 1 task finished, 1 asks')
  // What the agent was sent is not drawn as words of the user: no bubble, and nothing to copy as theirs.
  expect(holder.textContent).not.toContain('Vecdo woke you.')
  expect(holder.querySelector(`.${conversation.bubble}`)).toBeNull()
  expect(line.getAttribute('aria-expanded')).toBe('false')
  await act(async () => line.click())
  expect(line.getAttribute('aria-expanded')).toBe('true')
  const rows = [...holder.querySelectorAll<HTMLElement>('button[title="Open this task by itself"]')]
  expect(rows.map((row) => row.textContent)).toEqual([
    'DocsfinishedOpen',
    'Testsasks: Which runner? — Vitest · JestOpen',
  ])
  await act(async () => rows[1]?.click())
  expect(opened).toEqual([ids[1]])
  expect(holder.textContent).toContain('Written by Vecdo from its database.')
  await act(async () => root.unmount())
})

// From the re-review of 3774bfe: addresses that keep their %-codes, the edges of parts that say their own words, a drag
// from the chat into the card of a question, and letters of an address that do not show.

const ENCODED = 'https://my.wikipedia.org/wiki/%E1%80%99%E1%80%BC%E1%80%94%E1%80%BA%E1%80%99%E1%80%AC'

test('an address written with its %-codes, or with letters Markdown %-codes, is copied once, as written', () => {
  const said = drawn(`Read ${ENCODED} first.`)
  expect(all(said).plain).toBe(`Read ${ENCODED} first.`)
  const address = find(said, 'https://')
  const only = document.createRange()
  only.setStart(address.node, address.at)
  only.setEnd(address.node, address.at + ENCODED.length)
  expect(copiedOf(only)?.plain).toBe(ENCODED)
  for (const written of [
    'https://example.com/caf%C3%A9',
    'https://example.com/api?filter[status]=open',
    'https://fonts.googleapis.com/css?family=Roboto|Open+Sans',
    'https://example.com/{id}',
    'https://example.com/a^b',
  ])
    expect(all(drawn(`Open ${written} now.`)).plain).toBe(`Open ${written} now.`)
  // In a message of the user too.
  const bubble = chatElement([
    { type: 'user', key: 'u1', text: `ဒီ link ကိုကြည့်ပါ ${ENCODED}`, about: null, at: Date.now() - 7_200_000 },
  ]).querySelector('p') as Element
  const range = document.createRange()
  range.selectNodeContents(bubble)
  expect(copiedOf(range)?.plain).toBe(`ဒီ link ကိုကြည့်ပါ ${ENCODED}`)
})

test('an address with a %-code that is no letter is copied once too, as written', () => {
  for (const written of [
    // Cut off in the middle of a letter, with Burmese letters after it.
    'https://example.com/%E1%80/မြန်မာ',
    // No code at all, and a cut one with small letters at the end.
    'https://example.com/%zz/မြန်မာ?q=%e1%80',
    // A cut one right before a whole letter.
    'https://example.com/%E1%80%E1%80%99/မြန်မာ',
    'https://example.com/caf%C3/100%/a%2fb/မြန်မာ',
  ])
    expect(all(drawn(`See ${written} now.`)).plain).toBe(`See ${written} now.`)
  // The ။ that ends the sentence is not of the address, like after any other address.
  const said = drawn('ဒီမှာ ဖတ်ပါ https://example.com/%E1%80/မြန်မာ။')
  expect(said.querySelector('a')?.textContent).toBe('https://example.com/%E1%80/မြန်မာ')
  expect(all(said).plain).toBe('ဒီမှာ ဖတ်ပါ https://example.com/%E1%80/မြန်မာ။')
  // Two addresses that differ are both there, as before.
  expect(all(drawn('[https://good.example/%E1%80/a](https://evil.example/%E1%80/a)')).plain).toBe(
    'https://good.example/%E1%80/a (https://evil.example/%E1%80/a)',
  )
})

test('an address before the ။ of its sentence leads where it leads as written, also with a % that is no code', () => {
  // Markdown codes a % by itself as %25. Read back for the link without the ။, it was another address: /100%/.
  for (const [written, leads, tip] of [
    ['https://example.com/100%/x', 'https://example.com/100%25/x', 'https://example.com/100%25/x'],
    ['https://example.com/100%/%E1%80', 'https://example.com/100%25/%E1%80', 'https://example.com/100%25/%E1%80'],
    ['https://example.com/a', 'https://example.com/a', 'https://example.com/a'],
    ['https://my.wikipedia.org/wiki/မြန်မာ', ENCODED, 'https://my.wikipedia.org/wiki/မြန်မာ'],
  ] as const) {
    for (const end of ['။', '၊', '.', '?!']) {
      const said = drawn(`ဒီမှာ ဖတ်ပါ ${written}${end}`)
      const link = said.querySelector('a') as HTMLAnchorElement
      expect(link.getAttribute('href')).toBe(leads)
      // As it was written, on the screen and in a copy, once.
      expect(link.textContent).toBe(written)
      expect(all(said).plain).toBe(`ဒီမှာ ဖတ်ပါ ${written}${end}`)
      expect(all(said).html).toContain(`<a href="${leads}">${written}</a>${end}`)
    }
    // Its tip says where it leads, in letters, the same before ။ and ၊, where the chat ends the address itself, as
    // before a full stop, where Markdown does.
    for (const end of ['။', '၊', '.']) expect(drawn(`${written}${end}`).querySelector('a')?.title).toBe(tip)
  }
})

test('an address with a code that is read and one that is not still ends before the ။ of its sentence', () => {
  // The words and the address are the same address, written with %20 in both. Read back, the words have a space
  // where the address as it is read has one too, and the code that was cut off stays in both.
  for (const written of [
    'https://example.com/a%20b/%E1%80',
    'https://example.com/a%20b',
    'https://example.com/a%20b/100%/x',
    'https://example.com/q?x=%5Ba%5D&y=%E1%80',
  ]) {
    for (const end of ['။', '၊']) {
      const said = drawn(`ဒီမှာ ဖတ်ပါ ${written}${end} နောက်စာ`)
      const link = said.querySelector('a') as HTMLAnchorElement
      // The link is the address, as it was written, and leads there; the ။ is the sentence's.
      expect(link.textContent).toBe(written)
      expect(link.getAttribute('href')).toBe(written.replace('100%/', '100%25/'))
      expect(link.title).toBe(written.replace('100%/', '100%25/'))
      expect(all(said).plain).toBe(`ဒီမှာ ဖတ်ပါ ${written}${end} နောက်စာ`)
    }
  }
  // Words that are another address than where the link leads are no address written in a sentence: as before.
  const other = drawn('[https://example.com/a%20b။](https://example.com/a%2520c)')
  expect(other.querySelector('a')?.textContent).toBe('https://example.com/a%20b။')
  expect(other.querySelector('a')?.getAttribute('href')).toBe('https://example.com/a%2520c')
})

test('the tip of a link says where it leads in letters, and keeps the codes of what does not show', () => {
  const tip = (markdown: string) => drawn(markdown).querySelector('a')?.title
  // An address that the chat does not end itself, like before a full stop or a space: its letters, not their codes.
  expect(tip('ဖတ်ပါ https://my.wikipedia.org/wiki/မြန်မာ. နောက်စာ')).toBe('https://my.wikipedia.org/wiki/မြန်မာ')
  expect(tip('ဖတ်ပါ https://my.wikipedia.org/wiki/မြန်မာ နောက်စာ')).toBe('https://my.wikipedia.org/wiki/မြန်မာ')
  expect(tip('[ဝီကီ](https://my.wikipedia.org/wiki/မြန်မာ)')).toBe('https://my.wikipedia.org/wiki/မြန်မာ')
  // It still leads to the coded address.
  expect(drawn('[ဝီကီ](https://my.wikipedia.org/wiki/မြန်မာ)').querySelector('a')?.getAttribute('href')).toBe(ENCODED)
  // Codes that mean something in an address stay, and so do letters that do not show or turn the words around.
  expect(tip('[the file](https://example.com/a%20b?x=1%2F2)')).toBe('https://example.com/a%20b?x=1%2F2')
  expect(tip('[invoice](https://files.example/%E2%80%AEfdp.exe)')).toBe('https://files.example/%E2%80%AEfdp.exe')
  expect(tip('[report](https://example.com/my%C2%A0report.pdf)')).toBe('https://example.com/my%C2%A0report.pdf')
  // A code that was cut off stays as it is.
  expect(tip('[x](https://example.com/%E1%80/a)')).toBe('https://example.com/%E1%80/a')
})

test('the tip of a link never has a letter that does not show or that turns the words around, however it came', () => {
  const tip = (root: ParentNode) => root.querySelector('a')?.title
  /** Words as they were written, like a message of the user or the words of a card of what is left to them. */
  const linked = (text: string) => {
    const words = document.createElement('p')
    words.innerHTML = renderToStaticMarkup(createElement(Linked, { text }))
    return words
  }
  for (const [unseen, codes] of [
    // Turns the words after it around: `fdp.exe` reads as `exe.pdf`.
    ['\u202E', '%E2%80%AE'],
    ['\u2066', '%E2%81%A6'],
    ['\u2067', '%E2%81%A7'],
    ['\u2068', '%E2%81%A8'],
    ['\u2069', '%E2%81%A9'],
    // Do not show: a zero width space, a Hangul filler, which is a letter, and the blank of Braille, which is a sign.
    ['\u200B', '%E2%80%8B'],
    ['\u3164', '%E3%85%A4'],
    ['\u2800', '%E2%A0%80'],
  ] as const) {
    const written = `https://files.example/${unseen}fdp.exe`
    const safe = `https://files.example/${codes}fdp.exe`
    // In an answer: with words of its own, by itself, before a full stop, and before ။ and ၊, where the chat ends it.
    expect(tip(drawn(`[invoice](${written})`))).toBe(safe)
    expect(tip(drawn(`[invoice](${safe})`))).toBe(safe)
    for (const end of [' now', '. Now', '။ နောက်စာ', '၊ နောက်စာ', '။', ')။']) {
      const said = drawn(`See ${written}${end}`)
      // The words stay as they were written, and it leads where it led.
      expect(said.querySelector('a')?.textContent).toBe(written)
      expect(said.querySelector('a')?.getAttribute('href')).toBe(safe)
      expect(tip(said)).toBe(safe)
    }
    // In words as they were written, where the address has the letter itself and no codes.
    for (const end of ['', ' now', '.', '။', '၊ နောက်စာ']) {
      const said = linked(`See ${written}${end}`)
      expect(said.querySelector('a')?.textContent).toBe(written)
      expect(tip(said)).toBe(safe)
    }
    expect(tip(linked(`See ${safe}။`))).toBe(safe)
  }
  // Letters that show stay letters around it, in an answer and in words as they were written.
  expect(tip(drawn('ဖတ်ပါ https://my.wikipedia.org/wiki/မြန်\u200Bမာ။'))).toBe(
    'https://my.wikipedia.org/wiki/မြန်%E2%80%8Bမာ',
  )
  expect(tip(linked('ဖတ်ပါ https://my.wikipedia.org/wiki/မြန်\u200Bမာ။'))).toBe(
    'https://my.wikipedia.org/wiki/မြန်%E2%80%8Bမာ',
  )
  expect(tip(linked('ဖတ်ပါ https://my.wikipedia.org/wiki/မြန်မာ။'))).toBe('https://my.wikipedia.org/wiki/မြန်မာ')
})

test('the address after the words of a link keeps the codes of letters that do not show or turn the words around', () => {
  expect(all(drawn('[invoice](https://files.example/%E2%80%AEfdp.exe)')).plain).toBe(
    'invoice (https://files.example/%E2%80%AEfdp.exe)',
  )
  expect(all(drawn('[report](https://example.com/my%C2%A0report.pdf)')).plain).toBe(
    'report (https://example.com/my%C2%A0report.pdf)',
  )
  expect(all(drawn('[x](https://example.com/a%E2%80%A8b%E2%80%8Bc)')).plain).toBe(
    'x (https://example.com/a%E2%80%A8b%E2%80%8Bc)',
  )
  // A letter that does not show though it is a letter, like a Hangul filler, and one among letters that show.
  expect(all(drawn('[x](https://example.com/a%E3%85%A4b)')).plain).toBe('x (https://example.com/a%E3%85%A4b)')
  expect(all(drawn('[ဝီကီ](https://my.wikipedia.org/wiki/မြန်%E2%80%8Bမာ)')).plain).toBe(
    'ဝီကီ (https://my.wikipedia.org/wiki/မြန်%E2%80%8Bမာ)',
  )
  // Burmese letters and their marks show.
  expect(all(drawn('[ဝီကီ](https://my.wikipedia.org/wiki/မြန်မာ)')).plain).toBe('ဝီကီ (https://my.wikipedia.org/wiki/မြန်မာ)')
})

/** A chat as `Conversation` draws it, in the page. */
function chatElement(blocks: Block[]): Element {
  document.body.innerHTML = renderToStaticMarkup(
    createElement(Conversation, {
      blocks,
      nameOf: () => ({ name: 'Claude A', account: null }),
      turn: null,
      folder: null,
      onContinue: null,
    }),
  )
  return document.body.firstElementChild as Element
}

/** The texts of an element, in order. */
function textsOf(root: Node): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const out: Text[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) out.push(node as Text)
  return out
}

/** From the start of `from` to the very first position of an element, like a triple click on what is before it. */
function toStartOf(root: Element, from: string, element: Element): Range {
  const start = find(root, from)
  const range = document.createRange()
  range.setStart(start.node, start.at)
  range.setEnd(textsOf(element)[0] as Text, 0)
  return range
}

test('a part that says its own words says them only when some of its words are selected, not when only its edge is', () => {
  const now = Date.now()
  const answers = chatElement([
    { type: 'answer', key: 'q1', decisionId: 'd1', question: 'Which colour?', answer: 'Blue', at: now - 60_000 },
    { type: 'answer', key: 'q2', decisionId: 'd2', question: 'Which size?', answer: 'Large', at: now - 60_000 },
  ])
  const rows = answers.querySelectorAll('[data-copy-text]')
  // Like a triple click on the answer of the first row.
  expect(copiedOf(toStartOf(answers, 'Blue', rows[1] as Element))?.plain).toBe('1. Which colour?\nBlue')
  // From the end of the first row into the second.
  const blue = find(answers, 'Blue')
  const size = find(answers, 'Which size')
  const back = document.createRange()
  back.setStart(blue.node, blue.at + 'Blue'.length)
  back.setEnd(size.node, size.at + 'Which size'.length)
  expect(copiedOf(back)?.plain).toBe('2. Which size?\nLarge')
  // An answer up to the start of a message with a folder, or a file.
  const messages = chatElement([
    { type: 'text', key: 'x1', text: 'Here is the plan.' },
    {
      type: 'user',
      key: 'u1',
      text: 'Look at it',
      about: null,
      at: now - 7_200_000,
      folders: [{ path: '/Users/me/shop', name: 'shop', files: 3, bytes: 100, more: false, entries: [] }],
    },
    { type: 'text', key: 'x2', text: 'Sure, reading it.' },
    {
      type: 'user',
      key: 'u2',
      text: 'And this one',
      about: null,
      at: now - 3_600_000,
      attachments: [{ id: 'f1', name: 'contract.pdf', mediaType: 'application/pdf', size: 1000 }],
    } as Block,
  ])
  const folder = messages.querySelector('[data-copy-text="/Users/me/shop"]') as Element
  const up = copiedOf(toStartOf(messages, 'Here', folder))
  expect(up?.plain).toBe('Here is the plan.')
  expect(up?.html).toBe('<meta charset="utf-8">Here is the plan.')
  const file = messages.querySelector('[data-copy-text="contract.pdf"]') as Element
  expect(copiedOf(toStartOf(messages, 'Sure', file))?.plain).toBe('Sure, reading it.')
  // From the end of the words of the folder card into the bubble under it.
  const last = textsOf(folder).at(-1) as Text
  const look = find(messages, 'Look at it')
  const into = document.createRange()
  into.setStart(last, last.data.length)
  into.setEnd(look.node, look.at + 4)
  expect(copiedOf(into)?.plain).toBe('Look')
  // A line of a main chat up to the start of an answered line.
  const at = new Date('2026-12-10T14:15:00').getTime()
  const main = chatElement([
    {
      type: 'member',
      key: 'm1',
      line: { at, member: 3, title: 'Login page', kind: 'said', text: 'The login page works.' },
    },
    {
      type: 'member',
      key: 'm2',
      line: { at, member: 3, title: 'Login page', kind: 'answered', question: 'Merge it?', answer: 'Yes' },
    },
  ] as Block[])
  const answered = main.querySelector('[data-copy-text]') as Element
  expect(copiedOf(toStartOf(main, 'The login', answered))?.plain).toBe('The login page works.')
})

test('a drag over the options of a question gives points', () => {
  document.body.innerHTML = renderToStaticMarkup(
    createElement(DecisionCard, {
      decision: {
        ...DECISION,
        category: 'question',
        title: 'Which colour should the button be?',
        detail: 'The design shows both.',
        options: [
          { label: 'Blue like the links', description: 'like the links' },
          { label: 'Ember', description: null },
          { label: 'Grey', description: null },
        ],
      } as unknown as Parameters<typeof DecisionCard>[0]['decision'],
      account: 'Claude A',
      task: 'Login page',
      position: 1,
      count: 1,
      onMove: () => {},
      onAnswer: async () => true,
      folded: false,
      onFold: () => {},
    }),
  )
  const card = document.body.firstElementChild as Element
  const blue = find(card, 'Blue')
  const grey = find(card, 'Grey')
  const range = document.createRange()
  range.setStart(blue.node, 0)
  range.setEnd(grey.node, 4)
  const copied = copiedOf(range)
  expect(copied?.plain).toBe('- Blue like the links\n- Ember\n- Grey')
  expect(copied?.html).toBe('<meta charset="utf-8"><ul><li>Blue like the links</li><li>Ember</li><li>Grey</li></ul>')
})

/**
 * The chat with a question under it, as TaskView draws them: the chat in its scroller; in the dock under it Latest, the
 * card and the composer. `copy` is ⌘C with a selection, as Chromium fires it: at where the selection starts.
 */
async function chatWithQuestion(folded: boolean) {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  await act(async () =>
    root.render(
      createElement(
        'div',
        null,
        createElement(
          'div',
          { id: 'scroll' },
          createElement(Conversation, {
            blocks: [{ type: 'text', key: 'x1', text: 'I need one answer before I go on.' }],
            nameOf: () => ({ name: 'Claude A', account: null }),
            turn: null,
            folder: null,
            onContinue: null,
          }),
        ),
        createElement(
          'div',
          { id: 'dock' },
          createElement('button', { type: 'button' }, 'Latest'),
          createElement(DecisionCard, {
            decision: {
              ...DECISION,
              category: 'question',
              title: 'Which colour should the button be?',
              detail: null,
              options: [
                { label: 'Blue', description: null },
                { label: 'Ember', description: null },
              ],
            } as unknown as Parameters<typeof DecisionCard>[0]['decision'],
            account: 'Claude A',
            task: 'Login page',
            position: 1,
            count: 1,
            onMove: () => {},
            onAnswer: async () => true,
            onStop: () => {},
            folded,
            onFold: () => {},
          }),
          createElement('div', { contentEditable: true, suppressContentEditableWarning: true }, 'a draft of mine'),
        ),
      ),
    ),
  )
  const copy = async (range: Range) => {
    document.getSelection()?.removeAllRanges()
    document.getSelection()?.addRange(range)
    const data = new Map<string, string>()
    const event = new Event('copy', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', {
      value: { setData: (type: string, value: string) => data.set(type, value) },
    })
    const start = range.startContainer
    await act(() => {
      ;(start.nodeType === 3 ? start.parentElement : (start as Element))?.dispatchEvent(event)
    })
    return { handled: event.defaultPrevented, plain: data.get('text/plain') }
  }
  /** From `from` up to the letter `end` of `to`. */
  const drag = (from: string, to: string, end: number) => {
    const range = document.createRange()
    range.setStart(find(holder, from).node, find(holder, from).at)
    range.setEnd(find(holder, to).node, find(holder, to).at + end)
    return range
  }
  return { holder, copy, drag, close: () => act(async () => root.unmount()) }
}

test('a drag from the chat that ends on the name on the folded line of a question copies none of the question', async () => {
  const { copy, drag, close } = await chatWithQuestion(true)
  const answer = 'I need one answer before I go on.'
  const both = `${answer}\n\nWhich colour should the button be?`
  // A little too far: onto "Claude" at the start of the line. Only the name is selected there, not the question.
  expect(await copy(drag('I need', 'Claude A', 6))).toEqual({ handled: true, plain: answer })
  expect(await copy(drag('I need', ' asks you', ' asks you'.length))).toEqual({ handled: true, plain: answer })
  // Into the question: the line is its question, all of it, as it may be cut off on the screen.
  expect(await copy(drag('I need', 'Which colour', 5))).toEqual({ handled: true, plain: both })
  // Over the question, onto what comes after it on the line.
  expect(await copy(drag('I need', 'Stop the task', 4))).toEqual({ handled: true, plain: both })
  expect(await copy(drag('I need', 'Show', 4))).toEqual({ handled: true, plain: both })
  // From the name over the question: the question was selected.
  expect((await copy(drag('Claude A', 'Which colour', 5))).plain).toBe('Which colour should the button be?')
  // From what comes after the question on: none of it was.
  expect(await copy(drag('Stop the task', 'a draft', 7))).toEqual({ handled: false, plain: undefined })
  // Only the name, or only a button: the browser copies the letters that are selected.
  expect(await copy(drag('Claude A', 'Claude A', 6))).toEqual({ handled: false, plain: undefined })
  expect(await copy(drag('Stop the task', 'Stop the task', 4))).toEqual({ handled: false, plain: undefined })
  await close()
})

test('a drag from the chat into the card of a question under it copies both, and nothing of the composer', async () => {
  const { holder, copy, close } = await chatWithQuestion(false)
  const start = find(holder, 'I need')
  const title = find(holder, 'Which colour')
  const toQuestion = document.createRange()
  toQuestion.setStart(start.node, 0)
  toQuestion.setEnd(title.node, title.node.data.length)
  expect(await copy(toQuestion)).toEqual({
    handled: true,
    plain: 'I need one answer before I go on.\n\nWhich colour should the button be?',
  })
  // Past the card into the composer: all of the card, none of the draft.
  const draft = find(holder, 'a draft')
  const past = document.createRange()
  past.setStart(start.node, 0)
  past.setEnd(draft.node, 7)
  expect(await copy(past)).toEqual({
    handled: true,
    plain: 'I need one answer before I go on.\n\nWhich colour should the button be?\n\n- Blue\n- Ember',
  })
  await close()
})

// From the merge of #179 into #166: the card of what is left to the user in a copy of the chat, and Copy at the end of
// a turn whose answer shows what the user decides in that card.

const THING = {
  what: 'Merge PR #12 into dev',
  why: 'merging is always yours',
  leaning: 'Merge now',
  reason: 'every check is green',
  sure: 80,
  options: [
    { label: 'Merge now', means: 'It goes into dev at once', leaning: true },
    { label: 'Wait', means: '' },
  ],
  point: null,
}

/** The chat with these blocks, drawn by react-dom, which the card needs for what it keeps. */
async function chatDrawn(
  blocks: Block[],
  more: { secrets?: SecretActions } = {},
): Promise<{ chat: Element; done: () => Promise<void> }> {
  // The card does more after it is drawn, like keeping the focus, which act() then waits for.
  const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  flags.IS_REACT_ACT_ENVIRONMENT = true
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  await act(async () =>
    root.render(
      createElement(Conversation, {
        blocks,
        nameOf: () => ({ name: 'Claude A', account: null }),
        turn: null,
        folder: null,
        onContinue: null,
        onAnswers: async () => {},
        ...more,
      }),
    ),
  )
  const done = async () => {
    await act(async () => root.unmount())
    flags.IS_REACT_ACT_ENVIRONMENT = undefined
  }
  return { chat: holder.firstElementChild as Element, done }
}

test('the card of what is left to the user copies its thing, why and options as points, without its buttons', async () => {
  const things: CardLeft = {
    items: [THING, { ...THING, what: 'Delete the old branch', leaning: null, reason: '', sure: null, options: [] }],
    next: 'The task waits for your answers.',
    decisionId: null,
  }
  const card = { type: 'left', key: 'l1', id: 'c1', turnId: 't1', left: things, text: '' } as const
  const { chat, done } = await chatDrawn([
    { type: 'text', key: 'x1', text: 'The pull request is ready.' },
    { ...card, open: true, answered: null, source: 'decider' },
  ])
  const range = document.createRange()
  range.selectNodeContents(chat)
  const copied = copiedOf(range)
  expect(copied?.plain).toBe(
    [
      'The pull request is ready.',
      'Left to you',
      'Merge PR #12 into dev',
      'Why it is yours: merging is always yours',
      '- Merge now · Recommended · 80% sure\n  It goes into dev at once\n- Wait',
      'every check is green',
    ].join('\n\n'),
  )
  expect(copied?.html).toContain(
    '<ul><li>Merge now · Recommended · 80% sure<br>It goes into dev at once</li><li>Wait</li></ul>',
  )
  for (const chrome of ['The Decider', 'Previous', 'Skip', 'Your answers go together', 'Send the answers', 'Change'])
    expect(copied?.plain).not.toContain(chrome)
  // Letters inside an option are copied as they are, like in any line; a drag over options gives them as points.
  const now = find(chat, 'Merge now', find(chat, 'Why it is yours').node)
  const part = document.createRange()
  part.setStart(now.node, 2)
  part.setEnd(now.node, 6)
  expect(copiedOf(part)?.plain).toBe('rge')
  const wait = find(chat, 'Wait', now.node)
  const options = document.createRange()
  options.setStart(now.node, 2)
  options.setEnd(wait.node, 2)
  expect(copiedOf(options)?.plain).toBe('- Merge now · Recommended · 80% sure\n  It goes into dev at once\n- Wait')
  await done()

  // Answered, without Change; once dealt with, its quiet line, without Show.
  keep('c2', { answers: ['Merge now', null] })
  const answered = await chatDrawn([{ ...card, id: 'c2', open: true, answered: null, source: 'decider' }])
  const back = [...answered.chat.querySelectorAll('button')].find(
    (button) => button.getAttribute('aria-label') === 'Previous',
  )
  await act(async () => (back as HTMLElement).click())
  const whole = document.createRange()
  whole.selectNodeContents(answered.chat)
  expect(copiedOf(whole)?.plain).toBe(
    'Left to you\n\nMerge PR #12 into dev\n\nWhy it is yours: merging is always yours\n\nAnswered: Merge now',
  )
  await answered.done()
  const quiet = await chatDrawn([{ ...card, id: 'c3', open: false, answered: null, source: 'decider' }])
  const line = document.createRange()
  line.selectNodeContents(quiet.chat)
  const words = quiet.chat.querySelector('[role="status"]')?.getAttribute('data-copy-text')
  expect(words).toMatch(/^Left to you · /)
  expect(copiedOf(line)?.plain).toBe(words)
  await quiet.done()
})

// The same at the end of a line as at its start (PR #197): a button after the words of a line is none of its words.

test('a drag that only reaches the button at the end of a line with its own words copies none of the line', async () => {
  // The folder of a message, with its files: the user selects their words under the card, a little too far up.
  const messages = chatElement([
    {
      type: 'user',
      key: 'u1',
      text: 'Look at it',
      about: null,
      at: Date.now() - 7_200_000,
      folders: [
        {
          path: '/Users/me/shop',
          name: 'shop',
          files: 3,
          bytes: 100,
          more: false,
          entries: [{ name: 'README.md', folder: false, size: 100 }],
        },
      ],
    },
  ] as Block[])
  const between = (root: Element, from: string, start: number, to: string, end: number) => {
    const range = document.createRange()
    range.setStart(find(root, from).node, find(root, from).at + start)
    range.setEnd(find(root, to).node, find(root, to).at + end)
    return range
  }
  expect(copiedOf(between(messages, 'Files', 0, 'Look at it', 4))?.plain).toBe('Look')
  expect(copiedOf(between(messages, 'Files', 2, 'Look at it', 10))?.plain).toBe('Look at it')
  // From its name or its path on, the card was selected: it is its path.
  expect(copiedOf(between(messages, 'shop', 2, 'Look at it', 4))?.plain).toBe('/Users/me/shop\n\nLook')
  // Inside the card, the letters as they are, and none of the button.
  const inside = copiedOf(between(messages, 'shop', 0, 'Files', 3))?.plain
  expect(inside).toMatch(/^shop\n\n\/Users\/me\/shop · 3 files/)
  expect(inside).not.toContain('Fil')

  // The quiet line of what was left to the user, with Show at its end.
  const things: CardLeft = { items: [THING], next: 'The task waits for your answers.', decisionId: null }
  const { chat, done } = await chatDrawn([
    { type: 'text', key: 'x1', text: 'The pull request is ready.' },
    {
      type: 'left',
      key: 'l1',
      id: 'c9',
      turnId: 't1',
      left: things,
      text: '',
      open: false,
      answered: null,
      source: 'decider',
    },
    { type: 'text', key: 'x2', text: 'Thanks, going on.' },
  ])
  const words = chat.querySelector('[role="status"]')?.getAttribute('data-copy-text')
  expect(words).toMatch(/^Left to you · /)
  expect(copiedOf(between(chat, 'Show', 0, 'Thanks', 6))?.plain).toBe('Thanks')
  expect(copiedOf(between(chat, 'Show', 2, 'Thanks', 17))?.plain).toBe('Thanks, going on.')
  // Over its words, onto Show: the line.
  expect(copiedOf(between(chat, 'The pull', 0, 'Show', 2))?.plain).toBe(`The pull request is ready.\n\n${words}`)
  expect(copiedOf(between(chat, 'Left to you', 5, 'Thanks', 6))?.plain).toBe(`${words}\n\nThanks`)
  await done()
})

test('Copy at the end of a turn has what the user decides, also when the card under the answer shows it', async () => {
  let written: Record<string, Blob> | null = null
  vi.stubGlobal(
    'ClipboardItem',
    class {
      constructor(data: Record<string, Blob>) {
        written = data
      }
    },
  )
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { write: async () => {}, writeText: async () => {} },
  })
  const status = '```vecdo-status\n{"done":["The button is blue"],"decide":["Merge PR #12 into dev"]}\n```'
  const text = `I changed the button.\n\n${status}`
  const copyOf = async (blocks: Block[]) => {
    written = null
    const { chat, done } = await chatDrawn(blocks)
    const copy = [...chat.querySelectorAll('button')].find((button) => button.textContent === 'Copy') as HTMLElement
    await act(async () => copy.click())
    const plain = await (written as Record<string, Blob> | null)?.['text/plain']?.text()
    await done()
    return plain
  }
  const point = { ...THING, point: 'Merge PR #12 into dev' }
  const agentCard: Block = {
    type: 'left',
    key: 'x1:agent',
    id: 'x1:agent',
    turnId: 't1',
    left: { items: [point], next: 'Optional', decisionId: null },
    text: '',
    open: true,
    answered: null,
    source: 'agent',
  }
  const worked = { type: 'worked', key: 'w1', ms: 1000 } as const
  const both = 'I changed the button.\n\nDone\n\n- The button is blue\n\nYour decision\n\n- Merge PR #12 into dev'
  // Its point shows in the card, not in the answer: Copy still has it, after the answer, where the card is.
  expect(
    await copyOf([{ type: 'text', key: 'x1', text, card: { id: 'x1:agent', apart: true } }, agentCard, worked]),
  ).toBe(both)
  // Shown in the answer, like in older chats, it is copied once.
  expect(await copyOf([{ type: 'text', key: 'x1', text }, worked])).toBe(both)
  vi.unstubAllGlobals()
})

// Where #179 meets the secrets of a task: a 🔑 in the words of a message and the card of a kept secret, in a copy of
// the chat. Its name goes along, the chip too for Vecdo's composers, and never a value.

const CHAT = '44444444-4444-4444-8444-444444444444'
/** No secret of anyone: only what the test shows as one. */
const VALUE = 'not-a-real-value-0123456789'

test('a 🔑 in the words of a message is copied as its name, and as its chip for the composers of Vecdo', async () => {
  const chip: Chip = {
    k: 'secret',
    chatId: CHAT,
    name: 'stripe-test-key',
    path: `/home/me/vecdo/secrets/${CHAT}/stripe-test-key`,
  }
  const sent = outgoing(textOf(['Use ', chip, ' for checkout']))
  const message: Block = { type: 'user', key: 'u1', text: sent.words, about: null, at: Date.now(), chips: sent.chips }
  const secrets: SecretActions = { chatId: CHAT, reveal: async () => VALUE, where: async () => chip.path }
  const { chat, done } = await chatDrawn([message, { type: 'text', key: 'x1', text: 'Done.' }], { secrets })
  const copied = copiedOf(selected(chat, 'Use', 'checkout'))
  expect(copied?.plain).toBe('Use 🔑 stripe-test-key for checkout')
  expect(copied?.html).toBe('<meta charset="utf-8">Use 🔑 stripe-test-key for checkout')
  // The composers of Vecdo get the chip back, whole, as the composer that wrote it would have copied it.
  expect(partsOfClip(copied?.clip ?? '')).toEqual(['Use ', chip, ' for checkout'])
  // Other apps never get where its file is, and nobody gets a value.
  for (const part of [copied?.plain, copied?.html]) {
    expect(part).not.toContain('secrets/')
    expect(part).not.toContain('read the file')
  }
  expect(JSON.stringify(copied)).not.toContain(VALUE)
  // The same from a copy event of the chat, like ⌘C.
  const range = selected(chat, 'Use', 'checkout')
  document.getSelection()?.addRange(range)
  const data = new Map<string, string>()
  const event = new Event('copy', { bubbles: true, cancelable: true }) as ClipboardEvent
  Object.defineProperty(event, 'clipboardData', {
    value: { setData: (type: string, text: string) => data.set(type, text) },
  })
  Object.defineProperty(event, 'target', { value: range.startContainer })
  expect(copySelection(event, chat)).toBe(true)
  expect(data.get('text/plain')).toBe('Use 🔑 stripe-test-key for checkout')
  expect(partsOfClip(data.get(CLIP_TYPE) ?? '')).toEqual(['Use ', chip, ' for checkout'])
  // Copy under the message: what the chat shows.
  let written = ''
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (text: string) => {
        written = text
      },
    },
  })
  const copy = [...chat.querySelectorAll('button')].find((button) => button.textContent === 'Copy') as HTMLElement
  await act(async () => copy.click())
  expect(written).toBe('Use 🔑 stripe-test-key for checkout')
  await done()

  // A chat that does not know the task of the secret, like one that is only read: its name still goes, as words.
  const read = await chatDrawn([message])
  expect(read.chat.querySelector('[data-chip]')).toBeNull()
  const words = copiedOf(selected(read.chat, 'Use', 'checkout'))
  expect(words?.plain).toBe('Use 🔑 stripe-test-key for checkout')
  expect(words?.clip).toBeNull()
  await read.done()

  // Words that say nothing of where the file is, like of a message that was written elsewhere: the same.
  const bare: Block = {
    ...message,
    text: 'Use stripe-test-key now',
    chips: [{ at: 4, length: 15, secret: 'stripe-test-key' }],
  }
  const other = await chatDrawn([bare], { secrets })
  const name = copiedOf(selected(other.chat, 'Use', 'now'))
  expect(name?.plain).toBe('Use 🔑 stripe-test-key now')
  expect(name?.clip).toBeNull()
  await other.done()
})

test('the card of a kept secret is copied as its name and what it is for: never its buttons, nor its value while it shows', async () => {
  const secrets: SecretActions = { chatId: CHAT, reveal: async () => VALUE, where: async () => null }
  const { chat, done } = await chatDrawn(
    [
      { type: 'text', key: 'x1', text: 'I kept the key.' },
      { type: 'secret', key: 's1', name: 'stripe-test-key', note: 'the test key of Stripe', by: 'agent' },
      { type: 'secret', key: 's2', name: 'db-password', note: '', by: 'user' },
      { type: 'text', key: 'x2', text: 'Next step.' },
    ],
    { secrets },
  )
  const whole = () => {
    const range = document.createRange()
    range.selectNodeContents(chat)
    return copiedOf(range)
  }
  const hidden = [
    'I kept the key.',
    '🔑 stripe-test-key (hidden) · the test key of Stripe',
    '🔑 db-password (hidden)',
    'Next step.',
  ].join('\n\n')
  expect(whole()?.plain).toBe(hidden)
  expect(whole()?.clip).toBeNull()
  // While its value shows, the copy of the chat is the same.
  const show = [...chat.querySelectorAll('button')].find((button) => button.textContent === 'Show') as HTMLElement
  await act(async () => show.click())
  expect(chat.textContent).toContain(VALUE)
  expect(whole()?.plain).toBe(hidden)
  expect(JSON.stringify(whole())).not.toContain(VALUE)
  for (const chrome of ['Show', 'Hide', 'hides in', 'kept by the agent', 'from you'])
    expect(whole()?.plain).not.toContain(chrome)
  // A drag from the answer above into the card, and one that only reaches its edge.
  expect(copiedOf(selected(chat, 'I kept', 'stripe-test-key'))?.plain).toBe(
    'I kept the key.\n\n🔑 stripe-test-key (hidden) · the test key of Stripe',
  )
  const card = chat.querySelector('[aria-label="Secret stripe-test-key"]') as Element
  expect(copiedOf(toStartOf(chat, 'I kept', card))?.plain).toBe('I kept the key.')
  // Only the shown value alone, selected by the user, is its value; a drag over its row has no timer and no buttons.
  const value = find(card, VALUE)
  const alone = document.createRange()
  alone.selectNodeContents(value.node)
  expect(copiedOf(alone)?.plain).toBe(VALUE)
  const row = document.createRange()
  row.selectNodeContents(value.node.parentElement?.parentElement as Element)
  const inRow = copiedOf(row)?.plain ?? ''
  expect(inRow.split(/\s+/)).toEqual(['stripe-test-key', VALUE])
  await done()
})

// What an agent handed over with an answer, see `Delivered.tsx`: a copy gives each thing in a line with its whole path
// or its address, like the terminal prints it, and not the short words of its row.

const GUIDE = {
  id: '6f1c2a5e-3b7d-4c8a-9e0f-1a2b3c4d5e6f',
  name: 'guide.pdf',
  mediaType: 'application/pdf',
  size: 120_000,
}
const HANDED_OVER = handedOverOf('ဖိုင်နဲ့ link များ', [
  { kind: 'file', file: GUIDE, from: '/work/shop/docs/guide.pdf', title: 'လမ်းညွှန်' },
  { kind: 'folder', from: '/work/shop/docs/shots', title: null },
  { kind: 'link', url: 'https://github.com/acme/shop/pull/31', title: 'Pull request #31' },
  { kind: 'page', name: 'plan', title: 'The plan', artifactKind: 'html' },
  { kind: 'missing', named: 'docs/gone.pdf', title: null },
])
const HANDED_LINES = [
  '- လမ်းညွှန်: /work/shop/docs/guide.pdf',
  '- /work/shop/docs/shots',
  '- Pull request #31: https://github.com/acme/shop/pull/31',
  '- The plan (a page, in the app)',
  '- docs/gone.pdf (not found)',
]
/** As Markdown: a path as code and an address as a link, so that nothing in them is read as Markdown. */
const HANDED_MARKDOWN = [
  '- လမ်းညွှန်: `/work/shop/docs/guide.pdf`',
  '- `/work/shop/docs/shots`',
  '- Pull request #31: <https://github.com/acme/shop/pull/31>',
  '- The plan (a page, in the app)',
  '- docs/gone.pdf (not found)',
]
const GUIDE_STATUS = '```vecdo-status\n{"done":["The guide is written"]}\n```'

test('what the agent handed over is copied with a line for each thing, with its whole path or its address', () => {
  const chat = document.createElement('div')
  chat.className = conversation.conversation as string
  const answer = createElement(Markdown, { text: `It works now.\n\n${GUIDE_STATUS}`, handedOver: HANDED_OVER })
  chat.innerHTML = `<div data-said="x">${renderToStaticMarkup(answer)}</div>`
  document.body.append(chat)
  // The whole answer, like Copy at the end of its turn: the list is the last group of its status.
  const whole = copiedOfBlocks(blocksOfElement(chat.querySelector('[data-said]') as Element))
  expect(whole.plain).toBe(
    ['It works now.', 'Done', '- The guide is written', 'ဖိုင်နဲ့ link များ', HANDED_LINES.join('\n')].join('\n\n'),
  )
  expect(whole.html).toContain('<li>Pull request #31: https://github.com/acme/shop/pull/31</li>')
  // Neither how many there are, nor a button, nor the short words of a row.
  expect(whole.plain).not.toMatch(/Open|Preview|Show in|117 KB|github\.com\/acme\/shop\/pull\/31\n- github/)
  // A drag that ends in the list has the rows that it reaches, each whole.
  expect(copiedOf(selected(chat, 'The guide is', 'shots'))?.plain).toBe(
    ['- The guide is written', 'ဖိုင်နဲ့ link များ', HANDED_LINES.slice(0, 2).join('\n')].join('\n\n'),
  )
  // Only the button of a row is nothing of what was handed over.
  const open = [...chat.querySelectorAll('button span')].find((span) => span.textContent === 'Open') as Element
  const button = document.createRange()
  button.selectNodeContents(open)
  expect(copiedOf(button)).toBeNull()
})

test('Copy at the end of a turn has what the answer handed over, in its status or in a card of its own, also with ⌥', async () => {
  let written: Record<string, Blob> | null = null
  let markdownWritten: string | null = null
  vi.stubGlobal(
    'ClipboardItem',
    class {
      constructor(data: Record<string, Blob>) {
        written = data
      }
    },
  )
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      write: async () => {},
      writeText: async (text: string) => {
        markdownWritten = text
      },
    },
  })
  const copyOf = async (blocks: Block[]) => {
    written = null
    markdownWritten = null
    const { chat, done } = await chatDrawn(blocks)
    const copy = [...chat.querySelectorAll('button')].find((button) => button.textContent === 'Copy') as HTMLElement
    await act(async () => copy.click())
    const plain = await (written as Record<string, Blob> | null)?.['text/plain']?.text()
    await act(async () => {
      copy.dispatchEvent(new MouseEvent('click', { bubbles: true, altKey: true }))
    })
    await done()
    return { plain, markdown: markdownWritten }
  }
  const worked = { type: 'worked', key: 'w1', ms: 1000 } as const
  const lines = HANDED_LINES.join('\n')
  const points = HANDED_MARKDOWN.join('\n')
  // In the card of its status, as its last group.
  const inStatus = await copyOf([
    { type: 'text', key: 'x1', text: `The guide is **ready**.\n\n${GUIDE_STATUS}`, handedOver: HANDED_OVER },
    worked,
  ])
  expect(inStatus.plain).toBe(
    ['The guide is ready.', 'Done', '- The guide is written', 'ဖိုင်နဲ့ link များ', lines].join('\n\n'),
  )
  expect(inStatus.markdown).toBe(
    ['The guide is **ready**.', '**Done**\n- The guide is written', `**ဖိုင်နဲ့ link များ**\n${points}`].join('\n\n'),
  )
  // After an answer without a status it is a card of its own, and still what the agent said in that turn.
  const own = await copyOf([
    { type: 'text', key: 'x1', text: 'The guide is **ready**.' },
    { type: 'delivered', key: 'd1', handedOver: HANDED_OVER },
    worked,
  ])
  expect(own.plain).toBe(['The guide is ready.', 'ဖိုင်နဲ့ link များ', lines].join('\n\n'))
  expect(own.markdown).toBe(['The guide is **ready**.', `**ဖိုင်နဲ့ link များ**\n${points}`].join('\n\n'))
  // A turn that only handed something over, without a word, has that to copy.
  const only = await copyOf([{ type: 'delivered', key: 'd1', handedOver: HANDED_OVER }, worked])
  expect(only.plain).toBe(['ဖိုင်နဲ့ link များ', lines].join('\n\n'))
  expect(only.markdown).toBe(`**ဖိုင်နဲ့ link များ**\n${points}`)
  // What an agent wrote stays words: nothing in a title or a name is read as Markdown.
  const odd = handedOverOf('*Files* [v2]', [
    { kind: 'file', file: GUIDE, from: '/work/my_app/`out`/_draft_.pdf', title: 'The **final** one' },
    { kind: 'missing', named: '[gone](x).pdf', title: null },
    // Nor does a title become a heading, a point of its own, struck words or a sign of HTML.
    { kind: 'link', url: 'https://example.com/a', title: '# Results of #31' },
    { kind: 'link', url: 'https://example.com/b', title: '1. First ~~old~~ &lt;b&gt;' },
    { kind: 'link', url: 'https://example.com/c', title: '- R&D, 1.5 times - faster' },
  ])
  expect((await copyOf([{ type: 'delivered', key: 'd2', handedOver: odd }, worked])).markdown).toBe(
    [
      '**\\*Files\\* \\[v2\\]**',
      '- The \\*\\*final\\*\\* one: `` /work/my_app/`out`/_draft_.pdf ``',
      '- \\[gone\\](x).pdf (not found)',
      '- \\# Results of #31: <https://example.com/a>',
      '- 1\\. First \\~\\~old\\~\\~ \\&lt;b\\&gt;: <https://example.com/b>',
      '- \\- R\\&D, 1.5 times - faster: <https://example.com/c>',
    ].join('\n'),
  )
  vi.unstubAllGlobals()
})
