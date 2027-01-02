// @vitest-environment jsdom
import { type Chat, type ChatEvent, MARK_DONE, type MarkedDone, type TurnEvent } from '@vecdo/protocol'
import { act } from 'react'
import { afterAll, afterEach, beforeAll, expect, onTestFinished, test, vi } from 'vitest'
import { whatIsLeft } from '../src/renderer/task/enough.ts'
import { keep } from '../src/renderer/task/left-answers.ts'
import { transcript } from '../src/renderer/task/transcript.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'
import { account, engineOf, fillPage, openWindow, reads, settle, stopsClock, taskOf } from './chat-window.ts'
import { asking, stands } from './states.ts'

// "Mark as done" in the chat of a task, as the owner asked on 2027-01-01: it stands at the end of the card that says what is
// left, because whatever they pressed there to be rid of it woke the agent. Afterwards what was left is there to read, in
// grey, and nothing of it asks. How a press goes is in done.test.ts, and the small button of the composer in enough.test.ts.

beforeAll(async () => {
  fillPage()
  await import('../src/renderer/shell/Shell.tsx')
}, 60_000)
afterEach(() => localStorage.clear())
afterAll(() => void vi.restoreAllMocks())

const eventsOf = (...all: TurnEvent[]): ChatEvent[] =>
  all.map((event, n) => ({ chatId: 'shop', turnId: 't1', seq: n + 1, at: 1_000 * (n + 1), event }))
const started = (text = 'Build the filter'): TurnEvent => ({
  ...{ type: 'turn.started', accountId: account.id, model: 'opus', effort: null, text },
})
const says = (text: string): TurnEvent => ({ type: 'text.delta', text })
const FINISHED: TurnEvent = { type: 'turn.finished' }
const MARKED = 'You marked this as done. Left as it is: It asked you something. It goes on only when you write here.'
const marked = (on = true, now = false): TurnEvent => ({
  ...{ type: 'notice', text: on ? MARKED : 'You took back that this is done.' },
  enough: { left: [], on, pressed: true, ...(now ? { now } : {}) },
})

/** How the task stands at the end of an answer, by its kinds, each with its points. */
const status = (points: Record<string, unknown[]>, words = 'The filter is built.'): TurnEvent => {
  const sections = Object.fromEntries(Object.entries(points).map(([kind, items]) => [kind, { title: kind, items }]))
  return says(`${words}\n\n\`\`\`vecdo-status\n${JSON.stringify(sections)}\n\`\`\`\n`)
}
const ASKS = { text: 'Which green?', options: ['The dark one', 'The light one'], recommended: 'The dark one' }
const LEFT = { done: ['The filter works'], left: ['The sort by price'], know: ['It needs the new index'] }

/** Where the button stands and what is only there to read: the card by its kind, or what its answer says. */
const where = (...all: TurnEvent[]) => {
  const blocks = transcript(eventsOf(...all))
  const { card, ended } = whatIsLeft(blocks, ({ superseded }) => !superseded)
  const block = blocks.find((one) => (one.type === 'left' ? one.id === card : one.key === (card ?? ended)))
  const name = block?.type === 'text' ? block.text.split('\n')[0] : (block?.type ?? null)
  return ended ? { ended: name } : name
}

test('the button ends the card that says what is left: with the questions in it, or that of the status', () => {
  expect(where(started(), status(LEFT), FINISHED)).toBe('The filter is built.')
  expect(where(started(), status({ ...LEFT, decide: [ASKS] }), FINISHED)).toBe('left')
  // While only something runs in the background, the answer is there and the turn goes on.
  expect(where(started(), status({ decide: [ASKS], running: ['The render'] }))).toBe('The filter is built.')
  // Nothing is left, or the agent said nothing of it.
  expect(where(started(), status({ done: ['All of it'], know: ['It is fast'] }), FINISHED)).toBeNull()
  expect(where(started(), says('It is built.'), FINISHED)).toBeNull()
})

test('only the last answer has it, and none once somebody wrote after it', () => {
  const first = [started(), status(LEFT), FINISHED]
  const next = { ...started('And now by price') }
  expect(where(...first, next)).toBeNull()
  expect(where(...first, next, status(LEFT, 'By price too.'), FINISHED)).toBe('By price too.')
  expect(where(...first, next, status({ done: ['All of it'] }, 'By price too.'), FINISHED)).toBeNull()
  // In one turn its agent answers again after the checks: what it said before that is over.
  expect(where(started(), status(LEFT), status({ done: ['All of it'] }, 'Now they pass.'), FINISHED)).toBeNull()
  // While it only tells what it does, its last answer is still the one that says what is left.
  expect(where(started(), status(LEFT), says('I look at the checks.'))).toBe('The filter is built.')
})

