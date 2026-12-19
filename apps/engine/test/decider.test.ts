import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  type AgentEvent,
  type ChatEvent,
  DECIDER_DEFAULTS,
  type DeciderRun,
  type Decision,
  type LeftToYou,
  leftText,
} from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { asOption, found, sameAnswer, workSoFar } from '../src/decider.ts'
import { startEngine } from '../src/engine.ts'
import {
  DECIDER_CHALLENGE_INSTRUCTIONS,
  DECIDER_INSTRUCTIONS,
  DECIDER_SKEPTIC_INSTRUCTIONS,
  deciderAdvises,
  LEFT_QUESTION_NEXT,
  readDecider,
} from '../src/instructions.ts'
import { addAccount, collect, connect, isEnd, memorySecrets, newChat, temporaryFolder } from './helpers.ts'

/** What the Decider answers in a test, as its JSON block. */
type Verdict = Record<string, unknown>

const verdict = (changes: Verdict = {}): Verdict => ({
  problem: 'Which test runner the project uses',
  topic: 'approach',
  options: [
    { label: 'Vitest', from: 'agent', for: 'fast', against: 'new', reversible: true },
    { label: 'Jest', from: 'agent', for: 'known', against: 'slow', reversible: true },
    { label: 'Vitest now, Jest config kept', from: 'decider', for: 'safe', against: 'two tools', reversible: true },
  ],
  evidence: [{ claim: 'The project is new', source: 'README.md:1' }],
  assumptions: ['The agent ran the tests'],
  questions: [{ question: 'Did anyone ask for Jest?', answer: 'No' }],
  answer: 'Vitest',
  confidence: 90,
  reason: 'Vitest is the default now and the project has no tests yet.',
  tripwire: 'Tests that only run in Jest',
  ...changes,
})

const RUNNERS = [
  { label: 'Vitest (Recommended)', description: 'The new default' },
  { label: 'Jest', description: null },
]

/**
 * An engine whose worker asks what `question` says, and whose Decider answers with `decide`. `hold` keeps the Decider
 * thinking until it is stopped.
 */
