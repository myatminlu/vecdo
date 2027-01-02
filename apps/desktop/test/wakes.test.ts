// @vitest-environment jsdom
import { type ChatEvent, type LeftStep, sayYes, type TurnEvent, type Woke, type WokeTask } from '@vecdo/protocol'
import { act } from 'react'
import { afterEach, beforeAll, expect, onTestFinished, test } from 'vitest'
import { DEFAULT_SIDE, setSideView } from '../src/renderer/board/side-view.ts'
import type { Task } from '../src/renderer/shell/plan.ts'
import { blocksOfElement, copiedOfBlocks } from '../src/renderer/task/copying.ts'
import { type Block, transcript } from '../src/renderer/task/transcript.ts'
import { freshSince, quietWords, stretchOf, withWakesFolded } from '../src/renderer/task/wakes.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'
import { account, botTask, engineOf, fillPage, openWindow, settle, taskOf } from './chat-window.ts'
import { stands } from './states.ts'

// The chat of Vecdo Bot after a day in which it was woken a hundred times, as the owner chose on 2026-12-30: the times that
// there was nothing to tell them are one line, and above what it says stands the name of the task that it is about. Both
// come from what the engine knows. What failed, was refused or waits for them may never get lost by that.

const MINUTE = 60_000
/** Seven in the morning of a day, here. */
const SEVEN = new Date(2026, 11, 30, 7).getTime()

const news = (id: string, kind = 'task.finished', detail: string | null = null): WokeTask => ({
  ...{ kind, detail, chatId: id, workspaceId: `w-${id}`, name: `Old ${id}` },
})

/** A turn of the bot: what began it, and what its agent did and said. It ends well unless something else is said. */
interface Turn {
  woke?: Partial<Woke>
  /** The user wrote it. */
  text?: string
  does?: TurnEvent[]
  ends?: TurnEvent | null
}

const read = (ok = true, more: object = {}): TurnEvent[] => [
  { type: 'tool.started', id: 'r', kind: 'other', title: 'Read a task' } as TurnEvent,
  { type: 'tool.finished', id: 'r', ok, ...more } as TurnEvent,
]
const says = (text: string): TurnEvent => ({ type: 'text.delta', text })

/** The events of these turns, a quarter of an hour after each other. */
function chatOf(turns: Turn[], from = SEVEN): ChatEvent[] {
  const events: ChatEvent[] = []
  turns.forEach(({ woke, text = '', does = [], ends = { type: 'turn.finished' } }, n) => {
    const at = from + n * 15 * MINUTE
    const by = woke ? { byVecdo: true, woke: { tasks: [], ...woke } } : {}
    const all = [
      { type: 'turn.started', accountId: account.id, model: 'opus', text, ...by },
      ...does,
      ...(ends ? [ends] : []),
    ]
    for (const event of all) {
      events.push({ chatId: 'bot', seq: events.length + 1, turnId: `t${n}`, at, event } as unknown as ChatEvent)
    }
  })
  return events
}
const folded = (turns: Turn[]) => withWakesFolded(transcript(chatOf(turns)))
const kinds = (turns: Turn[]) =>
  folded(turns).shown.map((block) => (block.type === 'quiet' ? `quiet ${block.wakes.length}` : block.type))

test('wake-ups for nothing are one line for a stretch of time, and what is said between them ends it', () => {
  const quiet: Turn = { woke: { tasks: [news('a')] }, does: read() }
  const look: Turn = { woke: { heartbeat: true } }
  const turns = [quiet, look, quiet, { text: 'How is it?', does: [says('Fine.')] }, quiet]
  expect(kinds(turns)).toEqual(['quiet 3', 'user', 'text', 'worked', 'quiet 1'])
  const [first] = folded(turns).shown
  if (first?.type !== 'quiet') throw new Error('It is not folded')
  // All of what happened is behind it: when, why, and what the bot did.
  expect(first.wakes.map(({ at, woke, steps }) => [at - SEVEN, woke.tasks.length, steps.length])).toEqual([
    ...[
      [0, 1, 1],
      [15 * MINUTE, 0, 0],
      [30 * MINUTE, 1, 1],
    ],
  ])
  expect([quietWords(1), quietWords(31)]).toEqual([
    'Woke once, nothing to tell you',
    'Woke 31 times, nothing to tell you',
  ])
  // What is read of the chat from before comes into the same line, which stays the same one.
  const [later] = withWakesFolded(transcript(chatOf(turns)).slice(3)).shown
  expect(later?.key).toBe(first.key)
})

