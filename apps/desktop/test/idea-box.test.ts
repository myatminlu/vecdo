// @vitest-environment jsdom
import type { Idea, Project } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { readDraft, saveDraft } from '../src/renderer/composer/drafts.ts'
import { IdeaBox } from '../src/renderer/ideas/IdeaBox.tsx'
import { lazyClient, NEW_IDEA, opensCard } from '../src/renderer/ideas/plan.ts'
import { firstIdeaKey, ideaBoxOn, ideaKeyName, ideaKeyOf, isIdeaKey } from '../src/shared/idea-key.ts'

// The one large box for an idea, as the owner chose on 2026-12-23: new, kept already, or over another app. However it is
// closed, what is written is kept, and only Discard lets a new one go.

beforeEach(() => {
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  localStorage.clear()
  saveDraft(NEW_IDEA, '')
  saveDraft('idea:i1', '')
})
/** The boxes that are drawn, each of which hears Escape until it is taken away. */
const roots: Root[] = []
const away = () => {
  for (const root of roots.splice(0)) act(() => root.unmount())
  document.body.innerHTML = ''
}
afterEach(away)

const IDEA: Idea = {
  ...{ id: 'i1', text: 'Bigger cards', chips: [], attachments: [], folders: [], projectId: 'p1' },
  ...{ createdAt: Date.now() - 60_000, changedAt: 1, usedAt: null },
}
const project = { id: 'p1', name: 'shop', usedAt: 1, computer: false } as unknown as Project

function open(more: Partial<Parameters<typeof IdeaBox>[0]> = {}, saves: () => Promise<void> = async () => {}) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  const saved: Record<string, unknown>[] = []
  const did: string[] = []
  const request = async (method: string, params: Record<string, unknown>) => {
    expect(method).toBe('idea.save')
    await saves()
    saved.push(params)
    return { ...IDEA, ...params, attachments: [] }
  }
  act(() =>
    root.render(
      createElement(IdeaBox, {
        ...{ client: { request } as never, projects: [project], idea: null },
        onKept: () => void did.push('kept'),
        onClose: () => void did.push('closed'),
        ...more,
      }),
    ),
  )
  const button = (name: string) => {
    const found = [...document.querySelectorAll('button')].find(
      (one) => one.textContent?.trim() === name || one.getAttribute('aria-label') === name,
    )
    return found ?? null
  }
  const click = (name: string) => act(async () => button(name)?.click())
  const key = (name: string) =>
    act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })))
  const write = (words: string) =>
    act(async () => {
      const box = document.querySelector('[data-composer]') as HTMLElement
      box.textContent = words
      box.dispatchEvent(new Event('input', { bubbles: true }))
    })
  return { saved, did, button, click, key, write }
}

test('Escape, a click beside it and ✕ all keep a new idea, and an empty one is only closed', async () => {
  const beside = async () =>
    act(async () => {
      const dim = document.querySelector('[data-dim]') as HTMLElement
      dim.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      dim.click()
    })
  for (const how of ['Escape', 'beside', 'Close and keep it'] as const) {
    const box = open({ project: 'p1' })
    await box.write(`A timeline, by ${how}`)
    // Not kept yet: here also when the app ends now.
    expect(readDraft(NEW_IDEA)).toContain('A timeline')
    if (how === 'Escape') await box.key(how)
    else if (how === 'beside') await beside()
    else await box.click(how)
    expect(box.saved).toMatchObject([{ text: `A timeline, by ${how}`, projectId: 'p1' }])
    expect(box.did).toEqual(['kept', 'closed'])
    expect(readDraft(NEW_IDEA)).toBe('')
    away()
  }
  const empty = open()
  await empty.key('Escape')
  expect([empty.saved, empty.did]).toEqual([[], ['closed']])
})

test('Discard lets a new idea go, and there is none for one that is kept, whose menu deletes it', async () => {
  const box = open()
  expect(box.button('Discard')).toBeNull()
  await box.write('Never mind')
  await box.click('Discard')
  expect([box.saved, box.did, readDraft(NEW_IDEA)]).toEqual([[], ['closed'], ''])
  away()
  expect(open({ idea: IDEA, first: IDEA.text }).button('Discard')).toBeNull()
})

test('one that cannot be kept stays open with why, and its words are not lost', async () => {
  let works = false
  const box = open({}, async () => {
    if (!works) throw new Error('The engine does not answer')
  })
  await box.write('Offline idea')
  await box.key('Escape')
  expect(box.did).toEqual([])
  // A screen reader says it at once, as it does what could not be added to a message.
  expect(document.querySelector('[role="alert"]')?.textContent).toBe('The engine does not answer')
  expect(readDraft(NEW_IDEA)).toBe('Offline idea')
  works = true
  await box.key('Escape')
  expect(box.saved).toHaveLength(1)
  expect(box.did).toEqual(['kept', 'closed'])
})

