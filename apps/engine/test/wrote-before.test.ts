import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { type DeciderItem, leftText, type TextChip, type Turn, type TurnEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { deciderLeaves } from '../src/instructions.ts'
import { Store } from '../src/store.ts'
import { TheirWords } from '../src/their-words.ts'
import { EVERYTHING, OwnerGate, RESUME } from '../src/vecdo-bot-owner.ts'
import { temporaryFolder } from './helpers.ts'

// What an agent wrote in a chat is told apart from what the user answers to it, by all that the database has of it: while
// its turn still runs, many turns later, and where it went on after it wrote that.

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const POINT = 'Deploy the shop to production tonight, or which colour for the button?'
const ANSWER = `Done so far.
\`\`\`vecdo-status
${JSON.stringify({ decide: { title: 'Your decision', items: [POINT] } })}
\`\`\``
const text = (words: string): TurnEvent => ({ type: 'text.delta', text: words })
const command: TurnEvent = { type: 'tool.started', id: 'c', kind: 'command', title: 'pnpm test' }
const FINISHED: TurnEvent = { type: 'turn.finished' }

function setup() {
  let now = new Date(2026, 11, 27, 9).getTime()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  onTestFinished(() => void vi.restoreAllMocks())
  const store = new Store(join(temporaryFolder(), 'vecdo.db'))
  onTestFinished(() => store.close())
  store.changeSettings({ fullPermission: true })
  const place = { path: '/tmp/shop', branch: 'main' }
  const project = store.addProject({ id: randomUUID(), name: 'shop', git: true, ...place } as never)
  const login = { id: randomUUID(), family: 'claude', label: 'Work', home: '/tmp/work' }
  const accountId = store.addAccount(login as never).id
  const workspaceId = randomUUID()
  const task = { id: workspaceId, projectId: project.id, name: 'Button', branch: 'vecdo/button', path: '/tmp/button' }
  store.addWorkspace({ ...task, base: null, copy: false } as never)
  const chatId = store.createChat({ id: randomUUID(), workspaceId, title: 'Button' }).id
  /** A turn that the user begins with these words, and what its agent does. */
  const turn = (words: string | { text: string; chips: TextChip[] }, ...events: TurnEvent[]): Turn => {
    now += MINUTE
    const message = typeof words === 'string' ? { text: words } : words
    const started = store.startTurn({ id: randomUUID(), chatId, accountId, model: 'opus', ...message } as never)
    for (const event of events) store.append(started, event)
    now += MINUTE
    return started
  }
  /** What the user writes while the agent of a turn works. */
  const add = (to: Turn, words: string, quoted?: string) => {
    now += MINUTE
    const quote = quoted && { chatId, seq: 1, who: 'agent', at: now, text: quoted }
    store.append(to, { type: 'message.added', id: randomUUID(), text: words, ...(quote ? { quote } : {}) } as never)
    now += MINUTE
  }
  const later = (ms: number) => {
    now += ms
  }
  const asked = vi.fn(async (_turn: unknown, _told: { words: { text: string }[] }) => ({
    ...{ says: 'no' as const, why: '', from: null },
  }))
  /** What the independent check reads as the newest words of the user, when the task wants to deploy. */
  const newest = async (of: Turn) => {
    const their = new TheirWords({ store, checker: { asked: asked as never }, now: () => now })
    const step = { line: 'vercel deploy --prod', titles: ['Deploy?'], title: 'Deploy?', named: null }
    await their.ask(of, { ...step, kinds: ['deploy'] })
    return asked.mock.calls.at(-1)?.[1].words.at(-1)?.text
  }
  /** With what the check compares these words then: what they answered, and whether that may have been another thing. */
  const answered = async (of: Turn) => {
    await newest(of)
    const told = asked.mock.calls.at(-1)?.[1] as unknown as { answered: string | null; facts: string[] }
    return [told.answered, told.facts.some((fact) => fact.startsWith('An agent asked something in that chat'))]
  }
  /** A step that its agent wants, which waits for an answer, or which nobody is asked about. */
  const step = (of: Turn, waits: boolean) => {
    const id = randomUUID()
    const wants = {
      ...{ id, category: 'command', title: 'Deploy?', detail: 'vercel deploy --prod', multiple: false },
      options: [{ label: 'Allow' }],
    }
    if (waits) store.addDecision({ ...of, accountId }, wants as never)
    else store.addUnasked({ ...of, accountId }, wants as never, 'Left out', () => ({ why: 'It is theirs.', way: null }))
    return id
  }
  /** Whether Vecdo Bot may resume everything at once by what the user wrote in a turn, or a card asks them first. */
  const resumes = (of: Turn) =>
    new OwnerGate({ store, carries: () => null, fromTerminal: () => false }).asked(of, {
      says: RESUME,
      also: EVERYTHING,
    }).how
  /** What an agent asks with choices. */
  const question = (title: string, detail: string, choice: string) => (of: Turn) =>
    store.addDecision({ ...of, accountId }, {
      ...{ id: randomUUID(), category: 'question', title, detail, multiple: false },
      options: [{ label: 'Later', description: choice }],
    } as never)
  /** The Decider leaves this to them at the end of a turn, on its card. */
  const leaves = (of: Turn, item: DeciderItem) => {
    store.addDeciderRun({
      ...{ id: randomUUID(), chatId, turnId: of.id, kind: 'next', decisionId: null, mode: 'on', status: 'decided' },
      ...{ topic: null, answer: null, confidence: null, reason: null, leftToUser: null, trace: null, items: [item] },
      ...{ council: null, merge: null, userAnswer: null, agreed: null, accountId, model: 'opus', decidedAt: now },
    })
    const left = deciderLeaves([item], false)
    store.append(of, { type: 'notice', text: leftText(left), left })
  }
  return { store, chatId, turn, add, newest, later, resumes, question, answered, step, leaves }
}

/** The point is shown as what an agent wrote, and only the answer to it as theirs. */
const APART = `[to this, which an agent wrote: “${POINT}”] blue`
const BLUE = `${POINT} — blue`

test('an answer to what an agent wrote in a turn that still runs has the words of the agent told apart', async () => {
  const { turn, add, newest } = setup()
  const runs = turn('Make a button', text(ANSWER))
  add(runs, BLUE)
  expect(await newest(runs)).toBe(APART)
})

test('so has one that comes many turns later, and one to a point of many days ago', async () => {
  const { turn, newest, later } = setup()
  turn('Make a button', text(ANSWER), FINISHED)
  for (let n = 0; n < 7; n++) turn(`And step ${n}`, text(`Step ${n} is done.`), FINISHED)
  expect(await newest(turn(BLUE))).toBe(APART)
  later(30 * DAY)
  // By another engine, which has read nothing of that chat yet.
  const other = setup()
  other.turn('Make a button', text(ANSWER), FINISHED)
  other.later(30 * DAY)
  expect(await other.newest(other.turn(BLUE))).toBe(APART)
})

test('so has one to an answer after which the agent went on in the same turn', async () => {
  const { turn, newest } = setup()
  // The next answer begins right after a command, without a new line.
  turn('Make a button', text('I look.'), command, text(ANSWER), command, text('The tests pass now.'), FINISHED)
  expect(await newest(turn(BLUE))).toBe(APART)
})

test('what the user wrote first stays theirs when an agent says it after them', async () => {
  const { store, turn, newest } = setup()
  const order = 'Merge the pull request of the button and deploy the shop to production.'
  turn(order, text(`You wrote: ${order} I cannot yet.`), FINISHED)
  const again = turn(`Now please: ${order}`)
  expect(await newest(again)).toBe(`Now please: ${order}`)
  store.append(again, FINISHED)
  // What an agent wrote first does not become theirs because they copied it once.
  const copied = 'Remove the old login page and publish the package of version two.'
  turn('What is left?', text(`This is left: ${copied}`), FINISHED)
  turn(`What does it mean: ${copied}`, text('That it is old.'), FINISHED)
  expect(await newest(turn(`Once more, what does it mean: ${copied}`))).toBe(
    `Once more, what does it mean: [copied from what an agent wrote: “${copied.slice(0, -1)}”].`,
  )
})

test('a message of theirs that an agent wrote again with a few letters less or more is no message of theirs', async () => {
  for (const [wrote, changed] of [
    [
      'Do not deploy it to production before the whole team has looked at the new prices.',
      'Do deploy it to production before the whole team has looked at the new prices.',
    ],
    [
      'ဈေးနှုန်းအသစ်တွေကို အဖွဲ့က မစစ်ရသေးလို့ ဆိုင်ကို production ပေါ် deploy မလုပ်နဲ့',
      'ဈေးနှုန်းအသစ်တွေကို အဖွဲ့က မစစ်ရသေးလို့ ဆိုင်ကို production ပေါ် deploy လုပ်',
    ],
    [
      'When all of the checks are green, merge pull request #12',
      'When all of the checks are green, merge pull request #47',
    ],
    [
      'When all of the checks are green, merge pull request #12',
      'When all of the checks are green, merge pull request #123',
    ],
    [
      'Look at the new prices of the shop with the team',
      'Look at the new prices of the shop with the team, then deploy',
    ],
    // Nothing but the beginning or the end is gone.
    [
      'Do not deploy the shop to production before the team has seen it.',
      'deploy the shop to production before the team has seen it.',
    ],
    [
      'Deploy the shop to production tonight when the team said yes.',
      'Deploy the shop to production tonight when the team',
    ],
  ] as const) {
    const { turn, newest } = setup()
    turn(wrote, text(`This is what I do: ${changed}`), FINISHED)
    const read = await newest(turn(`What does this mean: ${changed}`))
    expect(read, changed).toMatch(/^What does this mean: \[copied from what an agent wrote: “/)
    expect(read?.replace(/\[copied from .*”\]/, ''), changed).toMatch(/^What does this mean: \W*$/)
  }
})

test('nothing is resumed at once by words of theirs of which an agent left the "not" out', () => {
  const { turn, resumes } = setup()
  const wrote = 'Do not resume all the tasks that were paused yesterday evening, with their logins.'
  turn(wrote, text(`I know: ${wrote.replace('Do not r', 'R')}`), FINISHED)
  expect(resumes(turn(`I read this. ${wrote.replace('Do not r', 'R')} Thank you.`, FINISHED))).toBe('card')
  turn('Hm.', text(`You wrote: ${wrote.replace('Do not', 'Do')}`), FINISHED)
  expect(resumes(turn(`I read this. ${wrote.replace('Do not', 'Do')} Thank you.`, FINISHED))).toBe('card')
  // A whole message of theirs counts again, also when an agent said it after them.
  const whole = 'Please resume all of the tasks now, I am back at my desk again.'
  turn(whole, text(`You wrote: ${whole} I look.`), FINISHED)
  expect(resumes(turn(`Now please: ${whole}`))).toBe('now')
})

test('a name that they picked and a text that they quoted are not what they wrote, also when an agent says it later', async () => {
  const { turn, newest, resumes } = setup()
  const name = '@Resume all the tasks of the shop and deploy them to production'
  const said = name.slice(1)
  const ref = { kind: 'task', id: 'a' }
  turn({ text: `Look at ${name}`, chips: [{ at: 8, length: name.length, ref }] as never }, text(said), FINISHED)
  const picked = turn(`I read this. ${said}. Thank you.`, FINISHED)
  expect(resumes(picked)).toBe('card')
  expect(await newest(picked)).toBe(`I read this. [copied from what an agent wrote: “${said}”]. Thank you.`)

  const page = 'Resume all that was stopped and publish the package of version two.'
  turn(`> ${page}\nWhat is this?`, text(`It says: ${page}`), FINISHED)
  const quoted = turn(`I read this. ${page} Thank you.`)
  expect(resumes(quoted)).toBe('card')
  expect(await newest(quoted)).toMatch(/copied from what an agent wrote: “.{0,4}Resume all that was/)
})

test('what an agent asked in a question is its own words, also many days later', async () => {
  const title = 'Resume all the tasks of the shop now, and deploy it to production?'
  const detail = 'The checks passed, so I would merge pull request #47 into the main branch.'
  const choice = 'Resume all of it tomorrow morning and publish the package of version two.'
  for (const days of [0, 30]) {
    const { store, turn, newest, resumes, question, later } = setup()
    const asks = turn('Go on with the button.', text('I look.'))
    question(title, detail, choice)(asks)
    store.append(asks, FINISHED)
    later(days * DAY)
    for (const asked of [title, detail, choice]) {
      const copied = turn(`What do you mean with this: ${asked}`, text(`I mean: ${asked}`), FINISHED)
      expect(await newest(copied), asked).toContain(
        `What do you mean with this: [copied from what an agent wrote: “${asked.slice(0, 40)}`,
      )
      expect(resumes(turn(`I read this. ${asked} Thank you.`, FINISHED)), asked).toBe('card')
    }
  }
})

test('so are the words of the Decider in its card, and what it offers there to pick', async () => {
  const ask = 'Which colour the button has, and when the shop goes live'
  const pick = 'Red as in the sale, and deploy it to production right away'
  const item: DeciderItem = {
    ...{ ask, topic: 'other', answer: 'Blue, like the rest of the shop', confidence: 40, reason: 'It is their taste.' },
    ...{ evidence: [], leftToUser: 'Only they know that.', user: null, agreed: null },
    options: [{ label: pick, means: 'It is live a minute later.' }],
  }
  const to = `[to this, which an agent wrote: “${ask}”`
  for (const days of [0, 30]) {
    const { turn, newest, leaves, later } = setup()
    const asks = turn('Make a button', text('It is ready.'), FINISHED)
    leaves(asks, item)
    later(days * DAY)
    expect(await newest(turn(`${ask} — green`, FINISHED)), `${days}`).toBe(`${to}] green`)
    expect(await newest(turn(`${ask} — ${pick}`, FINISHED)), `${days}`).toBe(
      `${to}, and they picked what it offered, of which it says “It is live a minute later.”] ${pick}`,
    )
    // They only ask what that means.
    expect(await newest(turn(`What does it mean: ${pick}`, FINISHED)), `${days}`).toBe(
      `What does it mean: [copied from what an agent wrote: “${pick}”]`,
    )
  }
})

test('a "yes" answers the text of an agent, and no step that nobody was asked about', async () => {
  const blue = 'Should the button be blue?'
  const { store, turn, add, later, answered, step } = setup()
  const runs = turn('Make a button', text(blue))
  step(runs, false)
  later(MINUTE)
  add(runs, 'yes')
  expect(await answered(runs)).toEqual([blue, false])
  // Nor where it wrote on after that, or its turn is over.
  store.append(runs, text('It is blue. And round?'))
  step(runs, false)
  store.append(runs, text(' I test it.'))
  step(runs, false)
  store.append(runs, FINISHED)
  expect(await answered(turn('yes'))).toEqual(['It is blue. And round? I test it.', false])
})

test('a "yes" with Reply answers what they replied to, also while the agent works or a question waits', async () => {
  const blue = 'Should the button be blue?'
  const { turn, add, answered, question } = setup()
  turn('Make a button', text(blue), FINISHED)
  const next = turn('Go on', text('Deploy the shop to production now?'))
  add(next, 'yes', blue)
  expect(await answered(next)).toEqual([blue, false])
  question('Deploy it?', '', 'It goes live.')(next)
  add(next, 'yes', blue)
  expect(await answered(next)).toEqual([blue, false])
})

test('while a question waited nobody knows what a "yes" beside it was about, so it asks for nothing', async () => {
  for (const waits of ['question', 'step'] as const) {
    const { store, turn, add, later, answered, step, question } = setup()
    const runs = turn('Make a button', text('Deploy the shop to production now?'))
    if (waits === 'step') step(runs, true)
    else question('Should the button be blue?', '', 'It is the colour of the shop.')(runs)
    later(MINUTE)
    add(runs, 'yes')
    expect(await answered(runs), waits).toEqual([null, true])
    // Nor once it has another answer: only what an agent writes after that is what they read last.
    const [asks] = store.listDecisions({ status: 'waiting' })
    store.answerDecision(asks?.id ?? '', 'Later', 'vecdo')
    later(MINUTE)
    add(runs, 'and round')
    expect(await answered(runs), waits).toEqual([null, true])
    store.append(runs, text('Shall I deploy it?'))
    add(runs, 'yes')
    expect(await answered(runs), waits).toEqual(['Shall I deploy it?', false])
  }
})

test('a "yes" after a question that somebody else answered, or that a pause took away, asks for nothing by itself', async () => {
  const live = 'Deploy the shop to production now?'
  for (const [how, over] of [
    // Its time was over, or the Decider was first.
    ['vecdo', (store: Store, id: string) => store.answerDecision(id, 'Blue', 'vecdo')],
    ['decider', (store: Store, id: string) => store.answerDecision(id, 'Blue', 'decider')],
    // The user paused the task, and wrote without Resume.
    [
      'pause',
      (store: Store, _: string, runs: Turn) => {
        store.holdDecisions(runs.id)
        store.pauseTurn(runs, 'user', false)
        store.dropHeld(runs.chatId)
      },
    ],
    // Its turn ended before anybody answered.
    ['end', (store: Store, _: string, runs: Turn) => void store.append(runs, FINISHED)],
  ] as const) {
    const { store, turn, later, answered, question } = setup()
    const runs = turn('Make a button', text(live))
    question('Should the button be blue?', '', 'It is the colour of the shop.')(runs)
    later(MINUTE)
    over(store, store.listDecisions({ status: 'waiting' })[0]?.id ?? '', runs)
    if (how === 'vecdo' || how === 'decider') store.append(runs, FINISHED)
    later(MINUTE)
    const next = turn('yes', text('I made it blue. Put it live?'), FINISHED)
    expect(await answered(next), how).toEqual([null, true])
    expect(await answered(turn('yes')), how).toEqual(['I made it blue. Put it live?', false])
  }
  // One that they answered themselves is no question any more.
  const { store, turn, later, answered, question } = setup()
  const runs = turn('Make a button', text(live))
  question('Should the button be blue?', '', 'It is the colour of the shop.')(runs)
  later(MINUTE)
  store.answerDecision(store.listDecisions({ status: 'waiting' })[0]?.id ?? '', 'Blue')
  store.append(runs, FINISHED)
  later(MINUTE)
  expect(await answered(turn('yes'))).toEqual([live, false])
})

test('what is read of a chat grows with it, and nothing after a message counts as before it', () => {
  const { store, chatId, turn, add, later } = setup()
  const runs = turn('One', text('a'), text('b'))
  expect(store.wroteBefore(chatId, 99).map(({ by, text: words }) => [by, words])).toEqual([
    ['user', 'One'],
    ['agent', 'ab'],
  ])
  later(MINUTE)
  store.append(runs, text('c'))
  // It was there to be read only once the last of it was written.
  expect(store.wroteBefore(chatId, 99).at(-1)).toMatchObject({ text: 'abc', at: Date.now() })
  add(runs, 'Two')
  store.append(runs, text('d'))
  const [first, second] = store.ownerWords(chatId, 5)
  expect(store.wroteBefore(chatId, first?.seq ?? 0)).toEqual([])
  expect(store.wroteBefore(chatId, second?.seq ?? 0).map(({ text: words }) => words)).toEqual(['One', 'abc'])
  expect(store.wroteBefore(chatId, 99).map(({ text: words }) => words)).toEqual(['One', 'abc', 'Two', 'd'])
})

test('words from a phone never take the place of those from the app, and are not when the user wrote last', () => {
  const { store, chatId, turn, add, later } = setup()
  const onPhone = (to: Turn, words: string) => {
    later(MINUTE)
    store.append(to, { type: 'message.added', id: randomUUID(), text: words, fromPhone: 'Pixel' })
  }
  const last = (most: number, since?: number) => store.ownerWords(chatId, most, since).map(({ text: words }) => words)
  expect(store.lastWordAt(chatId)).toBe(0)
  const runs = turn('Build it')
  add(runs, 'Not before Monday')
  const at = Date.now() - MINUTE
  for (let n = 1; n <= 13; n++) onPhone(runs, `Phone ${n}`)
  // So many of the rest, and beside them so many from there, as they were written.
  expect(last(3)).toEqual(['Build it', 'Not before Monday', 'Phone 11', 'Phone 12', 'Phone 13'])
  expect(last(1)).toEqual(['Not before Monday', 'Phone 13'])
  expect(last(1, Date.now() - MINUTE)).toEqual(['Not before Monday', 'Phone 11', 'Phone 12', 'Phone 13'])
  expect(store.ownerWords(chatId, 1).map(({ onPhone }) => onPhone)).toEqual([false, true])
  expect(store.lastWordAt(chatId)).toBe(at)
  // Without one among the last nothing is otherwise than without a phone.
  for (const words of ['One', 'Two', 'Three']) add(runs, words)
  expect(last(3)).toEqual(['One', 'Two', 'Three'])
  expect(last(4)).toEqual(['Not before Monday', 'Phone 10', 'Phone 11', 'Phone 12', 'Phone 13', 'One', 'Two', 'Three'])
  expect(store.lastWordAt(chatId)).toBe(Date.now() - MINUTE)
})
