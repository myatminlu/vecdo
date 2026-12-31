// @vitest-environment jsdom
import type { Chat, TaskPull } from '@vecdo/protocol'
import { act, createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, onTestFinished, test, vi } from 'vitest'
import { PullChip } from '../src/renderer/parts/Pull.tsx'
import { KnownPulls, namesAnother, Pulls, pullAddress, pullTip, pullWords } from '../src/renderer/state/pulls.ts'
import { DeliveredList } from '../src/renderer/task/Delivered.tsx'
import { Linked, Markdown } from '../src/renderer/task/Markdown.tsx'

// How a pull request stands wherever something links to it, as the owner asked on 2026-12-30: its mark and its number in a
// chat show that now, also in a message from long ago.

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
afterEach(() => {
  document.body.innerHTML = ''
})

const NOW = new Date(2026, 11, 30, 15).getTime()
const HOUR = 60 * 60_000
const url = (number: number, repository = 'acme/shop') => `https://github.com/${repository}/pull/${number}`
const pull = (number: number, is: TaskPull['is'], more: Partial<TaskPull> = {}): TaskPull => ({
  ...{ number, url: url(number), title: 'Refunds go back to the card', is, at: NOW - HOUR, ...more },
})
const chats = (...of: TaskPull[][]): Chat[] => of.map((pulls, n) => ({ id: `c${n}`, pulls }) as unknown as Chat)
const known = (...pulls: TaskPull[]) => {
  const all = new KnownPulls()
  all.take(chats(pulls))
  return all
}

/** Draws this in a window that knows these pull requests. */
function drawn(node: ReactNode, pulls: KnownPulls | null): HTMLElement {
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  const box = document.createElement('div')
  document.body.append(box)
  const root = createRoot(box)
  act(() => root.render(createElement(Pulls, { value: pulls }, node)))
  onTestFinished(() => {
    act(() => root.unmount())
    vi.restoreAllMocks()
  })
  return box
}
const said = (text: string, pulls: KnownPulls | null) => drawn(createElement(Markdown, { text }), pulls)
const linksOf = (box: HTMLElement) => [...box.querySelectorAll('a')]
const isOf = (element: Element | undefined) => element?.querySelector('svg')?.getAttribute('data-is') ?? null

test('the address of a pull request is read whole, and what only looks like one is none', () => {
  const it = { repository: 'github.com/acme/shop', number: 12 }
  expect(pullAddress('https://github.com/acme/shop/pull/12')).toEqual({ ...it, whole: true })
  expect(pullAddress('https://www.GitHub.com/Acme/Shop/pull/12/')).toEqual({ ...it, whole: true })
  for (const more of ['/files', '/commits/abc', '#issuecomment-1', '?w=1'])
    expect(pullAddress(`https://github.com/acme/shop/pull/12${more}`)).toEqual({ ...it, whole: false })
  // The own GitHub of a company.
  expect(pullAddress('https://git.example.com/acme/shop/pull/12')?.repository).toBe('git.example.com/acme/shop')
  for (const other of [
    'https://github.com/acme/shop/issues/12',
    'https://github.com/acme/shop/pull/new/main',
    'https://github.com/acme/shop/pull/12x',
    'https://github.com/acme/pull/12',
    'https://example.com/?next=/acme/shop/pull/12',
    'https://github.com@evil.example/acme/shop/pull/12',
    '/pull/12',
  ])
    expect(pullAddress(other), other).toBeNull()
})

test('words that name another pull request than their link are told', () => {
  const address = { repository: 'github.com/acme/shop', number: 12, whole: true }
  for (const words of ['Refunds', '#12', 'PR 12', 'PR #12 and its 3 files', 'acme/shop#12', 'shop', url(12)])
    expect(namesAnother(words, address), words).toBe(false)
  const others = ['#13', 'PR 13', 'pull request 13', '#12 and #13', 'acme/other#12', url(13), url(12, 'evil/shop')]
  for (const words of others) expect(namesAnother(words, address), words).toBe(true)
})

