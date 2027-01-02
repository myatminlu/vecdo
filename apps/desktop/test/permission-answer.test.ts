// @vitest-environment jsdom
import { type Decision, PERMISSION, trashOnly } from '@vecdo/protocol'
import { act, createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { CHIP_LOOK } from '../src/renderer/composer/Composer.tsx'
import { MessageEditor } from '../src/renderer/composer/MessageEditor.tsx'
import { allows, inOwnWords, isPermission, resultOf } from '../src/renderer/decisions/plan.ts'
import { IdeasPage } from '../src/renderer/ideas/IdeasPage.tsx'
import { useAnswered, withAnswered } from '../src/renderer/state/answered.ts'
import { type EngineState, NO_DATA } from '../src/renderer/state/engine-state.ts'
import { Conversation } from '../src/renderer/task/Conversation.tsx'
import { copyOfPermission } from '../src/renderer/task/Permission.tsx'
import type { Block } from '../src/renderer/task/transcript.ts'

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  document.elementFromPoint ??= () => null
})

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  localStorage.clear()
})

async function drawn(what: ReactNode) {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  await act(async () => root.render(what))
  return holder
}

const CHAT = '00000000-0000-4000-8000-000000000011'
const LINE = 'cd /tmp/shop && node scripts/sync.js --all'
const decision = (fields: Partial<Decision> = {}): Decision => ({
  ...{ id: 'd1', chatId: CHAT, turnId: 't', accountId: 'a', category: 'guard', multiple: false },
  ...{ title: 'Run a script that Vecdo cannot read first?', about: 'Copies the prices of the shop', detail: LINE },
  ...{ status: 'answered', answer: PERMISSION.once, createdAt: 0, answeredAt: 0, options: [], byVecdo: false },
  ...{ byDecider: false, deciding: false, trash: null, also: [], consequence: null },
  ...fields,
})
const trash = [
  { path: '/a', bytes: 1 },
  { path: '/b', bytes: 2 },
] as unknown as Decision['trash']

test('a permission is told apart from a question, and its answer from the words of the user', () => {
  expect(isPermission({ category: 'guard' })).toBe(true)
  for (const category of ['question', 'signIn', 'spend'] as const) expect(isPermission({ category })).toBe(false)
  for (const answer of [PERMISSION.once, PERMISSION.forTask, PERMISSION.always, PERMISSION.everything])
    expect([allows(decision({ answer })), inOwnWords(decision({ answer }))]).toEqual([true, false])
  const no = decision({ answer: PERMISSION.no })
  expect([allows(no), inOwnWords(no)]).toEqual([false, false])
  // Every other answer means no, also one that begins like a yes.
  for (const answer of ['Allow it later', 'use staging']) {
    const own = decision({ answer })
    expect([allows(own), inOwnWords(own)]).toEqual([false, true])
  }
  // Some of what would go to the Trash.
  const some = decision({ category: 'data', trash, answer: trashOnly(['/a']) })
  expect([allows(some), inOwnWords(some), resultOf(some)]).toEqual([true, false, 'Allowed in part'])
  expect(allows(decision({ trash, answer: trashOnly(['/other']) }))).toBe(false)
})

const blocks = (answer: string): Block[] => [
  {
    ...{ type: 'answer', key: 'a1', decisionId: 'd1', question: 'Run a script that Vecdo cannot read first?' },
    ...{ answer, at: 0 },
  },
]
const chat = (list: Block[], answered: Decision[]) =>
  createElement(Conversation, {
    ...{ blocks: list, nameOf: () => ({ name: 'Claude', account: null }), turn: null, folder: '/tmp/shop' },
    ...{ onContinue: null, skills: [], onOpenSkill: () => {} },
    answered: new Map(answered.map((each) => [each.id, each])),
  })

