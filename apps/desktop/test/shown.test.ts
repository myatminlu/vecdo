import type { Attachment, ChatEvent, Decision, DecisionOption } from '@vecdo/protocol'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, test } from 'vitest'
import type { Member } from '../src/renderer/shell/lead.ts'
import { DecisionCard } from '../src/renderer/task/DecisionCard.tsx'
import { familyLines } from '../src/renderer/task/family.ts'
import { ShownFiles } from '../src/renderer/task/ShownFiles.tsx'
import { alsoShown, choicePictures, pickedPicture, type Shown, shownBefore } from '../src/renderer/task/shown.ts'

// What agents showed comes where the user decides, as the owner chose on 2026-12-10 (1a 2a 3a 4a): in the main chat with
// the lines of its tasks, in the card of a question, on the choices that have a picture, and in the Decision Box.

// The storage of this computer, where cards keep what was typed in them.
beforeEach(() => {
  const kept = new Map<string, string>()
  globalThis.localStorage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  } as Storage
})

const file = (name: string, mediaType = 'image/png', size = 100): Attachment => ({
  id: crypto.randomUUID(),
  name,
  mediaType,
  size,
})
const shown = (name: string, title: string | null, from: string | null = `/work/${name}`): Shown => ({
  file: file(name, /\.pdf$/.test(name) ? 'application/pdf' : /\.html$/.test(name) ? 'text/html' : 'image/png'),
  title,
  from,
})
const event = (seq: number, at: number, turnId: string, body: Record<string, unknown>) =>
  ({ chatId: 'c', seq, at, turnId, event: body }) as unknown as ChatEvent
const fileShown = ({ file: attached, title, from }: Shown) => ({ type: 'file.shown', file: attached, title, from })

const member: Member = {
  number: 6,
  task: {
    workspace: { id: 'w6', name: 'Order form screens' },
    chat: { id: 'c6', title: 'Order form screens' },
  } as unknown as Member['task'],
}

const decision = (fields: Partial<Decision>): Decision => ({
  ...{ id: crypto.randomUUID(), chatId: 'c6', turnId: 't1', accountId: 'a', category: 'question' },
  ...{ title: 'Which form should take the payments?', detail: null, about: null, options: [], multiple: false },
  ...{ status: 'waiting', answer: null, createdAt: 1_000, answeredAt: null, byVecdo: false, byDecider: false },
  ...{ deciding: false, trash: null, also: [] },
  ...fields,
})

const sheet = shown('sheet.png', '1 Sheet — a form that slides up')
const page = shown('page.png', '2 Page — two columns on a desktop')
const tab = shown('tab.png', '3 ငွေ tab ထဲမှာ တန်း — ဖုန်း 390')
const flows = shown('flows.pdf', 'The flows')

test('a question shows what its turn showed before it asked, in order, not of other turns or later', () => {
  const events = [
    event(1, 100, 't0', fileShown(shown('old.png', 'Before'))),
    event(2, 200, 't1', { type: 'turn.started', text: 'Draw the payment form three ways' }),
    event(3, 300, 't1', fileShown(sheet)),
    event(4, 400, 't1', { type: 'tool.started', id: 'x', kind: 'read', title: 'Read form.tsx' }),
    event(5, 500, 't1', fileShown(page)),
    event(6, 900, 't1', fileShown(flows)),
    event(7, 1_000, 't1', { type: 'decision.asked', decisionId: 'd', title: 'Which form?' }),
    event(8, 1_100, 't1', fileShown(tab)),
  ]
  expect(shownBefore(events, decision({})).map(({ file: one }) => one.name)).toEqual([
    'sheet.png',
    'page.png',
    'flows.pdf',
  ])
  expect(shownBefore([], decision({}))).toEqual([])
})

test('in the main chat, what a task showed in a turn is one line, with its workspace for Show in Finder', () => {
  const events = [
    event(1, 100, 't1', { type: 'turn.started', text: 'Draw the payment form three ways' }),
    event(2, 200, 't1', fileShown(sheet)),
    event(3, 210, 't1', fileShown(page)),
    event(4, 220, 't1', { type: 'artifact', name: 'flows', title: 'The flows', kind: 'html' }),
    event(5, 230, 't1', fileShown(tab)),
    event(6, 300, 't1', { type: 'turn.finished' }),
    event(7, 400, 't2', { type: 'turn.started', text: 'And the PDF' }),
    event(8, 410, 't2', fileShown(flows)),
  ]
  const lines = familyLines(member, events, new Map())
  expect(lines.map((line) => [line.kind, line.at, line.kind === 'files' ? line.files.length : null])).toEqual([
    ['files', 200, 2],
    ['artifact', 220, null],
    // After another line, a new line of files.
    ['files', 230, 1],
    ['to', 400, null],
    ['files', 410, 1],
  ])
  const [first] = lines
  expect(first).toMatchObject({ member: 6, title: 'Order form screens', workspaceId: 'w6' })
  expect(first?.kind === 'files' && first.files[0]).toEqual(sheet)
})

