import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { AgentEvent, ChatEvent, DeciderRun } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import {
  DECIDER_CHALLENGE_INSTRUCTIONS,
  DECIDER_COMPARE_INSTRUCTIONS,
  DECIDER_NEXT_INSTRUCTIONS,
  DECIDER_SKEPTIC_INSTRUCTIONS,
  deciderGoesOn,
  readDeciderCompare,
  readDeciderNext,
} from '../src/instructions.ts'
import { addAccount, collect, connect, memorySecrets, newChat, temporaryFolder } from './helpers.ts'

// What an agent asks or offers at the end of its turn, which the Decider answers the way the user would.

const ASKS = 'Login API is done, the checks pass.\n1. Merge PR #12 into dev?\n2. Admin panel or mobile first?'

const item = (ask: string, topic: string, answer: string, more = {}) => ({
  ...{ ask, topic, answer, confidence: 90, reason: `Because of ${ask}.` },
  evidence: [{ claim: 'The project has a readme', source: 'README.md:1' }],
  ...more,
})

const block = (data: unknown) => `I read it.\n\n\`\`\`json\n${JSON.stringify(data, null, 2)}\n\`\`\``

/** An engine whose worker ends its turns with what `say` gives, and whose Decider answers with `next` and `compare`. */
async function setup() {
  const told: TurnInput[] = []
  const plan = {
    say: (_input: TurnInput, _turn: number): string => ASKS,
    next: {
      items: [item('Merge PR #12 into dev', 'merge', 'yes'), item('Admin or mobile first', 'priority', 'admin first')],
    },
    compare: {
      items: [
        { user: 'ok', same: true },
        { user: 'admin first', same: true },
      ],
    } as unknown,
    challenge: {
      questions: [
        {
          by: 'opponent',
          question: 'Do the tests of dev pass?',
          answer: 'Yes, the checks passed.',
          open: false,
          item: 1,
        },
      ],
    } as unknown,
    /** Whether each claim holds, as the doubter finds. */
    holds: true as boolean | null,
  }
  let turns = 0
  const adapter: AgentAdapter = {
    ...echoAdapter(),
    run(input) {
      told.push(input)
      // Like a real CLI, it takes a moment, and a stop ends it without an answer.
      let stopped = false
      const events = async function* (): AsyncGenerator<AgentEvent> {
        yield { type: 'session.started', nativeSessionId: randomUUID() }
        await new Promise((resolve) => setTimeout(resolve, 20))
        if (stopped) {
          yield { type: 'turn.failed', reason: 'other', message: 'Stopped' }
          return
        }
        if (input.instructions === DECIDER_NEXT_INSTRUCTIONS) yield { type: 'text.delta', text: block(plan.next) }
        else if (input.instructions === DECIDER_COMPARE_INSTRUCTIONS)
          yield { type: 'text.delta', text: block(plan.compare) }
        else if (input.instructions === DECIDER_CHALLENGE_INSTRUCTIONS)
          yield {
            type: 'text.delta',
            text: typeof plan.challenge === 'string' ? plan.challenge : block(plan.challenge),
          }
        else if (input.instructions === DECIDER_SKEPTIC_INSTRUCTIONS) {
          const claims = input.text.split('\n').filter((line) => /^\d+\. /.test(line)).length
          const checks = Array.from({ length: claims }, () => ({ holds: plan.holds, how: 'README.md:1' }))
          yield { type: 'text.delta', text: block({ checks }) }
        } else yield { type: 'text.delta', text: plan.say(input, turns++) }
        yield { type: 'turn.finished' }
      }
      return {
        events: events(),
        stop() {
          stopped = true
        },
      }
    },
  }
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo: adapter, claude: adapter, codex: adapter, antigravity: adapter },
    { guard: (command) => command, secrets: memorySecrets() },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  await client.request('settings.set', { review: false })
  const accountId = await addAccount(client, 'claude', 'Worker', temporaryFolder())
  const { chat } = await newChat(client)
  const events = await collect(client, chat.id)
  const say = (text: string) =>
    client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'm1', text })
  const runs = (): Promise<DeciderRun[]> => client.request('decider.list', { chatId: chat.id })
  /** Waits until the newest run is done, and gives it. */
  const thought = async (kind: DeciderRun['kind'] = 'next') => {
    await vi.waitFor(
      async () => {
        const [last] = await runs()
        expect(last?.kind).toBe(kind)
        expect(last?.status).not.toBe('thinking')
      },
      { timeout: 10_000 },
    )
    return (await runs())[0] as DeciderRun
  }
  const started = () => events.flatMap(({ event }) => (event.type === 'turn.started' ? [event] : []))
  const ends = () => events.filter(({ event }) => event.type === 'turn.finished').length
  // A turn and a run of the Decider each, which a slow computer, like the Macs of GitHub, needs seconds for.
  const settled = (count: number) =>
    vi.waitFor(() => expect(ends()).toBe(count), { timeout: Math.max(10_000, count * 4_000) })
  const mode = (to: 'off' | 'learn' | 'on') =>
    client.request('settings.set', { decider: { mode: to, dailyMax: 100, otherAgents: false } })
  return { client, plan, told, events, say, runs, thought, started, settled, mode }
}

