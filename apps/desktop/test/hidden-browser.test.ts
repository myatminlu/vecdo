import type { BrowserCommand } from '@vecdo/protocol'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import { Browsed } from '../src/renderer/panel/browsed.ts'
import { NO_PAGES } from '../src/renderer/panel/pages.ts'
import { browserOnClose, closePanelTabs, toolKey } from '../src/renderer/panel/tabs.ts'
import {
  BROWSED,
  PANEL_START,
  panelDotOf,
  shownToolOf,
  watchedBrowserOf,
  withBrowsed,
} from '../src/renderer/panel/tools.ts'
import { TitleBar } from '../src/renderer/shell/TitleBar.tsx'
import { hiddenSize, pictureWithTries, UNSHOWN_SIZE, withinTime } from '../src/shared/browser.ts'

// The browser of a task while the panel does not show it, as in the task of the owner on 2026-12-10: the agent opened the
// app on localhost while the user looked at the chat, and every picture of it failed. In Electron 45 such a page has no
// size at all, 0 by 0, so its pictures are empty; the DevTools protocol's own screenshot waits for ever for a page that
// is not on the screen. scripts/browser-test.mjs checks the same in Electron itself.

test('a page that an agent uses has the size of a laptop while hidden, and that of the panel while the user looks', () => {
  expect(UNSHOWN_SIZE).toEqual({ width: 1280, height: 800 })
  expect(hiddenSize({ driven: true, visible: false })).toEqual(UNSHOWN_SIZE)
  // Shown in the panel, it has the size of the panel; hidden again, that of a laptop, also after the user looked.
  expect(hiddenSize({ driven: true, visible: true })).toBeNull()
  // A page only of the user is left as it is.
  expect(hiddenSize({ driven: false, visible: false })).toBeNull()
})

/** A picture as Electron gives it: empty or not. */
const image = (empty: boolean) => ({ isEmpty: () => empty, empty })
const QUICK = { pause: 1, wait: 50 }

test('a picture is taken again when Chromium refuses the first one, or gives an empty one', async () => {
  const answers = [new Error('UnknownVizError'), image(true), image(false)]
  const take = vi.fn(async () => {
    const answer = answers.shift()
    if (answer instanceof Error) throw answer
    return answer ?? image(false)
  })
  const picture = await pictureWithTries(take, { tries: 10, ...QUICK })
  expect(picture?.empty).toBe(false)
  expect(take).toHaveBeenCalledTimes(3)
})

test('a try that never answers does not hold the picture up: the next one is taken', async () => {
  let calls = 0
  const take = () => {
    calls++
    return calls === 1 ? new Promise<ReturnType<typeof image>>(() => {}) : Promise.resolve(image(false))
  }
  expect((await pictureWithTries(take, { tries: 3, ...QUICK }))?.empty).toBe(false)
  expect(calls).toBe(2)
})

test('after some failed tries the page is made to draw again, once, and then its picture comes', async () => {
  let drawn = false
  const nudge = vi.fn(async () => {
    drawn = true
  })
  const take = vi.fn(async () => {
    if (!drawn) throw new Error('Current display surface not available for capture')
    return image(false)
  })
  expect(await pictureWithTries(take, { tries: 10, ...QUICK, nudgeAfter: 3, nudge })).not.toBeNull()
  expect(nudge).toHaveBeenCalledTimes(1)
  expect(take).toHaveBeenCalledTimes(4)
})

test('when no try gives a picture, there is none, and a nudge that fails changes nothing', async () => {
  const nudge = vi.fn(async () => {
    throw new Error('No answer')
  })
  const take = vi.fn(async () => image(true))
  expect(await pictureWithTries(take, { tries: 5, ...QUICK, nudgeAfter: 2, nudge })).toBeNull()
  expect(take).toHaveBeenCalledTimes(5)
  expect(nudge).toHaveBeenCalledTimes(1)
})

test('a nudge that never ends is cut off by the time of the picture', async () => {
  const take = vi.fn(async () => {
    throw new Error('Current display surface not available for capture')
  })
  const started = Date.now()
  const nudge = () => new Promise<void>(() => {})
  expect(
    await pictureWithTries(take, { tries: 8, pause: 1, wait: 40, nudgeAfter: 1, nudge, until: started + 150 }),
  ).toBe(null)
  // Without the time it would wait for ever; the bound leaves room for slow computers, like the runners of CI.
  expect(Date.now() - started).toBeLessThan(5_000)
})

