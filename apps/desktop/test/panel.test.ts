import type { ChatEvent, FileEntry } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { fileLines } from '../src/renderer/panel/diff.ts'
import {
  fileKey,
  folderChain,
  foldersOf,
  isSameFile,
  type Listing,
  treeRows,
  unread,
} from '../src/renderer/panel/files.ts'
import { changePages, closePage, NO_PAGES, openPage, showPage, type TaskPages } from '../src/renderer/panel/pages.ts'
import {
  CHAT_LEAST,
  closeTool,
  type KeyPress,
  PANEL_LEAST,
  PANEL_START,
  PANEL_WIDTH,
  type PanelState,
  panelMost,
  panelWidth,
  shortcutLabel,
  shortcutTool,
  showTool,
  toggleTool,
} from '../src/renderer/panel/tools.ts'
import { filesVersion } from '../src/renderer/task/transcript.ts'
import { lastName } from '../src/shared/paths.ts'

const panel = (tools: PanelState['tools'], shown: PanelState['shown'], open = true): PanelState => ({
  open,
  tools,
  shown,
})

test('a tool opens the panel as a tab, and a tool chosen in New tab takes its place', () => {
  expect(showTool(PANEL_START, 'terminal')).toEqual(panel(['changes', 'terminal'], 'terminal'))
  expect(showTool(panel(['changes', 'terminal'], 'changes', false), 'terminal')).toEqual(
    panel(['changes', 'terminal'], 'terminal'),
  )
  // The plus opens New tab at the end, and what is chosen in it stands where it was.
  const withNewTab = showTool(panel(['changes', 'terminal'], 'terminal'), 'new')
  expect(withNewTab).toEqual(panel(['changes', 'terminal', 'new'], 'new'))
  expect(showTool(withNewTab, 'files')).toEqual(panel(['changes', 'terminal', 'files'], 'files'))
  // A tool that is open already is shown where it is, and New tab goes.
  expect(showTool(withNewTab, 'changes')).toEqual(panel(['changes', 'terminal'], 'changes'))
  // New tab that is not shown stays when a shortcut opens a tool.
  expect(showTool(panel(['new', 'changes'], 'changes'), 'files')).toEqual(panel(['new', 'changes', 'files'], 'files'))
})

test('closing a tab shows the one before it; without tabs the panel shows New tab, and closing that closes it', () => {
  expect(closeTool(panel(['changes', 'files', 'terminal'], 'files'), 'files')).toEqual(
    panel(['changes', 'terminal'], 'changes'),
  )
  expect(closeTool(panel(['changes', 'files'], 'changes'), 'changes')).toEqual(panel(['files'], 'files'))
  expect(closeTool(panel(['changes', 'files'], 'changes'), 'files')).toEqual(panel(['changes'], 'changes'))
  expect(closeTool(panel(['terminal'], 'terminal'), 'terminal')).toEqual(panel(['new'], 'new'))
  expect(closeTool(panel(['new'], 'new'), 'new')).toEqual(panel(['new'], 'new', false))
  expect(closeTool(panel(['changes'], 'changes'), 'files')).toEqual(panel(['changes'], 'changes'))
})

test('a shortcut shows its tool, and closes the panel when that tool is shown already', () => {
  expect(toggleTool(PANEL_START, 'changes')).toEqual(panel(['changes'], 'changes'))
  expect(toggleTool(panel(['changes'], 'changes'), 'changes')).toEqual(panel(['changes'], 'changes', false))
  expect(toggleTool(panel(['changes', 'files'], 'changes'), 'files')).toEqual(panel(['changes', 'files'], 'files'))
})

test('the shortcuts are ⇧⌘D, ⇧⌘F, ⌘J and ⇧⌘B on a Mac, with Ctrl elsewhere, also on a Burmese keyboard', () => {
  const key = (key: string, code: string, keys: Partial<KeyPress> = {}): KeyPress => ({
    ...{ key, code, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false },
    ...keys,
  })
  expect(shortcutTool(key('D', 'KeyD', { metaKey: true, shiftKey: true }), true)).toBe('changes')
  expect(shortcutTool(key('f', 'KeyF', { metaKey: true, shiftKey: true }), true)).toBe('files')
  expect(shortcutTool(key('j', 'KeyJ', { metaKey: true }), true)).toBe('terminal')
  expect(shortcutTool(key('ဂ', 'KeyJ', { metaKey: true }), true)).toBe('terminal')
  expect(shortcutTool(key('j', 'KeyJ', { ctrlKey: true }), false)).toBe('terminal')
  expect(shortcutTool(key('b', 'KeyB', { metaKey: true, shiftKey: true }), true)).toBe('browser')
  // Not without Shift, not with another key held, not on a Mac with Ctrl. ⌘B alone is the sidebar.
  expect(shortcutTool(key('d', 'KeyD', { metaKey: true }), true)).toBeNull()
  expect(shortcutTool(key('j', 'KeyJ', { metaKey: true, altKey: true }), true)).toBeNull()
  expect(shortcutTool(key('j', 'KeyJ', { ctrlKey: true }), true)).toBeNull()
  expect(shortcutTool(key('j', 'KeyJ', { metaKey: true, ctrlKey: true }), true)).toBeNull()
  expect(shortcutTool(key('b', 'KeyB', { metaKey: true }), true)).toBeNull()
  expect(shortcutLabel('changes', true)).toBe('⇧⌘D')
  expect(shortcutLabel('terminal', true)).toBe('⌘J')
  expect(shortcutLabel('browser', true)).toBe('⇧⌘B')
  expect(shortcutLabel('files', false)).toBe('Ctrl+Shift+F')
  expect(shortcutLabel('terminal', false)).toBe('Ctrl+J')
})

