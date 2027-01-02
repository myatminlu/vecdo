import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type ChatEvent, leftText, type TurnEvent } from '@vecdo/protocol'
import type { ReactElement } from 'react'
import { afterEach, beforeAll, expect, test } from 'vitest'
import type { CardLeft, CardSource, Carried } from '../src/renderer/task/left.ts'
import { transcript } from '../src/renderer/task/transcript.ts'
import { dispatch, FakeEvent, type HTMLElement, type HTMLTextAreaElement, installDom, textOf } from './dom.ts'

// The card of what is left to the user, drawn by react-dom in a small DOM, as the independent review of PR #166 drew
// it: what the user sees, and what goes to the agent, when they click, type and sign in.

const dom = installDom()
// Loaded once the DOM is there, which react-dom looks for when it loads.
let React: typeof import('react')
let client: typeof import('react-dom/client')
let LeftCard: typeof import('../src/renderer/task/LeftCard.tsx').LeftCard
let store: typeof import('../src/renderer/task/left-answers.ts')

beforeAll(async () => {
  React = await import('react')
  client = await import('react-dom/client')
  LeftCard = (await import('../src/renderer/task/LeftCard.tsx')).LeftCard
  store = await import('../src/renderer/task/left-answers.ts')
})

const roots: { unmount: () => void }[] = []
afterEach(() => {
  for (const root of roots.splice(0)) React.act(() => root.unmount())
  // Frames that a test left, like the focus after Change, run now, on cards that are gone, and not in the next test.
  dom.frames()
  dom.document.activeElement = dom.document.body
})

function mount(element: ReactElement) {
  const container = dom.document.createElement('div')
  dom.document.body.appendChild(container)
  const root = client.createRoot(container as unknown as Element)
  roots.push(root)
  React.act(() => root.render(element))
  return {
    container,
    render: (next: ReactElement) => React.act(() => root.render(next)),
    text: () => textOf(container),
  }
}

type Props = Parameters<typeof LeftCard>[0]
const card = (props: Props) => React.createElement(LeftCard, props)
const strict = (element: ReactElement) => React.createElement(React.StrictMode, null, element)
const both = (...elements: (ReactElement | false)[]) => React.createElement(React.Fragment, null, ...elements)

const buttons = (container: HTMLElement) => container.all().filter((element) => element.localName === 'button')
function button(container: HTMLElement, words: string): HTMLElement {
  const found = buttons(container).find((element) => element.textContent.includes(words))
  if (!found) throw new Error(`no button "${words}" in:\n${textOf(container)}`)
  return found
}
/** What the mark of what goes on says to who points at it and who hears the screen. */
const mark = (container: HTMLElement) =>
  container
    .all()
    .find((element) => element.getAttribute('role') === 'img' && element.hasAttribute('title'))
    ?.getAttribute('aria-label')
const click = (element: HTMLElement) => React.act(() => void dispatch(element, new FakeEvent('click')))
function dot(container: HTMLElement, n: number) {
  const found = container.all().filter((element) => element.hasAttribute('data-dot'))[n]
  if (!found) throw new Error('no dot')
  return found
}
function field(container: HTMLElement) {
  const found = container.querySelector('textarea') as HTMLTextAreaElement | null
  if (!found) throw new Error(`no field in:\n${textOf(container)}`)
  return found
}
function type(container: HTMLElement, words: string) {
  const place = field(container)
  React.act(() => {
    place.value = words
    dispatch(place, new FakeEvent('input'))
  })
  return place
}
const enter = (container: HTMLElement) =>
  React.act(() => void dispatch(field(container), new FakeEvent('keydown', { key: 'Enter' })))
/** Lets what waits for a promise go on, like the end of a sign-in. */
const settle = () => React.act(async () => {})

