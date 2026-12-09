import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import {
  appearanceOf,
  DEFAULT_APPEARANCE,
  movesLess,
  TEXT_PX,
  TEXT_SIZES,
  themeOf,
} from '../src/renderer/appearance/plan.ts'
import { isThemeChoice, WINDOW_COLOURS } from '../src/shared/appearance.ts'

const tokens = readFileSync(join(import.meta.dirname, '../src/renderer/tokens.css'), 'utf8')

/** The declarations of the block of a selector in tokens.css, like those of `[data-theme="light"]`. */
function blockOf(selector: string): Map<string, string> {
  const start = tokens.indexOf(`${selector} {`)
  expect(start).toBeGreaterThan(-1)
  const body = tokens.slice(start, tokens.indexOf('}', start))
  return new Map([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name = '', value = '']) => [name, value.trim()]))
}

test('the theme of the Mac, the size of the design and motion until the user chooses, also after choices this Vecdo does not know', () => {
  expect(DEFAULT_APPEARANCE).toEqual({ theme: 'system', text: 'default', lessMotion: false })
  expect(appearanceOf({})).toEqual(DEFAULT_APPEARANCE)
  expect(appearanceOf(null)).toEqual(DEFAULT_APPEARANCE)
  expect(appearanceOf({ theme: 'sepia', text: 'huge', lessMotion: 'yes' })).toEqual(DEFAULT_APPEARANCE)
  // What an earlier version kept, with only the theme.
  expect(appearanceOf({ theme: 'light' })).toEqual({ theme: 'light', text: 'default', lessMotion: false })
  expect(appearanceOf({ theme: 'dark', text: 'larger', lessMotion: true, older: 1 })).toEqual({
    theme: 'dark',
    text: 'larger',
    lessMotion: true,
  })
})

test('things move less when the user chose it, and whenever the Mac asks every app for it', () => {
  expect(movesLess(DEFAULT_APPEARANCE, false)).toBe(false)
  expect(movesLess(DEFAULT_APPEARANCE, true)).toBe(true)
  expect(movesLess({ ...DEFAULT_APPEARANCE, lessMotion: true }, false)).toBe(true)
})

test('each text size has its sizes in tokens.css, the default those of the design', () => {
  const sizeOf = (selector: string) => blockOf(selector).get('--chat-size')
  const plain = tokens.slice(tokens.indexOf(':root {\n  --chat-size'))
  expect(plain.startsWith(':root {')).toBe(true)
  expect(blockOf(':root').get('--chat-size')).toBe(`${TEXT_PX.default}px`)
  expect(blockOf(':root').get('--chat-line')).toBe('22px')
  expect(blockOf(':root').get('--bubble-line')).toBe('26px')
  for (const size of TEXT_SIZES.filter((size) => size !== 'default')) {
    expect(sizeOf(`:root[data-text="${size}"]`)).toBe(`${TEXT_PX[size]}px`)
    expect(blockOf(`:root[data-text="${size}"]`).size).toBe(5)
  }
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
