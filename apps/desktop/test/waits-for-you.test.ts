import type { Chat, Rests, Workspace } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { runState } from '../src/renderer/automations/plan.ts'
import { badgeOf, changesOf, DEFAULT_PREFS, type Seen } from '../src/renderer/notify/plan.ts'
import { markOf, notesOf } from '../src/renderer/parts/task-marks.ts'
import { decisionBoxOf } from '../src/renderer/shell/lead.ts'
import {
  canToggleRead,
  DEFAULT_VIEW,
  isRunning,
  isUnreadChat,
  sidebarProjects,
  type Task,
  tabMark,
  taskGroups,
} from '../src/renderer/shell/plan.ts'
import { asking, stands, stood } from './states.ts'

// A task whose agent has ended its answer and only waits for its commands in the background, as the owner chose on
// 2026-12-23: with something to do for the user it waits for them, in the Decision Box; without, it has something new.
// What the engine says of it here is what it says itself (`Rests`), without a state: the app reads both the same.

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

test('a tab with something to do has the amber mark until it is done, one that only answered the blue dot until read', () => {
  const mark = (of: Task, seen = false) => tabMark(of.chat, 'red', seen)
  const [needs, fresh, works] = [
    { is: 'needs', colour: 'red', news: 'question' },
    { is: 'fresh', colour: 'red', news: 'answer' },
    { is: 'works', colour: 'red', news: 'working' },
  ]
  const todo = task('todo', resting(TODO))
  expect([mark(todo), mark(todo, true)]).toEqual([needs, needs])
  expect(mark(task('todo', resting(TODO), { readSeq: 8 }))).toEqual(needs)
  const answered = task('answered', resting(null))
  // Read, nobody works on it any more: a command of it still runs, which nobody has to do anything about.
  const watches = { is: 'watches', colour: 'red', news: null }
  expect([mark(answered), mark(answered, true)]).toEqual([fresh, watches])
  // That a command of it ended after the answer is nothing to read.
  expect(mark(task('answered', resting(null), { readSeq: 7, lastSeq: 9 }))).toEqual(watches)
  expect(mark(task('works', null))).toEqual(works)
  // One that says nothing about it works.
  const { rests: _, ...older } = task('older', null).chat
  expect(tabMark(older, 'red', false)).toEqual(works)
})

test('only what answered is unread, and what waits for the user is not running', () => {
  const [todo, answered, works] = [task('a', resting(TODO)), task('b', resting(null)), task('c', null)]
  expect([todo, answered, works].map(({ chat }) => isUnreadChat(chat))).toEqual([false, true, false])
  expect([todo, answered, works].map(({ chat }) => canToggleRead(chat))).toEqual([false, true, false])
  expect([todo, answered, works].map(({ chat }) => isRunning(chat))).toEqual([false, false, true])
  expect([todo, answered, works].map(({ chat }) => markOf(chat))).toEqual(['needs', 'watches', 'works'])
  // Left over from a turn that has ended, it says nothing.
  expect(markOf(stood('finished', { rests: resting(TODO) }))).toBe('done')
  const run = { status: 'started', chatId: todo.chat.id } as Parameters<typeof runState>[0]
  expect(runState(run, [todo.chat])).toEqual({ state: 'needs', words: 'Needs you now' })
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
  const left = task('left', null, { status: 'finished', state: asking('Merge it?', 999_000) })
  const todo = task('todo', resting(TODO))
  const both = task('both', resting({ ...TODO, text: 'Sign in', at: 60 }))
  const tasks = [left, todo, both]
  const box = decisionBoxOf(
    tasks,
    tasks.map(({ chat }) => chat),
    [],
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
  const ended = (title: string, state: Chat['state']) => task(title, null, { status: 'finished', state })
  // As in the box of the owner on 2026-12-26: one that nobody has to decide, and one that is theirs, with a note beside it.
  // Which is which the engine says.
  const tasks = [
    ended('note', stands('done', { notes: 2 })),
    ended('asks', { ...asking('Up to $10', 1_000), notes: 1 }),
  ]
  const box = decisionBoxOf(
    tasks,
    tasks.map(({ chat }) => chat),
    [],
  )
  expect(box.map(({ task: { chat }, need, left }) => [chat.title, need, left])).toEqual([['asks', 'Up to $10', 1]])
  // Nothing of it is lost: it is an answer that they have not read yet, and a small mark says that something is in it. Of
  // one that asks something nothing but that is said.
  expect(tasks.map(({ chat }) => isUnreadChat(chat))).toEqual([true, true])
  expect(tasks.map(({ chat }) => notesOf(chat))).toEqual([2, 0])
})

test('something to do is told once, counts on the Dock, and goes from the screen when it is done', () => {
  const seen = (...chats: Chat[]): Seen => ({ waiting: [], chats, accounts: [], automations: [], followUps: [] })
  const works = task('Release', null).chat
  const todo = task('Release', resting({ ...TODO, count: 2 })).chat
  const first = changesOf(seen(works), seen(todo), DEFAULT_PREFS)
  expect(first.show).toMatchObject([
    { id: `todo:${todo.id}:50`, title: 'Release needs you', body: 'Allow the dialog of macOS (and 1 more)' },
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
