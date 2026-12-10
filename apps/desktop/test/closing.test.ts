import { expect, test } from 'vitest'
import { NO_PAGES, type TaskPages } from '../src/renderer/panel/pages.ts'
import { closePanelTabs, pageKey, panelKeys, shownKey, toolKey } from '../src/renderer/panel/tabs.ts'
import { escapeLeavesWhole, type PanelState } from '../src/renderer/panel/tools.ts'
import {
  chatCloseQuestion,
  closeCounts,
  type NewsKind,
  panelCloseQuestion,
  shownAfter,
  tabsToClose,
} from '../src/renderer/parts/closing.ts'
import { withoutTabs } from '../src/renderer/shell/plan.ts'

const tabs = ['a', 'b', 'c', 'd', 'e']
const seenOnes = new Set(['b', 'd', 'e'])
const seen = (key: string) => seenOnes.has(key)

test('the menu of a tab closes it, the others, those to its right or left, those seen, or all', () => {
  expect(tabsToClose(tabs, 'close', 'c', 'a')).toEqual(['c'])
  expect(tabsToClose(tabs, 'others', 'c', 'a')).toEqual(['a', 'b', 'd', 'e'])
  expect(tabsToClose(tabs, 'right', 'c', 'a')).toEqual(['d', 'e'])
  expect(tabsToClose(tabs, 'left', 'c', 'a')).toEqual(['a', 'b'])
  expect(tabsToClose(tabs, 'all', 'c', 'a')).toEqual(tabs)
  // Those seen, but never the one shown, which the user is looking at.
  expect(tabsToClose(tabs, 'seen', 'c', 'b', seen)).toEqual(['d', 'e'])
  expect(tabsToClose(tabs, 'seen', null, 'a', seen)).toEqual(['b', 'd', 'e'])
  // The list of all tabs has no tab of its own: only "seen" and "all" come from it.
  expect(tabsToClose(tabs, 'all', null, 'a')).toEqual(tabs)
  expect(tabsToClose(tabs, 'others', null, 'a')).toEqual([])
  // A tab that went meanwhile closes nothing.
  expect(tabsToClose(tabs, 'close', 'z', 'a')).toEqual([])
  expect(tabsToClose(tabs, 'right', 'z', 'a')).toEqual([])
})

test('at the edges nothing is on one side, and the menu dims that row', () => {
  expect(closeCounts(tabs, 'a', 'a', seen)).toEqual({ others: 4, right: 4, left: 0, seen: 3, all: 5 })
  expect(closeCounts(tabs, 'e', 'a', seen)).toEqual({ others: 4, right: 0, left: 4, seen: 3, all: 5 })
  expect(tabsToClose(tabs, 'left', 'a', 'a')).toEqual([])
  expect(tabsToClose(tabs, 'right', 'e', 'a')).toEqual([])
  // Next to an edge, one.
  expect(tabsToClose(tabs, 'left', 'b', 'a')).toEqual(['a'])
  expect(tabsToClose(tabs, 'right', 'd', 'a')).toEqual(['e'])
  // A tab alone: no others, nothing on either side, nothing seen but the one shown.
  expect(closeCounts(['a'], 'a', 'a', () => true)).toEqual({ others: 0, right: 0, left: 0, seen: 0, all: 1 })
})

test('after closing, the tab shown stays, else the one of the menu, else the nearest after it, else before', () => {
  expect(shownAfter(tabs, new Set(['d', 'e']), 'a', 'c')).toBe('a')
  expect(shownAfter(tabs, new Set(['a', 'b', 'd', 'e']), 'a', 'c')).toBe('c') // Close others, like a browser
  expect(shownAfter(tabs, new Set(['b', 'c']), 'b')).toBe('d')
  expect(shownAfter(tabs, new Set(['d', 'e']), 'e')).toBe('c')
  expect(shownAfter(tabs, new Set(tabs), 'a')).toBeNull()
  expect(shownAfter(tabs, new Set(['a']), null)).toBe('b')
})

test('closing tabs above the chat only hides them: the tasks stay, and the one shown moves to a tab that stays', () => {
  // Closing is only a list of tabs and the next one; nothing in it reaches a task.
  expect(withoutTabs(['t1', 't2', 'new:1', 't3'], ['t2', 'new:1'], 't2', 't3')).toEqual({
    tabs: ['t1', 't3'],
    next: 't3',
  })
  expect(withoutTabs(['t1', 't2'], ['t1', 't2'], 't1')).toEqual({ tabs: [], next: null })
  expect(withoutTabs(['t1', 't2', 't3'], ['t3'], 't1')).toEqual({ tabs: ['t1', 't2'], next: 't1' })
})

