// @vitest-environment jsdom
import { type Chat, type ChatEvent, type Decision, type TurnEvent, taskLink } from '@vecdo/protocol'
import { act } from 'react'
import { afterEach, beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import type { Task } from '../src/renderer/shell/plan.ts'
import { MOST_EVENTS } from '../src/renderer/state/feed.ts'
import { drawn, isBox, laysOut, lowers } from './chat-layout.ts'
import {
  account,
  botTask,
  engineOf,
  fillPage,
  frameIs,
  openWindow,
  type PlayedEngine,
  project,
  reads,
  settle,
  taskOf,
} from './chat-window.ts'
import { stands } from './states.ts'

// "Show the place from where I have not read, and a button that leads there, in all chats and tasks", as the owner asked on
// 2027-01-01. Here the whole window runs, in which every chat has to do the same. What is new, and how much, is in
// new-part.test.ts.

laysOut()
beforeAll(async () => {
  fillPage()
  await import('../src/renderer/shell/Shell.tsx')
}, 60_000)
beforeEach(() => void vi.spyOn(document, 'hasFocus').mockReturnValue(true))
afterEach(() => localStorage.clear())

const NOW = Date.now()
const LINES = 'One more line of what it found, in which a user reads. '
const LIST = 'The long list'
const says = (text: string): TurnEvent => ({ type: 'text.delta', text })
const done = (id: string, title: string): Task =>
  taskOf(id, title, { state: stands('done', { at: NOW }), updatedAt: NOW - 1000 })
/** What is on its way in a chat is kept while the app runs, so each test has one of its own. */
let run = 0
const long = () => done(`list-${++run}`, LIST)
const woke = {
  byVecdo: true,
  woke: { tasks: [{ kind: 'task.finished', workspaceId: 'w-led', chatId: 'led', name: 'The login', detail: null }] },
}

/** The tasks that a main chat split off. */
const COLOURS = 'colours'
const ROWS = 'rows'
/**
 * Each chat that the app shows: the one of a task, to which Vecdo Bot writes, a main chat with its tasks, and the one of the
 * bot, which Vecdo wakes.
 */
type Of = [name: string, make: () => Task, by: object, tasks?: string[]]
const TASK: Of = ['a task', long, { byBot: true }]
const MAIN: Of = ['a main chat', long, { byBot: true }, [COLOURS, ROWS]]
const CHATS: Of[] = [TASK, MAIN, ['Vecdo Bot', botTask, woke]]

const begins = (text: string, by: object = {}) =>
  ({ type: 'turn.started', accountId: account.id, model: 'opus', effort: null, text, ...by }) as TurnEvent
const ENDS: TurnEvent = { type: 'turn.finished' }
/** When something in a chat happened, in the order of these. The chat itself takes the whole ones. */
const timeAt = (n: number): number => 1_000 * n
/** The events of a chat, each turn with when it was. */
const eventsOf = (chatId: string, turns: [when: number, ...TurnEvent[]][]): ChatEvent[] =>
  turns
    .flatMap(([when, ...all], n) => all.map((event, later) => ({ turnId: `turn-${n + 1}`, at: when + later, event })))
    .map((one, n) => ({ ...one, chatId, seq: n + 1 }))

/** An engine that keeps how far the user has read each chat, as the real one does (`Chat.readSeq`). */
function keepsRead(given: Parameters<typeof engineOf>[0]) {
  const known = new Map<string, number>()
  const lastOf = (chatId: string): number => engine.stored.get(chatId)?.length ?? 0
  const knows = (chatId: string, seq: number) => {
    known.set(chatId, seq)
    engine.chat(chatId, { readSeq: seq })
  }
  const engine: PlayedEngine = engineOf({
    ...given,
    answers: {
      'chat.read': (params) => {
        const chatId = String(params.id)
        const upTo = Math.min(Number(params.seq), lastOf(chatId))
        if (upTo > (known.get(chatId) ?? 0)) knows(chatId, upTo)
        return {}
      },
      'chat.unread': (params) => {
        const chatId = String(params.id)
        knows(chatId, lastOf(chatId) - 1)
        return { id: chatId, lastSeq: lastOf(chatId) }
      },
      ...given.answers,
    },
  })
  return { engine, known, lastOf, knows }
}

interface Given {
  /** How many answers the chat has, and how many of these, the first ones, the user has read. */
  answers?: number
  read?: number
  /** What is otherwise in the chat itself. */
  its?: Partial<Chat>
  more?: Task[]
  /** What the tasks of a main chat did before the user came, beside the job that each of them has done. */
  did?: Record<string, [when: number, ...TurnEvent[]][]>
  /** The turns that came in the chat itself after its answers. */
  then?: TurnEvent[][]
  /** How wide the frame is: from about 820 on there is room for two chats. */
  width?: number
  decisions?: Decision[]
}

/** The window over one of these chats. */
async function open(
  [, make, by, tasks = []]: Of,
  { answers = 12, read = 9, its = {}, more = [], did = {}, then = [], width = 600, decisions = [] }: Given = {},
) {
  frameIs(width)
  const { workspace, chat } = make()
  const { id, title } = chat
  const turnOf = (n: number, words = LINES.repeat(12)): TurnEvent[] => [
    begins(`Look ${n}`, by),
    says(`Answer ${n}. ${words}`),
    ENDS,
  ]
  const longChat = (of: string, count: number, more: TurnEvent[][] = []) =>
    eventsOf(
      of,
      [...Array.from({ length: count }, (_, n) => turnOf(n + 1)), ...more].map((turn, n) => [timeAt(n + 1), ...turn]),
    )
  const bot = botTask()
  const split = tasks.map((name) => {
    const task = taskOf(name, `Task ${name}`, { state: stands('done', { at: NOW }) }, id)
    return { ...task, workspace: { ...task.workspace, createdAt: timeAt(1) + 5 } }
  })
  const job = (name: string): [number, ...TurnEvent[]] => [
    timeAt(1) + 10,
    begins(`Do the ${name}`),
    says('Done.'),
    ENDS,
  ]
  const { engine, known, lastOf, knows } = keepsRead({
    tasks: [...(id === bot.chat.id ? [] : [bot]), { workspace, chat: { ...chat, ...its } }, ...split, ...more],
    events: {
      ...Object.fromEntries(tasks.map((name) => [name, eventsOf(name, [job(name), ...(did[name] ?? [])])])),
      [id]: longChat(id, answers, then),
    },
    answers: {
      'decision.list': ({ status }) => (status === 'answered' ? [] : decisions.map((one) => ({ ...one, chatId: id }))),
    },
  })
  knows(id, 3 * read)
  // A main chat opens its panel once by itself.
  localStorage.setItem('vecdo.tasksShown', JSON.stringify([workspace.id]))
  const window = await openWindow(engine)
  onTestFinished(window.close)
  const { holder } = window
  const all = (selector: string, within: ParentNode = holder) => [...within.querySelectorAll<HTMLElement>(selector)]
  /** The chat that the user works in: the one in the panel, and else the page. */
  const view = () => all('[data-view="beside"]')[0] ?? all('[data-view="page"]')[0] ?? holder
  const box = () => {
    const found = all('*', view()).find(isBox)
    if (!found) throw new Error('No chat shows')
    return found
  }
  /** A moment goes by, in which the browser draws: what comes of a frame is there with the next one. */
  const draws = async () => {
    for (let frames = 0; frames < 2; frames++) {
      await settle()
      for (const one of all('*').filter(isBox)) drawn(one)
    }
  }
  const line = () => all('[data-new]', view())[0] ?? null
  const way = () => all('button[data-way]', view())[0] ?? null
  return {
    ...{ ...window, engine, all, view, box, draws, line, way },
    /** What stands below the line, and in a main chat which task did that. */
    under: () => line()?.nextElementSibling?.textContent?.match(/(Look|Answer) \d+|Task (colours|rows)/)?.[0] ?? null,
    /** Where the line is in what they see of the chat. */
    at: () => line()?.getBoundingClientRect().top ?? null,
    below: () => box().scrollHeight - box().scrollTop - box().clientHeight,
    /** What the button says: where it leads, how much is new, and which way its arrow points. */
    shows: () => {
      const button = way()
      const words =
        button && [...button.querySelectorAll(':scope > span:not([aria-hidden])')].map((one) => one.textContent)
      return button && [button.dataset.way, words?.join(' '), button.querySelector('[class*="up"]') ? 'up' : 'down']
    },
    /** Whether the lists say that something in it is unread. */
    dot: () =>
      id === bot.chat.id
        ? all('[data-look="unread"]').length > 0
        : all('button').some(({ ariaLabel }) => ariaLabel?.endsWith('unread tasks')),
    /** How far the engine knows that they have read it, and how far it goes. */
    readTo: () => [known.get(id), lastOf(id)],
    /** They read all of it in another window. */
    readElsewhere: () => act(() => knows(id, lastOf(id))),
    opens: async (name = title) => {
      await window.open(name)
      await draws()
    },
    /** They press something with the mouse, which leaves the keys where they are, or with the keyboard. */
    presses: async (on: HTMLElement | null | undefined, { byKeys = false } = {}) => {
      if (!on) throw new Error('There is nothing to press')
      reads()
      act(() => {
        if (byKeys) on.focus()
        on.click()
      })
      await draws()
    },
    /** They move the chat by so much. */
    goes: async (by: number) => {
      box().scrollTop += by
      await draws()
    },
    /** Another answer comes. */
    answered: async (n: number, words?: string) => {
      act(() => {
        engine.comes(id, `turn-${n}`, ...turnOf(n, words))
        engine.chat(id, { lastSeq: lastOf(id) })
      })
      await draws()
    },
    /** Its agent writes and does something: the engine tells that, and only now and then of the chat itself. */
    writes: async (...events: TurnEvent[]) => {
      act(() => engine.comes(id, `turn-${answers}`, ...events))
      await draws()
    },
    /** What a task of the main chat does and says next, which that shows. */
    does: async (task: string, ...events: TurnEvent[]) => {
      act(() => engine.comes(task, `turn-${task}`, ...events))
      await draws()
    },
    /** A task asks something in the main chat. Gives how it is answered. */
    asks: async (task: string, title: string) => {
      const asked: Decision = { ...WAITS, ...{ id: `d-${task}`, chatId: task, turnId: `turn-${task}`, title } }
      const goes = async (decision: Decision, event: TurnEvent) => {
        act(() => {
          engine.comes(task, asked.turnId, event)
          engine.decides(decision)
        })
        await draws()
      }
      await goes(asked, { type: 'decision.asked', decisionId: asked.id, title })
      const answer = { status: 'answered', answer: 'Yes', answeredAt: NOW } as const
      return () =>
        goes({ ...asked, ...answer }, { type: 'decision.answered', decisionId: asked.id, answer: answer.answer })
    },
    /** What they do with their hands, on the chat or on something in it. */
    hands: (event: Event, on: EventTarget = box()) => act(() => void on.dispatchEvent(event)),
    /** Another chat gets so many answers, of which they have read the first ones. */
    fills: (of: string, count: number, upTo: number) =>
      act(() => {
        engine.stored.set(of, longChat(of, count))
        engine.chat(of, { lastSeq: 3 * count })
        knows(of, 3 * upTo)
      }),
    /** The engine takes its time to read a chat, or only these, until what this gives is called. */
    holds: (only?: string[]) => {
      const { part } = engine.client
      const goesOn = Promise.withResolvers<void>()
      engine.client.part = async (chatId, ...wanted) => {
        if (!only || only.includes(chatId)) await goesOn.promise
        return part(chatId, ...wanted)
      }
      return async () => {
        goesOn.resolve()
        await draws()
      }
    },
    /** The window comes to the front, or another one does. */
    front: async (is: boolean) => {
      vi.spyOn(document, 'hasFocus').mockReturnValue(is)
      act(() => void globalThis.dispatchEvent(new Event(is ? 'focus' : 'blur')))
      await draws()
    },
  }
}

test.each(CHATS)(
  'The chat of %s opens at its end, with a line above what they have not read and a button that leads there',
  async (...of) => {
    const { opens, dot, under, at, below, shows, way, presses, line, readTo } = await open(of)
    expect(dot()).toBe(true)
    await opens()
    expect(below()).toBe(0)
    expect(under()).toMatch(/ 10$/)
    expect([shows(), way()?.ariaLabel]).toEqual([['new', '3 new', 'up'], 'Go to the first of 3 new messages'])
    // They have opened it, so the lists say nothing more, and the line stays all the same.
    expect([dot(), readTo()]).toEqual([false, [36, 36]])
    await presses(way())
    expect(at()).toBe(40)
    // They have come to it, so the same button leads back to the end, and is not needed there. Nothing came since.
    expect([shows(), way()?.ariaLabel]).toEqual([['end', 'Latest', 'down'], 'Go to the latest message'])
    await presses(way())
    expect([below(), way(), line() !== null]).toEqual([0, null, true])
  },
)

test.each(CHATS)('The chat of %s that nobody has opened yet is read back to its first message', async (...of) => {
  const { opens, under, at, shows, way, presses, messages } = await open(of, { answers: 90, read: 0 })
  await opens()
  const before = messages().length
  // The line is further up than what is read, so nobody knows yet how much that is.
  expect([under(), way()?.textContent, shows()?.[2]]).toEqual([null, expect.stringMatching(/^\d\d\+ new$/), 'up'])
  expect(way()?.ariaLabel).toMatch(/^Go to the first of more than \d\d new messages$/)
  await presses(way())
  // Nothing stands above the first one, so it is at the very top.
  expect([under(), at()]).toEqual([expect.stringMatching(/ 1$/), 0])
  expect(messages().length).toBeGreaterThan(before)
  expect(shows()).toEqual(['end', 'Latest', 'down'])
})

test.each(CHATS)('In the chat of %s the line goes once they leave it, and once they write in it', async (...of) => {
  const other = { more: [done('prices', 'Prices')] }
  const one = await open(of, other)
  await one.opens()
  expect(one.line()).not.toBeNull()
  await one.opens('Prices')
  await one.opens()
  expect([one.line(), one.way(), one.dot()]).toEqual([null, null, false])
  one.close()

  const { opens, types, press, draws, line, below, way } = await open(of, other)
  await opens()
  types('And what is next?')
  expect(line()).not.toBeNull()
  await press('Send')
  await draws()
  expect([line(), below(), way()]).toEqual([null, 0, null])
})

test.each(CHATS)(
  'In the chat of %s it goes with a message that they write elsewhere, whose answer they see come',
  async (...of) => {
    const { engine, opens, line, below, way, dot, box } = await open(of, { read: 9 })
    await opens()
    expect(line()).not.toBeNull()
    // From their phone, a terminal or a card of another page.
    const id = [...engine.stored.keys()].find((one) => (engine.stored.get(one)?.length ?? 0) === 36) ?? ''
    const comes = async (...events: TurnEvent[]) => {
      act(() => {
        engine.comes(id, 'turn-13', ...events)
        engine.chat(id, { lastSeq: engine.stored.get(id)?.length ?? 0 })
      })
      await settle()
      await settle()
    }
    await comes(begins('And the letters?'))
    expect([line(), below()]).toEqual([null, 0])
    await comes(says(`They are fine. ${LINES.repeat(20)}`), ENDS)
    expect(box().textContent).toContain('They are fine.')
    expect([line(), way(), below(), dot()]).toEqual([null, null, 0, false])
  },
)

test.each([1100, 700])(
  'A chat that came in from the right has the line too, and keeps it on the whole page',
  async (width) => {
    const { press, presses, all, draws, line, under, at, way, shows, box, view } = await open(TASK, { width })
    await press('Board')
    await draws()
    await presses(all('[data-card]').find(({ textContent }) => textContent?.includes(LIST)))
    expect([view().dataset.view, under(), shows()]).toEqual(['beside', 'Look 10', ['new', '3 new', 'up']])
    await presses(way())
    expect(at()).toBe(40)
    const { scrollTop } = box()
    const before = line()
    await press('Open task')
    await draws()
    expect([view().dataset.view, line() === before, at(), box().scrollTop]).toEqual(['page', true, 40, scrollTop])
    // Back at the Board they have left it, and it comes in without one the next time.
    await press('Back to “Board”')
    await draws()
    await presses(all('[data-card]').find(({ textContent }) => textContent?.includes(LIST)))
    expect([view().dataset.view, line()]).toEqual(['beside', null])
  },
)

test('A conversation that just begins has no line above its first words, which came before its chat was there', async () => {
  const started = Promise.withResolvers<object>()
  const { engine, known } = keepsRead({
    tasks: [botTask()],
    answers: {
      'workspace.create': ({ id, name }) => {
        const workspace = { ...taskOf('new', String(name)).workspace, id: String(id), projectId: project.id }
        engine.tells({ kind: 'workspace', workspace })
        return workspace
      },
      'chat.create': ({ id, workspaceId, title }) => {
        const { chat: made } = taskOf('new', String(title), { status: 'new', lastTurn: null })
        const chat = { ...made, id: String(id), workspaceId: String(workspaceId) }
        engine.stored.set(chat.id, [])
        engine.tells({ kind: 'chat', chat })
        return chat
      },
      'turn.start': () => started.promise,
    },
  })
  const { types, press, holder, close } = await openWindow(engine)
  onTestFinished(close)
  types('Build the list')
  await press('Send')
  await settle()
  const [turn] = engine.turns()
  const id = String(turn?.chatId)
  act(() => {
    engine.comes(id, String(turn?.id), begins('Build the list'), says('I look at it first.'))
    engine.chat(id, { lastSeq: 2, status: 'running' })
  })
  await settle()
  expect(known.get(id)).toBe(2)
  await act(async () => started.resolve({ id: turn?.id }))
  await settle()
  expect(holder.textContent).toContain('I look at it first.')
  expect(holder.querySelector('[data-new]')).toBeNull()
})

test.each(CHATS)('In the chat of %s only what comes while another window is in front is new', async (...of) => {
  const its = await open(of, { read: 12 })
  const { opens, line, way, answered, front, under, shows, dot, readTo, readElsewhere } = its
  await opens()
  await answered(13)
  expect([line(), way(), dot()]).toEqual([null, null, false])
  await front(false)
  await answered(14)
  // What they read in another window meanwhile is not new here.
  readElsewhere()
  await answered(15)
  await answered(16)
  expect([under(), shows(), readTo()]).toEqual([expect.stringMatching(/ 15$/), ['new', '2 new', 'up'], [42, 48]])
  // Back in front it is read, and the line says where that began.
  await front(true)
  expect([under(), shows(), dot(), readTo()]).toEqual([
    ...[expect.stringMatching(/ 15$/), ['new', '2 new', 'up'], false, [48, 48]],
  ])
})

test.each(CHATS)(
  'In the chat of %s they have read what they saw its agent write, and the line stands above what it says after that',
  async (...of) => {
    const its = await open(of, { read: 12, its: { status: 'running' }, more: [done('prices', 'Prices')] })
    const { opens, writes, front, line, under, shows, readTo } = its
    const step: TurnEvent[] = [
      { type: 'tool.started', id: 'look', kind: 'command', title: 'pnpm test' },
      { type: 'tool.finished', id: 'look', ok: true },
    ]
    await opens()
    await writes(says('Answer 13. I look at the page first.'), ...step)
    // Nobody is told of each word that they read. The engine hears it once they look away.
    expect(readTo()).toEqual([36, 39])
    await opens('Prices')
    expect(readTo()).toEqual([39, 39])
    await writes(says('Answer 14. I have looked at it.'), ...step)
    await opens()
    expect([under(), shows()]).toEqual(['Answer 14', null])
    // The same while another window is in front, and where they left in the middle of what it was saying.
    await opens('Prices')
    await opens()
    expect(line()).toBeNull()
    await writes(says('Answer 15. This one'))
    await front(false)
    expect(readTo()).toEqual([43, 43])
    await writes(says(' goes on.'), ...step)
    await front(true)
    expect(under()).toBe('Answer 15')
  },
)

test.each(CHATS)(
  'In the chat of %s what comes while they read further up stays unread, and the line stands above it',
  async (...of) => {
    const its = await open(of, { read: 12, more: [done('prices', 'Prices')] })
    const { opens, goes, answered, under, shows, way, readTo, presses, at, below, dot, box } = its
    await opens()
    await goes(-700)
    const { scrollTop } = box()
    await answered(13)
    await answered(14)
    expect([box().scrollTop, under(), shows(), readTo()]).toEqual([
      ...[scrollTop, expect.stringMatching(/ 13$/), ['new', '2 new', 'down'], [36, 42]],
    ])
    // Where the line is, the lists have their dot, also for the chat on the screen and once they are gone from there.
    expect(dot()).toBe(true)
    await opens('Prices')
    expect(dot()).toBe(true)
    await opens()
    expect([below(), under(), shows(), dot()]).toEqual([
      ...[0, expect.stringMatching(/ 13$/), ['new', '2 new', 'up'], false],
    ])
    // As long as they have not come to the line it has all that comes.
    await goes(-100)
    await answered(15)
    expect([under(), shows()?.[1]]).toEqual([expect.stringMatching(/ 13$/), '3 new'])
    await presses(way())
    expect(at()).toBe(40)
    // While they have it in sight it stays there, and the way to the end says how much came since they were at that.
    await answered(16)
    expect([at(), under(), shows()]).toEqual([40, expect.stringMatching(/ 13$/), ['end', 'Latest 2 new', 'down']])
    await presses(way())
    expect([below(), readTo()]).toEqual([0, [48, 48]])
  },
)

test('Whoever jumps over the line has not come to it: the button leads there from the other side', async () => {
  const { opens, goes, shows, below } = await open(TASK)
  await opens()
  await goes(-1e6)
  expect(shows()).toEqual(['new', '3 new', 'down'])
  await goes(1e6)
  expect([below(), shows()]).toEqual([0, ['new', '3 new', 'up']])
})

test('Who scrolls to the line themselves has come to it, from below as from above, and a line in sight needs no way', async () => {
  for (const jumps of [0, -1e6]) {
    const { opens, goes, at, shows, close } = await open(TASK)
    await opens()
    await goes(jumps)
    await goes((at() ?? 0) - 300)
    expect([at(), shows()]).toEqual([300, ['end', 'Latest', 'down']])
    close()
  }
  const { opens, front, answered, under, way } = await open(TASK, { read: 12 })
  await opens()
  await front(false)
  await answered(13, 'It is short.')
  expect([under(), way()]).toEqual(['Look 13', null])
})

test.each([
  { top: 12, seen: false },
  { top: 30, seen: true },
])('A line $top px under the top of a chat, which is faint up to 24 px, is seen: $seen', async ({ top, seen }) => {
  const trial = await open(TASK, { read: 11 })
  await trial.opens()
  lowers((trial.at() ?? 0) - top)
  trial.close()
  const { opens, at, way, presses, shows } = await open(TASK, { read: 11 })
  await opens()
  expect([at(), shows()]).toEqual([top, seen ? null : ['new', '1 new', 'up']])
  if (seen) return
  await presses(way())
  expect([at(), way()]).toEqual([40, null])
})

test('From above they have not come to the line before they can read all of it', async () => {
  const { opens, goes, at, shows } = await open(TASK)
  await opens()
  await goes(-1e6)
  // The chat is 600 px high with the button over its last 44 px, and the line 40 px high here.
  await goes((at() ?? 0) - 530)
  expect([at(), shows()]).toEqual([530, ['new', '3 new', 'down']])
  await goes(20)
  expect([at(), shows()]).toEqual([510, ['end', 'Latest', 'down']])
})

test('What comes in the moment after the press does not take them back to the end', async () => {
  const { opens, way, answered, at, below } = await open(TASK)
  await opens()
  act(() => way()?.click())
  await answered(13)
  expect(at()).toBe(40)
  expect(below()).toBeGreaterThan(0)
})

test('Where it cannot be read back to the line, the chat says so at its top, and the button tries it again', async () => {
  const { opens, way, presses, box, view, line, at, engine } = await open(TASK, { answers: 90, read: 0 })
  await opens()
  const { part } = engine.client
  engine.client.part = async () => {
    throw new Error('The connection is lost')
  }
  await presses(way())
  expect([line(), box().scrollTop, way()?.dataset.way]).toEqual([null, 0, 'new'])
  expect(view().querySelector('[role="alert"]')?.textContent).toContain('The connection is lost')
  engine.client.part = part
  await presses(way())
  expect([at(), way()?.dataset.way]).toEqual([0, 'end'])
})

test('In a main chat what its tasks say, ask and show is new as well, while they read further up or are elsewhere', async () => {
  const its = await open(MAIN, { read: 12 })
  const { opens, goes, does, asks, front, under, shows, way, presses, at, below, box, readTo, dot, line } = its
  const answer = (words: string) => [begins('Go on'), says(`${words} ${LINES.repeat(20)}`), ENDS]
  await opens()
  // What comes while they look at the end of it they read as it comes.
  await does(ROWS, ...answer('There are two more.'))
  expect([below(), line(), way()]).toEqual([0, null, null])
  await goes(-700)
  const { scrollTop } = box()
  await does(COLOURS, ...answer('It is darker now.'))
  expect([box().scrollTop, under(), shows()]).toEqual([scrollTop, 'Task colours', ['new', '1 new', 'down']])
  const gets = await asks(ROWS, 'Delete the old ones?')
  await does(COLOURS, begins('Once more'), { type: 'turn.failed', reason: 'other', message: 'It broke' })
  expect([box().scrollTop, under(), shows()]).toEqual([scrollTop, 'Task colours', ['new', '3 new', 'down']])
  // Its tasks have a dot of their own in the lists, and the chat itself has said nothing.
  expect([dot(), readTo()]).toEqual([false, [36, 36]])
  await presses(way())
  expect([at(), shows()]).toEqual([40, ['end', 'Latest 3 new', 'down']])
  // A question goes from there once it is answered, and the number with it.
  await gets()
  expect([at(), shows()]).toEqual([40, ['end', 'Latest 2 new', 'down']])
  await presses(way())
  expect([below(), way(), under()]).toEqual([0, null, 'Task colours'])

  await front(false)
  await does(ROWS, ...answer('There is one more.'))
  await front(true)
  expect([under(), line()?.nextElementSibling?.textContent, below()]).toEqual([
    ...['Task rows', expect.stringContaining('There is one more.'), 0],
  ])
})

test('A question that they saw last in a main chat and that is answered by now leaves them the way to what came since', async () => {
  const { opens, asks, goes, does, presses, way, shows, at, below } = await open(MAIN, { read: 12 })
  await opens()
  const gets = await asks(ROWS, 'Delete the old ones?')
  await goes(-120)
  await gets()
  expect([below() > 2, below() < 160]).toEqual([true, true])
  await does(ROWS, says(LINES.repeat(20)), ENDS)
  expect(shows()).toEqual(['new', '1 new', 'down'])
  await presses(way())
  // The end is near, and what they saw there last is gone: the way there shows all the same.
  expect([at(), below() > 2, below() < 160, shows()]).toEqual([40, true, true, ['end', 'Latest 1 new', 'down']])
})

test('Who comes back to a main chat has the line above what its tasks did since they were there', async () => {
  const its = await open(MAIN, { read: 12, more: [done('prices', 'Prices')] })
  const { opens, does, answered, dot, under, shows, line, engine, close } = its
  await opens()
  await does(ROWS, begins('Go on'), says('There are two more.'), ENDS)
  await opens('Prices')
  await opens()
  expect(line()).toBeNull()
  await opens('Prices')
  await does(COLOURS, begins('Go on'), says('It is darker now.'), ENDS)
  // The lists say of the chat itself only what its own agent did, and that each of its tasks has done something.
  expect(dot()).toBe(false)
  await opens()
  expect([under(), line()?.nextElementSibling?.textContent]).toEqual([
    ...['Task colours', expect.stringContaining('It is darker now.')],
  ])
  await opens('Prices')
  await does(ROWS, begins('Go on'), says('There is one more.'), ENDS)
  await answered(13)
  expect(dot()).toBe(true)
  close()
  // A window that has not been there knows only how far they have read the chat itself, and what came after that is new.
  const window = await openWindow(engine)
  onTestFinished(window.close)
  await window.open(LIST)
  const found = window.holder.querySelector('[data-new]')?.nextElementSibling?.textContent
  expect([found, shows()]).toEqual([expect.stringContaining('There are two more.'), null])
})

test('What its tasks did before this window was there is not new, also where a main chat opens behind another window', async () => {
  const did = { [ROWS]: [[timeAt(13), begins('Go on'), says('There are two more.'), ENDS]] } satisfies Given['did']
  const { opens, front, holds, box, line, way, below } = await open(MAIN, { read: 12, did })
  await front(false)
  const tasksAreRead = holds([COLOURS, ROWS])
  await opens()
  await tasksAreRead()
  await front(true)
  expect(box().textContent).toContain('There are two more.')
  expect([line(), way(), below()]).toEqual([null, null, 0])
})

/** A main chat of which one task has done much since they read it, so that only the end of that is read at first. */
const LATE: Given = {
  did: {
    [ROWS]: Array.from({ length: 90 }, (_, n) => [
      ...([timeAt(9) + 10 + 3 * n, begins(`Row ${n + 1}?`), says(`Row ${n + 1}.`), ENDS] as const),
    ]),
  },
}

test('A main chat is read back to the line in its tasks too, and where one of them cannot be read its top says so', async () => {
  const { opens, presses, way, shows, under, at: top, line, box, view, engine, messages } = await open(MAIN, LATE)
  await opens()
  const before = messages().length
  expect([line(), shows()]).toEqual([null, ['new', expect.stringMatching(/^\d\d\+ new$/), 'up']])
  const { part } = engine.client
  engine.client.part = async (chatId, ...wanted) => {
    if (chatId === ROWS) throw new Error('The connection is lost')
    return part(chatId, ...wanted)
  }
  await presses(way())
  expect([line(), box().scrollTop, shows()?.[0]]).toEqual([null, 0, 'new'])
  expect(view().querySelector('[role="alert"]')?.textContent).toContain('The connection is lost')
  engine.client.part = part
  await presses(way())
  expect([top(), under(), line()?.nextElementSibling?.textContent]).toEqual([
    ...[40, 'Task rows', expect.stringContaining('Row 1.')],
  ])
  expect([messages().length > before, shows()]).toEqual([true, ['end', 'Latest', 'down']])
})

/** What they do after they pressed the way to a line, before the chat is read back to it, and how the chat stands then. */
type Opened = Awaited<ReturnType<typeof open>>
const DOWN = { key: 'ArrowDown', code: 'ArrowDown', metaKey: true, bubbles: true }
const MEANWHILE: [what: string, does: (its: Opened) => Promise<unknown> | unknown, below: number][] = [
  [
    'scrolls a little',
    async ({ hands, goes }) => {
      hands(new WheelEvent('wheel', { deltaY: -90 }))
      await goes(-90)
    },
    90,
  ],
  ['goes to its end', ({ hands }) => hands(new KeyboardEvent('keydown', DOWN), document.body), 0],
  [
    'presses something in it',
    ({ hands, box }) =>
      hands(new Event('pointerdown', { bubbles: true }), box().querySelector('[data-message]') ?? box()),
    0,
  ],
  [
    'types into a field of it',
    ({ hands, box }) => {
      const field = document.createElement('input')
      box().append(field)
      hands(new KeyboardEvent('keydown', { key: 'a', bubbles: true }), field)
    },
    0,
  ],
]

test.each(CHATS.flatMap((of) => MEANWHILE.map((how) => [of[0], how[0], of, how] as const)))(
  'Whoever presses the way to a line in the chat of %s and %s before it is read back stays where they are',
  async (_, __, of, [, does, left]) => {
    const its = await open(of, { answers: 90, read: 0 })
    const { opens, holds, presses, way, below, line, shows } = its
    await opens()
    const comes = holds()
    await presses(way())
    expect([below(), way()?.dataset.way]).toEqual([0, 'new'])
    await does(its)
    expect(below()).toBe(left)
    await comes()
    // It is read by then, and the way is there for who still wants to go.
    expect([below(), line() !== null, shows()]).toEqual([left, true, ['new', expect.stringMatching(/^\d+ new$/), 'up']])
    await presses(way())
    expect(shows()).toEqual(['end', 'Latest', 'down'])
  },
)

test.each(CHATS)(
  'Whoever presses the way to a line in the chat of %s and writes before it is read back sees what they wrote',
  async (...of) => {
    const { opens, holds, presses, way, types, press, draws, below, line } = await open(of, { answers: 90, read: 0 })
    await opens()
    const comes = holds()
    await presses(way())
    types('And what is next?')
    await press('Send')
    await draws()
    await comes()
    expect([below(), line(), way()]).toEqual([0, null, null])
  },
)

test.each(CHATS)(
  'Nothing that comes moves the chat of %s while it is read back, and then the line is there',
  async (...of) => {
    const { opens, holds, presses, way, answered, box, below, line, shows } = await open(of, { answers: 90, read: 0 })
    await opens()
    const comes = holds()
    await presses(way())
    const { scrollTop } = box()
    await answered(91)
    expect([box().scrollTop, below() > 0, line()]).toEqual([scrollTop, true, null])
    await comes()
    expect([line() !== null, shows()?.[0]]).toEqual([true, 'end'])
  },
)

test.each(['they have not been to', 'they have just been to'])(
  'The next chat, which %s, opens at its end, whatever they wanted to see in the one before, and has a line of its own',
  async (which) => {
    const its = await open(TASK, { answers: 90, read: 0, more: [done('prices', 'Prices')] })
    const { opens, fills, does, holds, presses, way, under, below, shows, engine } = its
    fills('prices', 12, 12)
    if (which === 'they have just been to') await opens('Prices')
    await opens()
    for (let n = 13; n <= 21; n++)
      await does('prices', begins(`Look ${n}`, { byBot: true }), says(`Answer ${n}. ${LINES.repeat(12)}`), ENDS)
    act(() => engine.chat('prices', { lastSeq: 3 * 21 }))
    const comes = holds()
    await presses(way())
    await opens('Prices')
    await comes()
    expect([below(), under(), shows()]).toEqual([0, 'Look 13', ['new', '9 new', 'up']])
    await opens()
    expect([below(), way()]).toEqual([0, null])
  },
)

test('A line that they have come to says nothing of the one in the next chat, which begins after as many events', async () => {
  const { opens, fills, presses, way, shows, at } = await open(TASK, { more: [done('prices', 'Prices')] })
  fills('prices', 12, 9)
  await opens()
  await presses(way())
  expect([at(), shows()]).toEqual([40, ['end', 'Latest', 'down']])
  await opens('Prices')
  expect(shows()).toEqual(['new', '3 new', 'up'])
})

/** So many steps in 90 turns that a chat which shows its end does not keep all of them. */
const MUCH = Array.from({ length: 90 }, (_, n) =>
  Array.from({ length: 50 }, (_, at): TurnEvent[] => [
    { type: 'tool.started', id: `step-${n}-${at}`, kind: 'command', title: `row ${at}` },
    { type: 'tool.finished', id: `step-${n}-${at}`, ok: true },
  ]).flat(),
)

test.each([TASK, MAIN].flatMap((of) => [0, -300].map((up) => [of[0], up, of] as const)))(
  'Where only steps are before what is read of the chat of %s nobody is taken anywhere from %i px',
  async (_, up, of) => {
    // Its agent goes on again and again, and has nothing to say.
    const then = MUCH.map((steps, n) => [begins('Go on', { byVecdo: true }), ...steps, ...(n < 89 ? [ENDS] : [])])
    const its = await open(of, { read: 12, its: { status: 'running' }, then })
    const { opens, goes, presses, way, shows, line, below, writes, readTo } = its
    expect(readTo()[1]).toBeGreaterThan(MOST_EVENTS)
    await opens()
    await goes(up)
    const before = below()
    expect([line(), shows()]).toEqual([null, ['new', '1+ new', 'up']])
    await presses(way())
    expect([below(), line(), way()?.dataset.way ?? null]).toEqual([before, null, up ? 'end' : null])
    // The chat goes on as before, and the button does not come back for these steps.
    await writes(says(LINES.repeat(4)))
    expect([below() === 0, line() === null, way()?.dataset.way ?? null]).toEqual(
      up ? [false, false, 'new'] : [true, true, null],
    )
  },
)

test('A long main chat lets go of nothing that was read back until it is read back to the line', async () => {
  const then = MUCH.map((steps, n) => [
    begins(`Look ${n + 2}`, { byBot: true }),
    ...steps,
    says(`Answer ${n + 2}.`),
    ENDS,
  ])
  const { opens, presses, way, at, under, line, readTo } = await open(MAIN, { ...LATE, answers: 1, read: 1, then })
  expect(readTo()[1]).toBeGreaterThan(MOST_EVENTS)
  await opens()
  expect([line(), way()?.dataset.way]).toEqual([null, 'new'])
  await presses(way())
  expect([at(), under()]).toEqual([40, 'Task colours'])
})

test('From its end a chat goes on with what comes, also where it could not be read back and they do something else', async () => {
  const its = await open(TASK, { answers: 90, read: 0 })
  const { opens, engine, holds, presses, way, hands, box, answered, below } = its
  await opens()
  engine.client.part = async () => {
    throw new Error('The connection is lost')
  }
  const comes = holds()
  await presses(way())
  hands(new Event('pointerdown', { bubbles: true }), box().querySelector('[data-message]') ?? box())
  await comes()
  await answered(91)
  expect(below()).toBe(0)
})

test('With the keyboard the keys go to a line that is read back first, unless they have gone elsewhere meanwhile', async () => {
  for (const stays of [true, false]) {
    const { opens, holds, presses, way, line, at, editor, close } = await open(TASK, { answers: 90, read: 0 })
    await opens()
    const comes = holds()
    await presses(way(), { byKeys: true })
    if (!stays) act(() => editor().focus())
    await comes()
    expect([at(), document.activeElement === (stays ? line() : editor())]).toEqual([0, true])
    close()
  }
})

test('What comes while something lies over a chat is new: another chat in the panel, or the tools over the window', async () => {
  const PRICES = 'prices-by-season'
  const its = await open(TASK, { read: 12, width: 1100, more: [done(PRICES, 'Prices')] })
  const { press, presses, all, draws, opens, view, writes, answered, under, line, readTo } = its
  const card = () => all('[data-card]').find(({ textContent }) => textContent?.includes(LIST))
  await press('Board')
  await draws()
  await presses(card())
  await writes(says(`It waits for ${taskLink('Prices', PRICES)}.`))
  await presses(all('a[data-task]', view())[0])
  expect([view().ariaLabel, line()]).toEqual(['The chat of “Prices”', null])
  await answered(13)
  expect(readTo()).toEqual([37, 40])
  await press(`Back to “${LIST}”`)
  await draws()
  expect([view().ariaLabel, under()]).toEqual([`The chat of “${LIST}”`, 'Look 13'])

  await press('Close')
  await draws()
  await opens()
  expect(line()).toBeNull()
  await press('Tool panel')
  await draws()
  await press('Over the whole window')
  await draws()
  await answered(14)
  expect(readTo()).toEqual([40, 43])
  await presses(all('[data-whole-toggle]')[0])
  expect([under(), readTo()]).toEqual(['Look 14', [43, 43]])
})

test('A task that they mark as unread has the line above its last answer at once, and when they come back', async () => {
  const its = await open(TASK, { read: 12, more: [done('prices', 'Prices')] })
  const { opens, press, presses, all, under, dot, line } = its
  await opens()
  expect([line(), dot()]).toEqual([null, false])
  await press(`What to do with ${LIST}`)
  await presses(all('[role="menuitem"]', document.body).find(({ textContent }) => textContent?.includes('unread')))
  expect([under(), dot()]).toEqual(['Answer 12', true])
  await opens('Prices')
  expect(dot()).toBe(true)
  await opens()
  expect([under(), dot()]).toEqual(['Answer 12', false])
})

/** A task whose agent waits for a yes to a push, with its card under the chat. */
const WAITS: Decision = {
  ...{ id: 'd-list', chatId: '', turnId: 'turn-12', accountId: account.id, category: 'push' },
  ...{ title: 'Push to the server?', about: null, detail: 'git push origin list', options: [], multiple: false },
  ...{ status: 'waiting', answer: null, createdAt: NOW, answeredAt: null, byVecdo: false, byDecider: false },
  ...{ deciding: false, trash: null, also: [], consequence: null },
}
async function waiting() {
  const lastTurn = { id: 'turn-12', accountId: account.id, model: 'opus', status: 'running' }
  const waitsFor = { decisionId: WAITS.id, title: WAITS.title, category: 'push' }
  const state = stands('needs', { waitsFor: 'answer', what: 'Waits for your answer', at: NOW })
  const its = { status: 'waiting', lastTurn, waitingFor: waitsFor, state } as unknown as Partial<Chat>
  const window = await open(TASK, { decisions: [WAITS], its })
  await window.opens()
  const allow = window.button('Allow once')
  reads()
  const answers = () => window.engine.asked.filter(({ method }) => method === 'decision.answer')
  return { ...window, allow, answers }
}

test('Who presses the way to the line twice allows nothing with the second press, where a card may stand then', async () => {
  const { way, allow, answers, at, draws, presses, goes, box } = await waiting()
  /** A press of the mouse on what is under it then, the how manieth in a row. */
  const clicks = (on: Element | null, detail: number) =>
    act(() => {
      on?.dispatchEvent(new Event('pointerdown', { bubbles: true, cancelable: true }))
      for (const type of ['mousedown', 'mouseup', 'click'])
        on?.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail }))
    })
  expect(way()?.dataset.way).toBe('new')
  clicks(way(), 1)
  clicks(allow, 2)
  await draws()
  expect([at(), answers()]).toEqual([40, []])
  // The next one is meant for what stands there.
  clicks(allow, 1)
  expect(answers()).toHaveLength(1)
  // What may stand there besides a card has no guard of its own, like a button of an answer.
  await presses(way())
  expect(way()).toBeNull()
  await goes(-1e6)
  const pressed = vi.fn()
  const other = document.createElement('button')
  other.addEventListener('click', pressed)
  box().append(other)
  clicks(way(), 1)
  clicks(other, 2)
  clicks(other, 3)
  expect(pressed).not.toHaveBeenCalled()
  clicks(other, 1)
  expect(pressed).toHaveBeenCalledOnce()
})

