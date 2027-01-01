// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EngineClient } from '@vecdo/client'
import { act, createElement, type ReactNode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test } from 'vitest'
import { Browsed } from '../src/renderer/panel/browsed.ts'
import { type FileTab, NO_PAGES, openPage, showPage, type TaskPages } from '../src/renderer/panel/pages.ts'
import { closePanelTabs, pageKey } from '../src/renderer/panel/tabs.ts'
import { type PanelState, toolTabsOf } from '../src/renderer/panel/tools.ts'
import styles from '../src/renderer/parts/ViewTab.module.css'
import type { EngineState } from '../src/renderer/state/engine-state.ts'

let ToolPanel: typeof import('../src/renderer/panel/ToolPanel.tsx').ToolPanel
let ViewTab: typeof import('../src/renderer/parts/ViewTab.tsx').ViewTab

/** The real styles of a tab. jsdom has no pointer, so `data-under` says that it is on one. */
function loadStyles() {
  const names = styles as unknown as Record<string, string>
  const css = readFileSync(join(import.meta.dirname, '../src/renderer/parts/ViewTab.module.css'), 'utf8')
  const sheet = document.createElement('style')
  sheet.textContent = css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\.(tab|selected|closes|kept|lit|arriving|button|label|name|close)\b/g, (_, name) => `.${names[name]}`)
    .replaceAll(':hover', '[data-under]')
  document.head.append(sheet)
}

beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  Element.prototype.scrollIntoView = () => {}
  HTMLElement.prototype.scrollTo = () => {}
  ;(window as unknown as { vecdo: unknown }).vecdo = { platform: 'darwin', home: '/Users/me' }
  loadStyles()
  const [panel, tab] = await Promise.all([
    import('../src/renderer/panel/ToolPanel.tsx'),
    import('../src/renderer/parts/ViewTab.tsx'),
  ])
  ToolPanel = panel.ToolPanel
  ViewTab = tab.ViewTab
}, 60_000)

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  localStorage.clear()
})

const settles = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 10))))

async function draw(node: ReactNode) {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  act(() => root.render(node))
  await settles()
}

const tabs = () => [...document.querySelectorAll<HTMLElement>('[role="tab"]')]
const tab = (name: string) => tabs().find((it) => it.textContent === name) as HTMLElement
/** The tabs in their order, the one shown with a star. */
const row = () => tabs().map((it) => `${it.getAttribute('aria-selected') === 'true' ? '*' : ''}${it.textContent}`)
const button = (label: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)
/** `detail` is how many presses in a row it is for the system: 2 is the second half of a double click. */
const press = async (on: HTMLElement | null, { detail = 1, pointerType = 'mouse' } = {}) => {
  if (!on) throw new Error('Nothing to press')
  act(() => void on.dispatchEvent(new PointerEvent('click', { bubbles: true, detail, pointerType })))
  await settles()
}

/** The middle button of the mouse (1), or the right one (2), which asks for a menu. */
const otherButton = async (on: HTMLElement, which: 1 | 2) => {
  const event = new MouseEvent(which === 1 ? 'auxclick' : 'contextmenu', {
    ...{ bubbles: true, cancelable: true, button: which },
  })
  act(() => void on.dispatchEvent(event))
  await settles()
}

/** Chat, which nobody closes, and two that can be closed, of which Stock is shown. What is pressed is written down. */
async function drawThree() {
  const did: string[] = []
  const one = (name: string, closes: boolean) =>
    createElement(ViewTab, {
      ...{ key: name, icon: '', name, selected: name === 'Stock', onSelect: () => void did.push(`show ${name}`) },
      ...(closes ? { onClose: () => void did.push(`close ${name}`) } : {}),
      ...(closes ? { onMenu: (at: HTMLElement) => void did.push(`menu at ${at.textContent}`) } : {}),
    })
  await draw([one('Chat', false), one('Plan', true), one('Stock', true)])
  return did
}

test('each tab that can be closed has its Close, also while another one is shown, and a fixed one has none', async () => {
  await drawThree()
  const labels = [...document.querySelectorAll('button[aria-label]')].map((it) => it.getAttribute('aria-label'))
  expect(labels).toEqual(['Close Plan', 'Close Stock'])
})