test('no try starts after the time of a picture, also not the nudge', async () => {
  const nudge = vi.fn(async () => {})
  const take = vi.fn(() => new Promise<ReturnType<typeof image>>(() => {}))
  const started = Date.now()
  expect(
    await pictureWithTries(take, { tries: 200, pause: 1, wait: 40, nudgeAfter: 3, nudge, until: started + 100 }),
  ).toBe(null)
  // Without the time, 200 tries of 40 ms each: more than 8 seconds.
  expect(Date.now() - started).toBeLessThan(3_000)
  expect(take.mock.calls.length).toBeLessThan(20)
})

test('a command that never answers ends with an error after its time', async () => {
  await expect(withinTime(new Promise(() => {}), 5)).rejects.toThrow('No answer within 5 ms')
  expect(await withinTime(Promise.resolve('done'), 1_000)).toBe('done')
})

const open: BrowserCommand = { action: 'open', url: 'http://localhost:3000/' }

test('what an agent does in a browser the user does not see leaves a dot, and only looking or closing takes it away', () => {
  const browsed = new Browsed()
  const changes = vi.fn()
  browsed.subscribe(changes)
  const before = browsed.tabs()

  // Asking where the page is, before the engine lets the agent act, is no use of the browser.
  browsed.used('shop', { action: 'where' })
  expect(browsed.tabs().size).toBe(0)
  browsed.used('shop', open)
  browsed.used('shop', { action: 'screenshot' })
  expect([...browsed.tabs()]).toEqual(['shop'])
  expect(browsed.tabs()).not.toBe(before)
  expect(changes).toHaveBeenCalledTimes(1)

  // The user looks at it in the panel: the dot goes, and what the agent does while they watch leaves none.
  browsed.watch('shop')
  expect(browsed.tabs().size).toBe(0)
  browsed.used('shop', { action: 'look' })
  expect(browsed.tabs().size).toBe(0)
  // Another task, which the user does not watch, gets one.
  browsed.used('blog', open)
  expect([...browsed.tabs()]).toEqual(['blog'])
  // The user looks elsewhere again.
  browsed.watch(null)
  browsed.used('shop', open)
  expect([...browsed.tabs()].sort()).toEqual(['blog', 'shop'])
  // Its browser was closed.
  browsed.forget('blog')
  expect([...browsed.tabs()]).toEqual(['shop'])
  const same = browsed.tabs()
  browsed.forget('blog')
  expect(browsed.tabs()).toBe(same)
})

test('the panel of a task with a dot has the tab Browser, also when it was not open, without showing it', () => {
  expect(withBrowsed(['changes', 'terminal'], true)).toEqual(['changes', 'terminal', 'browser'])
  expect(withBrowsed(['browser', 'changes'], true)).toEqual(['browser', 'changes'])
  const tools = ['changes' as const]
  expect(withBrowsed(tools, false)).toBe(tools)
  // Tasks only in a main chat: in another task the first other tool shows, never the tab that only has a dot.
  const onlyTasks = { open: true, tools: ['tasks' as const], shown: 'tasks' as const }
  expect(shownToolOf(onlyTasks, false)).toBe('new')
  expect(shownToolOf(onlyTasks, true)).toBe('tasks')
  expect(shownToolOf({ ...onlyTasks, tools: ['tasks', 'terminal'] }, false)).toBe('terminal')
  expect(shownToolOf(PANEL_START, false)).toBe('changes')
})

test('the dots of tasks that are gone go with them', () => {
  const browsed = new Browsed()
  browsed.used('kept', open)
  browsed.used('archived', open)
  browsed.keep(['kept', 'other'])
  expect([...browsed.tabs()]).toEqual(['kept'])
  const same = browsed.tabs()
  browsed.keep(['kept'])
  expect(browsed.tabs()).toBe(same)
})

