import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import {
  type AgentEvent,
  type ChatEvent,
  type DeciderRun,
  type LeftToYou,
  leftText,
  STATUS_FENCE,
} from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { isSameAsk } from '../src/asked-again.ts'
import { startEngine } from '../src/engine.ts'
import {
  ANSWERED_BEFORE,
  DECIDER_CHALLENGE_INSTRUCTIONS,
  DECIDER_COMPARE_INSTRUCTIONS,
  DECIDER_NEXT_INSTRUCTIONS,
  DECIDER_SKEPTIC_INSTRUCTIONS,
  deciderGoesOn,
  deciderNotNow,
  leftNext,
  readDeciderCompare,
  readDeciderNext,
} from '../src/instructions.ts'
import { addAccount, collect, connect, memorySecrets, newChat, temporaryFolder, timeLeft } from './helpers.ts'

// What an agent asks or offers at the end of its turn, which the Decider answers the way the user would.

const left = timeLeft()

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
    } as { items: object[] },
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
    /** Whether the worker uses a tool in its turns, by number. */
    works: (_turn: number): boolean => false,
    /** What the Decider waits for before it answers the end of a turn, like the user writing meanwhile. */
    thinking: null as Promise<void> | null,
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
        if (input.instructions === DECIDER_NEXT_INSTRUCTIONS) {
          await plan.thinking
          yield { type: 'text.delta', text: block(plan.next) }
        } else if (input.instructions === DECIDER_COMPARE_INSTRUCTIONS)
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
        } else {
          const turn = turns++
          if (plan.works(turn)) yield { type: 'tool.started', id: randomUUID(), kind: 'command', title: 'pnpm test' }
          yield { type: 'text.delta', text: plan.say(input, turn) }
        }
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
      { timeout: left() },
    )
    return (await runs())[0] as DeciderRun
  }
  const started = () => events.flatMap(({ event }) => (event.type === 'turn.started' ? [event] : []))
  const ends = () => events.filter(({ event }) => event.type === 'turn.finished').length
  const settled = (count: number) => vi.waitFor(() => expect(ends()).toBe(count), { timeout: left() })
  const mode = (to: 'off' | 'learn' | 'on') =>
    client.request('settings.set', { decider: { mode: to, dailyMax: 100, otherAgents: false } })
  return { client, plan, told, events, say, runs, thought, started, settled, mode }
}

const notices = (events: ChatEvent[]) =>
  events.flatMap(({ event }) => (event.type === 'notice' && event.text.startsWith('The Decider') ? [event.text] : []))

/** What the Decider left to the user, which the chat shows open, with its words. */
const lefts = (events: ChatEvent[]) =>
  events.flatMap(({ event }) => (event.type === 'notice' && event.left ? [{ ...event.left, text: event.text }] : []))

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
  await vi.waitFor(() => expect(notices(events)).toHaveLength(1), { timeout: left() })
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

test('after "Pause all" the Decider starts no task: what it decided goes on with "Resume all"', async () => {
  const { client, say, runs, thought, started, settled, mode, plan } = await setup()
  plan.next = { items: [item('Admin or mobile first', 'priority', 'admin first')] }
  plan.say = (_input, turn) => (turn === 0 ? ASKS : 'Admin panel is done. Nothing else to do.')
  let decide = () => {}
  plan.thinking = new Promise<void>((resolve) => (decide = resolve))
  await mode('on')
  await say('Build the login API')
  await settled(1)
  // It thinks about the end of the turn when the user pauses everything.
  await vi.waitFor(async () => expect((await runs())[0]?.status).toBe('thinking'), { timeout: left() })
  const paused = await client.request('pause.start', { id: randomUUID(), chatIds: null })
  expect(paused.all).not.toBeNull()
  decide()
  expect(await thought()).toMatchObject({ status: 'decided' })
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(started()).toHaveLength(1)

  await client.request('pause.resume', { id: randomUUID(), chatIds: null })
  await settled(2)
  expect(started()[1]).toMatchObject({ byDecider: true })
})

