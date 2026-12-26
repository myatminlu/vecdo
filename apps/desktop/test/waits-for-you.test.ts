import type { Chat, Rests, Workspace } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { runState } from '../src/renderer/automations/plan.ts'
import { badgeOf, changesOf, DEFAULT_PREFS, type Seen } from '../src/renderer/notify/plan.ts'
import { stateOf } from '../src/renderer/project/plan.ts'
import { decisionBoxOf } from '../src/renderer/shell/lead.ts'
import {
  canToggleRead,
  DEFAULT_VIEW,
  isRunning,
  isUnreadChat,
  markStatus,
  sidebarProjects,
  type Task,
  tabMark,
  taskGroups,
} from '../src/renderer/shell/plan.ts'

// A task whose agent has ended its answer and only waits for its commands in the background, as the owner chose on
// 2026-12-23: with something to do for the user it waits for them, in the Decision Box; without, it has something new.

const PROJECT = {
  ...{ id: 'shop', name: 'shop', path: '/shop', git: true, branch: 'main', createdAt: 0, usedAt: 1, hiddenAt: null },
  ...{ repositories: [], access: 'guarded' as const, computer: false },
}
const TODO = { text: 'Allow the dialog of macOS', count: 1, at: 50 }
const resting = (todo: Rests['todo'], fields: Partial<Rests> = {}): Rests => ({
  ...{ since: 50, seq: 7, jobs: 1, todo },
  ...fields,
})

function task(title: string, rests: Rests | null, fields: Partial<Chat> = {}, leadChatId: string | null = null): Task {
  const workspace: Workspace = {
    ...{ id: `w-${title}`, projectId: 'shop', name: title, branch: 'b', path: '/t', base: null, copy: false },
    ...{ repositories: [], leadChatId, automationId: null, createdAt: 0, archivedAt: null },
  }
  const chat: Chat = {
    ...{ id: `c-${title}`, workspaceId: workspace.id, title, createdAt: 0, lastTurn: null, lastSeq: 8, readSeq: 3 },
    ...{ status: 'running', waitingFor: null, rests, updatedAt: 10, context: null, continues: null },
    ...fields,
  }
  return { workspace, chat }
}

test('a tab with something to do has the amber dot until it is done, one that only answered the blue dot until read', () => {
  const mark = (of: Task, seen = false) => tabMark(of.chat, 'red', seen)?.kind ?? null
  const todo = task('todo', resting(TODO))
  expect([mark(todo), mark(todo, true)]).toEqual(['question', 'question'])
  expect(mark(task('todo', resting(TODO), { readSeq: 8 }))).toBe('question')
  const answered = task('answered', resting(null))
  // Read, it works on in the background, as Pixel V says.
  expect([mark(answered), mark(answered, true)]).toEqual(['answer', 'working'])
  // That a command of it ended after the answer is nothing to read.
  expect(mark(task('answered', resting(null), { readSeq: 7, lastSeq: 9 }))).toBe('working')
  expect(mark(task('works', null))).toBe('working')
  // An engine from before says nothing about it.
  const { rests: _, ...older } = task('older', null).chat
  expect(tabMark(older, 'red', false)?.kind).toBe('working')
})

test('only what answered is unread, and what waits for the user is not running', () => {
  const [todo, answered, works] = [task('a', resting(TODO)), task('b', resting(null)), task('c', null)]
  expect([todo, answered, works].map(({ chat }) => isUnreadChat(chat))).toEqual([false, true, false])
  expect([todo, answered, works].map(({ chat }) => canToggleRead(chat))).toEqual([false, true, false])
  expect([todo, answered, works].map(({ chat }) => isRunning(chat))).toEqual([false, true, true])
  expect([todo, answered, works].map(({ chat }) => markStatus(chat))).toEqual(['waiting', 'running', 'running'])
  // Left over from a turn that has ended, it says nothing.
  expect(markStatus({ status: 'finished', rests: resting(TODO) })).toBe('finished')
  expect(stateOf(todo).text).toBe('Waits for you')
  expect(stateOf(answered).text).toBe('Working')
  const run = { status: 'started', chatId: todo.chat.id } as Parameters<typeof runState>[0]
  expect(runState(run, [todo.chat])).toEqual({ state: 'waiting', words: 'Waits for you' })
})

