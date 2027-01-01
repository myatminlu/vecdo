// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeAll, beforeEach, expect, onTestFinished, test } from 'vitest'
import { useEscape } from '../src/renderer/shell/useEscape.ts'

// Esc closes what is on top in the window: a menu before the chat under it, and the chat that came in from the right before
// what the page has open. It never means two things at once, and it never stops an agent.

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

/** What Esc did, in its order. */
let did: string[]
beforeEach(() => {
  did = []
  document.body.innerHTML = `
    <div id="words" tabindex="-1">Words</div>
    <div class="xterm"><textarea id="terminal"></textarea></div>
    <input id="field" />
    <div contenteditable="true" id="edited"></div>
    <section data-composer><div contenteditable="true" id="box"></div><button id="send">Send</button></section>`
})

/** What Esc closes now. */
interface Open {
  closes: boolean
  fromBox: boolean
}

function Listens({ closes, fromBox }: Open) {
  useEscape(closes ? () => did.push('closes') : null, fromBox ? () => did.push('from the box') : null)
  return null
}

/** The window while Esc closes these. */
function listens(closes: boolean, fromBox: boolean) {
  const root = createRoot(document.createElement('div'))
  const draw = (now: Open) => act(() => root.render(createElement(Listens, now)))
  draw({ closes, fromBox })
  onTestFinished(() => act(() => root.unmount()))
  return draw
}

const at = (id: string): HTMLElement => {
  const found = document.getElementById(id)
  if (!found) throw new Error(`There is no ${id}`)
  return found
}
/** Presses Esc there. Says whether something in the window used it. */
const esc = (id: string, more: KeyboardEventInit = {}) =>
  !at(id).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...more }))
/** Something that lies over the window, like a menu. */
const over = (attributes: string) => {
  const one = document.createElement('div')
  document.body.append(one)
  one.outerHTML = `<div id="over" ${attributes}><button id="in-it">A row</button></div>`
  return at('over')
}

test('From the words of a page Esc closes, and where the key means something else it does not', () => {
  listens(true, false)
  expect(esc('words')).toBe(true)
  expect(did).toEqual(['closes'])
  // vim needs it, a field puts back what was there, and a message box keeps it while nothing closes from there.
  for (const id of ['terminal', 'field', 'edited', 'box']) expect(esc(id), id).toBe(false)
  for (const key of ['metaKey', 'ctrlKey', 'altKey', 'shiftKey']) expect(esc('words', { [key]: true }), key).toBe(false)
  // It only ends the word that somebody writes, like in Burmese.
  expect([esc('words', { isComposing: true }), esc('words', { keyCode: 229 })]).toEqual([false, false])
  expect(did).toEqual(['closes'])
})

test('From a message box it closes the chat in the panel, and from a button beside the words as well', () => {
  listens(true, true)
  expect([esc('box'), esc('send'), esc('words')]).toEqual([true, true, true])
  expect(did).toEqual(['from the box', 'from the box', 'closes'])
  // Not the word that is being written there, nor a field that is no message box.
  expect([esc('box', { isComposing: true }), esc('field'), esc('terminal')]).toEqual([false, false, false])
  expect(did).toHaveLength(3)
})

test('What is open over the window goes first, and one Esc closes only one of them', () => {
  listens(true, true)
  for (const attributes of ['role="menu"', 'role="dialog"', 'role="alertdialog"', 'data-dim']) {
    const menu = over(attributes)
    expect([esc('words'), esc('box')], attributes).toEqual([false, false])
    // It closes with that key itself, and the same press does no more.
    menu.addEventListener('keydown', () => menu.remove(), { once: true })
    expect(esc('in-it'), attributes).toBe(false)
    expect(document.getElementById('over')).toBeNull()
  }
  expect(did).toEqual([])
  expect(esc('words')).toBe(true)
  expect(did).toEqual(['closes'])
})

test('A menu that nobody sees holds nothing back', () => {
  listens(true, false)
  for (const attributes of ['role="menu" hidden', 'role="menu" inert', 'role="dialog" style="display: none"'])
    over(attributes)
  expect(esc('words')).toBe(true)
  expect(did).toEqual(['closes'])
})

test('What took the key already keeps it', () => {
  listens(true, true)
  at('words').addEventListener('keydown', (event) => event.preventDefault(), { once: true })
  esc('words')
  expect(did).toEqual([])
})

test('While nothing is open the key is free for whoever wants it, and it closes what is open now', () => {
  const draw = listens(false, false)
  expect([esc('words'), esc('box')]).toEqual([false, false])
  draw({ closes: true, fromBox: false })
  expect([esc('words'), esc('box')]).toEqual([true, false])
  draw({ closes: false, fromBox: true })
  expect([esc('words'), esc('box')]).toEqual([false, true])
  expect(did).toEqual(['closes', 'from the box'])
})