const notices = (events: ChatEvent[]) =>
  events.flatMap(({ event }) => (event.type === 'notice' && event.text.startsWith('The Decider') ? [event.text] : []))

test('while it learns, it answers the end of a turn for itself, and compares with what the user replies', async () => {
  const { say, thought, events, started, settled, mode, told, runs } = await setup()
  await mode('learn')
  await say('Build the login API')
  await settled(1)
  const run = await thought()
  expect(run).toMatchObject({ kind: 'next', mode: 'learn', status: 'advised', decisionId: null })
  expect(run.items?.map(({ ask, topic, answer }) => [ask, topic, answer])).toEqual([
    ['Merge PR #12 into dev', 'merge', 'yes'],
    ['Admin or mobile first', 'priority', 'admin first'],
  ])
  expect(run.items?.[0]?.evidence).toEqual([
    { claim: 'The project has a readme', source: 'README.md:1', checked: true },
  ])
  const next = told.find(({ instructions }) => instructions === DECIDER_NEXT_INSTRUCTIONS)
  expect(next).toMatchObject({ readOnly: true, session: null, hub: null, writable: [] })
  expect(next?.text).toContain('The agent ended its turn with this message:\nLogin API is done')
  // It goes on with nothing and shows nothing, so that the user answers on their own.
  expect(started()).toHaveLength(1)
  expect(notices(events)).toEqual([])

  await say('1. ok 2. admin first')
  await settled(2)
  await vi.waitFor(() => expect(notices(events)).toHaveLength(1), { timeout: 10_000 })
  expect(notices(events)[0]).toBe(
    'The Decider would have answered:\n- Merge PR #12 into dev: yes (the same as you)\n- Admin or mobile first: admin first (the same as you)',
  )
  const compare = told.find(({ instructions }) => instructions === DECIDER_COMPARE_INSTRUCTIONS)
  expect(compare?.text).toContain('The reply of the user:\n1. ok 2. admin first')
  const learned = (await runs()).find(({ id }) => id === run.id)
  expect(learned).toMatchObject({ userAnswer: '1. ok 2. admin first', agreed: true })
  expect(learned?.items?.map(({ user, agreed }) => [user, agreed])).toEqual([
    ['ok', true],
    ['admin first', true],
  ])
})

test('turned on, it goes on in the place of the user by its own judgment, and leaves the rest to them', async () => {
  const { client, say, thought, events, started, settled, mode, plan, told } = await setup()
  plan.next = {
    items: [
      item('Merge PR #12 into dev', 'merge', 'yes'),
      item('Buy GitHub Pro for branch protection', 'money', 'not now'),
      item('Delete the merged branches', 'data', 'yes'),
      item('Show the new login page', 'taste', 'yes', { leave: 'you want to see the pages and choose yourself.' }),
    ],
  }
  plan.say = (_input, turn) => (turn === 0 ? ASKS : 'Merged it. Nothing else to do.')
  await mode('on')
  await say('Build the login API')
  const sent = (await client.request('settings.get', {})).lastUsed
  await settled(2)
  // A new conversation starts with what the user sent last, not with what the Decider went on with.
  expect((await client.request('settings.get', {})).lastUsed).toEqual(sent)
  const run = await thought()
  expect(run).toMatchObject({ status: 'decided', leftToUser: 'Some of it is for the user.' })
  // Merging is big, so a council questioned it first: questions from three sides, and a doubter.
  expect(run.council).toEqual({
    second: null,
    questions: [
      {
        by: 'opponent',
        question: 'Do the tests of dev pass?',
        answer: 'Yes, the checks passed.',
        open: false,
        item: 1,
      },
    ],
    checks: [{ claim: 'The project has a readme', holds: true, how: 'README.md:1', item: 1 }],
    verdict: null,
  })
  const skeptic = told.find(({ instructions }) => instructions === DECIDER_SKEPTIC_INSTRUCTIONS)
  expect(skeptic?.text).toBe('The claims:\n1. The project has a readme')
  const [first, second] = started()
  expect(first?.byDecider).toBeUndefined()
  expect(second).toMatchObject({ byDecider: true, accountId: first?.accountId, model: 'm1' })
  expect(second?.text).toBe(
    deciderGoesOn([
      { ask: 'Merge PR #12 into dev', answer: 'yes', reason: 'Because of Merge PR #12 into dev.', leftToUser: null },
      { ask: 'Buy GitHub Pro for branch protection', answer: 'not now', reason: '', leftToUser: 'money' },
      { ask: 'Delete the merged branches', answer: 'yes', reason: '', leftToUser: 'data' },
      { ask: 'Show the new login page', answer: 'yes', reason: '', leftToUser: 'theirs' },
    ]),
  )
  expect(told.at(-1)?.text).toContain('2. Buy GitHub Pro for branch protection: the user decides this one')
  // It says once that it answers merging by itself from now on, and what it leaves to the user.
  expect(notices(events)).toEqual([
    'The Decider answers "Merging pull requests" by itself from now on, as sure as you asked. You can pause it in the Decision Box.',
    'The Decider leaves this to you:\n- Buy GitHub Pro for branch protection: it would answer "not now", but production, deleting, money and access are always yours.\n- Delete the merged branches: it would answer "yes", but production, deleting, money and access are always yours.\n- Show the new login page: it would answer "yes", but you want to see the pages and choose yourself.',
  ])
})