test('a task with something to do moves to the Decision Box with what it is, and back when the agent goes on', () => {
  const todo = task('todo', resting({ ...TODO, count: 3 }))
  const works = task('works', resting(null))
  const asks = task('asks', null, { status: 'waiting', updatedAt: 40 })
  const tasks = [todo, works, asks]
  const chats = tasks.map(({ chat }) => chat)
  expect(decisionBoxOf(tasks, chats, []).map(({ task: { chat }, need }) => [chat.title, need])).toEqual([
    ['todo', 'Allow the dialog of macOS · 2 more'],
    ['asks', expect.anything()],
  ])
  const shown = sidebarProjects([PROJECT], tasks).flatMap((project) => project.tasks)
  expect(shown.map(({ chat }) => chat.title)).toEqual(['works'])
  expect(taskGroups(tasks, DEFAULT_VIEW).flatMap(({ tasks: own }) => own.map(({ chat }) => chat.title))).toEqual([
    'works',
  ])
  const goesOn = task('todo', null)
  expect(decisionBoxOf([goesOn], [goesOn.chat], [])).toEqual([])
})

test('a task of a main chat stands in the Decision Box by itself: its main chat cannot do it for the user', () => {
  const main = task('main', null)
  const member = task('member', resting(TODO), {}, main.chat.id)
  const tasks = [main, member]
  const box = decisionBoxOf(
    tasks,
    tasks.map(({ chat }) => chat),
    [],
  )
  expect(box.map(({ task: { chat }, need }) => [chat.title, need])).toEqual([['member', TODO.text]])
})

test('what a running task needs comes before what a finished one left, and a task stands there once', () => {
  const now = 1_000_000
  const status = JSON.stringify({ decide: { title: 'Yours', items: ['Merge it?'] } })
  const lastTurn = {
    ...{ id: 'turn', status: 'finished', endedAt: now - 1_000 },
    result: `It is built.\n\n\`\`\`vecdo-status\n${status}\n\`\`\``,
  } as unknown as NonNullable<Chat['lastTurn']>
  const left = task('left', null, { status: 'finished', lastTurn })
  const todo = task('todo', resting(TODO))
  // It runs again and waits for something else: what its last answer left is not said beside that.
  const both = task('both', resting({ ...TODO, text: 'Sign in', at: 60 }), { lastTurn })
  const tasks = [left, todo, both]
  const box = decisionBoxOf(
    tasks,
    tasks.map(({ chat }) => chat),
    [],
    () => false,
    now,
  )
  expect(box.map(({ task: { chat }, need, left: count }) => [chat.title, need, count])).toEqual([
    ['both', 'Sign in', undefined],
    ['todo', TODO.text, undefined],
    ['left', 'Merge it?', 1],
  ])
  // Only what holds an agent up leaves the list of its project.
  const shown = sidebarProjects([PROJECT], tasks).flatMap((project) => project.tasks)
  expect(shown.map(({ chat }) => chat.title)).toEqual(['left'])
})

