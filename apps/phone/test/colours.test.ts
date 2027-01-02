import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { describe, expect, test, vi } from 'vitest'
import { DARK, LIGHT, type Look } from '@/look/colours'

// Imported as it is, it would bring the types of a phone along, beside which those of the engine cannot be checked.
const { material } = await vi.importActual<{ material(look: Look): Record<string, string> }>('@/look/material')

const LOOKS = [
  ['dark', DARK],
  ['light', LIGHT],
] as const

const parts = (colour: string) => [1, 3, 5].map((at) => Number.parseInt(colour.slice(at, at + 2), 16))
const bright = (colour: string) => {
  const [r = 0, g = 0, b = 0] = parts(colour).map((part) => {
    const share = part / 255
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (one: string, other: string) => {
  const [low = 0, high = 0] = [bright(one), bright(other)].sort((a, b) => a - b)
  return (high + 0.05) / (low + 0.05)
}

describe.each(LOOKS)('the %s look', (_, look) => {
  test('can be read', () => {
    const words = [
      ...[look.ground, look.card, look.control].flatMap((on) => [
        [look.text, on],
        [look.soft, on],
      ]),
      ...[
        [look.onMain, look.main],
        [look.text, look.chosen],
        [look.onEmber, look.ember],
        [look.text, look.tint],
        [look.onTint, look.tint],
      ],
    ] as const
    for (const [word, on] of words) expect(contrast(word, on), `${word} on ${on}`).toBeGreaterThanOrEqual(4.5)
    const signs = [look.ember, look.bad, look.good].flatMap((sign) => [
      [sign, look.ground],
      [sign, look.card],
    ]) as [string, string][]
    for (const [sign, on] of signs) expect(contrast(sign, on), `${sign} on ${on}`).toBeGreaterThanOrEqual(3)
  })

  test('has no colour in what Material 3 draws of it on Android, but for what is on and what went wrong', () => {
    const { primary, error, ...others } = material(look)
    expect([primary, error]).toEqual([look.good, look.bad])
    for (const [role, colour] of Object.entries(others)) {
      const shades = parts(colour)
      expect(Math.max(...shades) - Math.min(...shades), `${role} ${colour}`).toBeLessThanOrEqual(12)
    }
  })
})

test('all that the system draws gets its colours in one place', () => {
  const src = join(import.meta.dirname, '../src')
  const own = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file))
    .filter((file) => /seedColor|\bHost\b[^;]*?from '@expo\/ui/.test(readFileSync(join(src, file), 'utf8')))
  expect(own.sort()).toEqual(['parts/host.android.tsx', 'parts/host.tsx'])
})

test('the questions of Android itself have the same colours', () => {
  const { COLOURS } = createRequire(import.meta.url)('../plugins/android-look.js') as {
    COLOURS: Record<'dark' | 'light', Record<string, string>>
  }
  for (const [name, look] of LOOKS) {
    const { activityBackground, dialog, text, soft } = COLOURS[name]
    expect([activityBackground, text, soft]).toEqual([look.ground, look.text, look.soft])
    expect([look.card, look.control]).toContain(dialog)
  }
})
