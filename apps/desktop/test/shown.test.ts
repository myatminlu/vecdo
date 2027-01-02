import type { Attachment, ChatEvent, Decision, DecisionOption } from '@vecdo/protocol'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, test } from 'vitest'
import type { Member } from '../src/renderer/shell/lead.ts'
import { DecisionCard } from '../src/renderer/task/DecisionCard.tsx'
import { familyLines, withFamily } from '../src/renderer/task/family.ts'
import { keptBytes, ShownFiles, takePicture } from '../src/renderer/task/ShownFiles.tsx'
import {
  alsoShown,
  choicePictures,
  PagesShown,
  pageOfQuestion,
  pickedPicture,
  type Shown,
  shownFor,
} from '../src/renderer/task/shown.ts'
import { good } from './pictures.ts'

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
  ...{ deciding: false, trash: null, also: [], consequence: null },
  ...fields,
})

const sheet = shown('sheet.png', '1 Sheet — a form that slides up')
const page = shown('page.png', '2 Page — two columns on a desktop')
const tab = shown('tab.png', '3 ငွေ tab ထဲမှာ တန်း — ဖုန်း 390')
const flows = shown('flows.pdf', 'The flows')

test('a question shows what its turn showed before it asked, in order, not of other turns or later', () => {
  const asked = decision({ id: 'd' })
  const events = [
    event(1, 100, 't0', fileShown(shown('old.png', 'Before'))),
    event(2, 200, 't1', { type: 'turn.started', text: 'Draw the payment form three ways' }),
    event(3, 300, 't1', fileShown(sheet)),
    event(4, 400, 't1', { type: 'tool.started', id: 'x', kind: 'read', title: 'Read form.tsx' }),
    event(5, 500, 't1', fileShown(page)),
    event(6, 900, 't1', fileShown(flows)),
    event(7, 1_000, 't1', { type: 'decision.asked', decisionId: 'd', title: 'Which form?' }),
    // In the same millisecond as the question, but after it.
    event(8, 1_000, 't1', fileShown(tab)),
  ]
  const names = (shownFiles: Shown[]) => shownFiles.map(({ file: one }) => one.name)
  expect(names(shownFor(events, asked).files)).toEqual(['sheet.png', 'page.png', 'flows.pdf'])
  // Before the event that asked it has come, by time.
  expect(names(shownFor(events.slice(0, 6), asked).files)).toEqual(['sheet.png', 'page.png', 'flows.pdf'])
  expect(shownFor([], asked)).toEqual({ files: [], page: null })
})

test('a question shows only what belongs to it: the newest page, not pictures of work done before', () => {
  const asked = decision({ id: 'd' })
  const names = (shownFiles: Shown[]) => shownFiles.map(({ file: one }) => one.name)
  const mock = { type: 'artifact', name: 'a-21', title: 'A-21 Two-factor', kind: 'html' }
  const ask = (seq: number) => event(seq, 1_000, 't1', { type: 'decision.asked', decisionId: 'd', title: 'Which?' })
  const start = event(1, 100, 't1', { type: 'turn.started', text: 'Build A-21' })
  // Screenshots of finished work, then mock-ups to choose from: the mock-ups are what it asks about.
  const before = [start, event(2, 200, 't1', fileShown(sheet)), event(3, 300, 't1', mock)]
  expect(shownFor([...before, ask(4)], asked)).toEqual({
    files: [],
    page: { name: 'a-21', title: 'A-21 Two-factor', kind: 'html' },
  })
  // What is shown after the page comes with it; the same picture shown again is the new one.
  const again = { ...shown('tab.png', 'After the fix'), from: tab.from }
  const after = [...before, event(4, 400, 't1', fileShown(tab)), event(5, 500, 't1', fileShown(again)), ask(6)]
  expect(shownFor(after, asked).files.map(({ title }) => title)).toEqual(['After the fix'])
  expect(shownFor(after, asked).page?.name).toBe('a-21')
  // An answer or a message of the user ends what came before it.
  for (const said of [
    { type: 'decision.answered', decisionId: 'other', answer: '2' },
    { type: 'message.added', id: 'm', text: 'Go on' },
  ])
    expect(shownFor([...before, event(4, 400, 't1', said), ask(5)], asked)).toEqual({ files: [], page: null })
  // Long at work on something else since: what it showed then is not what it asks about.
  const steps = (count: number) =>
    Array.from({ length: count }, (_, n) =>
      event(10 + n, 500, 't1', { type: 'tool.started', id: `s${n}`, kind: 'edit', title: 'Edit form.tsx' }),
    )
  expect(shownFor([...before, ...steps(3), ask(30)], asked).page?.name).toBe('a-21')
  expect(names(shownFor([start, event(2, 200, 't1', fileShown(sheet)), ...steps(9), ask(30)], asked).files)).toEqual([])
})

