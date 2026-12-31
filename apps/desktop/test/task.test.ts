import type { ChatEvent, Decision, LeftToYou, Stood, TurnEvent } from '@vecdo/protocol'
import { leftText, OLD_LEFT, PERMISSION, problemsIn, stoppedBy } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { draftOf, sizeOf, uploadsOf } from '../src/renderer/composer/attachments.ts'
import { ownCommand } from '../src/renderer/composer/commands.ts'
import { isDraft, projectTabs, sentTab, type Task, tabMark, withoutTab, withTab } from '../src/renderer/shell/plan.ts'
import {
  CONSEQUENCES,
  commandOf,
  firstLineOf,
  lookOf,
  otherAnswers,
  ownAnswerHint,
  scopeNote,
  startingScope,
} from '../src/renderer/task/decisions.ts'
import { commandIn } from '../src/renderer/task/markdown.ts'
import {
  activityLine,
  answerWords,
  type Block,
  checksLook,
  checksWaitLine,
  currentThought,
  doingLine,
  elapsed,
  hasFailed,
  jobsOf,
  lastChecks,
  list,
  notRunNote,
  sentAt,
  skillLine,
  stepLine,
  stepsOf,
  thoughtsNow,
  timesOf,
  transcript,
  withAnswersTogether,
  withoutFolder,
  workedFor,
} from '../src/renderer/task/transcript.ts'
import { asking, stands, stood } from './states.ts'

const chatId = crypto.randomUUID()
const turnId = crypto.randomUUID()
const [work, personal, reviewer] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()]

/** Events of one chat, numbered from 1 like the engine does. */
const events = (...list: TurnEvent[]): ChatEvent[] =>
  list.map((event, index) => ({ chatId, seq: index + 1, turnId, at: 1_000 * (index + 1), event }))

const names: Record<string, string> = { [work]: 'Claude Work', [personal]: 'Claude Personal', [reviewer]: 'Codex Work' }
const nameOf = (id: string) => names[id] ?? 'An account that was removed'

test('a chat shows the message, what the agent said and did, the notes of Vecdo and the answers of the user', () => {
  const decisionId = crypto.randomUUID()
  const blocks = transcript(
    events(
      { type: 'turn.started', accountId: work, model: 'opus', effort: 'high', text: 'Upgrade Next.js' },
      { type: 'session.started', nativeSessionId: 'abc' },
      { type: 'tool.started', id: 't1', kind: 'read', title: 'package.json' },
      { type: 'tool.finished', id: 't1', ok: true },
      { type: 'tool.started', id: 't2', kind: 'command', title: 'npm run build' },
      { type: 'tool.started', id: 't3', kind: 'read', title: 'app/page.tsx' },
      { type: 'tool.finished', id: 't2', ok: false },
      { type: 'text.delta', text: 'The build ' },
      { type: 'text.delta', text: 'passes again.' },
      { type: 'account.switched', from: personal, to: work },
      { type: 'decision.asked', decisionId, title: 'Which dark background?' },
      { type: 'decision.answered', decisionId, answer: 'Charcoal' },
      { type: 'check.started', name: 'test', command: 'npm test' },
      { type: 'check.finished', name: 'test', ok: true, seconds: 3, output: '' },
      { type: 'review.started', accountId: reviewer, model: 'gpt' },
      { type: 'review.finished', ok: true, findings: '' },
      { type: 'text.delta', text: '   ' },
      { type: 'context.updated', usedTokens: 10, windowTokens: 100 },
      { type: 'turn.finished' },
    ),
  )
  expect(blocks.map((block) => block.type)).toEqual([
    ...['user', 'activity', 'text', 'note', 'answer', 'activity'],
    'worked', // after turn.finished, 18 events later
  ])
  expect(blocks.at(-1)).toMatchObject({ ms: 17_000 }) // without the second that the question waited
  const [user, tools, text, note, answer, checks] = blocks
  expect(user).toMatchObject({ text: 'Upgrade Next.js', about: null, at: 1_000 })
  expect(text).toMatchObject({ text: 'The build passes again.' })
  expect(note).toMatchObject({ note: { kind: 'switched', from: personal, to: work } })
  expect(answer).toMatchObject({ question: 'Which dark background?', answer: 'Charcoal' })
  if (tools?.type !== 'activity' || checks?.type !== 'activity') throw new Error('Activities expected')
  expect(tools.tools.map(({ title, ok }) => [title, ok])).toEqual([
    ['package.json', true],
    ['npm run build', false],
    ['app/page.tsx', null],
  ])
  expect(activityLine(tools, nameOf)).toBe('Read 2 files and ran 1 command (1 failed)')
  expect(activityLine(checks, nameOf)).toBe('Test passes, then Codex Work reviewed the changes')
})

test('a command that nobody was asked about did not fail: the chat says that it was set aside', () => {
  const ran = (id: string, more: { ok: boolean; instead?: 'aside' | 'way' }): TurnEvent[] => [
    { type: 'tool.started', id, kind: 'command', title: id },
    { type: 'tool.finished', id, ...more },
  ]
  const line = (...list: TurnEvent[]) => {
    const [block] = transcript(events(...list))
    if (block?.type !== 'activity') throw new Error('An activity expected')
    const { tools } = block
    return { says: activityLine(block, nameOf), failed: tools.some(hasFailed), steps: tools.map(stepLine), tools }
  }
  const aside = line(...ran('a', { ok: true }), ...ran('b', { ok: false, instead: 'aside' }))
  expect(aside).toMatchObject({ says: 'Ran 1 command, 1 set aside', failed: false, steps: ['Ran a', 'Set aside b'] })
  expect(aside.tools.map(notRunNote)).toEqual([null, 'Not run: it is set aside for you'])
  // What did not run is never counted as what ran.
  expect(line(...ran('b', { ok: false, instead: 'aside' })).says).toBe('1 command set aside')
  const mixed = [ran('a', { ok: false }), ran('b', { ok: false, instead: 'way' }), ran('c', { ok: true })]
  expect(line(...mixed.flat())).toMatchObject({
    ...{ says: 'Ran 2 commands (1 failed), 1 not run', failed: true },
    steps: ['Ran a', 'Not run b', 'Ran c'],
  })
})

test('checks that wait for their turn say so, and never look as if they ran', () => {
  const waits = (waitsFor: 'turn' | 'computer', running: number): TurnEvent => ({
    ...{ type: 'check.waiting', waitsFor, running },
    checks: [
      { name: 'lint', command: 'pnpm lint' },
      { name: 'test', command: 'pnpm test' },
    ],
  })
  const said: TurnEvent = { type: 'text.delta', text: 'Done.' }
  const lint: TurnEvent = { type: 'check.started', name: 'lint', command: 'pnpm lint' }
  const blocksOf = (...more: TurnEvent[]) => transcript(events(said, ...more))
  const lineOf = (blocks: Block[]) => checksWaitLine(blocks, turnId)
  const activityOf = (blocks: Block[]) => {
    const block = blocks.at(-1)
    if (block?.type !== 'activity') throw new Error('An activity expected')
    return block
  }
  const waiting = blocksOf(waits('turn', 2))
  expect(activityLine(activityOf(waiting), nameOf)).toBe('Waits to check lint and test')
  expect(lineOf(waiting)).toBe('Waiting to check · 2 other tasks are being checked')
  expect(lastChecks(waiting).map(({ name, ok, waits }) => [name, ok, waits])).toEqual([
    ['lint', null, true],
    ['test', null, true],
  ])
  // What they wait for has changed: one line still, with the newest.
  const busy = blocksOf(waits('turn', 2), waits('computer', 1))
  expect(busy).toHaveLength(2)
  expect(lineOf(busy)).toBe('Waiting to check · this computer is very busy')

  const runs = blocksOf(waits('turn', 2), lint)
  expect(lineOf(runs)).toBeNull()
  expect(doingLine(activityOf(runs), nameOf)).toBe('Checking lint')
  expect(lastChecks(runs)).toEqual([{ name: 'lint', command: 'pnpm lint', ok: null, output: '' }])

  // After a stop, a pause or the end of the engine nothing waits any more, and no empty line is left.
  for (const end of [
    { type: 'turn.stopped', by: 'user' },
    { type: 'turn.stopped', by: 'engine' },
    { type: 'turn.paused', by: 'user', kept: 0 },
  ] satisfies TurnEvent[]) {
    const blocks = blocksOf(waits('turn', 2), end)
    expect(blocks.map((block) => block.type)).toEqual(['text', 'note'])
    expect(lineOf(blocks)).toBeNull()
    expect(lastChecks(blocks)).toEqual([])
  }

  // What comes while they wait, like a message of the user or a note, does not make it look as if anything works.
  const added: TurnEvent = { type: 'message.added', id: crypto.randomUUID(), text: 'And the footer', attachments: [] }
  const notice: TurnEvent = { type: 'notice', text: 'A file changed.' }
  const written = blocksOf(waits('turn', 2), added, notice)
  expect(written.map((block) => block.type)).toEqual(['text', 'activity', 'user', 'note'])
  expect(lineOf(written)).toBe('Waiting to check · 2 other tasks are being checked')
  expect(lastChecks(written).map(({ name, waits }) => [name, waits])).toEqual([
    ['lint', true],
    ['test', true],
  ])
  const later = blocksOf(waits('turn', 2), added, waits('computer', 1))
  expect(lineOf(later)).toBe('Waiting to check · this computer is very busy')
  const goesOn = blocksOf(waits('turn', 2), added, lint)
  expect(goesOn.map((block) => block.type)).toEqual(['text', 'user', 'activity'])
  expect(lineOf(goesOn)).toBeNull()
  expect(lastChecks(goesOn).map(({ name, waits }) => [name, waits])).toEqual([['lint', undefined]])

  // The checks of a merge of the turn before may wait beside a turn, whose agent works.
  const next = crypto.randomUUID()
  const started: TurnEvent = { type: 'turn.started', accountId: work, model: 'opus', text: 'Go on' }
  const both = [...events(said, { type: 'turn.finished' }, waits('turn', 2)), ...events(started, waits('computer', 0))]
  const beside = transcript(both.map((event, n) => ({ ...event, seq: n + 1, ...(n > 2 ? { turnId: next } : {}) })))
  expect(lineOf(beside)).toBe('Waiting to check · 2 other tasks are being checked')
  expect(checksWaitLine(beside, next)).toBe('Waiting to check · this computer is very busy')
  expect(checksWaitLine(beside.slice(0, -1), next)).toBeNull()
})

