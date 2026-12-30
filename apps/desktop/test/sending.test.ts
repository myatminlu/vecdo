// @vitest-environment jsdom
import type { ChatEvent, SharedFolder, TurnEvent } from '@vecdo/protocol'
import { act } from 'react'
import { afterEach, beforeAll, expect, onTestFinished, test, vi } from 'vitest'
import { longChat } from '../../engine/test/long-chat.ts'
import { keepFile, keepFolder, placeChip, textOf } from '../src/renderer/composer/chips.ts'
import { flushDrafts, readDraft, readPick, readSending, saveDraft, savePick } from '../src/renderer/composer/drafts.ts'
import { ENDED_AFTER_MS, hasMessage } from '../src/renderer/composer/sending.ts'
import type { Task } from '../src/renderer/shell/plan.ts'
import { account, botTask, engineOf, fillPage, openWindow, type PlayedEngine, settle, taskOf } from './chat-window.ts'
import { edit, pasteInto, slowFile } from './editing.ts'

// What the user sends leaves the box and stands in the chat in that moment, however long the chat is and however busy
// the engine: before, both waited for its answer. It is honest all the same: what the engine does not take comes back
// into the box with why, nothing goes twice, and nothing is lost when a window closes or a connection breaks.

beforeAll(async () => {
  fillPage()
  await import('../src/renderer/shell/Shell.tsx')
}, 60_000)

afterEach(() => {
  vi.useRealTimers()
  localStorage.clear()
})

type Params = Record<string, unknown>
/** What becomes of a message: its turn begins, or the agent that works gets it, as the engine writes it down. */
const begins = ({ id, accountId, model, text, about, chips }: Params): [string, TurnEvent] => [
  String(id),
  { type: 'turn.started', accountId, model, effort: null, text, about: about ?? null, chips } as TurnEvent,
]

/** An engine that takes a message when the test lets it, or refuses it. */
function slowEngine(tasks: Task[], events: Record<string, ChatEvent[]> = {}, accounts = [account]) {
  const waiting: { params: Params; take: () => Promise<void>; refuse: (why: string) => Promise<void> }[] = []
  const engine: PlayedEngine = engineOf({
    ...{ tasks, events },
    answers: {
      'account.list': () => accounts,
      'turn.start': (params) =>
        new Promise((resolve, reject) => {
          const settled = async (does: () => void) => {
            does()
            await settle()
          }
          waiting.push({
            params,
            take: () =>
              settled(() => {
                engine.comes(String(params.chatId), ...begins(params))
                resolve({})
              }),
            refuse: (why) => settled(() => reject(new Error(why))),
          })
        }),
    },
  })
  return { ...engine, waiting }
}

async function shown(engine: PlayedEngine, title: string) {
  const window = await openWindow(engine)
  onTestFinished(window.close)
  await window.open(title)
  /** How often these words stand in the chat, each in a message of the user. */
  const said = (words: string) =>
    [...window.holder.querySelectorAll('[data-message]')].filter((one) => one.textContent?.includes(words)).length
  const problem = () => window.holder.querySelector('[role="alert"]')?.textContent ?? null
  const box = () => window.editor().textContent
  const says = async (words: string) => {
    window.types(words)
    await window.press('Send')
  }
  return { ...window, said, problem, box, says }
}

let chats = 0
/** A chat of its own for each test, called "Prices", with the engine that has it and where its draft is. */
function prices(others: Task[] = []) {
  const id = `prices-${++chats}`
  const events = longChat(id, 20)
  return { id, key: `chat:${id}`, events, engine: slowEngine([taskOf(id, 'Prices'), ...others], { [id]: events }) }
}

