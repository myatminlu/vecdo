import type { Located } from '@vecdo/protocol'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import { Markdown } from '../src/renderer/task/Markdown.tsx'
import { Locator, pathOfCode, pathOfHref, pathsIn, whereOf, withoutLine } from '../src/renderer/task/paths.ts'
import { appName, extensionOf } from '../src/shared/files.ts'

// The files and folders that agents name in a chat become links, as the owner asked on 2026-12-09.

const TASK = '/Users/me/vecdo/workspaces/brand'
const inTask = (path: string, kind: Located['kind'] = 'file'): Located => ({
  kind,
  disk: `${TASK}/${path}`,
  task: { repository: null, path },
})

test('paths in a sentence have a slash and end before its full stop, never an address or a fraction', () => {
  const text = 'Brand kit ကို docs/brand/vecdo-brand-kit.zip မှာ ထားပါတယ်။ Logo တွေက (docs/brand/logo/) ထဲမှာပါ။'
  expect(pathsIn(text)).toEqual([
    { at: text.indexOf('docs/brand/vecdo'), path: 'docs/brand/vecdo-brand-kit.zip' },
    { at: text.indexOf('docs/brand/logo/'), path: 'docs/brand/logo/' },
  ])
  expect(
    pathsIn('See ~/Desktop/report.pdf, /tmp/render.mp4 and app/(shop)/[id]/page.tsx:42.').map(({ path }) => path),
  ).toEqual(['~/Desktop/report.pdf', '/tmp/render.mp4', 'app/(shop)/[id]/page.tsx:42'])
  for (const no of ['https://example.com/a/b', '1/2 of it', '//server/share', 'a / b', 'README.md', '"quoted"']) {
    expect(pathsIn(no)).toEqual([])
  }
})

test('code is a path when it has a slash, a kind like .md or starts with a dot, and a line after it is left out', () => {
  for (const path of ['src/login.ts', 'README.md', '.env', 'docs/brand/', 'Viewer.tsx:12', 'src/a.ts#L4-L9']) {
    expect(pathOfCode(path)).toBe(path)
  }
  for (const code of [
    'opensSafely',
    'pnpm check',
    'vecdo:open-file',
    'foo.bar()',
    '1.2.3',
    'https://x.dev/a',
    'e.g.',
  ]) {
    expect(pathOfCode(code)).toBeNull()
  }
  expect(withoutLine('Viewer.tsx:12')).toBe('Viewer.tsx')
  expect(withoutLine('src/a.ts:12:4')).toBe('src/a.ts')
  expect(withoutLine('src/a.ts#L4-L9')).toBe('src/a.ts')
})

test('a link goes to a path of this computer, never to another computer, app or a place in the answer', () => {
  expect(pathOfHref('docs/brand/kit.zip')).toBe('docs/brand/kit.zip')
  expect(pathOfHref('docs/My%20Notes.md#usage')).toBe('docs/My Notes.md')
  expect(pathOfHref('file:///Users/me/Desktop/a%20b.pdf')).toBe('/Users/me/Desktop/a b.pdf')
  expect(pathOfHref('file://localhost/tmp/x.txt')).toBe('/tmp/x.txt')
  expect(pathOfHref('src/a.ts:12')).toBe('src/a.ts:12')
  for (const other of [
    'file://server/share/x',
    'mailto:me@example.com',
    'javascript:alert(1)',
    '#usage',
    'vscode://x',
  ]) {
    expect(pathOfHref(other)).toBeNull()
  }
})

test('where a file is: its folder in the task named like the repository, ~ for the home folder, else the whole path', () => {
  const places = [
    { name: 'vecdo', path: TASK },
    { name: 'backend', path: '/Users/me/vecdo/workspaces/backend/brand' },
  ]
  expect(whereOf(`${TASK}/docs/brand/vecdo-brand-kit.zip`, places, '/Users/me')).toBe('vecdo › docs › brand')
  expect(whereOf(`${TASK}/README.md`, places, '/Users/me')).toBe('vecdo')
  expect(whereOf('/Users/me/vecdo/workspaces/backend/brand/api/x.ts', places, '/Users/me')).toBe('backend › api')
  expect(whereOf('/Users/me/Desktop/report.pdf', places, '/Users/me/')).toBe('~ › Desktop')
  expect(whereOf('/tmp/shots/a.png', places, '/Users/me')).toBe('/tmp/shots')
})