test('a turn that ends while everything is paused is looked at by the Decider only after "Resume all"', async () => {
  const { client, say, runs, thought, started, settled, mode, plan } = await setup()
  plan.next = { items: [item('Admin or mobile first', 'priority', 'admin first')] }
  plan.say = (_input, turn) => (turn === 0 ? ASKS : 'Admin panel is done. Nothing else to do.')
  await mode('on')
  // Nothing works, and from now on nothing starts by itself. What the user sends themselves does.
  await client.request('pause.start', { id: randomUUID(), chatIds: null })
  await say('Build the login API')
  await settled(1)
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(await runs()).toEqual([])
  expect(started()).toHaveLength(1)

  await client.request('pause.resume', { id: randomUUID(), chatIds: null })
  expect(await thought()).toMatchObject({ status: 'decided' })
  await settled(2)
  expect(started()[1]).toMatchObject({ byDecider: true })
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
  // It says once that it answers merging by itself from now on, and what it leaves to the user, at once.
  expect(notices(events)).toEqual([
    'The Decider answers "Merging pull requests" by itself from now on, as sure as you asked. You can pause it in the Decision Box.',
  ])
  const always = 'production, deleting, money and access are always yours.'
  const thing = (what: string, why: string, leaning: string) => ({
    ...{ what, why, leaning, reason: `Because of ${what}.`, sure: 90, options: [], point: null },
  })
  const left: LeftToYou = {
    items: [
      thing('Buy GitHub Pro for branch protection', always, 'not now'),
      thing('Delete the merged branches', always, 'yes'),
      thing('Show the new login page', 'you want to see the pages and choose yourself.', 'yes'),
    ],
    next: leftNext(true),
    decisionId: null,
  }
  expect(lefts(events)).toEqual([{ ...left, text: leftText(left) }])
})

test('what is left to the user only because it was not sure is told apart from what is theirs, also when asked again', async () => {
  const { say, started, settled, mode, plan, runs } = await setup()
  const unread = { evidence: [{ claim: 'The project has a readme', source: 'nowhere.md:1' }] }
  const items = (more: object = {}, look: object = {}) => [
    item('Which colour has the button', 'taste', 'grey', { confidence: 40, ...more }),
    item('Which font', 'taste', 'Inter', { evidence: [], ...more }),
    item('Where the logo goes', 'taste', 'left', { ...unread, ...more }),
    item('Delete the merged branches', 'data', 'yes', { confidence: 40, ...more }),
    item('Which look', 'taste', 'the first', {
      confidence: 40,
      leave: 'you want to see it yourself.',
      ...more,
      ...look,
    }),
  ]
  const kept = (run?: DeciderRun) => run?.items?.slice(0, 5).map((one) => [one.leftToUser, one.unsure === true])
  // What it decides itself starts the agent again, so that all of this is asked once more without a word of the user.
  plan.works = () => true
  plan.say = (_input, turn) => `Part ${turn + 1} is built. What about the look?`
  plan.next = { items: [...items(), item('Write the tests now', 'approach', 'yes')] }
  await mode('on')
  await say('Build the page')
  await vi.waitFor(() => expect(started()).toHaveLength(2), { timeout: left() })
  // Sure of all by then, it still leaves them, each for the reason from before. And of what is theirs a doubt is no word
  // that they do not mind: the last one does not name any more that they want to see it.
  const sure = { confidence: 99, evidence: item('', '', '').evidence }
  plan.next = { items: items(sure, { leave: undefined, confidence: 40 }) }
  await settled(2)
  await vi.waitFor(async () => expect((await runs()).filter(({ status }) => status !== 'thinking')).toHaveLength(2), {
    timeout: left(),
  })
  const [second, first] = await runs()
  expect(kept(first)?.map(([, unsure]) => unsure)).toEqual([true, true, true, false, false])
  expect(kept(first)?.every(([why]) => why !== null)).toBe(true)
  expect(kept(second)).toEqual(kept(first))
})