test('the window has one list of them, by their whole address, and whoever shows one hears only of what changed', () => {
  const all = new KnownPulls()
  const heard = vi.fn()
  all.subscribe(heard)
  const of = (address: string) => all.of(pullAddress(address) as never)
  expect(of(url(12))).toBeUndefined()
  const first = chats([pull(12, 'running')], [pull(3, 'green', { url: url(3, 'acme/api') })])
  all.take(first)
  expect(of(url(12))).toMatchObject({ is: 'running' })
  // The same number in another repository is another one, and of a repository without any nothing is known.
  expect([of(url(3)), of(url(3, 'ACME/api'))?.is, of(url(3, 'acme/web'))]).toEqual([null, 'green', undefined])
  // A chat changes and nothing of its pull requests does, also when the engine sends the same anew.
  all.take([...first])
  all.take(structuredClone(first))
  expect(heard).toHaveBeenCalledTimes(1)
  const before = of(url(3, 'acme/api'))
  all.take(chats([pull(12, 'merged')], [pull(3, 'green', { url: url(3, 'acme/api') })]))
  expect([heard.mock.calls.length, of(url(12))?.is]).toEqual([2, 'merged'])
  expect(of(url(3, 'acme/api'))).toBe(before)
  // Its task is gone.
  all.take(chats([], [pull(3, 'green', { url: url(3, 'acme/api') })]))
  expect(of(url(12))).toBeUndefined()
})

test('of the same one in two tasks what GitHub says now counts, and then what is so since later', () => {
  const is = (...of: TaskPull[][]) => {
    const both = [of, of.toReversed()].map((order) => {
      const all = new KnownPulls()
      all.take(chats(...order))
      return all.of(pullAddress(url(12)) as never)?.is
    })
    expect(both[0]).toBe(both[1])
    return both[0]
  }
  expect(is([pull(12, 'running')], [pull(12, 'merged', { at: NOW })])).toBe('merged')
  // One task was put away while it was open, and nobody looked there since.
  const old = pull(12, 'running', { at: NOW, asOf: NOW })
  expect(is([old], [pull(12, 'merged', { at: NOW - 2 * HOUR })])).toBe('merged')
})

test('what a mark means is said in words for a pointer and for who hears the screen', () => {
  const now = pull(12, 'running', { title: 'Refunds\n\u202ego back' })
  expect(pullWords({ number: 12, now }, NOW)).toBe('Pull request #12 · Checks run · since 2:00 pm')
  expect(pullTip({ number: 12, now }, url(12), NOW).split('\n')).toEqual([
    '#12 · Checks run · since 2:00 pm',
    'Refunds go back',
    url(12),
  ])
  expect(pullWords({ number: 12, now: null }, NOW)).toBe('Pull request #12 · Vecdo does not know how it is now')
  // One that went in is never said to be with the users already, and what is old says how old.
  expect(pullWords({ number: 12, now: pull(12, 'merged') }, NOW)).toContain('maybe not released yet')
  expect(pullWords({ number: 12, now: pull(12, 'green', { asOf: NOW - HOUR }) }, NOW)).toContain('2:00 pm')
})

test('the address of a pull request is its number with a shape of its own for each state, and never a word', () => {
  const states = ['draft', 'running', 'none', 'green', 'red', 'conflicts', 'merged', 'closed'] as const
  const all = known(...states.map((is, n) => pull(n + 1, is)))
  const box = said([...states, 'unknown'].map((_, n) => `- ${url(n + 1)}`).join('\n'), all)
  const links = linksOf(box)
  expect(links.map(({ textContent }) => textContent)).toEqual(links.map((_, n) => `#${n + 1}`))
  expect(links.map(isOf)).toEqual([...states, 'unknown'])
  expect(new Set(links.map((link) => link.querySelector('path')?.getAttribute('d'))).size).toBe(9)
  expect(links.map((link) => link.getAttribute('aria-label'))[3]).toBe(
    'Pull request #4 · Checks passed, not merged yet · since 2:00 pm',
  )
  for (const link of links) expect(link.getAttribute('title')).toContain('https://github.com/acme/shop/pull/')
  // It opens the same page as before.
  expect(links.map(({ href }) => href)).toEqual(links.map((_, n) => url(n + 1)))
})

