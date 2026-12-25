import { type ChatEvent, type DeciderMerge, PERMISSION, type TurnEvent } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { answeredWords, botLooks, botWords, learnedWords, Transcript as Printer } from '../src/print.ts'
import { Transcript as Screen } from '../src/ui/transcript.ts'

// What Vecdo Bot does with the questions of its tasks, in the terminal: it is named, and never taken for the user.

test('a question that Vecdo Bot looks at or prepared says so, and only what it knows', () => {
  const bot = { answer: null, why: null, left: null, changes: null, back: null, check: null, backup: null, at: 0 }
  expect(botWords({ bot: null })).toEqual([])
  expect([botLooks({ bot: null }), botLooks({ bot: { ...bot, did: 'looks' } })]).toEqual([false, true])
  expect(botWords({ bot: { ...bot, did: 'looks' } })).toEqual(['Vecdo Bot looks at this first. You can answer it too.'])
  const prepared = {
    ...bot,
    did: 'prepared' as const,
    changes: 'Version 1.4 goes live.',
    left: 'It puts something live.',
  }
  expect(botWords({ bot: prepared })).toEqual([
    'Prepared by Vecdo Bot, for you to decide.',
    'What changes: Version 1.4 goes live.',
    'Why you: It puts something live.',
  ])
})

test('an answer of Vecdo Bot is named as its own, on the screen and in what is printed', () => {
  const event: TurnEvent = { type: 'decision.answered', decisionId: 'd1', answer: PERMISSION.once, byBot: true }
  const screen = new Screen(() => 'Saya')
  screen.show({ event, at: 0 })
  expect(screen.render(80).join('\n')).toContain('by Vecdo Bot')
  const print = vi.spyOn(console, 'log').mockImplementation(() => {})
  new Printer([], 'Checkout').show({ event, at: 0, seq: 1, turnId: 't1', chatId: 'c1' } as ChatEvent)
  const printed = print.mock.calls.flat().join('\n')
  print.mockRestore()
  expect(printed).toContain('Vecdo Bot answered for you: Allow')
})

test('while the user is not asked, what nobody answered is never told as an answer of the bot', () => {
  const answered = { type: 'decision.answered' as const, decisionId: 'd1', answer: 'Large', byBot: true as const }
  const no = { ...answered, answer: PERMISSION.no }
  const events = [
    { ...answered, instead: 'chose' },
    { ...answered, instead: 'decides' },
    { ...no, instead: 'way' },
    { ...no, instead: 'aside' },
  ]
  expect(events.map(answeredWords)).toEqual([
    'Vecdo answered for you: Large',
    'Vecdo let the agent decide this itself, because you are not asked now.',
    'Vecdo told it to do this in another way first, for which nobody has to be asked.',
    'Set aside for you to decide. The task goes on with the rest.',
  ])
  expect(answeredWords({ ...answered, instead: 'something new' })).toBe('Vecdo answered for you: Large')
  for (const event of events) {
    const screen = new Screen(() => 'Saya')
    screen.show({ event, at: 0 })
    const shown = screen.render(120).join('\n')
    expect(shown).toContain(answeredWords(event))
    expect(shown).not.toContain('by Vecdo Bot')
  }
})

test('what the user let a task do from their list is a line of Vecdo, without the words for its agent', () => {
  const words = 'This is from Vecdo, the app: the user wrote nothing.'
  const login = { accountId: 'a1', model: 'opus', effort: null }
  const letDo = { decisionId: 'd1', what: 'vercel deploy --prod', asks: false }
  const events: [TurnEvent, string][] = [
    [
      { type: 'turn.started', ...login, text: words, byVecdo: true, letDo },
      'You let this task do this, once: vercel deploy --prod',
    ],
    [
      { type: 'message.added', id: 'm1', text: words, byVecdo: true, byTask: true, letDo: { ...letDo, asks: true } },
      'You let this task ask you about this now: vercel deploy --prod',
    ],
    [
      { type: 'decision.answered', decisionId: 'd2', answer: PERMISSION.once, instead: 'let' },
      'It goes on, as you let it do this from your list.',
    ],
  ]
  for (const [event, line] of events) {
    const screen = new Screen(() => 'Saya')
    screen.show({ event, at: 0 })
    const print = vi.spyOn(console, 'log').mockImplementation(() => {})
    new Printer([], 'Checkout').show({ event, at: 0, seq: 1, turnId: 't1', chatId: 'c1' } as ChatEvent)
    const printed = print.mock.calls.flat().join('\n')
    print.mockRestore()
    for (const shown of [screen.render(120).join('\n'), printed]) {
      expect(shown).toContain(line)
      expect(shown).not.toContain(words)
      expect(shown).not.toContain('while you were away')
    }
  }
})

test('what Vecdo Bot learned stands in its chat, and a rule is handed over only in the app', () => {
  const event = { type: 'learned' as const, did: 'widened' as const, text: 'It may now push by itself.', rules: [] }
  expect(learnedWords(event)).toBe('It may now push by itself.')
  expect(learnedWords({ ...event, did: 'offered', text: 'Let it deploy?' })).toBe(
    'Let it deploy? Hand it over in the app, in Settings › Vecdo Bot.',
  )
  const screen = new Screen(() => 'Saya')
  screen.show({ event, at: 0 })
  expect(screen.render(80).join('\n')).toContain('It may now push by itself.')
})

test('a merge that a task asked for while the user is not asked never names the Decider', () => {
  const merge = {
    ...{ number: 12, title: 'Shop', url: 'https://github.com/me/shop/pull/12', head: 'vecdo/shop', base: 'main' },
    ...{ sha: 'a1b2c3d4e5f6', state: 'checking' as const, why: null, method: null, at: null, unasked: true as const },
    steps: [{ kind: 'checks' as const, state: 'ok' as const, text: 'test passes' }],
  }
  const shownOf = (...changes: Partial<DeciderMerge>[]) => {
    const screen = new Screen(() => 'Saya')
    for (const change of changes)
      screen.show({ event: { type: 'merge', runId: 'r1', merge: { ...merge, ...change } }, at: 0 })
    return screen.render(120).join('\n')
  }
  const merged = shownOf({}, { state: 'merged' }, { state: 'merged', commit: 'c0ffee1234567890' })
  expect(merged).toContain('Vecdo merges #12 Shop into main when everything is green')
  expect(merged).toContain('Merged by Vecdo')
  expect(merged).toContain('It is commit c0ffee1234. Press Revert on GitHub to take it back.')
  const left = shownOf({}, { state: 'left', why: 'It conflicts with main.' })
  expect(left).toContain('Not merged:')
  expect(left).toContain('It conflicts with main.')
  expect(`${merged}${left}`).not.toContain('Decider')
})