test('what failed, was refused, goes on or tells of something that nothing else shows is never folded', () => {
  const tasks = [news('a')]
  const woke = { tasks }
  const visible: [string, Turn][] = [
    ['a step failed', { woke, does: read(false) }],
    ['a step was refused', { woke, does: read(false, { instead: 'left' }) }],
    ['a step was set aside', { woke, does: read(false, { instead: 'aside' }) }],
    ['its turn failed', { woke, ends: { type: 'turn.failed', reason: 'invalid', message: 'It broke' } as TurnEvent }],
    ['it was stopped', { woke, ends: { type: 'turn.stopped', by: 'user' } as TurnEvent }],
    ['it still works', { woke, does: read(), ends: null }],
    ['a branch is red after a merge', { woke: { tasks: [news('a', 'main.red', 'main of shop')] } }],
    ['two tasks write to each other on and on', { woke: { tasks: [news('a', 'task.round')] } }],
    ['news of an engine to come', { woke: { tasks: [news('a', 'task.sings')] } }],
    ['what it waited for has come', { woke: { waited: ['PR #5 was closed without merging'] } }],
    ['the same beside a task', { woke: { tasks, waited: ['Not yet: the release'] } }],
    ['everything was handed over', { woke: { tasks, everything: true } }],
    ['a project was handed over', { woke: { tasks, projects: ['Shop'] } }],
    ['nothing ran for a while', { woke: { tasks, away: { from: 0, to: 1, why: 'slept', limits: [], wentOn: 0 } } }],
  ]
  for (const [why, turn] of visible) expect([why, kinds([turn])[0]]).toEqual([why, 'user'])
  // What it did in the place of the user is told too, like a step that went on without a question.
  const passed = { type: 'passed', id: 'p', at: 0, why: 'fullPermission' } as unknown as TurnEvent
  expect(kinds([{ woke, does: [...read(), passed] }])).toContain('done')
  expect(kinds([{ woke, does: [...read(), passed] }])).not.toContain('quiet 1')
  // So is what was left out, which Vecdo shows once for a yes of the user, and what went on by that.
  for (const more of [{ steps: [{ id: 's' }], asks: ['s'] }, { did: [{ id: 's' }] }]) {
    const notice = { type: 'notice', text: 'It was left out.', ...more } as unknown as TurnEvent
    expect(kinds([{ woke, does: [...read(), notice] }])).toEqual([
      'user',
      'activity',
      'steps' in more ? 'steps' : 'did',
      'worked',
    ])
  }
})

test('an answer has the tasks that it was woken for, with the wake-up behind them', () => {
  const turns = [{ woke: { tasks: [news('a'), news('b')] }, does: [...read(), says('Both are done.')] }]
  const { shown, leads } = folded(turns)
  expect(shown.map(({ type }) => type)).toEqual(['text', 'worked'])
  const lead = leads.get(shown[0]?.key ?? '')
  expect([lead?.folded, lead?.wake.woke.tasks.map(({ workspaceId }) => workspaceId), lead?.wake.steps.length]).toEqual([
    ...[true, ['w-a', 'w-b'], 1],
  ])
  // Where a step failed on the way the wake-up stays in sight, and the names stand there too.
  const failed = folded([{ woke: { tasks: [news('a')] }, does: [...read(false), says('I could not read it.')] }])
  expect(failed.shown.map(({ type }) => type)).toEqual(['user', 'activity', 'text', 'worked'])
  // One for no task in particular has no name, and its line stays.
  const look = folded([{ woke: { heartbeat: true }, does: [says('Two are open.')] }])
  expect([look.shown[0]?.type, look.leads.size]).toEqual(['user', 0])
})

test('the time of a fold is by the clock of the user, with the day where that is another one', () => {
  const now = SEVEN + 5 * 60 * MINUTE
  expect(stretchOf(SEVEN, SEVEN, now)).toBe('7:00 am')
  expect(stretchOf(SEVEN, SEVEN + 242 * MINUTE, now)).toBe('7:00 – 11:02 am')
  expect(stretchOf(SEVEN, SEVEN + 242 * MINUTE, now + 24 * 60 * MINUTE)).toBe('Dec 30, 7:00 – 11:02 am')
  expect(stretchOf(SEVEN - 600 * MINUTE, SEVEN, now)).toBe('Dec 29, 9:00 pm – Dec 30, 7:00 am')
})

