// @vitest-environment jsdom
import type { Idea } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { changeDraft, flushDrafts, readDraft } from '../src/renderer/composer/drafts.ts'
import { selectEnd } from '../src/renderer/composer/editor.ts'
import { IdeaWindow } from '../src/renderer/ideas/IdeaWindow.tsx'
import { fillPage } from './chat-window.ts'
import { keysLikeChromium } from './editing.ts'

// The box over the other apps of the computer: a key, the words, Return, and back. It has the keys of the user while it
// is there, so what it says after that is short, and lets go of them at once.

/** What the app around the window does with it, and the engine behind it. */
const app = vi.hoisted(() => {
  const app = {
    hidden: 0,
    open: [] as (() => void)[],
    close: [] as (() => void)[],
    asked: [] as { method: string; params: Record<string, unknown> }[],
    ideas: [] as unknown[],
    /** `false`: the engine is not there. `until`: what is kept takes as long. */
    works: true,
    until: Promise.resolve() as Promise<void>,
  }
  const hears = (list: (() => void)[]) => (listener: () => void) => {
    list.push(listener)
    return () => void list.splice(list.indexOf(listener), 1)
  }
  ;(window as unknown as { vecdo: unknown }).vecdo = {
    platform: 'darwin',
    idea: { hide: () => void app.hidden++, onOpen: hears(app.open), onClose: hears(app.close) },
  }
  return app
})
vi.mock('../src/renderer/engine.ts', async (original) => ({
  ...(await original<typeof import('../src/renderer/engine.ts')>()),
  connectEngine: async () => ({
    closed: new Promise(() => {}),
    request: async (method: string, params: Record<string, unknown>) => {
      app.asked.push({ method, params })
      if (!app.works) throw new Error('The engine does not answer')
      if (method === 'idea.list') return app.ideas
      if (!method.endsWith('.list')) await app.until
      if (method === 'idea.append') app.ideas = [{ ...IDEA, text: `${IDEA.text}\n\n${params.text}` }]
      if (method === 'idea.undoAppend') app.ideas = [IDEA]
      if (method.endsWith('.list')) return []
      return { ...IDEA, ...(method === 'idea.save' ? params : {}) }
    },
  }),
}))

const IDEA: Idea = {
  ...{ id: 'i1', text: 'Bigger cards', chips: [], attachments: [], folders: [], projectId: null },
  ...{ createdAt: 1, changedAt: 1, usedAt: null },
}
const DRAFT = 'idea:anywhere'

beforeAll(() => {
  fillPage()
  keysLikeChromium()
})
let root: Root
const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))
beforeEach(async () => {
  vi.useFakeTimers()
  Object.assign(app, { hidden: 0, asked: [], ideas: [IDEA], works: true, until: Promise.resolve() })
  changeDraft(DRAFT, { text: '' })
  const holder = document.createElement('div')
  document.body.append(holder)
  root = createRoot(holder)
  act(() => root.render(createElement(IdeaWindow)))
  // The key anywhere.
  await opens()
})
afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ''
  flushDrafts()
  localStorage.clear()
  vi.useRealTimers()
})

