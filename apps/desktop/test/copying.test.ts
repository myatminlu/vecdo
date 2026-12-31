// @vitest-environment jsdom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, test } from 'vitest'
import { CLIP_TYPE, partsOfClip } from '../src/renderer/composer/chips.ts'
import { KnownPulls, Pulls } from '../src/renderer/state/pulls.ts'
import { blocksOfElement, copiedOf, copiedOfBlocks, copySelection, markdownOf } from '../src/renderer/task/copying.ts'
import { Markdown } from '../src/renderer/task/Markdown.tsx'

// What copying from the chat gives, on the Markdown of the chat as the app draws it, with the spaces of Markdown.module.css.

afterEach(() => {
  document.body.innerHTML = ''
  document.getSelection()?.removeAllRanges()
})

/** An answer of an agent as the chat draws it. `pulls`: the pull requests that Vecdo knows. */
function drawn(markdown: string, pulls: KnownPulls | null = null): HTMLElement {
  const answer = createElement(Markdown, { text: markdown, onRun: () => {} })
  document.body.innerHTML = renderToStaticMarkup(createElement(Pulls, { value: pulls }, answer))
  const root = document.body.firstElementChild as HTMLElement
  // The spaces of Markdown.module.css: paragraphs keep their lines, lists and quotes do not.
  for (const element of root.querySelectorAll<HTMLElement>('p')) element.style.whiteSpace = 'pre-wrap'
  for (const element of root.querySelectorAll<HTMLElement>('ul, ol, blockquote')) element.style.whiteSpace = 'normal'
  for (const element of root.querySelectorAll<HTMLElement>('pre')) element.style.whiteSpace = 'pre'
  return root
}

/** Where some words are in an element: their text and where they start in it. */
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

/** A selection from the start of `from` to the end of `to`, like a drag of the mouse. */
function selected(root: Node, from: string, to: string): Range {
  const start = find(root, from)
  const end = find(root, to, start.node)
  const range = document.createRange()
  range.setStart(start.node, start.at)
  range.setEnd(end.node, end.at + to.length)
  return range
}

const plainOf = (range: Range) => copiedOf(range)?.plain
const whole = (root: Element) => copiedOfBlocks(blocksOfElement(root))

/** An answer like the owner copied: a heading, prices as points, numbered questions, in Burmese and English. */
const ANSWER = [
  '## ဈေးနှုန်း (Pricing)',
  '',
  'အခုလက်ရှိ ဈေးနှုန်းတွေက ဒီလိုပါ —',
  '',
  '- **Hosting** — လစဉ် ၁၀,၀၀၀ ကျပ်',
  '- Domain (`.com`) — နှစ်စဉ် ၂၅,၀၀၀ ကျပ်',
  '- Maintenance: [ဈေးနှုန်းစာရင်း](https://example.com/prices)',
  '',
  'မေးခွန်းတွေ —',
  '',
  '1. Hosting ကို လစဉ်ပေးမလား၊ နှစ်စဉ်ပေးမလား?',
  '2. Domain အသစ် ဝယ်မလား?',
  '   - ရှိပြီးသားဆိုရင် နာမည်ပို့ပေးပါ',
  '3. ဘယ်နေ့ စချင်လဲ?',
].join('\n')

