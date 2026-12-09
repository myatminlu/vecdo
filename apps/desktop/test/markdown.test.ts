import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { Markdown } from '../src/renderer/task/Markdown.tsx'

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

test('a text of an agent is only read again when it changes, not for every letter typed in a long chat', () => {
  // A chat of 7,000 events took 70 ms for each letter typed, most of it reading the Markdown of every answer again.
  expect((Markdown as unknown as { $$typeof: symbol }).$$typeof).toBe(Symbol.for('react.memo'))
})
