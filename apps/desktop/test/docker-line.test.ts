// @vitest-environment jsdom
import type { ChatEvent, TurnEvent } from '@vecdo/protocol'
import { act, createElement, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ChangesTool } from '../src/renderer/panel/ChangesTool.tsx'
import { Conversation } from '../src/renderer/task/Conversation.tsx'
import { type Block, type CheckStep, checkWords, dockerWait, transcript } from '../src/renderer/task/transcript.ts'

// Docker and the services that work waits for, in the chat of a task. As the owner wants it since 2026-12-30, an icon and
// a colour say how it is, and all of the words are for the mouse, for screen readers and for whoever opens the line.

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})
const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

const started = (text = 'Go'): TurnEvent => ({ type: 'turn.started', accountId: 'a', model: 'opus', text })
const WHY = 'because the check test needs shop-postgres on port 55432, where nobody answers, and Docker is closed'
type Notice = Extract<TurnEvent, { type: 'notice' }>
const note = (state: NonNullable<Notice['service']>['state'], line: string, text = `${line}.`): Notice => ({
  ...{ type: 'notice', text, service: { state, line } },
})
const opens = note('runs', 'Vecdo opens Docker Desktop', `Vecdo opens Docker Desktop, ${WHY}.`)
const opened = note('ready', 'Vecdo opened Docker Desktop and started shop-postgres')
const waitsForYou: Notice = {
  ...note('waits', 'Docker Desktop may wait for you', 'Docker Desktop may wait for you: look at its window.'),
  needsYou: true,
}
const lacks = note(
  'lacks',
  'Docker is not installed on this computer · test',
  'The check test needs a service. Docker is not installed on this computer. Only you install it.',
)

const eventsOf = (list: readonly (TurnEvent | [turnId: string, event: TurnEvent])[]): ChatEvent[] =>
  list.map((one, n) => {
    const [turnId, event] = Array.isArray(one) ? one : ['t1', one]
    return { chatId: 'c', turnId, seq: n + 1, at: 1_000 * (n + 1), event }
  })
const blocksOf = (...list: (TurnEvent | [string, TurnEvent])[]) => transcript(eventsOf(list))
/** What of a chat is about Docker, each in one line. */
const linesOf = (blocks: Block[]) =>
  blocks.flatMap((block) => {
    if (block.type === 'left') return [`card: ${block.text}`]
    if (block.type !== 'note' || block.note.kind !== 'docker') return []
    const { state, line, over } = block.note
    return [`${state}${over ? ' (over)' : ''}: ${line}`]
  })

test('one line says how it goes, in the place where it began', () => {
  const blocks = blocksOf(started(), opens, opened)
  expect(linesOf(blocks)).toEqual(['ready: Vecdo opened Docker Desktop and started shop-postgres'])
  expect(blocks.at(-1)).toMatchObject({
    ...{ type: 'note', key: '2' },
    note: { text: `Vecdo opens Docker Desktop, ${WHY}.\nVecdo opened Docker Desktop and started shop-postgres.` },
  })
  const room = note('waits', 'Docker Desktop waits for free memory', 'Vecdo waits before it opens Docker Desktop.')
  expect(linesOf(blocksOf(started(), room))).toEqual(['waits: Docker Desktop waits for free memory'])
  expect(linesOf(blocksOf(started(), room, opens))).toEqual(['runs: Vecdo opens Docker Desktop'])
  // Also when the user wrote something meanwhile, and what comes after that is new.
  const added: TurnEvent = { type: 'message.added', id: 'm', text: 'And the footer', attachments: [] }
  const both = blocksOf(started(), opens, added, opened, lacks)
  expect(both.map(({ type }) => type)).toEqual(['user', 'note', 'user', 'note'])
  expect(linesOf(both)).toEqual([
    'ready: Vecdo opened Docker Desktop and started shop-postgres',
    'lacks: Docker is not installed on this computer · test',
  ])
  // A note about something else never changes it, and an engine from before that says it only in words.
  expect(linesOf(blocksOf(started(), opens, { type: 'notice', text: 'A file changed.' }))).toEqual([
    'runs: Vecdo opens Docker Desktop',
  ])
  const old = blocksOf(started(), { type: 'notice', text: 'Vecdo opens Docker Desktop.' })
  expect(old.at(-1)).toMatchObject({ note: { kind: 'notice', text: 'Vecdo opens Docker Desktop.' } })
})

test('the card for what only the user can do takes the place of the line that Vecdo is at it', () => {
  const gaveUp = note('lacks', 'Docker was not ready in Docker Desktop after 5 minutes · test')
  const blocks = blocksOf(started(), opens, waitsForYou, gaveUp)
  expect(linesOf(blocks)).toEqual([
    'card: Docker Desktop may wait for you: look at its window.',
    'lacks: Docker was not ready in Docker Desktop after 5 minutes · test',
  ])
})

