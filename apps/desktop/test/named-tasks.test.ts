import type { Chat, Project, TaskPull, Workspace } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { type NamedTask, namedTasks, saysOf, tasksAt, tipOf } from '../src/renderer/state/named-tasks.ts'
import { sameDeep } from '../src/renderer/state/same.ts'
import { project, taskOf } from './chat-window.ts'
import { stands } from './states.ts'

// The names that stand above what Vecdo Bot says of tasks: which task that is comes from ids and whole addresses, never from
// a name, because two tasks can have the same one.

const NOW = new Date(2026, 11, 30, 11).getTime()
const url = (n: number, name = 'shop') => `https://github.com/acme/${name}/pull/${n}`
const pull = (n: number, name?: string): TaskPull => ({
  number: n,
  url: url(n, name),
  title: 'x',
  is: 'green',
  at: NOW,
})
const other: Project = { ...project, id: 'other', name: 'Booking' }

function named(tasks: ReturnType<typeof taskOf>[], projects = [project, other]) {
  const [workspaces, chats]: [Workspace[], Chat[]] = [tasks.map((one) => one.workspace), tasks.map((one) => one.chat)]
  return namedTasks({ projects, workspaces, chats }, NOW)
}

test('tasks of the same name have what tells them apart, and one alone has only its name', () => {
  const own = (id: string, projectId = project.id) => taskOf(id, 'Search', {}, null, projectId)
  const besides = (...tasks: ReturnType<typeof taskOf>[]) => Object.values(named(tasks).tasks).map((one) => one.beside)
  expect(besides(own('a'), taskOf('b', 'Search page'))).toEqual([null, null])
  expect(besides(own('a'), own('b', 'other'))).toEqual(['shop', 'Booking'])
  expect(besides(own('a'), own('b'))).toEqual(['vecdo/a', 'vecdo/b'])
  // Without a branch it is when it began.
  const plain = own('b')
  plain.workspace = { ...plain.workspace, createdAt: NOW - 60_000, branch: null as unknown as string }
  expect(besides(own('a'), plain)).toEqual(['vecdo/a', 'began at 10:59 am'])
})

test('a pull request is found by its whole address, and is of the task that made it, not of its main chat', () => {
  const main = taskOf('main', 'The shop', { pulls: [pull(1), pull(3)] })
  const tasks = named([
    main,
    taskOf('a', 'Form', { pulls: [pull(1)] }, 'main'),
    taskOf('b', 'Rooms', { pulls: [pull(1, 'rooms')] }),
  ])
  const at = (...urls: string[]) => tasksAt(tasks, urls)
  expect(at(url(1))).toEqual(['w-a'])
  expect(at(url(1, 'rooms'))).toEqual(['w-b'])
  expect(at(url(3))).toEqual(['w-main'])
  // The same however it is written, each task once, and nothing for what nobody knows.
  expect(
    at(`${url(1).toUpperCase().replace('HTTPS', 'https').replace('/PULL/', '/pull/')}`, `${url(1)}/files`),
  ).toEqual(['w-a'])
  expect(
    at(url(9), 'https://example.com/acme/shop/pull/1', 'https://github.com@evil.example/acme/shop/pull/1'),
  ).toEqual([])
})

test('the tip and the words for who hears the screen say how it stands, where it is and that it was put away', () => {
  const task = taskOf('a', 'Form', { state: stands('watches', { waitsFor: 'pull', what: 'Open' }), pulls: [pull(1)] })
  task.workspace = { ...task.workspace, archivedAt: NOW }
  const it = named([task]).tasks['w-a'] as NamedTask
  expect(tipOf(it, NOW)).toBe(
    'Form\nshop · Archived · Watching: Open\n#1 · Checks passed, not merged yet · since 11:00 am',
  )
  expect([it.is, saysOf(it, NOW)]).toEqual(['watches', 'Form. shop. Archived. Watching: Open'])
})

test('the names are the same while nothing that they show changes, like for each word that an agent writes', () => {
  const tasks = Array.from({ length: 300 }, (_, n) =>
    taskOf(`t${n}`, `Task ${n % 250}`, { state: stands('watches', { waitsFor: 'pull', at: NOW }), pulls: [pull(n)] }),
  )
  const first = named(tasks)
  const [one] = tasks
  if (one) one.chat = { ...one.chat, lastSeq: 99, updatedAt: NOW }
  expect(sameDeep(first, named(tasks))).toBe(true)
  if (one) one.chat = { ...one.chat, title: 'Another' }
  expect(sameDeep(first, named(tasks))).toBe(false)
})