test('what is new since the user went up does not count the times that there was nothing to tell', () => {
  const blocks: Block[] = transcript(
    chatOf([
      { text: 'Hello', does: [says('Hi.')] },
      { woke: { heartbeat: true } },
      { woke: {}, does: [says('One failed.')] },
    ]),
  )
  const seen = blocks[2]?.key
  expect(freshSince(blocks.slice(0, 5), seen)).toBe(0)
  expect(freshSince(blocks, seen)).toBe(3)
  // The user went up while the bot was at one of these: the rest of that is no news either, but what it says then is.
  const untilThen = (does: TurnEvent[]) =>
    transcript(chatOf([{ woke: { tasks: [news('a')] }, does: [...read(), ...does] }]))
  expect(untilThen([]).map((_, n, all) => freshSince(all, all[n]?.key))).toEqual([0, 0, 0])
  const [woken] = untilThen([])
  expect(freshSince(untilThen([says('It is done.')]), woken?.key)).toBe(2)
  // Before anything was seen all of it is new, but what is folded.
  expect(freshSince(untilThen([]), undefined)).toBe(0)
})

// ---- In the whole window ----

beforeAll(async () => {
  fillPage()
  await import('../src/renderer/shell/Shell.tsx')
}, 60_000)
afterEach(() => {
  setSideView(DEFAULT_SIDE)
  localStorage.clear()
})

async function window(turns: Turn[], tasks: Task[]) {
  // Seven in the morning of today, so that the times stand there without a day.
  const events = { bot: chatOf(turns, new Date().setHours(7, 0, 0, 0)) }
  const engine = engineOf({ tasks: [botTask(), ...tasks], events })
  const shown = await openWindow(engine)
  onTestFinished(shown.close)
  await shown.open('Vecdo Bot')
  const chat = () => shown.holder.querySelector<HTMLElement>('[data-copy-area]') as HTMLElement
  const button = (words: string, within: ParentNode = chat()) => {
    const all = [...within.querySelectorAll('button')]
    const found = all.find((one) => `${one.getAttribute('aria-label') ?? ''} ${one.textContent}`.includes(words))
    if (!found) throw new Error(`There is no button "${words}"`)
    return found
  }
  const press = async (one: HTMLElement) => {
    act(() => one.click())
    await settle()
  }
  const marks = (within: ParentNode) =>
    [...within.querySelectorAll('[role="img"]')].map((one) => one.getAttribute('aria-label'))
  return { ...shown, engine, chat, button, press, marks }
}
const task = (id: string, title: string, is: Parameters<typeof stands>[0] = 'done', more = {}) =>
  taskOf(id, title, { state: stands(is, { at: SEVEN }), ...more })

test('the line of quiet wake-ups says by marks what a problem stopped and what needs the user now, until it is over', async () => {
  const quiet = (id: string, kind?: string): Turn => ({ woke: { tasks: [news(id, kind, 'It broke')] }, does: read() })
  const { chat, button, press, marks, engine } = await window(
    [quiet('a', 'task.failed'), quiet('b', 'task.asks'), quiet('c'), quiet('a')],
    [task('a', 'Search', 'problem'), task('b', 'Colours', 'needs', { status: 'waiting' }), task('c', 'Icons')],
  )
  const line = button('Woke 4 times')
  expect(marks(line)).toEqual(['1 stopped by a problem', '1 needs you'])
  expect(chat().textContent).not.toContain('Read a task')
  // Folded it is one line, and a press shows each time, with what was so then and the names as they are now.
  act(() => line.focus())
  await press(line)
  expect(button('Woke 4 times').getAttribute('aria-expanded')).toBe('true')
  expect(document.activeElement).toBe(button('Woke 4 times'))
  const rows = [...chat().querySelectorAll('li')].map((one) => one.textContent)
  expect(rows).toHaveLength(4)
  expect(rows[0]).toMatch(/7:00 am.*Search.*failed: It broke/)
  // It goes on, and nobody has to press anything for that.
  engine.chat('a', { state: stands('works', { at: SEVEN }) })
  await settle()
  expect(marks(button('Woke 4 times'))).toEqual(['1 needs you'])
})

