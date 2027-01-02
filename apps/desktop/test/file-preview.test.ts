// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { Browsed } from '../src/renderer/panel/browsed.ts'
import { attachmentTab, type FileTab, NO_PAGES, openPage } from '../src/renderer/panel/pages.ts'
import { PANEL_START } from '../src/renderer/panel/tools.ts'
import type { EngineState } from '../src/renderer/state/engine-state.ts'
import { good } from './pictures.ts'

let ArtifactView: typeof import('../src/renderer/task/ArtifactView.tsx').ArtifactView
let FilePreview: typeof import('../src/renderer/panel/FilePreview.tsx').FilePreview
let ToolPanel: typeof import('../src/renderer/panel/ToolPanel.tsx').ToolPanel
let Viewer: typeof import('../src/renderer/parts/Viewer.tsx').Viewer
const revealSpy = vi.fn<(path: string) => Promise<void>>(async () => {})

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
  HTMLElement.prototype.scrollTo ??= () => {}
  ;(window as unknown as { vecdo: unknown }).vecdo = {
    platform: 'darwin',
    home: '/Users/me',
    reveal: (path: string) => revealSpy(path),
  }
  const [artifact, filePreview, toolPanel, viewer] = await Promise.all([
    import('../src/renderer/task/ArtifactView.tsx'),
    import('../src/renderer/panel/FilePreview.tsx'),
    import('../src/renderer/panel/ToolPanel.tsx'),
    import('../src/renderer/parts/Viewer.tsx'),
  ])
  ArtifactView = artifact.ArtifactView
  FilePreview = filePreview.FilePreview
  ToolPanel = toolPanel.ToolPanel
  Viewer = viewer.Viewer
}, 60_000)

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  localStorage.clear()
  revealSpy.mockClear()
})

const readmeTab: FileTab = {
  kind: 'workspace',
  name: 'workspace:README.md',
  title: 'README.md',
  file: { repository: null, path: 'README.md' },
}

function fakeState(filesByWorkspace: Record<string, string>) {
  const reads: string[] = []
  const client = {
    request: async (method: string, params: Record<string, unknown>) => {
      if (method === 'workspace.read') {
        const id = String(params.id)
        reads.push(`${id}:${String(params.path)}`)
        const text = filesByWorkspace[id] ?? ''
        return { preview: { mediaType: 'text/markdown', size: text.length, data: btoa(text) } }
      }
      if (method === 'workspace.changes') return { files: [], from: null, to: null }
      if (method === 'workspace.behind') return null
      return null
    },
  } as unknown as EngineClient
  return { state: { client, browsed: new Browsed() } as unknown as EngineState, reads }
}

const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 10))))

test('switching tasks with the same relative preview file updates ToolPanel and FilePreview contents', async () => {
  const { state, reads } = fakeState({ 'ws-a': '# Repo Alpha', 'ws-b': '# Repo Beta' })
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))

  const panelProps = (workspaceId: string) => ({
    state,
    workspaceId,
    projectId: 'proj-1',
    folders: [{ repository: null, name: 'shop', path: `/tmp/${workspaceId}` }],
    others: [],
    version: 0,
    checks: [],
    opened: null,
    panel: PANEL_START,
    pages: { list: [readmeTab], shown: readmeTab.name, arriving: null },
    mac: true,
    onPanel: () => {},
    onPages: () => {},
    onOpen: () => {},
    onAlso: () => {},
    busy: false,
    onAskAgent: async () => {},
  })

  act(() => {
    root.render(createElement(ToolPanel, panelProps('ws-a')))
  })
  await flush()
  expect(holder.textContent).toContain('Repo Alpha')

  act(() => {
    root.render(createElement(ToolPanel, panelProps('ws-b')))
  })
  await flush()
  expect(holder.textContent).toContain('Repo Beta')
  expect(holder.textContent).not.toContain('Repo Alpha')
  expect(reads).toEqual(['ws-a:README.md', 'ws-b:README.md'])

  // Also when FilePreview itself is kept mounted and its workspaceId prop changes directly.
  const direct = document.createElement('div')
  document.body.append(direct)
  const directRoot = createRoot(direct)
  unmounts.push(() => act(() => directRoot.unmount()))
  act(() => {
    directRoot.render(
      createElement(FilePreview, { state, workspaceId: 'ws-a', page: readmeTab, version: 0, onClose: () => {} }),
    )
  })
  await flush()
  expect(direct.textContent).toContain('Repo Alpha')

  act(() => {
    directRoot.render(
      createElement(FilePreview, { state, workspaceId: 'ws-b', page: readmeTab, version: 0, onClose: () => {} }),
    )
  })
  await flush()
  expect(direct.textContent).toContain('Repo Beta')
  expect(direct.textContent).not.toContain('Repo Alpha')
})