test('a message leaves the box and stands in the chat before the engine has answered, and never twice', async () => {
  const { engine, key } = prices()
  const { says, said, box, holder, problem } = await shown(engine, 'Prices')
  await says('ဈေးနှုန်းကို ပြင်ပေးပါ')
  expect(box()).toBe('')
  expect(said('ဈေးနှုန်းကို ပြင်ပေးပါ')).toBe(1)
  const own = holder.querySelector('[data-message^="sending:"]')
  expect(own?.textContent).toContain('Sending…')
  // Nothing can be said about one that the engine does not have.
  expect([...(own?.querySelectorAll('button') ?? [])].map((one) => one.textContent)).not.toContain('Reply')
  expect(engine.waiting).toHaveLength(1)

  // It is the same message in the moment that the engine has it.
  await engine.waiting[0]?.take()
  expect(said('ဈေးနှုန်းကို ပြင်ပေးပါ')).toBe(1)
  expect(holder.querySelector('[data-message^="sending:"]')).toBeNull()
  expect(holder.textContent).not.toContain('Sending…')
  expect(problem()).toBeNull()
  await vi.waitFor(() => expect(readSending(key)).toEqual([]), 3_000)
  expect(said('ဈေးနှုန်းကို ပြင်ပေးပါ')).toBe(1)
})

test('what the engine refuses is in the box again with why, and goes as the same message until it is changed', async () => {
  const { engine } = prices()
  const { says, said, box, problem, press, types } = await shown(engine, 'Prices')
  await says('Round them')
  await engine.waiting[0]?.refuse('This login is paused.')
  expect(box()).toBe('Round them')
  expect(said('Round them')).toBe(0)
  expect(problem()).toBe('Your message was not sent. This login is paused.')

  await press('Send')
  expect(box()).toBe('')
  // Why the last one did not go says nothing of this one.
  expect(problem()).toBeNull()
  await engine.waiting[1]?.refuse('This login is paused.')
  types('Round them to 10')
  await press('Send')
  const ids = engine.turns().map(({ id }) => id)
  expect(ids[1]).toBe(ids[0])
  expect(ids[2]).not.toBe(ids[0])
  await engine.waiting[2]?.take()
  expect([said('Round them to 10'), box(), problem()]).toEqual([1, '', null])
})

test('what the engine refuses comes back with its files, also with one that stays where it is, and goes with them', async () => {
  const { engine, key } = prices()
  const { press, composer, holder, problem } = await shown(engine, 'Prices')
  const list = { id: crypto.randomUUID(), name: 'prices.csv', mediaType: 'text/csv', data: 'MSwy' }
  keepFile({ ...list, size: 3, preview: null, from: null, thumb: null })
  // Too large for a message: its agent reads it where it is.
  const film: SharedFolder = {
    ...{ path: '/Users/me/match.mov', name: 'match.mov', file: true, files: 1, bytes: 2 ** 30, more: false },
    entries: [],
  }
  keepFolder(film)
  const words = textOf(['Compare ', { k: 'file', id: list.id, name: list.name }, ' with ', placeChip(film), ' please'])
  act(() => saveDraft(key, words))
  const chips = (within: ParentNode | null | undefined) =>
    [...(within?.querySelectorAll('[data-chip]') ?? [])].map((chip) => chip.textContent)
  const both = ['prices.csv', 'match.mov']
  expect(chips(composer())).toEqual(both)

  await press('Send')
  expect(chips(composer())).toEqual([])
  const own = holder.querySelector('[data-message^="sending:"]')
  expect([own?.textContent?.includes('Compare prices.csv with match.mov please'), chips(own)]).toEqual([true, both])
  await engine.waiting[0]?.refuse('The disk is full')
  expect([readDraft(key), chips(composer())]).toEqual([words, both])
  expect(problem()).toContain('The disk is full')

  await press('Send')
  const [first, second] = engine.turns()
  expect(first).toMatchObject({ attachments: [list], folders: [film.path] })
  expect(second).toEqual(first)
})