const folder = (name: string, changed = false): FileEntry => ({ name, kind: 'folder', changed })
const file = (name: string, changed = false): FileEntry => ({ name, kind: 'file', changed })

/** The folders of the design: app with account/orders/[id] and product/[slug], each with a page.tsx. */
const listing: Listing = new Map([
  ['', [folder('app', true), folder('components'), file('package.json', true), file('README.md')]],
  ['app', [folder('account', true), folder('product', true)]],
  ['app/account', [folder('orders', true)]],
  ['app/account/orders', [folder('[id]', true)]],
  ['app/account/orders/[id]', [file('page.tsx', true)]],
  ['app/product', [folder('[slug]', true)]],
])

test('the tree shows open folders with what is in them, and a folder with only a folder on one row', () => {
  const open = new Set(['app', 'app/account', 'app/product'])
  const rows = treeRows(listing, open).map(({ name, kind, depth, open: isOpen, changed, path }) => ({
    ...{ name, kind, depth, open: isOpen, changed, path },
  }))
  expect(rows).toEqual([
    { name: 'app', kind: 'folder', depth: 0, open: true, changed: true, path: 'app' },
    {
      ...{ name: 'account/orders/[id]', kind: 'folder', depth: 1, open: true, changed: true },
      path: 'app/account/orders/[id]',
    },
    { name: 'page.tsx', kind: 'file', depth: 2, open: false, changed: true, path: 'app/account/orders/[id]/page.tsx' },
    // [slug] has not been read yet, so the row stops there for now.
    { name: 'product/[slug]', kind: 'folder', depth: 1, open: true, changed: true, path: 'app/product/[slug]' },
    { name: 'components', kind: 'folder', depth: 0, open: false, changed: false, path: 'components' },
    { name: 'package.json', kind: 'file', depth: 0, open: false, changed: true, path: 'package.json' },
    { name: 'README.md', kind: 'file', depth: 0, open: false, changed: false, path: 'README.md' },
  ])
  expect(folderChain(listing, 'app/account')).toEqual(['app/account', 'app/account/orders', 'app/account/orders/[id]'])
  expect(folderChain(listing, 'app')).toEqual(['app'])
  // Opening a row is opening its first folder.
  expect(treeRows(listing, new Set(['app']))[1]).toMatchObject({ head: 'app/account', path: 'app/account/orders/[id]' })
})

test('the tree reads the top first, then the open folders that it has not read', () => {
  expect(unread(new Map(), new Set())).toEqual([''])
  expect(unread(listing, new Set())).toEqual([])
  expect(unread(listing, new Set(['components']))).toEqual(['components'])
  expect(unread(listing, new Set(['app', 'app/product']))).toEqual(['app/product/[slug]'])
  // A folder inside a closed one is not read.
  expect(unread(listing, new Set(['app/product']))).toEqual([])
})

test('a file without changes shows its lines with their numbers', () => {
  expect(fileLines('one\ntwo\n')).toEqual([
    { kind: 'same', old: null, new: 1, text: 'one' },
    { kind: 'same', old: null, new: 2, text: 'two' },
  ])
  expect(fileLines('no end')).toEqual([{ kind: 'same', old: null, new: 1, text: 'no end' }])
  expect(fileLines('')).toEqual([{ kind: 'same', old: null, new: 1, text: '' }])
})

test('the files are read again after a tool or a turn, not after every word', () => {
  const at = (seq: number, event: ChatEvent['event']): ChatEvent => ({ chatId: 'c', seq, turnId: 't', at: seq, event })
  const events: ChatEvent[] = [
    at(1, { type: 'turn.started', accountId: 'a', model: 'm', text: 'Go' }),
    at(2, { type: 'tool.started', id: 'x', kind: 'edit', title: 'Edit page.tsx' }),
    at(3, { type: 'tool.finished', id: 'x', ok: true }),
    at(4, { type: 'text.delta', text: 'Done' }),
  ]
  expect(filesVersion(events)).toBe(3)
  expect(filesVersion([...events, at(5, { type: 'turn.finished' })])).toBe(5)
  expect(filesVersion(events.slice(0, 2))).toBe(0)
})