test('once the user ended the work, what was left is only there to read, until they take that back or write again', () => {
  const asked = [started(), status({ ...LEFT, decide: [ASKS] }), FINISHED]
  expect(where(...asked, marked())).toEqual({ ended: 'The filter is built.' })
  expect(where(...asked, marked(), marked(false))).toBe('left')
  expect(where(...asked, marked(), marked(false), marked())).toEqual({ ended: 'The filter is built.' })
  // Said while the turn still ran, which ended by that: the line stands before its end, with which the card comes.
  const runs = asked.slice(0, -1)
  expect(where(...runs, marked(), FINISHED)).toEqual({ ended: 'The filter is built.' })
  expect(where(...runs, marked(), FINISHED, marked(false))).toBe('left')
  expect(where(...asked, marked(), started('And by price?'))).toBeNull()
  // What only rests goes on with an answer, so it still asks.
  expect(where(...asked, marked(true, true))).toBe('left')
  // Nothing was left there, so nothing of it is over.
  expect(where(started(), status({ done: ['All of it'] }), FINISHED, marked())).toBeNull()
})

/** The window with this task, and what its chat shows. */
async function shown(chat: Partial<Chat>, events: ChatEvent[], answer: () => Promise<MarkedDone> | MarkedDone = DONE) {
  const engine = engineOf({
    ...{ tasks: [taskOf('shop', 'Shop', chat)], events: { shop: events } },
    answers: { 'chat.done': answer },
  })
  const window = await openWindow(engine)
  onTestFinished(() => {
    window.close()
    // What they picked in a card is kept by its place in the chat, which is the same in the next test.
    for (const block of transcript(events))
      if (block.type === 'left') keep(block.id, { answers: [], drafts: [], message: null, sent: false })
  })
  await window.open('Shop')
  const card = (label: string) => window.holder.querySelector<HTMLElement>(`section[aria-label="${label}"]`)
  const names = (within: ParentNode | null) =>
    [...(within?.querySelectorAll('button') ?? [])].map((one) => one.textContent || one.getAttribute('aria-label'))
  return {
    ...{ engine, card, names, ...window },
    stands: () => card('Where the task stands'),
    stood: () => card('Where the task stood when you ended it'),
    asks: () => card('Left to you'),
    sent: (method: string) => engine.asked.filter((one) => one.method === method).map(({ params }) => params),
  }
}
const DONE = (): MarkedDone => ({ done: [{ id: 'shop', at: 9 }], left: [], asks: [] })
const over = { enough: { at: 9, left: ['It asked you something'] }, state: stands('done', { byUser: true }) }
/** The same right after the press, before the engine has written the line of it. */
const before = { ...over, enough: { ...over.enough, untold: true as const } }

