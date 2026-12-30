import type { VoiceAction } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import {
  KEY_PAGE,
  keyLine,
  MINUTES_A_DAY,
  minutesLabel,
  TALK_WAITS,
  todayLabel,
} from '../src/renderer/settings/voice.ts'
import {
  aboutOf,
  clockOf,
  heightOf,
  pressOf,
  problemOf,
  resultOf,
  secondsLeft,
  spaced,
  type Trouble,
  talkProblemOf,
} from '../src/renderer/voice/plan.ts'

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

const troubles: Trouble[] = [
  ...(['no key', 'stranger', 'microphone', 'missing', 'stuck', 'nothing', 'busy', 'engine'] as const),
  ...(['quiet', 'long', 'spent', 'key', 'quota', 'region', 'network', 'other'] as const),
]

test('every trouble has words, and one that kept what was said tells where that is', () => {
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

test('Talk says why it ended, and never that something is in the box', () => {
  for (const trouble of troubles) {
    for (const ran of [false, true]) {
      const { text } = talkProblemOf(trouble, ran)
      expect(text).toMatch(/\.$/)
      expect(text).not.toContain('in the box')
    }
  }
  // Nobody had more to say: that is no problem, and goes away by itself.
  const passing = troubles.filter((trouble) => talkProblemOf(trouble, true).passes)
  expect(passing).toEqual(['quiet'])
  expect(talkProblemOf('network', false).text).toBe('Google cannot be reached.')
  expect(talkProblemOf('network', true).text).toBe('The connection to Google was lost.')
})

const action = (more: Partial<VoiceAction> = {}): VoiceAction => ({
  ...{ id: 'a', what: 'message', task: 'Login page', workspaceId: 'w', project: 'shop', question: null },
  ...{ words: 'Also on a phone', state: 'asks', wait: null, why: null },
  ...more,
})

test('what Talk wants to do is named with its task and its project', () => {
  expect(aboutOf(action())).toBe('Message to “Login page” · shop')
  expect(aboutOf(action({ what: 'answer' }))).toBe('Answer to “Login page” · shop')
  expect(aboutOf(action({ what: 'new' }))).toBe('New task “Login page” · shop')
  expect(aboutOf(action({ what: 'stop', project: null }))).toBe('Stop “Login page”')
  // "now" only where it is done without a click too.
  expect(pressOf(action())).toBe('Send now')
  expect(pressOf(action({ what: 'new' }))).toBe('Start now')
  expect(pressOf(action({ what: 'answer', why: 'What an agent asks you, only you answer.' }))).toBe('Answer')
})

test('what came of it, also of what waited behind it', () => {
  expect(resultOf(action({ state: 'doing' }), 0)).toBe('Sending…')
  expect(resultOf(action({ state: 'done' }), 0)).toBe('Sent to “Login page”')
  expect(resultOf(action({ state: 'done', what: 'new' }), 0)).toBe('Started “Login page”')
  expect(resultOf(action({ state: 'cancelled', what: 'stop' }), 0)).toBe('Not stopped')
  expect(resultOf(action({ state: 'cancelled' }), 1)).toBe('Not sent. 1 more was not done.')
  expect(resultOf(action({ state: 'failed', why: 'The account "Work" is paused.' }), 0)).toBe(
    'Not sent: The account "Work" is paused.',
  )
  expect(resultOf(action({ state: 'failed', why: 'The account "Work" is paused.' }), 2)).toBe(
    'Not sent: The account "Work" is paused. 2 more were not done.',
  )
})

test('the seconds go down to nothing, and never beyond what was asked for', () => {
  expect([0, 1, 999, 1_000, 4_999, 5_000, 9_000].map((ms) => secondsLeft(5, 1_000, 1_000 + ms))).toEqual([
    ...[5, 5, 5, 4, 1, 0, 0],
  ])
  // A clock that was set back.
  expect(secondsLeft(5, 1_000, 0)).toBe(5)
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
