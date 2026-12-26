// @vitest-environment jsdom
import type { BotCard, CardWords, Change } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, beforeAll, expect, onTestFinished, test, vi } from 'vitest'
import { type CardMiddle, MIDDLES, type MiddleProps } from '../src/renderer/bot/middles.ts'
import { PreparedCard } from '../src/renderer/bot/PreparedCard.tsx'
import { CHOSEN, PreparedCards, preparedCards, rowDoes, saysNew } from '../src/renderer/bot/prepared.ts'
import { applyChange, NO_DATA } from '../src/renderer/state/engine-state.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'

// The card in the chat of Vecdo Bot for what it prepared and only the user presses.

/** So much later it is than the clock says, so that the tests need not wait for the user to read. */
let later = 0
beforeAll(() => {
  const now = performance.now.bind(performance)
  vi.spyOn(performance, 'now').mockImplementation(() => now() + later)
})
afterAll(() => void vi.restoreAllMocks())

const WORDS: CardWords = {
  title: 'Begin new tasks with Opus?',
  rows: [
    { label: 'Model', now: 'Sonnet 5.5', will: 'Opus 5.5' },
    { label: 'Login', now: 'Saya', will: 'Saya' },
    { label: 'Effort', will: 'High' },
    { label: 'Order', now: 'By hand' },
    { label: 'Told each time', now: 'One\n  two', will: '**Three**\n# four', long: true, byBot: true },
  ],
  notes: ['Tasks that run keep theirs.'],
  back: 'Settings › Agents.',
  button: 'Use Opus',
}
const CARD: BotCard = {
  ...{ id: 'c', kind: 'model', title: WORDS.title, state: 'open', said: null },
  ...{ at: 1, until: 2, endedAt: null },
}

function shown(card: Partial<BotCard> | null | undefined, { words = WORDS, fails = false } = {}) {
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  const holder = document.createElement('div')
  const root = createRoot(holder)
  const asked: [string, unknown][] = []
  const request = async (method: string, params: unknown) => {
    asked.push([method, params])
    if (fails) throw new Error('This app is not known.')
  }
  const draw = (now: Partial<BotCard> | null | undefined) => {
    const cards = now === undefined ? null : now === null ? [] : [{ ...CARD, ...now }]
    const value = preparedCards(cards, { request: request as never })
    const props = { id: 'c', kind: 'model', words, text: 'All of it\nin words' }
    act(() => root.render(createElement(PreparedCards, { value }, createElement(PreparedCard, props))))
  }
  draw(card)
  const buttons = () => [...holder.querySelectorAll('button')]
  const button = (name: string) => buttons().find((one) => one.textContent === name)
  /** At once, like the second half of a double click. */
  const pressNow = (name: string, detail = 0) =>
    act(async () => void button(name)?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail })))
  /** After the user had the time to read it. */
  const press = (name: string) => {
    later += MEANT_MS + 1
    return pressNow(name)
  }
  return { holder, asked, press, pressNow, draw, names: () => buttons().map(({ textContent }) => textContent), root }
}

test('it shows every word of the engine, and its press sends back exactly these', async () => {
  const { holder, asked, press, names } = shown({})
  const lines = [...holder.querySelectorAll('dl > div')].map((row) => row.textContent)
  expect(lines).toEqual([
    'ModelSonnet 5.5 → Opus 5.5',
    'LoginSaya',
    'EffortHigh new',
    'OrderBy hand goes away',
    // Whole and as it is written, with who wrote it.
    'Told each time · written by Vecdo BotNowOne\n  twoAfter**Three**\n# four',
  ])
  expect(holder.querySelector('strong, h1, details')).toBeNull()
  expect(holder.textContent).toContain('Tasks that run keep theirs.')
  expect(holder.textContent).toContain('To go back: Settings › Agents.')
  // The buttons stand after everything that it says.
  expect(names()).toEqual(['Not now', 'Use Opus'])
  expect(holder.querySelector('section')?.lastElementChild?.textContent).toBe('Not nowUse Opus')
  await press('Use Opus')
  expect(asked).toEqual([['bot.pressCard', { id: 'c', words: WORDS }]])
  await press('Not now')
  expect(asked[1]).toEqual(['bot.leaveCard', { id: 'c' }])
})

test('a press that was meant for what stood there before reaches neither button', async () => {
  const { asked, press, pressNow } = shown({})
  await pressNow('Use Opus')
  await pressNow('Not now')
  later += MEANT_MS + 1
  // The second of a double click on something that folded away under the pointer.
  await pressNow('Use Opus', 2)
  expect(asked).toEqual([])
  await press('Use Opus')
  expect(asked).toHaveLength(1)
})

test('it warns of text from outside before everything else, and says what went wrong', async () => {
  const warning = 'Vecdo Bot had text from outside before it.'
  const { holder, press } = shown({}, { words: { ...WORDS, warning }, fails: true })
  const all = holder.textContent ?? ''
  expect(all.indexOf(warning)).toBeGreaterThan(-1)
  expect(all.indexOf(warning)).toBeLessThan(all.indexOf('Sonnet'))
  await press('Use Opus')
  expect(holder.textContent).toContain('This app is not known.')
})

