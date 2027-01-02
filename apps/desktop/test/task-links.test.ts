// @vitest-environment jsdom
import { type Chat, taskLink } from '@vecdo/protocol'
import { act, createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, onTestFinished, test, vi } from 'vitest'
import type { Task } from '../src/renderer/shell/plan.ts'
import { KnownTasks, LinkedTasks, linkSays, OpensTask, saysName } from '../src/renderer/state/linked-tasks.ts'
import { blocksOfElement, copiedOfBlocks, markdownOf } from '../src/renderer/task/copying.ts'
import { Linked, Markdown } from '../src/renderer/task/Markdown.tsx'
import { project, taskOf } from './chat-window.ts'
import { stands } from './states.ts'

// The names of tasks in the words of an agent, as the owner asked on 2027-01-01: a press brings the chat of the task in from
// the right, in a sentence, a list, a table and a card. An agent writes the id, and only what the engine has under it opens.

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
afterEach(() => {
  document.body.innerHTML = ''
  document.getSelection()?.removeAllRanges()
})

const [PRICES, FOOTER] = ['240e1a2b-0c11-4d3a-9a51-2f6f0a7c1e22', '5e8d47ae-7f02-4b1b-8f43-1c9be1b3a5d0']
const prices = taskOf(PRICES, 'Prices by season', { state: stands('works', { at: 1 }) })
const footer = taskOf(FOOTER, 'Footer', { state: stands('done', { at: 1 }) })

const dataOf = (tasks: readonly Task[]) => ({
  projects: [project],
  workspaces: tasks.map(({ workspace }) => workspace),
  chats: tasks.map(({ chat }) => chat),
})
function known(...tasks: Task[]): KnownTasks {
  const all = new KnownTasks()
  all.take(dataOf(tasks))
  return all
}

/** Draws this in a window with these tasks. */
function drawn(node: ReactNode, tasks: KnownTasks | null = known(prices, footer)) {
  const opens = vi.fn()
  const box = document.createElement('div')
  document.body.append(box)
  const root = createRoot(box)
  const inWindow = createElement(OpensTask, { value: opens }, createElement(LinkedTasks, { value: tasks }, node))
  act(() => root.render(inWindow))
  onTestFinished(() => act(() => root.unmount()))
  const links = () => [...box.querySelectorAll<HTMLAnchorElement>('a[data-task]')]
  /** The words of a link without its mark, as they are read. */
  const words = () => links().map((one) => one.querySelector('[class*="words"]')?.textContent)
  return { box, links, words, opens }
}
const said = (text: string, tasks?: KnownTasks | null) => drawn(createElement(Markdown, { text }), tasks)
const P = taskLink('Prices by season', PRICES.slice(0, 8))
const F = taskLink('Footer', FOOTER)

test('a name is pressed in a sentence, a list, a table, a heading and a point of a status, and its task opens', () => {
  const status = JSON.stringify({ left: { title: 'Left', items: [`${P} waits`] } })
  const text = `## ${P}\n\n${P} goes on, **${F}** is done.\n\n- ${P}\n\n| Task | |\n|---|---|\n| ${F} | ok |\n\n\`\`\`vecdo-status\n${status}\n\`\`\``
  const { links, words, opens, box } = said(text)
  expect(words()).toEqual([
    ...['Prices by season', 'Prices by season', 'Footer', 'Prices by season', 'Footer', 'Prices by season'],
  ])
  expect(links().map((one) => one.closest('td, li, h3, strong, p')?.tagName)).toEqual([
    ...['H3', 'P', 'STRONG', 'LI', 'TD', 'LI'],
  ])
  const press = new MouseEvent('click', { bubbles: true, cancelable: true })
  act(() => void links()[2]?.dispatchEvent(press))
  // The window stays where it is, and the task is found by the one id that the engine has.
  expect([press.defaultPrevented, opens.mock.calls]).toEqual([true, [[footer.workspace.id]]])
  expect(box.textContent).not.toMatch(/vecdo:|240e1a2b/)
})

test('its mark and its words say which task it is and how it stands now, also in a message from long ago', () => {
  const tasks = known(prices, footer)
  const { links } = said(`${P} and ${F}`, tasks)
  const [first] = links()
  expect(first?.getAttribute('aria-label')).toBe('Prices by season: opens the chat of Prices by season. shop. Working')
  expect(first?.title).toBe('Prices by season\nshop · Working')
  const mark = first?.querySelector('[class*="mark"]')?.innerHTML
  const stopped: Chat = { ...prices.chat, title: 'Prices of the year', state: stands('stopped', { at: 2 }) }
  act(() => tasks.take({ ...dataOf([prices, footer]), chats: [stopped, footer.chat] }))
  expect(links()[0]?.querySelector('[class*="mark"]')?.innerHTML).not.toBe(mark)
  // It is called otherwise since, which stands beside the words of then, and it still opens.
  expect(links()[0]?.textContent?.replace('\u2060', '')).toBe('Prices by seasonPrices of the year')
  expect(links()[0]?.getAttribute('aria-label')).toBe(
    'Prices by season: opens the chat of Prices of the year. shop. Stopped',
  )
  expect(links()[1]?.textContent?.replace('\u2060', '')).toBe('Footer')
})