test('what the user said that they want to choose themselves it never answers for them, by whatever name it calls it', async () => {
  const { say, thought, started, settled, mode, plan, told } = await setup()
  const COLOUR = { text: 'Which colour for the button?', options: ['Blue', 'Green'], recommended: 'Blue', theirs: true }
  const RUNNER = { text: 'Which runner for the tests?', options: ['Vitest', 'Jest'], recommended: 'Vitest' }
  const status = JSON.stringify({ decide: { title: 'Your decision', items: [COLOUR, RUNNER] } })
  plan.say = (_input, turn) =>
    turn < 2 ? `Part ${turn + 1} is built.\n\n\`\`\`${STATUS_FENCE}\n${status}\n\`\`\`` : 'All done.'
  const whys = async () => (await thought()).items?.map(({ leftToUser }) => leftToUser)
  const MINE = 'you want to choose this yourself.'
  plan.next = { items: [item('Colour of the button', 'taste', 'blue', { point: 1 }), item('Font', 'taste', 'Inter')] }
  await mode('on')
  await say('Build the page')
  await settled(1)
  // The other one it may answer, and that begins: all that it does not name stays as its agent marked it.
  expect((await whys())?.[0]).toBe(MINE)
  const next = told.find(({ instructions }) => instructions === DECIDER_NEXT_INSTRUCTIONS)
  expect(next?.text).toContain(
    '1. Which colour for the button? (the user said that they want to choose this one themselves)',
  )
  expect(next?.text).toMatch(/\n2\. Which runner for the tests\?\n/)
  // It answers something that is none of the points, and does not name the one that is theirs: that may be it.
  plan.next = { items: [item('Blue or green', 'taste', 'blue'), item('Runner', 'approach', 'Vitest', { point: 2 })] }
  await vi.waitFor(() => expect(started()).toHaveLength(3), { timeout: left() })
  expect(await whys()).toEqual([MINE, null])
  expect(started()[2]?.text).toContain('Blue or green: the user decides this one')
})

test('what it leaves to the user shows everything to decide at once, with Reply where the agent named it', async () => {
  const { say, thought, events, started, settled, mode, plan, told } = await setup()
  const status = {
    done: ['The login API works'],
    // A note asks nothing, so it is none of the points.
    decide: {
      title: 'Your decision',
      items: ['Restart the Mac when you have time', 'Merge PR #12 into dev?', 'Which colour has the new button?'],
    },
  }
  plan.say = () => `Login API is done.\n\n\`\`\`${STATUS_FENCE}\n${JSON.stringify(status)}\n\`\`\``
  const options = [
    { label: 'Grey', means: 'Like the other buttons.' },
    { label: 'Ember', means: 'The colour of the brand, which only Send has now.' },
  ]
  plan.next = {
    items: [
      item('Colour of the new button', 'taste', 'grey', {
        leave: 'you asked to choose the look yourself.',
        options,
        point: 2,
      }),
      item('Something the status does not name', 'taste', 'yes', { leave: 'it is yours.', point: 7 }),
    ],
  }
  await mode('on')
  await say('Build the login API')
  await settled(1)
  expect(await thought()).toMatchObject({ status: 'advised' })
  // The Decider is told the points by number, and names the one it is.
  const next = told.find(({ instructions }) => instructions === DECIDER_NEXT_INSTRUCTIONS)
  expect(next?.text).toContain(
    'The points that the agent left to the user in its status, by number:\n1. Merge PR #12 into dev?\n2. Which colour has the new button?',
  )
  // Nothing was decided, so nothing goes on: the task waits for the user.
  expect(started()).toHaveLength(1)
  const [left] = lefts(events)
  expect(left?.next).toBe(leftNext(false))
  expect(left?.items).toEqual([
    {
      ...{ what: 'Colour of the new button', why: 'you asked to choose the look yourself.', leaning: 'grey' },
      ...{ reason: 'Because of Colour of the new button.', sure: 90, point: 'Which colour has the new button?' },
      options: [{ ...options[0], leaning: true }, options[1]],
    },
    {
      ...{ what: 'Something the status does not name', why: 'it is yours.', leaning: 'yes' },
      ...{ reason: 'Because of Something the status does not name.', sure: 90, point: null, options: [] },
    },
  ])
  expect(left?.text).toBe(
    [
      'Left to you:',
      '1. Colour of the new button',
      '   Why it is yours: you asked to choose the look yourself.',
      '   The Decider would answer: grey, 90% sure. Because of Colour of the new button.',
      '   Options:',
      "   - Grey (the Decider's answer): Like the other buttons.",
      '   - Ember: The colour of the brand, which only Send has now.',
      '2. Something the status does not name',
      '   Why it is yours: it is yours.',
      '   The Decider would answer: yes, 90% sure. Because of Something the status does not name.',
      'Next: The task waits for your answers, and the agent goes on with them.',
    ].join('\n'),
  )
})

