// @vitest-environment jsdom
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeAll, expect, test } from 'vitest'
import parts from '../src/renderer/parts/parts.module.css'
import appearance from '../src/renderer/settings/AppearancePage.module.css'
import { loadCss } from './css.ts'

// Radio buttons that cannot be seen are taken out of the row with `position: absolute`. When nothing around them has a
// position, they belong to the window and not to their page: they stay behind when the page scrolls, below the end of
// the window, and a click on one makes the browser scroll the whole window up to it. That is how the buttons of
// "Wake-ups a day" pushed Vecdo out of its window (0.1.6). jsdom has no layout, so these tests check where they belong;
// the scrolling itself was tried in Chromium.

const load = async () => ({
  ...(await import('../src/renderer/parts/parts.tsx')),
  ...(await import('../src/renderer/settings/AppearancePage.tsx')),
})
let app: Awaited<ReturnType<typeof load>>

beforeAll(async () => {
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  loadCss('parts/parts.module.css', parts as unknown as Record<string, string>)
  loadCss('settings/AppearancePage.module.css', appearance as unknown as Record<string, string>)
  app = await load()
}, 60_000)

afterEach(() => document.body.replaceChildren())

/** What is taken out of the row in the choices of `element`, with whether it stays inside its own choice. */
function takenOut(element: ReactElement) {
  document.body.innerHTML = renderToStaticMarkup(element)
  const found = [...document.querySelectorAll('fieldset legend, fieldset input[type="radio"]')]
  return found
    .filter((one) => getComputedStyle(one).position === 'absolute')
    .map((one) => {
      const choice = one.closest('fieldset')
      let around = one.parentElement
      while (around && around !== choice && getComputedStyle(around).position === 'static')
        around = around.parentElement
      return { what: one.tagName, inside: around !== null && getComputedStyle(around).position !== 'static' }
    })
}

test('the radio buttons of Segmented, like of "Wake-ups a day", belong to it and not to the window', () => {
  const choices = ['Default', 'Unlimited', 'Custom'].map((label) => ({ value: label, label }))
  const found = takenOut(
    createElement(app.Segmented, { choices, value: 'Unlimited', label: 'Wake-ups a day', onChange: () => {} }),
  )
  expect(found.map(({ what }) => what)).toEqual(['LEGEND', 'INPUT', 'INPUT', 'INPUT'])
  expect(found.filter(({ inside }) => !inside)).toEqual([])
})

test('the radio buttons of the page Appearance, also of its themes, belong to their choice and not to the window', () => {
  const found = takenOut(createElement(app.AppearancePage))
  // The themes and the size of the text: a legend and three radio buttons or more each.
  expect(found.length).toBeGreaterThanOrEqual(8)
  expect(found.filter(({ inside }) => !inside)).toEqual([])
})
