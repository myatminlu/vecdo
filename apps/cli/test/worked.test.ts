import type { TurnEvent } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { goalLine, Transcript as Printer } from '../src/print.ts'
import { Transcript } from '../src/ui/transcript.ts'

// How long a turn worked, on the screen of vecdo: without the time it waited for the user.

const MINUTE = 60_000
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')

test('the clock and the end of a turn count only the time it worked, not the night that a question waited', () => {
  const screen = new Transcript(() => 'Parrot')
  const show = (minutes: number, event: TurnEvent) => screen.show({ event, at: minutes * MINUTE })
  show(0, { type: 'turn.started', accountId: 'a1', model: 'opus', text: 'Clean up the database' })
  show(11, { type: 'decision.asked', decisionId: 'd1', title: 'Delete database data?' })
  expect(screen.workedUntil(8 * 60 * MINUTE)).toBe(11 * MINUTE)
  show(8 * 60, { type: 'decision.answered', decisionId: 'd1', answer: 'Allow' })
  expect(screen.workedUntil((8 * 60 + 1) * MINUTE)).toBe(12 * MINUTE)
  show(8 * 60 + 4, { type: 'turn.finished' })
  const lines = screen.render(80).map((line) => line.replace(ANSI, '').trimEnd())
  expect(lines).toContain('  Done in 15m 0s')
  expect(screen.workedUntil(9 * 60 * MINUTE)).toBe(15 * MINUTE)
})

test('a turn that the user stopped while a question waited worked until the question', () => {
  const screen = new Transcript(() => 'Parrot')
  const show = (minutes: number, event: TurnEvent) => screen.show({ event, at: minutes * MINUTE })
  show(0, { type: 'turn.started', accountId: 'a1', model: 'opus', text: 'Go' })
  show(3, { type: 'decision.asked', decisionId: 'd1', title: 'Push?' })
  show(60, { type: 'turn.stopped', by: 'user' })
  const lines = screen.render(80).map((line) => line.replace(ANSI, '').trimEnd())
  expect(lines).toContain('  Stopped after 3m 0s')
})

// What became of the problems that a review found, as the owner decided on 2026-12-10 (A): a review of only the fixes,
// at most two fixes, and the end of the turn says whether they are fixed or how many are left.
const FOUND = '- src/form.ts:42 lets an empty address through\n- src/form.test.ts:10 does not test it'
const reviewed = (fixes: boolean, ok: boolean, findings = ok ? '' : FOUND): TurnEvent[] => [
  { type: 'review.started', accountId: 'a2', model: 'sonnet', ...(fixes ? { fixes } : {}) },
  { type: 'review.finished', ok, findings },
]

test('the end of a turn says that the problems of the review are fixed, or how many are left, with them', () => {
  const end = (reviews: TurnEvent[]) => {
    const screen = new Transcript((id) => (id === 'a2' ? 'Saya' : 'Parrot'))
    const show = (event: TurnEvent) => screen.show({ event, at: 0 })
    show({ type: 'turn.started', accountId: 'a1', model: 'opus', text: 'Fix the order form' })
    for (const event of reviews) show(event)
    show({ type: 'turn.finished' })
    return screen
      .render(100)
      .map((line) => line.replace(ANSI, '').trimEnd())
      .join('\n')
  }
  const fixed = end([...reviewed(false, false), ...reviewed(true, true)])
  expect(fixed).toContain('◆ Saya checks the fixes, sonnet, in a clean session')
  expect(fixed).toContain('└ fixed')
  expect(fixed).toContain('Done in 0s · review problems fixed')
  const left = end([...reviewed(false, false), ...reviewed(true, false), ...reviewed(true, false)])
  expect(left).toContain('└ problems left')
  expect(left).toMatch(/Done in 0s · 2 left\n[\s\S]*- src\/form\.ts:42 lets an empty address through/)
  // A first review that found nothing says nothing more at the end.
  expect(end(reviewed(false, true))).toMatch(/Done in 0s$/)
  // Nobody looked at the fixes again, like when the review of them was skipped at a limit.
  const skipped = reviewed(true, true)[0] as TurnEvent
  expect(end([...reviewed(false, false), skipped])).toMatch(/Done in 0s · the review found problems$/)
  // Nobody reviewed the change, like when the user allowed no more money for its review.
  expect(end([reviewed(false, true)[0] as TurnEvent])).toMatch(/Done in 0s · not reviewed$/)
  // Problems that were too many to show to the review of the fixes are left.
  const unseen = '- src/form.ts:99 logs the address'
  const notShown = end([
    ...reviewed(false, false),
    reviewed(true, true)[0] as TurnEvent,
    { type: 'review.finished', ok: true, findings: '', unseen },
  ])
  expect(notShown).toContain('└ fixed, 1 not shown')
  expect(notShown).toMatch(/Done in 0s · 1 left\n[\s\S]*- src\/form\.ts:99 logs the address/)
  // Numbered problems count as many as in the app.
  const numbered = '1. src/form.ts:42 lets an empty address through\n2. src/form.test.ts:10 does not test it'
  expect(
    end([...reviewed(false, false), ...reviewed(true, false, numbered), ...reviewed(true, false, numbered)]),
  ).toContain('Done in 0s · 2 left')
})

