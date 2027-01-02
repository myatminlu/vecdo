import { createElement } from 'react'
import { afterEach, describe, expect, test } from 'vitest'
import { isLocked, LONGEST } from '@/lock/when'
import { grown, inField, isTall, lineOf, longestIn, OVER, partsOf, whole, wordsIn } from '@/look/letters'
import { placeOf } from '@/phone/links'
import { brief, clock, dayOf, daysAgo, moment } from '@/words/time'

const MINUTE = 60_000

describe('a link that any app or page can open', () => {
  test('opens one of four places', () => {
    for (const link of ['vecdo://board', 'vecdo:///board', 'dev.vecdo.phone://board/', '/board', 'VECDO://Board']) {
      expect(placeOf(link), link).toBe('/board')
    }
    expect(placeOf('vecdo://ideas')).toBe('/ideas')
    expect(placeOf('vecdo://')).toBe('/')
    expect(placeOf('')).toBe('/')
  })
  test('brings nothing along, and nothing else can be opened by it', () => {
    expect(placeOf('vecdo://bot?say=Delete%20everything#send')).toBe('/bot')
    expect(placeOf('vecdo://ideas?note=x&say=y/z')).toBe('/ideas')
    const others = [
      ...['vecdo://task/pay', 'vecdo://new?text=x', 'vecdo://settings', 'vecdo://connect?to=evil.example', '/asks'],
      ...['vecdo://board/../settings', 'vecdo://%62oard', 'https://evil.example/board', 'vecdo://library'],
      ...[
        'vecdo://library/project/x',
        'javascript:alert(1)',
        'vecdo://bot\nboard',
        'vecdo://idea/idea-1',
        'vecdo://voice',
      ],
    ]
    for (const link of others) expect(placeOf(link), link).toBe('/')
  })
})

describe('the lock', () => {
  const at = Date.parse('2026-12-31T10:00:00+06:30')
  test('is closed until the user has shown that it is them', () => {
    expect(isLocked({ opened: null, left: null }, at)).toBe(true)
    expect(isLocked({ opened: at, left: null }, at)).toBe(false)
  })
  test('closes a minute after the app went out of sight, and after ten minutes in any case', () => {
    const left = at + 2 * MINUTE
    expect(isLocked({ opened: at, left }, left + MINUTE - 1)).toBe(false)
    expect(isLocked({ opened: at, left }, left + MINUTE)).toBe(true)
    expect(isLocked({ opened: at, left: null }, at + LONGEST - 1)).toBe(false)
    expect(isLocked({ opened: at, left: null }, at + LONGEST)).toBe(true)
  })
  test('closes when the clock of the phone was put back', () => {
    expect(isLocked({ opened: at, left: null }, at - 1)).toBe(true)
    expect(isLocked({ opened: at, left: at + MINUTE }, at + 1)).toBe(true)
  })
})

describe('times', () => {
  const at = (text: string) => new Date(text).getTime()
  const zone = process.env.TZ
  afterEach(() => {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  })
  test('have AM and PM', () => {
    const times = ['00:05', '09:00', '11:59', '12:00', '13:05', '23:59'].map((time) => clock(at(`2026-12-31T${time}`)))
    expect(times).toEqual(['12:05 AM', '9:00 AM', '11:59 AM', '12:00 PM', '1:05 PM', '11:59 PM'])
  })
  test('say the day only when it is another one', () => {
    const now = at('2026-12-31T00:10')
    expect(moment(at('2026-12-31T00:05'), now)).toBe('12:05 AM')
    expect(moment(at('2026-12-30T23:55'), now)).toBe('Dec 30, 11:55 PM')
    expect(brief(at('2026-12-31T00:05'), now)).toBe('12:05 AM')
    expect(brief(at('2026-12-30T23:55'), now)).toBe('Dec 30')
    expect(new Date(dayOf(now)).getHours()).toBe(0)
  })
  test('say the year only of what was long ago, not of yesterday on New Year', () => {
    const now = at('2027-01-01T00:10')
    expect(brief(at('2026-12-31T23:55'), now)).toBe('Dec 31')
    expect(moment(at('2026-12-31T23:55'), now)).toBe('Dec 31, 11:55 PM')
    expect(brief(at('2026-01-02T09:00'), now)).toBe('Jan 2, 2026')
  })
  test('count the days by the calendar, also where one has 23 or 25 hours', () => {
    process.env.TZ = 'Europe/Berlin'
    expect(new Date('2026-07-01T12:00').getTimezoneOffset()).toBe(-120)
    expect(daysAgo(at('2026-03-28T23:30'), at('2026-03-30T00:30'))).toBe(2)
    expect(daysAgo(at('2026-10-24T00:30'), at('2026-10-26T23:30'))).toBe(2)
    expect(daysAgo(at('2026-10-25T00:30'), at('2026-10-25T23:30'))).toBe(0)
  })
})