test('a press on it ends what was asked there, no agent starts, and Undo asks it again', async () => {
  const asked = eventsOf(started(), status({ ...LEFT, decide: [ASKS] }), FINISHED)
  const window = await shown({ state: asking('Which green?') }, asked)
  const { engine, asks, names, press } = window
  expect(names(asks()).at(-1)).toBe(MARK_DONE)
  // One card has it, and the composer has the small one.
  expect(names(window.holder).filter((name) => name === MARK_DONE).length).toBe(2)
  expect(window.stands()?.textContent).not.toContain('Which green?')
  await press(MARK_DONE, asks() ?? undefined)
  expect(window.sent('chat.done')).toEqual([{ chatIds: ['shop'] }])
  const comes = async (chat: Partial<Chat>, ...events: TurnEvent[]) => {
    act(() => {
      for (const event of events) engine.comes('shop', 't1', event)
      engine.chat('shop', chat)
    })
    await settle()
  }
  const lines = () => window.holder.textContent?.split('You marked this as done.').slice(1) ?? []

  // What stays as it is the engine has not found out yet, but the way back is there at once, and nothing asks any more.
  await comes(before)
  expect(lines()).toEqual([expect.stringMatching(/^Undo/)])
  expect([asks(), window.stands()]).toEqual([null, null])
  await press('Undo')
  expect(window.sent('chat.enough')).toEqual([{ id: 'shop', on: false }])
  await comes({ enough: undefined, state: asking('Which green?') })
  expect(lines()).toEqual([])
  expect(names(asks()).at(-1)).toBe(MARK_DONE)

  await comes(before)
  // The line of the engine comes before the window hears that it is there, and takes the place of the other one.
  await comes({}, marked())
  const line = [expect.stringMatching(/^ Left as it is: It asked you something\./)]
  expect(lines()).toEqual(line)
  await comes(over)
  expect(lines()).toEqual(line)
  // The question is in the answer again, to read, and nothing of it can be pressed.
  expect([asks(), window.stands()]).toEqual([null, null])
  const report = window.stood()
  expect(report?.textContent).toContain('Which green?')
  expect(names(report)).toEqual([])
  const grey = [...(report?.querySelectorAll('[data-over]') ?? [])].map((one) => one.getAttribute('data-kind'))
  expect(grey).toEqual(['left', 'decide'])
  expect(names(window.holder)).not.toContain(MARK_DONE)
  expect(engine.turns()).toEqual([])

  await press('Undo')
  // The button is gone with the press, and the keys are where the user writes.
  expect(window.holder.ownerDocument.activeElement?.getAttribute('role')).toBe('textbox')
  await comes({ enough: undefined, state: asking('Which green?') }, marked(false))
  expect(names(asks()).at(-1)).toBe(MARK_DONE)
  expect(window.stands()).not.toBeNull()
  // Only that they took it back is still so.
  expect(lines()).toEqual([])
  expect(window.holder.textContent).toContain('You took back that this is done.')
  expect(engine.turns()).toEqual([])
})

test('who has answered all of it finds Send there, and nothing under it', async () => {
  const asked = eventsOf(started(), status({ decide: [ASKS] }), FINISHED)
  const window = await shown({ state: asking('Which green?') }, asked)
  const { asks, names, press } = window
  await press('The light one', asks() ?? undefined)
  expect(names(asks()).at(-1)).toBe('Send the answer')
  expect(names(asks())).not.toContain(MARK_DONE)
})

test('once all of it is skipped, which starts nothing, the quiet line has the button while something else is open there', async () => {
  const asked = eventsOf(started(), status({ decide: [ASKS] }), FINISHED)
  const lastTurn = { ...taskOf('shop', 'Shop').chat.lastTurn, endedAt: 4_000 } as Chat['lastTurn']
  const { asks, names, press, sent, engine } = await shown({ lastTurn, state: asking('Which green?') }, asked)
  await press('Skip', asks() ?? undefined)
  expect(asks()?.textContent).toContain('Skipped')
  const stands_ = async (state: Chat['state']) => {
    act(() => engine.chat('shop', { state }))
    await settle()
    return names(asks())
  }
  // The engine hears that nobody answers it, and then says what of the task is still open.
  expect(sent('bot.dropLeft')).toMatchObject([{ chatId: 'shop' }])
  expect(await stands_(stands('done'))).toEqual(['Show'])
  const watches = stands('watches', { waitsFor: 'pull', what: '#12 is not merged yet' })
  expect(await stands_(watches)).toEqual(['Show', MARK_DONE])
  await press(MARK_DONE, asks() ?? undefined)
  expect(sent('chat.done')).toEqual([{ chatIds: ['shop'] }])
  expect(engine.turns()).toEqual([])
})

test('the second half of a double click on the button, under which Undo came, does not take it back', async () => {
  const { button, sent } = await shown(over, eventsOf(started(), status(LEFT), FINISHED, marked()))
  const clicks = (detail: number) =>
    act(async () => void button('Undo').dispatchEvent(new MouseEvent('click', { bubbles: true, detail })))
  reads()
  await clicks(2)
  expect(sent('chat.enough')).toEqual([])
  await clicks(1)
  expect(sent('chat.enough')).toEqual([{ id: 'shop', on: false }])
})

test('the second half of a double click on the small one opens nothing of its row, where another one came into its place', async () => {
  const asked = eventsOf(started(), status({ ...LEFT, decide: [ASKS] }), FINISHED)
  const { engine, holder, sent } = await shown({ state: asking('Which green?') }, asked)
  const clicks = async (name: string, detail: number) => {
    const all = [...holder.querySelectorAll('section[aria-label^="Message"] button')]
    const one = all.find((each) => each.getAttribute('aria-label') === name)
    await act(async () => {
      for (const what of ['pointerdown', 'click']) {
        const event = new MouseEvent(what, { bubbles: true, detail })
        Object.defineProperty(event, 'timeStamp', { value: performance.now() })
        one?.dispatchEvent(event)
      }
    })
  }
  const menu = () => document.querySelector('[role="menu"]')
  const other = 'Add files or a folder'
  // The chat has just come, and a press right then is meant for what stood there before.
  reads()
  await clicks(MARK_DONE, 1)
  expect(sent('chat.done')).toEqual([{ chatIds: ['shop'] }])
  act(() => engine.chat('shop', over))
  await settle()
  await clicks(other, 2)
  expect(menu()).toBeNull()
  // What is meant for that one it hears, and the second half of it too.
  await clicks(other, 1)
  expect(menu()).not.toBeNull()
  await clicks(other, 2)
  expect(menu()).toBeNull()
})

