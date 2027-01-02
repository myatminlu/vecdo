// @vitest-environment jsdom
import { act, createElement, type ReactNode, useContext } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeAll, expect, onTestFinished, test } from 'vitest'
import { type Lies, NOWHERE } from '../src/renderer/shell/beside.ts'
import { type BotView, FrameViews } from '../src/renderer/shell/FrameViews.tsx'
import {
  back,
  backToPage,
  closed,
  type Frame,
  followed,
  frameAt,
  gone,
  opened,
  toPage,
} from '../src/renderer/shell/frame.ts'
import { Under } from '../src/renderer/shell/under.ts'

// The page and the chat beside it, as the window draws them. What is written, folded and scrolled in a chat is in its
// elements, so these have to stay the same ones while it goes from the panel to the whole page and back.

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

const BESIDE: Lies = { ...NOWHERE, width: 500, most: 680 }
const COVERS: Lies = { ...NOWHERE, width: 600, most: 600, covers: true }

/** Vecdo Bot at the end of the Board, beside the columns. */
const BOT: BotView['at'] = {
  ...{ is: 'beside', width: 360, most: 800, ends: 360, covers: false, leaves: false, under: false },
  ...{ set: () => {}, chooseWidth: () => {} },
}

/** How often each part was drawn, by its name. */
const drawn = new Map<string, number>()
/** The chat of a task, or a page: with a field to write in, and whether it says that it is under another one. */
function Part({ name, words }: { name: string; words: string }) {
  drawn.set(name, (drawn.get(name) ?? 0) + 1)
  const under = useContext(Under)
  return createElement(
    'section',
    { 'data-part': name, 'data-under': under || undefined },
    createElement('input', { 'aria-label': name }),
    words,
  )
}

/** The frame of a window, drawn again with each change of it. */
function frameOf(first: Frame) {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  const box = { current: null }
  const widths: (number | null)[] = []
  let frame = first
  let lies = BESIDE
  let words = ''
  let bot: BotView['at'] | null = null
  const partOf = (name: string): ReactNode => createElement(Part, { name, words })
  const draw = () => {
    const { route } = frame.page
    const beside = frame.trail.at(-1)
    act(() =>
      root.render(
        createElement(FrameViews, {
          ...{ box, frame, lies, onWidth: (width: number | null) => widths.push(width) },
          page: partOf(route.kind === 'task' ? route.workspaceId : route.kind),
          beside: beside
            ? {
                head: createElement('header', null, 'Its head'),
                chat: partOf(beside.workspaceId),
                label: `The chat of ${beside.workspaceId}`,
              }
            : null,
          bot: bot && {
            at: bot,
            open: bot.is !== 'folded' && partOf('bot'),
            name: createElement('button', { type: 'button' }, 'Its name'),
          },
        }),
      ),
    )
  }
  draw()
  onTestFinished(() => {
    act(() => root.unmount())
    holder.remove()
  })
  const one = (selector: string) => holder.querySelector<HTMLElement>(selector)
  return {
    ...{ holder, one, widths },
    is: (change: (frame: Frame) => Frame, more: { lies?: Lies; words?: string; bot?: BotView['at'] | null } = {}) => {
      frame = change(frame)
      lies = more.lies ?? lies
      words = more.words ?? words
      bot = more.bot === undefined ? bot : more.bot
      draw()
    },
    field: (name: string) => {
      const found = one(`[aria-label="${name}"]`)
      if (!(found instanceof HTMLInputElement)) throw new Error(`There is no ${name}`)
      return found
    },
    /** Where each part is now, and whether it can be used. */
    views: () =>
      [...holder.querySelectorAll<HTMLElement>('[data-view]')].map((view) =>
        [
          ...[view.dataset.view, view.querySelector('[data-part]')?.getAttribute('data-part')],
          ...(view.hasAttribute('inert') ? ['inert'] : []),
        ].join(' '),
      ),
  }
}

test('A chat stays what it is when it gets the whole page, when another goes over it, and when it comes back', () => {
  const { is, field, views, holder } = frameOf(frameAt({ kind: 'board' }))
  is((frame) => opened(frame, 'a'))
  expect(views()).toEqual(['page board', 'beside a'])
  const written = field('a')
  written.value = 'not sent yet'
  // A task that it names, and back.
  is((frame) => followed(frame, 'b'))
  expect(views()).toEqual(['page board', 'under a inert', 'beside b'])
  is(back)
  expect([field('a') === written, written.value]).toEqual([true, 'not sent yet'])
  // "Open task": only its head is gone.
  expect(holder.querySelectorAll('header')).toHaveLength(1)
  const board = field('board')
  board.value = 'a filter'
  is(toPage)
  expect(views()).toEqual(['under board inert', 'page a'])
  expect([field('a') === written, written.value, holder.querySelectorAll('header').length]).toEqual([
    true,
    'not sent yet',
    0,
  ])
  // "‹ Board": what it was before.
  is(backToPage)
  expect([views(), field('board') === board, board.value]).toEqual([['page board'], true, 'a filter'])
})