test('the name of the task stands above what the bot says of it, as it is called now, and a press opens it', async () => {
  const long = 'ဆိုင်ရဲ့ အော်ဒါတွေကို online ကနေ လက်ခံပြီး ဘောက်ချာ ထုတ်ပေးတဲ့ စနစ်'
  const { chat, button, press, beside } = await window(
    [{ woke: { tasks: [news('a'), news('gone')] }, does: [...read(), says('It is done.')] }],
    [task('a', long)],
  )
  // The line of the wake-up is behind the arrow, which says it.
  expect(chat().textContent).not.toContain('Vecdo woke this chat')
  const name = button(long)
  expect(name.getAttribute('aria-label')).toBe(`${long}. shop. Done`)
  expect(name.title.split('\n')).toEqual([long, 'shop · Done'])
  // One that was deleted has the name that it had, and opens nothing.
  expect(chat().querySelector('[title*="deleted"]')?.textContent).toBe('Old gone')
  expect([...chat().querySelectorAll('button')].some(({ textContent }) => textContent === 'Old gone')).toBe(false)
  const why = button('Vecdo woke this chat: 2 tasks finished')
  await press(why)
  expect(chat().querySelectorAll('li')).toHaveLength(1)
  // It opens beside the chat of the bot, where the user stays.
  await press(button(long))
  expect(beside()).toBe(`The chat of “${long}”`)
  expect(chat().isConnected).toBe(true)
})

test('above an answer stands one line of names: of its first passage, else of the tasks that it was woken for', async () => {
  const url = (n: number) => `https://github.com/acme/shop/pull/${n}`
  const pull = (n: number) => ({ number: n, url: url(n), title: 'x', is: 'green' as const, at: SEVEN })
  const answers = (text: string): Turn => ({ woke: { tasks: [news('a')] }, does: [says(text)] })
  const { chat } = await window(
    [answers(`Colours first: ${url(2)}.\n\nThen ${url(1)}.`), answers(`It is done.\n\nSee ${url(1)}, then ${url(2)}.`)],
    [task('a', 'Icons', 'done', { pulls: [pull(1)] }), task('b', 'Colours', 'works', { pulls: [pull(2)] })],
  )
  const named = [...chat().querySelectorAll('[data-said]')].map((answer) => [
    ...[...answer.querySelectorAll('button')].map((one) => one.textContent),
  ])
  // The arrow says what woke the bot, also where that is not what the first passage is about.
  expect(named).toEqual([
    ['Colours', '7:00 am', 'Icons'],
    ['Icons', '7:15 am', 'Icons', 'Colours'],
  ])
})

test('a task that a problem stopped or that needs the user stands above the answer, whatever that is about', async () => {
  const url = 'https://github.com/acme/shop/pull/2'
  const pulls = [{ number: 2, url, title: 'x', is: 'green' as const, at: SEVEN }]
  const { chat, engine } = await window(
    [
      {
        woke: { tasks: [news('a', 'task.failed'), news('b'), news('c', 'task.asks'), news('d')] },
        does: [says(`See ${url}.`)],
      },
    ],
    [
      ...[task('a', 'Search', 'problem'), task('b', 'Colours', 'done', { pulls })],
      ...[task('c', 'Prices', 'needs', { status: 'waiting' }), task('d', 'Icons')],
    ],
  )
  const names = () =>
    [...chat().querySelectorAll('[data-said] button[title*="shop"]')].map((one) => one.getAttribute('aria-label'))
  expect(names()).toEqual(['Colours. shop. Done', 'Search. shop. Stopped by a problem', 'Prices. shop. Needs you now'])
  // Once that is over only the task of the answer is left.
  engine.chat('a', { state: stands('works', { at: SEVEN }) })
  engine.chat('c', { status: 'finished', state: stands('done', { at: SEVEN }) })
  await settle()
  expect(names()).toEqual(['Colours. shop. Done'])
})

test('of many names the first show, and beside how many more there are stands what is wrong with these', async () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f']
  const state = { d: 'problem', e: 'needs', f: 'problem' } as Record<string, 'problem' | 'needs'>
  const { chat, button, press, marks } = await window(
    [{ woke: { tasks: ids.map((id) => news(id)) }, does: [says('All of these moved.')] }],
    ids.map((id) => task(id, `Task ${id}`, state[id] ?? 'done')),
  )
  const names = () => chat().querySelectorAll('[data-said] button[title*="shop"]').length
  const more = button('Show 3 more tasks')
  expect(names()).toBe(3)
  expect([more.textContent, marks(more)]).toEqual(['+321', ['2 stopped by a problem', '1 needs you']])
  // Who hears the screen hears it with the button.
  expect(more.getAttribute('aria-label')).toBe('Show 3 more tasks, 2 stopped by a problem, 1 needs you')
  await press(more)
  expect(names()).toBe(6)
})