test('each turn has its own line, and one that ended, was stopped or was cut off waits no longer', () => {
  const next: [string, TurnEvent][] = [
    ['t2', started('Another')],
    ['t2', opens],
  ]
  // The merge of the turn before still needs it, while the next one asks for it too.
  const both = blocksOf(started(), { type: 'turn.finished' }, opens, ...next, opened)
  expect(linesOf(both)).toEqual([
    'ready: Vecdo opened Docker Desktop and started shop-postgres',
    'runs: Vecdo opens Docker Desktop',
  ])
  for (const end of [
    { type: 'turn.finished' },
    { type: 'turn.stopped', by: 'user' },
    { type: 'turn.stopped', by: 'engine' },
    { type: 'turn.paused', by: 'user', kept: 0 },
    { type: 'turn.failed', reason: 'crashed', message: 'It ended.' },
  ] satisfies TurnEvent[]) {
    const blocks = blocksOf(started(), opens, end)
    expect(linesOf(blocks)).toEqual(['runs (over): Vecdo opens Docker Desktop'])
    expect(dockerWait(blocks, 't1')).toBeNull()
  }
  // Nor one whose merge was stopped, which runs beside the turns.
  const merge = { state: 'left', why: 'You stopped it.', steps: [], commit: null, url: null } as unknown
  const stopped = { type: 'merge', runId: 'r', merge } as TurnEvent
  expect(linesOf(blocksOf(started(), { type: 'turn.finished' }, opens, stopped))).toEqual([
    'runs (over): Vecdo opens Docker Desktop',
  ])
})

test('what the turn waits for is known also after a message of the user, and never by the wait of another turn', () => {
  const added: TurnEvent = { type: 'message.added', id: 'm', text: 'And the footer', attachments: [] }
  const waits = blocksOf(started(), opens, added)
  expect(dockerWait(waits, 't1')).toBe('runs')
  expect(dockerWait(waits, 't2')).toBeNull()
  expect(dockerWait(waits, undefined)).toBeNull()
  expect(dockerWait(blocksOf(started(), note('waits', 'Docker Desktop waits for power')), 't1')).toBe('waits')
  expect(dockerWait(blocksOf(started(), opens, opened), 't1')).toBeNull()
  expect(dockerWait(blocksOf(started(), opens, waitsForYou), 't1')).toBeNull()
})

async function show(element: ReactElement) {
  const place = document.body.appendChild(document.createElement('div'))
  const root = createRoot(place)
  unmounts.push(() => act(() => root.unmount()))
  await act(async () => root.render(element))
  return place
}
const running = {
  ...{ id: 't1', colour: '#7fa7f8', waiting: false },
  worked: { ms: 0, since: 0 },
} as unknown as NonNullable<Parameters<typeof Conversation>[0]['turn']>
const chatOf = (blocks: Block[], turn: typeof running | null, chatId = 'c') =>
  createElement(Conversation, {
    ...{ blocks, turn, chatId, folder: null, skills: [] },
    nameOf: (id: string) => ({ name: id, account: null }),
    onContinue: () => {},
    onOpenSkill: () => {},
  })
const chat = (blocks: Block[], turn: typeof running | null = null) => show(chatOf(blocks, turn))
const marksIn = (place: ParentNode) =>
  [...place.querySelectorAll('[role="img"][aria-label]')].map((mark) => mark.getAttribute('aria-label'))

test('the line has an icon that a screen reader says, a few words, and all of them on hover and when it is opened', async () => {
  const place = await chat(blocksOf(started(), opens, opened))
  const line = [...place.querySelectorAll('button')].find((one) => one.textContent?.includes('Docker'))
  expect(line?.textContent).toBe('Vecdo opened Docker Desktop and started shop-postgres')
  expect(marksIn(line as HTMLElement)).toEqual(['Ready'])
  expect(line?.title).toContain(WHY)
  expect(line?.getAttribute('aria-expanded')).toBe('false')
  expect(place.textContent).not.toContain('nobody answers')
  // With the keyboard it is a button like any other.
  await act(async () => line?.click())
  expect(line?.getAttribute('aria-expanded')).toBe('true')
  // What the line says itself does not stand under it once more.
  expect(line?.nextElementSibling?.textContent).toBe(`Vecdo opens Docker Desktop, ${WHY}.`)
  expect(line?.title).toBe('')
})

