import { expect, test } from 'vitest'
import {
  KEY_PAGE,
  keyLine,
  MINUTES_A_DAY,
  minutesLabel,
  TALK_WAITS,
  todayLabel,
} from '../src/renderer/settings/voice.ts'
import { clockOf, heightOf, problemOf, spaced, type Trouble } from '../src/renderer/voice/plan.ts'

// What the voice says and shows, without a window.

test('what was said goes between the words that are there without touching them', () => {
  expect(spaced('', 'fix the login', '')).toBe('fix the login')
  expect(spaced('Please', 'fix the login', '')).toBe(' fix the login')
  expect(spaced('Please ', 'fix the login', ' today')).toBe('fix the login')
  expect(spaced('Please', 'fix it', 'today')).toBe(' fix it ')
  // Not before a full stop of either language, nor after an opening bracket or a new line.
  expect(spaced('login page', '။', '')).toBe('။')
  expect(spaced('Fix it', ', please', '')).toBe(', please')
  expect(spaced('Fix (', 'the login', ') now')).toBe('the login')
  expect(spaced('First\n', 'second', '\nthird')).toBe('second')
  expect(spaced('ဒီ page ကို', 'ပြင်ပေး', '။')).toBe(' ပြင်ပေး')
})

test('the time and the bars of the microphone', () => {
  expect([0, 900, 7_000, 67_000, 600_000, -5].map(clockOf)).toEqual(['0:00', '0:00', '0:07', '1:07', '10:00', '0:00'])
  expect(heightOf(0)).toBe(0)
  expect(heightOf(1)).toBe(1)
  const [whisper, voice, loud] = [heightOf(0.005), heightOf(0.05), heightOf(0.2)]
  expect(whisper).toBeGreaterThan(0)
  expect(voice).toBeGreaterThan(whisper)
  expect(loud).toBeGreaterThan(voice)
})

test('every trouble has words, and one that kept what was said tells where that is', () => {
  const troubles: Trouble[] = [
    ...(['no key', 'stranger', 'microphone', 'missing', 'stuck', 'nothing', 'busy', 'engine'] as const),
    ...(['quiet', 'long', 'spent', 'key', 'quota', 'region', 'network', 'other'] as const),
  ]
  for (const trouble of troubles) expect(problemOf(trouble, false).text).toMatch(/\.$/)
  for (const trouble of ['long', 'spent', 'key', 'quota', 'network', 'engine', 'other'] as const) {
    expect(problemOf(trouble, true).text).toMatch(/ What you said is in the box\.$/)
  }
  expect(problemOf('key', false).help).toEqual({ do: 'settings', label: 'Open Settings' })
  expect(problemOf('network', false)).toEqual({
    ...{ text: 'Google cannot be reached.', help: { do: 'again', label: 'Try again' } },
  })
  // With the words in the box there is nothing to say again.
  expect(problemOf('quiet', true).help).toBeNull()
})

test('the line of the key says where it is kept, and why one does not work', () => {
  const none = { hint: null, sealed: false }
  const own = { hint: '1234', sealed: true }
  expect(keyLine(none, null, 'darwin')).toContain('aistudio.google.com/apikey')
  expect(KEY_PAGE).toBe('https://aistudio.google.com/apikey')
  expect(keyLine(own, null, 'darwin')).toBe('macOS keeps it for this app alone.')
  expect(keyLine(own, null, 'win32')).toBe('Windows keeps it sealed for your account.')
  expect(keyLine(own, null, 'linux')).toBe('This computer keeps it sealed.')
  expect(keyLine({ ...own, sealed: false }, null, 'linux')).toContain('forgets it when it ends')
  expect(keyLine(own, { state: 'works', why: null }, 'darwin')).toBe('Works. macOS keeps it for this app alone.')
  expect(keyLine(none, { state: 'refused', why: 'Google does not know this key.' }, 'darwin')).toBe(
    'Google does not know this key.',
  )
  expect(keyLine(own, { state: 'unknown', why: 'Google cannot be reached now.' }, 'darwin')).toBe(
    'Kept, but not tried. Google cannot be reached now.',
  )
})

test('the choices of a day and of what Talk waits for', () => {
  expect(MINUTES_A_DAY.map(minutesLabel)).toEqual([
    ...['15 minutes', '30 minutes', '1 hour', '2 hours', '4 hours', 'No limit'],
  ])
  expect([0, 12, 61, 725].map(todayLabel)).toEqual([
    ...['Not used today', 'Less than a minute today', '1 minute today', '12 minutes today'],
  ])
  expect(TALK_WAITS.map(({ wait }) => wait)).toEqual([5, 10, null])
})