test('the paths of a chat are asked together, kept, and what was not there is looked for again later', async () => {
  vi.useFakeTimers()
  const ask = vi.fn(async (paths: string[]) => paths.map((path) => (path === 'gone.md' ? null : inTask(path))))
  const locator = new Locator(ask)
  // Two links of the same path, and one that stopped listening.
  const [first, second, left] = [vi.fn(), vi.fn(), vi.fn()]
  locator.want('README.md', first)
  locator.want('gone.md', first)
  locator.want('README.md', second)
  locator.want('README.md', left)()
  expect(locator.known('README.md')).toBeUndefined()
  await vi.runAllTimersAsync()
  expect(ask).toHaveBeenCalledTimes(1)
  expect(ask).toHaveBeenCalledWith(['README.md', 'gone.md'])
  expect(first).toHaveBeenCalledTimes(2)
  expect(second).toHaveBeenCalledTimes(1)
  expect(left).not.toHaveBeenCalled()
  expect(locator.known('README.md')).toEqual(inTask('README.md'))
  expect(locator.known('gone.md')).toBeNull()
  // After the task may have made it: what was found stays, what was not is asked again.
  const next = locator.next()
  expect(next.known('README.md')).toEqual(inTask('README.md'))
  expect(next.known('gone.md')).toBeUndefined()
  // An engine that cannot say makes no links.
  const failing = new Locator(async () => Promise.reject(new Error('Unknown method')))
  failing.want('a.md', () => {})
  await vi.runAllTimersAsync()
  expect(failing.known('a.md')).toBeNull()
  vi.useRealTimers()
})

test('a path the engine found is a button that opens its menu, one it did not find stays as it was written', () => {
  const known = new Map<string, Located | null>([
    ['docs/brand/vecdo-brand-kit.zip', inTask('docs/brand/vecdo-brand-kit.zip')],
    ['docs/brand/logo/', inTask('docs/brand/logo', 'folder')],
    ['README.md', inTask('README.md')],
    ['src/gone.ts', null],
  ])
  const links = { locator: new Locator(async () => [], known) }
  const drawn = (text: string) => renderToStaticMarkup(createElement(Markdown, { text, links }))
  const html = drawn(
    'Brand kit ကို docs/brand/vecdo-brand-kit.zip မှာ ထားပါတယ်။ Logo တွေက `docs/brand/logo/` ထဲမှာ၊ [the readme](README.md:3) နဲ့ `src/gone.ts`, `pnpm check`.',
  )
  expect(html).toContain(`title="${TASK}/docs/brand/vecdo-brand-kit.zip"`)
  expect(html).toMatch(/<button[^>]*aria-haspopup="menu"[^>]*>docs\/brand\/vecdo-brand-kit\.zip<\/button> မှာ/)
  expect(html).toMatch(/<button[^>]*title="[^"]*\/docs\/brand\/logo"[^>]*>docs\/brand\/logo\/<\/button>/)
  expect(html).toMatch(/<button[^>]*title="[^"]*\/README\.md"[^>]*>the readme<\/button>/)
  expect(html).toContain('<code>src/gone.ts</code>')
  expect(html).toContain('<code>pnpm check</code>')
  // The points of the status at the end of an answer name files too, which were plain words until 2026-12-10.
  const status = {
    done: ['Brand kit က docs/brand/vecdo-brand-kit.zip အဖြစ် ရှိပါတယ်။', 'See `README.md` and src/gone.ts.'],
  }
  const card = drawn(`Done.\n\n\`\`\`vecdo-status\n${JSON.stringify(status)}\n\`\`\``)
  expect(card).toMatch(
    /Brand kit က <button[^>]*aria-haspopup="menu"[^>]*>docs\/brand\/vecdo-brand-kit\.zip<\/button> အဖြစ်/,
  )
  expect(card).toMatch(/<button[^>]*title="[^"]*\/README\.md"[^>]*>README\.md<\/button>/)
  expect(card).toContain('and src/gone.ts.')
  // Without the links of a task, like the lines of another task, nothing is a link.
  const plain = renderToStaticMarkup(createElement(Markdown, { text: 'See docs/brand/logo/ and `README.md`.' }))
  expect(plain).not.toContain('<button')
  expect(plain).toContain('<code>README.md</code>')
})

test('the viewer names the app that opens a kind of file, from what macOS says', () => {
  expect(extensionOf('report.DOCX')).toBe('docx')
  expect(extensionOf('../x/README')).toBeNull()
  expect(appName('Microsoft Word\n')).toBe('Microsoft Word')
  expect(appName('Preview.app')).toBe('Preview')
  expect(appName('  ')).toBeNull()
})