const tab = (key: string, news: NewsKind | null) => ({ key, news })
const KEEP = 'They keep their work: closing only hides the tabs, and the sidebar still has them.'

test('closing many asks once, only when some have news: none, unread, asking, working, and mixed', () => {
  // None: all were seen, and they close at once.
  expect(chatCloseQuestion([tab('a', null), tab('b', null)])).toBeNull()
  expect(chatCloseQuestion([])).toBeNull()
  // Unread answers.
  expect(chatCloseQuestion([tab('a', 'answer'), tab('b', null), tab('c', 'answer')])).toEqual({
    title: 'Close 3 tabs?',
    words: `2 have answers you haven't read. ${KEEP}`,
    keep: ['a', 'c'],
    keepLabel: 'Keep those 2 open',
    closeLabel: 'Close all 3',
  })
  // A question.
  expect(chatCloseQuestion([tab('a', null), tab('b', 'question')])).toEqual({
    title: 'Close 2 tabs?',
    words: `1 asks you something. ${KEEP}`,
    keep: ['b'],
    keepLabel: 'Keep that one open',
    closeLabel: 'Close all 2',
  })
  // Working, all of them: nothing to keep apart, so no "Keep".
  expect(chatCloseQuestion([tab('a', 'working'), tab('b', 'working')])).toEqual({
    title: 'Close 2 tabs?',
    words: `2 are still working. ${KEEP}`,
    keep: ['a', 'b'],
    keepLabel: null,
    closeLabel: 'Close all 2',
  })
  // Mixed, like the mock: Close others of the tab shown, 7 tabs, 2 unread, 1 asking, 1 working.
  const seven = [
    tab('report', 'answer'),
    tab('board', null),
    tab('pricing', 'question'),
    tab('login', null),
    tab('invoice', 'answer'),
    tab('sizes', 'working'),
    tab('import', null),
  ]
  expect(chatCloseQuestion(seven)).toEqual({
    title: 'Close 7 tabs?',
    words: `2 have answers you haven't read, 1 asks you something and 1 is still working. ${KEEP}`,
    keep: ['report', 'pricing', 'invoice', 'sizes'],
    keepLabel: 'Keep those 4 open',
    closeLabel: 'Close all 7',
  })
  // One tab alone closes like with its ×, also from Close tabs to the left of the second tab: nothing is asked.
  expect(chatCloseQuestion([tab('a', 'working')])).toBeNull()
  expect(chatCloseQuestion([tab('a', 'answer')])).toBeNull()
  expect(chatCloseQuestion([tab('a', 'question')])).toBeNull()
})

test('the list of all tabs copes with 30 of them: every tab, those seen, and the question names each one with news', () => {
  const thirty = Array.from({ length: 30 }, (_, index) => `t${index + 1}`)
  const news = (key: string): NewsKind | null => {
    const n = Number(key.slice(1))
    return n % 10 === 0 ? 'answer' : n % 7 === 0 ? 'working' : n === 13 ? 'question' : null
  }
  const seenThirty = (key: string) => news(key) === null
  expect(tabsToClose(thirty, 'all', null, 't1')).toHaveLength(30)
  // t7, t10, t13, t14, t20, t21, t28 and t30 have news; t1 is shown.
  expect(tabsToClose(thirty, 'seen', null, 't1', seenThirty)).toHaveLength(30 - 8 - 1)
  const question = chatCloseQuestion(thirty.map((key) => tab(key, news(key))))
  expect(question).toMatchObject({
    title: 'Close 30 tabs?',
    words: `3 have answers you haven't read, 1 asks you something and 4 are still working. ${KEEP}`,
    keepLabel: 'Keep those 8 open',
    closeLabel: 'Close all 30',
  })
  expect(question?.keep).toEqual(['t7', 't10', 't13', 't14', 't20', 't21', 't28', 't30'])
})

const pages: TaskPages = {
  list: [
    { name: 'job', title: 'Job card (A4) — ပုံစံ ၃ မျိုး', kind: 'html' },
    { name: 'price', title: 'Settings › စျေးစာရင်း — ပုံစံ ၃ မျိုး', kind: 'html' },
  ],
  shown: 'price',
  arriving: null,
}
const panel: PanelState = { open: true, tools: ['changes', 'tasks', 'terminal', 'browser'], shown: 'terminal' }
const all = panelKeys(panel.tools, pages)