test('the line of an activity says what is still going on, and what failed', () => {
  const [running] = transcript(
    events(
      { type: 'check.started', name: 'build', command: 'npm run build' },
      { type: 'check.finished', name: 'build', ok: false, seconds: 9, output: 'Type error' },
      { type: 'check.started', name: 'test', command: 'npm test' },
      { type: 'review.started', accountId: crypto.randomUUID(), model: 'opus' },
    ),
  )
  if (running?.type !== 'activity') throw new Error('An activity expected')
  expect(activityLine(running, nameOf)).toBe(
    'Checking build and test, then An account that was removed reviews the changes',
  )
  expect(running.checks[0]).toMatchObject({ ok: false, output: 'Type error' })
  expect(doingLine(running, nameOf)).toBe('Checking test')
  const [editing] = transcript(
    events(
      { type: 'tool.started', id: 'r', kind: 'read', title: 'order-summary.tsx' },
      { type: 'tool.finished', id: 'r', ok: true },
      { type: 'tool.started', id: 'e', kind: 'edit', title: 'order-summary.tsx\nmore' },
    ),
  )
  if (editing?.type !== 'activity') throw new Error('An activity expected')
  expect(doingLine(editing, nameOf)).toBe('Editing order-summary.tsx')
  expect(list(['a'])).toBe('a')
  expect(list(['a', 'b', 'c'])).toBe('a, b and c')
})

test('a check that lacked a service is not told as failed, and no more once it ran again', () => {
  const needs = 'shop-postgres on port 55432, where nobody answers, and Docker is closed'
  const run = (name: string, ok: boolean, more: { needs?: string } = {}): TurnEvent[] => [
    { type: 'check.started', name, command: `npm run ${name}` },
    { type: 'check.finished', name, ok, seconds: 9, output: ok ? '' : 'connect ECONNREFUSED', ...more },
  ]
  const activity = (...list: TurnEvent[]) => {
    const [block] = transcript(events(...list))
    if (block?.type !== 'activity') throw new Error('An activity expected')
    return { line: activityLine(block, nameOf), look: checksLook(block), checks: block.checks }
  }
  const lacks = activity(...run('lint', true), ...run('test', false, { needs }))
  expect(lacks).toMatchObject({ line: 'Test lacks a service', look: 'lacks' })
  expect(lacks.checks[1]).toMatchObject({ ok: false, needs, output: 'connect ECONNREFUSED' })
  const both = activity(...run('lint', false), ...run('test', false, { needs }), ...run('e2e', false, { needs }))
  expect(both).toMatchObject({ line: 'Lint fails, and test and e2e lack a service', look: 'fails' })
  // Vecdo brought it up and ran the check once more: only that counts, and the panel shows only that.
  const again = [...run('lint', true), ...run('test', false, { needs }), ...run('test', true)]
  expect(activity(...again)).toMatchObject({ line: 'Lint and test pass', look: null })
  expect(lastChecks(transcript(events(...again))).map(({ name, ok }) => [name, ok])).toEqual([
    ['lint', true],
    ['test', true],
  ])
  const fails = activity(...run('test', false, { needs }), ...run('test', false))
  expect(fails).toMatchObject({ line: 'Test fails', look: 'fails' })
  // One that failed beside it, because it had not reached something here either, is told of right after that: it lacks the
  // same, as far as Vecdo can tell. It did not run for that, and what it printed stays.
  const same = 'what the check test lacks, as far as Vecdo can tell'
  const beside: TurnEvent = { type: 'check.finished', name: 'e2e', ok: false, seconds: 0, output: '', needs: same }
  const [first, then] = [
    [...run('e2e', false), ...run('test', false, { needs }), beside],
    [...run('e2e', true), ...run('test', true)],
  ]
  const told = activity(...first)
  expect(told).toMatchObject({ line: 'E2e and test lack a service', look: 'lacks' })
  expect(told.checks.map((check) => [check.name, check.needs, check.output])).toEqual([
    ['e2e', same, 'connect ECONNREFUSED'],
    ['test', needs, 'connect ECONNREFUSED'],
  ])
  expect(activity(...first, ...then)).toMatchObject({ line: 'E2e and test pass', look: null })
  const panel = (...list: TurnEvent[]) => lastChecks(transcript(events(...list))).map(({ name, ok }) => `${name} ${ok}`)
  expect(panel(...first, ...then)).toEqual(['e2e true', 'test true'])
  const started: TurnEvent = { type: 'notice', text: 'Vecdo started shop-postgres of this project.' }
  expect(panel(...run('lint', true), ...first, started, ...then)).toEqual(['lint true', 'e2e true', 'test true'])
  // Between these the agent worked, so what failed before that stands there too, but for what lacked a service.
  const fixes: TurnEvent = { type: 'tool.started', id: 'e', kind: 'edit', title: 'cart.ts' }
  const [untidy, tidy] = [run('lint', false), run('lint', true)]
  expect(panel(...untidy, ...first, started, fixes, ...tidy, ...then)).toEqual([
    ...['lint false', 'lint true', 'e2e true', 'test true'],
  ])
  // A run stays one, where it began, whatever Vecdo said since.
  const [begins, ends] = run('e2e', false) as [TurnEvent, TurnEvent]
  const blocks = transcript(events(begins, started, ends, started, beside))
  expect(blocks.map(({ type }) => type)).toEqual(['activity', 'note', 'note'])
  expect(lastChecks(blocks)).toMatchObject([{ name: 'e2e', ok: false, needs: same, output: 'connect ECONNREFUSED' }])
})

test('stops, failures and undoing are notes, and a finished turn says how long it worked', () => {
  const blocks = transcript(
    events(
      { type: 'turn.started', accountId: work, model: 'opus', text: 'Go' },
      { type: 'notice', text: 'It is always allowed in this project, so nobody was asked: git push' },
      { type: 'turn.failed', reason: 'limit', message: 'Claude Work reached its limit.' },
      { type: 'turn.stopped', by: 'engine' },
      { type: 'turn.undone' },
    ),
  )
  expect(blocks.flatMap((block) => (block.type === 'note' ? [block.note.kind] : []))).toEqual([
    'notice',
    'failed',
    'stopped',
    'undone',
  ])
  const finished = transcript(
    events({ type: 'turn.started', accountId: work, model: 'opus', text: 'Go' }, { type: 'turn.finished' }),
  )
  expect(finished.at(-1)).toEqual({ type: 'worked', key: '2', ms: 1_000 }) // the events are a second apart
})

test('the end of a turn says how it ended, with what became of the review, and how long it worked', () => {
  const start: TurnEvent = { type: 'turn.started', accountId: work, model: 'opus', text: 'Go' }
  const review = (ok: boolean): TurnEvent[] => [
    { type: 'review.started', accountId: reviewer, model: 'opus' },
    { type: 'review.finished', ok, findings: ok ? '' : '- check_keys.py exits with 0\n- the README says otherwise' },
  ]
  const end = (list: TurnEvent[]) => transcript(events(...list)).at(-1)
  // Without a review of the fixes nobody knows whether they are fixed: a later review sees only what came after.
  expect(end([start, ...review(false), ...review(true), { type: 'turn.finished' }])).toMatchObject({ review: 'found' })
  expect(end([start, ...review(false), { type: 'turn.finished' }])).toMatchObject({ review: 'found' })
  expect(end([start, ...review(true), { type: 'turn.finished' }])).not.toHaveProperty('review')
  expect(end([start, { type: 'turn.stopped', by: 'user' }])).toMatchObject({ note: { kind: 'stopped', ms: 1_000 } })
  // What an agent stopped the user did not stop.
  const stopped = (by: { byTask?: boolean; byBot?: boolean }) => {
    const block = end([start, { type: 'turn.stopped', by: 'user', ...by }])
    return block?.type === 'note' && block.note.kind === 'stopped' && stoppedBy(block.note)
  }
  expect([stopped({}), stopped({ byTask: true }), stopped({ byTask: true, byBot: true })]).toEqual([
    'Stopped by you',
    'Stopped by the agent of another task',
    'Stopped by Vecdo Bot',
  ])
  const blocks = transcript(events(start, ...review(false)))
  const activity = blocks.find((block) => block.type === 'activity')
  expect(activity && activityLine(activity as Extract<Block, { type: 'activity' }>, () => 'Saya')).toBe(
    'Saya reviewed the changes and found 2 problems',
  )
  expect(problemsIn('The tests fail.')).toBe(1)
})