test('the page of a question is with it, and one shown shortly before is a click away, never an old one', () => {
  const mock = (seq: number, turnId: string, name = 'login') =>
    event(seq, seq * 10, turnId, { type: 'artifact', name, title: `${name} — 3 designs`, kind: 'html' })
  const start = (seq: number, turnId: string) => event(seq, seq * 10, turnId, { type: 'turn.started', text: 'Go' })
  const ask = (seq: number, turnId: string) =>
    event(seq, 1_000, turnId, { type: 'decision.asked', decisionId: 'd', title: 'Which?' })
  const beside = (turnId: string, events: ChatEvent[]) => pageOfQuestion(events, decision({ id: 'd', turnId }))
  const step = (seq: number, turnId: string) =>
    event(seq, seq * 10, turnId, { type: 'tool.started', id: `s${seq}`, kind: 'edit', title: 'Edit form.tsx' })
  const login = { name: 'login', title: 'login — 3 designs', kind: 'html' }

  expect(beside('t1', [start(1, 't1'), mock(2, 't1'), ask(3, 't1')])).toEqual({ page: login, forThis: true })
  // The newest page counts, and one that comes after the question does not.
  expect(
    beside('t1', [start(1, 't1'), mock(2, 't1', 'old'), mock(3, 't1'), ask(4, 't1'), mock(5, 't1', 'late')]),
  ).toEqual({ page: login, forThis: true })
  // The user said something since, or the agent worked on: it may be about something else now.
  const said = event(3, 30, 't1', { type: 'message.added', id: 'm', text: 'Go on' })
  expect(beside('t1', [start(1, 't1'), mock(2, 't1'), said, ask(4, 't1')])).toEqual({ page: login, forThis: false })
  const long = Array.from({ length: 9 }, (_, n) => step(10 + n, 't1'))
  expect(beside('t1', [start(1, 't1'), mock(2, 't1'), ...long, ask(30, 't1')])).toEqual({ page: login, forThis: false })
  // Asked again in the next turn, without showing it again: still a click away. Two turns later no more.
  const next = [start(1, 't1'), mock(2, 't1'), start(3, 't2')]
  expect(beside('t2', [...next, ask(4, 't2')])).toEqual({ page: login, forThis: false })
  expect(beside('t3', [...next, start(4, 't3'), ask(5, 't3')])).toBeNull()
  expect(beside('t1', [start(1, 't1'), ask(2, 't1')])).toBeNull()
  // The same object each time, so that the memo of a card holds.
  const pages = [new PagesShown(), new PagesShown()]
  for (const one of pages) for (const each of next) one.add(each)
  expect(pages[0]?.now).toBe(pages[1]?.now)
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

test('a line of a task keeps its key while other tasks add lines, so its open viewer stays open', () => {
  const other: Member = {
    number: 5,
    task: { workspace: { id: 'w5', name: 'Product photos' }, chat: { id: 'c5', title: 'Product photos' } },
  } as unknown as Member
  const six = [
    event(1, 100, 't1', { type: 'turn.started', text: 'Draw the payment form' }),
    event(2, 200, 't1', fileShown(sheet)),
  ]
  const keysOf = (five: ChatEvent[]) => {
    const lines = [...familyLines(other, five, new Map()), ...familyLines(member, six, new Map())]
    return withFamily([], [], lines, []).flatMap((block) => (block.type === 'member' ? [block.key] : []))
  }
  const before = keysOf([event(1, 50, 'u1', { type: 'turn.started', text: 'Take the photos' })])
  const after = keysOf([
    event(1, 50, 'u1', { type: 'turn.started', text: 'Take the photos' }),
    event(2, 300, 'u1', { type: 'text.delta', text: 'The photos are done.' }),
    event(3, 310, 'u1', { type: 'turn.finished' }),
  ])
  expect(before).toEqual(['member:6:2'])
  expect(after).toEqual(['member:6:2', 'member:5:3'])
})

test('a picture shown long after the others of its turn starts a line of its own at the end', () => {
  const fixed = shown('fixed.png', 'After the fix')
  const events = [
    event(1, 100, 't1', { type: 'turn.started', text: 'Fix the form' }),
    event(2, 200, 't1', fileShown(sheet)),
    event(3, 20_000, 't1', { type: 'tool.started', id: 'x', kind: 'edit', title: 'Edit form.tsx' }),
    // Within a minute of the one before: the same line.
    event(4, 50_000, 't1', fileShown(page)),
    // Ten minutes later, after the fix: a line of its own, at its own time.
    event(5, 650_000, 't1', fileShown(fixed)),
  ]
  const lines = familyLines(member, events, new Map())
  expect(
    lines.map((line) => [line.at, line.kind === 'files' ? line.files.map(({ file: one }) => one.name) : []]),
  ).toEqual([
    [200, ['sheet.png', 'page.png']],
    [650_000, ['fixed.png']],
  ])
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
  expect(html).toContain('Shown for this question')
  expect(html).toContain('1 Sheet — a form that slides up')
  expect(html).toContain('3 ငွေ tab ထဲမှာ တန်း — ဖုန်း 390')
  expect(html).toContain('flows.pdf')
  expect(html).toContain('>PDF<')
  // The pictures are read only when they come near the screen: none is in the page yet.
  expect(html).not.toContain('<img')
  // A permission shows none of them.
  expect(drawn([sheet], { category: 'push', title: 'Push to GitHub?' })).not.toContain('Shown for this question')
})

test('choices with pictures show each picture on its choice, the rest beside them; folded, no picture shows', () => {
  const html = drawn([sheet, page, tab, flows], { options, multiple: true })
  expect(html).toContain('aria-label="Preview 1 Sheet (Recommended)"')
  expect(html).toContain('aria-label="Preview 2 Page"')
  expect(html).not.toContain('aria-label="Preview 3 In the money tab"')
  expect(html).toContain('aria-pressed="false"')
  const also = html.slice(html.indexOf('Also shown'))
  expect(also).toContain('3 ငွေ tab ထဲမှာ တန်း — ဖုန်း 390')
  expect(also).toContain('flows.pdf')
  expect(also).not.toContain('sheet.png')
  expect(html).not.toContain('Shown for this question')
  // Folded, the line of the card has no picture: they are only in its hidden body.
  const folded = drawn([sheet, page, tab, flows], { options, multiple: true }, true)
  const line = folded.slice(0, folded.indexOf('hidden=""'))
  expect(line).not.toContain('Preview')
  expect(line).not.toContain('Also shown')
})

test('pictures and files of a task show as a row and as cards, each opening the viewer', () => {
  const html = renderToStaticMarkup(
    createElement(ShownFiles, {
      files: [sheet, shown('receipt.html', null), shown('other.zip', 'Old build')],
      read: async () => ({ mediaType: 'image/png', data: '' }),
    }),
  )
  expect(html).toContain('aria-label="Preview 1 Sheet — a form that slides up"')
  expect(html).toContain('>HTML<')
  expect(html).toContain('receipt.html')
  expect(html).toContain('other.zip')
  expect(renderToStaticMarkup(createElement(ShownFiles, { files: [] }))).toBe('')
})

test('pictures are kept up to a size, not a number, and the one used least recently goes first', async () => {
  const reads: string[] = []
  // 30 bytes each, so two fit in 75.
  const read = async (id: string) => {
    reads.push(id)
    return { mediaType: 'image/png', data: btoa('x'.repeat(30)) }
  }
  const [a, b, c] = ['a', 'b', 'c'].map((name) => `${name}-${crypto.randomUUID()}`) as [string, string, string]
  const take = (id: string) => takePicture(id, read, 'shot.png', 75)
  /** A place that shows a picture, and is gone. */
  const looksAt = async (id: string) => {
    const picture = await take(id)
    picture.drop()
    return picture.address
  }
  const addressOfA = await looksAt(a)
  const addressOfB = await looksAt(b)
  expect(keptBytes()).toBe(60)
  expect(await looksAt(a)).toBe(addressOfA) // used again: b is now the one used least recently
  await looksAt(c)
  expect(keptBytes()).toBe(60)
  expect([good.has(addressOfA), good.has(addressOfB)]).toEqual([true, false])
  expect(reads).toEqual([a, b, c])
  await looksAt(a)
  expect(await looksAt(b)).not.toBe(addressOfB) // gone, so read again
  expect(reads).toEqual([a, b, c, b])
})

test('a picture that is shown somewhere stays, however many others come, until its last place is gone', async () => {
  const reads: string[] = []
  const read = async (id: string) => {
    reads.push(id)
    return { mediaType: 'image/png', data: btoa('x'.repeat(30)) }
  }
  const ids = ['a', 'b', 'c', 'd'].map((name) => `${name}-${crypto.randomUUID()}`)
  const take = (id: string | undefined) => takePicture(id ?? '', read, 'shot.png', 40)
  const before = keptBytes()
  // The same one in the chat and in the card of a question is read once.
  const [inChat, inCard] = [await take(ids[0]), await take(ids[0])]
  expect([inCard.address, reads]).toEqual([inChat.address, [ids[0]]])
  const others = await Promise.all([take(ids[1]), take(ids[2]), take(ids[3])])
  const shown = [inChat, ...others].map(({ address }) => good.has(address))
  expect(shown).toEqual([true, true, true, true])
  inChat.drop()
  expect(good.has(inChat.address)).toBe(true)
  inCard.drop()
  expect(good.has(inChat.address)).toBe(false)
  // What is left of the others is as much as may be kept.
  for (const other of others) other.drop()
  expect(others.map(({ address }) => good.has(address))).toEqual([false, false, true])
  expect(keptBytes()).toBeLessThanOrEqual(Math.max(before, 40))
})

test('pictures are read two at a time, in the order they were asked for, also when one cannot be read', async () => {
  // Like a question card with five large pictures: all of them at once could make the engine cut the window off.
  const asked: string[] = []
  const ends = new Map<string, (ok: boolean) => void>()
  let reading = 0
  let most = 0
  const read = (id: string) => {
    asked.push(id)
    most = Math.max(most, ++reading)
    return new Promise<{ mediaType: string; data: string }>((done, fail) =>
      ends.set(id, (ok) => {
        reading--
        if (ok) done({ mediaType: 'image/png', data: btoa('x') })
        else fail(new Error('The connection to the engine was closed'))
      }),
    )
  }
  const settle = () => new Promise((done) => setTimeout(done, 0))
  const ids = ['a', 'b', 'c', 'd', 'e'].map((name) => `${name}-${crypto.randomUUID()}`)
  const all = Promise.allSettled(ids.map((id) => takePicture(id, read)))
  await settle()
  expect(asked).toEqual(ids.slice(0, 2))
  ends.get(ids[0] as string)?.(false) // a read that fails gives its place to the next one too
  await settle()
  expect(asked).toEqual(ids.slice(0, 3))
  ends.get(ids[1] as string)?.(true)
  ends.get(ids[2] as string)?.(true)
  await settle()
  expect(asked).toEqual(ids)
  ends.get(ids[3] as string)?.(true)
  ends.get(ids[4] as string)?.(true)
  expect((await all).map(({ status }) => status)).toEqual([
    'rejected',
    'fulfilled',
    'fulfilled',
    'fulfilled',
    'fulfilled',
  ])
  expect(most).toBe(2)
  // The places are free again.
  const later = `f-${crypto.randomUUID()}`
  const picture = takePicture(later, read)
  await settle()
  ends.get(later)?.(true)
  expect(good.get((await picture).address)).toBe('image/png')
})