test('Another chat in the panel takes the place of the one there, which is then as it is anywhere', () => {
  const { is, views, one } = frameOf(frameAt({ kind: 'board' }))
  is((frame) => opened(frame, 'a'))
  const panel = one('[data-view="beside"]')
  is((frame) => opened(frame, 'b'))
  expect([views(), one('[data-view="beside"]') === panel]).toEqual([['page board', 'beside b'], true])
})

test('What lies under another one is as it was drawn last, can neither be pressed nor read, and knows it', () => {
  const { is, one } = frameOf(frameAt({ kind: 'board' }))
  const of = (name: string) => one(`[data-part="${name}"]`)
  is((frame) => opened(frame, 'a'), { words: 'first' })
  is((frame) => followed(frame, 'b'))
  const before = drawn.get('a')
  is((frame) => frame, { words: 'second' })
  // The window has nothing new for it, so it costs nothing while an agent works in the one over it.
  expect([of('a')?.textContent, of('b')?.textContent, of('board')?.textContent]).toEqual(['first', 'second', 'second'])
  expect(drawn.get('a')).toBe(before)
  expect([of('a')?.hasAttribute('data-under'), of('b')?.hasAttribute('data-under')]).toEqual([true, false])
  is(back)
  expect([of('a')?.textContent, of('a')?.hasAttribute('data-under')]).toEqual(['second', false])
})

test('In a narrow window the chat has all of it, and the page under it cannot be used, but goes on', () => {
  const { is, views, one } = frameOf(frameAt({ kind: 'board' }))
  is((frame) => opened(frame, 'a'), { lies: COVERS, words: 'first' })
  const frame = one(':scope > div')
  expect([frame?.dataset.beside, views()]).toEqual(['covers', ['page board inert', 'beside a']])
  // It has what is new at once when the chat closes, and is not drawn anew then.
  is((now) => now, { words: 'second' })
  expect(one('[data-part="board"]')?.textContent).toBe('second')
  // Nor is there an edge to drag where nothing is beside it.
  expect(one('hr')).toBeNull()
  is((now) => now, { lies: BESIDE })
  expect([frame?.dataset.beside, views(), one('hr') !== null]).toEqual(['room', ['page board', 'beside a'], true])
  is((now) => now, { lies: { ...BESIDE, over: true } })
  expect(frame?.dataset.beside).toBe('over')
})

test('Only the chat with which the panel comes slides in, and one that closes is there until it has gone', () => {
  const { is, views, one } = frameOf(frameAt({ kind: 'board' }))
  const comes = () => one('[data-comes]')?.querySelector('[data-part]')?.getAttribute('data-part')
  is((frame) => opened(frame, 'a'))
  expect(comes()).toBe('a')
  // What shows in the panel after that is there at once: another task, one from its chat, and what Back shows.
  is((frame) => followed(frame, 'b'))
  expect(comes()).toBeUndefined()
  is(back)
  expect(comes()).toBeUndefined()
  let leaves: Frame['leaves'] = null
  is((frame) => {
    const next = closed(frame)
    leaves = next.leaves
    return next
  })
  expect([views(), one(':scope > div')?.dataset.beside]).toEqual([['page board', 'leaves a inert'], undefined])
  // It goes at the width that it had.
  expect(one(':scope > div')?.style.getPropertyValue('--beside-width')).toBe('500px')
  is((frame) => (leaves ? gone(frame, leaves) : frame))
  expect(views()).toEqual(['page board'])
  is((frame) => opened(frame, 'c'))
  expect(comes()).toBe('c')
})