test('the files of a task in other repositories are other files, even with the same path', () => {
  const own = { repository: null, path: 'src/api.ts' }
  const there = { repository: '/work/backend', path: 'src/api.ts' }
  expect(isSameFile(own, { ...own })).toBe(true)
  expect(isSameFile(own, there)).toBe(false)
  expect(isSameFile(own, null)).toBe(false)
  expect(fileKey(own)).not.toBe(fileKey(there))
  expect(lastName('/work/backend/')).toBe('backend')
  expect(foldersOf('app', [{ repository: '/work/backend' }])).toEqual([
    { repository: null, name: 'app' },
    { repository: '/work/backend', name: 'backend' },
  ])
})

test('a page opened beside the chat becomes the tab shown in the panel, after the tools, and slides in once', () => {
  const logo = { name: 'logo', title: 'Logo options', kind: 'html' as const }
  const colours = { name: 'colours', title: 'Colours', kind: 'html' as const }
  const opened = openPage(NO_PAGES, logo)
  expect(opened).toEqual({ list: [logo], shown: 'logo', arriving: 'logo' })
  const both = openPage(showPage(opened, null), colours)
  expect(both).toEqual({ list: [logo, colours], shown: 'colours', arriving: 'colours' })
  // Opened again: shown where it is, with the title it has now. One that is shown already does not slide in again.
  const renamed = { ...logo, title: 'Logo options, round 2' }
  expect(openPage(both, renamed)).toEqual({ list: [renamed, colours], shown: 'logo', arriving: 'logo' })
  expect(openPage({ ...both, arriving: null }, colours)).toEqual({
    list: [logo, colours],
    shown: 'colours',
    arriving: null,
  })
  // A tool shown in its place: no page is shown, and none slides in any more.
  expect(showPage(both, null)).toEqual({ list: [logo, colours], shown: null, arriving: null })
  // In a main chat, a page of a task of another project: its tab is read from that project, and the page of the same
  // name of the chat's own project takes its place again when it is opened.
  const theirs = { ...logo, projectId: 'another-project' }
  expect(openPage(both, theirs).list).toEqual([theirs, colours])
  expect(openPage(openPage(both, theirs), logo).list).toEqual([logo, colours])
})

test('closing a page shows the tab before it, the tool of the panel before the first page', () => {
  const pages: TaskPages = {
    list: ['a', 'b', 'c'].map((name) => ({ name, title: name, kind: 'html' as const })),
    shown: 'b',
    arriving: 'b',
  }
  expect(closePage(pages, 'b')).toMatchObject({ shown: 'a', arriving: null })
  expect(closePage({ ...pages, shown: 'a' }, 'a')).toMatchObject({ shown: null })
  expect(closePage(pages, 'c')).toMatchObject({ shown: 'b', arriving: 'b' })
  expect(closePage(pages, 'gone')).toBe(pages)
  // The pages of each task are their own.
  const all = changePages(new Map(), 'task-1', (own) => openPage(own, { name: 'x', title: 'X', kind: 'markdown' }))
  expect(all.get('task-1')?.shown).toBe('x')
  expect(changePages(all, 'task-2', (own) => own).get('task-2')).toEqual(NO_PAGES)
})

test('the panel is as wide as it was dragged, else 340 and wider for the browser and pages, and the chat keeps 420', () => {
  const window = 1440
  const room = 1100
  expect(panelWidth(null, false, room, window)).toBe(PANEL_WIDTH)
  expect(panelWidth(null, true, room, window)).toBe(605) // 42% of the window
  // What the user chose counts for every tool and page.
  expect(panelWidth(500, false, room, window)).toBe(500)
  expect(panelWidth(500, true, room, window)).toBe(500)
  // Never narrower than 280, never so wide that the chat keeps less than 420, also in a window that got smaller.
  expect(panelWidth(200, false, room, window)).toBe(PANEL_LEAST)
  expect(panelWidth(900, false, room, window)).toBe(room - CHAT_LEAST)
  expect(panelWidth(500, false, 800, window)).toBe(800 - CHAT_LEAST)
  expect(panelWidth(null, true, 800, 1000)).toBe(800 - CHAT_LEAST)
  // So small that both cannot fit: the panel keeps its least.
  expect(panelWidth(500, false, 600, window)).toBe(PANEL_LEAST)
  expect(panelMost(600)).toBe(PANEL_LEAST)
  expect(panelMost(1100)).toBe(680)
})

test('the Network list says how often a task reached a host, how much went, and how often Vecdo refused it', async () => {
  const { detailOf } = await import('../src/renderer/panel/NetworkTool.tsx')
  const host = {
    host: 'github.com',
    port: 443,
    firstAt: 0,
    lastAt: 0,
    sent: 0,
    received: 0,
    connections: 0,
    refused: 0,
  }
  expect(detailOf({ ...host, connections: 1, sent: 400, received: 2_600 })).toBe('once, 3 KB')
  expect(detailOf({ ...host, connections: 3, sent: 1_000_000, received: 500_000 })).toBe('3 times, 1.5 MB')
  expect(detailOf({ ...host, refused: 2 })).toBe('refused 2 times')
  expect(detailOf({ ...host, connections: 2, sent: 10, received: 20, refused: 1 })).toBe('2 times, 30 B · refused once')
})
