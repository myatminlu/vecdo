// @vitest-environment jsdom
import { beforeEach, expect, test } from 'vitest'
import type { RestSays } from '../src/main/page-rest.ts'
import { fieldScript, filledScript, lookScript, restScript, typedWatchScript } from '../src/main/page-scripts.ts'

// What a page that nobody uses says before it would rest (main/page-rest.ts): whether something was typed or chosen in
// it, which would be lost. The scripts that the app runs in a page, all together; those of a whole page in Electron are
// in scripts/browser-test.mjs.

const run = <T>(code: string): T => (new Function(`return (${code})`) as () => T)()
const holds = () => run<RestSays>(restScript()).holds

beforeEach(() => {
  // A new page: nothing of the one before is left in it, and the app begins to watch it.
  Reflect.deleteProperty(globalThis, Symbol.for('vecdo.typed'))
  document.body.innerHTML = ''
  HTMLElement.prototype.scrollIntoView = () => {}
  Object.defineProperty(navigator, 'userActivation', { configurable: true, value: { hasBeenActive: true } })
  run(typedWatchScript())
})

/** An element of a page that shows only `html`. */
function shown(html: string, which = '#it'): HTMLElement {
  document.body.innerHTML = html
  return document.querySelector(which) as HTMLElement
}
const hand = { bubbles: true, composed: true, cancelable: true }
const types = (field: HTMLElement) => field.dispatchEvent(new InputEvent('input', { ...hand, data: 'a' }))

const WRITES: [string, () => void][] = [
  [
    'an agent chose in a list',
    () => {
      const list = shown('<select id="it"><option>a</option><option>b</option></select>') as HTMLSelectElement
      const ref = /\[(e\d+)\]/.exec(run<string>(lookScript()))?.[1] ?? ''
      expect(run(fieldScript(ref, 'b'))).toEqual({ chosen: true })
      expect(list.value).toBe('b')
    },
  ],
  [
    'the step of a form in which something was typed is done and gone',
    () => {
      types(shown('<input id="it">'))
      document.body.innerHTML = '<h1>Step 2</h1><button>Order</button>'
    },
  ],
  [
    'what was typed was sent, and its field is empty again',
    () => {
      const field = shown('<input id="it">') as HTMLInputElement
      field.value = 'Milk'
      types(field)
      field.value = ''
    },
  ],
  [
    'an editor of its own took what was typed',
    () => {
      const editor = shown('<div id="it" contenteditable="true"></div>')
      editor.addEventListener('beforeinput', (event) => event.preventDefault())
      editor.dispatchEvent(new InputEvent('beforeinput', { ...hand, data: 'a' }))
    },
  ],
  ...['paste', 'cut', 'drop', 'change'].map((name): [string, () => void] => [
    `of a ${name}`,
    () => void shown('<div id="it"></div>').dispatchEvent(new Event(name, hand)),
  ]),
  [
    'one of a list that the page made itself was pressed',
    () => shown('<ul role="listbox"><li role="option"><b id="it">Red</b></li></ul>').click(),
  ],
  [
    'one was pressed in a part that the page keeps apart',
    () => {
      const part = shown('<div id="it"></div>').attachShadow({ mode: 'open' })
      part.innerHTML = '<button role="switch">Dark</button>'
      part.querySelector('button')?.click()
    },
  ],
  ['a button that stays pressed was pressed', () => shown('<button id="it" aria-pressed="false">Mon</button>').click()],
  [
    'the keys chose',
    () => void shown('<div id="it" role="slider"></div>').dispatchEvent(new KeyboardEvent('keydown', hand)),
  ],
  [
    'a script of an agent filled in a field and told the page',
    () => void shown('<input id="it">').dispatchEvent(new Event('input', { bubbles: true })),
  ],
]
test.each(WRITES)('a page holds something because %s', (_why, write) => {
  expect(holds()).toBe(false)
  write()
  expect(holds()).toBe(true)
})

/** A script that an agent runs in the page, as the app runs it. */
function script(does: () => void) {
  run(filledScript(false))
  does()
  run(filledScript(true))
}
const FORM = `<input id="it"><input id="tick" type="checkbox"><textarea id="note">Hello</textarea>
<select id="list"><option>a</option><option>b</option></select>`
const field = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

test.each([
  ['wrote in a field', () => (field<HTMLInputElement>('it').value = 'Aye')],
  ['wrote in a large one', () => (field<HTMLTextAreaElement>('note').value = 'Hello, Aye')],
  ['ticked a box', () => (field<HTMLInputElement>('tick').checked = true)],
  ['chose in a list', () => (field<HTMLSelectElement>('list').value = 'b')],
  [
    'opened something and wrote there',
    () => {
      document.body.insertAdjacentHTML('beforeend', '<dialog open><input id="name"></dialog>')
      field<HTMLInputElement>('name').value = 'Aye'
    },
  ],
])('a page holds something because a script of an agent %s, and told nobody', (_what, does) => {
  shown(FORM)
  script(does)
  expect(holds()).toBe(true)
})

test('a script that only reads, or opens something, leaves nothing in a page, nor does what the page fills in itself', () => {
  const name = shown(FORM) as HTMLInputElement
  script(() => name.value)
  script(() => {
    const more =
      '<input value="Aye"><input type="checkbox" checked><input type="radio"><select><option>a</option></select>'
    document.body.insertAdjacentHTML('beforeend', `<dialog open>${more}</dialog>`)
  })
  // Between two scripts, like an app that has loaded the name of its user.
  name.value = 'Aye'
  script(() => name.value)
  expect(holds()).toBe(false)
})

test('a script that goes to another page says nothing of the fields there', () => {
  shown(FORM)
  run(filledScript(false))
  Reflect.deleteProperty(globalThis, Symbol.for('vecdo.typed'))
  ;(shown(FORM) as HTMLInputElement).value = 'Filled in by the page'
  run(typedWatchScript())
  run(filledScript(true))
  expect(holds()).toBe(false)
})

test('who looks, scrolls, or presses a button, a link or a key to read, leaves nothing in a page', () => {
  const button = shown('<a href="#more">More</a><button id="it">Menu</button><div role="tab">Two</div>')
  run(lookScript())
  button.click()
  document.querySelector('a')?.click()
  document.querySelector<HTMLElement>('[role="tab"]')?.click()
  for (const key of ['ArrowDown', 'Enter', ' '])
    document.body.dispatchEvent(new KeyboardEvent('keydown', { ...hand, key }))
  window.dispatchEvent(new Event('scroll'))
  expect(holds()).toBe(false)
})

test('a page that nobody watched may hold something', () => {
  Reflect.deleteProperty(globalThis, Symbol.for('vecdo.typed'))
  expect(holds()).toBe(true)
})
