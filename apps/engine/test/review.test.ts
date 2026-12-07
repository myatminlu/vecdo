import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { type AgentEvent, type ChatEvent, DECIDER_DEFAULTS } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { REVIEW_INSTRUCTIONS, readReview } from '../src/instructions.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder } from './helpers.ts'

test('the verdict and the problems are read from the answer of a reviewer', () => {
  expect(readReview('VERDICT: OK\nAll fine.')).toEqual({ ok: true, findings: '' })
  expect(readReview('Looked at it.\n\nverdict: changes\n- a.ts:3 misses null\n* b.ts:9 leaks\nThanks')).toEqual({
    ok: false,
    findings: '- a.ts:3 misses null\n- b.ts:9 leaks',
  })
  expect(readReview('VERDICT: CHANGES\nThe tests do not run.')).toEqual({
    ok: false,
    findings: 'The tests do not run.',
  })
  expect(readReview('No verdict, but\n- c.ts:1 is wrong')).toEqual({ ok: false, findings: '- c.ts:1 is wrong' })
  expect(readReview('Nothing to say.')).toEqual({ ok: true, findings: '' })
})

/** An agent that does what `plan` says for each message, and keeps what it was given. */
type Plan = { files?: Record<string, string>; say: string; fail?: boolean }

function agent(plan: (input: TurnInput) => Plan) {
  const told: TurnInput[] = []
  const adapter: AgentAdapter = {
    ...echoAdapter(),
    keyPattern: /^sk-ant-[\w-]+$/,
    run(input) {
      told.push(input)
      return {
        stop() {},
        events: (async function* (): AsyncGenerator<AgentEvent> {
          const { files = {}, say, fail } = plan(input)
          for (const [name, text] of Object.entries(files)) {
            mkdirSync(dirname(join(input.cwd, name)), { recursive: true })
            writeFileSync(join(input.cwd, name), text)
          }
          yield { type: 'session.started', nativeSessionId: input.session?.id ?? randomUUID() }
          yield { type: 'text.delta', text: say }
          yield fail
            ? { type: 'turn.failed', reason: 'limit', message: 'You have hit your limit' }
            : { type: 'turn.finished' }
        })(),
      }
    },
  }
  return { adapter, told }
}

const isFix = (input: TurnInput) => input.text.startsWith('A reviewer in a clean session')

async function setup(
  worker: ReturnType<typeof agent>,
  reviewer: ReturnType<typeof agent> = worker,
  { checks = [] as { name: string; command: string }[] } = {},
) {
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { claude: worker.adapter, codex: reviewer.adapter, echo, antigravity: echo },
    { guard: (command) => command, secrets: memorySecrets() },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const workerId = await addAccount(client, 'claude', 'Worker', temporaryFolder())
  const reviewerId = await addAccount(client, 'codex', 'Reviewer', temporaryFolder())
  const { chat, project, workspace } = await newChat(client)
  await client.request('checks.set', { projectId: project.id, checks })
  const events = await collect(client, chat.id)
  let turns = 0
  const say = async (text: string) => {
    await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId: workerId, model: 'w1', text })
    await ended(events, ++turns)
  }
  return { client, events, say, workerId, reviewerId, workspace }
}

const kinds = (events: ChatEvent[]) =>
  events.flatMap(({ event }): string[] => {
    if (event.type === 'review.finished') return [event.ok ? 'no problems' : 'problems']
    if (event.type === 'check.finished') return [`check ${event.ok ? 'passed' : 'failed'}`]
    return ['review.started', 'notice', 'turn.finished', 'turn.failed'].includes(event.type) ? [event.type] : []
  })

