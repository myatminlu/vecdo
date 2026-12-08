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
