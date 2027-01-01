import { expect, test, vi } from 'vitest'
import { AFTER_RESET_MS, atTime, goesOnAt, waitsWords } from '../src/index.ts'

// The one line of a chat that a limit stopped: for which login it waits, and when it goes on by itself, by the clock of
// the user.

const at = (hours: number, minutes: number, day = 7, month = 11) => new Date(2026, month, day, hours, minutes).getTime()
/** Monday, 7 December, at two in the afternoon. */
const now = at(14, 0)

test('a time is told as the user says it: the day only when it is another one, with am and pm', () => {
  expect(atTime(at(15, 30), now)).toMatch(/^at 3:30\spm$/)
  expect(atTime(at(0, 5, 8), now)).toMatch(/^tomorrow at 12:05\sam$/)
  expect(atTime(at(9, 0, 9), now)).toMatch(/^on Wednesday at 9:00\sam$/)
  // In a week it is the same day again, so its name would not say which.
  expect(atTime(at(13, 0, 14), now)).toMatch(/^on Dec 14 at 1:00\spm$/)
  expect(atTime(at(9, 0, 5), now)).toMatch(/^on Dec 5 at 9:00\sam$/)
  expect(atTime(at(12, 0, 2, 12), now)).toMatch(/^on Jan 2 at 12:00\spm$/)
})

test('it is the time of where the user is now, also after they have travelled', () => {
  const noon = Date.UTC(2026, 11, 7, 12)
  try {
    vi.stubEnv('TZ', 'Asia/Yangon')
    expect(atTime(noon, noon)).toMatch(/^at 6:30\spm$/)
    expect(atTime(noon + 6 * 60 * 60_000, noon)).toMatch(/^tomorrow at 12:30\sam$/)
    vi.stubEnv('TZ', 'America/New_York')
    expect(atTime(noon, noon)).toMatch(/^at 7:00\sam$/)
    expect(atTime(noon + 6 * 60 * 60_000, noon)).toMatch(/^at 1:00\spm$/)
  } finally {
    vi.unstubAllEnvs()
  }
})

test('a chat at a limit says when it goes on, a moment after the reset', () => {
  expect(goesOnAt(at(15, 30), now)).toMatch(/^This chat goes on by itself at 3:31\spm\.$/)
  // The reset is over, and it only waits until the provider has it too.
  expect(goesOnAt(now - AFTER_RESET_MS, now)).toBe('This chat goes on by itself in a moment.')
  // Vecdo was closed then, or it is what stood there before.
  expect(goesOnAt(at(9, 0), now)).toMatch(/^This chat goes on by itself at 9:01\sam\.$/)
  expect(goesOnAt(null, now)).toMatch(/^It does not say until when.* goes on by itself once that is over\.$/)
})

test('it says for which login it waits, and what the user can do where they can do something', () => {
  const says = (waits: Parameters<typeof waitsWords>[0]) => waitsWords(waits, 'Saya', now)
  expect(says({ until: at(8, 0, 8) })).toMatch(
    /^Saya is at its limit\. This chat goes on by itself tomorrow at 8:01\sam\.$/,
  )
  expect(says({ until: at(8, 0, 9), waitsFor: 'kept' })).toMatch(
    /^Saya has only left what you keep for yourself in Settings › Vecdo Bot\. .* on Wednesday at 8:01\sam\. To go on now, press Continue\.$/,
  )
  expect(says({ until: null, waitsFor: 'signIn' })).toBe(
    'Saya is signed out. Sign in again in Accounts, and this chat goes on by itself.',
  )
  expect(says({ until: null, waitsFor: 'agents' })).toMatch(/^The limit of Saya has reset, but as many agents/)
  // Of an account that was chosen for the chat since, like an API key, nothing says that it is at a limit.
  expect(says({ until: now, waitsFor: 'soon' })).toBe('This chat goes on with Saya in a moment.')
})
