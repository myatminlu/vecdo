import type { Chat, ChatEvent, Delivered, TurnEvent, Workspace } from '@vecdo/protocol'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import type { Member } from '../src/renderer/shell/lead.ts'
import { DeliveredList } from '../src/renderer/task/Delivered.tsx'
import {
  factsOf,
  handedOverOf,
  keptFiles,
  nameOf,
  pathsOf,
  shortAddress,
  titleOf,
} from '../src/renderer/task/delivered.ts'
import { familyLines } from '../src/renderer/task/family.ts'
import { Markdown } from '../src/renderer/task/Markdown.tsx'
import { placesOfTask, TaskPlaces } from '../src/renderer/task/places.tsx'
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
  // What is there and closed to agents, like a key of Vecdo, says so.
  expect(factsOf({ kind: 'missing', named: '~/.ssh/id_ed25519', title: 'Your key', closed: true }, whereOf)).toBe(
    'Your key · Closed to agents',
  )
  expect(shortAddress('http://localhost:3000/orders/')).toBe('localhost:3000/orders')
  expect(shortAddress('https://example.com/search?q=guide#top')).toBe('example.com/search?q=guide#top')
  // A name before an "@" reads like the site: only where the address really goes is shown.
  expect(shortAddress('https://github.com@evil.example/acme/shop/pull/31')).toBe('evil.example/acme/shop/pull/31')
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

test('what was handed over goes with its answer: into the card of its status, or as a card of its own without one', () => {
  const answer = `It is ready.\n\n${status({ done: ['The guide'] })}`
  const events = [
    started(1, 'Write the guide'),
    at(2, { type: 'text.delta', text: answer }),
    at(3, { type: 'delivered', title: null, items }),
    at(4, { type: 'check.started', name: 'test', command: 'pnpm test' }),
    at(5, { type: 'turn.finished' }),
  ]
  const blocks = transcript(events)
  expect(blocks.map(({ type }) => type)).toEqual(['user', 'text', 'activity', 'worked'])
  expect(blocks[1]).toMatchObject({ type: 'text', handedOver: { title: null, items } })
  // The same one each time the chat is read again, so that its list is not drawn again for every word that comes.
  const again = transcript([...events, started(6, 'Go on'), at(7, { type: 'text.delta', text: 'More.' })])
  expect(again[1]?.type === 'text' && again[1].handedOver).toBe(blocks[1]?.type === 'text' && blocks[1].handedOver)

  // An answer without a status, and a list without words before it: a card of its own.
  const plain = transcript([
    started(1, 'Show it'),
    at(2, { type: 'text.delta', text: 'Here it is.' }),
    at(3, { type: 'delivered', title: null, items }),
    at(4, { type: 'turn.finished' }),
    started(5, 'Again'),
    at(6, { type: 'tool.started', id: 'a', kind: 'other', title: 'show_file' }),
    at(7, { type: 'delivered', title: null, items: items.slice(0, 1) }),
    at(8, { type: 'turn.finished' }),
  ])
  expect(plain.map(({ type }) => type)).toEqual([
    'user',
    'text',
    'delivered',
    'worked',
    'user',
    'activity',
    'delivered',
    'worked',
  ])
  expect(plain[2]).toMatchObject({ type: 'delivered', handedOver: { items } })

  // A note of Vecdo between the answer and its list does not part them.
  const first = [
    started(1, 'Write the guide'),
    at(2, { type: 'text.delta', text: answer }),
    at(3, { type: 'notice', text: 'The login was renewed.' }),
    at(4, { type: 'delivered', title: 'First', items: items.slice(0, 1) }),
    at(5, { type: 'check.started', name: 'test', command: 'pnpm test' }),
    at(6, { type: 'check.finished', name: 'test', ok: false, seconds: 1, output: 'x' }),
  ]
  const lists = (events: ChatEvent[]) =>
    transcript(events).flatMap((block) =>
      block.type === 'text'
        ? [block.handedOver?.title ?? null]
        : block.type === 'delivered'
          ? [`card ${block.handedOver.title}`]
          : [],
    )
  expect(lists(first)).toEqual(['First'])
  // A turn has one list, at its end: the engine carries what an answer handed over into the list of the next one, like
  // after a check that failed, so the list of the answer before no longer shows above, a second time.
  const fixed = [
    ...first,
    at(7, { type: 'text.delta', text: `Fixed.\n\n${status({ done: ['The check'] })}` }),
    at(8, { type: 'delivered', title: 'Both', items: items.slice(0, 2) }),
  ]
  expect(lists(fixed)).toEqual([null, 'Both'])
  // Also when the last answer has no status, and its list is a card of its own, and the other way around.
  const words = [...first, at(7, { type: 'text.delta', text: 'That check passes now.' })]
  expect(lists([...words, at(8, { type: 'delivered', title: 'Both', items: items.slice(0, 2) })])).toEqual([
    null,
    null,
    'card Both',
  ])
  const cards = transcript([
    started(1, 'Show it'),
    at(2, { type: 'text.delta', text: 'Here it is.' }),
    at(3, { type: 'delivered', title: 'First', items: items.slice(0, 1) }),
    at(4, { type: 'check.started', name: 'test', command: 'pnpm test' }),
    at(5, { type: 'check.finished', name: 'test', ok: false, seconds: 1, output: 'x' }),
    at(6, { type: 'text.delta', text: 'Fixed.' }),
    at(7, { type: 'delivered', title: 'Both', items: items.slice(0, 2) }),
    at(8, { type: 'turn.finished' }),
    // The next turn has its own.
    started(9, 'Again'),
    at(10, { type: 'text.delta', text: 'Once more.' }),
    at(11, { type: 'delivered', title: 'Next', items: items.slice(2, 3) }),
  ])
  expect(cards.flatMap((block) => (block.type === 'delivered' ? [block.handedOver.title] : []))).toEqual([
    'Both',
    'Next',
  ])
})