async function setup() {
  const told: TurnInput[] = []
  const plan = {
    question: { title: 'Which test runner?', detail: null as string | null, options: RUNNERS, multiple: false },
    decide: verdict() as Verdict | string,
    /** What the second opinion of a council answers, after the Decider. The same as the Decider when `null`. */
    second: null as Verdict | null,
    challenge: {
      questions: [{ by: 'user', question: 'Did anyone ask for Jest?', answer: 'No.', open: false }],
    } as unknown,
    holds: true as boolean | null,
    hold: false,
  }
  /** How often the Decider was asked for the newest question: the second time is the second opinion. */
  let asked = 0
  const adapter: AgentAdapter = {
    ...echoAdapter(),
    keyPattern: /^sk-ant-[\w-]+$/,
    run(input) {
      told.push(input)
      let stop = () => {}
      const stopped = new Promise<void>((resolve) => (stop = resolve))
      const deciding = input.instructions === DECIDER_INSTRUCTIONS
      const block = (data: unknown) => `I looked at it.\n\n\`\`\`json\n${JSON.stringify(data, null, 2)}\n\`\`\``
      const events = async function* (): AsyncGenerator<AgentEvent> {
        yield { type: 'session.started', nativeSessionId: randomUUID() }
        if (input.instructions === DECIDER_CHALLENGE_INSTRUCTIONS) {
          yield {
            type: 'text.delta',
            text: typeof plan.challenge === 'string' ? plan.challenge : block(plan.challenge),
          }
          yield { type: 'turn.finished' }
          return
        }
        if (input.instructions === DECIDER_SKEPTIC_INSTRUCTIONS) {
          const claims = input.text.split('\n').filter((line) => /^\d+\. /.test(line)).length
          yield {
            type: 'text.delta',
            text: block({ checks: Array.from({ length: claims }, () => ({ holds: plan.holds, how: 'README.md:1' })) }),
          }
          yield { type: 'turn.finished' }
          return
        }
        if (deciding && asked++ > 0 && plan.second) {
          yield { type: 'text.delta', text: block(plan.second) }
          yield { type: 'turn.finished' }
          return
        }
        if (deciding) {
          if (plan.hold) {
            await stopped
            yield { type: 'turn.failed', reason: 'other', message: 'Stopped' }
            return
          }
          const words = typeof plan.decide === 'string' ? plan.decide : JSON.stringify(plan.decide, null, 2)
          yield { type: 'text.delta', text: `I looked at it.\n\n\`\`\`json\n${words}\n\`\`\`` }
          yield { type: 'turn.finished' }
          return
        }
        // What the user wanted instead of the Decider's answer: it changes it, and asks nothing.
        if (input.text.includes('I want this instead')) {
          yield { type: 'text.delta', text: 'Changed it.' }
          yield { type: 'turn.finished' }
          return
        }
        yield { type: 'tool.started', id: '1', kind: 'command', title: 'pnpm test' }
        asked = 0
        const answer = await Promise.race([input.ask(plan.question), stopped.then(() => null)])
        if (answer === null) return
        yield { type: 'text.delta', text: `Going on with ${answer}.` }
        yield { type: 'turn.finished' }
      }
      return { events: events(), stop }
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
  const { chat, workspace } = await newChat(client)
  const events = await collect(client, chat.id)
  const decisions: Decision[] = []
  client.onDecision((decision) => decisions.push(decision))
  let turns = 0
  /** Starts a turn and waits until its question is asked. */
  const ask = async (text = 'Set up the tests', by = accountId) => {
    const known = new Set(decisions.map(({ id }) => id))
    await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId: by, model: 'm1', text })
    turns++
    // Turned on, the Decider may have answered it already.
    const fresh = () => latest().find(({ id, category }) => category === 'question' && !known.has(id))
    await vi.waitFor(() => expect(fresh()).toBeDefined(), { timeout: 10_000 })
    return fresh() as Decision
  }
  /** The last state of each decision. */
  const latest = () => [...new Map(decisions.map((d) => [d.id, d])).values()]
  const runs = (): Promise<DeciderRun[]> => client.request('decider.list', { chatId: chat.id })
  /** Waits until the Decider is done with its newest run. */
  const thought = async () => {
    await vi.waitFor(async () => expect((await runs())[0]?.status).not.toBe('thinking'), { timeout: 10_000 })
    return (await runs())[0] as DeciderRun
  }
  const answer = (id: string, text: string) => client.request('decision.answer', { id, answer: text })
  /** Waits until every turn that started has ended, also those the engine started, like a correction. */
  const end = () =>
    vi.waitFor(
      () => {
        const started = events.filter(({ event }) => event.type === 'turn.started').length
        expect(events.filter(isEnd)).toHaveLength(Math.max(started, turns))
      },
      { timeout: 20_000 },
    )
  const mode = (to: 'off' | 'learn' | 'on', more = {}) =>
    client.request('settings.set', { decider: { mode: to, dailyMax: 100, otherAgents: false, ...more } })
  return { client, plan, told, events, accountId, workspace, ask, latest, runs, thought, answer, end, mode }
}

/** What the Decider told the user in the chat. */
const notices = (events: ChatEvent[]) =>
  events.flatMap(({ event }) => (event.type === 'notice' && event.text.startsWith('The Decider') ? [event.text] : []))

test('the Decider looks at the pictures of the choices: the copies that the user sees, which come with its request', async () => {
  const { plan, ask, mode, thought, told, answer, end } = await setup()
  const sheet = { id: randomUUID(), name: 'sheet.png', mediaType: 'image/png', size: 70 }
  plan.question.options = [
    { label: 'Sheet (Recommended)', description: null, picture: sheet },
    { label: 'Page', description: null },
  ] as typeof plan.question.options
  await mode('learn')
  const question = await ask('Draw the payment form')
  await thought()
  const decider = told.find(({ instructions }) => instructions === DECIDER_INSTRUCTIONS)
  const kept = expect.stringMatching(new RegExp(`[/\\\\]attachments[/\\\\]${sheet.id}[/\\\\]sheet\\.png$`))
  expect(decider?.attachments).toEqual([{ name: 'sheet.png', mediaType: 'image/png', size: 70, path: kept }])
  const path = decider?.attachments[0]?.path ?? ''
  expect(decider?.text).toContain(`1. Sheet (Recommended) (its picture: ${path})\n2. Page`)
  expect(decider?.text).toContain('The user sees each option with its picture')
  await answer(question.id, 'Page')
  await end()
})

/** What the Decider left to the user, which the chat shows open, with its words. */
const lefts = (events: ChatEvent[]) =>
  events.flatMap(({ event }) => (event.type === 'notice' && event.left ? [{ ...event.left, text: event.text }] : []))

