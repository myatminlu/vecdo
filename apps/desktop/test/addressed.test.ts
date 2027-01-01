import { expect, test } from 'vitest'
import { inserted, typedAt } from '../src/renderer/composer/mentions.ts'
import type { Member } from '../src/renderer/shell/lead.ts'
import { addressedIn, stateOf, taskRows, withTasks } from '../src/renderer/task/addressed.ts'
import { asking, stands, stood } from './states.ts'

// "@4" in a main chat, as the owner chose on 2026-12-23: at the start of a message it goes straight to that task, and
// anywhere else it names the task for the agent of the main chat.

const member = (number: number, title: string, status = 'finished', archivedAt: number | null = null) =>
  ({ number, task: { workspace: { id: `w${number}`, archivedAt }, chat: { title, status } } }) as unknown as Member
const members = [
  member(1, 'Plan and design'),
  member(2, 'API endpoints', 'running'),
  member(3, 'ဝင်ရောက်မှု မျက်နှာပြင်', 'waiting'),
  member(4, 'Old try', 'finished', 5),
  member(12, 'Order form screens'),
]

/** What typing `text` offers, with the cursor at its end. */
const rows = (text: string) => {
  const typed = typedAt(text, text.length)
  if (!typed) throw new Error('nothing typed')
  return { typed, rows: taskRows(members, typed) }
}

test('"@" offers the tasks by number and title, not one that is archived, and says what picking one does', () => {
  expect(rows('@').rows.map(({ name }) => name)).toEqual([
    '1 · Plan and design',
    '2 · API endpoints',
    '3 · ဝင်ရောက်မှု မျက်နှာပြင်',
    '12 · Order form screens',
  ])
  expect(rows('@1').rows.map(({ name }) => name)).toEqual(['1 · Plan and design', '12 · Order form screens'])
  expect(rows('@ဝင်').rows.map(({ name }) => name)).toEqual(['3 · ဝင်ရောက်မှု မျက်နှာပြင်'])
  expect(rows('@api').rows[0]?.detail).toBe('Send it straight to this task · working')
  expect(rows('Look at @api').rows[0]?.detail).toBe('working')
  // As its mark says it, and nothing of one that is over. One that Vecdo goes on with in a while neither stopped nor is it
  // left to anyone.
  expect(stateOf(stood('failed'))).toBe('stopped by a problem')
  expect(stateOf(stood('failed', { lined: { since: 0, before: 1, waitsFor: 'turn' } }))).toBe('goes on soon')
  expect(stateOf(stood('finished', { state: asking('Which green?') }))).toBe('needs you')
  expect(stateOf(stood('finished', { state: stands('watches') }))).toBe('watching')
  expect(stateOf(stood('finished', { state: stands('done') }))).toBe('')
})

test('at the start a pick is the number alone, elsewhere the number with its title for the agent of the main chat', () => {
  const direct = rows('@ord')
  expect(inserted('@ord', direct.typed, direct.rows[0] as never)).toEqual({ text: '@12 ', cursor: 4 })
  const named = rows('Then ask @ord')
  expect(inserted('Then ask @ord', named.typed, named.rows[0] as never).text).toBe('Then ask @12 (Order form screens) ')
})

test('a message that begins with one task goes to it, and every other one goes where the composer sends', () => {
  const to = (words: string) => {
    const found = addressedIn(words, members)
    return found && [found.member.number, found.rest]
  }
  expect(to('@2 ခလုတ်ကို ကြီးပေးပါ\nand test it')).toEqual([2, 'ခလုတ်ကို ကြီးပေးပါ\nand test it'])
  // Only the number so far: it shows to whom it will go, and nothing is sent yet.
  expect(to('@2 ')).toEqual([2, ''])
  expect(to('@2')).toEqual([2, ''])
  for (const other of [
    'Tell @2 to go on',
    // Two tasks: the agent of the main chat passes it on.
    '@1 @2 go on',
    // No such task, one that is archived, and what only looks like a number.
    '@7 go on',
    '@4 go on',
    '@2x go on',
    '@src/2 go on',
    '2 go on',
  ])
    expect(to(other), other).toBeNull()
  expect(addressedIn('@2 go on', [])).toBeNull()
})

test('the tasks come before what "@" offers everywhere, and "/" stays as it is', async () => {
  const everywhere = { rows: async () => [{ kind: 'tool' as const, name: 'figma', detail: 'Its tools' }] }
  const mentions = withTasks(everywhere, () => members.slice(0, 1))
  const names = async (text: string) => {
    const typed = typedAt(text, text.length)
    return typed && (await mentions.rows(typed)).map(({ name }) => name)
  }
  expect(await names('@')).toEqual(['1 · Plan and design', 'figma'])
  expect(await names('/')).toEqual(['figma'])
})