test('Close of a tab that is not shown is seen and takes a press only while the pointer or the keys are there', async () => {
  await drawThree()
  const close = button('Close Plan') as HTMLElement
  const around = close.parentElement as HTMLElement
  const name = tab('Plan').querySelector(`.${styles.label}`) as HTMLElement
  const seen = () => {
    const { opacity, pointerEvents } = getComputedStyle(close)
    return { opacity, pointerEvents, fades: getComputedStyle(name).maskImage !== 'none' }
  }
  const hidden = { opacity: '0', pointerEvents: 'none', fades: false }
  const there = { opacity: '1', pointerEvents: 'auto', fades: true }
  expect(seen()).toEqual(hidden)
  // It lies over the end of its tab, so nothing gets wider or moves when it comes.
  expect(getComputedStyle(close).position).toBe('absolute')
  around.setAttribute('data-under', '')
  expect(seen()).toEqual(there)
  around.removeAttribute('data-under')
  expect(seen()).toEqual(hidden)
  // The keys on the tab show it, and on itself.
  for (const at of [tab('Plan'), close]) {
    at.focus()
    expect(seen()).toEqual(there)
    at.blur()
    expect(seen()).toEqual(hidden)
  }
  // That of the tab shown is always there, and a tab without one never fades its name.
  expect(getComputedStyle(button('Close Stock') as HTMLElement)).not.toMatchObject({ opacity: '0' })
  const chat = tab('Chat')
  chat.parentElement?.setAttribute('data-under', '')
  expect(getComputedStyle(chat.querySelector(`.${styles.label}`) as HTMLElement).maskImage).toBe('none')
})

test('a press on Close never shows its tab, and the second half of a double click does nothing', async () => {
  const did = await drawThree()
  await press(button('Close Plan'))
  expect(did.splice(0)).toEqual(['close Plan'])
  // After the first half another tab may stand there: it is neither closed nor shown.
  await press(button('Close Stock'), { detail: 2 })
  await press(tab('Chat'), { detail: 2 })
  expect(did.splice(0)).toEqual([])
  // The keys press without a count.
  await press(button('Close Plan'), { detail: 0, pointerType: '' })
  await press(tab('Plan'), { detail: 0, pointerType: '' })
  expect(did.splice(0)).toEqual(['close Plan', 'show Plan'])
})

test('a middle click and a right click do on Close what they do on the rest of its tab', async () => {
  const did = await drawThree()
  for (const name of ['Plan', 'Stock'])
    for (const on of [tab(name), button(`Close ${name}`) as HTMLElement]) {
      await otherButton(on, 1)
      await otherButton(on, 2)
      expect(did.splice(0)).toEqual([`close ${name}`, `menu at ${name}`])
    }
})

test('a finger on the end of a tab shows it, as it never saw a Close there, and closes the one that is shown', async () => {
  const did = await drawThree()
  await press(button('Close Plan'), { pointerType: 'touch' })
  await press(button('Close Stock'), { pointerType: 'touch' })
  expect(did).toEqual(['show Plan', 'close Stock'])
})

const page = (title: string): FileTab => ({
  ...{ kind: 'workspace', name: `workspace:${title}`, title },
  file: { repository: null, path: title },
})
/** Pages beside the chat, of which the first is shown. */
function pagesOf(...titles: string[]): TaskPages {
  let pages: TaskPages = NO_PAGES
  for (const title of titles) pages = openPage(pages, page(title))
  return showPage(pages, page(titles[0] ?? '').name)
}

/** The panel now, with the pages beside it, and the tasks whose shell ended. */
interface Now {
  panel: PanelState
  pages: TaskPages
  ended: string[]
}

/** The panel of a task as the window has it: what it changes comes back to it. `now` is how it was drawn last. */
function Beside({ state, now }: { state: EngineState; now: Now }) {
  const [panel, setPanel] = useState(now.panel)
  const [pages, setPages] = useState(now.pages)
  useEffect(() => void Object.assign(now, { panel, pages }))
  return createElement(ToolPanel, {
    ...{ state, workspaceId: 'shop', projectId: 'p', version: 0, checks: [], opened: null, mac: true, busy: false },
    ...{ folders: [], others: [], onOpen: () => {}, onAlso: () => {}, onAskAgent: async () => {} },
    ...{ panel, pages, onPanel: setPanel, onPages: setPages },
  })
}