test('off at first: nobody but the user answers', async () => {
  const { client, ask, runs, answer, end } = await setup()
  expect((await client.request('settings.get', {})).decider).toEqual(DECIDER_DEFAULTS)
  const question = await ask()
  await answer(question.id, 'Jest')
  await end()
  expect(await runs()).toEqual([])
})

test('while it learns, it answers only for itself, and tells after the user has answered', async () => {
  const { ask, mode, thought, answer, end, events, told, latest } = await setup()
  await mode('learn')
  const question = await ask('Set up the tests, the login is tester@example.com, Pa55word!')
  const run = await thought()
  expect(run).toMatchObject({ mode: 'learn', status: 'advised', topic: 'approach', answer: 'Vitest (Recommended)' })
  expect(run.trace?.evidence).toEqual([{ claim: 'The project is new', source: 'README.md:1', checked: true }])
  // Nothing is shown yet, so that its answer does not sway the user's, and the user is not kept waiting.
  expect(notices(events)).toEqual([])
  expect(latest().find(({ id }) => id === question.id)).toMatchObject({ status: 'waiting', deciding: false })
  const decider = told.find(({ instructions }) => instructions === DECIDER_INSTRUCTIONS)
  expect(decider).toMatchObject({ readOnly: true, session: null, writable: [], hub: null, model: 'm1' })
  expect(decider?.text).toContain('Which test runner?')
  expect(decider?.text).toContain('1. Vitest (Recommended) — The new default\n2. Jest')
  expect(decider?.text).toContain('tester@example.com, [hidden password]')
  expect(decider?.text).not.toContain('Pa55word!')
  expect(decider?.text).toContain('It ran:\n- pnpm test')
  // It may only look: a line that looks first and deletes after that is refused as a whole, with nobody to ask.
  const looks = { allowed: false, message: 'The Decider may only look.' }
  expect(await decider?.permit('git log -3 && psql -h db.prod.example.com -c "DROP TABLE users"')).toEqual(looks)
  expect(await decider?.permit('cat README.md; git push origin main && dropdb -h db.prod.example.com shop')).toEqual(
    looks,
  )
  expect(await decider?.permit('cat README.md && git log -3')).toEqual({ allowed: true })

  await answer(question.id, 'Vitest (Recommended)')
  await end()
  expect(notices(events)).toEqual(['The Decider would have answered the same: Vitest (Recommended).'])
  expect(await thought()).toMatchObject({ userAnswer: 'Vitest (Recommended)', agreed: true })
})

test('turned on, it answers by its own judgment, and leaves to the user what they said is theirs', async () => {
  const { client, ask, mode, thought, answer, end, events, latest, told, plan } = await setup()
  // How the user wants to be talked to, which its words follow.
  await client.request('context.write', { name: 'style.md', text: 'Always reply in Burmese\n' })
  // Without an option the agent recommends, the first time it sees such a question: its own judgment is enough.
  plan.question = {
    ...plan.question,
    options: RUNNERS.map((option) => ({ ...option, label: option.label.replace(' (Recommended)', '') })),
  }
  await mode('on')
  const first = await ask()
  expect(await thought()).toMatchObject({ status: 'decided', leftToUser: null })
  await end()
  expect(latest().find(({ id }) => id === first.id)).toMatchObject({
    ...{ status: 'answered', answer: 'Vitest', byDecider: true, byVecdo: false, deciding: false },
  })
  expect(notices(events)).toContain(
    'The Decider answered: Vitest. Vitest is the default now and the project has no tests yet.',
  )
  // Its own answer is no lesson about the user.
  expect((await thought()).userAnswer).toBeNull()
  const decider = told.find(({ instructions }) => instructions === DECIDER_INSTRUCTIONS)
  expect(decider?.text).toContain(
    'How the user wants to be talked to, also in your JSON block:\nAlways reply in Burmese',
  )

  // What the user said is theirs, it leaves to them, even when it is sure.
  plan.decide = verdict({ leave: 'you asked to choose the test runner yourself.' })
  const second = await ask()
  expect(await thought()).toMatchObject({
    status: 'advised',
    leftToUser: 'you asked to choose the test runner yourself.',
  })
  // Everything the user needs to decide, at once: why it is theirs, its own answer with its reasons, the options with
  // what each means, and what happens next.
  const left: LeftToYou = {
    items: [
      {
        ...{ what: 'Which test runner?', why: 'you asked to choose the test runner yourself.', leaning: 'Vitest' },
        ...{ reason: 'Vitest is the default now and the project has no tests yet.', sure: 90, point: null },
        options: [
          { label: 'Vitest', means: 'The new default', leaning: true },
          { label: 'Jest', means: '' },
        ],
      },
    ],
    next: LEFT_QUESTION_NEXT,
    decisionId: second.id,
  }
  expect(lefts(events).at(-1)).toEqual({ ...left, text: leftText(left) })
  expect(leftText(left)).toBe(
    [
      'Left to you: Which test runner?',
      'Why it is yours: you asked to choose the test runner yourself.',
      'The Decider would answer: Vitest, 90% sure. Vitest is the default now and the project has no tests yet.',
      'Options:',
      "- Vitest (the Decider's answer): The new default",
      '- Jest',
      'Next: The agent waits for your answer.',
    ].join('\n'),
  )
  expect(latest().find(({ id }) => id === second.id)).toMatchObject({ status: 'waiting', deciding: false })
  await answer(second.id, 'Jest')
  await end()
  expect(await thought()).toMatchObject({ userAnswer: 'Jest', agreed: false })
})