test('a whole answer becomes words ready for any app: points with "- ", numbers, no Markdown, blank lines between parts', () => {
  const copied = whole(drawn(ANSWER))
  expect(copied.plain).toBe(
    [
      'ဈေးနှုန်း (Pricing)',
      '',
      'အခုလက်ရှိ ဈေးနှုန်းတွေက ဒီလိုပါ —',
      '',
      '- Hosting — လစဉ် ၁၀,၀၀၀ ကျပ်',
      '- Domain (.com) — နှစ်စဉ် ၂၅,၀၀၀ ကျပ်',
      '- Maintenance: ဈေးနှုန်းစာရင်း (https://example.com/prices)',
      '',
      'မေးခွန်းတွေ —',
      '',
      '1. Hosting ကို လစဉ်ပေးမလား၊ နှစ်စဉ်ပေးမလား?',
      '2. Domain အသစ် ဝယ်မလား?',
      '  - ရှိပြီးသားဆိုရင် နာမည်ပို့ပေးပါ',
      '3. ဘယ်နေ့ စချင်လဲ?',
    ].join('\n'),
  )
  // Clean HTML: only the structure, no classes, colours or fonts.
  expect(copied.html).toBe(
    [
      '<meta charset="utf-8">',
      '<h2>ဈေးနှုန်း (Pricing)</h2>',
      '<p>အခုလက်ရှိ ဈေးနှုန်းတွေက ဒီလိုပါ —</p>',
      '<ul><li><strong>Hosting</strong> — လစဉ် ၁၀,၀၀၀ ကျပ်</li><li>Domain (<code>.com</code>) — နှစ်စဉ် ၂၅,၀၀၀ ကျပ်</li>',
      '<li>Maintenance: <a href="https://example.com/prices">ဈေးနှုန်းစာရင်း</a></li></ul>',
      '<p>မေးခွန်းတွေ —</p>',
      '<ol><li>Hosting ကို လစဉ်ပေးမလား၊ နှစ်စဉ်ပေးမလား?</li>',
      '<li>Domain အသစ် ဝယ်မလား?<ul><li>ရှိပြီးသားဆိုရင် နာမည်ပို့ပေးပါ</li></ul></li><li>ဘယ်နေ့ စချင်လဲ?</li></ol>',
    ].join(''),
  )
  expect(copied.html).not.toMatch(/class=|style=|font|color/)
  expect(copied.clip).toBeNull()
})

test('Burmese is copied byte for byte: no normalizing, and zero-width and no-break spaces stay where they are', () => {
  // A zero-width space, a zero-width non-joiner, a no-break space and letters that Unicode could also write otherwise.
  const words = 'မြန်​မာ‌ စာ လုံး ဤ ဪ ဿ'
  const copied = whole(drawn(`- ${words}\n- next`))
  expect(copied.plain).toBe(`- ${words}\n- next`)
  expect(Buffer.from(copied.plain.split('\n')[0] ?? '').equals(Buffer.from(`- ${words}`))).toBe(true)
  expect(copied.html).toContain(words)
})

test('ordered lists keep their real numbers, also from their start, and nested lists go in by two spaces a level', () => {
  const root = drawn(
    [
      '3. three',
      '4. four',
      '   - four a',
      '     1. deep',
      '   - four b',
      '5. five',
      '',
      '- [x] done',
      '- [ ] open',
    ].join('\n'),
  )
  expect(whole(root).plain).toBe(
    ['3. three', '4. four', '  - four a', '    1. deep', '  - four b', '5. five', '', '- ☑ done', '- ☐ open'].join(
      '\n',
    ),
  )
  expect(whole(root).html).toContain('<ol start="3"><li>three</li>')
})

test('a selection keeps the signs of the points it reaches, also when it starts in the middle of one', () => {
  const root = drawn(
    ['1. first', '2. second', '3. third point', '4. fourth point', '   - under it', '5. fifth'].join('\n'),
  )
  // From the middle of point 3 into point 4: their own numbers.
  expect(plainOf(selected(root, 'point', 'fourth'))).toBe('3. point\n4. fourth')
  // Into the points under it, which go in.
  expect(plainOf(selected(root, 'fourth', 'under'))).toBe('4. fourth point\n  - under')
  expect(copiedOf(selected(root, 'fourth', 'under'))?.html).toContain('<ol start="4">')
  // Words inside one point are only the words.
  expect(plainOf(selected(root, 'hir', 'poi'))).toBe('hird poi')
  // From a paragraph into a list and on.
  const mixed = drawn(['Before the list.', '', '- one', '- two', '', 'After it.'].join('\n'))
  expect(plainOf(selected(mixed, 'list', 'After'))).toBe('list.\n\n- one\n- two\n\nAfter')
})

