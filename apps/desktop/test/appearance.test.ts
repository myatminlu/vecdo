import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { appearanceOf, DEFAULT_APPEARANCE, themeOf } from '../src/renderer/appearance/plan.ts'
import { isThemeChoice, WINDOW_COLOURS } from '../src/shared/appearance.ts'

const tokens = readFileSync(join(import.meta.dirname, '../src/renderer/tokens.css'), 'utf8')

/** The declarations of the block of a selector in tokens.css, like those of `[data-theme="light"]`. */
function blockOf(selector: string): Map<string, string> {
  const start = tokens.indexOf(`${selector} {`)
  expect(start).toBeGreaterThan(-1)
  const body = tokens.slice(start, tokens.indexOf('}', start))
  return new Map([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name = '', value = '']) => [name, value.trim()]))
}

test('the theme of the Mac until the user chooses another, also after a choice that this Vecdo does not know', () => {
  expect(DEFAULT_APPEARANCE).toEqual({ theme: 'system' })
  expect(appearanceOf({})).toEqual({ theme: 'system' })
  expect(appearanceOf(null)).toEqual({ theme: 'system' })
  expect(appearanceOf({ theme: 'sepia' })).toEqual({ theme: 'system' })
  expect(appearanceOf({ theme: 'light' })).toEqual({ theme: 'light' })
  expect(appearanceOf({ theme: 'dark', older: true })).toEqual({ theme: 'dark' })
})

test('System shows the theme of the Mac, a chosen theme shows itself', () => {
  expect(themeOf('system', true)).toBe('dark')
  expect(themeOf('system', false)).toBe('light')
  expect(themeOf('light', true)).toBe('light')
  expect(themeOf('dark', false)).toBe('dark')
  expect(['system', 'light', 'dark'].every(isThemeChoice)).toBe(true)
  expect([undefined, 'auto', 1].some(isThemeChoice)).toBe(false)
})

test('the light theme gives every colour of the dark one a value of its own', () => {
  const dark = blockOf(':root,\n[data-theme="dark"]')
  const light = blockOf('[data-theme="light"]')
  // The same in both themes: Ember, its hover, and what is drawn on it.
  const same = ['--brand-ember', '--brand-ember-hover', '--on-ember']
  const missing = [...dark.keys()].filter((name) => !light.has(name) && !same.includes(name))
  expect(missing).toEqual([])
  expect([...light.keys()].filter((name) => !dark.has(name))).toEqual([])
})

test('the window behind the page has the colour of the page in both themes', () => {
  expect(blockOf(':root,\n[data-theme="dark"]').get('--bg-window')).toBe(WINDOW_COLOURS.dark)
  expect(blockOf('[data-theme="light"]').get('--bg-window')).toBe(WINDOW_COLOURS.light)
})