const opens = async () => {
  act(() => {
    for (const hear of [...app.open]) hear()
  })
  await tick()
}
/** The same key again, while the window has the keys. */
const pressedAgain = async () => {
  act(() => {
    for (const hear of [...app.close]) hear()
  })
  await tick()
}
const box = () => document.querySelector<HTMLElement>('[data-composer]')
const says = () => document.querySelector('[role="status"]')?.textContent ?? null
const key = async (name: string, more: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...more })
  act(() => void (document.activeElement ?? document.body).dispatchEvent(event))
  await tick()
  return event
}
const write = async (words: string) => {
  const field = box() ?? expect.fail('There is no box')
  act(() => {
    field.append(words)
    selectEnd(field)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await tick()
}
/** Adds this to the older one, with the keys alone. */
const adds = async (words: string) => {
  await key('f', { metaKey: true })
  await key('ArrowDown')
  await key('Enter')
  await write(words)
  await key('Enter')
}
const methods = () => app.asked.map(({ method }) => method).filter((method) => !method.endsWith('.list'))

test('a new idea is kept with Return, says so for a moment, and the user is back where they were', async () => {
  await write('A timeline')
  await key('Enter')
  expect([methods(), says(), app.hidden]).toEqual([['idea.save'], 'Kept in Ideas', 0])
  await tick(700)
  expect(app.hidden).toBe(1)
  expect([says(), box()?.textContent]).toEqual([null, ''])
})

test('one that went to an older idea is said a little longer, and any key lets it go', async () => {
  await adds('Round')
  expect(app.asked.at(-1)).toMatchObject({ method: 'idea.append', params: { ideaId: 'i1', text: 'Round' } })
  expect(says()).toBe('Added to “Bigger cards”Undo (⌘Z)')
  // Return is still held down.
  await key('Enter', { repeat: true })
  await tick(2_400)
  expect(app.hidden).toBe(0)
  await tick(200)
  expect(app.hidden).toBe(1)

  await opens()
  await adds('Blue')
  // Only held down, it may become ⌘Z.
  await key('Meta')
  expect(app.hidden).toBe(1)
  await key('x')
  expect(app.hidden).toBe(2)

  await opens()
  await adds('Red')
  act(() => void window.dispatchEvent(new Event('blur')))
  expect(app.hidden).toBe(3)
  expect(methods()).toEqual(['idea.append', 'idea.append', 'idea.append'])
})

test('⌘Z then brings the words back into the box, and so does the next box', async () => {
  await adds('Round')
  await key('z', { metaKey: true })
  expect(methods()).toEqual(['idea.append', 'idea.undoAppend'])
  expect([app.hidden, box()?.textContent, document.querySelector('h2')?.textContent]).toEqual([
    ...[0, 'Round', 'Add to “Bigger cards”'],
  ])
  expect(document.activeElement).toBe(box())
  await key('Enter')
  await tick(2_500)
  expect(app.hidden).toBe(1)

  // The user went on in the app below, and thinks of it only now.
  await opens()
  expect(document.querySelector('h2 + span')?.textContent).toBe('Added to “Bigger cards”Undo')
  await key('z', { metaKey: true })
  expect(methods().slice(2)).toEqual(['idea.append', 'idea.undoAppend'])
  expect([box()?.textContent, readDraft(DRAFT)]).toEqual(['Round', 'Round'])
  // Above them stands what that idea says without them.
  expect(document.querySelector('[aria-label="What this idea says now"]')?.textContent).toBe('Bigger cards')
})

test('the key pressed again while it says that opens another box, and in the box it keeps and closes', async () => {
  await adds('Round')
  await pressedAgain()
  expect([says(), box()?.textContent, app.hidden]).toEqual([null, '', 0])
  expect(document.activeElement).toBe(box())
  await write('A timeline')
  await pressedAgain()
  expect([methods(), says()]).toEqual([['idea.append', 'idea.save'], 'Kept in Ideas'])
  await pressedAgain()
  expect([says(), box()?.textContent, app.hidden]).toEqual([null, '', 0])
  // Nothing says it any more, so nothing closes the new box after a moment.
  await tick(5_000)
  expect(app.hidden).toBe(0)
})

test('words that are written while the ones before are on their way stay, in a box that came since', async () => {
  await write('Round')
  const { promise, resolve } = Promise.withResolvers<void>()
  app.until = promise
  await key('Enter')
  // The user looked at the video meanwhile, and presses the key once more.
  await opens()
  expect(box()?.textContent).toBe('Round')
  await write(' and blue')
  resolve()
  // Nothing closes that box, whose words are those that are not kept yet.
  await tick(5_000)
  expect([box()?.textContent, readDraft(DRAFT), app.hidden]).toEqual(['Round and blue', 'Round and blue', 0])
  await key('Enter')
  // They go on from what is there, and take its place.
  const saves = app.asked.filter(({ method }) => method === 'idea.save')
  expect(saves.at(-1)?.params.text).toBe('Round and blue')
  expect(new Set(saves.map(({ params }) => params.id)).size).toBe(1)
  expect(says()).toBe('Kept in Ideas')
})

test('a box that came while the words were on their way has them until it is closed, and keeps them no second time', async () => {
  await write('Round')
  const { promise, resolve } = Promise.withResolvers<void>()
  app.until = promise
  await key('Enter')
  await opens()
  resolve()
  await tick(5_000)
  expect([box()?.textContent, readDraft(DRAFT), app.hidden]).toEqual(['Round', 'Round', 0])
  await key('Escape')
  const saves = app.asked.filter(({ method }) => method === 'idea.save')
  expect([says(), new Set(saves.map(({ params }) => params.id)).size]).toEqual(['Kept in Ideas', 1])
  await tick(5_000)
  await opens()
  expect(box()?.textContent).toBe('')
})

test('the ideas are there without another press once the engine is', async () => {
  act(() => root.unmount())
  root = createRoot(document.body.appendChild(document.createElement('div')))
  app.works = false
  act(() => root.render(createElement(IdeaWindow)))
  await opens()
  await key('f', { metaKey: true })
  const menu = () => document.querySelector('[role="menu"]')?.textContent
  expect(menu()).toContain('Looking for your ideas…')
  await tick(3_000)
  app.works = true
  await tick(3_000)
  expect(menu()).toContain('Bigger cards')
  const asked = app.asked.length
  await tick(60_000)
  expect(app.asked).toHaveLength(asked)
})
