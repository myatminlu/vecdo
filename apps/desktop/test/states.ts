import { asksWords, type Chat, type Stood, type TaskIs, type TaskState } from '@vecdo/protocol'

// How the engine says that a task stands (`Chat.state`), for tests of what the app shows of it. That the engine says it
// right is in apps/engine/test/task-states.test.ts, and that both fit together in task-marks.test.ts.

export const stands = (is: TaskIs, more: Partial<TaskState> = {}): TaskState => ({
  ...{ is, what: null, detail: null, at: 0 },
  ...more,
})

/** That its last answer asks this first, and `count` things in all, since `at`. */
export const asking = (text: string, at = 0, count = 1): TaskState =>
  stands('needs', { waitsFor: 'answer', what: asksWords(count), detail: text, at, asks: { count, at } })

/** What the mark of a chat reads of it, for tests that need no whole chat. */
export const stood = (status: Chat['status'], more: Partial<Stood> = {}): Stood => ({
  ...{ status, lastTurn: null, waitingFor: null, updatedAt: 0 },
  ...more,
})