test('a kept idea is changed in place, and one that was only looked at is not saved again', async () => {
  const looked = open({ idea: IDEA, first: IDEA.text })
  expect(document.querySelector('[data-composer]')?.textContent).toBe('Bigger cards')
  await looked.click('Done')
  expect([looked.saved, looked.did]).toEqual([[], ['closed']])
  away()

  const changed = open({ idea: IDEA, first: IDEA.text })
  await changed.write('Bigger cards, please')
  await changed.key('Escape')
  expect(changed.saved).toMatchObject([{ id: 'i1', text: 'Bigger cards, please', projectId: 'p1' }])
  away()

  // All its words taken out: it stays as it was, and does not come back while it is empty.
  const emptied = open({ idea: IDEA, first: IDEA.text })
  await emptied.write('')
  expect(document.querySelector('[data-composer]')?.textContent).toBe('')
  await emptied.key('Escape')
  expect([emptied.saved, emptied.did]).toEqual([[], ['closed']])
})

test('New task and Add to a task take the idea as it is now, once it is kept', async () => {
  const taken: string[] = []
  const actions = {
    onStart: (idea: Idea) => void taken.push(`start ${idea.text}`),
    onAdd: (idea: Idea) => void taken.push(`add ${idea.text}`),
  }
  const box = open({ idea: IDEA, first: IDEA.text, actions })
  await box.write('Bigger cards now')
  await box.click('New task')
  expect(taken).toEqual(['start Bigger cards now'])
  expect(box.did).toEqual(['kept', 'closed'])
  away()
  const other = open({ idea: IDEA, first: IDEA.text, actions })
  await other.click('Add to a task…')
  expect(taken.at(-1)).toBe('add Bigger cards')
  expect(other.saved).toEqual([])
})

test('a click on a card opens it, but not one on its buttons, nor the end of selecting its words', () => {
  document.body.innerHTML = '<article><p id="w">words</p><button><span id="b">Start</span></button></article>'
  const at = (id: string) => document.getElementById(id) as HTMLElement
  expect(opensCard(at('w'), { isCollapsed: true })).toBe(true)
  expect(opensCard(at('w'), null)).toBe(true)
  expect(opensCard(at('w'), { isCollapsed: false })).toBe(false)
  expect(opensCard(at('b'), { isCollapsed: true })).toBe(false)
})

test('the key from any app is never one that other apps live from', () => {
  const press = (code: string, held = '') => ({
    ...{ code, ctrlKey: held.includes('⌃'), altKey: held.includes('⌥') },
    ...{ shiftKey: held.includes('⇧'), metaKey: held.includes('⌘') },
  })
  expect(ideaKeyOf(press('KeyI', '⌃⌥'))).toBe('Control+Alt+I')
  expect(ideaKeyOf(press('Space', '⌥⌘'))).toBe('Alt+Super+Space')
  // Only ⌃ held so far, and a key that writes no letter.
  expect(ideaKeyOf(press('ControlLeft', '⌃'))).toBeNull()
  expect(ideaKeyOf(press('Enter', '⌃⌥'))).toBeNull()
  for (const key of ['Control+Alt+I', 'Shift+Super+K', 'F13', 'Alt+Super+Space']) expect(isIdeaKey(key), key).toBe(true)
  for (const key of [
    'I',
    'Super+C',
    'Control+V',
    'Shift+A',
    'Alt+Alt+I',
    'Control+Alt+Delete',
    'Control+Alt',
    '',
    5,
    null,
  ])
    expect(isIdeaKey(key), String(key)).toBe(false)
  expect(ideaKeyName('Control+Alt+I', true)).toBe('⌃⌥I')
  expect(ideaKeyName('Control+Alt+I', false)).toBe('Ctrl+Alt+I')
  expect([firstIdeaKey('darwin'), firstIdeaKey('win32')]).toEqual(['Control+Alt+I', null])
})

test('the box over the other apps comes on the screen of the pointer, and fits a small one', () => {
  expect(ideaBoxOn({ x: 0, y: 25, width: 1440, height: 875 })).toEqual({ x: 360, y: 183, width: 720, height: 420 })
  // A screen beside it, and one that is smaller than the box.
  expect(ideaBoxOn({ x: -1920, y: 0, width: 1920, height: 1080 }).x).toBe(-1320)
  expect(ideaBoxOn({ x: 0, y: 0, width: 640, height: 400 })).toEqual({ x: 0, y: 0, width: 640, height: 400 })
})

test('the box connects with its first request, and again after the connection was lost', async () => {
  let lose = () => {}
  const connect = vi.fn(async () => ({
    closed: new Promise<void>((resolve) => {
      lose = resolve
    }),
    request: async (method: string) => method,
  }))
  connect.mockRejectedValueOnce(new Error('No engine'))
  const client = lazyClient(connect as never)
  expect(connect).not.toHaveBeenCalled()
  await expect(client.request('project.list', {})).rejects.toThrow('No engine')
  await client.request('project.list', {})
  await client.request('project.list', {})
  expect(connect).toHaveBeenCalledTimes(2)
  lose()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await client.request('project.list', {})
  expect(connect).toHaveBeenCalledTimes(3)
})