test('the browser that the user looks at in the panel, whose agent leaves no dot', () => {
  const browser = { open: true, tools: ['changes' as const, 'browser' as const], shown: 'browser' as const }
  const plain = { pageShown: false, hasTasks: false }
  expect(watchedBrowserOf('shop', browser, plain)).toBe('shop')
  // Not with the panel closed, another tool, a page of the chat in its place, or no task on the screen.
  expect(watchedBrowserOf('shop', { ...browser, open: false }, plain)).toBeNull()
  expect(watchedBrowserOf('shop', { ...browser, shown: 'changes' }, plain)).toBeNull()
  expect(watchedBrowserOf('shop', browser, { ...plain, pageShown: true })).toBeNull()
  expect(watchedBrowserOf(null, browser, plain)).toBeNull()
  // Tasks shown outside a main chat: the first other tool takes its place, which may be the browser.
  const tasksFirst = { open: true, tools: ['tasks' as const, 'browser' as const], shown: 'tasks' as const }
  expect(watchedBrowserOf('shop', tasksFirst, plain)).toBe('shop')
  expect(watchedBrowserOf('lead', tasksFirst, { ...plain, hasTasks: true })).toBeNull()
})

test('the panel button of the title bar has the dot of the browser only while the panel is closed', () => {
  const closed = { ...PANEL_START, open: false }
  // The owner's case on 2026-12-11 (5a): the panel is closed, so the dot of the tab Browser cannot be seen.
  expect(panelDotOf(closed, true)).toBe(BROWSED)
  // Open, the tab Browser has the dot itself, and the button does not say it twice.
  expect(panelDotOf({ ...closed, open: true }, true)).toBeUndefined()
  expect(panelDotOf(closed, false)).toBeUndefined()
  expect(panelDotOf({ ...closed, open: true }, false)).toBeUndefined()
  // Opening the panel shows what the user left, never the browser by itself: the dot is then on its tab.
  const reopened = { ...closed, open: true }
  expect(shownToolOf(reopened, false)).toBe(shownToolOf(closed, false))
  expect(withBrowsed(reopened.tools, true)).toContain('browser')
  expect(watchedBrowserOf('shop', reopened, { pageShown: false, hasTasks: false })).toBeNull()
})

test('closing tabs together takes the dot of the browser away, also when its page stays for the agent', () => {
  const browser = toolKey('browser')
  expect(browserOnClose([browser, toolKey('changes')], false)).toEqual({ page: true, dot: true })
  expect(browserOnClose([browser], true)).toEqual({ page: false, dot: true })
  expect(browserOnClose([toolKey('terminal'), 'page:plan'], false)).toEqual({ page: false, dot: false })
})

test('closing the other tabs from the menu of a Browser tab that has only its dot makes it a tab of its own', () => {
  // An agent used the browser while the user looked at Changes: the strip shows Changes and Browser with its dot.
  const panel = { open: true, tools: ['changes' as const], shown: 'changes' as const }
  const shown = withBrowsed(panel.tools, true)
  const others = closePanelTabs(panel, NO_PAGES, shown, 'changes', [toolKey('changes')], toolKey('browser'))
  expect(others.panel).toEqual({ open: true, tools: ['browser'], shown: 'browser' })
  // Its dot goes once the user sees it, and the tab stays.
  expect(withBrowsed(others.panel.tools, false)).toEqual(['browser'])
  // The same with Close tabs to the left, while the Terminal is shown.
  const terminal = { open: true, tools: ['terminal' as const], shown: 'terminal' as const }
  const left = closePanelTabs(
    terminal,
    NO_PAGES,
    withBrowsed(terminal.tools, true),
    'terminal',
    [toolKey('terminal')],
    toolKey('browser'),
  )
  expect(left.panel).toEqual({ open: true, tools: ['browser'], shown: 'browser' })
})

test('the title bar draws the dot on its panel button, with its words for the tooltip and for screen readers', () => {
  const bar = (dot?: string) =>
    renderToStaticMarkup(
      createElement(TitleBar, {
        ...{ kind: 'task', projectIcon: 'S', project: 'Shop', title: 'Checkout', branch: 'shop/checkout' },
        panel: { open: false, onToggle: () => {}, dot },
      }),
    )
  const dotted = bar(BROWSED)
  expect(dotted).toContain('title="Changes, files, terminal and browser. The agent used the browser"')
  expect(dotted).toContain('aria-label="The agent used the browser"')
  // Without something new, the button is as it was.
  const plain = bar()
  expect(plain).toContain('title="Changes, files, terminal and browser"')
  expect(plain).not.toContain('The agent used the browser')
  // What the shell gives it is what the panel says: only while the panel is closed.
  expect(bar(panelDotOf({ ...PANEL_START, open: false }, true))).toBe(dotted)
  expect(bar(panelDotOf({ ...PANEL_START, open: false }, false))).toBe(plain)
})