/** What `vecdo new` prints for these events. */
function printed(events: TurnEvent[]): string {
  const written: string[] = []
  const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    written.push(String(chunk))
    return true
  })
  const log = vi.spyOn(console, 'log').mockImplementation((...words: unknown[]) => {
    written.push(`${words.join(' ')}\n`)
  })
  try {
    const printer = new Printer([])
    for (const [seq, event] of events.entries()) printer.show({ chatId: 'chat', seq, turnId: 'turn', at: 0, event })
  } finally {
    write.mockRestore()
    log.mockRestore()
  }
  return written.join('').replace(ANSI, '')
}

// A check that lacked a service of its project, like the database in a Docker that is closed, says nothing of the code.
test('a check that lacked a service is not told as failed, but with what it needs', () => {
  const needs = 'shop-postgres on port 55432, where nobody answers, and Docker is closed'
  const events: TurnEvent[] = [
    { type: 'turn.started', accountId: 'a1', model: 'opus', text: 'Go' },
    { type: 'check.started', name: 'lint', command: 'npm run lint' },
    { type: 'check.finished', name: 'lint', ok: false, seconds: 2, output: 'Unused import' },
    { type: 'check.started', name: 'test', command: 'npm test' },
    { type: 'check.finished', name: 'test', ok: false, seconds: 9, output: 'connect ECONNREFUSED', needs },
    // Of one that ran before it Vecdo says so afterwards, without another run.
    { type: 'check.finished', name: 'e2e', ok: false, seconds: 0, output: '', needs: 'the same' },
  ]
  const words = `It needs ${needs}. Without that it says nothing of the code.`
  const same = 'It needs the same. Without that it says nothing of the code.'
  const screen = new Transcript(() => 'Parrot')
  for (const event of events) screen.show({ event, at: 0 })
  const lines = screen.render(160).map((line) => line.replace(ANSI, '').trim())
  expect(lines).toEqual(expect.arrayContaining(['└ failed · 2 s', '└ not tested · 9 s', words, 'connect ECONNREFUSED']))
  expect(lines).not.toContain('└ failed · 9 s')
  expect(lines.slice(lines.indexOf('└ not tested e2e')).filter(Boolean)).toEqual(['└ not tested e2e', same])
  const out = printed(events)
  expect(out).toContain('  lint failed (2 s)\n    Unused import')
  expect(out).toContain(`  test was not tested (9 s). ${words}\n    connect ECONNREFUSED`)
  expect(out).toMatch(new RegExp(`  e2e was not tested\\. ${same}\n$`))
})

test('a check that takes no time says so, and only what is said of one once more has none', () => {
  const run = (more: Partial<Extract<TurnEvent, { type: 'check.finished' }>>): TurnEvent => ({
    ...{ type: 'check.finished', name: 'test', ok: false, seconds: 0, output: '' },
    ...more,
  })
  const shown = (event: TurnEvent) => {
    const screen = new Transcript(() => 'Parrot')
    screen.show({ event, at: 0 })
    return screen
      .render(80)
      .map((line) => line.replace(ANSI, '').trim())
      .find((line) => line.startsWith('└'))
  }
  expect([run({}), run({ ok: true })].map(shown)).toEqual(['└ failed test · 0 s', '└ passed test · 0 s'])
  expect(shown(run({ needs: 'Docker' }))).toBe('└ not tested test')
  expect(printed([run({}), run({ ok: true })])).toBe('  test failed (0 s)\n  test passed (0 s)\n')
  expect(printed([run({ needs: 'Docker' })])).toContain('  test was not tested. It needs Docker.')
})

