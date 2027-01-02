import { askingPart, readStatus, type StatusSection, taskLink } from '@vecdo/protocol'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { agentLeft } from '../src/renderer/task/left.ts'
import { Markdown } from '../src/renderer/task/Markdown.tsx'
import { wordParts } from '../src/renderer/task/markdown.ts'

const drawn = (text: string) => renderToStaticMarkup(createElement(Markdown, { text, onRun: () => {} }))

test('all of the Markdown of agents is drawn: tables, task lists, nested lists, quotes and code', () => {
  const html = drawn(
    [
      '## Done',
      '',
      '| Feature | Limit |',
      '| --- | ---: |',
      '| Upload | **25 MB** |',
      '| Export | `xlsx` |',
      '',
      '- [x] login',
      '- [ ] logout',
      '  - nested',
      '',
      '1. first',
      '2. ~~second~~',
      '',
      '> said',
      '',
      '---',
      '',
      '```bash',
      'pnpm test',
      '```',
    ].join('\n'),
  )
  expect(html).toContain('<table')
  expect(html).toContain('<th')
  expect(html).toContain('Feature</th>')
  expect(html).toContain('<strong>25 MB</strong>')
  expect(html).toContain('<code>xlsx</code>')
  expect(html).toMatch(/<input[^>]*type="checkbox"[^>]*checked/)
  expect(html).toContain('<ul')
  expect(html).toMatch(/<li>[\s\S]*nested/)
  expect(html).toContain('<ol')
  expect(html).toContain('<del>second</del>')
  expect(html).toContain('<blockquote')
  expect(html).toContain('<hr')
  expect(html).toContain('pnpm test</pre>')
  expect(html).toContain('>Run</button>')
  expect(html).toMatch(/<h3[^>]*>Done<\/h3>/)
})

test('links open in the browser, an address ends before its full stop, and nothing of HTML or the web is loaded', () => {
  const html = drawn(
    'See https://example.com/a။ and [docs](https://example.com/docs). <script>alert(1)</script> ![logo](https://example.com/logo.png) [x](javascript:alert(1))',
  )
  expect(html).toContain('href="https://example.com/a"')
  expect(html).not.toContain('href="https://example.com/a။"')
  expect(html).toContain('href="https://example.com/docs"')
  expect(html).not.toContain('<script')
  expect(html).not.toContain('<img')
  expect(html).not.toContain('javascript:')
})

test('what is only to read leads nowhere: no address, no name of a task and no picture of it can be opened', () => {
  const task = taskLink('Prices', '240e1a2b-0000-4000-8000-000000000000')
  const text = [
    `See [the page](https://example.com/a), https://example.com/b, ${task} and [a file](file:///etc/hosts).`,
    '![logo](https://example.com/logo.png) <b>bold</b> **strong**',
    '```vecdo-status\n{ "done": { "title": "Done", "items": ["All of it"] } }\n```',
  ].join('\n\n')
  const html = renderToStaticMarkup(createElement(Markdown, { text, plain: true }))
  for (const never of ['<a ', '<img', 'href=', 'src=', 'file:///', '<b>']) expect(html, never).not.toContain(never)
  for (const words of ['the page', 'https://example.com/b', 'Prices', 'a file', '<strong>strong</strong>'])
    expect(html, words).toContain(words)
  // A status is no checklist of Vecdo there, but what was written.
  expect(html).toContain('&quot;done&quot;')
})

test('the status at the end of an answer is a checklist, with Reply on what the user decides', () => {
  const status = {
    done: { title: 'ဘာတွေပြီးသွားပြီလဲ', items: ['Login page'] },
    running: { title: 'ဘာတွေလုပ်နေလဲ', items: [] },
    decide: { title: 'ဘာတွေဆုံးဖြတ်ပေးရမလဲ', items: ['PR #12 ကို merge လုပ်မလား'] },
  }
  const answer = `It works now.\n\n\`\`\`vecdo-status\n${JSON.stringify(status, null, 2)}\n\`\`\``
  const html = drawn(answer)
  expect(html).toContain('aria-label="Where the task stands"')
  expect(html).toContain('data-kind="done"')
  expect(html).toContain('ဘာတွေပြီးသွားပြီလဲ')
  expect(html).toContain('PR #12 ကို merge လုပ်မလား')
  expect(html).not.toContain('data-kind="running"') // nothing still runs
  expect(html).not.toContain('&quot;items&quot;') // no JSON
  // Reply only with a composer to answer in.
  expect(html).not.toContain('>Reply<')
  const withReply = renderToStaticMarkup(createElement(Markdown, { text: answer, onReply: () => {} }))
  expect(withReply.match(/>Reply</g)).toHaveLength(1)
  // Half written, it waits; whole but not a status, it is shown as it was written.
  expect(drawn('Done.\n\n```vecdo-status\n{"done": {"items": ["Lo')).toContain('Writing where the task stands')
  expect(drawn('```vecdo-status\n{"name": "x"}\n```')).toContain('&quot;name&quot;')
})