test('Return pressed twice on it, or on Undo, sends nothing of what the user had begun to write', async () => {
  const asked = eventsOf(started(), status({ ...LEFT, decide: [ASKS] }), FINISHED)
  const window = await shown({ state: asking('Which green?') }, asked)
  const { engine, asks, button, editor, types } = window
  types('And by price')
  const later = stopsClock()
  const returns = async () => {
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    Object.defineProperty(event, 'timeStamp', { value: performance.now() })
    act(() => void document.activeElement?.dispatchEvent(event))
    await settle()
  }
  /** As Return does it on a button: the keys are in the message box afterwards, and the next Return is for that. */
  const pressed = async (found: HTMLElement) => {
    later(MEANT_MS)
    await act(async () => found.click())
    await settle()
    expect(document.activeElement).toBe(editor())
    later(200)
    await returns()
    expect(engine.turns()).toEqual([])
  }
  await pressed(button(MARK_DONE, asks() ?? undefined))
  act(() => {
    engine.comes('shop', 't1', marked())
    engine.chat('shop', over)
  })
  await settle()
  await pressed(button('Undo'))
  expect(window.sent('chat.enough')).toEqual([{ id: 'shop', on: false }])
  // One that is meant for the message sends it as always.
  later(MEANT_MS)
  await returns()
  expect(engine.turns()).toMatchObject([{ text: 'And by price' }])
})

test('who hears the screen hears what came of it, from the newest line alone', async () => {
  const again = [started('And by price?'), says('By price too.'), FINISHED]
  const events = eventsOf(started(), status(LEFT), FINISHED, marked(), ...again, marked())
  const { engine, holder } = await shown(over, events)
  const heard = () =>
    [...holder.querySelectorAll('[role="status"]')].flatMap(({ textContent }) =>
      textContent?.startsWith('You ') ? [textContent] : [],
    )
  expect(holder.textContent?.split(MARKED)).toHaveLength(3)
  expect(heard()).toEqual([MARKED])
  act(() => {
    engine.comes('shop', 't1', marked(false))
    engine.chat('shop', { enough: undefined, state: asking('Which green?') })
  })
  await settle()
  expect(heard()).toEqual(['You took back that this is done.'])
})

test('over a file that covers the chat, the window says it with Undo, because the line of the chat is out of sight', async () => {
  const edits: TurnEvent[] = [
    { type: 'tool.started', id: 'e1', kind: 'edit', title: 'src/filter.ts' },
    { type: 'tool.finished', id: 'e1', ok: true } as TurnEvent,
  ]
  const watches = stands('watches', { waitsFor: 'pull', what: '#12 is not merged yet' })
  const window = await shown({ state: watches }, eventsOf(started(), ...edits, says('It is built.'), FINISHED))
  const { holder, press, sent } = window
  const says_ = () => holder.textContent?.includes('“Shop” is marked as done.')
  for (const one of holder.querySelectorAll<HTMLElement>('[aria-expanded="false"]')) act(() => one.click())
  await settle()
  await press('Preview src/filter.ts')
  await settle()
  const tabs = [...holder.querySelectorAll('[role="tab"][aria-selected="true"]')].map((one) => one.textContent)
  expect(tabs).toContain('filter.ts')
  await press('Mark “Shop” as done')
  await settle()
  expect([sent('chat.done'), says_()]).toEqual([[{ chatIds: ['shop'] }], true])
  await press('Undo')
  expect(sent('chat.notDone')).toEqual([{ chats: [{ id: 'shop', at: 9 }] }])
})

