import { expect, test } from 'vitest'
import { TurnEvent, type Woke, wokeLine, wokeTaskLine, wokeTasks } from '../src/index.ts'

// A wake-up of a chat about the tasks it split off, as every client says it: the same words in the app and the terminal.

const task = (kind: string, name: string, detail: string | null = null) => ({
  ...{ kind, name, detail },
  ...{ workspaceId: crypto.randomUUID(), chatId: crypto.randomUUID() },
})

test('a wake-up says in one line how many tasks finished, ask, failed or wait', () => {
  const woke: Woke = {
    tasks: [
      task('task.finished', 'One'),
      task('task.asks', 'Two', 'Which runner? — Vitest · Jest'),
      task('task.finished', 'Three'),
      task('task.failed', 'Four', 'The agent ended unexpectedly'),
      task('task.waits', 'Five'),
      task('task.finished', 'Six'),
    ],
  }
  expect(wokeLine(woke)).toBe('Vecdo woke this chat: 3 tasks finished, 1 asks, 1 failed, 1 waits for you')
  expect(wokeLine({ tasks: [task('task.finished', 'One')] })).toBe('Vecdo woke this chat: 1 task finished')
  expect(wokeLine({ tasks: [task('task.asks', 'One'), task('task.asks', 'Two')] })).toBe('Vecdo woke this chat: 2 ask')
  expect(wokeTaskLine(woke.tasks[0] as Woke['tasks'][number])).toBe('finished')
  expect(wokeTaskLine(woke.tasks[1] as Woke['tasks'][number])).toBe('asks: Which runner? — Vitest · Jest')
  expect(wokeTasks({ tasks: woke.tasks.slice(3, 5) })).toBe(
    '  Four: failed: The agent ended unexpectedly\n  Five: waits for you',
  )
})

test('a kind of news that this client does not know yet is still told, and one that is broken breaks no turn', () => {
  // A later engine tells of more, like a pull request that went red: an older client says that there is news.
  const later: Woke = { tasks: [task('task.finished', 'One'), task('pull.red', 'Two', 'CI failed')] }
  expect(wokeLine(later)).toBe('Vecdo woke this chat: 1 task finished, 1 with news')
  expect(wokeTaskLine(later.tasks[1] as Woke['tasks'][number])).toBe('has news: CI failed')
  expect(wokeLine({ tasks: [] })).toBe('Vecdo woke this chat: its tasks have news')
  const started = { type: 'turn.started', accountId: crypto.randomUUID(), model: 'm1', text: 'Vecdo woke you.' }
  expect(TurnEvent.parse({ ...started, byVecdo: true, woke: later })).toMatchObject({ woke: later })
  expect(TurnEvent.parse({ ...started, byVecdo: true, woke: { tasks: 'none' } })).toMatchObject({
    ...{ type: 'turn.started', byVecdo: true },
    woke: undefined,
  })
})
