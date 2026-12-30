// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import { type Account, MESSAGE_FILES, type Project, type SharedFolder } from '@vecdo/protocol'
import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import chipStyles from '../src/renderer/composer/Chip.module.css'
import { Composer } from '../src/renderer/composer/Composer.tsx'
import { chipsIn, keepFolder, nameOf, outgoing, partsOf, textOf } from '../src/renderer/composer/chips.ts'
import { readDraft, saveDraft, useDraft } from '../src/renderer/composer/drafts.ts'
import { LONG_PASTE_CHARS } from '../src/renderer/composer/paste.ts'
import { type PendingTask, StartingTaskView } from '../src/renderer/task/StartingTaskView.tsx'
import { edit } from './editing.ts'

// Files that are too large, or one too many, in the box of a message and in the message that was sent, as the owner asked
// on 2026-12-28: the usual chips and cards, no error, and what they say of a file that stays where it is.

const GB = 1024 ** 3
const FILM = '/Users/me/Movies/match.mov'

/** The app around the window: where each file is, and what it shows in Finder. It is there before the screens are. */
const app = vi.hoisted(() => {
  const app = { places: new Map<File, string>(), revealed: [] as string[] }
  ;(window as unknown as { vecdo: unknown }).vecdo = {
    ...{ platform: 'darwin', home: '/Users/me' },
    pathOf: (file: File) => app.places.get(file) ?? '',
    reveal: async (path: string) => void app.revealed.push(path),
  }
  return app
})

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
let done: (() => Promise<void>) | null = null

beforeEach(() => {
  flags.IS_REACT_ACT_ENVIRONMENT = true
  Object.defineProperty(document, 'execCommand', { configurable: true, value: edit })
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
})
afterEach(async () => {
  await done?.()
  done = null
  flags.IS_REACT_ACT_ENVIRONMENT = undefined
  document.body.replaceChildren()
})

const film: SharedFolder = {
  ...{ path: FILM, name: 'match.mov', file: true, files: 1, bytes: 1.25 * GB, more: false, entries: [] },
}