test('production, deleting, money and access are never its own; how the product behaves and looks it decides itself', async () => {
  const { ask, mode, thought, plan, answer, end, events } = await setup()
  await mode('on')
  // The topic is what the Decider understood the question is about, in any language, not a list of words. The commands
  // that follow an answer still ask the user when they matter.
  for (const topic of ['money', 'release', 'data', 'access'] as const) {
    plan.decide = verdict({ topic })
    const question = await ask()
    expect(await thought(), topic).toMatchObject({
      status: 'advised',
      topic,
      leftToUser: 'production, deleting, money and access are always yours.',
    })
    await answer(question.id, 'Jest')
    await end()
  }
  for (const topic of ['taste', 'scope'] as const) {
    plan.decide = verdict({ topic, answer: 'Jest' })
    await ask()
    expect(await thought(), topic).toMatchObject({ status: 'decided', topic, leftToUser: null })
    await end()
  }
  // When the agent recommended the answer it found itself, a lower certainty is enough.
  plan.decide = verdict({ topic: 'scope', confidence: 70 })
  await ask()
  expect(await thought()).toMatchObject({ status: 'decided', topic: 'scope', leftToUser: null })
  await end()
  expect(notices(events).at(-1)).toBe(
    'The Decider answered: Vitest (Recommended), as the agent recommended. Vitest is the default now and the project has no tests yet.',
  )
  // Not when it is very unsure.
  plan.decide = verdict({ topic: 'scope', confidence: 40 })
  const unsure = await ask()
  expect(await thought()).toMatchObject({ status: 'advised', leftToUser: 'it is 40% sure, and you asked for 80%.' })
  await answer(unsure.id, 'Jest')
  await end()
})

test('when it is not sure, or its reasons are not there, the user answers', async () => {
  const { ask, mode, thought, plan, workspace, answer, end } = await setup()
  await mode('on')
  const asked = async () => {
    const question = await ask()
    const run = await thought()
    await answer(question.id, 'Vitest')
    await end()
    return run
  }
  plan.decide = verdict({ confidence: 55 })
  expect(await asked()).toMatchObject({ status: 'advised', leftToUser: 'it is 55% sure, and you asked for 80%.' })
  plan.decide = verdict({ evidence: [{ claim: 'It is in the config', source: 'src/missing.ts:12' }] })
  const missing = await asked()
  expect(missing).toMatchObject({ status: 'advised', leftToUser: 'not all of its reasons could be found.' })
  expect(missing.trace?.evidence[0]?.checked).toBe(false)
  plan.decide = verdict({ evidence: [] })
  expect(await asked()).toMatchObject({ leftToUser: 'it gave no reasons that can be checked.' })
  plan.decide = 'no block at all'
  expect(await asked()).toMatchObject({ status: 'failed', leftToUser: 'It found no answer.' })
  // With the reasons in place, it decides.
  mkdirSync(join(workspace.path, 'src'))
  writeFileSync(join(workspace.path, 'src/config.ts'), 'a\nb\nc\n')
  plan.decide = verdict({ evidence: [{ claim: 'It is in the config', source: 'src/config.ts:3' }] })
  await ask()
  expect(await thought()).toMatchObject({ status: 'decided' })
})

