// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { guardPresses, justCame } from '../src/renderer/shell/press-guard.ts'

// A chat that comes in from the right can have its "Allow" just under the pointer that opened it.

let end: () => void
let heard: string[]

const at = (selector: string): HTMLElement => {
  const found = document.querySelector<HTMLElement>(selector)
  if (!found) throw new Error(`There is no ${selector}`)
  return found
}
/** A press of the mouse as the window tells it: `count` is the how manieth in a row it is for the system. */
function press(selector: string, count = 1) {
  const on = at(selector)
  const init = { bubbles: true, cancelable: true }
  on.dispatchEvent(new MouseEvent('pointerdown', init))
  const down = new MouseEvent('mousedown', { ...init, detail: count })
  on.dispatchEvent(down)
  on.dispatchEvent(new MouseEvent('click', { ...init, detail: count }))
  return { takesKeys: !down.defaultPrevented }
}
const key = (selector: string, pressed: string, repeat = false) =>
  at(selector).dispatchEvent(new KeyboardEvent('keydown', { key: pressed, repeat, bubbles: true, cancelable: true }))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['performance'] })
  vi.advanceTimersByTime(10_000)
  document.body.innerHTML = `
    <aside><button id="row">A row</button></aside>
    <div data-pane="page"><button id="card">A card</button><textarea id="toA"></textarea></div>
    <div data-pane="beside"><button id="allow">Allow</button><button id="back">Back</button><textarea id="toB"></textarea></div>`
  heard = []
  for (const one of document.querySelectorAll('button, textarea')) {
    one.addEventListener('click', () => heard.push(one.id))
    one.addEventListener('keydown', (event) => heard.push(`${(event as KeyboardEvent).key} ${one.id}`))
  }
  end = guardPresses()
})

afterEach(() => {
  end()
  document.body.innerHTML = ''
  vi.useRealTimers()
})

test('The moment after a chat came in, no press counts in it, and all others do', () => {
  press('#card')
  justCame('beside')
  vi.advanceTimersByTime(120)
  // It takes the keys from nothing either, so that Enter does not press it later.
  expect(press('#allow').takesKeys).toBe(false)
  press('#row')
  press('#card')
  expect(heard).toEqual(['card', 'row', 'card'])
  vi.advanceTimersByTime(500)
  expect(press('#allow').takesKeys).toBe(true)
  expect(heard).toEqual(['card', 'row', 'card', 'allow'])
})

test('The second half of a slow double click never reaches what came under the pointer', () => {
  press('#card')
  justCame('beside')
  // The system of some counts two presses as one double click for much longer than half a second.
  vi.advanceTimersByTime(900)
  expect(press('#allow', 2).takesKeys).toBe(false)
  expect(heard).toEqual(['card'])
  // Nor the other way round, once the chat is closed.
  vi.advanceTimersByTime(3000)
  press('#back')
  vi.advanceTimersByTime(700)
  press('#card', 2)
  expect(heard).toEqual(['card', 'back'])
})

test('What comes at the end of the Board hears no press that was meant for its name or for a card there', () => {
  const name = document.createElement('button')
  name.id = 'name'
  name.addEventListener('click', () => heard.push('name'))
  at('[data-pane="page"]').append(name)
  document.body.insertAdjacentHTML('beforeend', '<section data-pane="bot"><button id="stop">Stop</button></section>')
  at('#stop').addEventListener('click', () => heard.push('stop'))
  press('#name')
  justCame('bot')
  vi.advanceTimersByTime(200)
  expect(press('#stop').takesKeys).toBe(false)
  press('#card')
  expect(heard).toEqual(['name', 'card'])
  // A slow double click on its name ends where its chat is by then.
  vi.advanceTimersByTime(3000)
  press('#name')
  vi.advanceTimersByTime(900)
  expect(press('#stop', 2).takesKeys).toBe(false)
  expect(heard).toEqual(['name', 'card', 'name'])
  vi.advanceTimersByTime(3000)
  press('#stop')
  expect(heard.at(-1)).toBe('stop')
})

test('A double click in the same place is one as always', () => {
  press('#card')
  press('#card', 2)
  press('#card', 3)
  press('#row')
  press('#row', 2)
  expect(heard).toEqual(['card', 'card', 'card', 'row', 'row'])
})

test('A press that began before the chat came is none for it, however long it is', () => {
  const init = { bubbles: true, cancelable: true }
  at('#allow').dispatchEvent(new MouseEvent('pointerdown', init))
  vi.advanceTimersByTime(300)
  justCame('beside')
  vi.advanceTimersByTime(900)
  at('#allow').dispatchEvent(new MouseEvent('click', { ...init, detail: 1 }))
  expect(heard).toEqual([])
})

test('Enter that is still held down from opening the chat presses nothing in it', () => {
  key('#card', 'Enter')
  justCame('beside')
  for (let n = 0; n < 40; n += 1) {
    vi.advanceTimersByTime(50)
    key('#allow', 'Enter', true)
  }
  expect(heard).toEqual(['Enter card'])
  // Let go and pressed anew it is meant for what has the keys now.
  key('#allow', 'Enter')
  expect(heard).toEqual(['Enter card', 'Enter allow'])
  // In the same chat too, where another button got the keys meanwhile.
  key('#back', 'Enter', true)
  expect(heard).toEqual(['Enter card', 'Enter allow'])
})

test('What the user writes goes on, but Enter sends nothing in the moment in which another chat came there', () => {
  justCame('beside')
  key('#toB', 'a')
  key('#toB', ' ')
  key('#toB', 'Enter')
  key('#allow', ' ')
  key('#toA', 'Enter')
  expect(heard).toEqual(['a toB', '  toB', 'Enter toA'])
  vi.advanceTimersByTime(600)
  key('#toB', 'Enter')
  expect(heard.at(-1)).toBe('Enter toB')
})

test('What a program presses for the user counts, but not in that moment', () => {
  at('#allow').click()
  justCame('beside')
  at('#allow').click()
  expect(heard).toEqual(['allow'])
})