test('when the user writes while it thinks, it leaves nothing to them under their reply', async () => {
  const { say, events, settled, mode, plan, runs } = await setup()
  const status = { decide: { title: 'Your decision', items: ['Buy GitHub Pro for branch protection?'] } }
  plan.say = (_input, turn) =>
    turn === 0 ? `Done.\n\n\`\`\`${STATUS_FENCE}\n${JSON.stringify(status)}\n\`\`\`` : 'Thanks, noted.'
  plan.next = { items: [item('Buy GitHub Pro', 'money', 'no', { leave: 'money is always yours.', point: 1 })] }
  let think = () => {}
  plan.thinking = new Promise((resolve) => {
    think = resolve
  })
  await mode('on')
  const { id: first } = await say('Protect the main branch')
  await vi.waitFor(async () => expect((await runs())[0]?.status).toBe('thinking'), { timeout: left() })
  // The user answers the agent's point themselves while the Decider still thinks about it.
  await say('No, not now')
  think()
  await settled(2)
  await vi.waitFor(async () => expect((await runs()).every(({ status }) => status !== 'thinking')).toBe(true), {
    timeout: left(),
  })
  expect(events.filter(({ turnId, event }) => turnId === first && event.type === 'notice' && event.left)).toEqual([])
})

test('what the council leaves open about a big thing goes to the user, and nothing goes on', async () => {
  // Only what nobody but the user can answer is theirs. The others are doubts of its own, see `unsure`.
  const cases = [
    [{ holds: false }, 'a claim did not hold when it was checked: The project has a readme', true],
    [
      {
        challenge: {
          questions: [{ by: 'user', question: 'Is dev the branch you use?', answer: '', open: true, item: 1 }],
        },
      },
      'only you can answer this: Is dev the branch you use?',
      false,
    ],
    [{ challenge: 'no block' }, 'the council could not question it.', true],
  ] as const
  for (const [change, why, isUnsure] of cases) {
    const { say, thought, started, settled, mode, plan, events } = await setup()
    plan.next = { items: [item('Merge PR #12 into dev', 'merge', 'yes')] }
    Object.assign(plan, change)
    await mode('on')
    await say('Build the login API')
    await settled(1)
    const run = await thought()
    expect(run, why).toMatchObject({ status: 'advised' })
    expect(run.items?.map(({ unsure }) => unsure === true)).toEqual([isUnsure])
    expect(started(), why).toHaveLength(1)
    expect(
      lefts(events).map(({ items, next }) => [items.map((thing) => [thing.what, thing.leaning, thing.why]), next]),
      why,
    ).toEqual([[[['Merge PR #12 into dev', 'yes', why]], leftNext(false)]])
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
    { timeout: left() },
  )
  expect(same.started()).toHaveLength(2)

  const many = await setup()
  many.plan.works = () => true
  many.plan.say = (_input, turn) => `Step ${turn + 1} done. Should I go on with the next step?`
  many.plan.next = { items: [item('Go on with the next step', 'approach', 'yes')] }
  await many.mode('on')
  await many.say('Do the steps')
  await many.settled(11)
  await vi.waitFor(
    () => expect(notices(many.events).at(-1)).toBe('The Decider went on 10 times in a row, so it waits for you now.'),
    { timeout: left() },
  )
  expect(many.started().filter(({ byDecider }) => byDecider)).toHaveLength(10)
}, 120_000)