test('another agent reviews in a clean session, finds a problem, and the fix passes the checks again', async () => {
  const worker = agent((input) =>
    isFix(input)
      ? { files: { 'code.txt': 'version 2' }, say: 'Fixed.' }
      : { files: { 'code.txt': 'version 1' }, say: 'Done.' },
  )
  const reviewer = agent(() => ({ say: 'VERDICT: CHANGES\n- code.txt:1 says version 1, but version 2 was asked for' }))
  const { client, events, say, reviewerId, workspace } = await setup(worker, reviewer, {
    checks: [{ name: 'test', command: 'test -s code.txt' }],
  })
  await client.request('settings.set', { reviewer: { accountId: reviewerId, model: 'r1' } })
  await say('Write version 2 into code.txt')
  expect(kinds(events)).toEqual([
    'check passed',
    'review.started',
    'problems',
    'notice',
    'check passed', // the fix is checked again, but not reviewed again
    'turn.finished',
  ])
  expect(events.find(({ event }) => event.type === 'review.started')?.event).toEqual({
    type: 'review.started',
    accountId: reviewerId,
    model: 'r1',
  })
  const [review] = reviewer.told
  expect(review).toMatchObject({
    ...{ session: null, readOnly: true, model: 'r1', effort: null, cwd: workspace.path },
    instructions: REVIEW_INSTRUCTIONS,
    withoutConversation: '',
  })
  // Only what tests and builds write, like the temporary files of pnpm, never the worktree itself.
  expect(review?.writable).toContain(join(workspace.path, '_tmp_*'))
  expect(review?.writable.every((path) => path.startsWith(`${workspace.path}/`))).toBe(true)
  expect(review?.text).toContain('The user asked for this:\nWrite version 2 into code.txt')
  expect(review?.text).toContain('+version 1')
  expect(await review?.ask({ title: 'Which?', detail: null, options: [], multiple: false })).toMatch(/^Do not ask\./)
  expect(worker.told[1]?.text).toContain('- code.txt:1 says version 1, but version 2 was asked for')
  expect(worker.told[1]?.session).not.toBeNull() // its own conversation
  // Only the answer of a reviewer is part of the chat, not its conversation.
  const sessions = events.flatMap(({ event }) => (event.type === 'session.started' ? [event.nativeSessionId] : []))
  expect(new Set(sessions).size).toBe(1)
})

test('the agent that did the work reviews, when nobody else is chosen', async () => {
  const worker = agent((input) =>
    input.readOnly ? { say: 'VERDICT: OK' } : { files: { 'src/a.ts': 'export {}' }, say: 'Done.' },
  )
  const { events, say, workerId } = await setup(worker)
  await say('Add a module')
  expect(kinds(events)).toEqual(['review.started', 'no problems', 'turn.finished'])
  expect(events.find(({ event }) => event.type === 'review.started')?.event).toMatchObject({
    accountId: workerId,
    model: 'w1',
  })
  expect(worker.told[1]?.session).toBeNull()
})

test('a reviewer does not get the passwords and keys that the user pasted', async () => {
  const worker = agent((input) => (input.readOnly ? { say: 'VERDICT: OK' } : { files: { 'a.txt': 'x' }, say: 'Done.' }))
  const { say } = await setup(worker)
  await say('Log in with password: Pa55word! and write a.txt')
  expect(worker.told[0]?.text).toContain('password: Pa55word!')
  const review = worker.told.find((input) => input.readOnly)
  expect(review?.text).toContain('Log in with password: [hidden password] and write a.txt')
  expect(review?.text).not.toContain('Pa55word!')
})