test('headings, marks, links and line breaks lose their Markdown and keep their words and lines', () => {
  const root = drawn(
    [
      '# Title',
      '',
      '**bold**, *em*, `code`, ~~gone~~ and ***both***.',
      'A second line of the same paragraph.',
      '',
      'See [the docs](https://example.com/docs), https://example.com/a and <mailto:me@example.com>.',
    ].join('\n'),
  )
  expect(whole(root).plain).toBe(
    [
      'Title',
      '',
      'bold, em, code, gone and both.',
      'A second line of the same paragraph.',
      '',
      // As the chat shows the address, with "mailto:".
      'See the docs (https://example.com/docs), https://example.com/a and mailto:me@example.com.',
    ].join('\n'),
  )
  const { html } = whole(root)
  expect(html).toContain('<h1>Title</h1>')
  expect(html).toContain('<strong>bold</strong>, <em>em</em>, <code>code</code>, <del>gone</del>')
  expect(html).toContain('<em><strong>both</strong></em>.<br>A second line')
  expect(html).toContain('See <a href="https://example.com/docs">the docs</a>, <a')
  expect(html).toContain('<a href="https://example.com/docs">the docs</a>')
  // Only addresses of the web and of mail are links in the HTML.
  document.body.innerHTML = '<p>a <a href="javascript:alert(1)">bad</a> and <a href="mailto:me@example.com">me</a></p>'
  const links = whole(document.body).html
  expect(links).not.toContain('javascript')
  expect(links).toContain('a bad and <a href="mailto:me@example.com">me</a>')
})

test('code blocks come as their plain lines with a blank line around them, without fences or the buttons', () => {
  const root = drawn(
    ['Run this:', '', '```bash', 'pnpm install', 'pnpm   test', '```', '', 'Then it works.'].join('\n'),
  )
  expect(whole(root).plain).toBe('Run this:\n\npnpm install\npnpm   test\n\nThen it works.')
  expect(whole(root).html).toContain('<pre><code>pnpm install\npnpm   test</code></pre>')
  // A selection inside the code is the code itself.
  expect(plainOf(selected(root, 'install', 'pnpm   t'))).toBe('install\npnpm   t')
})

test('tables come as rows of cells apart by tabs, so that a paste into Sheets or Excel fills the cells', () => {
  const root = drawn(
    ['| Item | ဈေး |', '| --- | ---: |', '| Hosting | **10,000** |', '| Domain name | 25,000 |'].join('\n'),
  )
  expect(whole(root).plain).toBe('Item\tဈေး\nHosting\t10,000\nDomain name\t25,000')
  expect(whole(root).html).toContain('<table><tr><th>Item</th><th>ဈေး</th></tr><tr><td>Hosting</td>')
  // Part of the table: the rows and cells it reaches.
  expect(plainOf(selected(root, 'Hosting', '25,000'))).toBe('Hosting\t10,000\nDomain name\t25,000')
})

test('quotes and the spaces of normal text read as they show, without signs', () => {
  const root = drawn(['> quoted   words', '> on two lines', '', 'after'].join('\n'))
  expect(whole(root).plain).toBe('quoted   words\non two lines\n\nafter')
  document.body.innerHTML = '<div>  many   spaces\n\nand <b> bold </b> words  </div>'
  expect(whole(document.body.firstElementChild as Element).plain).toBe('many spaces and bold words')
})

test('chips copy as their words for other apps and as chips for the composers of Vecdo, and files by their name', () => {
  const file = JSON.stringify({ k: 'file', id: 'f1', name: 'receipt.png' })
  const folder = JSON.stringify({ k: 'folder', path: '/Users/me/shop' })
  document.body.innerHTML = `<div class="bubble" style="white-space: pre-wrap">Look at <span data-chip='${file}'><span aria-hidden="true"></span><span>receipt…</span></span> and <span data-chip='${folder}'>shop</span>, please.</div><button data-copy-text="invoice.pdf">PDF invoice.pdf 2 KB Open</button>`
  const root = document.body
  const copied = copiedOf(selected(root, 'Look', 'please.'), { fromOf: () => null, home: '/Users/me' })
  expect(copied?.plain).toBe('Look at receipt.png and ~/shop, please.')
  expect(partsOfClip(copied?.clip ?? '')).toEqual([
    'Look at ',
    { k: 'file', id: 'f1', name: 'receipt.png' },
    ' and ',
    { k: 'folder', path: '/Users/me/shop' },
    ', please.',
  ])
  expect(whole(root).plain).toBe('Look at receipt.png and /Users/me/shop, please.\n\ninvoice.pdf')
})