test('inline Viewer ignores backdrop clicks on region and stage while explicit Close still closes', async () => {
  let closed = 0
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))

  act(() => {
    root.render(
      createElement(Viewer, {
        inline: true,
        files: [{ id: 'f1', name: 'notes.md', mediaType: 'text/plain', size: 5 }],
        start: 0,
        read: async () => ({ mediaType: 'text/plain', data: btoa('hello') }),
        onClose: () => {
          closed += 1
        },
      }),
    )
  })
  await flush()

  const region = holder.querySelector<HTMLElement>('[role="region"]')
  const stage = region?.children[1]?.lastElementChild as HTMLElement | undefined
  expect(region).toBeTruthy()
  expect(stage).toBeTruthy()

  await act(async () => region?.click())
  await act(async () => stage?.click())
  expect(closed).toBe(0)

  const closeButton = holder.querySelector<HTMLButtonElement>('button[aria-label="Close"]')
  expect(closeButton).toBeTruthy()
  await act(async () => closeButton?.click())
  expect(closed).toBe(1)

  // Modal mode still closes when clicking the backdrop or stage.
  let modalClosed = 0
  const modalRoot = createRoot(document.createElement('div'))
  unmounts.push(() => act(() => modalRoot.unmount()))
  act(() => {
    modalRoot.render(
      createElement(Viewer, {
        files: [{ id: 'f2', name: 'notes.md', mediaType: 'text/plain', size: 5 }],
        start: 0,
        read: async () => ({ mediaType: 'text/plain', data: btoa('hello') }),
        onClose: () => {
          modalClosed += 1
        },
      }),
    )
  })
  await flush()

  const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')
  const modalStage = dialog?.children[1]?.lastElementChild as HTMLElement | undefined
  await act(async () => modalStage?.click())
  await act(async () => dialog?.click())
  expect(modalClosed).toBe(2)
})

