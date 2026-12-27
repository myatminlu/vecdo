import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { Turn, TurnEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { Store } from '../src/store.ts'
import { TheirWords } from '../src/their-words.ts'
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
  const turn = (words: string, ...events: TurnEvent[]): Turn => {
    now += MINUTE
    const started = store.startTurn({ id: randomUUID(), chatId, accountId, model: 'opus', text: words } as never)
    for (const event of events) store.append(started, event)
    now += MINUTE
    return started
  }
  /** What the user writes while the agent of a turn works. */
  const add = (to: Turn, words: string) => {
    now += MINUTE
    store.append(to, { type: 'message.added', id: randomUUID(), text: words })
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
    await their.ask(of, { line: 'vercel deploy --prod', kinds: ['deploy'], titles: ['Deploy?'], named: null })
    return asked.mock.calls.at(-1)?.[1].words.at(-1)?.text
  }
  return { store, chatId, turn, add, newest, later }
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

test('what is read of a chat grows with it, and nothing after a message counts as before it', () => {
  const { store, chatId, turn, add } = setup()
  const runs = turn('One', text('a'), text('b'))
  expect(store.wroteBefore(chatId, 99).map(({ by, text: words }) => [by, words])).toEqual([
    ['user', 'One'],
    ['agent', 'ab'],
  ])
  store.append(runs, text('c'))
  add(runs, 'Two')
  store.append(runs, text('d'))
  const [first, second] = store.ownerWords(chatId, 5)
  expect(store.wroteBefore(chatId, first?.seq ?? 0)).toEqual([])
  expect(store.wroteBefore(chatId, second?.seq ?? 0).map(({ text: words }) => words)).toEqual(['One', 'abc'])
  expect(store.wroteBefore(chatId, 99).map(({ text: words }) => words)).toEqual(['One', 'abc', 'Two', 'd'])
})