test('the chat says what was allowed: what it does and its command, and a click opens all of it', async () => {
  const long = decision({ detail: 'node scripts/sync.js \\\n  --all\necho done' })
  const holder = await drawn(chat(blocks(PERMISSION.once), [long]))
  const card = holder.querySelector<HTMLButtonElement>('button[aria-expanded]')
  expect(card?.getAttribute('aria-expanded')).toBe('false')
  expect(card?.textContent).toContain('Allowed')
  expect(card?.textContent).toContain('Copies the prices of the shop')
  // One line while it is closed.
  expect(card?.textContent).toContain('node scripts/sync.js --all echo done')
  expect(holder.querySelector('pre')).toBeNull()
  await act(async () => card?.click())
  expect(card?.getAttribute('aria-expanded')).toBe('true')
  expect(holder.querySelector('pre')?.textContent).toBe('node scripts/sync.js \\\n  --all\necho done')
  expect(holder.textContent).toContain('Run a script that Vecdo cannot read first?')
  expect(copyOfPermission(long, null)).toBe(
    'Copies the prices of the shop\nnode scripts/sync.js \\\n  --all\necho done\nAllowed',
  )
})

test('a refusal in own words stands under what was asked, and without its decision the chat says what it knows', async () => {
  const refused = await drawn(chat(blocks('use staging'), [decision({ answer: 'use staging' })]))
  expect(refused.textContent).toContain('Copies the prices of the shop')
  expect(refused.textContent).toContain('Not allowed')
  // Once, as what the user wrote.
  expect(refused.textContent?.match(/use staging/g)).toHaveLength(1)
  expect(copyOfPermission(decision({ answer: 'use staging' }), null)).toContain('Not allowed: use staging')
  // Not come yet, or an engine that does not have it.
  const without = await drawn(chat(blocks(PERMISSION.once), []))
  expect(without.textContent).toContain('Run a script that Vecdo cannot read first?')
  expect(without.textContent).toContain('Allow')
  // A question keeps its look.
  const question = decision({ category: 'question', title: 'Which one?', answer: 'Blue' })
  const asked = await drawn(chat(blocks('Blue'), [question]))
  expect(asked.querySelector('button[aria-expanded]')).toBeNull()
})

test('several answers in one card each say what was allowed', async () => {
  const answers = ['d1', 'd2'].map((decisionId, index) => ({
    ...{ type: 'answer' as const, key: decisionId, decisionId, question: `Question ${index}`, at: 0 },
    answer: index === 0 ? PERMISSION.once : PERMISSION.no,
  }))
  const list = [{ type: 'answers', key: 'all', answers, at: 0 }] as unknown as Block[]
  const second = decision({ id: 'd2', about: 'Deletes the old prices', answer: PERMISSION.no })
  const holder = await drawn(chat(list, [decision(), second]))
  const cards = [...holder.querySelectorAll('button[aria-expanded]')].map((card) => card.textContent)
  expect(cards).toHaveLength(2)
  expect(cards[0]).toContain('AllowedCopies the prices of the shop')
  expect(cards[1]).toContain('Not allowedDeletes the old prices')
})

test('a main chat says of its tasks too what was allowed, and what Vecdo Bot answered keeps its line', async () => {
  const line = (byBot: boolean) => ({
    ...{ kind: 'answered', decisionId: 'd1', question: 'May I?', answer: PERMISSION.once, at: 0, seq: 1 },
    ...{ member: 2, title: 'Prices', byBot },
  })
  const list = (byBot: boolean) => [{ type: 'member', key: 'm', line: line(byBot) }] as unknown as Block[]
  const own = await drawn(chat(list(false), [decision()]))
  expect(own.querySelector('button[aria-expanded]')?.textContent).toContain('AllowedCopies the prices of the shop')
  const bot = await drawn(chat(list(true), [decision()]))
  expect(bot.querySelector('button[aria-expanded]')).toBeNull()
  expect(bot.textContent).toContain('May I?')
})

/** The ids of the answered decisions of the chat, as a screen gets them. */
const Answered = ({ state }: { state: EngineState }) => [...useAnswered(state, [CHAT]).keys()].join()

