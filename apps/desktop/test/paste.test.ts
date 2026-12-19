// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { draftsOf } from '../src/renderer/composer/attachments.ts'
import { CHIP_LOOK } from '../src/renderer/composer/Composer.tsx'
import { CLIP_TYPE, clipOf } from '../src/renderer/composer/chips.ts'
import { MessageEditor } from '../src/renderer/composer/MessageEditor.tsx'
import {
  LONG_PASTE_CHARS,
  LONG_PASTE_LINES,
  looksLikeLog,
  pastedTextFile,
  pastedTextName,
  shouldAttachPastedText,
} from '../src/renderer/composer/paste.ts'

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ;(window as unknown as { vecdo?: unknown }).vecdo = { platform: 'darwin', home: '/Users/me' }
  document.execCommand ??= () => true
})

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
})

test('shouldAttachPastedText only triggers for very long single-block text or many lines', () => {
  expect(shouldAttachPastedText('short note')).toBe(false)
  expect(shouldAttachPastedText('a'.repeat(LONG_PASTE_CHARS - 1))).toBe(false)
  expect(shouldAttachPastedText('line\n'.repeat(LONG_PASTE_LINES - 2))).toBe(false)
  expect(shouldAttachPastedText('a'.repeat(LONG_PASTE_CHARS))).toBe(true)
  expect(shouldAttachPastedText('line\n'.repeat(LONG_PASTE_LINES - 1))).toBe(true)
  expect(shouldAttachPastedText('line\r\n'.repeat(LONG_PASTE_LINES - 1))).toBe(true)
})

test('looksLikeLog and pastedTextName distinguish logs from prose and avoid filename collisions', () => {
  const stackTrace = 'TypeError: Cannot read properties of undefined\n    at render (App.tsx:10:4)'
  const serverLog = '[2026-12-14 09:50:33] INFO server started\n[2026-12-14 09:51:00] ERROR connection reset'
  const prose = 'ဤသည်မှာ မြန်မာစာပိုဒ် ဖြစ်ပါသည်။\nThis is regular documentation prose.'
  const proseAfterBlankAt = 'First paragraph ends here.\n\n\nat the end of the day we ship cleanly.'
  const blankLines = `${'\n'.repeat(2000)}Just a short note.`

  expect(looksLikeLog(stackTrace)).toBe(true)
  expect(looksLikeLog('\tat com.example.Main.run(Main.java:12)')).toBe(true)
  expect(looksLikeLog(serverLog)).toBe(true)
  expect(looksLikeLog(prose)).toBe(false)
  expect(looksLikeLog(proseAfterBlankAt)).toBe(false)
  expect(looksLikeLog(blankLines)).toBe(false)

  expect(pastedTextName(proseAfterBlankAt, [])).toBe('pasted-text.txt')
  expect(pastedTextName(stackTrace, [])).toBe('pasted-log.txt')
  expect(pastedTextName(stackTrace, ['pasted-log.txt'])).toBe('pasted-log-2.txt')
  expect(pastedTextName(stackTrace, ['PASTED-LOG.TXT', 'pasted-log-2.txt'])).toBe('pasted-log-3.txt')
  expect(pastedTextName(prose, [])).toBe('pasted-text.txt')
  expect(pastedTextName(prose, ['pasted-text.txt'])).toBe('pasted-text-2.txt')
})

test('pastedTextFile builds a UTF-8 text/plain File that draftsOf encodes cleanly', async () => {
  const content = 'မင်္ဂလာပါ\r\nLine 2\rLine 3'
  const file = pastedTextFile(content, [])
  expect(file.name).toBe('pasted-text.txt')
  expect(file.type).toBe('text/plain')
  expect(await file.text()).toBe('မင်္ဂလာပါ\nLine 2\nLine 3')

  const { drafts, problem } = await draftsOf([file], [])
  expect(problem).toBeNull()
  expect(drafts).toHaveLength(1)
  expect(drafts[0]).toMatchObject({ name: 'pasted-text.txt', mediaType: 'text/plain', preview: null })
  const decoded = new TextDecoder().decode(Uint8Array.from(atob(drafts[0]?.data ?? ''), (c) => c.charCodeAt(0)))
  expect(decoded).toBe('မင်္ဂလာပါ\nLine 2\nLine 3')
})

test('MessageEditor intercepts handled plain-text paste and preserves internal CLIP_TYPE chip paste', () => {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))

  const onChange = vi.fn()
  const onParts = vi.fn()
  const onTextPaste = vi.fn((text: string) => shouldAttachPastedText(text))
  const execSpy = vi.fn(() => true)
  const prevExec = document.execCommand
  document.execCommand = execSpy
  unmounts.push(() => {
    document.execCommand = prevExec
  })

  act(() => {
    root.render(
      createElement(MessageEditor, {
        value: '',
        onChange,
        onCaret: () => {},
        placeholder: 'Message',
        className: undefined,
        look: CHIP_LOOK,
        shownOf: () => ({ detail: null, picture: null }),
        onKeyDown: () => {},
        onTextPaste,
        onAdd: () => {},
        onParts,
        onChip: () => {},
      }),
    )
  })

  const box = holder.querySelector<HTMLDivElement>('[data-composer]')
  expect(box).toBeTruthy()

  // Long paste is intercepted by onTextPaste and does not insert inline text.
  const longText = 'line\n'.repeat(LONG_PASTE_LINES)
  act(() => {
    const paste = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown }
    paste.clipboardData = {
      items: [],
      getData: (type: string) => (type === 'text/plain' ? longText : ''),
    }
    box?.dispatchEvent(paste)
  })
  expect(onTextPaste).toHaveBeenCalledWith(longText, null)
  expect(execSpy).not.toHaveBeenCalledWith('insertText', false, longText)

  // Short paste falls through to normal inline text insertion.
  act(() => {
    const paste = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown }
    paste.clipboardData = {
      items: [],
      getData: (type: string) => (type === 'text/plain' ? 'hello' : ''),
    }
    box?.dispatchEvent(paste)
  })
  expect(execSpy).toHaveBeenCalledWith('insertText', false, 'hello')

  // Internal Vecdo CLIP_TYPE takes priority over onTextPaste.
  const chipClip = clipOf(['long '.repeat(1000), { k: 'file', id: 'f-1', name: 'notes.txt' }])
  act(() => {
    const paste = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown }
    paste.clipboardData = {
      items: [],
      getData: (type: string) => (type === CLIP_TYPE ? chipClip : 'long '.repeat(1000)),
    }
    box?.dispatchEvent(paste)
  })
  expect(onParts).toHaveBeenCalledTimes(1)
})
