import { setTimeout } from 'node:timers/promises'
import { expect, test, vi } from 'vitest'
import { Drawer, type Noted } from '@/data/drawer'
import { memory } from './memory'

const photo = (id: string, uri: string | null = `file:///picked/${id}`) => ({
  id,
  name: `${id}.jpg`,
  uri,
  picture: null,
})
const idea = (id: string, text: string, files: Noted['files'] = []): Noted => ({
  id,
  text,
  project: null,
  at: 1,
  files,
})

test('gives back what was noted, and says nothing of where its files were', async () => {
  const { safe, held } = memory()
  const drawer = new Drawer(safe)
  await drawer.keep(idea('a', 'Blue bags', [photo('p')]))
  expect([...held.keys()]).toEqual(['a', 'a.p'])
  expect(held.get('a')).not.toContain('file:///')
  expect(await new Drawer(safe).ideas()).toEqual({
    ideas: [idea('a', 'Blue bags', [photo('p', null)])],
    unopened: [],
  })
  expect(await drawer.file('a', 'p')).toBe('opened:a.p')
})

test('keeps the files of an idea that is changed, but for those that were taken off it', async () => {
  const { safe, held } = memory()
  const drawer = new Drawer(safe)
  await drawer.keep(idea('a', 'Bags', [photo('p'), photo('q')]))
  await drawer.keep(idea('ab', 'Another', [photo('p')]))
  // As it comes back after a restart, before the phone has opened its files.
  await drawer.keep(idea('a', 'Blue bags', [photo('q', null), photo('r')]))
  expect([...held.keys()].toSorted()).toEqual(['a', 'a.q', 'a.r', 'ab', 'ab.p'])
  expect(held.get('a.q')).toBe('file:///picked/q')
  await drawer.drop('a')
  expect([...held.keys()]).toEqual(['ab', 'ab.p'])
})

test('nothing that was thrown away comes back by a write that takes longer', async () => {
  const { safe, held } = memory(() => setTimeout(5))
  const drawer = new Drawer(safe)
  drawer.keep(idea('a', 'Bags', [photo('p')]))
  await drawer.drop('a')
  expect(held.size).toBe(0)
})

test('throws open copies away only after what was kept before, and asks then what is still shown', async () => {
  const { safe, held, tidied } = memory(() => setTimeout(5))
  const drawer = new Drawer(safe)
  let shown = ['file:///picked/p']
  drawer.keep(idea('a', 'Bags', [photo('p')]))
  const done = drawer.tidy(() => shown)
  expect(tidied).toEqual([])
  shown = []
  await done
  expect(held.get('a.p')).toBe('file:///picked/p')
  expect(tidied).toEqual([[]])
})

test('says when an idea could not be kept, and which ones it cannot open', async () => {
  const { safe, held } = memory()
  const failed = vi.fn()
  const drawer = new Drawer({ ...safe, write: () => Promise.reject(new Error('The phone is full')) }, failed)
  await drawer.keep(idea('a', 'Bags'))
  expect(failed.mock.calls).toEqual([['idea']])
  held.set('b', 'broken')
  held.set('c', JSON.stringify(idea('c', 'Red bags')))
  expect(await drawer.ideas()).toEqual({ ideas: [idea('c', 'Red bags')], unopened: ['b'] })
  // Only the user throws it away.
  expect(held.has('b')).toBe(true)
})

test('a file that the phone does not give takes neither the words nor the other files along', async () => {
  const { safe, held } = memory()
  const failed = vi.fn()
  const take: typeof safe.take = (name, uri) =>
    uri.includes('cloud') ? Promise.reject(new Error('It is not on this phone')) : safe.take(name, uri)
  const drawer = new Drawer({ ...safe, take }, failed)
  await drawer.keep(idea('a', 'Blue bags', [photo('p'), photo('q', 'cloud://q'), photo('r')]))
  expect(failed.mock.calls).toEqual([[['q.jpg']]])
  expect([...held.keys()]).toEqual(['a', 'a.p', 'a.r'])
  const { ideas } = await drawer.ideas()
  expect(ideas).toEqual([idea('a', 'Blue bags', [photo('p', null), photo('r', null)])])
})

test('has what somebody began to write at each place, with its files, until they sent it', async () => {
  const { safe, held } = memory()
  const drawer = new Drawer(safe)
  expect(await drawer.begun('ideas')).toBe(null)
  await drawer.begin('ideas', { text: 'Half an i', files: [photo('p'), photo('q')] })
  await drawer.begin('new-idea', { text: 'Another', files: [] })
  held.set('begun-ideas.q', 'broken')
  expect(await new Drawer(safe).begun('ideas')).toEqual({
    text: 'Half an i',
    files: [photo('p', 'opened:begun-ideas.p')],
  })
  expect(await drawer.begun('new-idea')).toEqual({ text: 'Another', files: [] })
  expect(await drawer.ideas()).toEqual({ ideas: [], unopened: [] })
  await drawer.begin('ideas', { text: ' ', files: [] })
  await drawer.begin('ideas', { text: '', files: [] })
  expect(await drawer.begun('ideas')).toBe(null)
  expect([...held.keys()]).toEqual(['begun-new-idea'])
})