/** `running`: the program that runs in its Terminal. */
async function drawPanel(tools: PanelState['tools'], pages: TaskPages, running: string | null = null): Promise<Now> {
  const now: Now = { panel: { open: true, tools, shown: tools[0] ?? 'new' }, pages, ended: [] }
  const state = {
    client: {
      request: async (method: string) => {
        if (method === 'workspace.read') return { preview: { mediaType: 'text/plain', size: 2, data: btoa('ok') } }
        return method === 'workspace.changes' ? { files: [], from: null, to: null } : null
      },
    } as unknown as EngineClient,
    browsed: new Browsed(),
    terminalRunning: async () => running,
    closeTerminal: (task: string) => void now.ended.push(task),
  } as unknown as EngineState
  await draw(createElement(Beside, { state, now }))
  return now
}

test('Close of a page or a tool that is not shown closes that one alone, and the page shown stays', async () => {
  const now = await drawPanel(['changes', 'files'], pagesOf('Plan', 'Colours', 'Stock'))
  expect(row()).toEqual(['Changes 0', 'Files', '*Plan', 'Colours', 'Stock'])
  await press(button('Close Colours'))
  expect(row()).toEqual(['Changes 0', 'Files', '*Plan', 'Stock'])
  await press(button('Close Files'))
  expect(row()).toEqual(['Changes 0', '*Plan', 'Stock'])
  expect(now.panel).toEqual({ open: true, tools: ['changes'], shown: 'changes' })
  // That of the page shown closes it as before, and the tab before it is shown.
  await press(button('Close Plan'))
  expect(row()).toEqual(['*Changes 0', 'Stock'])
})

test('a right click at the end of a tab, where its Close is, opens its menu at the tab, which has the keys after it', async () => {
  await drawPanel(['changes', 'files'], pagesOf('Plan', 'Colours'))
  await otherButton(button('Close Colours') as HTMLElement, 2)
  const menu = () => document.querySelector<HTMLElement>('[role="menu"]')
  expect(menu()?.textContent).toContain('Close others3')
  act(() => void menu()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  await act(async () => void (await new Promise((resolve) => requestAnimationFrame(resolve))))
  expect(menu()).toBeNull()
  expect(document.activeElement).toBe(tab('Colours'))
  // The middle button closes it there too, and the page shown stays.
  await otherButton(button('Close Colours') as HTMLElement, 1)
  expect(row()).toEqual(['Changes 0', 'Files', '*Plan'])
})

test('Close of a Terminal that is not shown asks first while a program runs in it, as it does when it is shown', async () => {
  const now = await drawPanel(['changes', 'terminal'], NO_PAGES, 'node')
  await press(button('Close Terminal'))
  expect(row()).toEqual(['*Changes 0', 'Terminal'])
  const question = document.querySelector('[role="alertdialog"]')
  expect(question?.textContent).toContain('node still runs in the Terminal')
  expect(now.ended).toEqual([])
  await press([...(question?.querySelectorAll('button') ?? [])].find((it) => it.textContent === 'Close it') ?? null)
  expect(row()).toEqual(['*Changes 0'])
  expect(now.ended).toEqual(['shop'])
})

test('the last tool closed beside a page leaves no New tab there, whose Close would take the page away too', async () => {
  const now = await drawPanel(['changes'], pagesOf('Plan', 'Stock'))
  await press(button('Close Changes 0'))
  expect(row()).toEqual(['*Plan', 'Stock'])
  await press(button('Close Stock'))
  expect(row()).toEqual(['*Plan'])
  expect(now.panel.open).toBe(true)
  // Without any page it is there, as before, and closing it closes the panel.
  await press(button('Close Plan'))
  expect(row()).toEqual(['*New tab'])
  await press(button('Close New tab'))
  expect(now.panel.open).toBe(false)

  const panel = (...tools: PanelState['tools']): PanelState => ({ open: true, tools, shown: tools[0] ?? 'new' })
  const beside = { pageShown: true, hasTasks: false }
  expect(toolTabsOf(panel('new'), beside)).toEqual([])
  expect(toolTabsOf(panel('new'), { ...beside, pageShown: false })).toEqual(['new'])
  // Closing all that has a tab from the menu of one leaves the panel open with it, as before.
  const all = closePanelTabs(panel('new'), pagesOf('Plan'), [], 'new', [pageKey(page('Plan').name)], null)
  expect(all).toEqual({ panel: panel('new'), pages: NO_PAGES })
  // Beside another tool its Close takes only itself, so it stays. Tasks are there only in a main chat.
  expect(toolTabsOf(panel('new', 'files'), beside)).toEqual(['new', 'files'])
  expect(toolTabsOf(panel('tasks', 'files'), beside)).toEqual(['files'])
  expect(toolTabsOf(panel('tasks', 'files'), { ...beside, hasTasks: true })).toEqual(['tasks', 'files'])
})