// As it was on 2026-12-27, when the same three questions were asked and left to the user five times in five minutes, each
// time with a new turn: only the one that was "decided", for later, started the agent again.
const point = (text: string) => ({ text, options: ['တင်ပါ', 'မတင်သေးနဲ့'], recommended: 'တင်ပါ' })
const UPLOAD = '0.3 ကို GitHub (private repo) ရဲ့ main ပေါ် တင်ခွင့်ပြုမလား? commit တစ်ခု ထပ်တိုးရုံပါ။'
const FOLDER = '0.3 ကို Documents/VECTOR/VECTOR Font ဖိုလ်ဒါထဲ ထည့်ခွင့်ပြုမလား? ဘာမှ မဖျက်ပါ။'
const INSTALL = '0.3 ကို ဒီ Mac ရဲ့ ဖောင့်ဖိုလ်ဒါ (~/Library/Fonts) မှာပါ install လုပ်ပေးရမလား?'
const askThree = (turn: number, asks = [UPLOAD, FOLDER, INSTALL]) => {
  const status = { decide: { title: 'ဆုံးဖြတ်ရန်', items: asks.map(point) } }
  return `ဖောင့် 0.3 က အသင့်ပါ (${turn + 1})။ အောက်က မေးခွန်းတွေကို ဖြေပေးပါ။\n\n\`\`\`vecdo-status\n${JSON.stringify(status)}\n\`\`\``
}
const THREE = [
  item('0.3 ကို GitHub (private repo) ရဲ့ main ပေါ် တင်မလား', 'release', 'တင်ပါ', { point: 1 }),
  item('0.3 ကို Documents/VECTOR/VECTOR Font ဖိုလ်ဒါထဲ ထည့်မလား', 'data', 'ထည့်ပါ', { point: 2 }),
  item('0.3 ကို ဒီ Mac ရဲ့ ~/Library/Fonts မှာ install လုပ်မလား', 'scope', 'မလိုပါ', { point: 3, leave: 'ပိုင်ရှင် မခိုင်းထားပါ' }),
]
const LATER = item('Tech ရဲ့ စ နဲ့ ခ က အစွန်းလေးတွေကို နောက် round မှာ ပြင်မယ်', 'priority', 'အခု မလုပ်သေးနဲ့၊ နောက် round မှာ ပြင်ပါ')
const TENS = 400
const quiet = () => new Promise((resolve) => setTimeout(resolve, TENS))