test('while a job of it still runs the answer has the button, and says what ends before anything does', async () => {
  const jobs: TurnEvent = { type: 'jobs', jobs: [{ id: 'j1', title: 'Render the slides', since: 1 }], waiting: true }
  const events = eventsOf(started(), status({ decide: [ASKS], running: ['The render'] }), jobs)
  const lastTurn = { ...taskOf('shop', 'Shop').chat.lastTurn, id: 't1', status: 'running' } as Chat['lastTurn']
  const rests = { since: 1, seq: 2 } as Chat['rests']
  const asks = { id: 'shop', ends: ['“Render the slides”, for which its agent waits'], turnId: 't1' }
  let told = false
  const window = await shown({ status: 'running', lastTurn, rests, state: asking('Which green?') }, events, () => {
    if (told) return DONE()
    told = true
    return { done: [], left: [], asks: [asks] }
  })
  const { stands: card, names, press } = window
  expect(names(card())).toEqual(['Reply', MARK_DONE])
  await press(MARK_DONE, card() ?? undefined)
  const dialog = window.holder.ownerDocument.querySelector<HTMLElement>('[role="alertdialog"]')
  expect(dialog?.textContent).toContain('“Render the slides”, for which its agent waits')
  const shows = (words: string) => window.holder.textContent?.includes(words)
  expect([shows('Render the slides'), shows('Ending what still runs')]).toEqual([true, false])
  await press(MARK_DONE, dialog ?? undefined)
  expect(window.sent('chat.done')).toEqual([{ chatIds: ['shop'] }, { chatIds: ['shop'], ends: ['t1'] }])

  // Until the job has ended, nothing says that it waits for them, and nothing of the answer asks.
  const comes = async (chat: Partial<Chat>, ...all: TurnEvent[]) => {
    act(() => {
      for (const event of all) window.engine.comes('shop', 't1', event)
      window.engine.chat('shop', chat)
    })
    await settle()
  }
  await comes(before)
  expect([shows('Render the slides'), shows('Ending what still runs')]).toEqual([false, true])
  expect(names(window.holder)).toContain('Undo')
  // With the end of its turn no card comes that asks them again.
  const finished = { ...lastTurn, status: 'finished' } as Chat['lastTurn']
  const end: TurnEvent = { ...FINISHED, cut: 'rests' }
  await comes({ ...over, status: 'finished', lastTurn: finished, rests: undefined }, end, marked())
  expect([window.asks(), card(), shows('Ending what still runs')]).toEqual([null, null, false])
  expect(window.stood()?.textContent).toContain('Which green?')
  expect(names(window.holder)).toContain('Undo')
  const grey = (within: HTMLElement | null) =>
    [...(within?.querySelectorAll('[data-over]') ?? [])].map((one) => one.getAttribute('data-kind'))
  expect(grey(window.stood())).toEqual(['running', 'decide'])
  // Taken back, it asks again, but the job does not run again, and the answer does not look as if it did.
  await comes({ enough: undefined, state: asking('Which green?') }, marked(false))
  expect(names(window.asks()).at(-1)).toBe(MARK_DONE)
  expect(card()?.textContent).toContain('The render')
  expect(grey(card())).toEqual(['running'])
})

test('of the lines that it is done and is not, only the newest stands, until somebody writes between them', () => {
  const answered = [started(), status(LEFT), FINISHED]
  const lines = (...all: TurnEvent[]) =>
    transcript(eventsOf(...all)).flatMap((block) => (block.type === 'enough' ? [block.on ? 'done' : 'not done'] : []))
  expect(lines(...answered, marked(), marked(false))).toEqual(['not done'])
  expect(lines(...answered, marked(), marked(false), marked())).toEqual(['done'])
  // The end of the turn that it ended comes between them.
  expect(lines(started(), status(LEFT), marked(), FINISHED, marked(false))).toEqual(['not done'])
  // They wrote after it, so what it was before is part of what happened.
  const again = [started('And by price?'), says('By price too.'), FINISHED]
  expect(lines(...answered, marked(), ...again, marked())).toEqual(['done', 'done'])
  // That it only rests is another thing than that it is done.
  expect(lines(...answered, marked(), marked(true, true), marked(false, true))).toEqual(['done', 'not done'])
})

test('while its agent works there is Stop and no such button', async () => {
  const lastTurn = { ...taskOf('shop', 'Shop').chat.lastTurn, status: 'running' } as Chat['lastTurn']
  const events = eventsOf(started(), status(LEFT), says('I look at the checks.'))
  const works = await shown({ status: 'running', lastTurn, state: stands('works') }, events)
  expect(works.names(works.holder)).not.toContain(MARK_DONE)
  expect(works.stands()?.textContent).toContain('The sort by price')
})
