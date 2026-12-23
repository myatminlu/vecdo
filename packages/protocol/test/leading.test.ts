import { expect, test } from 'vitest'
import { type Leading, ledTasks } from '../src/index.ts'

// Which tasks Vecdo Bot leads: the nearest word of the user counts, on the way from a task up through its main chats.

const BOT = 'chat-bot'
/** A task whose only chat has its name behind `chat-`. */
const task = (id: string, more: Partial<Leading> = {}): Leading => ({
  id,
  projectId: 'shop',
  leadChatId: null,
  ...more,
})
const led = (tasks: Leading[], projects: string[] = []) =>
  [
    ...ledTasks(tasks, {
      botId: BOT,
      projects: new Set(projects),
      placeOf: (chatId) => (chatId.startsWith('chat-') ? chatId.slice('chat-'.length) : undefined),
    }),
  ].toSorted()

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
  // Both at once, as only a broken store could say it: the user's.
  expect(led([task('both', { handedAt: 1, keptAt: 1 }), task('own', { leadChatId: BOT, keptAt: 1 })])).toEqual([])
})

test('tasks that name each other as their main chat have an end', () => {
  const round = [task('a', { leadChatId: 'chat-b' }), task('b', { leadChatId: 'chat-a' })]
  expect(led(round)).toEqual([])
  expect(led(round, ['shop'])).toEqual(['a', 'b'])
  expect(led([task('self', { leadChatId: 'chat-self' })])).toEqual([])
})