test('a big answer is questioned first: by a second opinion, by questions from three sides, and by a doubter', async () => {
  const { ask, mode, thought, plan, told, latest, end, answer } = await setup()
  await mode('on')
  // Not very sure: big enough for a council.
  plan.decide = verdict({ confidence: 85 })
  const question = await ask()
  const run = await thought()
  expect(run).toMatchObject({ status: 'decided' })
  expect(run.council).toEqual({
    second: { accountId: run.accountId, model: 'm1', answer: 'Vitest (Recommended)', agreed: true },
    questions: [{ by: 'user', question: 'Did anyone ask for Jest?', answer: 'No.', open: false, item: null }],
    checks: [{ claim: 'The project is new', holds: true, how: 'README.md:1', item: null }],
    verdict: null,
  })
  await end()
  expect(latest().find(({ id }) => id === question.id)).toMatchObject({ byDecider: true })
  const [first, second] = told.filter(({ instructions }) => instructions === DECIDER_INSTRUCTIONS)
  // The second opinion and the doubter do not see the answer.
  expect(second?.text).toBe(first?.text)
  const skeptic = told.find(({ instructions }) => instructions === DECIDER_SKEPTIC_INSTRUCTIONS)
  expect(skeptic?.text).toBe('The claims:\n1. The project is new')
  const challenge = told.find(({ instructions }) => instructions === DECIDER_CHALLENGE_INSTRUCTIONS)
  expect(challenge?.text).toContain('Answer: Vitest (Recommended)')
  expect(challenge).toMatchObject({ readOnly: true, hub: null, writable: [] })

  // A second opinion that differs leaves it to the user.
  plan.second = verdict({ answer: 'Jest' })
  const differs = await ask()
  expect(await thought()).toMatchObject({
    status: 'advised',
    leftToUser: 'a second opinion answered differently: Jest.',
  })
  await answer(differs.id, 'Vitest')
  await end()
})

test('the council asks agents of other families only when the user allows it, and never a key', async () => {
  const { client, ask, mode, thought, plan, told } = await setup()
  const codex = await addAccount(client, 'codex', 'Other', temporaryFolder())
  await client.request('account.check', { id: codex })
  await client
    .request('account.add', {
      ...{ id: randomUUID(), family: 'antigravity', label: 'Key' },
      key: { secret: 'sk-ant-api03-test-key', budget: 5 },
    })
    .catch(() => null)
  plan.decide = verdict({ confidence: 85 })
  await mode('on', { otherAgents: true })
  await ask()
  await thought()
  const families = (instructions: string) =>
    told.filter((input) => input.instructions === instructions).map(({ account }) => account.family)
  expect(families(DECIDER_INSTRUCTIONS)).toEqual(['claude', 'codex'])
  expect(families(DECIDER_SKEPTIC_INSTRUCTIONS)).toEqual(['codex'])
  expect(families(DECIDER_CHALLENGE_INSTRUCTIONS)).toEqual(['claude'])
  expect(told.every(({ account }) => account.kind === 'login')).toBe(true)
})

test('the user chooses who thinks and who gives the second opinion, never a key, and the others stay as they are', async () => {
  const { client, ask, mode, thought, told, end, accountId } = await setup()
  const thinker = await addAccount(client, 'codex', 'Thinker', temporaryFolder())
  const second = await addAccount(client, 'claude', 'Second', temporaryFolder())
  const key = randomUUID()
  await client.request('account.add', {
    ...{ id: key, family: 'claude', label: 'Key' },
    key: { secret: 'sk-ant-api03-test-key', budget: 5 },
  })
  // A key costs money for every decision.
  await expect(mode('on', { thinker: { accountId: key, model: 'm2' } })).rejects.toThrow(/API key/)
  await expect(mode('on', { second: { accountId: key, model: 'm2' } })).rejects.toThrow(/API key/)
  await mode('on', { thinker: { accountId: thinker, model: 'c1' }, depth: 'deep' })
  // One choice leaves the others as they are.
  await client.request('settings.set', { decider: { second: { accountId: second, model: 's1' } } })
  expect((await client.request('settings.get', {})).decider).toMatchObject({
    ...{ mode: 'on', depth: 'deep', thinker: { accountId: thinker, model: 'c1' } },
    second: { accountId: second, model: 's1' },
  })
  await ask()
  const run = await thought()
  expect(run).toMatchObject({ status: 'decided', accountId: thinker, model: 'c1' })
  expect(run.council?.second).toMatchObject({ accountId: second, model: 's1', agreed: true })
  const by = (instructions: string) =>
    told.filter((input) => input.instructions === instructions).map(({ account, model }) => `${account.label} ${model}`)
  expect(by(DECIDER_INSTRUCTIONS)).toEqual(['Thinker c1', 'Second s1'])
  expect(by(DECIDER_SKEPTIC_INSTRUCTIONS)).toEqual(['Second s1'])
  expect(by(DECIDER_CHALLENGE_INSTRUCTIONS)).toEqual(['Thinker c1'])
  await end()
  // Without the account it chose, the agent that asked thinks, which the user chose for the task.
  await client.request('account.remove', { id: thinker })
  await ask('And the linter')
  expect(await thought()).toMatchObject({ accountId, model: 'm1' })
  await end()
})