test('what the council leaves open about a big thing goes to the user, and nothing goes on', async () => {
  const cases = [
    [{ holds: false }, 'a claim did not hold when it was checked: The project has a readme'],
    [
      {
        challenge: {
          questions: [{ by: 'user', question: 'Is dev the branch you use?', answer: '', open: true, item: 1 }],
        },
      },
      'only you can answer this: Is dev the branch you use?',
    ],
    [{ challenge: 'no block' }, 'the council could not question it.'],
  ] as const
  for (const [change, why] of cases) {
    const { say, thought, started, settled, mode, plan, events } = await setup()
    plan.next = { items: [item('Merge PR #12 into dev', 'merge', 'yes')] }
    Object.assign(plan, change)
    await mode('on')
    await say('Build the login API')
    await settled(1)
    expect(await thought(), why).toMatchObject({ status: 'advised' })
    expect(started(), why).toHaveLength(1)
    expect(notices(events), why).toEqual([
      `The Decider leaves this to you:\n- Merge PR #12 into dev: it would answer "yes", but ${why}`,
    ])
  }
})

test('it does not go round in circles: the same answer again, or ten times in a row, and it waits', async () => {
  const same = await setup()
  same.plan.say = () => 'Step done. Should I go on with the next step?'
  same.plan.next = { items: [item('Go on with the next step', 'approach', 'yes')] }
  await same.mode('on')
  await same.say('Do the steps')
  await same.settled(2)
  await vi.waitFor(
    () =>
      expect(notices(same.events).at(-1)).toBe('The Decider waits for you, because the agent said the same as before.'),
    { timeout: 10_000 },
  )
  expect(same.started()).toHaveLength(2)

  const many = await setup()
  many.plan.say = (_input, turn) => `Step ${turn + 1} done. Should I go on with the next step?`
  many.plan.next = { items: [item('Go on with the next step', 'approach', 'yes')] }
  await many.mode('on')
  await many.say('Do the steps')
  await many.settled(11)
  await vi.waitFor(
    () => expect(notices(many.events).at(-1)).toBe('The Decider went on 10 times in a row, so it waits for you now.'),
    { timeout: 10_000 },
  )
  expect(many.started().filter(({ byDecider }) => byDecider)).toHaveLength(10)
}, 120_000)

test('an end of a turn that asks nothing is not read, and off reads nothing', async () => {
  const { say, settled, mode, plan, runs } = await setup()
  plan.say = () => 'Done. The tests pass.'
  await mode('learn')
  await say('Fix the login')
  await settled(1)
  plan.say = () => ASKS
  await mode('off')
  await say('Fix the logout')
  await settled(2)
  expect(await runs()).toEqual([])
})

test('the answers about the end of a turn and the comparison are read from their JSON blocks', () => {
  expect(
    readDeciderNext(block({ items: [item('A', 'MERGE', 'yes', { confidence: 120 }), { ask: '', answer: 'x' }, 'no'] })),
  ).toEqual([
    {
      ask: 'A',
      topic: 'merge',
      answer: 'yes',
      confidence: 100,
      reason: 'Because of A.',
      evidence: [{ claim: 'The project has a readme', source: 'README.md:1' }],
      leave: null,
      merges: false,
    },
  ])
  expect(readDeciderNext(block({ items: [item('B', 'merge', 'yes', { merges: true })] }))?.[0]?.merges).toBe(true)
  expect(readDeciderNext(block({ items: [] }))).toEqual([])
  expect(readDeciderNext('no block')).toBeNull()
  expect(
    readDeciderCompare(
      block({
        items: [
          { user: 'ok', same: true },
          { user: null, same: null },
        ],
      }),
      2,
    ),
  ).toEqual([
    { user: 'ok', same: true },
    { user: null, same: null },
  ])
  expect(readDeciderCompare(block({ items: [{ user: 'ok', same: true }] }), 2)).toBeNull()
})
