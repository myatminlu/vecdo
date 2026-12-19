import { MOST_PREFERENCES, type Preference } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { preferencesOf, sourceOf } from '../src/renderer/settings/about.ts'

const one = (id: string, status: Preference['status'], at: number, seen: Preference['seen'] = []): Preference => ({
  ...{ id, text: id, status, seen, byUser: false, createdAt: at, changedAt: at },
})

test('the page shows what counts in the order it came, and the newest of the others first', () => {
  const list = [one('b', 'active', 2), one('a', 'active', 1), one('c', 'noticed', 3), one('d', 'noticed', 4)]
  const { active, noticed, removed, full } = preferencesOf([...list, one('e', 'removed', 5)])
  expect([active, noticed, removed].map((each) => each.map(({ id }) => id))).toEqual([['a', 'b'], ['d', 'c'], ['e']])
  expect(full).toBe(false)
  const many = Array.from({ length: MOST_PREFERENCES }, (_, n) => one(`${n}`, 'active', n))
  expect(preferencesOf(many).full).toBe(true)
})

test('says which words of the user showed it', () => {
  const seen = (quote: string, at: number) => ({ workspaceId: `${at}`, quote, at })
  expect(sourceOf(one('a', 'active', 1))).toBe('Written by you')
  expect(sourceOf(one('a', 'active', 1, [seen('short please', 1)]))).toBe('You wrote: “short please”')
  expect(sourceOf(one('a', 'active', 1, [seen('x', 1), seen('y'.repeat(200), 2)]))).toMatch(
    /^Seen in 2 tasks\. You wrote: “y{139}…”$/,
  )
})