test("how deeply it thinks and how sure it has to be are the user's choice", async () => {
  const { ask, mode, thought, plan, told, end, answer } = await setup()
  const councils = () => told.filter(({ instructions }) => instructions === DECIDER_CHALLENGE_INSTRUCTIONS).length
  await mode('on', { depth: 'quick', sure: 90 })
  // Not what the agent recommended, so that only its own bar counts.
  plan.decide = verdict({ confidence: 85, answer: 'Jest' })
  const unsure = await ask()
  expect(await thought()).toMatchObject({ status: 'advised', leftToUser: 'it is 85% sure, and you asked for 90%.' })
  await answer(unsure.id, 'Jest')
  await end()
  // Quick: even an answer that is not very sure is given without a council.
  await mode('on', { sure: 80 })
  await ask('Again')
  expect(await thought()).toMatchObject({ status: 'decided', council: null })
  await end()
  expect(councils()).toBe(0)
  // Deep: even a very sure one is questioned first.
  await mode('on', { depth: 'deep' })
  plan.decide = verdict({ confidence: 97 })
  await ask('And the linter')
  const deep = await thought()
  expect(deep).toMatchObject({ status: 'decided', council: { verdict: null } })
  await end()
  expect(councils()).toBe(1)
})

test('the user rates an answer: 👍 counts as the same, 👎 tells the agent what they wanted and counts as not', async () => {
  const { client, ask, mode, thought, end, events } = await setup()
  await mode('on')
  await ask()
  const decided = await thought()
  expect(decided.status).toBe('decided')
  await end()
  const before = events.filter(({ event }) => event.type === 'turn.started').length
  const rated = await client.request('decider.rate', {
    id: decided.id,
    rating: 'down',
    wanted: 'Jest',
    why: 'We use Jest at work',
  })
  expect(rated).toMatchObject({
    rating: 'down',
    wanted: 'Jest',
    why: 'We use Jest at work',
    agreed: false,
    userAnswer: 'Jest',
  })
  expect(rated.ratedAt).toEqual(expect.any(Number))
  // The agent went on with the Decider's answer, so it hears what the user wanted instead, as their message.
  await vi.waitFor(() => expect(events.filter(({ event }) => event.type === 'turn.started').length).toBe(before + 1), {
    timeout: 10_000,
  })
  const told = events.flatMap(({ event }) => (event.type === 'turn.started' ? [event] : [])).at(-1)
  expect(told?.text).toBe(
    'The Decider answered "Which test runner?" in my place, but I want this instead: Jest\nWhy: We use Jest at work\nChange what you did with its answer.',
  )
  expect(told?.byDecider).toBeUndefined()
  // Its words are not all the user's, so nothing is learned about the user from them.
  expect(told?.byCorrection).toBe(true)

  // 👍 on what it only advised counts for nothing more than the user's own answer, and needs no message.
  await mode('learn')
  const question = await ask('And the linter')
  const advised = await thought()
  await client.request('decision.answer', { id: question.id, answer: 'Vitest' })
  const up = await client.request('decider.rate', { id: advised.id, rating: 'up' })
  expect(up).toMatchObject({ rating: 'up', wanted: null, agreed: true, userAnswer: 'Vitest' })
})

test('a 👎 with what the user wanted and why becomes a lesson of the project, read until it is forgotten', async () => {
  const { client, ask, mode, thought, end, told, answer, events } = await setup()
  await mode('on')
  await ask()
  const decided = await thought()
  await end()
  await client.request('decider.rate', { id: decided.id, rating: 'down', wanted: 'Jest', why: 'We use Jest at work' })
  // The agent hears what the user wanted in a turn of its own.
  await vi.waitFor(() => expect(events.filter(({ event }) => event.type === 'turn.finished')).toHaveLength(2), {
    timeout: 10_000,
  })
  const [lesson] = await client.request('decider.lessons', {})
  expect(lesson).toMatchObject({
    text: 'About "Which test runner?", the user did not want "Vitest (Recommended)", but "Jest", because: We use Jest at work',
    runId: decided.id,
    projectId: expect.any(String),
  })
  const latest = () => told.filter(({ instructions }) => instructions === DECIDER_INSTRUCTIONS).at(-1)?.text ?? ''
  await mode('learn')
  const next = await ask('And the end-to-end tests')
  await thought()
  expect(latest()).toContain(`What the user taught you before, the newest first.`)
  expect(latest()).toContain(`- ${lesson?.text}`)
  await answer(next.id, 'Jest')
  await end()

  await client.request('decider.forget', { id: lesson?.id ?? '' })
  expect(await client.request('decider.lessons', {})).toEqual([])
  await ask('And the unit tests')
  await thought()
  expect(latest()).not.toContain('taught you')
})