test('words that are not the name of the task have it beside them, and a shorter name has not', () => {
  for (const [words, title] of [
    ...[['Prices', 'Prices by season'] as const, ['prices BY  season', 'Prices by season'] as const],
    ...[['“Done” ခလုတ်', 'Task ရဲ့ Done ခလုတ်'] as const, ['ပုံတွေ', 'ပုံတွေ\u200bပြင်မယ်'] as const],
    ['Prices by sea', 'Prices by season…'] as const,
  ])
    expect(saysName(words, title), words).toBe(true)
  for (const words of ['this task', 'Footer', '…', '', 'Prices of the year'])
    expect(saysName(words, 'Prices by season'), words).toBe(false)
  const { links } = said(`${taskLink('Footer', PRICES)} is ready`)
  expect(links()[0]?.textContent?.replace('\u2060', '')).toBe('FooterPrices by season')
})

test('an id that leads to no task, or to two, opens nothing: the words stay as any others', () => {
  const twin = taskOf(`${PRICES.slice(0, 8)}-ffff-4d3a-9a51-2f6f0a7c1e22`, 'Prices by day')
  const all = known(prices, footer, twin)
  const { box, links } = said(`${P}, ${F} and ${taskLink('Gone', '00000000')}`, all)
  expect(links().map((one) => one.dataset.task)).toEqual([footer.workspace.id])
  expect(box.textContent?.replace('\u2060', '').trim()).toBe('Prices by season, Footer and Gone')
  // The whole id tells them apart, and so does the id of its workspace.
  expect([all.of(PRICES)?.task.title, all.of(twin.chat.id)?.task.title]).toEqual(['Prices by season', 'Prices by day'])
  // Deleted: what an old message calls it is all that is left of it.
  act(() => all.take(dataOf([prices, twin])))
  expect([links(), box.textContent?.includes('Footer')]).toEqual([[], true])
  // Nor does one open where nothing can show a task, like in a preview.
  expect(said(F, null).links()).toEqual([])
})

test('only a task opens this way, whatever else a text from outside writes as a link', () => {
  const { box, links } = said(
    `[a](vecdo:settings) [b](vecdo:task/${FOOTER}/allow) [c](javascript:alert(1)) [d](vecdo://task/${FOOTER})`,
  )
  expect([links(), box.querySelectorAll('a').length]).toEqual([[], 0])
})

test('an archived task says so and still opens', () => {
  const away = { ...footer, workspace: { ...footer.workspace, archivedAt: 5 } }
  const { links, opens } = said(F, known(away))
  expect(links()[0]?.title).toBe('Footer\nshop · Archived · Done')
  act(() => links()[0]?.click())
  expect(opens).toHaveBeenCalledWith(footer.workspace.id)
})

test('a copy has the words as they were written, without the mark, the other name and the id', () => {
  const text = `${taskLink('The prices', PRICES)} wait for ${F}.`
  const { box } = said(text)
  const { plain, html } = copiedOfBlocks(blocksOfElement(box.firstElementChild as HTMLElement))
  expect(plain).toBe('The prices wait for Footer.')
  expect(html).not.toMatch(/vecdo:|<a|season/)
  expect(markdownOf(`**${text}**`)).toBe('**The prices wait for Footer.**')
})

test('in what Vecdo Bot wrote to a task the names of others are links as well, beside the pages of the web', () => {
  const { box, words } = drawn(createElement(Linked, { text: `Wait for ${F}, see https://example.com/a` }))
  expect(words()).toEqual(['Footer'])
  expect([...box.querySelectorAll('a')].at(-1)?.getAttribute('href')).toBe('https://example.com/a')
  expect(box.textContent?.replace('\u2060', '')).toBe('Wait for Footer, see https://example.com/a')
})

test('a name is drawn again only when something of its own task changed', () => {
  const tasks = known(prices, footer)
  const before = tasks.of(PRICES)
  const heard = vi.fn()
  tasks.subscribe(heard)
  tasks.take({ ...dataOf([prices, footer]), chats: [prices.chat, { ...footer.chat, title: 'Footer of the shop' }] })
  expect([heard.mock.calls.length, tasks.of(PRICES) === before]).toEqual([1, true])
  expect(tasks.of(FOOTER)?.task.title).toBe('Footer of the shop')
  expect(before && linkSays('Prices', before)).toBe('Prices: opens the chat of Prices by season. shop. Working')
})