test('a note at the end of an answer is not in the Decision Box, only unread, and a question beside it still is', () => {
  const ended = (title: string, ...items: (string | object)[]) =>
    task(title, null, {
      status: 'finished',
      lastTurn: {
        ...{ id: `turn-${title}`, status: 'finished', endedAt: 1_000 },
        result: `Done.\n\n\`\`\`vecdo-status\n${JSON.stringify({ decide: { items } })}\n\`\`\``,
      } as unknown as NonNullable<Chat['lastTurn']>,
    })
  const PAY = { text: 'Up to $10', options: ['Yes', 'No'] }
  // As in the box of the owner on 2026-12-26: two that nobody has to decide, and one that is theirs.
  const tasks = [
    ended('note', 'Mac ကို restart လုပ်ပြီး 0.1.7 ကို update လုပ်ပေးပါ'),
    ended('decided', 'ဒီ ၈ ခုကို archive လုပ်ပါ'),
    ended('asks', 'Restart it when you have time', PAY),
  ]
  const box = decisionBoxOf(
    tasks,
    tasks.map(({ chat }) => chat),
    [],
    () => false,
    2_000,
  )
  expect(box.map(({ task: { chat }, need, left }) => [chat.title, need, left])).toEqual([['asks', 'Up to $10', 1]])
  // Nothing of it is lost: what nobody has to decide is an answer that they have not read yet.
  expect(tasks.map(({ chat }) => isUnreadChat(chat))).toEqual([true, true, true])
})

test('what the user dropped on the list of what is set aside is not in the Decision Box either, on any device', () => {
  const lastTurn = {
    ...{ id: 'turn-dropped', status: 'finished', endedAt: 1_000 },
    result: `Done.\n\n\`\`\`vecdo-status\n${JSON.stringify({ decide: { items: ['When you have time', 'Merge it?', 'Which blue?'] } })}\n\`\`\``,
  } as unknown as NonNullable<Chat['lastTurn']>
  const asks = task('asks', null, { status: 'finished', lastTurn })
  const box = (...dropped: number[]) =>
    decisionBoxOf(
      [asks],
      [asks.chat],
      [],
      () => false,
      2_000,
      () => dropped,
    ).map(({ need, left }) => [need, left])
  expect(box()).toEqual([['Merge it?', 2]])
  // By the numbers of the engine: only what asks counts, not the note before it.
  expect(box(1)).toEqual([['Which blue?', 1]])
  expect(box(1, 2)).toEqual([])
  expect(box()).toEqual([['Merge it?', 2]])
})

test('something to do is told once, counts on the Dock, and goes from the screen when it is done', () => {
  const seen = (...chats: Chat[]): Seen => ({ waiting: [], chats, accounts: [], automations: [], followUps: [] })
  const works = task('Release', null).chat
  const todo = task('Release', resting({ ...TODO, count: 2 })).chat
  const first = changesOf(seen(works), seen(todo), DEFAULT_PREFS)
  expect(first.show).toMatchObject([
    { id: `todo:${todo.id}:50`, title: 'Release waits for you', body: 'Allow the dialog of macOS (and 1 more)' },
  ])
  expect(changesOf(seen(todo), seen(todo), DEFAULT_PREFS)).toEqual({ show: [], close: [] })
  expect(badgeOf(seen(todo, works), DEFAULT_PREFS)).toBe(1)
  expect(badgeOf(seen(todo), { ...DEFAULT_PREFS, badge: false })).toBe(0)
  expect(changesOf(seen(todo), seen(works), DEFAULT_PREFS)).toEqual({ show: [], close: [`todo:${todo.id}:50`] })
  // The agent looked in between and still needs the same: no second time.
  const again = task('Release', resting({ ...TODO, count: 2 }, { since: 90 })).chat
  expect(changesOf(seen(works), seen(again), DEFAULT_PREFS).show).toEqual([])
  // Something else to do is news.
  const other = task('Release', resting({ text: 'Sign in', count: 1, at: 95 }, { since: 95 })).chat
  expect(changesOf(seen(again), seen(other), DEFAULT_PREFS)).toMatchObject({
    ...{ show: [{ id: `todo:${todo.id}:95` }], close: [`todo:${todo.id}:50`] },
  })
  // Turned off with what else needs the user, and an answer alone is no notification.
  const quiet = { ...DEFAULT_PREFS, kinds: { ...DEFAULT_PREFS.kinds, needs: false } }
  expect(changesOf(seen(works), seen(todo), quiet).show).toEqual([])
  expect(changesOf(seen(works), seen(task('Release', resting(null)).chat), DEFAULT_PREFS).show).toEqual([])
})