test('reviews of fixes say whether the problems are fixed, and the end of the turn says how many are left', () => {
  const start: TurnEvent = { type: 'turn.started', accountId: work, model: 'opus', text: 'Go' }
  const found = '- check_keys.py exits with 0\n- the README says otherwise'
  const review = (ok: boolean, fixes = false, findings = found): TurnEvent[] => [
    { type: 'review.started', accountId: reviewer, model: 'opus', ...(fixes ? { fixes: true } : {}) },
    { type: 'review.finished', ok, findings: ok ? '' : findings },
  ]
  const end = (list: TurnEvent[]) => transcript(events(...list, { type: 'turn.finished' })).at(-1)
  // Fixed, once or after the second fix.
  expect(end([start, ...review(false), ...review(true, true)])).toEqual({
    ...{ type: 'worked', key: '6', ms: 5_000 },
    review: 'fixed',
  })
  expect(end([start, ...review(false), ...review(false, true), ...review(true, true)])).toMatchObject({
    review: 'fixed',
  })
  // Left after two fixes: what the last review found.
  const still = '- the README says otherwise'
  expect(end([start, ...review(false), ...review(false, true), ...review(false, true, still)])).toMatchObject({
    review: 'open',
    left: still,
  })
  // A review of fixes in words.
  const lineOf = (list: TurnEvent[]) => {
    const activity = transcript(events(...list)).findLast((block) => block.type === 'activity')
    return activity && activityLine(activity as Extract<Block, { type: 'activity' }>, () => 'Saya')
  }
  expect(lineOf([start, ...review(false), ...review(true, true)])).toBe('Saya checked the fixes, all fixed')
  expect(lineOf([start, ...review(false), ...review(false, true, still)])).toBe(
    'Saya checked the fixes and found 1 problem left',
  )
  // While it runs.
  const running = transcript(events(start, ...review(false), review(true, true)[0] as TurnEvent)).findLast(
    (block) => block.type === 'activity',
  )
  expect(doingLine(running as Extract<Block, { type: 'activity' }>, () => 'Saya')).toBe('Saya checks the fixes')
  // A first review that found nothing says nothing more.
  expect(end([start, ...review(true)])).toEqual({ type: 'worked', key: '4', ms: 3_000 })
  // Nobody looked at the fixes again: a review of them that was skipped, or an older chat without one.
  const skipped = review(true, true)[0] as TurnEvent
  expect(end([start, ...review(false), skipped])).toMatchObject({ review: 'found' })
  expect(end([start, ...review(false)])).toMatchObject({ review: 'found' })
  expect(end([start, ...review(false), ...review(false, true), skipped])).toMatchObject({ review: 'found' })
  // What the user wrote meanwhile is reviewed alone: a review of it that finds nothing fixes nothing left before.
  const left = [start, ...review(false), ...review(false, true), ...review(false, true, still)]
  expect(end([...left, ...review(true)])).toMatchObject({ review: 'open', left: still })
  expect(end([start, ...review(false), ...review(true, true), ...review(true)])).toMatchObject({ review: 'fixed' })
  expect(end([start, ...review(false), ...review(true, true), ...review(false)])).toMatchObject({ review: 'found' })
  // A new turn starts again.
  expect(end([...left, { type: 'turn.finished' }, start, ...review(true)])).toEqual({
    ...{ type: 'worked', key: expect.any(String) },
    ms: expect.any(Number),
  })
})

test('a review that gave no answer, like at a limit or when it was stopped, did not finish once the turn has ended', () => {
  const start: TurnEvent = { type: 'turn.started', accountId: work, model: 'opus', text: 'Go' }
  const started = (fixes = false): TurnEvent => ({
    ...{ type: 'review.started', accountId: reviewer, model: 'opus' },
    ...(fixes ? { fixes: true } : {}),
  })
  const problems: TurnEvent = { type: 'review.finished', ok: false, findings: '- check_keys.py exits with 0' }
  const skipped = (fixes = false): TurnEvent => ({
    type: 'notice',
    text: `The review${fixes ? ' of the fixes' : ''} was skipped: You have hit your limit`,
  })
  const last = (list: TurnEvent[]) =>
    transcript(events(...list)).findLast((block) => block.type === 'activity') as Extract<Block, { type: 'activity' }>
  const line = (list: TurnEvent[]) => activityLine(last(list), () => 'Saya')
  // The review of the fixes, at the limit of its reviewer: the turn has ended, and it runs no more.
  const fixes = [start, started(), problems, started(true), skipped(true), { type: 'turn.finished' } as TurnEvent]
  expect(last(fixes).review).toMatchObject({ ok: null, fixes: true, unfinished: true })
  expect(line(fixes)).toBe('Saya did not finish checking the fixes')
  expect(doingLine(last(fixes), () => 'Saya')).toBe('Saya did not finish checking the fixes')
  expect(transcript(events(...fixes)).at(-1)).toMatchObject({ type: 'worked', review: 'found' })
  // The review of the work, where the user allowed no more money: nobody has reviewed the change.
  const unreviewed = [start, started(), skipped(), { type: 'turn.finished' } as TurnEvent]
  expect(line(unreviewed)).toBe('Saya did not finish the review')
  expect(transcript(events(...unreviewed)).at(-1)).toMatchObject({ type: 'worked', review: 'skipped' })
  // Stopped, or cut off by a failure.
  expect(line([start, started(), problems, started(true), { type: 'turn.stopped', by: 'user' }])).toBe(
    'Saya did not finish checking the fixes',
  )
  expect(line([start, started(), { type: 'turn.failed', reason: 'other', message: 'Vecdo could not finish' }])).toBe(
    'Saya did not finish the review',
  )
  // While the turn runs, it still runs.
  const running = [start, started(), problems, started(true)]
  expect(last(running).review).not.toHaveProperty('unfinished')
  expect(line(running)).toBe('Saya checks the fixes')
  // A review that answered is done, also when the turn ends after it.
  const done = [start, started(), { type: 'review.finished', ok: true, findings: '' }, { type: 'turn.finished' }]
  expect(last(done as TurnEvent[]).review).not.toHaveProperty('unfinished')
  // Problems that were too many to show to it are left, which its line says.
  const notShown: TurnEvent[] = [
    ...[start, started(), problems, started(true)],
    { type: 'review.finished', ok: true, findings: '', unseen: '- a.ts:1 is wrong\n- b.ts:2 is wrong' },
    { type: 'turn.finished' },
  ]
  expect(last(notShown).review).toMatchObject({ ok: true, unseen: '- a.ts:1 is wrong\n- b.ts:2 is wrong' })
  expect(line(notShown)).toBe('Saya checked the fixes, all fixed, and 2 problems could not be shown to it')
  expect(transcript(events(...notShown)).at(-1)).toMatchObject({
    review: 'open',
    left: '- a.ts:1 is wrong\n- b.ts:2 is wrong',
  })
  // A question about money between: the review answers where it started, and nothing is left running.
  const money: TurnEvent[] = [
    ...[start, started(), problems],
    { type: 'notice', text: 'The agent works on what the review found.' },
    started(true),
    {
      type: 'decision.asked',
      decisionId: 'd1',
      title: 'This task has spent the $1 allowed with the API key "Key". Spend up to $5 more?',
    },
    { type: 'decision.answered', decisionId: 'd1', answer: '1' },
    { type: 'review.finished', ok: true, findings: '' },
    { type: 'turn.finished' },
  ]
  const blocks = transcript(events(...money))
  expect(blocks.map(({ type }) => type)).toEqual(['user', 'activity', 'note', 'activity', 'answer', 'worked'])
  const reviews = blocks.flatMap((block) => (block.type === 'activity' && block.review ? [block.review] : []))
  expect(reviews).toEqual([
    { accountId: reviewer, ok: false, findings: '- check_keys.py exits with 0' },
    { accountId: reviewer, ok: true, findings: '', fixes: true },
  ])
  expect(blocks.at(-1)).toMatchObject({ review: 'fixed' })
  // A review of what the user wrote meanwhile starts after one that gave no answer, which answers no more.
  const meanwhile = transcript(events(start, started(), skipped(), started(), problems, { type: 'turn.finished' }))
  expect(meanwhile.flatMap((block) => (block.type === 'activity' && block.review ? [block.review] : []))).toEqual([
    { accountId: reviewer, ok: null, findings: '', unfinished: true },
    { accountId: reviewer, ok: false, findings: '- check_keys.py exits with 0' },
  ])
})

test('the review of a merge that runs after the turn did not finish when the merge goes on without its answer', () => {
  const runId = crypto.randomUUID()
  const merge = (state: 'running' | 'failed' | 'ok', how: 'checking' | 'left' = 'checking') => ({
    ...{ number: 12, title: 'Login API', url: 'https://github.com/me/shop/pull/12', head: 'login-api', base: 'main' },
    ...{ sha: 'a1b2c3d', state: how, why: null, method: null, at: null },
    steps: [{ kind: 'review' as const, state, text: state === 'failed' ? 'could not run' : 'Saya reviews' }],
  })
  const before: TurnEvent[] = [
    { type: 'turn.started', accountId: work, model: 'opus', text: 'Build the login API' },
    { type: 'turn.finished' },
    { type: 'merge', runId, merge: merge('running') },
    { type: 'review.started', accountId: reviewer, model: 'opus', merge: true },
  ]
  const review = (list: TurnEvent[]) =>
    (transcript(events(...list)).findLast((block) => block.type === 'activity') as Extract<Block, { type: 'activity' }>)
      .review
  expect(review(before)).toMatchObject({ ok: null })
  expect(review(before)).not.toHaveProperty('unfinished')
  expect(review([...before, { type: 'merge', runId, merge: merge('failed') }])).toMatchObject({ unfinished: true })
  // Stopped: the merge ends, and its review step is left as it was.
  expect(review([...before, { type: 'merge', runId, merge: merge('running', 'left') }])).toMatchObject({
    unfinished: true,
  })
  // Its answer came: it finished.
  const answered: TurnEvent[] = [
    ...before,
    { type: 'review.finished', ok: true, findings: '', merge: true },
    { type: 'merge', runId, merge: merge('ok') },
  ]
  expect(review(answered)).toEqual({ accountId: reviewer, ok: true, findings: '' })
  // A new turn of the chat begins, and ends: the merge goes on beside it, and so does its review, which answers where it
  // started, also while the turn reviews its own work.
  const activities = (list: TurnEvent[]) =>
    transcript(events(...list)).filter(
      (block): block is Extract<Block, { type: 'activity' }> => block.type === 'activity',
    )
  const beside: TurnEvent[] = [
    ...before,
    { type: 'turn.started', accountId: work, model: 'opus', text: 'Go on' },
    { type: 'review.started', accountId: work, model: 'opus' },
  ]
  expect(activities([...beside, { type: 'turn.finished' }]).map(({ review }) => review)).toEqual([
    { accountId: reviewer, ok: null, findings: '' },
    { accountId: work, ok: null, findings: '', unfinished: true },
  ])
  const both: TurnEvent[] = [
    ...beside,
    { type: 'review.finished', ok: false, findings: '- login.ts:1 lets everyone in' },
    { type: 'review.finished', ok: true, findings: '', merge: true },
    { type: 'turn.finished' },
  ]
  expect(activities(both).map(({ review }) => review)).toEqual([
    { accountId: reviewer, ok: true, findings: '' },
    { accountId: work, ok: false, findings: '- login.ts:1 lets everyone in' },
  ])
})