test('going through pictures beside the chat: one tab that keeps its name, no Loading between, a slide to each side', async () => {
  const pictures = ['a', 'b', 'c'].map((id) => ({
    file: { id, name: `${id}.png`, mediaType: 'image/png', size: 4 },
    ...{ title: null, from: null },
  }))
  const preview = { files: pictures, start: 0, locator: null }
  const first = attachmentTab(preview)
  expect(first?.title).toBe('3 pictures')
  // Every step is the same tab, so the list of tabs does not grow and its title does not change.
  let pages = openPage(NO_PAGES, first as FileTab)
  for (const start of [1, 2, 0]) pages = openPage(pages, attachmentTab({ ...preview, start }) as FileTab)
  expect(pages.list.map(({ name, title }) => [name, title])).toEqual([['attachments:a', '3 pictures']])
  expect(attachmentTab({ ...preview, files: pictures.slice(1, 2) })).toMatchObject({
    ...{ name: 'attachment:b', title: 'b.png' },
  })
  expect(attachmentTab({ ...preview, files: [] })).toBeNull()

  const reads: string[] = []
  const held = new Map<string, () => void>()
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  const render = (start: number) =>
    act(() =>
      root.render(
        createElement(Viewer, {
          inline: true,
          files: pictures.map(({ file }) => file),
          start,
          onNavigate: render,
          read: (id: string) => {
            reads.push(id)
            const content = { mediaType: 'image/png', data: btoa(id) }
            // The third one is slow.
            return id === 'c'
              ? new Promise<typeof content>((go) => held.set(id, () => go(content)))
              : Promise.resolve(content)
          },
          onClose: () => {},
        }),
      ),
    )
  render(0)
  await flush()
  // The neighbours are read ahead, each once.
  expect(reads.toSorted()).toEqual(['a', 'b', 'c'])
  const shown = () => holder.querySelector('[role="region"]')?.getAttribute('aria-label')
  const slides = () => holder.querySelector('[role="region"]')?.children[1] as HTMLElement
  const go = (label: string) =>
    act(async () => holder.querySelector<HTMLElement>(`button[aria-label^="${label}"]`)?.click())
  const drawn = () => [...slides().querySelectorAll('img')].map(({ src }) => src)
  const [a] = drawn()
  await go('The next file')
  expect(shown()).toBe('b.png')
  expect(holder.textContent).not.toContain('Loading')
  expect(slides().style.getPropertyValue('--way')).toBe('1')
  const [left, b] = drawn()
  expect([left, good.has(a ?? ''), good.has(b ?? ''), a === b]).toEqual([a, true, true, false])
  // While the slow one is read, the one before it stays, without an empty moment.
  await go('The next file')
  expect(shown()).toBe('b.png')
  expect(holder.textContent).not.toContain('Loading')
  await act(async () => held.get('c')?.())
  expect(shown()).toBe('c.png')
  // A dot goes to its file, back to the left.
  await go('1 of 3')
  expect(shown()).toBe('a.png')
  expect(slides().style.getPropertyValue('--way')).toBe('-1')
  expect(reads).toHaveLength(3)
  // Closed, it gives back what it drew, all of it.
  act(() => root.render(null))
  expect(good.size).toBe(0)
})

test('the place beside the chat keeps only the pictures of what is open in it, however many were opened there', async () => {
  const holder = document.createElement('div')
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  const late = new Map<string, () => void>()
  const open = async (...ids: string[]) => {
    act(() =>
      root.render(
        createElement(Viewer, {
          inline: true,
          files: ids.map((id) => ({ id, name: `${id}.png`, mediaType: 'image/png', size: 4 })),
          start: 0,
          read: async (id: string) => {
            if (id === 'slow') await new Promise<void>((there) => late.set(id, there))
            return { mediaType: 'image/png', data: btoa(id) }
          },
          onClose: () => {},
        }),
      ),
    )
    await flush()
    return holder.querySelector('img')?.getAttribute('src') ?? null
  }
  const first = await open('one')
  for (const id of ['two', 'three', 'four']) await open(id)
  expect([good.size, good.has(first ?? '')]).toEqual([1, false])
  // One that is still among the files is not read again, and what comes too late is not kept.
  const four = await open('slow')
  expect(four).toBeNull()
  const five = await open('five', 'six')
  expect(good.size).toBe(2)
  await act(async () => late.get('slow')?.())
  await flush()
  expect(good.size).toBe(2)
  expect(await open('five')).toBe(five)
  expect([good.size, good.has(five ?? '')]).toEqual([1, true])
  act(() => root.render(null))
  expect(good.size).toBe(0)
})

test('Viewer infers image MIME type for octet-stream SVG images', async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>'
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))

  act(() => {
    root.render(
      createElement(Viewer, {
        inline: true,
        files: [{ id: 'svg1', name: 'logo.svg', mediaType: 'application/octet-stream', size: svg.length }],
        start: 0,
        read: async () => ({ mediaType: 'application/octet-stream', data: btoa(svg) }),
        onClose: () => {},
      }),
    )
  })
  await flush()

  const img = holder.querySelector<HTMLImageElement>('img')
  expect(good.get(img?.getAttribute('src') ?? '')).toBe('image/svg+xml')
})

const utf8Base64 = (text: string) => Buffer.from(text, 'utf8').toString('base64')