test('with the card under the answer, the checklist keeps what is only a note for the user, and not what the card asks', () => {
  const items = [
    'Restart the Mac when you have time',
    { text: 'Which runner?', options: ['Vitest', 'Jest'] },
    'Merge it?',
  ]
  const text = `Done.\n\n\`\`\`vecdo-status\n${JSON.stringify({ decide: { title: 'Yours', items } })}\n\`\`\``
  const html = renderToStaticMarkup(createElement(Markdown, { text, decideApart: true }))
  expect(html).toContain('Restart the Mac when you have time')
  expect(html).not.toContain('Which runner?')
  expect(html).not.toContain('Merge it?')
  const card = agentLeft(
    askingPart(readStatus(JSON.stringify({ decide: { items } }))?.[0] as StatusSection, true) as never,
  )
  expect(card?.items.map(({ what }) => what)).toEqual(['Which runner?', 'Merge it?'])
  // Without the card, all of it stands in the answer.
  for (const words of ['Restart the Mac', 'Which runner?', 'Merge it?']) expect(drawn(text)).toContain(words)
})

test('a text of an agent is only read again when it changes, not for every letter typed in a long chat', () => {
  // A chat of 7,000 events took 70 ms for each letter typed, most of it reading the Markdown of every answer again.
  expect((Markdown as unknown as { $$typeof: symbol }).$$typeof).toBe(Symbol.for('react.memo'))
})

test('a point of a status shows as it was written, with its code and what can be opened in it', () => {
  expect(
    wordParts('1. Merge PR #31 (https://github.com/acme/shop/pull/31)? See [the guide](docs/guide.pdf), `pnpm test`.'),
  ).toEqual([
    { kind: 'words', text: '1. Merge PR #31 (' },
    { kind: 'address', url: 'https://github.com/acme/shop/pull/31' },
    { kind: 'words', text: ')? See ' },
    { kind: 'link', label: 'the guide', target: 'docs/guide.pdf' },
    { kind: 'words', text: ', ' },
    { kind: 'code', text: 'pnpm test' },
    { kind: 'words', text: '.' },
  ])
  // Burmese ends a sentence with ။, which is not part of an address.
  expect(wordParts('PR က https://github.com/acme/shop/pull/31။')).toEqual([
    { kind: 'words', text: 'PR က ' },
    { kind: 'address', url: 'https://github.com/acme/shop/pull/31' },
    { kind: 'words', text: '။' },
  ])
  expect(wordParts('See [the plan](docs\\plan).')).toEqual([
    { kind: 'words', text: 'See ' },
    { kind: 'link', label: 'the plan', target: 'docs\\plan' },
    { kind: 'words', text: '.' },
  ])
  expect(wordParts('Nothing to open, *as written* and _so_ on.')).toEqual([
    { kind: 'words', text: 'Nothing to open, *as written* and _so_ on.' },
  ])
  expect(wordParts('')).toEqual([])
})

test('code that looks like a link stays as it was written, and what surrounds an address is not part of it', () => {
  // Not a link of Markdown: it follows a letter, or goes nowhere.
  expect(wordParts('Call handlers[i](event) again')).toEqual([{ kind: 'words', text: 'Call handlers[i](event) again' }])
  expect(wordParts('See [1](note) below')).toEqual([{ kind: 'words', text: 'See [1](note) below' }])
  expect(wordParts('[`README.md`](README.md) and [the plan](docs/plan.md)')).toEqual([
    { kind: 'link', label: 'README.md', target: 'README.md' },
    { kind: 'words', text: ' and ' },
    { kind: 'link', label: 'the plan', target: 'docs/plan.md' },
  ])
  // Stars around an address, which no Markdown is read for here, and the marks that end a sentence in other scripts.
  expect(wordParts('**https://github.com/a/b/pull/3**')).toEqual([
    { kind: 'words', text: '**' },
    { kind: 'address', url: 'https://github.com/a/b/pull/3' },
    { kind: 'words', text: '**' },
  ])
  for (const end of ['…', '。', '、', '_', '.)']) {
    expect(wordParts(`https://example.com/run/7${end}`)[0]).toEqual({
      kind: 'address',
      url: 'https://example.com/run/7',
    })
  }
})

test('the points of a status are drawn with links: an address, a link of Markdown, and code', () => {
  const status = {
    done: ['The PDF is at `docs/guide.pdf`, made with `pnpm guide:pdf`.'],
    decide: ['1. Merge https://github.com/acme/shop/pull/31?', 'Read [the notes](https://example.com/notes) first'],
  }
  const html = drawn(`Ready.\n\n\`\`\`vecdo-status\n${JSON.stringify(status)}\n\`\`\``)
  expect(html).toMatch(/1\. Merge <a[^>]*href="https:\/\/github\.com\/acme\/shop\/pull\/31"[^>]*>.*pull\/31<\/a>\?/)
  expect(html).toMatch(/<a[^>]*href="https:\/\/example\.com\/notes"[^>]*>the notes<\/a> first/)
  expect(html).toContain('<code>pnpm guide:pdf</code>')
  // Without the links of a task, a path is code as it was written.
  expect(html).toContain('<code>docs/guide.pdf</code>')
})