test('how long a turn worked leaves out the time it waited for the user, and the time the engine was not running', () => {
  const decisionId = crypto.randomUUID()
  const minutes = (list: [number, TurnEvent][]): ChatEvent[] =>
    list.map(([at, event], index) => ({ chatId, seq: index + 1, turnId, at: at * 60_000, event }))
  const start: TurnEvent = { type: 'turn.started', accountId: work, model: 'opus', text: 'Clean up the database' }
  // Asked after 11 minutes, answered the next morning, done 4 minutes later.
  const waited = transcript(
    minutes([
      [0, start],
      [11, { type: 'decision.asked', decisionId, title: 'Delete database data?' }],
      [8 * 60, { type: 'decision.answered', decisionId, answer: PERMISSION.once }],
      [8 * 60 + 4, { type: 'turn.finished' }],
    ]),
  )
  expect(waited.at(-1)).toEqual({ type: 'worked', key: '4', ms: 15 * 60_000 })
  // The engine says that it cut a turn off only when it starts again.
  const cut = transcript(
    minutes([
      [0, start],
      [7, { type: 'tool.started', id: 't1', kind: 'command', title: 'pnpm test' }],
      [9 * 60, { type: 'turn.stopped', by: 'engine' }],
    ]),
  )
  expect(cut.at(-1)).toMatchObject({ note: { kind: 'stopped', by: 'engine', ms: 7 * 60_000 } })
})

test('the chat knows what the agent runs in the background while the turn runs, and whether it waits for it', () => {
  const start: TurnEvent = { type: 'turn.started', accountId: work, model: 'opus', text: 'Render it' }
  const job = { id: 'b1', title: 'Render the final frames', since: 5 }
  expect(jobsOf(events(start, { type: 'jobs', jobs: [job], waiting: false }))).toEqual({ jobs: [job], waiting: false })
  expect(jobsOf(events(start, { type: 'jobs', jobs: [job], waiting: true }))).toEqual({ jobs: [job], waiting: true })
  expect(jobsOf(events(start, { type: 'jobs', jobs: [], waiting: false }))).toBeNull()
  expect(
    jobsOf(events(start, { type: 'jobs', jobs: [job], waiting: true }, { type: 'turn.stopped', by: 'user' })),
  ).toBeNull()
})

test('a message written while the agent works shows where it was sent, and whether the agent has taken it in', () => {
  const [read, unread] = [crypto.randomUUID(), crypto.randomUUID()]
  const added = (list: TurnEvent[]) =>
    transcript(events(...list)).flatMap((block) => (block.type === 'user' ? [[block.text, block.added?.state]] : []))
  const start: TurnEvent = { type: 'turn.started', accountId: work, model: 'opus', text: 'Go' }
  const working: TurnEvent[] = [
    start,
    { type: 'tool.started', id: 't1', kind: 'command', title: 'pnpm build' },
    { type: 'message.added', id: read, text: 'Use pnpm' },
    { type: 'tool.finished', id: 't1', ok: true },
    { type: 'message.read', id: read },
    { type: 'message.added', id: unread, text: 'And the docs' },
  ]
  expect(added(working)).toEqual([
    ['Go', undefined],
    ['Use pnpm', 'read'],
    ['And the docs', 'waiting'],
  ])
  // A stop before the agent took it in: it goes with the next message.
  expect(added([...working, { type: 'turn.stopped', by: 'user' }]).at(-1)).toEqual(['And the docs', 'unread'])
  // It stands where it was sent, and a step that ends after it stays with the others before it.
  const blocks = transcript(events(...working))
  expect(blocks.map(({ type }) => type)).toEqual(['user', 'activity', 'user', 'user'])
  expect(blocks[1]?.type === 'activity' && blocks[1].tools[0]?.ok).toBe(true)
})

test('a message that the Decider wrote in the place of the user says so', () => {
  const blocks = transcript(
    events(
      { type: 'turn.started', accountId: work, model: 'opus', text: 'Build it' },
      { type: 'turn.finished' },
      { type: 'turn.started', accountId: work, model: 'opus', text: '1. Merge: yes.', byDecider: true },
    ),
  )
  const messages = blocks.flatMap((block) => (block.type === 'user' ? [[block.text, block.byDecider ?? false]] : []))
  expect(messages).toEqual([
    ['Build it', false],
    ['1. Merge: yes.', true],
  ])
})

test('the clock of a turn counts to a tenth of a second, and commands show without the folder of the task', () => {
  expect([elapsed(0), elapsed(20_049), elapsed(800_050), elapsed(3_735_384)]).toEqual([
    '0.0s',
    '20.0s',
    '13m, 20.0s',
    '1h, 2m, 15.3s',
  ])
  expect([workedFor(400), workedFor(45_000), workedFor(192_400), workedFor(3_720_000)]).toEqual([
    '1s',
    '45s',
    '3m 12s',
    '1h 2m',
  ])
  const folder = '/Users/me/vecdo/workspaces/shop/fix-login'
  expect(withoutFolder(`cd ${folder}; git push -u origin feat/x 2>&1 | tail -3`, folder)).toBe(
    'git push -u origin feat/x 2>&1 | tail -3',
  )
  expect(withoutFolder(`cd "${folder}" && cat ${folder}/apps/web/package.json`, folder)).toBe(
    'cat apps/web/package.json',
  )
  expect(withoutFolder(`ls ${folder}`, folder)).toBe('ls .')
  expect(withoutFolder('git status', null)).toBe('git status')
})

const decision = (category: Decision['category'], options: string[]): Decision => ({
  ...{ id: crypto.randomUUID(), chatId, turnId, accountId: work, category, title: 'Push to the server?' },
  ...{ detail: 'git push', about: null, options: options.map((label) => ({ label, description: null })) },
  multiple: false,
  ...{ status: 'waiting', answer: null, createdAt: 0, answeredAt: null, byVecdo: false },
  ...{ byDecider: false, deciding: false, trash: null, also: [], consequence: null },
})

test('a decision looks like the kind of the design that fits what it offers', () => {
  const all = Object.values(PERMISSION)
  expect(lookOf(decision('push', all))).toBe('scoped')
  expect(lookOf(decision('tool', all))).toBe('scoped')
  // Data is asked every time, so it never offers more than once, also when the engine offers the whole task.
  expect(
    lookOf(
      decision(
        'data',
        all.filter((label) => label !== PERMISSION.always),
      ),
    ),
  ).toBe('once')
  // But a script that Vecdo only cannot read first may go for the whole task, and the engine says what that allows.
  const unread = decision('data', [PERMISSION.once, PERMISSION.forTask, PERMISSION.no])
  const options = unread.options.map((option) =>
    option.label === PERMISSION.forTask ? { ...option, description: 'Also whatever else it cannot read.' } : option,
  )
  expect(lookOf({ ...unread, options })).toBe('scoped')
  expect(lookOf(decision('question', ['Red', 'Blue']))).toBe('question')
  expect(lookOf(decision('spend', ['Spend up to $5', "Don't spend"]))).toBe('spend')
  // A sign-in in the browser has its own buttons, the first one to sign in.
  expect(lookOf(decision('signIn', ['Sign in to Figma', 'Go on without Figma']))).toBe('signIn')
})

test('"Always in this project" comes first when the engine suggests it, and says what it allows', () => {
  const asked = decision('push', Object.values(PERMISSION))
  expect(startingScope(asked)).toBe(PERMISSION.once)
  const always = { label: PERMISSION.always, description: 'Also later in this project: gh pr merge' }
  const suggested = {
    ...asked,
    options: asked.options.map((option) =>
      option.label === PERMISSION.always ? { ...always, recommended: true } : option,
    ),
  }
  expect(startingScope(suggested)).toBe(PERMISSION.always)
  expect(scopeNote(suggested, PERMISSION.always)).toBe('Also later in this project: gh pr merge')
  expect(scopeNote(suggested, PERMISSION.once)).toBeNull()
  // One click allows everything else in the task too, next to Don't allow.
  expect(otherAnswers(asked).map(({ label }) => label)).toEqual([PERMISSION.everything])
  const tool = decision('tool', [PERMISSION.once, PERMISSION.forTask, PERMISSION.always, 'Trust notes', PERMISSION.no])
  expect(otherAnswers(tool).map(({ label }) => label)).toEqual(['Trust notes'])
})

test('a long command of a permission starts with its first lines, without the folder of the task', () => {
  const folder = '/Users/me/vecdo/workspaces/shop/task'
  const body = Array.from({ length: 40 }, (_, n) => `line ${n + 1}`).join('\n')
  const long = commandOf(
    `cd ${folder}; cat > /tmp/pr.md <<'EOF'\n${body}\nEOF\ngh pr create --body-file /tmp/pr.md`,
    folder,
  )
  expect(long).toMatchObject({ lines: 43, cut: true })
  expect(long.text.startsWith("cat > /tmp/pr.md <<'EOF'")).toBe(true)
  expect(long.start).toBe("cat > /tmp/pr.md <<'EOF'\nline 1\nline 2\nline 3\nline 4\nline 5…")
  expect(commandOf(`cd ${folder} && git push`, folder)).toEqual({
    text: 'git push',
    lines: 1,
    start: 'git push…',
    cut: false,
  })
})