test('a message from long ago shows how its pull request is now, in the same place', () => {
  const all = known(pull(12, 'running'))
  const box = said(`Wait with ${url(12)} for now.`, all)
  const [link] = linksOf(box)
  expect([isOf(link), box.textContent]).toEqual(['running', 'Wait with #12 for now.'])
  act(() => all.take(chats([pull(12, 'merged', { at: NOW })])))
  expect([isOf(link), box.textContent]).toEqual(['merged', 'Wait with #12 for now.'])
  expect(linksOf(box)[0]).toBe(link)
  // GitHub does not answer: the shape stays, and it is marked as old.
  act(() => all.take(chats([pull(12, 'green', { asOf: NOW - HOUR })])))
  expect([isOf(link), link?.hasAttribute('data-old')]).toEqual(['green', true])
})

test('its times are said as of when somebody asks for them', () => {
  const box = said(url(12), known(pull(12, 'running')))
  const [link] = linksOf(box)
  expect(link?.title).toContain('since 2:00 pm')
  vi.spyOn(Date, 'now').mockReturnValue(NOW + 24 * HOUR)
  act(() => link?.focus())
  expect(link?.title).toContain('Dec 30')
})

test('a link with words keeps them, with the mark before them, but where they name another one', () => {
  const all = known(pull(12, 'red'), pull(13, 'green'))
  const text = `[Refunds](${url(12)}), [#12](${url(12)}), [PR #12](${url(12)}/files), [#12](${url(13)}), ${url(12)}/files`
  const links = linksOf(said(text, all))
  const words = links.map((link) => link.textContent?.replaceAll('\u2060', ''))
  expect(words).toEqual(['Refunds', '#12', 'PR #12', '#12', `${url(12)}/files`])
  // The mark of #13 beside "#12" would say that #12 passed.
  expect(links.map(isOf)).toEqual(['red', 'red', 'red', null, 'red'])
  expect(links[0]?.getAttribute('aria-label')).toBe('Refunds: Pull request #12 · Checks failed · since 2:00 pm')
  expect([links[3]?.getAttribute('aria-label'), links[3]?.title]).toEqual([null, url(13)])
})

test('in a repository of which Vecdo knows nothing a link stays as it was, and a number alone is never one', () => {
  const all = known(pull(12, 'green'))
  const other = url(12, 'else/where')
  const [link, ...more] = linksOf(said(`${other} and #12`, all))
  expect([link?.textContent, link?.title, isOf(link), more.length]).toEqual([other, other, null, 0])
  // Where there is no list at all, like in a preview, too.
  expect(linksOf(said(url(12), null)).map(({ textContent }) => textContent)).toEqual([url(12)])
})

test('in a message of the user and among the files and links of an answer it is the same mark', () => {
  const all = known(pull(12, 'conflicts'))
  const message = drawn(createElement(Linked, { text: `Look at ${url(12)}, please` }), all)
  expect([message.textContent, isOf(linksOf(message)[0])]).toEqual(['Look at #12, please', 'conflicts'])
  const items = [
    { kind: 'link', url: url(12), title: 'The pull request' },
    { kind: 'link', url: 'https://example.com', title: 'The shop' },
  ] as never
  const list = drawn(createElement(DeliveredList, { handedOver: { title: null, items } }), all)
  const rows = [...list.querySelectorAll('li')]
  expect(rows.map(isOf)).toEqual(['conflicts', null])
  // The name of its row has the state in words, because nothing else there says it.
  expect(rows[0]?.querySelector('svg')?.getAttribute('aria-label')).toContain('Has conflicts')
  // Also where nothing is known of its repository, like in a report from long ago, it is a number that opens its page.
  const alone = drawn(createElement(PullChip, { url: url(7, 'else/where'), number: 7 }), all)
  expect([alone.textContent, isOf(linksOf(alone)[0])]).toEqual(['#7', 'unknown'])
})