test('With the keyboard the keys go to the line, and back to the chat, never to what allows something', async () => {
  const { way, presses, line, answers, below, box, goes } = await waiting()
  await presses(way(), { byKeys: true })
  expect(document.activeElement).toBe(line())
  const held = { key: 'Enter', repeat: true, bubbles: true, cancelable: true }
  act(() => void document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', held)))
  await presses(way(), { byKeys: true })
  // The button has gone, and the keys with it would be nowhere.
  expect([way(), below(), document.activeElement === box(), answers()]).toEqual([null, 0, true, []])
  // The mouse leaves them where they are.
  const field = document.createElement('input')
  box().append(field)
  await goes(-1e6)
  field.focus()
  await presses(way())
  expect([below(), document.activeElement === field]).toEqual([0, true])
})

test('From near it goes there smoothly, and at once from far away or where things should not move', async () => {
  for (const [read, motion, behavior] of [
    [10, '', 'smooth'],
    [10, 'less', 'auto'],
    [2, '', 'auto'],
  ] as const) {
    const { opens, presses, way, at, close } = await open(TASK, { read })
    document.documentElement.dataset.motion = motion
    await opens()
    const scrolls = vi.spyOn(HTMLElement.prototype, 'scrollTo')
    await presses(way())
    expect(scrolls).toHaveBeenNthCalledWith(1, expect.objectContaining({ behavior }))
    expect(at()).toBe(40)
    scrolls.mockRestore()
    delete document.documentElement.dataset.motion
    close()
  }
})