test('a code block of an agent gets Run when it is a command for the shell', () => {
  const block = (language: string, text: string) => ({ kind: 'code' as const, language, text })
  expect(commandIn(block('', 'cd /Users/me/shop\ngit checkout main'))).toBe('cd /Users/me/shop\ngit checkout main')
  expect(commandIn(block('bash', 'whatever --it says'))).toBe('whatever --it says')
  expect(commandIn(block('console', '$ pnpm test\n> vitest run\n$ pnpm build'))).toBe('pnpm test\npnpm build')
  expect(commandIn(block('', 'const a = 1'))).toBeNull() // code, not a command
  expect(commandIn(block('ts', 'git status'))).toBeNull() // it says it is TypeScript
  expect(commandIn(block('', ''))).toBeNull()
})

test('tabs: an opened task is added once, as many as the user likes, and closing shows the next one', () => {
  const ids = Array.from({ length: 20 }, (_, index) => `task-${index}`)
  let tabs: string[] = []
  for (const id of ids) tabs = withTab(tabs, id)
  // None closes by itself: the tabs scroll sideways, like in a browser.
  expect(tabs).toEqual(ids)
  expect(withTab(tabs, 'task-3')).toBe(tabs)
  expect(withoutTab(['a', 'b', 'c'], 'b')).toEqual({ tabs: ['a', 'c'], next: 'c' })
  expect(withoutTab(['a', 'b', 'c'], 'c')).toEqual({ tabs: ['a', 'b'], next: 'b' })
  expect(withoutTab(['a'], 'a')).toEqual({ tabs: [], next: null })
})

test('a tab shows Pixel V while its agent works, a dot for what the user has not seen yet, and else what is open in it', () => {
  const colour = 'var(--agent-claude)'
  const mark = (chat: Stood, readSeq: number | undefined, seen = false) =>
    tabMark({ ...chat, lastSeq: 9, readSeq }, colour, seen)
  // Pixel V in the colour of its agent while it works, also when it is shown.
  const works = { is: 'works', colour, news: 'working' }
  expect(mark(stood('running'), 2)).toEqual(works)
  expect(mark(stood('running'), 9, true)).toEqual(works)
  // Something new: a blue dot.
  const fresh = { is: 'fresh', colour, news: 'answer' }
  expect(mark(stood('finished'), 4)).toEqual(fresh)
  expect(mark(stood('failed'), 4)).toEqual(fresh)
  // What needs the user is amber until it is done: that they have seen it answers nothing.
  const needs = { is: 'needs', colour, news: 'question' }
  expect([mark(stood('waiting'), 4), mark(stood('waiting'), 9), mark(stood('waiting'), 9, true)]).toEqual([
    ...[needs, needs, needs],
  ])
  const asks = stood('finished', { state: asking('Which green?') })
  expect([mark(asks, 4), mark(asks, 9)]).toEqual([
    { is: 'asks', colour, news: 'question' },
    { is: 'asks', colour, news: 'question' },
  ])
  // Seen, and nothing is open in it: no mark, also while it is shown in front before the engine has kept that.
  expect(mark(stood('finished'), 9)).toBeNull()
  expect(mark(stood('finished'), 4, true)).toBeNull()
  expect(mark(stood('stopped'), 9)).toBeNull()
  expect(tabMark({ ...stood('new'), lastSeq: 0, readSeq: 0 }, colour, false)).toBeNull()
  // Seen, and something is: that. Closing such a tab loses sight of no news.
  expect(mark(stood('failed'), 9)).toEqual({ is: 'problem', colour, news: null })
  const watched = stood('finished', { state: stands('watches', { waitsFor: 'checks', what: 'Checks run on #12' }) })
  expect(mark(watched, 9)).toEqual({ is: 'watches', colour, news: null })
  expect(mark(watched, 4)).toEqual(fresh)
  // An engine that does not keep what was seen: no dots.
  expect(mark(stood('finished'), undefined)).toBeNull()
})

test('a new conversation opens in a tab right after the one shown, and its task takes that place when it is sent', () => {
  expect(withTab(['a', 'b', 'c'], 'new:1', 'a')).toEqual(['a', 'new:1', 'b', 'c'])
  expect(withTab(['a', 'b', 'c'], 'new:1', 'c')).toEqual(['a', 'b', 'c', 'new:1'])
  expect(withTab(['a', 'b'], 'new:1', 'gone')).toEqual(['a', 'b', 'new:1']) // at the end without the one shown
  // Many tabs: they all stay.
  const six = ['a', 'b', 'c', 'd', 'e', 'f']
  expect(withTab(six, 'new:1', 'c')).toEqual(['a', 'b', 'c', 'new:1', 'd', 'e', 'f'])
  // Sent: the task stands where its tab was. A task that is open already keeps its own place.
  expect(sentTab(['a', 'new:1', 'b'], 'new:1', 'task')).toEqual(['a', 'task', 'b'])
  expect(sentTab(['a', 'new:1', 'task'], 'new:1', 'task')).toEqual(['a', 'task'])
  expect(isDraft('new:1')).toBe(true)
  expect(isDraft(crypto.randomUUID())).toBe(false)
})

test('the tabs above a chat are those of its project, new conversations among them, in their order', () => {
  const task = (id: string, projectId: string) => ({ workspace: { id, projectId } }) as Task
  const tasks = [task('a', 'shop'), task('b', 'blog'), task('c', 'shop')]
  const drafts = [
    { id: 'new:1', projectId: 'shop' },
    { id: 'new:2', projectId: 'blog' },
  ]
  const tabs = ['a', 'new:2', 'b', 'new:1', 'c', 'gone']
  expect(projectTabs(tabs, 'shop', tasks, drafts)).toEqual(['a', 'new:1', 'c'])
  expect(projectTabs(tabs, 'blog', tasks, drafts)).toEqual(['new:2', 'b'])
})

test('a message says when it was sent', () => {
  const now = new Date(2026, 11, 6, 13, 20).getTime()
  expect(sentAt(now - 10_000, now)).toBe('Just now')
  expect(sentAt(new Date(2026, 11, 6, 9, 5).getTime(), now)).toBe('9:05 am')
  expect(sentAt(new Date(2026, 11, 5, 21, 30).getTime(), now)).toBe('Dec 5, 9:30 pm')
})

test('files of a message: pictures get a preview, and each says how large it is', async () => {
  const picture = new File([new Uint8Array([137, 80, 78, 71])], 'shot.png', { type: 'image/png' })
  const notes = new File(['hello'], 'notes.txt', { type: 'text/plain' })
  const drafts = [await draftOf(picture), await draftOf(notes)]
  expect(drafts.map(({ name, mediaType, size, data }) => [name, mediaType, size, data])).toEqual([
    ['shot.png', 'image/png', 4, 'iVBORw=='],
    ['notes.txt', 'text/plain', 5, 'aGVsbG8='],
  ])
  expect(drafts[0]?.preview).toBe('data:image/png;base64,iVBORw==')
  expect(drafts[1]?.preview).toBeNull()
  expect(uploadsOf(drafts)[0]).toEqual({
    id: drafts[0]?.id,
    name: 'shot.png',
    mediaType: 'image/png',
    data: 'iVBORw==',
  })
  expect(sizeOf(5)).toBe('5 B')
  expect(sizeOf(2048)).toBe('2 KB')
  expect(sizeOf(3 * 1024 * 1024)).toBe('3.0 MB')
  expect(sizeOf(1.25 * 1024 ** 3)).toBe('1.3 GB')

  // In the chat, the files stay with their message.
  const file = { id: crypto.randomUUID(), name: 'shot.png', mediaType: 'image/png', size: 4 }
  const [block] = transcript(
    events({ type: 'turn.started', accountId: work, model: 'opus', text: 'Look', attachments: [file] }),
  )
  expect(block).toMatchObject({ type: 'user', text: 'Look', attachments: [file] })
})

test('/mcp in the composer shows the MCP servers, instead of going to the agent', () => {
  expect([ownCommand('/mcp'), ownCommand('  /MCP '), ownCommand('/mcp figma')]).toEqual(['mcp', 'mcp', 'mcp'])
  expect([ownCommand('/mcpx'), ownCommand('Please look at /mcp'), ownCommand('')]).toEqual([null, null, null])
})

test('a chat that a limit stopped has one line that says for what it waits, until it goes on or does not', () => {
  const failed = { type: 'turn.failed', reason: 'limit', message: 'You have hit your limit' } as const
  const inChat = (...rest: TurnEvent[]) =>
    transcript(events({ type: 'turn.started', accountId: work, model: 'm1', text: 'Build it' }, failed, ...rest))
  const notes = (...rest: TurnEvent[]) =>
    inChat(...rest).flatMap((block) => (block.type === 'note' ? [block.note] : []))

  // The line that it failed becomes the one of the wait, which changes when the chat waits for something else.
  const line = { kind: 'waits', at: 2_000, said: 'You have hit your limit', ms: 1_000 }
  const until = Date.now() + 60_000
  const first = { type: 'turn.waits', accountId: work, until } as const
  expect(notes(first)).toEqual([{ ...line, accountId: work, until, over: false }])
  const second = { type: 'turn.waits', accountId: personal, until: null, waitsFor: 'signIn' } as const
  const { type: _, ...signIn } = second
  // Of another account that it waits for since, the line keeps which one it was that stopped it.
  expect(notes(first, second)).toEqual([{ ...line, ...signIn, reached: work, over: false }])

  // It stands where the chat said so last, and has a key of its own as long as the chat is open.
  const git = { type: 'notice', text: 'Put back in git' } as const
  expect(notes(first, git, second).map(({ kind }) => kind)).toEqual(['notice', 'waits'])
  const keyOf = (blocks: Block[]) => blocks.find((block) => block.type === 'note' && block.note.kind !== 'notice')?.key
  expect(keyOf(inChat(first, git, second))).toBe(keyOf(inChat()))

  // Once it has gone on, or somebody has ended that, it waits for nothing any more.
  const goesOn = { type: 'turn.started', accountId: work, model: 'm1', text: 'Go on', byVecdo: true } as const
  const over = inChat(first, goesOn)
  expect(over.flatMap((block) => (block.type === 'note' ? [block.note] : []))).toEqual([
    { ...line, accountId: work, until, over: true },
  ])
  expect(over.flatMap((block) => (block.type === 'user' ? [block.byVecdo ?? false] : []))).toEqual([false, true])
  expect(notes(first, { type: 'turn.paused', by: 'user', kept: 0 })).toMatchObject([{ kind: 'waits', over: true }, {}])

  // Where it does not go on by itself, it says how it stopped, and under it why, with what the user can do.
  const why = { type: 'notice', text: 'It waits for you', needsYou: true, stays: true } as const
  const stopped = { type: 'note', note: { kind: 'failed', reason: 'limit', message: 'You have hit your limit' } }
  const left = { type: 'left', text: 'It waits for you', open: true }
  expect(inChat(why)).toMatchObject([{ type: 'user' }, stopped, left])
  expect(inChat(first, why)).toMatchObject([{ type: 'user' }, stopped, left])
})

