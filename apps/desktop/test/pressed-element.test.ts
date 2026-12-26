// @vitest-environment jsdom
import { PressedElement } from '@vecdo/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { aboutScript, lookScript, pointScript } from '../src/main/page-scripts.ts'

// What the app tells of an element before an agent clicks it on a site that the user did not allow themselves. jsdom
// lays nothing out, so what covers what is tested in scripts/browser-test.mjs, in Electron itself.

const run = <T>(code: string): T => (new Function(`return (${code})`) as () => T)()

beforeEach(() => {
  // What jsdom does not know: the text as it is shown, and what can be written into.
  Object.defineProperty(HTMLElement.prototype, 'innerText', {
    configurable: true,
    get(this: HTMLElement) {
      return this.textContent
    },
  })
  Object.defineProperty(HTMLElement.prototype, 'isContentEditable', {
    configurable: true,
    get(this: HTMLElement) {
      return this.closest('[contenteditable="true"]') !== null
    },
  })
  HTMLElement.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  document.body.innerHTML = ''
  for (const name of ['innerText', 'isContentEditable', 'scrollIntoView'])
    Reflect.deleteProperty(HTMLElement.prototype, name)
})

/** The names that `look` gives the elements of a page. */
function refsOf(page: string): string[] {
  document.body.innerHTML = page
  return [...run<string>(lookScript()).matchAll(/\[(e\d+)\]/g)].map(([, ref = '']) => ref)
}

/** What the app tells of the first element of a page. */
function told(page: string): PressedElement {
  const [ref = ''] = refsOf(page)
  return PressedElement.parse(JSON.parse(run<{ about: string }>(aboutScript(ref)).about))
}

test('a role that the page gives a button hides nothing of what it says', () => {
  for (const [page, says] of [
    ['<button role="checkbox">Delete all</button>', 'Delete all'],
    ['<div role="combobox" tabindex="0">Merge pull request</div>', 'Merge pull request'],
    ['<div role="textbox" tabindex="0">Merge pull request</div>', 'Merge pull request'],
    ['<button role="radio">Transfer</button>', 'Transfer'],
    ['<a role="slider" href="#">Delete</a>', 'Delete'],
    ['<input type="submit" role="textbox" value="Pay now">', 'Pay now'],
  ] as const)
    expect(told(page), page).toMatchObject({ field: false, says: [says] })
  // Nor that it says nothing: the name of a button in its form is no word of it.
  for (const page of [
    '<button role="checkbox"><svg></svg></button>',
    '<button name="op"><svg></svg></button>',
    '<input type="checkbox" role="switch">',
  ])
    expect(told(page), page).toMatchObject({ field: false, says: [] })
})

test('of a field its names are told, the label first, and never what is in it', () => {
  for (const [page, role, says] of [
    ['<label>Search <input placeholder="e.g. shoes"></label>', 'textbox', ['Search', 'e.g. shoes']],
    ['<label>Transfer to <input placeholder="Search people"></label>', 'textbox', ['Transfer to', 'Search people']],
    ['<b id="a">Pay to</b><input aria-labelledby="a" aria-label="Search">', 'textbox', ['Pay to', 'Search']],
    ['<input value="search shoes">', 'textbox', []],
    ['<input name="q" value="search shoes">', 'textbox', ['q']],
    ['<textarea aria-label="Search" role="combobox">Delete</textarea>', 'combobox', ['Search']],
    ['<div contenteditable="true">search this</div>', 'textbox', []],
    ['<label><input type="checkbox"> Enable auto-merge</label>', 'checkbox', ['Enable auto-merge']],
    ['<input type="checkbox">', 'checkbox', []],
    ['<select role="combobox" title="Role"><option>Admin</option></select>', 'select', ['Role']],
  ] as const)
    expect(told(page), page).toMatchObject({ role, field: true, says })
})

test('an icon, a button around and the method of a link count, and where the link leads is told', () => {
  expect(told('<button><svg aria-label="Delete"></svg></button>').says).toEqual(['Delete'])
  expect(told('<button><svg><title>Delete</title></svg></button>').says).toEqual(['Delete'])
  document.body.innerHTML = ''
  const [, inner = ''] = refsOf('<div role="button" tabindex="0">Delete <input type="checkbox" title="All"></div>')
  const { about } = run<{ about: string }>(aboutScript(inner))
  expect(JSON.parse(about)).toMatchObject({ role: 'checkbox', field: false, says: ['All', 'Delete'] })
  const link = told('<a href="/shop/3" data-method="delete">Shop</a>')
  expect(link).toMatchObject({ role: 'link', says: ['Shop', 'Delete'], to: new URL('/shop/3', location.href).href })
  expect(told('<a href="#">Shop</a>').to).toBeNull()
  expect(told(`<button>${'Many words. '.repeat(200)}</button>`)).toMatchObject({ says: [], whole: false })
})

test('an element that says something else than what was judged is not clicked', () => {
  const [ref = ''] = refsOf('<button>Close</button>')
  const button = document.querySelector('button') as HTMLElement
  button.getBoundingClientRect = () => ({ left: 0, top: 0, width: 20, height: 10 }) as DOMRect
  document.elementFromPoint = () => button
  const { about } = run<{ about: string }>(aboutScript(ref))
  expect(run(pointScript(ref, about))).toMatchObject({ x: 10, y: 5, name: 'Close' })
  button.textContent = 'Merge pull request'
  expect(run(pointScript(ref, about))).toEqual({ changed: true })
  button.remove()
  expect(run(pointScript(ref, about))).toEqual({ missing: true })
  expect(run(aboutScript(ref))).toEqual({ missing: true })
})