describe('letters', () => {
  const SIZES = [12.5, 14, 16, 21, 25, 32, 44, 62]
  test('are as they were drawn until somebody chooses others in their phone', () => {
    expect(SIZES.map((size) => grown(size, 1))).toEqual(SIZES)
    expect(grown(16, 0.85)).toBeCloseTo(13.6)
  })
  test('grow the less the larger they are, and what is larger stays larger', () => {
    const twice = SIZES.map((size) => grown(size, 2))
    expect(twice.slice(0, 2)).toEqual([25, 28])
    expect(twice.slice(-2)).toEqual([44, 62])
    expect(twice).toEqual([...twice].sort((a, b) => a - b))
  })
})

describe('words in a field of the iPhone', () => {
  const composer = { minHeight: 44, maxHeight: 132, paddingVertical: 11 }
  const sheet = { minHeight: 120, paddingVertical: 6 }
  const letters = (fontSize: number, words: string) => ({ fontSize, lineHeight: lineOf(fontSize, words) })
  test('have as much room above them as below, where one line stands in the middle', () => {
    const { edge, field, hint } = inField(letters(16, 'Hello'), false, 'center', composer)
    expect(field.paddingTop).toBeCloseTo(field.paddingBottom)
    expect(hint).toEqual({ minHeight: 36, paddingTop: field.paddingTop, paddingBottom: field.paddingBottom })
    expect(field.minHeight + 2 * edge).toBe(composer.minHeight)
    expect((field.maxHeight ?? 0) + 2 * edge).toBe(composer.maxHeight)
  })
  test('leave a box as high as it is for English when they are Burmese', () => {
    const own = letters(16, 'မင်္ဂလာပါ')
    const { field, hint } = inField(own, true, 'center', composer)
    expect(field.paddingTop + own.lineHeight + field.paddingBottom).toBeCloseTo(field.minHeight)
    // The hint brings the room above its letters itself, so both begin at the same height.
    expect(hint.paddingTop + 16 * OVER).toBeCloseTo(field.paddingTop)
    expect(hint.paddingBottom - 16 * OVER).toBeCloseTo(field.paddingBottom)
  })
  test('begin at the top of a sheet with the room that every page has there', () => {
    expect(inField(letters(20, 'Hello'), false, 'top', sheet)).toMatchObject({
      edge: 0,
      field: { minHeight: 120, maxHeight: undefined, paddingTop: 6, paddingBottom: 6 },
    })
    // Burmese stands lower in the same room. The hint brings what that takes itself.
    const { field, hint } = inField(letters(20, 'မ'), true, 'top', sheet)
    expect(hint.paddingTop).toBeCloseTo(6)
    expect(field.paddingTop).toBeCloseTo(6 + 20 * OVER)
    expect(field.paddingTop + field.paddingBottom).toBeCloseTo(12)
  })
  test('are not cut off above, however large somebody chose them, and the box grows', () => {
    for (const size of [12, 16, 20, 24, 29, 36, 44]) {
      for (const [from, room] of [['center', composer] as const, ['top', sheet] as const]) {
        const { field, hint } = inField(letters(size, 'မ'), true, from, room)
        expect(field.paddingTop, `${size} ${from}`).toBeGreaterThanOrEqual(size * OVER)
        expect(Math.min(field.paddingBottom, hint.paddingTop, hint.paddingBottom)).toBeGreaterThanOrEqual(0)
      }
    }
  })
})

