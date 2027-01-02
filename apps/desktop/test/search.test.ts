import { type Chat, excerpt, type Project, type Workspace } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { marked, searchSections } from '../src/renderer/search/plan.ts'
import type { Task } from '../src/renderer/shell/plan.ts'

const NOW = Date.now()
const project = (id: string, name: string, git = true) => ({ id, name, git }) as Project
const task = (id: string, projectId: string, title: string, minutesAgo: number): Task => ({
  workspace: { id: `w-${id}`, projectId } as Workspace,
  chat: { id: `c-${id}`, workspaceId: `w-${id}`, title, updatedAt: NOW - minutesAgo * 60_000 } as Chat,
})

const projects = [project('p1', 'shop-web'), project('p2', 'docs-site')]
const tasks = [
  task('1', 'p1', 'Coupon codes at checkout', 6),
  task('2', 'p1', 'Fix flaky login test', 2),
  task('3', 'p2', 'Translate product pages', 30),
]

test('without words Search shows the recent tasks, the newest first', () => {
  const [recent, ...rest] = searchSections('  ', tasks, projects, null)
  expect(rest).toEqual([])
  expect(recent?.heading).toBe('Recent')
  expect(recent?.rows.map(({ name, detail }) => [name, detail])).toEqual([
    ['Fix flaky login test', 'shop-web · 2m'],
    ['Coupon codes at checkout', 'shop-web · 6m'],
    ['Translate product pages', 'docs-site · 30m'],
  ])
})

test('with words it finds tasks and projects with all of them, and the messages that the engine found', () => {
  const sections = searchSections('SHOP', tasks, projects, [])
  expect(sections.map(({ heading, rows }) => [heading, rows.map(({ name, detail }) => [name, detail])])).toEqual([
    ['Projects', [['shop-web', '2 tasks']]],
  ])
  const found = searchSections('login test', tasks, projects, [
    { chatId: 'c-2', workspaceId: 'w-2', what: 'asked', text: 'Why does the login test fail?', at: NOW - 60_000 },
    { chatId: 'c-9', workspaceId: 'w-9', what: 'answered', text: 'A task that is gone', at: NOW },
    { chatId: 'c-1', workspaceId: 'w-1', what: 'decided', text: 'Run the login test? → Allow', at: NOW - 120_000 },
  ])
  expect(found.map(({ heading }) => heading)).toEqual(['Tasks', 'Messages'])
  expect(found[0]?.rows.map(({ name, workspaceId }) => [name, workspaceId])).toEqual([['Fix flaky login test', 'w-2']])
  expect(
    found[1]?.rows.map(({ name, detail, line, decided, workspaceId }) => [name, detail, line, decided, workspaceId]),
  ).toEqual([
    ['Fix flaky login test', 'You asked · 1m', 'Why does the login test fail?', false, 'w-2'],
    ['Coupon codes at checkout', 'Decided · 2m', 'Run the login test? → Allow', true, 'w-1'],
  ])
  expect(searchSections('nothing like it', tasks, projects, [])).toEqual([])
})

test('a task is found by the name that it was made with too, after those that are called so now, and says it', () => {
  const was = task('4', 'p1', 'Board as columns', 1)
  const made = { ...was, workspace: { ...was.workspace, formerName: 'Three login designs' } }
  const [found] = searchSections('login', [...tasks, made], projects, [])
  expect(found?.rows.map(({ name, line }) => [name, line])).toEqual([
    ['Fix flaky login test', null],
    ['Board as columns', 'It was called “Three login designs”'],
  ])
  // Once it is found by its name there is nothing more to say.
  const [now] = searchSections('board columns', [...tasks, made], projects, [])
  expect(now?.rows.map(({ name, line }) => [name, line])).toEqual([['Board as columns', null]])
})

test('the words that were searched for are marked in a line', () => {
  expect(marked('Run the Login test? (yes)', ['login', '(yes)'])).toEqual([
    { text: 'Run the ', hit: false },
    { text: 'Login', hit: true },
    { text: ' test? ', hit: false },
    { text: '(yes)', hit: true },
  ])
  expect(marked('No words', [])).toEqual([{ text: 'No words', hit: false }])
})

test('a long message comes as whole words around what was found', () => {
  expect(excerpt('Short   one', ['one'])).toBe('Short one')
  const long = `${'alpha '.repeat(40)}the needle ${'omega '.repeat(40)}`
  const cut = excerpt(long, ['NEEDLE'], 60)
  expect(cut).toMatch(/^…(alpha )+the needle( omega)+…$/)
  expect(cut.length).toBeLessThanOrEqual(62)
  expect(excerpt(long, ['missing'], 30)).toMatch(/^(alpha ?)+…$/)
})
