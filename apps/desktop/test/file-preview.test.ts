// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test } from 'vitest'
import { Browsed } from '../src/renderer/panel/browsed.ts'
import type { FileTab } from '../src/renderer/panel/pages.ts'
import { PANEL_START } from '../src/renderer/panel/tools.ts'
import type { EngineState } from '../src/renderer/state/engine-state.ts'

let FilePreview: typeof import('../src/renderer/panel/FilePreview.tsx').FilePreview
let ToolPanel: typeof import('../src/renderer/panel/ToolPanel.tsx').ToolPanel
let Viewer: typeof import('../src/renderer/parts/Viewer.tsx').Viewer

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
  ;(window as unknown as { vecdo: unknown }).vecdo = { platform: 'darwin', home: '/Users/me' }
  ;({ FilePreview } = await import('../src/renderer/panel/FilePreview.tsx'))
  ;({ ToolPanel } = await import('../src/renderer/panel/ToolPanel.tsx'))
  ;({ Viewer } = await import('../src/renderer/parts/Viewer.tsx'))
})

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  localStorage.clear()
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
  const stage = region?.children[1] as HTMLElement | undefined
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
  const modalStage = dialog?.children[1] as HTMLElement | undefined
  await act(async () => modalStage?.click())
  await act(async () => dialog?.click())
  expect(modalClosed).toBe(2)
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
  expect(img?.getAttribute('src')).toBe(`data:image/svg+xml;base64,${btoa(svg)}`)
})