describe('lines', () => {
  test('are higher where Burmese stands in them, whatever the language of the app is', () => {
    expect(lineOf(16, 'Orders page')).toBe(22)
    expect(lineOf(16, 'အော်ဒါ')).toBe(27)
    expect(lineOf(16, 'Orders အော်ဒါ')).toBe(27)
  })
  test('have a letter of the Burmese font each, and no other letters in it', () => {
    const shown = (words: string, last = true) => partsOf(words, last).map(({ text, other }) => (other ? [text] : text))
    expect(shown('Orders စာမျက်နှာ')).toEqual([['Orders'], ' စာမျက်နှာ'])
    expect(shown('အော်ဒါ 3 ခု, Shop app')).toEqual(['အော်ဒါ ', ['3'], ' ခု', [','], ' ', ['Shop'], ' ', ['app'], ' '])
    // What stands behind it goes on in the same line.
    expect(shown('အော်ဒါ 3', false)).toEqual(['အော်ဒါ ', ['3']])
    // A line of its own that ends without one, and one that is empty.
    expect(shown('Mac\n\nစမယ်')).toEqual([['Mac'], ' \n\nစမယ်'])
    for (const words of ['Orders စာမျက်နှာ', 'က', '', 'abc', 'Mac\nစမယ် 1\n2']) {
      const parts = partsOf(words, true)
      expect(parts.map(({ text }) => text).join('')).toMatch(/^$|[^A-Za-z0-9]$/)
      for (const { text, other } of parts) expect([text, isTall(text) && other]).toEqual([text, false])
      for (const line of parts
        .map(({ text, other }) => (other ? '' : text))
        .join('')
        .split('\n')) {
        expect(line === '' && words !== '').toBe(false)
      }
    }
  })
  test('of Burmese end between its phrases, and not in one', () => {
    const shown = (words: string, room = 11) => whole(words, room).replaceAll('\u2060', '_').replaceAll('\u00a0', '~')
    expect(shown('ဘာပြမလဲ')).toBe('ဘာ_ပြ_မ_လဲ')
    expect(shown('ပြီးပြီ။ ဘာမှ မလိုဘူး')).toBe('ပြီး_ပြီ။ ဘာ_မှ မ_လို_ဘူး')
    // A number stays with what it counts, and a name with the short word that says something of it.
    expect(shown('3 ခု၊ 10 MB အထိ')).toBe('3 _ခု၊ 10~MB _အ_ထိ')
    expect(shown('Mac မှာ သိမ်းထားတယ်')).toMatch(/^Mac _မှာ သ/)
    expect(shown('Orders စာမျက်နှာ')).toMatch(/^Orders စာ/)
    for (const words of ['Mac', 'Orders 10', '']) expect(shown(words)).toBe(words)
    // One that is wider than its place has to end a line somewhere, but in no syllable and not behind a "no".
    expect(shown('အောက်ရောက်', 3)).toBe('အော_က်ရော_က်')
    expect(shown('မပြောင်းဘူး', 3)).toBe('မ_ပြော_င်းဘူး')
    // Who asks twice gets the same, also for another place.
    for (const words of ['ဘာမှ မလိုဘူး', '3 ခု', '8 PM မှာ']) {
      expect(whole(whole(words, 11), 11)).toBe(whole(words, 11))
      expect(whole(whole(words, 11), 1)).toBe(whole(words, 1))
    }
    // It is no letter of another font.
    expect(partsOf(whole('3 ခု', 11), true)).toEqual([
      { text: '3', other: true },
      { text: ' \u2060ခု', other: false },
    ])
  })
  test('that nothing could break are found', () => {
    expect(longestIn('')).toBe(0)
    expect(longestIn('စမယ်')).toBe(0)
    expect(longestIn('အော်ဒါ apps/web/orders.tsx မှာ')).toBe('apps/web/orders.tsx'.length)
  })
  test('know the words that stand deeper', () => {
    const words = ['a', 1, null, false, createElement('b', null, 'ကို', createElement('i', null, ['c', 2]))]
    expect(wordsIn(words)).toBe('a1ကိုc2')
  })
})