async function draw(element: Parameters<ReturnType<typeof createRoot>['render']>[0]) {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  await act(async () => root.render(element))
  done = () => act(async () => root.unmount())
  return holder
}
const click = (element: Element | null | undefined) =>
  act(async () => void element?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
const rows = () => [...document.querySelectorAll('[role="menu"] button')].map((row) => row.textContent)

type Describe = (path: string) => Promise<SharedFolder>

/** The composer of a screen, which keeps its words and what went wrong. */
function Screen({ describe, now }: { describe: Describe; now: { text: string; problem: string | null } }) {
  const [text, setText] = useState('')
  now.text = text
  return createElement(Composer, {
    ...{ text, onText: setText, placeholder: 'Message', account: null, model: null, left: null, onSend() {} },
    chips: {
      describe,
      readSent: async () => null as never,
      onProblem: (problem: string | null) => {
        now.problem = problem
      },
    },
  })
}

/** The same box for one chat after the other, as the screen of the tasks has it. `null`: another page. */
function Chats({ screen }: { screen: { show: (chat: string | null) => void } }) {
  const [chat, setChat] = useState<string | null>('chat:a')
  screen.show = setChat
  return chat && createElement(ChatBox, { chat })
}
function ChatBox({ chat }: { chat: string }) {
  const [text, onText] = useDraft(chat)
  return createElement(Composer, {
    ...{ text, onText, draftKey: chat, placeholder: 'Message', account: null, model: null, left: null, onSend() {} },
    chips: { describe: async () => film, readSent: async () => null as never, onProblem() {} },
  })
}

/** The box of a message, and what is pasted into it. */
async function composer(describe: Describe) {
  const now = { text: '', problem: null as string | null }
  const box = boxIn(await draw(createElement(Screen, { describe, now })))
  /** ⌘V with these files, or these words, on the clipboard. */
  const press = (files: File[], words = '') => pasteInto(box, files, words)
  /** Until all of it is in the box. */
  const after = (work: () => void) =>
    act(async () => {
      work()
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
  const paste = (files: File[], words = '') => after(() => press(files, words))
  return { now, box, press, after, paste }
}

const boxIn = (holder: HTMLElement) => holder.querySelector('[data-composer]') as HTMLElement

function pasteInto(box: HTMLElement, files: File[], words = '') {
  box.focus()
  const event = new Event('paste', { bubbles: true, cancelable: true })
  const items = files.map((file) => ({
    kind: 'file',
    getAsFile: () => file,
    webkitGetAsEntry: () => ({ isDirectory: false }),
  }))
  const data = { getData: (type: string) => (type === 'text/plain' ? words : ''), items }
  Object.defineProperty(event, 'clipboardData', { value: data })
  box.dispatchEvent(event)
}

test('a file too large for a message is a chip like any other, which says that it is read where it is', async () => {
  const huge = new File(['x'], 'match.mov')
  Object.defineProperty(huge, 'size', { value: 1.25 * GB })
  app.places.set(huge, FILM)
  const describe = vi.fn(async () => film)
  const { now, box, paste } = await composer(describe)
  await paste([huge])

  expect([now.problem, describe.mock.calls]).toEqual([null, [[FILM]]])
  expect(chipsIn(now.text)).toEqual([{ k: 'folder', path: FILM, file: true }])
  const chip = box.querySelector('[data-chip]') as HTMLElement
  // Its name and not its path, with the icon of a file, whose small arrow says that it stays there.
  expect(box.textContent?.trim()).toBe('match.mov')
  expect(chip.classList.contains(chipStyles.chipPlace ?? '')).toBe(true)
  expect(chip.title).toBe(`${FILM}\n1.3 GB · read where it is`)

  // Vecdo has nothing of it to preview, and shows where it is.
  await click(chip)
  expect(document.querySelector('[role="menu"]')?.textContent).toContain(
    '~/Movies/match.mov · 1.3 GB · read where it is',
  )
  expect(rows()).toEqual(['Show in Finder', 'Copy', 'Remove'])
  await click(document.querySelector('[role="menu"] button'))
  expect(app.revealed).toEqual([FILM])
})

test('one that no agent may have is no chip, and the box says why', async () => {
  const file = new File(['x'], 'match.mov')
  Object.defineProperty(file, 'size', { value: 1.25 * GB })
  app.places.set(file, FILM)
  const { now, paste } = await composer(async () => {
    throw new Error('match.mov is a file of Vecdo itself')
  })
  await paste([file])
  expect([now.text, now.problem]).toEqual(['', 'match.mov is a file of Vecdo itself'])
})

test('files that come within a moment count together, so that the message never has more than it can send', async () => {
  const photo = (name: string) => {
    const file = new File(['x'], name)
    app.places.set(file, `/Users/me/Photos/${name}`)
    return file
  }
  const { now, press, after } = await composer(async (path) => ({ ...film, path, name: path.slice(17), bytes: 1 }))
  // The second comes while the first is still read.
  const [first, second] = ['a', 'b'].map((of) => Array.from({ length: 15 }, (_, at) => photo(`${of}${at}.heic`)))
  await after(() => {
    press(first ?? [])
    press(second ?? [])
  })
  const kinds = chipsIn(now.text).map(({ k }) => k)
  expect([kinds.filter((k) => k === 'file').length, kinds.filter((k) => k === 'folder').length]).toEqual([
    MESSAGE_FILES,
    30 - MESSAGE_FILES,
  ])
  expect(now.problem).toBeNull()
})

/** A file that is read when the test says so. */
function slow(name: string) {
  const file = new File(['x'], name)
  let read = () => {}
  const bytes = new Promise<ArrayBuffer>((resolve) => {
    read = () => resolve(new ArrayBuffer(1))
  })
  Object.defineProperty(file, 'arrayBuffer', { value: () => bytes })
  return { file, read: () => act(async () => read()) }
}

test('what the user writes while a file is read stays, also where the file was to go', async () => {
  const { now, box, press, paste } = await composer(async () => film)
  const shown = () => partsOf(now.text).map((part) => (typeof part === 'string' ? part : `[${nameOf(part)}]`))
  const select = (word: string) => {
    const node = [...box.childNodes].find((child) => child.textContent?.includes(word)) as Text
    const from = node.data.indexOf(word)
    getSelection()?.setBaseAndExtent(node, from, node, from + word.length)
  }
  await paste([], 'one two three')
  const files = ['a', 'b', 'c'].map(slow)
  const add = (at: number) => act(async () => press([files[at]?.file as File]))

  // Over a word that is still selected they write another one.
  select('two')
  await add(0)
  await paste([], 'zwei')
  await files[0]?.read()
  expect(shown().join('')).toBe('one zwei [a] three')

  // Two at the same place, and words before it: the second takes nothing of the first.
  select('three')
  await add(1)
  await add(2)
  select('one')
  await paste([], 'eins')
  await files[2]?.read()
  await files[1]?.read()
  expect(shown().join('')).toBe('eins zwei [a] [b] [c] ')
})

test('a file goes into the message that it was added to, also when the box shows another chat or is gone by then', async () => {
  saveDraft('chat:a', 'Look at')
  const screen = { show: (_: string | null) => {} }
  const holder = await draw(createElement(Chats, { screen }))
  const has = (chat: string) => [readDraft(chat).startsWith('Look at '), chipsIn(readDraft(chat)).map(nameOf)]

  const first = slow('a.heic')
  await act(async () => pasteInto(boxIn(holder), [first.file]))
  await act(async () => screen.show('chat:b'))
  await first.read()
  expect([has('chat:a'), readDraft('chat:b')]).toEqual([[true, ['a.heic']], ''])
  await act(async () => screen.show('chat:a'))
  expect(boxIn(holder).textContent).toContain('a.heic')

  // The user has gone to another page.
  const second = slow('b.heic')
  await act(async () => pasteInto(boxIn(holder), [second.file]))
  await act(async () => screen.show(null))
  await second.read()
  expect(has('chat:a')).toEqual([true, ['a.heic', 'b.heic']])
  saveDraft('chat:a', '')
})

test('a long text that is pasted becomes a file while there is room for one, and else it stays words', async () => {
  const words = 'a line\n'.repeat(LONG_PASTE_CHARS / 7 + 1)
  const { now, paste } = await composer(async () => film)
  for (let count = 0; count < MESSAGE_FILES; count++) await paste([], words)
  expect(chipsIn(now.text).map(({ k }) => k)).toEqual(Array(MESSAGE_FILES).fill('file'))
  expect(now.text).not.toContain('a line')
  // A text has no place on the disk that could be named, and nothing that the user pastes is lost.
  await paste([], words)
  expect(chipsIn(now.text)).toHaveLength(MESSAGE_FILES)
  expect(now.text).toContain(words.trim())
  expect(now.problem).toBeNull()
})

test('in the message that was sent it is a chip in the words, and a card where it came without words', async () => {
  keepFolder(film)
  const pendingOf = (text: string) =>
    ({
      ...{ workspaceId: 'w', chatId: 'c', turnId: 't', projectId: 'p', title: 'x', fromDraftId: null },
      ...{ storageKey: 'new', rawText: text, outgoing: outgoing(text), place: { kind: 'from' }, repositories: [] },
      ...{ choice: { account, model: 'gpt', effort: null }, createdAt: Date.now(), stage: 'creating' },
      ...{ error: null, createdChatId: null },
    }) as unknown as PendingTask
  const account = { id: 'a', family: 'codex', label: 'Codex' } as Account
  const chat = (text: string) =>
    draw(
      createElement(StartingTaskView, {
        ...{ client: { request: async () => ({}) } as unknown as EngineClient, pending: pendingOf(text) },
        project: { id: 'p', name: 'Films', path: '/Users/me/films', git: false, computer: false } as Project,
        ...{ allAccounts: [account], tabBar: null, onRetry() {}, onEdit() {}, onOpenCreated() {}, onDismiss() {} },
      }),
    )
  const place = { k: 'folder' as const, path: FILM, file: true as const }

  const spoken = await chat(textOf(['Cut ', place, ' to a minute']))
  const chip = spoken.querySelector('[data-words] [data-chip]') as HTMLElement
  expect(spoken.querySelector('[data-words]')?.textContent).toBe('Cut match.mov to a minute')
  expect(chip.classList.contains(chipStyles.chipPlace ?? '')).toBe(true)
  expect(chip.title).toBe(`${FILM}\n1.3 GB · read where it is`)
  // Copied from the chat, it is the same chip in another message.
  expect(JSON.parse(chip.dataset.chip ?? '')).toEqual(place)
  await done?.()

  const alone = await chat(textOf([place]))
  expect(alone.querySelector('[data-words]')?.textContent).toBe('Look at the attached files.')
  const card = alone.querySelector('section[aria-label="match.mov"]')
  expect(card?.textContent).toBe('match.mov1.3 GB · ~/Movies')
  expect(card?.querySelector('button')).toBeNull()
})