const member = (() => {
  const workspace = { id: 'w3', projectId: 'p9', name: 'Guide' } as Workspace
  return { number: 3, task: { workspace, chat: { title: 'Guide for the support team' } as Chat } } as Member
})()
const linesOf = (events: ChatEvent[]) =>
  familyLines(member, events, new Map()).map((line) =>
    line.kind === 'said' ? line.text : line.kind === 'delivered' ? `list ${line.handedOver.title}` : line.kind,
  )

test('a main chat shows the last answer of a turn, also after the checks, with what the turn handed over', () => {
  const lines = familyLines(
    member,
    [
      started(100, 'Write the guide'),
      at(110, { type: 'text.delta', text: 'The guide is ready.' }),
      at(120, { type: 'delivered', title: 'Files', items: items.slice(0, 2) }),
      at(130, { type: 'check.started', name: 'test', command: 'pnpm test' }),
      at(140, { type: 'turn.finished' }),
      started(150, 'Add a cover'),
      at(160, { type: 'text.delta', text: 'Added.' }),
      at(170, { type: 'delivered', title: null, items: items.slice(0, 1) }),
      at(180, { type: 'turn.failed', reason: 'checks', message: 'These checks fail: test' }),
    ],
    new Map(),
  )
  // The checks of Vecdo run after the answer: it is still what the task said. A turn that did not end well shows that,
  // after what an answer of it handed over, which is in the chat of the task too.
  expect(lines.map(({ kind, at: time }) => [kind, time])).toEqual([
    ['said', 140],
    ['delivered', 140],
    ['to', 150],
    ['delivered', 180],
    ['ended', 180],
  ])
  expect(lines[1]).toMatchObject({
    member: 3,
    workspaceId: 'w3',
    // Its files are in its workspace, and its pages are those of its project, which may be another one than the main
    // chat's.
    projectId: 'p9',
    handedOver: { title: 'Files', items: items.slice(0, 2) },
  })
})

