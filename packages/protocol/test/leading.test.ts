import { expect, test } from 'vitest'
import { type Leading, type LeadingBy, leadsProject, ledTasks, unaskedTasks } from '../src/index.ts'

// Which tasks Vecdo Bot leads: the nearest word of the user counts, on the way from a task up through its main chats.

const BOT = 'chat-bot'
/** A task whose only chat has its name behind `chat-`. */
const task = (id: string, more: Partial<Leading> = {}): Leading => ({
  id,
  projectId: 'shop',
  leadChatId: null,
  ...more,
})
const by = (projects: string[], everything: { kept: string[] } | null): LeadingBy => ({
  botId: BOT,
  projects: ['shop', 'site', 'computer'].map((id) => ({
    ...{ id, computer: id === 'computer', handedAt: projects.includes(id) ? 1 : null },
  })),
  placeOf: (chatId) => (chatId.startsWith('chat-') ? chatId.slice('chat-'.length) : undefined),
  everything,
})
const led = (tasks: Leading[], projects: string[] = [], everything: { kept: string[] } | null = null) =>
  [...ledTasks(tasks, by(projects, everything))].toSorted()
const unasked = (tasks: Leading[], projects: string[] = [], everything: { kept: string[] } | null = null) =>
  [...unaskedTasks(tasks, by(projects, everything))].toSorted()

test('it leads what it started, what was handed over, and what these split off', () => {
  const tasks = [
    task('started', { leadChatId: BOT }),
    task('handed', { handedAt: 1 }),
    task('mine'),
    ...['started', 'handed', 'mine'].map((of) => task(`${of}-split`, { leadChatId: `chat-${of}` })),
  ]
  expect(led(tasks)).toEqual(['handed', 'handed-split', 'started', 'started-split'])
  expect(led([])).toEqual([])
})

test('a project that is handed over brings its tasks, and what they split off into another project', () => {
  const tasks = [
    task('a'),
    task('b', { leadChatId: 'chat-a', projectId: 'site' }),
    task('c', { projectId: 'site' }),
    // Split off into the project by a chat of another one, and by a chat that is gone.
    task('d', { leadChatId: 'chat-c' }),
    task('e', { leadChatId: 'gone' }),
  ]
  expect(led(tasks, ['shop'])).toEqual(['a', 'b', 'd', 'e'])
  expect(led(tasks, ['site'])).toEqual(['b', 'c', 'd'])
  expect(led(tasks, ['other'])).toEqual([])
})

test('what the user keeps is theirs with what it splits off, and only a nearer word of theirs changes that', () => {
  const tasks = [
    task('top', { keptAt: 2 }),
    task('below', { leadChatId: 'chat-top' }),
    task('given', { leadChatId: 'chat-top', handedAt: 3 }),
    task('deeper', { leadChatId: 'chat-given' }),
    task('beside'),
  ]
  expect(led(tasks, ['shop'])).toEqual(['beside', 'deeper', 'given'])
  // Kept below something that the bot leads.
  const kept = [task('handed', { handedAt: 1 }), task('mine', { leadChatId: 'chat-handed', keptAt: 2 })]
  expect(led(kept)).toEqual(['handed'])
  // Handed over only until a time, they keep it after that, and what it split off.
  const until = [task('until', { handedAt: 1, keptAt: 9 }), task('split', { leadChatId: 'chat-until' })]
  expect(led(until, ['shop'])).toEqual(['split', 'until'])
  expect(led([{ ...task('until'), keptAt: 9 }, ...until.slice(1)], ['shop'])).toEqual([])
})

test('tasks that name each other as their main chat have an end', () => {
  const round = [task('a', { leadChatId: 'chat-b' }), task('b', { leadChatId: 'chat-a' })]
  expect(led(round)).toEqual([])
  expect(led(round, ['shop'])).toEqual(['a', 'b'])
  expect(led([task('self', { leadChatId: 'chat-self' })])).toEqual([])
})