test('a wake-up of Vecdo about the tasks of a chat keeps the tasks it tells of, for its own line', () => {
  const woke = {
    tasks: [
      { kind: 'task.finished', workspaceId: work, chatId: work, name: 'One', detail: null },
      { kind: 'task.asks', workspaceId: work, chatId: work, name: 'Two', detail: 'Which runner? — Vitest · Jest' },
    ],
  }
  const blocks = transcript(
    events(
      { type: 'turn.started', accountId: work, model: 'm1', text: 'Split it' },
      { type: 'turn.finished' },
      { type: 'turn.started', accountId: work, model: 'm1', text: 'Vecdo woke you.', byVecdo: true, woke },
    ),
  )
  expect(blocks.flatMap((block) => (block.type === 'user' ? [block.woke ?? null] : []))).toEqual([null, woke])
})

test('a card says what every kind of permission can bring about, the first line of its command, and what to write', () => {
  for (const category of ['push', 'publish', 'deploy', 'data', 'history', 'secret', 'tool'] as const) {
    expect(CONSEQUENCES[category]).toMatch(/\.$/)
  }
  expect(firstLineOf('git commit -m "Price"\ngit push')).toBe('git commit -m "Price"')
  expect(firstLineOf('x'.repeat(200))).toHaveLength(120)
  expect(ownAnswerHint(decision('question', []))).toBe('Write your answer…')
  expect(ownAnswerHint(decision('question', ['Dark', 'Light']))).toBe('Add a note, or write your own answer…')
  expect(ownAnswerHint(decision('spend', []))).toBe('Or write another amount…')
  expect(ownAnswerHint(decision('push', [PERMISSION.once]))).toBe('Or tell it what to do instead…')
})

test('answers that follow each other are one card, without those of the Decider, and say what was recommended', () => {
  const answer = (key: string, words: string): Block => ({
    ...{ type: 'answer', key, decisionId: key, question: `Question ${key}?`, answer: words },
    at: new Date(2026, 11, 8, 19, 6 + Number(key)).getTime(),
  })
  const text: Block = { type: 'text', key: 't', text: 'Four questions.' }
  const shown = withAnswersTogether(
    [
      text,
      answer('1', 'Staff account (Recommended)'),
      answer('2', 'Inline'),
      answer('3', 'No'),
      text,
      answer('4', 'Yes'),
    ],
    (block) => block.key === '3',
  )
  expect(shown.map((block) => (block.type === 'answers' ? block.answers.map(({ key }) => key) : block.key))).toEqual([
    't',
    ['1', '2'],
    '3',
    't',
    '4',
  ])
  expect(answerWords('Staff account (Recommended)')).toEqual({ words: 'Staff account', recommended: true })
  expect(answerWords('No')).toEqual({ words: 'No', recommended: false })
  const at = (hour: number, minute: number) => new Date(2026, 11, 8, hour, minute).getTime()
  expect(timesOf(at(19, 6), at(19, 6))).toBe('7:06 pm')
  expect(timesOf(at(19, 6), at(19, 9))).toBe('7:06 – 7:09 pm')
  expect(timesOf(at(11, 58), at(12, 2))).toBe('11:58 am – 12:02 pm')
})

test('a merge of the Decider is one card where it began, which shows how it is now', () => {
  const runId = crypto.randomUUID()
  const merge = {
    ...{ number: 12, title: 'Login API', url: 'https://github.com/me/shop/pull/12', head: 'login-api', base: 'main' },
    ...{ sha: 'a1b2c3d', state: 'checking' as const, why: null, method: null, at: null },
    steps: [{ kind: 'checks' as const, state: 'running' as const, text: 'test runs' }],
  }
  const blocks = transcript(
    events(
      { type: 'turn.started', accountId: work, model: 'opus', text: 'Build the login API' },
      { type: 'text.delta', text: 'Merge PR #12 into main?' },
      { type: 'turn.finished' },
      { type: 'merge', runId, merge },
      { type: 'check.started', name: 'test', command: 'pnpm test' },
      { type: 'check.finished', name: 'test', ok: true, seconds: 3, output: '' },
      { type: 'merge', runId, merge: { ...merge, state: 'merged', method: 'merge', at: 9_000 } },
    ),
  )
  const cards = blocks.filter((block): block is Extract<Block, { type: 'merge' }> => block.type === 'merge')
  expect(cards).toHaveLength(1)
  expect(cards[0]).toMatchObject({ key: '4', runId, merge: { state: 'merged', method: 'merge' } })
  // Where it began: right after the end of the turn, before the checks it ran.
  expect(blocks.map(({ type }) => type)).toEqual(['user', 'text', 'worked', 'merge', 'activity'])
})

test('a merge that a task asked for goes on no more once its turn has ended, also when the engine ended first', () => {
  const merge = {
    ...{ number: 12, title: 'Login API', url: 'https://github.com/me/shop/pull/12', head: 'login-api', base: 'main' },
    ...{ sha: 'a1b2c3d', state: 'checking' as const, why: null, method: null, at: null, unasked: true as const },
    steps: [
      { kind: 'checks' as const, state: 'ok' as const, text: 'test passes' },
      { kind: 'github' as const, state: 'running' as const, text: '1 of 2 checks done' },
    ],
  }
  const cardsOf = (...more: TurnEvent[]) =>
    transcript(
      events(
        { type: 'turn.started', accountId: work, model: 'opus', text: 'Build the login API' },
        { type: 'merge', runId: 'first', merge: { ...merge, state: 'fixing', why: 'test fails.' } },
        { type: 'merge', runId: 'second', merge },
        ...more,
      ),
    ).flatMap((block) => (block.type === 'merge' ? [block.merge] : []))
  expect(cardsOf().map(({ state }) => state)).toEqual(['fixing', 'checking'])
  const [first, second] = cardsOf({ type: 'turn.stopped', by: 'engine' })
  expect(first).toMatchObject({ state: 'fixing', why: 'test fails.' })
  expect(second).toMatchObject({ state: 'left', why: 'Its turn ended before Vecdo had merged it.' })
  expect(second?.steps.map(({ state, text }) => [state, text])).toEqual([
    ['ok', 'test passes'],
    ['failed', 'did not end'],
  ])
  // Once GitHub was told to, nobody knows here what became of it.
  const told = [...merge.steps.slice(0, 1), { kind: 'merge' as const, state: 'running' as const }]
  const mergeOf = (text: string): TurnEvent => ({
    ...{ type: 'merge', runId: 'second' },
    merge: { ...merge, steps: told.map((step) => ({ text, ...step })) },
  })
  const whyOf = (text: string) => cardsOf(mergeOf(text), { type: 'turn.stopped', by: 'engine' }).at(-1)?.why
  expect(whyOf('merges into main')).toBe('Vecdo ended while GitHub merged it. Look there whether it is merged.')
  expect(whyOf('an independent check looks at it')).toBe('Its turn ended before Vecdo had merged it.')
  // What the engine says of it after that counts, like that it was merged in the same moment.
  const merged = { ...merge, state: 'merged' as const }
  const said = cardsOf({ type: 'turn.stopped', by: 'user' }, { type: 'merge', runId: 'second', merge: merged })
  expect(said.at(-1)?.state).toBe('merged')
})

test('what is left to the user shows open with all of it, and quiet once they wrote after it or answered', () => {
  const left: LeftToYou = {
    items: [
      {
        ...{
          what: 'Merge PR #12 into dev',
          why: 'merging is yours.',
          leaning: 'yes',
          reason: 'It is green.',
          sure: 90,
        },
        ...{ options: [{ label: 'yes', means: 'It is merged.', leaning: true }], point: 'Merge PR #12 into dev?' },
      },
    ],
    next: 'The task waits for your reply in the chat, and the agent goes on with it.',
    decisionId: null,
  }
  const question = crypto.randomUUID()
  const asked: LeftToYou = { ...left, decisionId: question }
  const lefts = (blocks: Block[]) => blocks.flatMap((block) => (block.type === 'left' ? [block] : []))
  const first = transcript(
    events(
      { type: 'turn.started', accountId: work, model: 'm1', text: 'Build it' },
      { type: 'text.delta', text: 'Done.' },
      { type: 'turn.finished' },
      { type: 'notice', text: leftText(left), left },
      { type: 'notice', text: 'The Decider went on 10 times in a row, so it waits for you now.', needsYou: true },
      { type: 'notice', text: 'Remembered one thing for this project:\n- It uses pnpm' },
    ),
  )
  // Everything for the user, and never as a note that folds; what only informs stays a note.
  expect(lefts(first).map(({ left: shown, open }) => [shown, open])).toEqual([
    [left, true],
    [null, true],
  ])
  expect(first.filter((block) => block.type === 'note')).toHaveLength(1)
  // Also what an older engine left to the user, in its words.
  const older = transcript(
    events(
      { type: 'turn.started', accountId: work, model: 'm1', text: 'Build it' },
      { type: 'turn.finished' },
      { type: 'notice', text: `${OLD_LEFT}- Merge PR #12 into dev: it would answer "yes", but merging is yours.` },
    ),
  )
  expect(lefts(older).map(({ left: shown, open }) => [shown, open])).toEqual([[null, true]])
  // The event's own object, so that the card is drawn again only when it changes.
  const notice = { type: 'notice', text: leftText(left), left } as const
  const twice = events({ type: 'turn.started', accountId: work, model: 'm1', text: 'Build it' }, notice)
  expect(lefts(transcript(twice))[0]?.left).toBe(lefts(transcript(twice))[0]?.left)

  const replied = transcript(
    events(
      { type: 'turn.started', accountId: work, model: 'm1', text: 'Build it' },
      { type: 'turn.finished' },
      { type: 'notice', text: leftText(left), left },
      { type: 'turn.started', accountId: work, model: 'm1', text: 'Merge PR #12 into dev? — yes' },
      { type: 'decision.asked', decisionId: question, title: 'Which runner?' },
      { type: 'notice', text: leftText(asked), left: asked },
    ),
  )
  expect(lefts(replied).map(({ open }) => open)).toEqual([false, true])
  const answered = transcript(
    events(
      { type: 'turn.started', accountId: work, model: 'm1', text: 'Build it' },
      { type: 'decision.asked', decisionId: question, title: 'Which runner?' },
      { type: 'notice', text: leftText(asked), left: asked },
      { type: 'decision.answered', decisionId: question, answer: 'Vitest' },
    ),
  )
  // Its question's answer, for the quiet line, and an id that is the same in every app.
  expect(lefts(answered).map(({ open, answered: answer, id }) => [open, answer, id])).toEqual([
    [false, 'Vitest', `${chatId}:3`],
  ])
})