test('a file that is still read when its message goes is not lost, but waits in the box for the next one', async () => {
  Object.defineProperty(document, 'execCommand', { configurable: true, value: edit })
  const { engine } = prices()
  const { types, press, box, editor } = await shown(engine, 'Prices')
  types('Look at this')
  const { file, read } = slowFile('prices.csv')
  await act(async () => pasteInto(editor(), [file]))
  await press('Send')
  expect(box()).toBe('')
  await read()
  expect(box()?.trim()).toBe('prices.csv')
  await engine.waiting[0]?.take()
  expect(box()?.trim()).toBe('prices.csv')
  await press('Send')
  expect([box(), engine.turns()]).toMatchObject([
    '',
    [{ text: 'Look at this' }, { attachments: [{ name: 'prices.csv' }] }],
  ])
})

test('without an account nothing leaves the box, which connects one first', async () => {
  const engine = slowEngine([taskOf('prices', 'Prices')], { prices: longChat('prices', 5) }, [])
  const { says, said, box } = await shown(engine, 'Prices')
  await says('Round them')
  expect([box(), said('Round them'), engine.turns()]).toEqual(['Round them', 0, []])
  expect(document.querySelector('[role="menu"]')?.textContent).toContain(
    'Connect an account to send your message. It stays in the box.',
  )
})

test('messages go one after the other, and those after one that was refused come back with it, in their order', async () => {
  const { engine, key } = prices()
  const { says, said, box, types } = await shown(engine, 'Prices')
  await says('First')
  await says('Second')
  await says('Third')
  // The next one waits, because it may go on from the one before.
  expect(engine.turns().map(({ text }) => text)).toEqual(['First'])
  expect([said('First'), said('Second'), said('Third')]).toEqual([1, 1, 1])
  await engine.waiting[0]?.take()
  expect(engine.turns().map(({ text }) => text)).toEqual(['First', 'Second'])
  types('And this')
  await engine.waiting[1]?.refuse('The disk is full')
  expect(engine.turns()).toHaveLength(2)
  expect(readDraft(key)).toBe('Second\n\nThird\n\nAnd this')
  expect(box()).toContain('Second')
  expect([said('First'), said('Second'), said('Third')]).toEqual([1, 0, 0])
})

test('two presses on one message send it once', async () => {
  const { engine, key } = prices()
  const { types, button } = await shown(engine, 'Prices')
  types('Once')
  const send = button('Send')
  act(() => {
    send.click()
    send.click()
  })
  await settle()
  expect(engine.turns()).toHaveLength(1)
  expect(readSending(key)).toHaveLength(1)
})

test('one that was refused while another chat shows is told there, and is in its own box again', async () => {
  const { engine } = prices([taskOf('emails', 'Emails')])
  const { says, open, box, problem, holder, types } = await shown(engine, 'Prices')
  await says('Round them')
  await open('Emails')
  types('Another thing')
  await engine.waiting[0]?.refuse('The connection to the engine was closed')
  expect(holder.querySelector('[role="status"]')?.textContent).toContain(
    'Your message to “Prices” was not sent. It is in its message box again.',
  )
  expect([box(), problem()]).toEqual(['Another thing', null])
  await open('Prices')
  expect(box()).toBe('Round them')
  expect(problem()).toBe('Your message was not sent. The connection to the engine was closed')
})

test('a message that the engine has although its answer was lost is not sent again', async () => {
  const { engine, id } = prices()
  const { says, said, box, problem } = await shown(engine, 'Prices')
  await says('Round them')
  const [first] = engine.waiting
  await first?.refuse('The connection to the engine was closed')
  expect(box()).toBe('Round them')
  // Connected again, the chat has it.
  engine.comes(id, ...begins(first?.params ?? {}))
  await settle()
  expect([box(), said('Round them'), problem()]).toEqual(['', 1, null])
})