test('it tells the user once when it answers a kind of question by itself, and a paused kind goes back to them', async () => {
  const { client, ask, mode, thought, end, events } = await setup()
  await mode('on')
  for (let n = 0; n < 2; n++) {
    await ask()
    expect(await thought()).toMatchObject({ status: 'decided' })
    await end()
  }
  const learned = notices(events).filter((text) => text.includes('by itself from now on'))
  expect(learned).toEqual([
    'The Decider answers "How to build something" by itself from now on, as sure as you asked. You can pause it in the Decision Box.',
  ])
  const approach = (await client.request('decider.topics', {})).find(({ topic }) => topic === 'approach')
  expect(approach).toMatchObject({ earnedAt: expect.any(Number), paused: false })
  expect(await client.request('decider.pause', { topic: 'approach', paused: true })).toMatchObject({ paused: true })
  await ask()
  expect(await thought()).toMatchObject({
    status: 'advised',
    leftToUser: 'you asked it to leave this kind of question to you.',
  })
})

test('an agent with a key gets no Decider, which would cost money, and a day has a limit', async () => {
  const { client, ask, mode, thought, events, runs, answer, end } = await setup()
  await mode('learn', { dailyMax: 1 })
  const key = (await client.request('account.add', {
    ...{ id: randomUUID(), family: 'claude', label: 'Key' },
    key: { secret: 'sk-ant-api03-test-key', budget: 5 },
  })) as { id: string }
  client.onDecision(({ id, status, category }) => {
    if (status === 'waiting' && category === 'spend') void answer(id, 'Spend up to $5.00')
  })
  const byKey = await ask('Set up the tests', key.id)
  expect(await thought()).toMatchObject({ status: 'skipped', leftToUser: expect.stringMatching(/API key/) })
  await answer(byKey.id, 'Jest')
  await end()

  const first = await ask()
  await thought()
  await answer(first.id, 'Jest')
  await end()
  const second = await ask()
  expect(await thought()).toMatchObject({ status: 'skipped', leftToUser: 'It made its 1 decisions for today.' })
  await answer(second.id, 'Jest')
  await end()
  const third = await ask()
  await answer(third.id, 'Jest')
  await end()
  const limits = notices(events).filter((text) => text.includes('for today'))
  expect(limits).toEqual([
    'The Decider has made its 1 decisions for today, so it leaves the rest to you until tomorrow.',
  ])
  expect((await runs()).filter(({ status }) => status === 'skipped')).toHaveLength(3)
})

test('a stopped turn stops the Decider', async () => {
  const { client, ask, mode, thought, plan, latest } = await setup()
  await mode('on')
  plan.hold = true
  const question = await ask()
  await vi.waitFor(() => expect(latest().find(({ id }) => id === question.id)?.deciding).toBe(true), {
    timeout: 10_000,
  })
  await client.request('turn.stop', { id: question.turnId })
  expect(await thought()).toMatchObject({ status: 'failed', leftToUser: 'It did not finish.' })
})

test('the answer of the Decider is read from its last JSON block', () => {
  const block = (data: unknown) => `Thinking.\n\n\`\`\`json\n${JSON.stringify(data)}\n\`\`\``
  expect(readDecider(block(verdict({ confidence: 140, topic: 'Approach' })))).toMatchObject({
    ...{ answer: 'Vitest', confidence: 100, topic: 'approach' },
    evidence: [{ claim: 'The project is new', source: 'README.md:1' }],
  })
  expect(readDecider(`${block(verdict({ answer: 'Jest' }))}\n${block(verdict())}`)?.answer).toBe('Vitest')
  expect(readDecider(`Here: ${JSON.stringify(verdict({ options: 'many' }))}`)).toMatchObject({ options: [] })
  expect(readDecider(block(verdict({ answer: ' ' })))).toBeNull()
  expect(readDecider('```json\n{ not json\n```')).toBeNull()
})