test('the panel closes tools and pages together, and stays open with New tab when no tool is left', () => {
  expect(all).toEqual(['tool:changes', 'tool:tasks', 'tool:terminal', 'tool:browser', 'page:job', 'page:price'])
  expect(shownKey('terminal', pages)).toBe('page:price')
  expect(shownKey('terminal', NO_PAGES)).toBe('tool:terminal')
  // Close others of Browser: it is shown after, like in a browser.
  const others = all.filter((key) => key !== toolKey('browser'))
  expect(closePanelTabs(panel, pages, panel.tools, 'terminal', others, toolKey('browser'))).toEqual({
    panel: { open: true, tools: ['browser'], shown: 'browser' },
    pages: { list: [], shown: null, arriving: null },
  })
  // Close tabs to the left of the page shown: it stays shown, and New tab is the tool behind it.
  const left = all.slice(0, all.indexOf(pageKey('price')))
  expect(closePanelTabs(panel, pages, panel.tools, 'terminal', left, pageKey('price'))).toEqual({
    panel: { open: true, tools: ['new'], shown: 'new' },
    pages: { list: [pages.list[1]], shown: 'price', arriving: null },
  })
  // Close tabs to the right of Tasks: the page shown closes, Tasks shows.
  const right = all.slice(all.indexOf(toolKey('tasks')) + 1)
  expect(closePanelTabs(panel, pages, panel.tools, 'terminal', right, toolKey('tasks'))).toEqual({
    panel: { open: true, tools: ['changes', 'tasks'], shown: 'tasks' },
    pages: NO_PAGES,
  })
  // Close all: New tab, and the panel stays open.
  expect(closePanelTabs(panel, pages, panel.tools, 'terminal', all, null)).toEqual({
    panel: { open: true, tools: ['new'], shown: 'new' },
    pages: NO_PAGES,
  })
  // Outside a main chat the panel does not show Tasks; it stays for the next main chat, and New tab still comes.
  const shown = ['changes', 'terminal', 'browser'] as const
  const elsewhere = closePanelTabs(panel, NO_PAGES, [...shown], 'terminal', shown.map(toolKey), null)
  expect(elsewhere.panel).toEqual({ open: true, tools: ['tasks', 'new'], shown: 'new' })
})

test('the panel asks once, only when the Terminal closes with other tabs while something runs in it', () => {
  const closing = [toolKey('changes'), toolKey('terminal'), pageKey('job')]
  const terminal = toolKey('terminal')
  // The shell waits for a command: nothing to lose.
  expect(panelCloseQuestion(closing, terminal, null, { pages: true, browser: false })).toBeNull()
  // The Terminal stays.
  expect(
    panelCloseQuestion([toolKey('changes'), pageKey('job')], terminal, 'node', { pages: true, browser: false }),
  ).toBeNull()
  expect(panelCloseQuestion(closing, terminal, 'node', { pages: true, browser: false })).toEqual({
    title: 'Close 3 tabs?',
    words: 'node still runs in the Terminal, and closing the Terminal stops it. Pages open again from the chat.',
    keep: [terminal],
    keepLabel: 'Keep the Terminal open',
    closeLabel: 'Close all 3',
  })
  // Alone, from its × or its menu's Close, as decided on 2026-12-10: work that runs is never lost without a word.
  expect(panelCloseQuestion([terminal], terminal, 'vim', { pages: false, browser: false })).toEqual({
    title: 'Close the Terminal?',
    words: 'vim still runs in the Terminal, and closing the Terminal stops it.',
    keep: [terminal],
    keepLabel: null,
    closeLabel: 'Close it',
  })
  // The Browser's page goes too, when no agent of the task works, which may be using it.
  expect(
    panelCloseQuestion([toolKey('browser'), terminal], terminal, 'node', { pages: false, browser: true })?.words,
  ).toBe("node still runs in the Terminal, and closing the Terminal stops it. The Browser's page closes too.")
})

test('Esc takes the panel back from the whole window, unless the terminal, a field, a menu or a dialog has it', () => {
  const at = { terminal: false, field: false, over: false, taken: false }
  expect(escapeLeavesWhole(at)).toBe(true)
  expect(escapeLeavesWhole({ ...at, terminal: true })).toBe(false) // vim needs Esc
  expect(escapeLeavesWhole({ ...at, field: true })).toBe(false) // the address of the browser
  expect(escapeLeavesWhole({ ...at, over: true })).toBe(false) // the menu or the dialog closes first
  expect(escapeLeavesWhole({ ...at, taken: true })).toBe(false)
})