test('of several answers in a turn, a main chat shows the last, never two run together', () => {
  // A check fails, and the agent answers again in words alone: its second answer, and the list of the turn.
  expect(
    linesOf([
      started(1, 'Write the guide'),
      at(2, { type: 'text.delta', text: `Ready.\n\n${status({ done: ['The guide'] })}` }),
      at(3, { type: 'delivered', title: 'First', items: items.slice(0, 1) }),
      at(4, { type: 'check.started', name: 'test', command: 'pnpm test' }),
      at(5, { type: 'check.finished', name: 'test', ok: false, seconds: 1, output: 'x' }),
      at(6, { type: 'text.delta', text: 'That check passes now.' }),
      at(7, { type: 'check.started', name: 'test', command: 'pnpm test' }),
      at(8, { type: 'turn.finished' }),
    ]),
  ).toEqual(['That check passes now.', 'list First'])
  // The list of the second answer has what the first handed over too: the engine carries it. One line for the turn.
  expect(
    linesOf([
      started(1, 'Write the guide'),
      at(2, { type: 'text.delta', text: 'Ready.' }),
      at(3, { type: 'delivered', title: 'First', items: items.slice(0, 1) }),
      at(4, { type: 'review.started', accountId: crypto.randomUUID(), model: 'echo' }),
      at(5, { type: 'tool.started', id: 'fix', kind: 'edit', title: 'guide.md' }),
      at(6, { type: 'text.delta', text: 'Fixed what the review found.' }),
      at(7, { type: 'delivered', title: 'Second', items: items.slice(1, 2) }),
      at(8, { type: 'turn.finished' }),
    ]),
  ).toEqual(['Fixed what the review found.', 'list Second'])
  // An answer that ended while its jobs ran, and what the agent said after them: the pull request stays in the list.
  expect(
    linesOf([
      started(1, 'Open the pull request and watch it'),
      at(2, { type: 'text.delta', text: 'It is open. I watch its checks.' }),
      at(3, { type: 'jobs', jobs: [{ id: 'ci', title: 'Watching', since: 0 }], waiting: true }),
      at(4, { type: 'delivered', title: 'Pull request', items: items.slice(1, 2) }),
      at(5, { type: 'jobs', jobs: [], waiting: false }),
      at(6, { type: 'text.delta', text: 'The checks are green.' }),
      at(7, { type: 'turn.finished' }),
    ]),
  ).toEqual(['The checks are green.', 'list Pull request'])
  // The same list as in the chat of the task, as the owner chose (4a), also before the turn has ended: while the jobs of
  // an answer still run, which may take hours, and when the user stops the turn while it waits.
  const waiting = [
    started(1, 'Open the pull request and watch it'),
    at(2, { type: 'text.delta', text: 'It is open. I watch its checks.' }),
    at(3, { type: 'jobs', jobs: [{ id: 'ci', title: 'Watching', since: 0 }], waiting: true }),
    at(4, { type: 'delivered', title: 'Pull request', items: items.slice(1, 2) }),
  ]
  expect(linesOf(waiting)).toEqual(['list Pull request'])
  expect(familyLines(member, waiting, new Map())[0]).toMatchObject({ at: 4, workspaceId: 'w3' })
  expect(linesOf([...waiting, at(5, { type: 'turn.stopped', by: 'user' })])).toEqual(['list Pull request', 'ended'])
  // Once, also with a turn after it.
  expect(
    linesOf([
      ...waiting,
      at(5, { type: 'turn.stopped', by: 'user' }),
      started(6, 'Go on'),
      at(7, { type: 'text.delta', text: 'Done.' }),
      at(8, { type: 'turn.finished' }),
    ]),
  ).toEqual(['list Pull request', 'ended', 'to', 'Done.'])
  // What the agent wrote before it did something is no answer, and a turn that only worked says nothing.
  expect(
    linesOf([
      started(1, 'Fix it'),
      at(2, { type: 'text.delta', text: 'Let me look.' }),
      at(3, { type: 'tool.started', id: 'a', kind: 'read', title: 'x' }),
      at(4, { type: 'turn.finished' }),
    ]),
  ).toEqual([])
})