// In the app an icon and a colour say how it is with Docker. A terminal says it in all of the words, with the colour.
test('what Vecdo says of Docker has the colour of what waits where it waits or cannot be had', () => {
  const said = (state: 'waits' | 'runs' | 'ready' | 'lacks'): TurnEvent => ({
    ...{ type: 'notice', text: `Docker Desktop ${state}, in all of the words`, service: { state, line: state } },
  })
  const paint = (event: TurnEvent) => {
    const screen = new Transcript(() => 'Parrot')
    screen.show({ event, at: 0 })
    return screen.render(80).find((line) => line.includes('in all of the words')) ?? ''
  }
  const colours = (['waits', 'runs', 'ready', 'lacks'] as const).map((state) => {
    const line = paint(said(state))
    expect(line.replace(ANSI, '').trim()).toBe(`Docker Desktop ${state}, in all of the words`)
    return line.slice(0, line.indexOf('Docker')).trim()
  })
  expect(colours[0]).toBe(colours[3])
  expect(colours[1]).toBe(colours[2])
  expect(colours[0]).not.toBe(colours[1])
  expect(printed([said('lacks')])).toContain('Docker Desktop lacks, in all of the words')
})

test('vecdo new says the same of a review of the fixes', () => {
  const out = printed([...reviewed(false, false), ...reviewed(true, false), ...reviewed(true, true)])
  expect(out).toContain('Review by')
  expect(out).toMatch(/The review found problems:\n\s+- src\/form\.ts:42/)
  expect(out).toContain('An account checks the fixes, sonnet, in a clean session')
  expect(out).toMatch(/These problems are left:\n\s+- src\/form\.ts:42/)
  expect(out).toContain('The problems are fixed.')
})

test('vecdo new leaves the problems that were too many to show to the review of the fixes, like the app', () => {
  const unseen = '- src/form.ts:99 logs the address'
  const fixed = printed([
    ...reviewed(false, false),
    reviewed(true, true)[0] as TurnEvent,
    { type: 'review.finished', ok: true, findings: '', unseen },
  ])
  expect(fixed).not.toContain('The problems are fixed.')
  expect(fixed).toMatch(
    /The problems it was shown are fixed\. 1 problem was not shown to it, and is left:\n\s+- src\/form\.ts:99 logs the address/,
  )
  // Beside problems that are still there.
  const both = printed([
    ...reviewed(false, false),
    reviewed(true, false)[0] as TurnEvent,
    { type: 'review.finished', ok: false, findings: FOUND, unseen: `${unseen}\n- src/form.ts:120 sends it twice` },
  ])
  expect(both).toMatch(
    /These problems are left:\n\s+- src\/form\.ts:42[\s\S]*2 problems were not shown to it, and are left too\./,
  )
})

test('a goal of Vecdo Bot is a line in the terminal, and its report says there what was not done', () => {
  const step = { text: 'The mail', is: 'stuck', what: 'Failed', pull: null, workspaceId: null } as const
  const report = {
    ...{
      from: 0,
      to: MINUTE,
      steps: [step, { ...step, text: 'The form', is: 'done' } as const],
      pictures: [],
      made: [],
    },
    ...{ decided: [], decidedOf: 0, out: 1, left: [{ text: 'Sell it', why: 'Left out', workspaceId: null }] },
  }
  const goal = { type: 'goal', goalId: crypto.randomUUID(), title: 'Orders online' } as const
  expect(goalLine({ ...goal, did: 'step', text: '1 of 2 steps are over.' })).toBe(
    'Step done: Orders online. 1 of 2 steps are over.',
  )
  expect(goalLine({ ...goal, did: 'dropped', text: 'It is off the list.', report }).split('\n')).toEqual([
    'Goal given up: Orders online. It is off the list. The app has the report.',
    '  Not done: The mail (Failed)',
    '  Not done: Sell it (Left out)',
  ])
  const screen = new Transcript(() => 'Parrot')
  screen.show({ event: { ...goal, did: 'stuck', text: 'Nothing goes on.' }, at: 0 })
  screen.show({ event: { ...goal, did: 'stuck', needs: true, text: 'Merge #12.' }, at: 0 })
  const shown = screen.render(80).join('\n')
  // Why it calls them: that it waits for them, or that something is wrong there.
  expect(shown).toContain('Goal needs a look: Orders online. Nothing goes on.')
  expect(shown).toContain('Goal needs you: Orders online. Merge #12.')
})