test('when nothing of what it answers is to do now, no new turn starts and the user is asked once', async () => {
  const { client, say, thought, events, started, settled, mode, plan } = await setup()
  plan.say = (_input, turn) => askThree(turn)
  plan.next = { items: [...THREE, { ...LATER, now: false }] }
  await mode('on')
  await say('0.3 ကို ပြီးအောင် လုပ်ပါ')
  await settled(1)
  const run = await thought()
  await quiet()
  expect(started()).toHaveLength(1)
  expect(run).toMatchObject({ status: 'advised', leftToUser: 'Some of it is for the user.' })
  expect(run.items?.map(({ leftToUser }) => leftToUser !== null)).toEqual([true, true, true, false])
  // All three are the user's, in one card, and nothing of them is said to be allowed.
  expect(lefts(events).map(({ items, next }) => [items.map(({ point: at }) => at), next])).toEqual([
    [[UPLOAD, FOLDER, INSTALL], leftNext(false)],
  ])
  // What it answered is said once, so that the user knows that it was not done.
  expect(notices(events).filter((text) => text.includes('not started again'))).toEqual([deciderNotNow([LATER])])
  // The user writes, and what is asked then is answered anew.
  plan.next = { items: [item('Tests ထပ် run မလား', 'approach', 'run ပါ')] }
  plan.say = (_input, turn) => (turn === 1 ? 'Tests ထပ် run မလား?' : 'ပြီးပါပြီ။')
  await say('0.4 ကို စပါ')
  await settled(3)
  expect(started().map(({ byDecider }) => byDecider ?? false)).toEqual([false, false, true])
  expect((await client.request('decider.list', {}))[0]).toMatchObject({ status: 'decided' })
})

test('what it left to the user stays theirs when it is asked again in other words, and what it answered is not answered twice', async () => {
  const { say, events, started, settled, mode, plan, told, runs } = await setup()
  plan.say = (_input, turn) => askThree(turn)
  // It does not say that the fourth is for later, so the agent is started once more.
  plan.next = { items: [...THREE, LATER] }
  await mode('on')
  await say('0.3 ကို ပြီးအောင် လုပ်ပါ')
  await vi.waitFor(() => expect(started()).toHaveLength(2), { timeout: left() })
  // The same in other words, and now it is sure of all of them and would let the agent do them.
  const sure = { confidence: 99, now: true, topic: 'approach' }
  plan.next = {
    items: [
      { ...item('0.3 ကို GitHub (private repo) ရဲ့ main ပေါ် တင်ခွင့်ပြုမလား', 'approach', 'တင်ပါ'), ...sure },
      { ...item('ဖောင့်အသစ်ကို VECTOR ထဲ ကူးပေးရမလား', 'approach', 'ကူးပါ', { point: 2 }), ...sure },
      { ...item('ဖောင့်ကို စက်ထဲ သွင်းမလား', 'approach', 'သွင်းပါ', { again: 3 }), ...sure },
      { ...LATER, ...sure },
    ],
  }
  await settled(2)
  await vi.waitFor(async () => expect((await runs()).filter(({ status }) => status !== 'thinking')).toHaveLength(2), {
    timeout: left(),
  })
  await quiet()
  expect(started()).toHaveLength(2)
  const [second, first] = await runs()
  expect(first?.status).toBe('decided')
  expect(second?.status).toBe('advised')
  const whys = first?.items?.map(({ leftToUser }) => leftToUser) ?? []
  expect(whys.slice(0, 3).every((why) => why !== null)).toBe(true)
  expect(second?.items?.map(({ leftToUser }) => leftToUser)).toEqual([...whys.slice(0, 3), ANSWERED_BEFORE])
  expect(lefts(events)).toHaveLength(2)
  // It read what it had answered, and that nobody has decided the rest.
  const [asked, again] = told.filter(({ instructions }) => instructions === DECIDER_NEXT_INSTRUCTIONS)
  expect(asked?.text).not.toContain('What you answered in this task already')
  expect(again?.text).toContain('တင်မလား: you left it to the user, who has not decided it')
  expect(again?.text).toContain('ပြင်မယ်: you answered: အခု မလုပ်သေးနဲ့')
})