test('what was left out stands in this chat between the wake-ups, opens its task, and a yes replies to exactly that', async () => {
  const left = (title: string, detail: string): TurnEvent => {
    const step: LeftStep = {
      ...{ id: crypto.randomUUID(), chatId: 'a', workspaceId: 'w-a', task: 'Login', project: 'shop' },
      ...{ title, detail, why: 'It goes live.', by: 'words' },
    }
    return { type: 'notice', text: 'A step was left out.', steps: [step], asks: [step.id] }
  }
  const quiet: Turn = { woke: { tasks: [news('a')] }, does: read() }
  const page: Turn = { ...quiet, does: [...read(), left('Publish the page', 'gh workflow run page.yml')] }
  const mails: Turn = { ...quiet, does: [...read(), left('Send the mails', 'gh workflow run mails.yml')] }
  const { chat, button, press, engine, beside } = await window([quiet, page, quiet, mails, quiet], [task('a', 'Login')])
  const [older] = engine.stored.get('bot')?.filter(({ event }) => event.type === 'notice') ?? []
  const card = chat().querySelector<HTMLElement>(`[data-message="${older?.seq}"]`) as HTMLElement
  expect(card.textContent).toContain('Publish the page')
  const saying = (words: string) =>
    [...chat().querySelectorAll('button')].filter((one) => one.textContent?.includes(words)).length
  expect([saying('nothing to tell you'), saying('Yes, do it')]).toEqual([3, 2])
  // In the first moment nobody has read what the button says.
  await settle(MEANT_MS + 100)
  await press(button('Yes, do it', card))
  // Without the reply the same words are a yes to the newest step that Vecdo showed, which sends the mails.
  const [sent, ...more] = engine.turns()
  expect([sent?.chatId, sent?.text, sent?.replyTo, more]).toEqual(['bot', sayYes(1), { seq: older?.seq }, []])
  await press(button('shop · Login', card))
  expect(beside()).toBe('The chat of “Login”')
})

test('two tasks of the same name are told apart, and a passage has the names of whose pull requests it links to', async () => {
  const url = (n: number) => `https://github.com/acme/shop/pull/${n}`
  const pull = (n: number) => ({ number: n, url: url(n), title: 'x', is: 'green' as const, at: SEVEN })
  const { chat, marks } = await window(
    [
      {
        text: 'How is it?',
        does: [
          says(
            [
              `The form is there: ${url(1)}. Search is next.`,
              `Its tests passed, see ${url(1)}.`,
              `Then ${url(2)} goes in.`,
              `- Later: ${url(3)}`,
              `All: ${url(1)}, ${url(2)} and ${url(3)}.`,
              'Search needs a look, and nobody knows of https://github.com/acme/other/pull/1 yet.',
            ].join('\n\n'),
          ),
        ],
      },
    ],
    [
      task('a', 'Search', 'done', { pulls: [pull(1)] }),
      task('b', 'Search', 'problem', { pulls: [pull(2)] }),
      task('c', 'Third', 'done', { pulls: [pull(3)] }),
    ],
  )
  const answer = chat().querySelector('[data-said]') as HTMLElement
  const names = [...answer.querySelectorAll('button[title*="shop"]')].map((one) => one.textContent)
  // Not again above the passage that goes on with the same one, not in a list, not above one about all of them, and never
  // by the word "Search", which two of them are called.
  expect(names).toEqual(['Searchvecdo/a', 'Searchvecdo/b'])
  expect(marks(answer).filter((one) => one?.startsWith('Search'))).toEqual([])
  // What is copied is what the bot wrote, without the names.
  const { plain: text } = copiedOfBlocks(blocksOfElement(answer))
  expect(
    text.startsWith(`The form is there: ${url(1)}. Search is next.\n\nIts tests passed, see ${url(1)}.\n\nThen`),
  ).toBe(true)
  expect(text).not.toContain('vecdo/a')
})