test('inline Viewer toggles Markdown between Preview and Raw, renders txt, and reveals attachment paths', async () => {
  const md = '# Title မြန်မာ\n\nSome **bold** text.\n'
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))

  const diskPath = '/Users/me/vecdo/attachments/m1/README.md'
  act(() => {
    root.render(
      createElement(Viewer, {
        inline: true,
        files: [{ id: 'm1', name: 'README.md', mediaType: 'text/markdown', size: Buffer.byteLength(md) }],
        start: 0,
        read: async () => ({ mediaType: 'text/markdown', data: utf8Base64(md), path: diskPath }),
        onClose: () => {},
      }),
    )
  })
  await flush()

  expect(holder.querySelector('[data-level="1"]')?.textContent).toBe('Title မြန်မာ')
  const previewBtn = [...holder.querySelectorAll('button')].find((b) => b.textContent === 'Preview')
  const rawBtn = [...holder.querySelectorAll('button')].find((b) => b.textContent === 'Raw')
  expect(previewBtn?.getAttribute('aria-pressed')).toBe('true')
  expect(rawBtn?.getAttribute('aria-pressed')).toBe('false')

  await act(async () => rawBtn?.click())
  expect(holder.querySelector('pre')?.textContent).toBe(md)
  expect(holder.querySelector('[data-level="1"]')).toBeNull()
  expect(rawBtn?.getAttribute('aria-pressed')).toBe('true')

  await act(async () => previewBtn?.click())
  expect(holder.querySelector('[data-level="1"]')?.textContent).toBe('Title မြန်မာ')

  // Attachment without originOf uses path returned by read() for Show in Finder.
  const revealBtn = [...holder.querySelectorAll('button')].find((b) => b.textContent?.includes('Show in Finder'))
  expect(revealBtn).toBeTruthy()
  expect(revealBtn?.getAttribute('title')).toBe('~ › vecdo › attachments › m1')
  await act(async () => revealBtn?.click())
  expect(revealSpy).toHaveBeenCalledWith(diskPath)

  // Explicit originOf takes precedence over attachment storage path.
  revealSpy.mockClear()
  const originalReveal = vi.fn()
  const txt = '2026-12-14 ERROR sample line\n'
  act(() => {
    root.render(
      createElement(Viewer, {
        inline: true,
        files: [{ id: 't1', name: 'pasted-log.txt', mediaType: 'text/plain', size: txt.length }],
        start: 0,
        read: async () => ({
          mediaType: 'text/plain',
          data: utf8Base64(txt),
          path: '/Users/me/vecdo/attachments/t1/pasted-log.txt',
        }),
        originOf: () => ({ where: 'repo › logs', label: 'Show in Finder', reveal: originalReveal }),
        onClose: () => {},
      }),
    )
  })
  await flush()
  expect([...holder.querySelectorAll('button')].some((b) => b.textContent === 'Raw')).toBe(false)
  expect(holder.querySelector('pre')?.textContent).toBe(txt)
  const revealOrig = [...holder.querySelectorAll('button')].find((b) => b.textContent?.includes('Show in Finder'))
  await act(async () => revealOrig?.click())
  expect(originalReveal).toHaveBeenCalledTimes(1)
  expect(revealSpy).not.toHaveBeenCalled()
})

test('Markdown ArtifactView supports Preview and Raw toggle', async () => {
  const md = '# Plan\n\n- item 1\n'
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))

  const state = {
    client: {
      request: async (method: string) => (method === 'artifact.read' ? { kind: 'markdown', text: md } : null),
    },
  } as unknown as EngineState

  act(() => {
    root.render(
      createElement(ArtifactView, {
        state,
        projectId: 'p1',
        name: 'plan',
        title: 'Plan',
        kind: 'markdown',
      }),
    )
  })
  await flush()

  expect(holder.querySelector('[data-level="1"]')?.textContent).toBe('Plan')
  const rawBtn = [...holder.querySelectorAll('button')].find((b) => b.textContent === 'Raw')
  await act(async () => rawBtn?.click())
  expect(holder.querySelector('pre')?.textContent).toBe(md)
  expect(holder.querySelector('[data-level="1"]')).toBeNull()
})