test('a new question beside those that were left to the user is answered, and the user is not shown the same card again', async () => {
  const { say, events, started, settled, mode, plan, told } = await setup()
  plan.works = () => true
  plan.say = (_input, turn) =>
    turn === 0 ? askThree(0) : turn === 1 ? askThree(1, [UPLOAD, 'Tests ကို အရင် run မလား?']) : 'ပြီးပါပြီ။'
  plan.next = { items: [...THREE.slice(0, 1), item('README ပြင်မလား', 'approach', 'ပြင်ပါ')] }
  await mode('on')
  await say('0.3 ကို ပြီးအောင် လုပ်ပါ')
  await vi.waitFor(() => expect(started()).toHaveLength(2), { timeout: left() })
  plan.next = { items: [...THREE.slice(0, 1), item('Tests ကို အရင် run မလား', 'approach', 'run ပါ', { point: 2 })] }
  await settled(3)
  expect(started().map(({ byDecider }) => byDecider ?? false)).toEqual([false, true, true])
  expect(lefts(events)).toHaveLength(1)
  // The agent still reads that the first is not allowed.
  const last = told.findLast(({ text }) => text.startsWith('The Decider answers in the place of the user'))
  expect(last?.text).toContain('main ပေါ် တင်မလား: the user decides this one, so do not do it yet.')
  expect(last?.text).toContain('Tests ကို အရင် run မလား: run ပါ')
})

test('two questions are the same with the same names in nearly the same words, or as the same point', () => {
  const same: [string, string][] = [
    ['0.3 ကို main ပေါ် တင်မလား', '0.3 ကို main ပေါ် တင်ခွင့်ပြုမလား?'],
    ['0.3 ကို ဒီ Mac ရဲ့ ~/Library/Fonts မှာ install လုပ်မလား', '0.3 ကို ဒီ Mac ရဲ့ ~/Library/Fonts မှာ install လုပ်ပေးရမလား'],
    ['Merge PR #12 into dev?', 'merge PR #12 into dev'],
  ]
  const other: [string, string][] = [
    ['0.3 ကို main ပေါ် တင်မလား', '0.4 ကို main ပေါ် တင်မလား'],
    ['0.3 ကို main ပေါ် တင်မလား', '0.3 ကို main ပေါ်က ဖျက်မလား'],
    ['Merge PR #12 into dev', 'Merge PR #12 into main'],
    ['Merge PR #12 into dev', 'Merge PR #13 into dev'],
    ['Go on with step 2', 'Go on with step 3'],
    ['README ကို ပြင်မလား', 'README ကို ဖျက်မလား'],
    ['Login စာမျက်နှာကို ပြင်မလား', 'Login ခလုတ်ကို ပြင်မလား'],
    ['?', '!'],
  ]
  for (const [one, two] of same) expect(isSameAsk({ ask: one }, { ask: two }), `${one} = ${two}`).toBe(true)
  for (const [one, two] of other) expect(isSameAsk({ ask: one }, { ask: two }), `${one} ≠ ${two}`).toBe(false)
  expect(isSameAsk({ ask: 'Upload it', point: UPLOAD }, { ask: 'Push 0.3', point: UPLOAD })).toBe(true)
  expect(isSameAsk({ ask: 'Upload it', point: UPLOAD }, { ask: 'Push 0.3', point: FOLDER })).toBe(false)
})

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
      options: [],
      point: null,
      now: true,
      again: null,
    },
  ])
  const again = readDeciderNext(block({ items: [item('B', 'merge', 'later', { now: false, again: 2 })] }))
  expect(again?.[0]).toMatchObject({ now: false, again: 2 })
  expect(readDeciderNext(block({ items: [item('B', 'merge', 'yes', { merges: true })] }))?.[0]?.merges).toBe(true)
  // The options with a label, and the number of a point of the status, or nothing.
  const options = [{ label: 'yes', means: 'It merges.' }, { label: '', means: 'nothing' }, 'no', { label: 'later' }]
  expect(readDeciderNext(block({ items: [item('C', 'merge', 'yes', { options, point: 2 })] }))?.[0]).toMatchObject({
    options: [
      { label: 'yes', means: 'It merges.' },
      { label: 'later', means: '' },
    ],
    point: 2,
  })
  for (const point of [0, 1.5, '2', -1])
    expect(readDeciderNext(block({ items: [item('D', 'merge', 'yes', { point })] }))?.[0]?.point).toBeNull()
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