test('Who hears the screen gets told whose chat it is, and the edge says how wide it is and is moved with the keys', () => {
  const { is, one, widths } = frameOf(frameAt({ kind: 'board' }))
  is((frame) => opened(frame, 'a'))
  const panel = one('[data-view="beside"]')
  expect([panel?.getAttribute('role'), panel?.getAttribute('aria-label')]).toEqual(['region', 'The chat of a'])
  expect(one('[data-view="page"]')?.hasAttribute('role')).toBe(false)
  const edge = one('hr')
  expect(
    ['aria-label', 'aria-valuenow', 'aria-valuemin', 'aria-valuemax'].map((name) => edge?.getAttribute(name)),
  ).toEqual(['Width of the chat beside the page', '500', '400', '680'])
  const key = (name: string, shiftKey = false) =>
    act(() => void edge?.dispatchEvent(new KeyboardEvent('keydown', { key: name, shiftKey, bubbles: true })))
  key('ArrowLeft')
  key('ArrowRight', true)
  act(() => void edge?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
  // `null` gives back the width that it has at first.
  expect(widths).toEqual([516, 436, null])
})

test('A chat that waits in the panel is in it, so that it has its width and is not laid out anew', () => {
  const { is, one } = frameOf(frameAt({ kind: 'board' }))
  const inPanel = (name: string) => one(`[data-part="${name}"]`)?.closest<HTMLElement>('[data-view]')?.dataset.in
  is((frame) => opened(frame, 'a'))
  is((frame) => followed(frame, 'b'))
  expect([inPanel('a'), inPanel('b'), inPanel('board')]).toEqual(['panel', 'panel', undefined])
  // And one that waits under the whole page is as wide as that.
  is(toPage)
  expect([inPanel('b'), inPanel('board')]).toEqual([undefined, undefined])
})

test('Vecdo Bot stands after the Board, and slides only when the user opens it there or folds it', () => {
  const { is, one, holder } = frameOf(frameAt({ kind: 'board' }))
  const same = (frame: Frame) => frame
  const chat = () => one('section[data-pane="bot"]')
  const name = () => [...holder.querySelectorAll('button')].find(({ textContent }) => textContent === 'Its name')
  const room = () => one(':scope > div')?.style.getPropertyValue('--bot-width')
  is(same, { bot: BOT })
  // Who comes to the Board finds it there, as one finds the columns.
  expect([chat()?.dataset.comes, room(), name()]).toEqual([undefined, '360px', undefined])
  expect(one('[data-view="page"]')?.nextElementSibling).toBe(chat())
  // It goes as it was drawn last, and its name is there at once.
  is(same, { bot: { ...BOT, is: 'folded', leaves: true }, words: 'new' })
  expect([chat()?.hasAttribute('inert'), chat()?.textContent, name()?.closest('[inert]')]).toEqual([true, '', null])
  is(same, { bot: { ...BOT, is: 'folded' } })
  expect([chat(), name() !== undefined]).toEqual([null, true])
  is(same, { bot: BOT })
  expect([chat()?.dataset.comes, chat()?.textContent]).toEqual(['true', 'new'])
})

test('Its edge is the one of the Board while no chat stands beside it, and under a chat it is neither drawn nor pressed', () => {
  const { is, one, holder } = frameOf(frameAt({ kind: 'board' }))
  const chat = () => one('section[data-pane="bot"]')
  const edges = () => [...holder.querySelectorAll('hr')].map((edge) => edge.getAttribute('aria-label'))
  is((frame) => frame, { bot: BOT })
  expect(edges()).toEqual(['Width of Vecdo Bot beside the Board'])
  is((frame) => opened(frame, 'a'), { lies: { ...BESIDE, over: true, ends: 360 } })
  expect([edges(), chat()?.hasAttribute('inert'), chat()?.dataset.below]).toEqual([
    ['Width of the chat beside the page'],
    false,
    undefined,
  ])
  expect(one(':scope > div')?.style.getPropertyValue('--beside-ends')).toBe('360px')
  // Where the chat lies over it instead, also while that slides out again.
  is((frame) => frame, { lies: { ...BESIDE, over: true }, bot: { ...BOT, under: true } })
  expect([chat()?.hasAttribute('inert'), chat()?.dataset.below]).toEqual([true, 'true'])
  expect(one('[data-part="bot"]')?.hasAttribute('data-under')).toBe(true)
  is((frame) => closed(frame), { bot: BOT })
  expect([chat()?.hasAttribute('inert'), chat()?.dataset.below]).toEqual([false, 'true'])
})

test('In a narrow window it lies over the Board, which cannot be used where nothing of it is in sight', () => {
  const { is, one, views, holder } = frameOf(frameAt({ kind: 'board' }))
  const name = () => [...holder.querySelectorAll('button')].find(({ textContent }) => textContent === 'Its name')
  is((frame) => frame, { bot: { ...BOT, is: 'over', width: 440 } })
  // Its name stays under it, so that nothing moves when it is folded again.
  expect([views(), one('hr'), name()?.closest('[inert]') !== null]).toEqual([['page board'], null, true])
  is((frame) => frame, { bot: { ...BOT, is: 'over', width: 600, covers: true } })
  expect(views()).toEqual(['page board inert'])
})