test('a pull request that the chat shows as its number is copied with its address, as it was written', () => {
  const url = 'https://github.com/acme/shop/pull/12'
  const pulls = new KnownPulls()
  pulls.take([{ pulls: [{ number: 12, url, title: 'Refunds', is: 'green', at: 1 }] }] as never)
  const root = drawn(`See ${url}, [#12](${url}) and [the refunds](${url}).`, pulls)
  expect(root.querySelectorAll('svg')).toHaveLength(3)
  expect(whole(root).plain).toBe(`See ${url}, #12 (${url}) and the refunds (${url}).`)
  const link = (words: string) => `<a href="${url}">${words}</a>`
  expect(whole(root).html).toContain(`See ${link(url)}, ${link('#12')} and ${link('the refunds')}.`)
  // Also of a part of the sentence, and what stands before the number says nothing in a copy.
  expect(plainOf(selected(root, '#12', ', '))).toBe(`${url}, `)
  expect(plainOf(selected(root, 'the', 'refunds'))).toBe('the refunds')
})

test('parts that are no words of a message are left out of a selection, and copied by the browser on their own', () => {
  document.body.innerHTML = [
    '<div id="chat">',
    '<div><p>First answer.</p></div>',
    '<div data-copy="skip"><button>Ran 3 commands</button></div>',
    '<div><p>Second answer.</p><div class="metadata" data-copy="skip"><span>Just now</span><button>Copy</button></div></div>',
    '</div>',
  ].join('')
  const chat = document.getElementById('chat') as HTMLElement
  expect(plainOf(selected(chat, 'First', 'Copy'))).toBe('First answer.\n\nSecond answer.')
  expect(copiedOf(selected(chat, 'Ran', 'commands'))).toBeNull()
})

test('a copy in the chat puts the words and the HTML on the clipboard, and leaves fields and other places alone', () => {
  const root = drawn(ANSWER)
  const chat = document.createElement('div')
  document.body.replaceChildren(chat)
  chat.append(root)
  const field = document.createElement('textarea')
  document.body.append(field)
  chat.addEventListener('copy', (event) => copySelection(event as ClipboardEvent, chat))
  const copy = (target: EventTarget) => {
    const data = new Map<string, string>()
    const event = new Event('copy', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', {
      value: {
        setData: (type: string, value: string) => data.set(type, value),
        getData: (type: string) => data.get(type),
      },
    })
    target.dispatchEvent(event)
    return { data, prevented: event.defaultPrevented }
  }
  const selection = document.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(selected(root, 'Domain အသစ်', 'နာမည်'))
  const done = copy(find(root, 'Domain အသစ်').node)
  expect(done.prevented).toBe(true)
  expect(done.data.get('text/plain')).toBe('2. Domain အသစ် ဝယ်မလား?\n  - ရှိပြီးသားဆိုရင် နာမည်')
  expect(done.data.get('text/html')).toContain(
    '<ol start="2"><li>Domain အသစ် ဝယ်မလား?<ul><li>ရှိပြီးသားဆိုရင် နာမည်</li></ul></li></ol>',
  )
  expect(done.data.has(CLIP_TYPE)).toBe(false)
  // A field is copied as the field has it.
  const inField = copy(field)
  expect(inField.prevented).toBe(false)
  // Nothing selected: nothing to do.
  selection?.removeAllRanges()
  expect(copy(chat).prevented).toBe(false)
})

test('an answer with where the task stands copies that as words and, with ⌥, as Markdown points, never as its data', () => {
  const answer = [
    'ပြီးပါပြီ။',
    '',
    '```vecdo-status',
    '{"done": {"title": "ပြီးတာ", "items": ["Login page"]}, "decide": ["Merge it?"]}',
    '```',
  ].join('\n')
  expect(markdownOf(answer)).toBe('ပြီးပါပြီ။\n\n**ပြီးတာ**\n- Login page\n\n**Your decision**\n- Merge it?')
  // Without a status, as written; half written, as it is.
  expect(markdownOf('Just **words**.')).toBe('Just **words**.')
  expect(markdownOf('Words\n\n```vecdo-status\n{"done"')).toBe('Words\n\n```vecdo-status\n{"done"')
  // The card in the chat copies as its titles and points, without its counts and Reply.
  document.body.innerHTML = renderToStaticMarkup(createElement(Markdown, { text: answer, onReply: () => {} }))
  expect(whole(document.body.firstElementChild as Element).plain).toBe(
    'ပြီးပါပြီ။\n\nပြီးတာ\n\n- Login page\n\nYour decision\n\n- Merge it?',
  )
})
