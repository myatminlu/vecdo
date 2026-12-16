// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import type { MemoryDay } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test } from 'vitest'
import { MemoryEditor } from '../src/renderer/settings/MemoryEditor.tsx'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const mounted: { unmount: () => void }[] = []

afterEach(() => {
  for (const entry of mounted.splice(0)) act(() => entry.unmount())
  document.body.innerHTML = ''
})

async function mountEditor(client: EngineClient) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  mounted.push({ unmount: () => root.unmount() })
  await act(async () => {
    root.render(
      createElement(MemoryEditor, {
        client,
        projectId: '00000000-0000-4000-8000-000000000001',
        projectName: 'Vecdo',
      }),
    )
  })
  return container
}

function button(container: Element, label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)
  if (!found) throw new Error(`No button "${label}" in:\n${container.textContent}`)
  return found
}

async function click(element: HTMLButtonElement) {
  await act(async () => {
    element.click()
  })
}

async function setFieldValue(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  await act(async () => {
    setter?.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function fakeClient() {
  let summary =
    '# What tasks learned about this project\n\n## Pinned\n- Keep DB port 5432\n\n## Key Facts\n- Uses pnpm (app, 2026-12-15)\n'
  const daily = new Map<string, string>([['2026-12-15', '# Memory — 2026-12-15\n- Uses pnpm (app, 2026-12-15)\n']])
  const listDays = (): MemoryDay[] =>
    [...daily.entries()]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([day, text]) => ({
        day,
        entries: text.split('\n').filter((line) => /^\s*[-*]\s+\S/.test(line)).length,
        bytes: new TextEncoder().encode(text).length,
      }))

  const client = {
    async request(method: string, params: Record<string, unknown>) {
      if (method === 'context.read') return [{ name: 'memory.md', text: summary, editable: true }]
      if (method === 'context.memoryDays') return listDays()
      if (method === 'context.readMemoryDay') {
        const day = String(params.day)
        return { day, text: daily.get(day) ?? '' }
      }
      if (method === 'context.write') {
        const name = String(params.name)
        const text = String(params.text)
        if (name === 'memory.md') {
          summary = text
        } else if (name.startsWith('memory/')) {
          const day = name.slice('memory/'.length, -'.md'.length)
          if (text.trim() === '') daily.delete(day)
          else daily.set(day, text)
        }
        return { name, text, editable: true }
      }
      throw new Error(`Unexpected method: ${method}`)
    },
  } as unknown as EngineClient
  return { client, getSummary: () => summary, getDaily: (day: string) => daily.get(day) }
}

test('MemoryEditor supports Summary editing, Pin/Unpin/Remove, and browsing/editing/deleting Daily logs', async () => {
  const api = fakeClient()
  const container = await mountEditor(api.client)

  // Summary tab shows loaded memory.md and allows editing + saving
  expect(container.textContent).toContain('Pinned (1)')
  expect(container.textContent).toContain('Daily logs (1)')
  const summaryBox = container.querySelector('textarea') as HTMLTextAreaElement
  await setFieldValue(summaryBox, `${summaryBox.value}- Edited summary fact\n`)
  await click(button(container, 'Save'))
  expect(api.getSummary()).toContain('- Edited summary fact')

  // Pinned tab: pin a new fact, unpin first, remove second
  await click(button(container, 'Pinned (1)'))
  expect(container.textContent).toContain('Keep DB port 5432')
  const pinInput = container.querySelector('input') as HTMLInputElement
  await setFieldValue(pinInput, 'Never rewrite main history')
  await click(button(container, 'Pin'))
  expect(container.textContent).toContain('Pinned (2)')
  expect(api.getSummary()).toContain('- Never rewrite main history')

  await click(button(container, 'Unpin'))
  expect(container.textContent).toContain('Pinned (1)')
  expect(api.getSummary()).toContain('## Key Facts')
  expect(api.getSummary()).toContain('- Keep DB port 5432')

  await click(button(container, 'Remove'))
  expect(container.textContent).toContain('Pinned (0)')

  // Daily logs tab: view, edit, and delete daily log
  await click(button(container, 'Daily logs (1)'))
  expect(container.textContent).toContain('2026-12-15')
  const dayBox = container.querySelector('textarea') as HTMLTextAreaElement
  expect(dayBox.value).toContain('- Uses pnpm')
  await setFieldValue(dayBox, '# Memory — 2026-12-15\n- Updated daily entry\n')
  await click(button(container, 'Save'))
  expect(api.getDaily('2026-12-15')).toContain('- Updated daily entry')

  await click(button(container, 'Delete'))
  expect(container.textContent).toContain('Daily logs (0)')
  expect(api.getDaily('2026-12-15')).toBeUndefined()
})