test('what is opened in one chat is not open in the next one, and still is when the user comes back', async () => {
  const run: TurnEvent[] = [
    { type: 'check.started', name: 'test', command: 'pnpm test' },
    { type: 'check.finished', name: 'test', ok: true, seconds: 1, output: '' },
  ]
  // Both have the same lines, so nothing but the chat tells them apart.
  const blocks = blocksOf(started(), ...run, opens, opened)
  const place = document.body.appendChild(document.createElement('div'))
  const root = createRoot(place)
  unmounts.push(() => act(() => root.unmount()))
  const openIn = async (chatId: string) => {
    await act(async () => root.render(chatOf(blocks, null, chatId)))
    return [...place.querySelectorAll('[aria-expanded]')].map((line) => line.getAttribute('aria-expanded'))
  }
  expect(await openIn('c')).toEqual(['false', 'false'])
  for (const line of place.querySelectorAll<HTMLElement>('[aria-expanded]')) await act(async () => line.click())
  expect(await openIn('c')).toEqual(['true', 'true'])
  expect(await openIn('d')).toEqual(['false', 'false'])
  expect(await openIn('c')).toEqual(['true', 'true'])
})

test('a line that says all there is to say is no button that opens nothing', async () => {
  const place = await chat(blocksOf(started(), opened))
  const [line] = place.querySelectorAll('[data-copy-text="Vecdo opened Docker Desktop and started shop-postgres."]')
  expect(line?.textContent).toBe('Vecdo opened Docker Desktop and started shop-postgres')
  expect(marksIn(line as HTMLElement)).toEqual(['Ready'])
  expect([line?.querySelector('button'), line?.querySelector('[title]')]).toEqual([null, null])
})

test.each([
  ['Waiting', note('waits', 'Docker Desktop waits for free memory')],
  ['Under way', opens],
  ['Ready', opened],
  ['Missing', lacks],
])('its icon says "%s"', async (says, event) => {
  const place = await chat(blocksOf(started(), event), running)
  expect(marksIn(place)).toEqual([says])
})

test('while it waits the working line says for what, and stands still where nothing happens', async () => {
  const working = async (...list: TurnEvent[]) => {
    const place = await chat(blocksOf(started(), ...list), running)
    const line = place.querySelector('[aria-live="polite"]')
    return {
      says: line?.textContent?.replace(/^[\d:]+/, ''),
      moves: line?.querySelector('animate, [class*="working"]'),
    }
  }
  expect((await working(opens)).says).toContain('Waiting for Docker')
  expect((await working(note('waits', 'Docker Desktop waits for power'))).says).toContain('Waiting for Docker')
  expect((await working(opens, opened)).says).toContain('Thinking')
})

const check = (more: Partial<CheckStep>): CheckStep => ({
  ...{ name: 'test', command: 'pnpm test', ok: null, output: '' },
  ...more,
})
const needs = 'shop-postgres on port 55432, where nobody answers, and Docker is closed'
const EACH: [string, CheckStep][] = [
  ['Waits for its turn', check({ waits: true })],
  ['Runs now', check({})],
  ['Passes', check({ ok: true })],
  ['Fails', check({ ok: false })],
  [
    'Not tested. It needs shop-postgres on port 55432, where nobody answers, and Docker is closed. Without that it says nothing of the code.',
    check({ ok: false, needs }),
  ],
]

test.each(EACH)(
  'a check has one icon for how it is, and its words are for the mouse and a screen reader: %s',
  async (words, one) => {
    expect(checkWords(one)).toBe(words)
    const panel = await show(
      createElement(ChangesTool, {
        ...{ groups: [], checks: [one], opened: null, others: [] },
        ...{ onOpen: () => {}, onAlso: () => {} },
      }),
    )
    expect(panel.textContent).toBe('Checkstest')
    expect(marksIn(panel)).toEqual([words])
    expect([...panel.querySelectorAll('[title]')].map((row) => (row as HTMLElement).title)).toEqual([words])
  },
)

test('the steps of a check say with their icon how it was, and keep what it printed', async () => {
  const run = (name: string, more: Partial<Extract<TurnEvent, { type: 'check.finished' }>>): TurnEvent[] => [
    { type: 'check.started', name, command: `pnpm ${name}` },
    { type: 'check.finished', name, ok: true, seconds: 1, output: '', ...more },
  ]
  const blocks = blocksOf(started(), ...run('lint', {}), ...run('test', { ok: false, output: 'ECONNREFUSED', needs }))
  const place = await chat(blocks)
  const line = [...place.querySelectorAll('button')].find((one) => one.textContent?.includes('lacks'))
  expect(line?.textContent).toBe('Test lacks a service')
  expect(line?.title).toBe(`test: ${checkWords(check({ ok: false, needs }))}`)
  await act(async () => line?.click())
  expect(marksIn(place)).toEqual(['Passes', checkWords(check({ ok: false, needs }))])
  expect(place.textContent).toContain('ECONNREFUSED')
  for (const word of ['passed', 'not tested', 'It needs']) expect(place.textContent).not.toContain(word)
})