function deferred() {
  let resolve: () => void = () => {}
  let reject: (error: Error) => void = () => {}
  const promise = new Promise<void>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

const FIGMA = 'Figma ကို Vecdo ကနေ sign in လုပ်ပေးပါ'
const PRICE = 'Unit price ပေါင်းနည်း'
/** The agent's points: a sign-in, and a choice. */
const agentCard = (signIn: string | null): CardLeft => ({
  items: [
    {
      ...{ what: FIGMA, why: '', leaning: null, reason: '', sure: null },
      ...{ options: [], point: FIGMA, url: null, signIn },
    },
    {
      ...{ what: PRICE, why: '', leaning: 'Unit price × qty', reason: '', sure: null },
      options: [
        { label: 'Unit price × qty', means: '', leaning: true },
        { label: 'Total ပဲ', means: '' },
      ],
      ...{ point: PRICE, url: null, signIn: null },
    },
  ],
  next: 'The agent goes on with your answers.',
  decisionId: null,
})

const deciderCard = (...whats: string[]): CardLeft => ({
  items: whats.map((what) => ({
    ...{ what, why: 'it is yours.', leaning: null, reason: '', sure: null, options: [], point: null },
  })),
  next: 'The agent goes on now with what the Decider answered, and takes your answers in when they come.',
  decisionId: null,
})

/** An agent's card with a sign-in that waits, and what went to the agent. `signals`: what ended each sign-in. */
function signingCard(
  id: string,
  wrap: (element: ReactElement) => ReactElement = (element) => element,
  left = agentCard('Figma'),
) {
  const signing = deferred()
  const sent: string[] = []
  const signals: AbortSignal[] = []
  const view = mount(
    wrap(
      card({
        ...{ id, left, text: '', open: true, answered: null, source: 'agent' },
        onAnswers: async (words: string) => void sent.push(words),
        onSignIn: (_, signal) => {
          signals.push(signal)
          return signing.promise
        },
      }),
    ),
  )
  return { ...view, signing, sent, signals }
}

test('under StrictMode, as `pnpm app` runs it, a sign-in that worked answers its thing and the card goes on', async () => {
  const id = `strict:${crypto.randomUUID()}`
  const view = signingCard(id, strict)
  click(button(view.container, 'Sign in to Figma'))
  // One button for both, and that it goes on is a mark, which takes no room.
  expect(view.text()).toContain('[Cancel]')
  expect(view.text()).not.toMatch(/sign(ing)? in to Figma/i)
  expect(mark(view.container)).toBe('Signing in to Figma…')
  view.signing.resolve()
  await settle()
  expect(store.keptOf(id)?.answers).toEqual(['Signed in to Figma', null])
  expect(mark(view.container)).toBeUndefined()
  expect(view.text()).toContain(PRICE)
  expect(view.sent).toEqual([])
})

test('the page that the things are about is in the card, from the turn that left them, and previews in one click', () => {
  const at = (seq: number, event: TurnEvent): ChatEvent => ({ chatId: 'p', seq, at: seq * 100, turnId: 't1', event })
  const status = JSON.stringify({ decide: { title: 'Yours', items: [{ text: 'Which one?', options: ['1', '2'] }] } })
  const blocks = transcript([
    at(1, { type: 'turn.started', text: 'Draw it', accountId: 'a', model: 'opus', effort: null } as TurnEvent),
    at(2, { type: 'artifact', name: 'login', title: 'Login — 3 designs', kind: 'html' } as TurnEvent),
    at(3, { type: 'text.delta', text: `Three.\n\n\`\`\`vecdo-status\n${status}\n\`\`\`` } as TurnEvent),
    at(4, { type: 'turn.finished' } as TurnEvent),
  ])
  const block = blocks.find(({ type }) => type === 'left')
  if (block?.type !== 'left' || !block.page) throw new Error('no page with what is left')
  const opened: string[] = []
  const { container, text } = mount(
    card({
      ...{ id: block.id, left: block.left, text: '', open: true, answered: null, source: 'agent', page: block.page },
      ...{ onAnswers: async () => {}, onPage: ({ name }) => void opened.push(name) },
    }),
  )
  expect(text()).toContain('Login — 3 designs')
  expect(text()).toContain('Page · shown for this question')
  click(button(container, 'Preview'))
  expect(opened).toEqual(['login'])
})

test('under StrictMode, a sign-in that did not work says why in the card, and can be tried again', async () => {
  const view = signingCard(`strict-problem:${crypto.randomUUID()}`, strict)
  click(button(view.container, 'Sign in to Figma'))
  view.signing.reject(new Error('Figma did not answer'))
  await settle()
  expect(view.text()).toContain('Figma did not answer')
  expect(view.text()).toContain('[Sign in to Figma]')
})

test('a sign-in is cancelled in the card, also after going to another thing, and that is no failure', async () => {
  const id = `cancel:${crypto.randomUUID()}`
  const view = signingCard(id, strict)
  click(button(view.container, 'Sign in to Figma'))
  click(dot(view.container, 1))
  expect(view.text()).not.toContain('[Cancel]')
  click(dot(view.container, 0))
  click(button(view.container, 'Cancel'))
  expect(view.signals.map(({ aborted }) => aborted)).toEqual([true])
  // Until it has ended, no other one can begin.
  expect(view.text()).toContain('Cancelling…')
  expect(view.text()).not.toContain('Sign in to Figma')
  view.signing.reject(new Error('Vecdo is not signed in to Figma.'))
  await settle()
  expect(view.text()).toContain('[Sign in to Figma]')
  expect(view.text()).not.toContain('is not signed in')
  expect(store.keptOf(id)?.answers ?? []).toEqual([])
  click(button(view.container, 'Sign in to Figma'))
  expect(view.signals.map(({ aborted }) => aborted)).toEqual([true, false])
})

test('a sign-in that worked in the moment of the Cancel is shown, and goes to the agent only with Send', async () => {
  const id = `late:${crypto.randomUUID()}`
  const { items, ...rest } = agentCard('Figma')
  const view = signingCard(id, strict, { ...rest, items: items.slice(0, 1) })
  click(button(view.container, 'Sign in to Figma'))
  click(button(view.container, 'Cancel'))
  view.signing.resolve()
  await settle()
  expect(store.keptOf(id)?.answers).toEqual(['Signed in to Figma'])
  expect(view.sent).toEqual([])
  click(button(view.container, 'Send the answer'))
  await settle()
  expect(view.sent).toEqual([`${FIGMA} — Signed in to Figma`])
})

test('a sign-in answers its thing by its place while another thing shows, and nothing goes early', async () => {
  const id = `place:${crypto.randomUUID()}`
  const view = signingCard(id)
  click(button(view.container, 'Sign in to Figma'))
  // To the second thing with its dot, and back: the sign-in still shows.
  click(dot(view.container, 1))
  expect(view.text()).toContain(PRICE)
  click(dot(view.container, 0))
  expect(mark(view.container)).toBe('Signing in to Figma…')
  click(dot(view.container, 1))
  view.signing.resolve()
  await settle()
  expect(store.keptOf(id)?.answers).toEqual(['Signed in to Figma', null])
  // The second thing still shows, without an answer; nothing went.
  expect(view.text()).toContain(PRICE)
  expect(view.sent).toEqual([])
  // Picking the last answer only picks it: nothing goes before Send, so a click by mistake can still be changed.
  click(button(view.container, 'Total ပဲ'))
  await settle()
  expect(view.sent).toEqual([])
  expect(view.text()).toContain('Not sent yet')
  // What happens after Send is said on the button, and nothing is written under it.
  expect(button(view.container, 'Send the answers').getAttribute('title')).toBe(agentCard(null).next)
  expect(view.text()).not.toContain(agentCard(null).next)
  click(button(view.container, 'Change'))
  click(button(view.container, 'Unit price × qty'))
  click(button(view.container, 'Send the answers'))
  await settle()
  expect(view.sent).toEqual([`${FIGMA} — Signed in to Figma\n${PRICE} — Unit price × qty`])
})

test('a sign-in that ends while the user changes another answer sends nothing; the changed answer goes with it', async () => {
  const id = `changing:${crypto.randomUUID()}`
  const view = signingCard(id)
  click(button(view.container, 'Sign in to Figma'))
  click(dot(view.container, 1))
  click(button(view.container, 'Unit price × qty'))
  // Back to the second thing to change its answer, and they start to write another one.
  click(dot(view.container, 1))
  click(button(view.container, 'Change'))
  type(view.container, 'Total ပဲ, ဒါပေမယ့်')
  view.signing.resolve()
  await settle()
  expect(view.sent).toEqual([])
  expect(store.keptOf(id)?.answers).toEqual(['Signed in to Figma', 'Unit price × qty'])
  // The words being written stay, and the card offers to send what is answered now.
  expect(view.text()).toContain('{textarea:Total ပဲ, ဒါပေမယ့်}')
  expect(view.text()).toContain('[Send the answers]')
  enter(view.container)
  await settle()
  expect(view.sent).toEqual([`${FIGMA} — Signed in to Figma\n${PRICE} — Total ပဲ, ဒါပေမယ့်`])
})

/** The cards of a chat, drawn like Conversation draws them, from its first `count` events. */
const drawn = (events: ChatEvent[]) => (count: number) =>
  both(
    ...transcript(events.slice(0, count)).flatMap((block) =>
      block.type === 'left' && !block.superseded
        ? [
            card({
              ...{ key: block.id, id: block.id, left: block.left, text: block.text, open: block.open },
              ...{ answered: block.answered, source: block.source, again: block.again ?? false },
              ...{ carry: block.carry as Carried[], replyId: block.replyId ?? null, dropped: block.dropped ?? false },
              onAnswers: async () => {},
            } as Props),
          ]
        : [],
    ),
  )

/** Events of a chat, numbered from 1, with a new turn id at each turn.started, like the engine. */
function chatEvents(list: TurnEvent[]): ChatEvent[] {
  const chatId = crypto.randomUUID()
  let turnId = crypto.randomUUID()
  return list.map((event, index) => {
    if (event.type === 'turn.started') turnId = crypto.randomUUID()
    return { chatId, seq: index + 1, turnId, at: 1000 * (index + 1), event }
  })
}

/** A chat where the Decider goes on after each card, three events a round, and the ids of its cards. */
function deciderRounds(...rounds: CardLeft[]) {
  const work = crypto.randomUUID()
  const events = chatEvents(
    rounds.flatMap((left, n): TurnEvent[] => [
      {
        type: 'turn.started',
        accountId: work,
        model: 'm',
        text: `Round ${n + 1}`,
        ...(n > 0 ? { byDecider: true } : {}),
      },
      { type: 'turn.finished' },
      { type: 'notice', text: leftText(left), left },
    ]),
  )
  const ids = transcript(events).flatMap((block) => (block.type === 'left' ? [block.id] : []))
  return { ids, cards: (round: number) => drawn(events)(round * 3) }
}

/** A card of the Decider, and a later one that asks its things again, which it then gives way to. */
function givingWay(first: CardLeft, second: CardLeft) {
  const [id1, id2] = [`d1:${crypto.randomUUID()}`, `d2:${crypto.randomUUID()}`]
  const props = { text: '', answered: null, source: 'decider' as CardSource, onAnswers: async () => {} }
  const view = (again: boolean) =>
    both(
      card({ key: id1, id: id1, left: first, open: !again, again, ...props } as Props),
      again &&
        card({ key: id2, id: id2, left: second, open: true, carry: [{ id: id1, left: first }], ...props } as Props),
    )
  return { id1, id2, chat: mount(view(false)), view }
}

test('words begun in a card that gives way are in the field of the card that asks again, at once', () => {
  const { id2, chat, view } = givingWay(
    deciderCard('Buy GitHub Pro?', 'Which colour?'),
    deciderCard('Which colour?', 'Buy GitHub Pro?'),
  )
  type(chat.container, 'အခုမဝယ်ပါနဲ့')
  chat.render(view(true))
  const text = chat.text()
  expect(text).toContain('asked again below')
  // Without the focus, the new card shows its first thing without an answer: "Which colour?".
  expect(text).toContain('Which colour?')
  click(dot(chat.container, 1))
  expect(chat.text()).toContain('{textarea:အခုမဝယ်ပါနဲ့}')
  expect(store.keptOf(id2)?.drafts).toEqual(['', 'အခုမဝယ်ပါနဲ့'])
})

test('the card that asks again takes the focus at the same thing, in its field after the words', () => {
  const { chat, view } = givingWay(
    deciderCard('Buy GitHub Pro?', 'Which colour?'),
    deciderCard('Which colour?', 'Buy GitHub Pro?'),
  )
  // They write in the first card when the Decider leaves its things again.
  type(chat.container, 'အခုမဝယ်ပါနဲ့').focus()
  chat.render(view(true))
  const [first, second] = chat.container.children
  expect(textOf(first as HTMLElement)).toContain('asked again below')
  // The new card shows "Buy GitHub Pro?", where they wrote, and the words go on in its field; not to Show above.
  expect(textOf(second as HTMLElement)).toContain('Buy GitHub Pro?')
  expect(dom.document.activeElement).toBe(field(second as HTMLElement))
  expect(field(second as HTMLElement).value).toBe('အခုမဝယ်ပါနဲ့')
})

test('their answers go as words of the user, whoever wrote what they answer', async () => {
  const sent: unknown[][] = []
  for (const source of ['agent', 'decider'] as const) {
    const view = mount(
      card({
        ...{ id: `signed:${crypto.randomUUID()}`, left: deciderCard('Merge #549?'), text: '', open: true },
        ...{ answered: null, source },
        onAnswers: async (...all: unknown[]) => void sent.push(all),
      }),
    )
    type(view.container, 'ခွင့်ပြုတယ်')
    enter(view.container)
    await settle()
  }
  const same = ['Merge #549? — ခွင့်ပြုတယ်', expect.any(String)]
  expect(sent).toEqual([same, same])
  // What the app puts together itself is all that goes without its signature (`EngineClient.write`): what says "go on",
  // and the button that has the agent bring in the main branch.
  const at = join(import.meta.dirname, '../src/renderer')
  const starts = readdirSync(at, { recursive: true, encoding: 'utf8' })
    .filter((path) => /\.tsx?$/.test(path))
    .flatMap((path) =>
      readFileSync(join(at, path), 'utf8')
        .split('\n')
        .filter((line) => /request\(\s*['"`]turn\.start/.test(line))
        .map((line) => `${path.replaceAll('\\', '/')}: ${line.trim()}`),
    )
  expect(starts.toSorted()).toEqual([
    "task/LimitCard.tsx: return state.client.request('turn.start', { ...turn, text: CONTINUE })",
    "task/TaskView.tsx: await client.request('turn.start', { id, ...toItself(wordsOnly(words)) })",
    "task/card-answers.ts: await client.request('turn.start', { id, ...withAccount(chat, answersWith), text: CONTINUE })",
  ])
  const task = readFileSync(join(at, 'task/TaskView.tsx'), 'utf8').split('\n')
  const lines = task.map((line) => line.trim()).filter((line) => !/^(\/|\*)/.test(line))
  expect(lines.filter((line) => /(?<![\w.])say\b/.test(line))).toEqual([
    'const say = async (words: string) => {',
    expect.stringMatching(/^say\(CONTINUE\)\.catch\(/),
    // "Go on" of the question about what they stopped.
    'else await say(CONTINUE)',
    'onAskAgent={say}',
  ])
})

test('a failed send waits for a click; Change after it goes with a new id', async () => {
  const ids: string[] = []
  let fail = true
  const id = `failed:${crypto.randomUUID()}`
  const view = mount(
    card({
      ...{ id, left: deciderCard('Buy GitHub Pro?'), text: '', open: true, answered: null, source: 'decider' },
      onAnswers: async (_words: string, message: string) => {
        ids.push(message)
        if (fail) throw new Error('The engine did not answer')
      },
    }),
  )
  type(view.container, 'No')
  enter(view.container)
  await settle()
  expect(view.text()).toContain('The engine did not answer')
  expect(view.text()).toContain('[Try again]')
  fail = false
  click(button(view.container, 'Change'))
  type(view.container, 'Yes')
  enter(view.container)
  await settle()
  expect(ids).toHaveLength(2)
  expect(ids[0]).not.toBe(ids[1])
  expect(store.keptOf(id)).toMatchObject({ sent: true, words: 'Buy GitHub Pro? — Yes' })
})

test('the quiet line of a card that gave way says its answers went when their message closed it', () => {
  const id = `went:${crypto.randomUUID()}`
  const message = crypto.randomUUID()
  store.keep(id, { answers: ['No'], message, words: 'Buy GitHub Pro? — No', sent: false })
  const view = mount(
    card({
      ...{ id, left: deciderCard('Buy GitHub Pro?'), text: '', open: false, answered: null, source: 'decider' },
      ...{ again: true, replyId: message },
    }),
  )
  expect(view.text()).toContain('Answered')
  expect(view.text()).not.toContain('asked again below')
})

test('in the chat, an answer given in the Decider card comes to the card that asks it again, through an agent card', () => {
  const work = crypto.randomUUID()
  const PA = 'PR #12 ကို dev ထဲ merge လုပ်မလား'
  const PB = 'GitHub Pro ဝယ်မလား'
  const PC = 'Login ခလုတ်က ဘယ်အရောင်လဲ'
  const item = (what: string, point: string) => ({
    ...{ what, why: 'it is yours.', leaning: null, reason: '', sure: null, options: [], point },
  })
  const d1 = { ...deciderCard(), items: [item('Merge PR #12', PA), item('Buy GitHub Pro', PB)] }
  const d2 = { ...deciderCard(), items: [item('Merge PR #12', PA), item('Buy GitHub Pro', PB), item('Colour', PC)] }
  const status = (...points: string[]) =>
    `Done.\n\n\`\`\`vecdo-status\n${JSON.stringify({ decide: { title: 'Decide', items: points } })}\n\`\`\``
  const all: TurnEvent[] = [
    { type: 'turn.started', accountId: work, model: 'm', text: 'Build it' },
    { type: 'text.delta', text: status(PA, PB) },
    { type: 'turn.finished' },
    { type: 'notice', text: leftText(d1), left: d1 },
    { type: 'turn.started', accountId: work, model: 'm', text: 'Go on', byDecider: true },
    { type: 'text.delta', text: status(PA, PC) },
    { type: 'turn.finished' },
    { type: 'notice', text: leftText(d2), left: d2 },
  ]
  const events = chatEvents(all)
  const cards = drawn(events)
  const view = mount(cards(4))
  // In the Decider's card: "Merge PR #12" — wait. "Buy GitHub Pro" stays open, so nothing goes.
  type(view.container, 'ခဏစောင့်ပါ')
  enter(view.container)
  // Round 2 ends: the agent's card shows under the Decider's, which still asks.
  view.render(cards(7))
  expect(view.container.children).toHaveLength(2)
  const agent = view.container.children[1] as HTMLElement
  // In the agent's card the user answers the colour, its second point, and leaves "Merge PR #12" alone there.
  click(dot(agent, 1))
  type(agent, 'မီးခိုးရောင်')
  enter(agent)
  // The Decider leaves all of it again.
  view.render(cards(8))
  const last = transcript(events).findLast((block) => block.type === 'left')
  expect(store.keptOf(last?.type === 'left' ? last.id : '')?.answers).toEqual(['ခဏစောင့်ပါ', null, 'မီးခိုးရောင်'])
})

test('two later cards in one render: the newest takes the answer of the first, the middle one passed over', () => {
  const d = deciderCard('Buy GitHub Pro?', 'Which colour?')
  const ids = [`e1:${crypto.randomUUID()}`, `e2:${crypto.randomUUID()}`, `e3:${crypto.randomUUID()}`]
  const one = (n: number, open: boolean, carry?: Carried[]) =>
    card({
      ...{ key: ids[n], id: ids[n] ?? '', left: d, open, again: !open, ...(carry ? { carry } : {}) },
      ...{ text: '', answered: null, source: 'decider', onAnswers: async () => {} },
    } as Props)
  const view = mount(both(one(0, true)))
  type(view.container, 'မဝယ်ပါနဲ့')
  enter(view.container)
  view.render(
    both(
      one(0, false),
      one(1, false, [{ id: ids[0] ?? '', left: d }]),
      one(2, true, [
        { id: ids[0] ?? '', left: d },
        { id: ids[1] ?? '', left: d },
      ]),
    ),
  )
  expect(store.keptOf(ids[1] ?? '')).toBeNull()
  expect(store.keptOf(ids[2] ?? '')?.answers).toEqual(['မဝယ်ပါနဲ့', null])
})

test('words the user deleted in the card that asked again stay deleted in the next one', () => {
  const c = deciderCard('Buy GitHub Pro?', 'Which colour?')
  const chat = deciderRounds(c, c, c)
  const view = mount(chat.cards(1))
  type(view.container, 'အခုမဝယ်ပါနဲ့')
  view.render(chat.cards(2))
  // The second card shows the words begun in the first, and the user deletes them there.
  expect(field(view.container).value).toBe('အခုမဝယ်ပါနဲ့')
  type(view.container, '')
  view.render(chat.cards(3))
  expect(field(view.container).value).toBe('')
  expect(store.keptOf(chat.ids[2] ?? '')).toBeNull()
})

test('words written to change an answer go on in Change of the card that asks again, with the focus', () => {
  const { id2, chat, view } = givingWay(
    deciderCard('Buy GitHub Pro?', 'Which colour?'),
    deciderCard('Buy GitHub Pro?', 'Which colour?'),
  )
  type(chat.container, 'ဝယ်ပါ')
  enter(chat.container)
  click(dot(chat.container, 0))
  click(button(chat.container, 'Change'))
  type(chat.container, 'မဝယ်ပါနဲ့၊ ခဏ').focus()
  // The Decider leaves the things again while they write.
  chat.render(view(true))
  const second = chat.container.children[1] as HTMLElement
  expect(store.keptOf(id2)).toMatchObject({ answers: ['ဝယ်ပါ', null], drafts: ['မဝယ်ပါနဲ့၊ ခဏ', ''] })
  expect(dom.document.activeElement).toBe(field(second))
  expect(field(second).value).toBe('မဝယ်ပါနဲ့၊ ခဏ')
  // Enter changes the answer there, and the card goes on to the next thing.
  enter(second)
  expect(store.keptOf(id2)?.answers).toEqual(['မဝယ်ပါနဲ့၊ ခဏ', null])
  expect(textOf(second)).toContain('Which colour?')
})

test('an answer given in one open card comes to the card that asks all, past another open card used for something else', () => {
  const chat = deciderRounds(
    deciderCard('Buy GitHub Pro?', 'Which colour?'),
    deciderCard('Buy GitHub Pro?', 'Size?'),
    deciderCard('Buy GitHub Pro?', 'Which colour?', 'Size?'),
  )
  const view = mount(chat.cards(2))
  const section = (n: number) => view.container.children[n] as HTMLElement
  // Both are open: the second does not ask "Which colour?". The user answers "Buy GitHub Pro?" in the first.
  expect(view.container.children).toHaveLength(2)
  type(section(0), 'ဝယ်ပါ')
  enter(section(0))
  // In the second they go past "Buy GitHub Pro?", answered above, and answer "Size?".
  click(dot(section(1), 1))
  type(section(1), 'L')
  enter(section(1))
  view.render(chat.cards(3))
  expect(store.keptOf(chat.ids[2] ?? '')?.answers).toEqual(['ဝယ်ပါ', null, 'L'])
  expect(textOf(section(2))).toContain('[1. Buy GitHub Pro?Answered: ဝယ်ပါ]')
})

test('words written to change an answer, while the user writes elsewhere: the card that asks again has them in Change', () => {
  const c = deciderCard('Buy GitHub Pro?', 'Which colour?')
  const chat = deciderRounds(c, c)
  const composer = dom.document.createElement('textarea')
  dom.document.body.appendChild(composer)
  const view = mount(chat.cards(1))
  type(view.container, 'ဝယ်ပါ')
  enter(view.container)
  click(dot(view.container, 0))
  click(button(view.container, 'Change'))
  type(view.container, 'မဝယ်ပါနဲ့၊ ခဏ')
  composer.focus()
  view.render(chat.cards(2))
  dom.frames()
  const second = view.container.children[1] as HTMLElement
  // Nothing takes the keys from the composer, and the answer shows; Change has the words.
  expect(dom.document.activeElement).toBe(composer)
  expect(textOf(second)).toContain('Answered: ဝယ်ပါ')
  click(dot(second, 0))
  click(button(second, 'Change'))
  expect(field(second).value).toBe('မဝယ်ပါနဲ့၊ ခဏ')
  dom.document.body.removeChild(composer)
})

test('answers picked and not sent before another message stay, named, with their own Send and Discard', async () => {
  const sent: string[] = []
  const props = (id: string, open: boolean): Props => ({
    ...{ id, left: deciderCard('Buy GitHub Pro?'), text: '', open, answered: null, source: 'agent' },
    ...{ replyId: open ? null : crypto.randomUUID() },
    onAnswers: async (words: string) => void sent.push(words),
  })
  const id = `unsent:${crypto.randomUUID()}`
  store.keep(id, { answers: ['No'] })
  const view = mount(card(props(id, true)))
  view.render(card(props(id, false)))
  expect(view.text()).toContain('Your answer was not sent')
  expect(view.text()).toContain('No')
  expect(sent).toEqual([])
  click(button(view.container, 'Send the answer'))
  await settle()
  expect(sent).toEqual(['Buy GitHub Pro? — No'])
  expect(view.text()).not.toContain('was not sent')

  const other = `discarded:${crypto.randomUUID()}`
  store.keep(other, { answers: ['No'] })
  const second = mount(card(props(other, false)))
  click(button(second.container, 'Discard'))
  expect(second.text().trim()).toBe('')
  expect(sent).toHaveLength(1)
  // Only begun: as before, the points stay in the report of the agent.
  expect(
    mount(card(props(`open:${crypto.randomUUID()}`, false)))
      .text()
      .trim(),
  ).toBe('')
})

const MERGED = {
  is: 'merged',
  pulls: [{ name: '#128', state: 'merged', at: Date.now() - 3_600_000 }],
  words: '',
} as const
const CLOSED = { is: 'closed', pulls: [{ ...MERGED.pulls[0], state: 'closed' }], words: '' } as const
const TIME = /\d{1,2}:\d\d [ap]m/

test('a card of which all is over is one quiet line with why, and its question can still be read', () => {
  const props = (over: Props['over']): Props => ({
    ...{ id: `over:${crypto.randomUUID()}`, left: deciderCard('Merge PR #128?'), text: '', open: true, answered: null },
    ...{ source: 'decider', over },
    onAnswers: async () => {
      throw new Error('Nothing is sent')
    },
  })
  const view = mount(card(props([MERGED])))
  expect(view.text()).toMatch(/^#128 was merged (at|yesterday at) \d{1,2}:\d\d [ap]m\.\s*Nothing is asked any more\./)
  expect(view.container.querySelector('textarea')).toBeNull()
  expect(view.text()).not.toContain('Merge PR #128?')
  click(button(view.container, 'Show'))
  expect(view.text()).toContain('Merge PR #128?')
  expect(view.container.querySelector('textarea')).toBeNull()

  expect(mount(card(props([CLOSED]))).text()).toMatch(/^#128 was closed .*, without a merge\./)
  // An older engine said only in words how it ended, and what they put away has no pull request.
  const words = { is: 'merged', pulls: [], words: '#128 was merged at 10:40 am' } as const
  expect(mount(card(props([words]))).text()).toMatch(/^#128 was merged at 10:40 am\.\s*Nothing is asked any more\./)
  const away = { is: 'away', pulls: [], words: 'You put it away' } as const
  expect(mount(card(props([away]))).text()).toMatch(/^You put it away\.\s*Nothing is asked any more\./)
})

test('of several things only what is still asked is asked and sent, also when one is over while it shows', async () => {
  const sent: string[] = []
  const id = `part:${crypto.randomUUID()}`
  const props = (over?: Props['over']): Props => ({
    ...{ id, left: deciderCard('Merge PR #128?', 'Buy GitHub Pro?', 'Which colour?'), text: '', open: true },
    ...{ answered: null, source: 'decider', over, at: new Date(2026, 11, 27, 9, 40).getTime() },
    onAnswers: async (words: string) => void sent.push(words),
  })
  const view = mount(card(props()))
  expect(view.text()).toContain('Merge PR #128?')
  expect(view.text()).toMatch(/Asked on Dec 27.* at 9:40 am/)
  expect(view.container.all().filter((element) => element.hasAttribute('data-dot'))).toHaveLength(3)
  // It goes in while the user looks at it.
  view.render(card(props([MERGED, null, null])))
  expect(view.text()).toMatch(/#128 was merged/)
  expect(view.text()).not.toContain('Merge PR #128?')
  expect(view.text()).toContain('Buy GitHub Pro?')
  const dots = view.container.all().filter((element) => element.hasAttribute('data-dot'))
  expect(dots.map((one) => one.getAttribute('aria-label'))).toEqual([
    '1. Buy GitHub Pro?. Shown now',
    '2. Which colour?. No answer yet',
  ])
  type(view.container, 'No')
  enter(view.container)
  expect(view.text()).toContain('Which colour?')
  type(view.container, 'Blue')
  enter(view.container)
  await settle()
  expect(sent).toEqual(['Buy GitHub Pro? — No\nWhich colour? — Blue'])
})

test('a card says what GitHub knows of the pull request it names, and how old that is, where it asks something else too', () => {
  const at = Date.now() - 2 * 3_600_000
  const pull = (more: object) => ({
    ...{ number: 128, url: 'https://github.com/me/shop/pull/128', title: 'It', is: 'green', at, ...more },
  })
  const props = (...pulls: object[]): Props => ({
    ...{
      id: `old:${crypto.randomUUID()}`,
      left: deciderCard('Merge PR #128 and change the database tonight?'),
      text: '',
    },
    ...{ open: true, answered: null, source: 'decider', pulls: pulls as never, onAnswers: async () => {} },
  })
  const fresh = mount(card(props(pull({})))).text()
  expect(fresh).not.toMatch(/GitHub has not answered|was merged/)
  const old = mount(card(props(pull({ asOf: at })))).text()
  expect(old).toMatch(/GitHub has not answered since (yesterday at )?\d{1,2}:\d\d [ap]m, so this may be old\./)
  expect(old).toMatch(TIME)
  const merged = mount(
    card(props(pull({ is: 'merged' }), pull({ number: 12, is: 'closed', url: 'x/me/shop/pull/12' }))),
  )
  expect(merged.text()).toMatch(/#128 was merged/)
  expect(merged.text()).not.toMatch(/#12 was/)
  // It is still asked, with a field for the answer.
  expect(merged.text()).toContain('change the database tonight?')
  expect(field(merged.container)).not.toBeNull()
})

test('a card that the user answered in the chat of Vecdo Bot says so, with their words', () => {
  const at = Date.now() - 60_000
  const view = mount(
    card({
      ...{
        id: `bot:${crypto.randomUUID()}`,
        left: deciderCard('Merge PR #128?'),
        text: '',
        open: false,
        answered: null,
      },
      ...{ source: 'decider', replyId: crypto.randomUUID(), elsewhere: { at, text: 'ထည့်မယ်' } },
      onAnswers: async () => {},
    }),
  )
  expect(view.text()).toMatch(/^You wrote to it in the chat of Vecdo Bot .*:\s*“ထည့်မယ်”/)
  expect(view.container.querySelector('textarea')).toBeNull()
})