test('it can be pressed only while it waits, and says how it ended with all that it had said', async () => {
  const { holder, names, press, draw } = shown(undefined)
  // Until the app knows how it stands there is nothing to press.
  expect(names()).toEqual([])
  draw({ state: 'doing' })
  expect(names()).toEqual([])
  expect(holder.querySelector('[role=status]')?.textContent).toContain('does it now')
  draw({ state: 'done', said: 'New tasks begin with Opus 5.5.' })
  expect(holder.textContent).toContain('done')
  expect(holder.textContent).toContain('Begin new tasks with Opus? New tasks begin with Opus 5.5.')
  expect(names()).toEqual(['Show the card'])
  expect(holder.textContent).not.toContain('Tasks that run')
  await press('Show the card')
  expect(holder.textContent).toContain('Tasks that run keep theirs.')
  expect(names()).toEqual(['Hide the card'])
  for (const state of ['changed', 'over'] as const) {
    draw({ state, said: 'Nothing was changed.' })
    expect(holder.textContent).toContain('Nothing was changed. Ask Vecdo Bot for a new card')
  }
  draw({ state: 'left', said: 'You left it as it is.' })
  expect(holder.textContent).not.toContain('Ask Vecdo Bot')
  draw({ state: 'failed', said: 'It did not work: it is gone.' })
  expect(holder.textContent).toContain('did not work')
  // One that the engine lists no longer is over, and whether it was done the app does not know.
  draw(null)
  expect(names()).toEqual(['Hide the card'])
  expect(holder.textContent).toContain('It is over. How it ended is too long ago to be shown here.')
  expect(holder.textContent).not.toContain('Ask Vecdo Bot')
})

test('a card that warned of text from outside says so afterwards too', async () => {
  const warning = 'Vecdo Bot had text from outside before it.'
  const { holder, press } = shown({ state: 'done', said: 'It is so.' }, { words: { ...WORDS, warning } })
  await press('Show the card')
  const all = holder.querySelector('section')?.textContent ?? ''
  expect(all.startsWith(warning)).toBe(true)
})

const Middle = ({ choice, onChoose }: MiddleProps) =>
  createElement('button', { type: 'button', onClick: () => onChoose?.('two') }, `Chosen: ${choice}`)

test('what the user chose stays when the chat draws the card anew', async () => {
  const middles = MIDDLES as Map<string, CardMiddle>
  middles.set('model', { Middle, first: () => 'one' })
  onTestFinished(() => {
    middles.delete('model')
    CHOSEN.clear()
    localStorage.clear()
  })
  const before = shown({})
  expect(before.names()).toContain('Chosen: one')
  await before.press('Chosen: one')
  expect(before.names()).toContain('Chosen: two')
  act(() => before.root.unmount())
  const after = shown({})
  expect(after.names()).toContain('Chosen: two')
  await after.press('Use Opus')
  expect(after.asked).toEqual([['bot.pressCard', { id: 'c', words: WORDS, choice: 'two' }]])
})

test('without the engine of the chat it is only words', () => {
  const { holder, root } = shown({})
  const props = { id: 'c', kind: 'model', words: WORDS, text: 'All of it\nin words' }
  act(() => root.render(createElement(PreparedCard, props)))
  expect(holder.textContent).toBe('All of it\nin words')
  expect(holder.querySelector('button')).toBeNull()
})

test('a line says what becomes of it, and only a card of a change says what is new', () => {
  expect(WORDS.rows.map(rowDoes)).toEqual(['changes', 'stays', 'comes', 'goes', 'changes'])
  expect(saysNew(WORDS.rows)).toBe(true)
  expect(saysNew([{ label: 'Name', will: 'Nightly' }])).toBe(false)
})

test('how a card stands follows the engine, once its list has come', () => {
  const change = (card: BotCard): Change => ({ kind: 'card', card })
  expect(applyChange(NO_DATA, change(CARD)).cards).toBeNull()
  const one = applyChange({ ...NO_DATA, cards: [] }, change(CARD))
  const two = applyChange(one, change({ ...CARD, id: 'd' }))
  expect(two.cards?.map(({ id }) => id)).toEqual(['d', 'c'])
  const done = applyChange(two, change({ ...CARD, state: 'done' }))
  expect(done.cards?.map(({ state }) => state)).toEqual(['open', 'done'])
})

test('in a long text that changes, the words that only one of the two has are marked, and none is left out', () => {
  const [now, will] = ['Run the tests.\nThen tell me.', 'Run the tests twice.\nThen tell me.']
  const row = { label: 'Instruction', now, will, long: true }
  const { holder } = shown({}, { words: { ...WORDS, rows: [row] } })
  expect(holder.querySelector('dd')?.textContent).toBe(`Now${now}After${will}`)
  expect([...holder.querySelectorAll('del, ins')].map(({ outerHTML }) => outerHTML)).toEqual(['<ins> twice</ins>'])
  // One that stays has no marks.
  const { holder: same } = shown({}, { words: { ...WORDS, rows: [{ ...row, will: now }] } })
  expect(same.querySelector('dd')?.textContent).toBe(now)
  expect(same.querySelector('del, ins')).toBeNull()
})
