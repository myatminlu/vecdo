import type { Account, ChatEvent, Pause, TurnEvent } from '@vecdo/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import { describePausing, pauseFrom } from '../src/pause-time.ts'
import { printAccounts, Transcript } from '../src/print.ts'

// "vecdo accounts pause <account> [now|week|day|day time|time]", in the time of this computer.

const MINUTE = 60_000
const NOW = new Date(2026, 11, 17, 15, 0).getTime()
const RESETS = new Date(2026, 11, 19, 9, 0).getTime()

const saya = (pause: Pause | null = null, resetsAt: number | null = RESETS): Account => ({
  ...{ id: 'saya', family: 'claude', label: 'Saya', home: null, kind: 'login', budget: null, spent: 0, keyHint: null },
  ...{ createdAt: 0, checkedAt: NOW, removedAt: null, pause },
  info: {
    ...{ signedIn: true, email: null, plan: 'max' },
    models: [{ id: 'opus', name: 'Opus', isDefault: true, efforts: [], defaultEffort: null }],
    limits: [{ period: 'week', model: null, usedPercent: 66, resetsAt, minutes: 10_080 }],
  },
})
const ask = (...words: string[]) => pauseFrom(saya(), words, false, NOW)
const at = (month: number, day: number, hours = 0, minutes = 0) =>
  new Date(2026, month - 1, day, hours, minutes).getTime()

afterEach(() => void vi.restoreAllMocks())

test('the words say now, shortly before the week, a day, a day with a time, or a time of today', () => {
  expect(ask()).toEqual({ from: NOW, until: null, stop: false })
  expect(pauseFrom(saya(), ['now'], true, NOW)).toEqual({ from: NOW, until: null, stop: true })
  expect(ask('week')).toEqual({ from: RESETS - 15 * MINUTE, until: null, beforeReset: 15 * MINUTE, stop: true })
  expect(ask('2026-12-23')).toEqual({ from: at(12, 23), until: null, stop: true })
  for (const words of [['2026-12-23', '08:45'], ['2026-12-23 08:45'], ['2026-12-23T08:45']])
    expect(ask(...words)).toEqual({ from: at(12, 23, 8, 45), until: null, stop: true })
  expect(ask('15:01')).toEqual({ from: NOW + MINUTE, until: null, stop: true })
})

test('a time that has passed, that there is not or that is not known is refused, with why', () => {
  expect(() => ask('14:59')).toThrow('14:59 today has passed already')
  expect(() => ask('2026-12-16', '08:45')).toThrow('2026-12-16 08:45 has passed already')
  expect(() => ask('2026-12-17')).toThrow('has passed already')
  for (const words of [['tomorrow'], ['2026-02-30'], ['25:00'], ['08:75'], ['now', '08:45'], ['08:45', '2026-12-23']])
    expect(() => ask(...words), words.join(' ')).toThrow('Say when: now, week')
  expect(() => pauseFrom(saya(null, null), ['week'], false, NOW)).toThrow('has not said when its week starts again')
  expect(() => pauseFrom(saya(null, NOW + 10 * MINUTE), ['week'], false, NOW)).toThrow('too soon for that')
})

test('it says what happens to the account and to what works on it', () => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  const say = (pause: Pause, autoSwitch = true) => describePausing('Saya', pause, autoSwitch, NOW)
  expect(say(ask())).toBe(
    'Saya is paused. Vecdo does not choose it by itself any more, and you still can. What works on it finishes.',
  )
  expect(say({ from: NOW, until: null, stop: true }, false)).toContain(
    'What works on it stops, and waits for "vecdo resume", because auto-switch is off.',
  )
  expect(say(ask('week'))).toBe(
    'Saya pauses Sat 08:45, 15 minutes before its week starts again. It moves with that. What works on it then stops, and goes on with another account that has something left.',
  )
  expect(say(ask('2026-12-30 08:45'))).toContain('Saya pauses 30 Dec 08:45. What works on it then stops')
})

test('the list of accounts says what is left, and next to it that one is paused or when it pauses', () => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  const lines: string[] = []
  vi.spyOn(console, 'log').mockImplementation((line: string) => void lines.push(line))
  const out = { ...saya({ from: NOW - 1, until: null }), info: null }
  printAccounts([saya({ from: NOW - 1, until: null }), saya({ from: RESETS, until: null }), out, saya()], new Map())
  expect(lines[0]).toContain('34% left this week')
  expect(lines[0]).toContain(', paused')
  expect(lines[1]).toContain('34% left this week')
  expect(lines[1]).toContain(', pauses Sat 09:00')
  expect(lines[2]).toContain('not signed in')
  expect(lines[2]).toContain(', paused')
  expect(lines[3]).not.toContain('pause')
})

test('a chat says which account went on in the place of a paused one', () => {
  const lines: string[] = []
  vi.spyOn(console, 'log').mockImplementation((line: string) => void lines.push(String(line)))
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => lines.push(String(chunk)) > 0)
  const transcript = new Transcript([saya(), { ...saya(), id: 'yec', label: 'YEC' }])
  const started = { type: 'turn.started', id: 'm', text: 'Go', accountId: 'yec', model: 'opus', effort: null }
  const event = { ...started, movedFrom: 'saya' } as TurnEvent
  transcript.show({ chatId: 'c', turnId: 't', seq: 1, at: NOW, event } as ChatEvent)
  expect(lines.join('')).toContain('claude Saya is paused. claude YEC goes on.')
})