/** Choices of ask_user: a picture on the first two. */
const options: DecisionOption[] = [
  {
    label: '1 Sheet (Recommended)',
    description: null,
    recommended: true,
    picture: { ...sheet.file, from: sheet.from ?? undefined },
  },
  { label: '2 Page', description: 'Two columns', picture: { ...page.file, from: page.from ?? undefined } },
  { label: '3 In the money tab', description: null },
]

test('the pictures of choices are not shown twice beside them, and the Decision Box knows the picked one', () => {
  expect(choicePictures(options).map(({ title, from }) => [title, from])).toEqual([
    ['1 Sheet (Recommended)', '/work/sheet.png'],
    ['2 Page', '/work/page.png'],
  ])
  // The same originals as the pictures of the choices go; the PDF and another picture stay.
  expect(alsoShown([sheet, page, tab, flows], options).map(({ file: one }) => one.name)).toEqual([
    'tab.png',
    'flows.pdf',
  ])
  // Without the path of the original, the same name and size.
  const copy = { ...sheet, from: null }
  expect(alsoShown([copy], options)).toEqual([])
  expect(pickedPicture({ options, answer: '2 Page' })?.file.name).toBe('page.png')
  expect(pickedPicture({ options, answer: '3 In the money tab, 1 Sheet (Recommended)' })?.file.name).toBe('sheet.png')
  expect(pickedPicture({ options, answer: 'Neither, a dialog' })).toBeNull()
  expect(pickedPicture({ options, answer: null })).toBeNull()
  const comma = [{ label: 'Sheet, small', description: null, picture: { ...sheet.file } }]
  expect(pickedPicture({ options: comma, answer: 'Sheet, small' })?.file.name).toBe('sheet.png')
})

const drawn = (shownFiles: Shown[], fields: Partial<Decision> = {}, folded = false) =>
  renderToStaticMarkup(
    createElement(DecisionCard, {
      decision: decision(fields),
      account: 'Saya',
      task: '6 · Order form screens',
      position: 1,
      count: 1,
      onMove: () => {},
      onAnswer: async () => true,
      folded,
      shown: shownFiles,
      read: async () => ({ mediaType: 'image/png', data: '' }),
    }),
  )

test('the card of a question shows the pictures of its turn in a row, and other files as cards', () => {
  const html = drawn([sheet, tab, flows], {
    options: ['1 Sheet', '3 In the money tab'].map((label) => ({ label, description: null })),
  })
  expect(html).toContain('Shown before it asked')
  expect(html).toContain('1 Sheet — a form that slides up')
  expect(html).toContain('3 ငွေ tab ထဲမှာ တန်း — ဖုန်း 390')
  expect(html).toContain('flows.pdf')
  expect(html).toContain('>PDF<')
  // The pictures are read only when they come near the screen: none is in the page yet.
  expect(html).not.toContain('<img')
  // A permission shows none of them.
  expect(drawn([sheet], { category: 'push', title: 'Push to GitHub?' })).not.toContain('Shown before it asked')
})

test('choices with pictures show each picture on its choice, the rest beside them; folded, no picture shows', () => {
  const html = drawn([sheet, page, tab, flows], { options, multiple: true })
  expect(html).toContain('aria-label="View 1 Sheet (Recommended)"')
  expect(html).toContain('aria-label="View 2 Page"')
  expect(html).not.toContain('aria-label="View 3 In the money tab"')
  expect(html).toContain('aria-pressed="false"')
  const also = html.slice(html.indexOf('Also shown'))
  expect(also).toContain('3 ငွေ tab ထဲမှာ တန်း — ဖုန်း 390')
  expect(also).toContain('flows.pdf')
  expect(also).not.toContain('sheet.png')
  expect(html).not.toContain('Shown before it asked')
  // Folded, the line of the card has no picture: they are only in its hidden body.
  const folded = drawn([sheet, page, tab, flows], { options, multiple: true }, true)
  const line = folded.slice(0, folded.indexOf('hidden=""'))
  expect(line).not.toContain('View')
  expect(line).not.toContain('Also shown')
})

test('pictures and files of a task show as a row and as cards, each opening the viewer', () => {
  const html = renderToStaticMarkup(
    createElement(ShownFiles, {
      files: [sheet, shown('receipt.html', null), shown('other.zip', 'Old build')],
      read: async () => ({ mediaType: 'image/png', data: '' }),
    }),
  )
  expect(html).toContain('aria-label="View 1 Sheet — a form that slides up"')
  expect(html).toContain('>HTML<')
  expect(html).toContain('receipt.html')
  expect(html).toContain('other.zip')
  expect(renderToStaticMarkup(createElement(ShownFiles, { files: [] }))).toBe('')
})