test("the agent's own decisions show as a card under its answer, and give way to the Decider's", () => {
  const status = {
    done: ['Login page'],
    decide: { title: 'ဆုံးဖြတ်ပေးရန်', items: ['PR #1 ကို merge လုပ်မလား: https://github.com/someone/shop/pull/1'] },
  }
  const answer = `Done.\n\n\`\`\`vecdo-status\n${JSON.stringify(status)}\n\`\`\``
  const turn = (...more: TurnEvent[]): TurnEvent[] => [
    { type: 'turn.started', accountId: work, model: 'm1', text: 'Build it' },
    { type: 'text.delta', text: answer },
    { type: 'turn.finished' },
    ...more,
  ]
  const cards = (blocks: Block[]) => blocks.flatMap((block) => (block.type === 'left' ? [block] : []))
  const alone = transcript(events(...turn()))
  // The answer keeps its report without the points, which the card shows, open and optional.
  const id = cards(alone)[0]?.id
  expect(alone.find((block) => block.type === 'text')).toMatchObject({ card: { id, apart: true } })
  // Drawn again and again while an agent writes, the card is the same object, so that its memo holds.
  expect(cards(transcript(events(...turn())))[0]?.left).toBe(cards(alone)[0]?.left)
  expect(
    cards(alone).map(({ source, open, superseded, left }) => [source, open, superseded, left?.items[0]?.url]),
  ).toEqual([['agent', true, undefined, 'https://github.com/someone/shop/pull/1']])
  // A turn that ends without points in its status has no card.
  const plain = transcript(
    events(
      { type: 'turn.started', accountId: work, model: 'm1', text: 'Build it' },
      { type: 'text.delta', text: 'Done.' },
      { type: 'turn.finished' },
    ),
  )
  expect(cards(plain)).toEqual([])

  // What the Decider leaves to the user after it takes the place of the agent's card: one card, not two.
  const left: LeftToYou = {
    items: [
      {
        ...{ what: 'PR #1', why: 'merging is yours.', leaning: 'yes', reason: '', sure: 80, options: [] },
        point: 'PR #1 ကို merge လုပ်မလား: https://github.com/someone/shop/pull/1',
      },
    ],
    next: 'The task waits for your answers, and the agent goes on with them.',
    decisionId: null,
  }
  const decided = transcript(events(...turn({ type: 'notice', text: leftText(left), left })))
  expect(cards(decided).map(({ source, superseded }) => [source, superseded])).toEqual([
    ['agent', true],
    ['decider', undefined],
  ])
  // The card that the Decider took the points on with gets the agent's card, with the answers given in it.
  expect(cards(decided)[1]?.carry).toEqual([{ id, left: cards(decided)[0]?.left, source: 'agent' }])
  // When the Decider answered the points and went on, the card closes, and its points stay in the report.
  const went = transcript(
    events(...turn({ type: 'turn.started', accountId: work, model: 'm1', text: 'PR #1 — yes', byDecider: true })),
  )
  expect(cards(went).map(({ open }) => open)).toEqual([false])
  // Once the user wrote in the chat instead, the points go back to the report, as in older chats; the Decider's card
  // that took them on keeps them.
  const replied = transcript(
    events(...turn({ type: 'turn.started', accountId: work, model: 'm1', text: 'Merge it later' })),
  )
  expect(replied.find((block) => block.type === 'text')).toMatchObject({ card: { apart: false } })
  const taken = transcript(
    events(
      ...turn(
        { type: 'notice', text: leftText(left), left },
        { type: 'turn.started', accountId: work, model: 'm1', text: 'Merge it later' },
      ),
    ),
  )
  expect(taken.find((block) => block.type === 'text')).toMatchObject({ card: { apart: true } })
})

test("only the user's own words close what is left to them: the Decider, Vecdo or an automation going on do not", () => {
  const left: LeftToYou = {
    items: [
      { what: 'Admin first?', why: 'yours.', leaning: 'yes', reason: '', sure: 70, options: [], point: null },
      { what: 'Buy Pro?', why: 'money is yours.', leaning: 'no', reason: '', sure: 90, options: [], point: null },
    ],
    next: 'The agent goes on now with what the Decider answered, and takes your answers in when they come.',
    decisionId: null,
  }
  const after = (...more: TurnEvent[]) =>
    transcript(
      events(
        { type: 'turn.started', accountId: work, model: 'm1', text: 'Build it' },
        { type: 'text.delta', text: 'Done. 1. Merge? 2. Admin first? 3. Buy Pro?' },
        { type: 'turn.finished' },
        { type: 'notice', text: leftText(left), left },
        ...more,
      ),
    ).flatMap((block) => (block.type === 'left' ? [block.open] : []))
  // The mixed case: the Decider decided one, left two, and went on with its own message.
  expect(after({ type: 'turn.started', accountId: work, model: 'm1', text: 'Merge — yes', byDecider: true })).toEqual([
    true,
  ])
  expect(after({ type: 'turn.started', accountId: work, model: 'm1', text: 'Go on', byVecdo: true })).toEqual([true])
  // Vecdo woke the chat about its tasks: not a reply of the user either.
  const woke = { tasks: [{ kind: 'task.finished', workspaceId: work, chatId: work, name: 'One', detail: null }] }
  expect(
    after({ type: 'turn.started', accountId: work, model: 'm1', text: 'Vecdo woke you.', byVecdo: true, woke }),
  ).toEqual([true])
  expect(
    after({
      ...{ type: 'turn.started', accountId: work, model: 'm1', text: 'Every morning' },
      automationId: crypto.randomUUID(),
    }),
  ).toEqual([true])
  // Vecdo Bot, which leads the task, went on with it: also when it wrote while the agent worked.
  const bot = { type: 'turn.started', accountId: work, model: 'm1', text: 'Fix the checks', byBot: true } as const
  expect(after(bot)).toEqual([true])
  expect(after(bot, { type: 'message.added', id: crypto.randomUUID(), text: 'And push', byBot: true })).toEqual([true])
  expect(after({ type: 'turn.started', accountId: work, model: 'm1', text: 'Admin first — no' })).toEqual([false])
  // What the user said to Talk is theirs.
  const said = { type: 'turn.started', accountId: work, model: 'm1', text: 'Admin first', byTask: true } as const
  expect(after({ ...said, byVoice: true })).toEqual([false])
})

test('a question left to the user is no longer asked once its turn ended without an answer', () => {
  const question = crypto.randomUUID()
  const asked: LeftToYou = {
    items: [
      { what: 'Which runner?', why: 'yours.', leaning: 'Vitest', reason: '', sure: 80, options: [], point: null },
    ],
    next: 'The agent waits for your answer.',
    decisionId: question,
  }
  const ending = (end: TurnEvent) =>
    transcript(
      events(
        { type: 'turn.started', accountId: work, model: 'm1', text: 'Set up tests' },
        { type: 'decision.asked', decisionId: question, title: 'Which runner?' },
        { type: 'notice', text: leftText(asked), left: asked },
        end,
      ),
    ).flatMap((block) => (block.type === 'left' ? [[block.open, block.dropped ?? false]] : []))
  expect(ending({ type: 'turn.stopped', by: 'user' })).toEqual([[false, true]])
  expect(ending({ type: 'turn.failed', reason: 'other', message: 'It crashed' })).toEqual([[false, true]])
  expect(ending({ type: 'turn.finished' })).toEqual([[false, true]])
  // Answered before its turn ended, it is answered, not dropped.
  expect(ending({ type: 'decision.answered', decisionId: question, answer: 'Vitest' })).toEqual([[false, false]])
})

test('what the Decider leaves again at the end of a later turn takes the place of the card before, with its answers', () => {
  const pro: LeftToYou = {
    items: [
      { what: 'Buy GitHub Pro', why: 'money is yours.', leaning: 'no', reason: '', sure: 90, options: [], point: null },
    ],
    next: 'The agent goes on now with what the Decider answered, and takes your answers in when they come.',
    decisionId: null,
  }
  const round = (n: number): TurnEvent[] => [
    { type: 'turn.started', accountId: work, model: 'm1', text: `Round ${n}`, ...(n > 1 ? { byDecider: true } : {}) },
    { type: 'text.delta', text: 'Done. Buy GitHub Pro?' },
    { type: 'turn.finished' },
    { type: 'notice', text: leftText(pro), left: pro },
  ]
  const cards = (blocks: Block[]) => blocks.flatMap((block) => (block.type === 'left' ? [block] : []))
  const three = cards(transcript(events(...round(1), ...round(2), ...round(3))))
  // One card asks: the newest. The ones before say it is asked again below, and their answers come along.
  expect(three.map(({ open, again }) => [open, again ?? false])).toEqual([
    [false, true],
    [false, true],
    [true, false],
  ])
  expect(three[2]?.carry?.map(({ id }) => id)).toEqual([three[0]?.id, three[1]?.id])
  // Once the user wrote, what the Decider leaves after that is a new question, which takes nothing on.
  const replied = cards(
    transcript(
      events(
        ...round(1),
        { type: 'turn.started', accountId: work, model: 'm1', text: 'Not now' },
        ...round(2).slice(1),
      ),
    ),
  )
  expect(replied.map(({ open, again, carry }) => [open, again ?? false, carry?.length ?? 0])).toEqual([
    [false, false, 0],
    [true, false, 0],
  ])
})