test('what a window that ended was sending comes back once it cannot go any more, unless the chat has it', async () => {
  const about = { reply: null, about: null, to: null }
  const [had, lost] = [crypto.randomUUID(), crypto.randomUUID()]
  const { id, key, engine } = prices()
  engine.comes(id, ...begins({ id: had, text: 'It has this' }))
  expect(hasMessage(engine.stored.get(id) ?? [], had)).toBe(true)
  const kept = (at: number) =>
    localStorage.setItem(
      'vecdo.drafts',
      JSON.stringify({
        [key]: {
          ...{ text: 'Typed after them', at },
          sending: [
            { ...about, id: had, text: 'It has this', at },
            { ...about, id: lost, text: 'It never got this', at },
          ],
        },
      }),
    )
  // A moment ago: another window may still send it.
  kept(Date.now())
  const { said, box, problem, close } = await shown(engine, 'Prices')
  expect([said('It has this'), said('It never got this'), box(), problem()]).toEqual([1, 1, 'Typed after them', null])
  close()
  flushDrafts()

  kept(Date.now() - ENDED_AFTER_MS)
  const later = await shown(engine, 'Prices')
  expect(readDraft(key)).toBe('It never got this\n\nTyped after them')
  expect(later.problem()).toContain('Vecdo ended while your message was on its way.')
  expect(later.said('It never got this')).toBe(0)
  expect(engine.turns()).toEqual([])
})

test('a message to a task of a main chat stands there at once too, and comes back for the same task', async () => {
  const main = taskOf('main', 'Shop')
  const one = taskOf('one', 'Checkout', {}, 'main')
  const engine = slowEngine([main, one], { main: longChat('main', 5), one: longChat('one', 5) })
  const { says, said, box, press, holder, problem } = await shown(engine, 'Shop')
  await says('@1 Try it on a phone')
  expect(box()).toBe('')
  expect(holder.querySelector('[data-message^="sending:"]')?.textContent).toMatch(/^To 1 CheckoutTry it on a phone/)
  expect(engine.turns()).toMatchObject([{ chatId: 'one', text: 'Try it on a phone' }])
  await engine.waiting[0]?.refuse('The disk is full')
  expect([box(), said('Try it on a phone')]).toEqual(['@1 Try it on a phone', 0])
  expect(problem()).toContain('The disk is full')
  await press('Send')
  expect(engine.turns()[1]).toEqual(engine.turns()[0])
  await engine.waiting[1]?.take()
  expect([box(), said('Try it on a phone')]).toEqual(['', 1])
})

test('the login chosen for one message goes once that has gone, and one chosen meanwhile stays', async () => {
  const pick = { accountId: account.id, model: 'opus', effort: null }
  const { engine, key } = prices()
  savePick(key, pick)
  const { says } = await shown(engine, 'Prices')
  await says('First')
  expect(readPick(key)).toEqual(pick)
  await engine.waiting[0]?.refuse('The disk is full')
  expect(readPick(key)).toEqual(pick)
  await says('First')
  const other = { ...pick, effort: 'high' as const }
  act(() => savePick(key, other))
  await engine.waiting[1]?.take()
  expect(readPick(key)).toEqual(other)
  await says('Second')
  await engine.waiting[2]?.take()
  expect(readPick(key)).toBeNull()
})

test('the chat of Vecdo Bot takes a message at once too, also its first one', async () => {
  const engine = slowEngine([botTask()])
  const { says, said, box, holder, problem } = await shown(engine, 'Vecdo Bot')
  expect(holder.textContent).toContain('What should get done?')
  await says('Lead the shop')
  expect([box(), said('Lead the shop')]).toEqual(['', 1])
  expect(holder.textContent).not.toContain('What should get done?')
  await engine.waiting[0]?.refuse('This login is paused.')
  expect([box(), said('Lead the shop')]).toEqual(['Lead the shop', 0])
  expect(problem()).toBe('Your message was not sent. This login is paused.')
  await says('Lead the shop')
  await engine.waiting[1]?.take()
  expect([box(), said('Lead the shop'), problem()]).toEqual(['', 1, null])
})
