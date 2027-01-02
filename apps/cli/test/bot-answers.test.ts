import { stripVTControlCharacters } from 'node:util'
import { type ChatEvent, type DeciderMerge, PERMISSION, type TurnEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { answeredWords, botWords, cardRows, learnedWords, looksFirst, Transcript as Printer } from '../src/print.ts'
import { Transcript as Screen } from '../src/ui/transcript.ts'
import { FakeTerminal } from './screen.ts'

// What Vecdo Bot does with the questions of its tasks, in the terminal: it is named, and never taken for the user.

test('a question that somebody looks at first or that Vecdo Bot prepared says so, and only what it knows', () => {
  const bot = { answer: null, why: null, left: null, changes: null, back: null, check: null, backup: null, at: 0 }
  const asked = { status: 'waiting' as const, deciding: false, bot: null }
  const looks = { ...asked, bot: { ...bot, did: 'looks' as const } }
  const decides = { ...asked, deciding: true }
  expect(botWords(asked)).toEqual([])
  expect(botWords(looks)).toEqual(['Vecdo Bot looks at this first. You can answer it too.'])
  expect(botWords(decides)).toEqual(['The Decider looks at this first. You can answer it too.'])
  expect([asked, looks, decides].map(looksFirst)).toEqual([
    ...[null, 'Vecdo Bot looks first', 'The Decider looks first'],
  ])
  // Once it is answered nobody looks at it any more.
  expect(looksFirst({ ...decides, status: 'answered' })).toBeNull()
  const prepared = {
    ...bot,
    did: 'prepared' as const,
    changes: 'Version 1.4 goes live.',
    left: 'It puts something live.',
  }
  expect(botWords({ ...asked, bot: prepared })).toEqual([
    'Prepared by Vecdo Bot, for you to decide.',
    'What changes: Version 1.4 goes live.',
    'Why you: It puts something live.',
  ])
})

test('a long text on a card stays set in where the screen breaks it', () => {
  const screen = new Screen(() => 'Saya')
  const text = `Change it?\nSays (written by Vecdo Bot):\n  | ${'More of it. '.repeat(20)}\n  | \n  | End.\nThat is all.`
  const words = { title: 'Change it?', rows: [], notes: [], back: 'Ask.', button: 'Change it' }
  const event: TurnEvent = { type: 'card.asked', cardId: 'c1', kind: 'automation', words, text }
  screen.show({ event, at: 0 })
  const rows = screen.render(60).map((row) => stripVTControlCharacters(row).trimEnd())
  const [first, last] = [
    rows.findIndex((row) => row.includes('Says')),
    rows.findIndex((row) => row.includes('That is')),
  ]
  expect(last - first).toBeGreaterThan(5)
  for (const row of rows.slice(first + 1, last)) expect(row).toMatch(/^ {4}\|/)
  expect(
    rows
      .slice(first + 1, last)
      .join(' ')
      .match(/More/g),
  ).toHaveLength(20)
  for (const row of rows) expect(row.length).toBeLessThanOrEqual(60)
  // The same where it is only printed, and as it is when that goes into a file.
  const { columns } = process.stdout
  onTestFinished(() => void Object.assign(process.stdout, { columns }))
  const printed = (width: number | undefined) => {
    Object.assign(process.stdout, { columns: width })
    const print = vi.spyOn(console, 'log').mockImplementation(() => {})
    new Printer([], 'Checkout').show({ event, at: 0, seq: 1, turnId: 't1', chatId: 'c1' } as ChatEvent)
    const said = stripVTControlCharacters(print.mock.calls.flat().join('\n')).trimEnd().split('\n')
    print.mockRestore()
    return said
  }
  expect(printed(60).slice(2, -1).length).toBeGreaterThan(5)
  for (const row of printed(60).slice(2, -1)) expect(row).toMatch(/^ {2}\| .{0,56}$|^ {2}\|$/)
  expect(printed(undefined).join('\n')).toBe(text)
})

test('a long text with tabs on a card stays set in as a terminal shows it', async () => {
  const text = `Says (written by Vecdo Bot):\n  | ${'a\tword\t'.repeat(14)}\nThat is all.`
  const words = { title: 'Change it?', rows: [], notes: [], back: 'Ask.', button: 'Change it' }
  const screen = new Screen(() => 'Saya')
  screen.show({ event: { type: 'card.asked', cardId: 'c1', kind: 'automation', words, text }, at: 0 })
  for (const [rows, before] of [
    [cardRows(text, 60), '  | '],
    [screen.render(60), '    | '],
  ] as const) {
    const terminal = new FakeTerminal(60, 30)
    terminal.write(rows.join('\r\n'))
    const shown = (await terminal.text()).split('\n').filter((row) => row.trim())
    const own = shown.slice(1, -1)
    expect([shown[0]?.trim(), shown.at(-1)?.trim()]).toEqual(['Says (written by Vecdo Bot):', 'That is all.'])
    expect(own.length).toBeGreaterThan(1)
    for (const row of own) expect(row.slice(0, before.length)).toBe(before)
    expect(own.join(' ').match(/word/g)).toHaveLength(14)
  }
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

test('with what a task went on because nobody answered is told as that, without the words for its agent', () => {
  const words = 'This is from Vecdo, the app: the user wrote nothing.'
  const event: TurnEvent = {
    ...{ type: 'turn.started', accountId: 'a1', model: 'opus', effort: null, text: words, byVecdo: true },
    wentOn: { asks: [{ text: 'Which colour?', answer: 'Blue' }], stays: ['Release it?'], minutes: 15 },
  }
  const screen = new Screen(() => 'Saya')
  screen.show({ event, at: 0 })
  const print = vi.spyOn(console, 'log').mockImplementation(() => {})
  new Printer([], 'Checkout').show({ event, at: 0, seq: 1, turnId: 't1', chatId: 'c1' } as ChatEvent)
  const printed = print.mock.calls.flat().join('\n')
  print.mockRestore()
  for (const shown of [screen.render(120).join('\n'), printed]) {
    const rows = stripVTControlCharacters(shown)
      .split('\n')
      .map((row) => row.trim())
      .filter(Boolean)
    expect(rows.slice(0, 4)).toEqual([
      ...['Went on without you:', 'Which colour? → Blue', 'Left to you:', 'Release it?'],
    ])
    expect(shown).not.toContain(words)
    expect(shown).not.toContain('while you were away')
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
