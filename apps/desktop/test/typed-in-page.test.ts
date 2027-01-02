// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from 'vitest'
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
  ['a corner of a plan was set with a click', () => shown('<canvas id="it"></canvas>').click()],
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
<select id="list"><option>a</option><option>b</option></select>
<select id="many" multiple><option selected>a</option><option>b</option></select>
<div id="editor" contenteditable="true">Hello</div><div id="shown" contenteditable="false"></div><div id="part"></div>`
/** The form, with a field in a part that the page keeps apart. */
function form(): HTMLInputElement {
  const name = shown(FORM) as HTMLInputElement
  field('part').attachShadow({ mode: 'open' }).innerHTML = '<input>'
  return name
}
const inPart = () => field('part').shadowRoot?.querySelector('input') as HTMLInputElement
const field = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

test.each([
  ['wrote in a field', () => (field<HTMLInputElement>('it').value = 'Aye')],
  ['wrote in a large one', () => (field<HTMLTextAreaElement>('note').value = 'Hello, Aye')],
  ['ticked a box', () => (field<HTMLInputElement>('tick').checked = true)],
  ['chose in a list', () => (field<HTMLSelectElement>('list').value = 'b')],
  [
    'chose one more in a list',
    () => ((field<HTMLSelectElement>('many').options[1] as HTMLOptionElement).selected = true),
  ],
  ['wrote in an editor', () => (field('editor').textContent = 'Hello, Aye')],
  ['wrote in a part that the page keeps apart', () => (inPart().value = 'Aye')],
  [
    'opened something and wrote there',
    () => {
      document.body.insertAdjacentHTML('beforeend', '<dialog open><input id="name"></dialog>')
      field<HTMLInputElement>('name').value = 'Aye'
    },
  ],
])('a page holds something because a script of an agent %s, and told nobody', (_what, does) => {
  form()
  script(does)
  expect(holds()).toBe(true)
})

/** What a page does with its form: it keeps what was written there in its memory, and has the next step or an empty field. */
function taken(name: HTMLInputElement, how: 'emptied' | 'removed') {
  if (how === 'removed') name.remove()
  else name.value = ''
}
test.each<[string, (name: HTMLInputElement) => void]>([
  ['pressed the button, which empties it', () => field('send').click()],
  ['pressed the button, which takes it away', () => field('next').click()],
  ['sent the form', () => field<HTMLFormElement>('form').requestSubmit()],
  ['pressed Enter in it', (name) => void name.dispatchEvent(new KeyboardEvent('keydown', { ...hand, key: 'Enter' }))],
  ['had the page take it away itself', (name) => taken(name, 'removed')],
])('a page holds something because a script of an agent filled in a field and %s', (_what, sends) => {
  shown('<form id="form"><input id="it"><button id="send" type="button"></button><button id="next" type="button">')
  const name = field<HTMLInputElement>('it')
  field('send').onclick = () => taken(name, 'emptied')
  field('next').onclick = () => taken(name, 'removed')
  field('form').onsubmit = (event) => {
    event.preventDefault()
    taken(name, 'emptied')
  }
  name.onkeydown = () => taken(name, 'emptied')
  script(() => {
    name.value = 'Aye'
    sends(name)
  })
  expect(holds()).toBe(true)
})

test('so does one that came with the script, in a part that the page keeps apart', () => {
  form()
  script(() => {
    const part = field('part').shadowRoot as ShadowRoot
    part.innerHTML = '<input id="new"><button></button>'
    const added = part.querySelector('input') as HTMLInputElement
    added.value = 'Aye'
    const button = part.querySelector('button') as HTMLButtonElement
    button.onclick = () => added.remove()
    button.click()
  })
  expect(holds()).toBe(true)
})

test('a page may hold something while a script of an agent runs, and after one that never ended', () => {
  form()
  run(filledScript(false))
  expect(holds()).toBe(true)
  run(filledScript(true))
  expect(holds()).toBe(false)
  // The first one never ends, and the next one finds the field as that left it.
  run(filledScript(false))
  field<HTMLInputElement>('it').value = 'Aye'
  script(() => {})
  expect(holds()).toBe(true)
})

test('a script that only reads, or opens something, leaves nothing in a page, nor does what the page fills in itself', () => {
  const name = form()
  document.body.insertAdjacentHTML('beforeend', '<button id="menu">Menu</button>')
  script(() => name.value)
  script(() => {
    field('menu').click()
    name.dispatchEvent(new KeyboardEvent('keydown', { ...hand, key: 'Escape' }))
    name.remove()
  })
  document.body.prepend(name)
  script(() => {
    const more =
      '<input value="Aye"><input type="checkbox" checked><input type="radio"><select><option>a</option></select>'
    const editor = '<div contenteditable="true"></div>'
    document.body.insertAdjacentHTML('beforeend', `<dialog open>${more}${editor}</dialog>`)
    field('shown').textContent = 'Saved'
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
  const button = shown('<a href="#more">More</a><input><button id="it">Menu</button><div role="tab">Two</div>')
  const fails = vi.fn()
  window.addEventListener('error', fails)
  run(lookScript())
  button.click()
  document.querySelector('a')?.click()
  document.querySelector<HTMLElement>('[role="tab"]')?.click()
  for (const key of ['ArrowDown', 'Enter', ' '])
    document.body.dispatchEvent(new KeyboardEvent('keydown', { ...hand, key }))
  window.dispatchEvent(new Event('scroll'))
  window.removeEventListener('error', fails)
  expect(holds()).toBe(false)
  // Nor does what listens there put an error into the console of the page.
  expect(fails).not.toHaveBeenCalled()
})

test('a page that nobody watched may hold something', () => {
  Reflect.deleteProperty(globalThis, Symbol.for('vecdo.typed'))
  expect(holds()).toBe(true)
})