test('beside the pictures that a task showed, the list is a line of its own, which starts with its own event', () => {
  const shot = (time: number, name: string) =>
    at(time, {
      type: 'file.shown',
      file: { id: crypto.randomUUID(), name, mediaType: 'image/png', size: 70 },
      title: null,
    })
  const events = [
    started(1, 'Draw the checkout'),
    shot(2, 'dark.png'),
    shot(3, 'light.png'),
    at(4, { type: 'text.delta', text: 'Two designs, in the pull request.' }),
    at(5, { type: 'delivered', title: null, items: items.slice(1, 2) }),
    at(6, { type: 'check.started', name: 'test', command: 'pnpm test' }),
    at(7, { type: 'check.finished', name: 'test', ok: false, seconds: 1, output: 'x' }),
    // More than a minute later: a new line of pictures.
    shot(90_000, 'dark-fixed.png'),
    at(90_001, { type: 'text.delta', text: 'Fixed the dark one.' }),
    at(90_002, { type: 'delivered', title: null, items: items.slice(0, 2) }),
  ]
  const kinds = (lines: ReturnType<typeof familyLines>) =>
    lines.map((line) => (line.kind === 'files' ? `files ${line.files.length}` : line.kind))
  // The pictures where they were shown, as the owner chose for them, and the one list of the turn at its end.
  const ended = familyLines(member, [...events, at(90_003, { type: 'turn.finished' })], new Map())
  expect(kinds(ended)).toEqual(['files 2', 'files 1', 'said', 'delivered'])
  // While the turn still runs: the list where it stands, by its time, also with a picture after it.
  const running = familyLines(member, [...events, shot(200_000, 'light-fixed.png')], new Map())
  expect(kinds(running)).toEqual(['files 2', 'files 1', 'files 1', 'delivered'])
  expect(running.at(-1)).toMatchObject({ at: 90_002, handedOver: { items: items.slice(0, 2) } })
  // The chat tells the lines of a task apart by the event that each starts with: no two lines start with the same.
  for (const lines of [ended, running]) expect(new Set(lines.map((line) => line.seq)).size).toBe(lines.length)
  // That of the list is the event of the list, so that it stays the same line when the turn ends.
  expect(running.at(-1)?.seq).toBe(ended.at(-1)?.seq)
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

test('in a main chat, a file of a task says where it is by the folders of its task', () => {
  // The folders of a task: its own, named after its project, and those of the other repositories it changes.
  const workspace = {
    path: '/work/vecdo/workspaces/shop-app/guide',
    repositories: [{ repository: '/code/site', path: '/work/vecdo/workspaces/shop-app/guide-site' }],
  } as unknown as Workspace
  const places = placesOfTask(workspace, { path: '/code/shop-app' })
  expect(places).toEqual([
    { repository: null, path: '/work/vecdo/workspaces/shop-app/guide', name: 'shop-app' },
    { repository: '/code/site', path: '/work/vecdo/workspaces/shop-app/guide-site', name: 'site' },
  ])
  expect(placesOfTask(workspace, null)[0]).toEqual({ repository: null, path: workspace.path })
  const handedOver = {
    title: null,
    items: [
      { kind: 'file', file: pdf, from: `${workspace.path}/docs/support-guide-2026-12.pdf`, title: null },
      { kind: 'folder', from: '/work/vecdo/workspaces/shop-app/guide-site/pages/help', title: null },
    ] satisfies Delivered[],
  }
  const list = createElement(DeliveredList, { handedOver, read })
  // In the chat of another task, like the main chat, they are in none of its folders: their whole paths.
  const others = [{ repository: null, path: '/work/vecdo/workspaces/shop-app/main', name: 'shop-app' }]
  const elsewhere = renderToStaticMarkup(createElement(TaskPlaces.Provider, { value: others }, list))
  expect(elsewhere).toContain('2.4 MB · /work/vecdo/workspaces/shop-app/guide/docs<')
  // With the folders of their own task around the line: the same short words as in the chat of that task.
  const own = renderToStaticMarkup(createElement(TaskPlaces.Provider, { value: places }, list))
  expect(own).toContain('2.4 MB · shop-app › docs<')
  expect(own).toContain('Folder · site › pages<')
  expect(own).not.toContain('· /work/')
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
  // An answer has one status. When an agent wrote two, only the card of the last one ends with the list.
  const twice = `${status({ done: ['First'] })}\n\nAnd then:\n\n${status({ done: ['Second'] })}`
  const both = renderToStaticMarkup(createElement(Markdown, { text: twice, handedOver }))
  expect(both.match(/aria-label="Where the task stands"/g)).toHaveLength(2)
  expect(both.match(/aria-label="Files and links"/g)).toHaveLength(1)
  expect(both.indexOf('Second')).toBeLessThan(both.indexOf('aria-label="Files and links"'))
})

test('the same list is one thing for the chat, and a folder of Windows has its own name', () => {
  expect(handedOverOf('Files', items)).toBe(handedOverOf('Files', items))
  expect(handedOverOf('Files', items.slice(0, 1))).not.toBe(handedOverOf('Files', items.slice(0, 1)))
  expect(nameOf({ kind: 'folder', from: 'C:\\Users\\me\\shop\\docs\\shots', title: null })).toBe('shots')
})