test('the answered decisions of a chat are read once and kept up, only those of the chats that are shown', async () => {
  const other = decision({ id: 'x', chatId: 'other' })
  const waiting = decision({ id: 'w', status: 'waiting', answer: null })
  const none = new Map<string, Decision>()
  // An older engine gives those of every chat.
  expect([...withAnswered(none, [decision(), other, waiting], [CHAT]).keys()]).toEqual(['d1'])
  expect(withAnswered(none, [other], [CHAT])).toBe(none)

  const request = vi.fn(async (_method: string, _params: object) => [decision()])
  let hear = (_decision: Decision) => {}
  const stop = vi.fn()
  const onDecision = (listener: typeof hear) => {
    hear = listener
    return stop
  }
  const state = { client: { request }, onDecision } as unknown as EngineState
  const holder = await drawn(createElement(Answered, { state }))
  expect(holder.textContent).toBe('d1')
  await act(async () => hear(decision({ id: 'd3' })))
  expect(holder.textContent).toBe('d1,d3')
  expect(request.mock.calls).toEqual([['decision.list', { status: 'answered', chatId: CHAT }]])
  unmounts.pop()?.()
  expect(stop).toHaveBeenCalledOnce()
})

/** What a drag from another app has, as the page and the composer read it. */
const drag = (type: string, files: File[] = []) => {
  const event = new Event(type, { bubbles: true, cancelable: true }) as Event & { dataTransfer: unknown }
  event.dataTransfer = {
    ...{ types: files.length > 0 ? ['Files'] : ['text/plain'], files, dropEffect: 'none' },
    items: files.map((file) => ({ kind: 'file', getAsFile: () => file, webkitGetAsEntry: () => null })),
    getData: (kind: string) => (kind === 'text/plain' && files.length === 0 ? 'Make it blue' : ''),
  }
  return event
}

test('a drop on the words of a composer is heard by what is around it, and says that it is taken', async () => {
  const onDrop = vi.fn((event: { defaultPrevented: boolean }) => event.defaultPrevented)
  const onAdd = vi.fn()
  const editor = createElement(MessageEditor, {
    ...{ value: '', onChange: () => {}, onCaret: () => {}, placeholder: 'Message', className: undefined },
    ...{ look: CHIP_LOOK, shownOf: () => ({ detail: null, picture: null }), onKeyDown: () => {} },
    ...{ onTextPaste: () => false, onAdd, onParts: () => {}, onChip: () => {} },
  })
  const holder = await drawn(createElement('div', { onDrop }, editor))
  const words = holder.querySelector('[data-composer]')
  await act(async () => void words?.dispatchEvent(drag('drop', [new File(['x'], 'shot.png', { type: 'image/png' })])))
  expect(onDrop).toHaveReturnedWith(true)
  expect(onAdd).toHaveBeenCalledOnce()
})

test('the dashes around Ideas go when something was dropped on its words, and it comes in once', async () => {
  const request = vi.fn(async () => null)
  // jsdom puts nothing into a field by itself.
  const put = vi.fn((_command: string, _ui?: boolean, _html?: string) => true)
  document.execCommand = put
  const state = { client: { request } } as unknown as EngineState
  const holder = await drawn(
    createElement(IdeasPage, {
      ...{ state, data: NO_DATA, tasks: [], onStart: () => {}, onOpenTask: () => {}, onAdded: () => {} },
    }),
  )
  const page = holder.querySelector('section')
  const words = holder.querySelector('[data-composer]')
  const quiet = page?.className
  const file = new File(['x'], 'notes.txt', { type: 'text/plain' })
  await act(async () => void words?.dispatchEvent(drag('dragover', [file])))
  expect(page?.className).not.toBe(quiet)
  await act(async () => void words?.dispatchEvent(drag('drop', [file])))
  expect(page?.className).toBe(quiet)
  await act(async () => void (await vi.waitFor(() => expect(put).toHaveBeenCalled())))
  // The page did not take it as well.
  expect(put.mock.calls.filter(([, , html]) => html?.includes('notes.txt'))).toHaveLength(1)
  expect(localStorage.length).toBe(0)
})