test('everything is every project but This computer, and only what was taken back since is the user’s', () => {
  const tasks = [
    task('a'),
    task('b', { projectId: 'site' }),
    task('here', { projectId: 'computer' }),
    // Split off by a task of a project, and one that is handed over by itself, as before.
    task('here-split', { projectId: 'computer', leadChatId: 'chat-a' }),
    task('here-handed', { projectId: 'computer', handedAt: 1 }),
    // Kept before everything was handed over, which counts again when it is over.
    task('kept', { keptAt: 1 }),
    task('kept-split', { leadChatId: 'chat-kept' }),
  ]
  const all = ['a', 'b', 'here-handed', 'here-split', 'kept', 'kept-split']
  expect(led(tasks, [], { kept: [] })).toEqual(all)
  expect(led(tasks, ['shop'])).toEqual(['a', 'here-handed', 'here-split'])
  // Taken back since: one task with what it split off, and a whole project, unless that is handed over by itself again.
  expect(led(tasks, [], { kept: ['kept'] })).toEqual(['a', 'b', 'here-handed', 'here-split'])
  expect(led(tasks, [], { kept: ['shop'] })).toEqual(['b', 'here-handed'])
  expect(led(tasks, ['shop'], { kept: ['shop', 'site', 'a'] })).toEqual(['here-handed', 'kept', 'kept-split'])
  // This computer is nobody's as a whole, whatever its row says.
  expect(led(tasks, ['computer'], { kept: ['shop', 'site'] })).toEqual(['here-handed'])
  // Until its own time is over it is handed over by itself, also when it was taken back before that.
  expect(led([task('again', { handedAt: 2 })], [], { kept: ['again'] })).toEqual(['again'])
})

test('a whole project is the bot’s by itself or with everything, and This computer never', () => {
  const [shop, site] = [
    { id: 'shop', handedAt: null },
    { id: 'site', handedAt: 1 },
  ]
  expect([shop, site].map((project) => leadsProject(project, null))).toEqual([false, true])
  expect([shop, site].map((project) => leadsProject(project, { kept: [] }))).toEqual([true, true])
  // Taken back since, unless it was handed over by itself again.
  expect([shop, site].map((project) => leadsProject(project, { kept: ['shop', 'site'] }))).toEqual([false, true])
  const computer = { id: 'computer', computer: true, handedAt: 1 }
  expect([null, { kept: [] }].map((everything) => leadsProject(computer, everything))).toEqual([false, false])
})

test('nobody is asked in what is handed over with everything, and in nothing that came one by one', () => {
  const tasks = [
    task('a'),
    task('a-split', { leadChatId: 'chat-a', projectId: 'site' }),
    task('b', { projectId: 'site' }),
    task('b-split', { leadChatId: 'chat-b' }),
    task('started', { leadChatId: BOT }),
    task('handed', { handedAt: 1 }),
    task('here', { projectId: 'computer', handedAt: 1 }),
    task('here-split', { projectId: 'computer', leadChatId: 'chat-a' }),
  ]
  // Led as before, each asks.
  expect(led(tasks, ['shop'])).toEqual(['a', 'a-split', 'b-split', 'handed', 'here', 'here-split', 'started'])
  expect(unasked(tasks, ['shop', 'site'])).toEqual([])
  const all = ['a', 'a-split', 'b', 'b-split', 'handed', 'started']
  expect(unasked(tasks, [], { kept: [] })).toEqual(all)
  // Taken back: a task asks with what it split off, and a project with all in it, whoever leads them.
  expect(unasked(tasks, [], { kept: ['a'] })).toEqual(['b', 'b-split', 'handed', 'started'])
  expect(unasked(tasks, [], { kept: ['shop'] })).toEqual(['a-split', 'b'])
  // Handed over by themselves again they are led, and ask.
  const again = tasks.map((one) => (one.id === 'a' ? { ...one, handedAt: 2 } : one))
  expect(led(again, ['shop'], { kept: ['a', 'shop'] })).toContain('a-split')
  expect(unasked(again, ['shop'], { kept: ['a'] })).toEqual(['b', 'b-split', 'handed', 'started'])
  expect(unasked(again, ['shop'], { kept: ['a', 'shop'] })).toEqual(['b'])
})