test('changed tests and scripts are told to the user and to the reviewer, new packages are not', async () => {
  let turn = 0
  const scripts = { test: 'vitest run' }
  const worker = agent((input) => {
    if (input.readOnly) return { say: 'VERDICT: OK' }
    turn++
    const files: Record<string, string> =
      turn === 1
        ? { 'package.json': JSON.stringify({ scripts }), 'node_modules/.keep': '', 'src/login.ts': 'export {}' }
        : {
            'package.json': JSON.stringify({ scripts, dependencies: { zod: '4.0.0' } }),
            'test/login.test.ts': 'test.skip("signs in")',
          }
    return { files, say: 'Done.' }
  })
  const { events, say } = await setup(worker, worker, { checks: [{ name: 'test', command: 'true' }] })
  await say('Add a login')
  await say('Use zod for it')
  const notices = events.flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))
  expect(notices).toEqual([
    'The checks pass, but this turn also changed tests or what the checks run: package.json.',
    'The checks pass, but this turn also changed tests or what the checks run: test/login.test.ts.',
  ])
  const [first, second] = worker.told.filter((input) => input.readOnly).map(({ text }) => text)
  expect(first).toContain('The change also changes tests or what the checks run: package.json. Make sure')
  expect(second).toContain('The change also changes tests or what the checks run: test/login.test.ts. Make sure')
})

test('no review for documentation, for nothing, when reviews are off, or when the reviewer cannot', async () => {
  let files: Record<string, string> = {}
  const worker = agent((input) => (input.readOnly ? { say: 'unused', fail: true } : { files, say: 'Done.' }))
  const { client, events, say } = await setup(worker)
  files = { 'README.md': 'more', 'docs/guide/start.md': 'more' }
  await say('Write the docs')
  files = {}
  await say('Only look')
  await client.request('settings.set', { review: false })
  files = { 'src/b.ts': 'x' }
  await say('Code without a review')
  await client.request('settings.set', { review: true })
  files = { 'src/c.ts': 'y' }
  await say('Code with a reviewer that has reached its limit')
  expect(kinds(events)).toEqual([
    'notice',
    'turn.finished',
    'turn.finished',
    'turn.finished',
    'review.started',
    'notice',
    'turn.finished',
  ])
  const notices = events.flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))
  expect(notices).toEqual([
    'No review, because only documentation was changed.',
    'The review was skipped: You have hit your limit',
  ])
})

test('what a reviewer makes is removed, because it may only look', async () => {
  const worker = agent(
    (input): Plan =>
      input.readOnly
        ? { files: { 'review-notes.txt': 'mine' }, say: 'VERDICT: OK' }
        : { files: { 'code.ts': 'new', 'scratch.json': '"the worker keeps this"' }, say: 'Done.' },
  )
  const { events, say, workspace } = await setup(worker)
  await say('Write code')
  expect(existsSync(join(workspace.path, 'review-notes.txt'))).toBe(false)
  expect(existsSync(join(workspace.path, 'scratch.json'))).toBe(true)
  expect(events.flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))).toEqual([
    'The reviewer made files, although it may only look. They were removed: review-notes.txt',
  ])
})

test('reviews are on at first, and only a login can review', async () => {
  const worker = agent(() => ({ say: 'Done.' }))
  const { client, reviewerId } = await setup(worker)
  expect(await client.request('settings.get', {})).toEqual({
    ...{ autoSwitch: false, review: true, reviewer: null, cliPaths: {} },
    ...{ goOnAtReset: true, goOnAfterRestart: true, keepAwake: true, skillsOff: [] },
    ...{ askBefore: { push: true, publish: true, branch: false }, answerAfter: null },
    ...{ lastUsed: {}, modelOrder: [], menuModels: [], defaults: {}, decider: DECIDER_DEFAULTS },
  })
  const key = await client.request('account.add', {
    ...{ id: randomUUID(), family: 'claude', label: 'Key' },
    key: { secret: 'sk-ant-api03-good', budget: 5 },
  })
  await expect(client.request('settings.set', { reviewer: { accountId: key.id, model: 'x' } })).rejects.toThrow(
    '"Key" is an API key. Choose a login.',
  )
  const reviewer = { accountId: reviewerId, model: 'r1' }
  expect((await client.request('settings.set', { reviewer })).reviewer).toEqual(reviewer)
  expect((await client.request('settings.set', { reviewer: null })).reviewer).toBeNull()
  await vi.waitFor(async () => expect((await client.request('settings.get', {})).reviewer).toBeNull())
})