test('a card knows the message that closed it, which is its own when its answers went', () => {
  const pro: LeftToYou = {
    items: [
      { what: 'Buy GitHub Pro', why: 'money is yours.', leaning: 'no', reason: '', sure: 90, options: [], point: null },
    ],
    next: 'The task waits for your answers, and the agent goes on with them.',
    decisionId: null,
  }
  const answers = crypto.randomUUID()
  const blocks = transcript([
    ...events(
      { type: 'turn.started', accountId: work, model: 'm1', text: 'Build it' },
      { type: 'turn.finished' },
      { type: 'notice', text: leftText(pro), left: pro },
    ),
    {
      chatId,
      seq: 4,
      turnId: answers,
      at: 4,
      event: { type: 'turn.started', accountId: work, model: 'm1', text: 'Buy GitHub Pro — no' },
    },
  ])
  expect(blocks.flatMap((block) => (block.type === 'left' ? [[block.open, block.replyId]] : []))).toEqual([
    [false, answers],
  ])
})

test('a question waits until it is answered, also when the user writes something else meanwhile', () => {
  const question = crypto.randomUUID()
  const asked: LeftToYou = {
    items: [
      { what: 'Which runner?', why: 'yours.', leaning: 'Vitest', reason: '', sure: 80, options: [], point: null },
    ],
    next: 'The agent waits for your answer.',
    decisionId: question,
  }
  const open = transcript(
    events(
      { type: 'turn.started', accountId: work, model: 'm1', text: 'Set up tests' },
      { type: 'decision.asked', decisionId: question, title: 'Which runner?' },
      { type: 'notice', text: leftText(asked), left: asked },
      { type: 'message.added', id: crypto.randomUUID(), text: 'Buy GitHub Pro — no' },
    ),
  ).flatMap((block) => (block.type === 'left' ? [block.open] : []))
  expect(open).toEqual([true])
})

test('a card of the Decider gives way only to one that asks every thing of it, and a note that asks to act never', () => {
  const thing = (what: string): LeftToYou['items'][number] => ({
    ...{ what, why: 'yours.', leaning: null, reason: '', sure: null, options: [], point: null },
  })
  const card = (...things: string[]): LeftToYou => ({
    items: things.map(thing),
    next: 'The agent goes on now with what the Decider answered, and takes your answers in when they come.',
    decisionId: null,
  })
  const round = (n: number, left: LeftToYou, more: TurnEvent[] = []): TurnEvent[] => [
    { type: 'turn.started', accountId: work, model: 'm1', text: `Round ${n}`, ...(n > 1 ? { byDecider: true } : {}) },
    ...more,
    { type: 'turn.finished' },
    { type: 'notice', text: leftText(left), left },
  ]
  const cards = (blocks: Block[]) => blocks.flatMap((block) => (block.type === 'left' ? [block] : []))
  // The next card asks only of the colour: the one of GitHub Pro still asks, so that nothing is left without a card.
  const other = cards(transcript(events(...round(1, card('Buy GitHub Pro?')), ...round(2, card('Which colour?')))))
  expect(other.map(({ open, again }) => [open, again ?? false])).toEqual([
    [true, false],
    [true, false],
  ])
  // Asked of all of it again, and of more: it gives way, and its answers come along.
  const all = cards(
    transcript(
      events(
        ...round(1, card('Buy GitHub Pro?', 'Which colour?')),
        ...round(2, card('Which colour?', 'Buy GitHub Pro?', 'Size?')),
      ),
    ),
  )
  expect(all.map(({ open, again }) => [open, again ?? false])).toEqual([
    [false, true],
    [true, false],
  ])
  // "The memory is full" asks the user to act: what the Decider leaves after it at the end of the turn never closes it.
  const full: TurnEvent = { type: 'notice', text: 'The memory of this project is full.', needsYou: true }
  const notes = cards(
    transcript(events(...round(1, card('Buy GitHub Pro?'), [full]), ...round(2, card('Buy GitHub Pro?')))),
  )
  expect(notes.map(({ left, open, again }) => [left === null, open, again ?? false])).toEqual([
    [true, true, false],
    [false, false, true],
    [false, true, false],
  ])
  // Drawn again and again, a card keeps the same list of the cards it took on, so that its memo holds.
  const twice = events(...round(1, card('Buy GitHub Pro?')), ...round(2, card('Buy GitHub Pro?')))
  expect(cards(transcript(twice))[1]?.carry).toBe(cards(transcript(twice))[1]?.carry)
})

test('a skill that the agent used is a quiet line of its own, outside the tools, once in an answer with how often', () => {
  const blocks = transcript(
    events(
      { type: 'turn.started', accountId: work, model: 'opus', text: 'Review the branch' },
      { type: 'tool.started', id: 't1', kind: 'command', title: 'git diff main' },
      { type: 'tool.finished', id: 't1', ok: true },
      { type: 'skill.used', id: 's1', name: 'code-review' },
      { type: 'tool.finished', id: 's1', ok: true },
      { type: 'tool.started', id: 't2', kind: 'read', title: 'src/app.ts' },
      { type: 'tool.finished', id: 't2', ok: true },
      { type: 'skill.used', id: 's2', name: 'code-review' },
      { type: 'tool.finished', id: 's2', ok: true },
      { type: 'skill.used', id: 's3', name: 'figma:figma-use' },
      { type: 'skill.used', id: 's4', name: 'nowhere' },
      { type: 'tool.finished', id: 's4', ok: false },
      { type: 'text.delta', text: 'Two problems.' },
      { type: 'turn.finished' },
      // The next answer has a line of its own again.
      { type: 'turn.started', accountId: work, model: 'opus', text: 'Fix them' },
      { type: 'skill.used', id: 's5', name: 'code-review' },
    ),
  )
  expect(
    blocks.map((block) => (block.type === 'skill' ? `skill ${block.name} ${block.uses.length}` : block.type)),
  ).toEqual([
    'user',
    'activity',
    'skill code-review 2',
    'activity',
    'skill figma:figma-use 1',
    'skill nowhere 1',
    'text',
    'worked',
    'user',
    'skill code-review 1',
  ])
  // Not among the tools of an activity.
  const tools = blocks.flatMap((block) => (block.type === 'activity' ? block.tools.map(({ id }) => id) : []))
  expect(tools).toEqual(['t1', 't2'])
  const skills = [
    { name: 'code-review', description: 'Review the current diff for bugs' },
    { name: 'figma-use', description: 'Mandatory before every use_figma call' },
  ]
  const [review, figma, nowhere, next] = blocks.filter((block) => block.type === 'skill')
  expect(review && skillLine(review, skills)).toEqual({
    text: 'Activated the skill code-review',
    before: 'Activated the skill',
    times: '×2',
    description: 'Review the current diff for bugs',
    known: true,
    failed: false,
  })
  // A skill of a plugin is found by its name after the plugin. One that never said how it ended was done at the end of
  // the turn.
  expect(figma && skillLine(figma, skills)).toMatchObject({
    text: 'Activated the skill figma:figma-use',
    description: 'Mandatory before every use_figma call',
  })
  // One that did not work says so, and one that the user does not have has nothing to open.
  expect(nowhere && skillLine(nowhere, skills)).toMatchObject({
    text: 'Could not activate the skill nowhere',
    known: false,
    failed: true,
  })
  // While it runs.
  expect(next && skillLine(next, skills).text).toBe('Activating the skill code-review')
})

test('what an agent thinks folds into the line of its steps, in their order, and the last of it shows as now', () => {
  const start: TurnEvent = { type: 'turn.started', accountId: work, model: 'opus', effort: 'high', text: 'Fix it' }
  const first: TurnEvent = { type: 'thinking', text: '**Reading the login**\n\nThe check may come too late.' }
  const now = transcript(events(start, first, { type: 'thinking', text: 'So I look at `login.ts` first.' }))
  expect(currentThought(now)).toBe('So I look at login.ts first.')
  // Opened, the two lines are all that it thought at these steps, in its order.
  expect(thoughtsNow(now)).toEqual([
    'Reading the login',
    'The check may come too late.',
    'So I look at login.ts first.',
  ])
  expect(doingLine(now.at(-1) as Extract<Block, { type: 'activity' }>, nameOf)).toBe('Thinking')
  const done = transcript(
    events(
      start,
      first,
      { type: 'tool.started', id: 't1', kind: 'command', title: 'cat login.ts' },
      { type: 'tool.finished', id: 't1', ok: true },
      { type: 'thinking', text: 'It does.' },
      { type: 'tool.started', id: 't2', kind: 'edit', title: 'login.ts' },
      { type: 'tool.finished', id: 't2', ok: true },
      { type: 'text.delta', text: 'Fixed.' },
    ),
  )
  expect(done.map(({ type }) => type)).toEqual(['user', 'activity', 'text'])
  const activity = done[1] as Extract<Block, { type: 'activity' }>
  expect(activityLine(activity, nameOf)).toBe('Thought 4s, edited 1 file and ran 1 command')
  expect(stepsOf(activity).map((step) => ('tool' in step ? step.tool.id : step.thought.ms))).toEqual([
    2000,
    't1',
    2000,
    't2',
  ])
  expect(currentThought(done)).toBeNull()
  expect(thoughtsNow(done)).toEqual([])
})