test('answers name the options as the agent wrote them, and are compared like that', () => {
  const question = {
    options: [
      { label: 'Vitest (Recommended)', description: null },
      { label: 'Jest', description: null },
      { label: 'Mocha', description: null },
    ],
    multiple: false,
  } as Decision
  expect(asOption('vitest', question)).toBe('Vitest (Recommended)')
  expect(asOption('Use both', question)).toBe('Use both')
  expect(sameAnswer('Vitest', 'Vitest (Recommended)', question)).toBe(true)
  expect(sameAnswer('Vitest', 'Jest', question)).toBe(false)
  expect(sameAnswer('Vitest', 'Vitest, but keep the Jest config', question)).toBeNull()
  expect(sameAnswer('keep it', 'Keep  it', question)).toBe(true)
  const several = { ...question, multiple: true }
  expect(asOption('jest, mocha', several)).toBe('Jest, Mocha')
  expect(sameAnswer('Mocha, Jest', 'Jest, Mocha', several)).toBe(true)
  expect(sameAnswer('Jest', 'Jest, Mocha', several)).toBe(false)
})

test('Vecdo checks the files and lines that the Decider names', () => {
  const cwd = temporaryFolder()
  mkdirSync(join(cwd, 'app/(home)'), { recursive: true })
  writeFileSync(join(cwd, 'app/(home)/page.tsx'), 'one\ntwo\n')
  mkdirSync(join(cwd, '.context/project'), { recursive: true })
  writeFileSync(join(cwd, '.context/project/decisions.md'), '# Decisions\n')
  expect(found(cwd, 'app/(home)/page.tsx:2')).toBe(true)
  expect(found(cwd, '`app/(home)/page.tsx`#L1')).toBe(true)
  expect(found(cwd, 'app/(home)/page.tsx:40')).toBe(false)
  expect(found(cwd, 'app/missing.ts:1')).toBe(false)
  expect(found(cwd, '../outside.ts:1')).toBe(false)
  expect(found(cwd, 'decisions.md, the newest entry')).toBe(true)
  expect(found(cwd, 'brief.md')).toBe(false)
  expect(found(cwd, 'what the user said yesterday')).toBeNull()
})

test('the Decider hears what the agent did before it asked', () => {
  const said = workSoFar([
    ...Array.from({ length: 12 }, (_, n) => ({
      type: 'tool.started' as const,
      id: `${n}`,
      kind: 'command' as const,
      title: `step ${n}`,
    })),
    { type: 'text.delta', text: 'The tests ' },
    { type: 'text.delta', text: 'need a runner.' },
  ])
  expect(said).toBe(
    `It ran:\n${Array.from({ length: 10 }, (_, n) => `- step ${n + 2}`).join('\n')}\n\nIt said:\nThe tests need a runner.`,
  )
})

test('a question that takes more than one option says so, with each option of the answer marked', () => {
  const question = {
    id: randomUUID(),
    title: 'Which checks?',
    options: [
      { label: 'Lint', description: 'Biome' },
      { label: 'Types', description: null },
      { label: 'Tests', description: 'Vitest' },
    ],
    multiple: true,
  }
  const left = deciderAdvises(
    question,
    { text: 'Lint, Tests', options: ['Lint', 'Tests'] },
    'Both run in CI.',
    75,
    'yours.',
  )
  expect(left).toMatchObject({ decisionId: question.id, multiple: true })
  expect(left.items[0]?.options).toEqual([
    { label: 'Lint', means: 'Biome', leaning: true },
    { label: 'Types', means: '' },
    { label: 'Tests', means: 'Vitest', leaning: true },
  ])
  // One that takes one option says nothing of it, like before.
  expect(
    deciderAdvises({ ...question, multiple: false }, { text: 'Lint', options: ['Lint'] }, '', 75, 'x'),
  ).not.toHaveProperty('multiple')
})

test('found verifies daily memory log sources in .context/project/memory', () => {
  const dir = temporaryFolder()
  expect(found(dir, 'memory/2026-12-15.md')).toBe(false)
  mkdirSync(join(dir, '.context', 'project', 'memory'), { recursive: true })
  writeFileSync(join(dir, '.context', 'project', 'memory', '2026-12-15.md'), '# Memory — 2026-12-15\n')
  expect(found(dir, 'memory/2026-12-15.md')).toBe(true)
})
