import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { BURMESE, isTall } from '@/look/letters'

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url))

/** What a font says of itself: its family, its own name, how heavy it is, and which letters it has. */
function look(font: Buffer) {
  const table = (name: string) => {
    const tables = Array.from({ length: font.readUInt16BE(4) }, (_, n) => font.subarray(12 + 16 * n))
    const at = tables.find((one) => one.toString('latin1', 0, 4) === name)?.readUInt32BE(8)
    if (at === undefined) throw new Error(`It has no ${name}`)
    return font.subarray(at)
  }
  const names = table('name')
  const called = (id: number) => {
    const all = Array.from({ length: names.readUInt16BE(2) }, (_, n) => names.subarray(6 + 12 * n))
    const one = all.find((name) => name.readUInt16BE(0) === 3 && name.readUInt16BE(6) === id)
    if (!one) return null
    const from = names.readUInt16BE(4) + one.readUInt16BE(10)
    return Buffer.from(names.subarray(from, from + one.readUInt16BE(8)))
      .swap16()
      .toString('utf16le')
  }
  const maps = table('cmap')
  const letters = new Set<number>()
  for (let n = 0; n < maps.readUInt16BE(2); n++) {
    const map = maps.subarray(maps.readUInt32BE(8 + 8 * n))
    // The one way to write them down that has all letters of Burmese and is in every font.
    if (map.readUInt16BE(0) !== 4) throw new Error('Its letters are written down in a way that this cannot read')
    const ends = map.readUInt16BE(6)
    for (let at = 0; at < ends; at += 2) {
      const [last, first] = [map.readUInt16BE(14 + at), map.readUInt16BE(16 + ends + at)]
      for (let letter = first; letter <= last && letter !== 0xffff; letter++) letters.add(letter)
    }
  }
  return { family: called(1), name: called(6), weight: table('OS/2').readUInt16BE(4), letters }
}

const { plugins } = JSON.parse(String(read('app.json'))).expo
const { ios, android } = plugins.find((plugin: unknown) => Array.isArray(plugin) && plugin[0] === 'expo-font')[1]
const [family, ...others] = android.fonts
const fonts = (family.fontDefinitions as { path: string; weight: number }[]).map(({ path, weight }) => ({
  ...{ path, weight, is: look(read(path)) },
}))

test('both phones find the font for Burmese by the names that the app asks for', () => {
  expect(others).toEqual([])
  expect(ios.fonts).toEqual(fonts.map(({ path }) => path))
  expect(family.fontFamily).toBe(BURMESE)
  for (const { weight, is } of fonts) expect(is).toMatchObject({ family: BURMESE, weight })
  // What an iPhone draws itself asks for each file by its own name.
  const asked = String(read('modules/this-phone/ios/Letters.swift')).match(/(?<=")VECTOR[^"]+/g)
  expect(asked?.sort()).toEqual(fonts.map(({ is }) => is.name).sort())
})

test('it has the letters of Burmese and no others, which the phone draws as everywhere', () => {
  const joins = [0x20, 0xa0, 0x200b, 0x200c, 0x200d, 0x2060, 0x25cc]
  for (const { path, is } of fonts) {
    const more = [...is.letters].filter((letter) => !isTall(String.fromCharCode(letter)) && !joins.includes(letter))
    expect(more, path).toEqual([])
    for (const letter of 'ကခဂငစဆညတထဒနပဖဗမယရလဝသဟအဥဧ၊။့းံ်ာိီုူေဲျြွှ္') expect(is.letters, letter).toContain(letter.charCodeAt(0))
  }
})
