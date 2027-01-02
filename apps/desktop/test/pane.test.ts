// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test } from 'vitest'
import { cardAt } from '../src/renderer/board/keys.ts'
import { focusComposer } from '../src/renderer/composer/MessageEditor.tsx'
import { byKeys, isInFront, keysToView, paneInFront, paneOf, toFront, watchPanes } from '../src/renderer/parts/pane.ts'
import { hintsOnScreen } from '../src/renderer/shell/ShortcutHints.tsx'

// Two chats can be on the screen, the page and the one that came in from the right, and a key of the window is only for
// the one that the user is at.

let end: () => void

const put = (html: string) => {
  document.body.innerHTML = html
}
const at = (selector: string): HTMLElement => {
  const found = document.querySelector<HTMLElement>(selector)
  if (!found) throw new Error(`There is no ${selector}`)
  return found
}
const touch = (selector: string) => at(selector).dispatchEvent(new Event('pointerdown', { bubbles: true }))

const TWO = `
  <aside><button id="row">A row</button></aside>
  <div data-pane="page"><button id="a">A</button><textarea data-composer id="toA"></textarea></div>
  <div data-pane="beside"><button id="b">B</button><textarea data-composer id="toB"></textarea></div>`

beforeEach(() => {
  end = watchPanes()
})

afterEach(() => {
  end()
  put('')
})

test('The pane in front is the one that the user touched last, and the sidebar changes nothing', () => {
  put(TWO)
  expect(paneInFront()).toBe('page')
  touch('#b')
  expect([paneInFront(), isInFront(at('#a')), isInFront(at('#b'))]).toEqual(['beside', false, true])
  touch('#row')
  expect(paneInFront()).toBe('beside')
  // The keys alone, with Tab, lead there as well.
  at('#a').focus()
  expect(paneInFront()).toBe('page')
  // What just came in is in front without a press in it.
  toFront('beside')
  expect(paneInFront()).toBe('beside')
  expect([paneOf(at('#row')), isInFront(at('#row'))]).toEqual([null, true])
})

test('What is gone or lies under the other one is never in front', () => {
  put(TWO)
  touch('#b')
  at('[data-pane="beside"]').remove()
  expect(paneInFront()).toBe('page')
  put(TWO)
  touch('#a')
  at('[data-pane="page"]').setAttribute('inert', '')
  expect([paneInFront(), isInFront(at('#toA'))]).toEqual(['beside', false])
})

test('Vecdo Bot at the end of the Board is one with the Board: the keys of a chat are for it, also after a press on a task', () => {
  put(`
    <div data-pane="page"><button data-card id="card">A card</button></div>
    <section data-pane="bot"><button id="stop">Stop</button><textarea data-composer id="toBot"></textarea></section>
    <div data-pane="beside"><button id="b">B</button><textarea data-composer id="toB"></textarea></div>`)
  touch('#card')
  expect([paneInFront(), isInFront(at('#stop')), isInFront(at('#b'))]).toEqual(['page', true, false])
  focusComposer()
  expect(document.activeElement?.id).toBe('toBot')
  // For a press it is a place of its own, in which something may just have come.
  expect([paneOf(at('#card')), paneOf(at('#stop')), paneOf(at('#b'))]).toEqual(['page', 'bot', 'beside'])
  touch('#b')
  expect([paneInFront(), isInFront(at('#stop'))]).toEqual(['beside', false])
  toFront('bot')
  expect([paneInFront(), isInFront(at('#stop')), isInFront(at('#card'))]).toEqual(['page', true, true])
  // Under the chat of a task it hears nothing, and while that has all of the window the Board does not either.
  at('[data-pane="bot"]').setAttribute('inert', '')
  expect([paneInFront(), isInFront(at('#stop'))]).toEqual(['page', false])
  at('[data-pane="page"]').setAttribute('inert', '')
  expect(paneInFront()).toBe('beside')
})

test('⌘L writes in the box of the chat in front, or of the one that is meant', () => {
  put(TWO)
  focusComposer()
  expect(document.activeElement?.id).toBe('toA')
  toFront('beside')
  focusComposer()
  expect(document.activeElement?.id).toBe('toB')
  focusComposer(true, at('[data-pane="page"]'))
  expect(document.activeElement?.id).toBe('toA')
  // A chat without a box, like an archived one, never leads the words into the other one.
  at('#toB').remove()
  at('#a').focus()
  toFront('beside')
  focusComposer()
  expect(document.activeElement?.id).toBe('a')
})

test('Whether the user works with the keyboard says what they did last', () => {
  put(TWO)
  expect(byKeys()).toBe(false)
  at('#a').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  expect(byKeys()).toBe(true)
  // That something gets the keys by itself is nothing that they did.
  at('#toB').focus()
  expect(byKeys()).toBe(true)
  touch('#b')
  expect(byKeys()).toBe(false)
})

test('A view that gets the keys as a whole takes them only for now: a press on its words gives them to nobody', () => {
  put(TWO)
  const view = at('[data-pane="beside"]')
  const has = () => [document.activeElement === view, view.getAttribute('tabindex')]
  keysToView(view)
  expect(has()).toEqual([true, '-1'])
  // What looks for "nobody has the keys", like a message box that comes back, finds it so.
  touch('#b')
  expect([...has(), document.activeElement === document.body]).toEqual([false, null, true])
  // With Tab they go on in it, and it is as it was before.
  keysToView(view)
  at('#b').focus()
  expect([...has(), document.activeElement?.id]).toEqual([false, null, 'b'])
  // However often it got them, and wherever they go.
  keysToView(view)
  keysToView(view)
  at('#row').focus()
  expect(has()).toEqual([false, null])
})

test('The arrows of the Board never lead to a card under a chat', () => {
  const column = (name: string, attributes = '') =>
    `<section data-column="${name}" ${attributes}><ul><li><button data-card id="${name}">${name}</button></li></ul></section>`
  put(`<div>${column('needs')}${column('works', 'inert')}${column('done')}</div>`)
  expect(cardAt('ArrowRight', at('#needs'))?.id).toBe('done')
  put(`<div>${column('needs')}${column('works', 'inert')}${column('done', 'inert')}</div>`)
  expect(cardAt('ArrowRight', at('#needs'))).toBeNull()
})

test('While ⌘ is held, only the chat in front shows its keys', () => {
  put(`
    <button data-shortcut="⌘N" id="new">New</button>
    <div data-pane="page"><button data-shortcut="⌘." id="stopA">Stop</button></div>
    <div data-pane="beside"><button data-shortcut="⌘." id="stopB">Stop</button></div>`)
  // jsdom lays nothing out: every element has a place.
  for (const one of document.querySelectorAll('button')) {
    one.getBoundingClientRect = () => new DOMRect(10, 10, 40, 20)
    one.checkVisibility = () => true
  }
  const shown = () => hintsOnScreen(true).length
  expect(shown()).toBe(2)
  at('[data-pane="beside"]').setAttribute('inert', '')
  expect(shown()).toBe(2)
  at('#stopA').remove()
  expect(shown()).toBe(1)
})
