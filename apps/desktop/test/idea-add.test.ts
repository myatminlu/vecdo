// @vitest-environment jsdom
import { type AttachmentUpload, type Idea, type Params, type Project, RequestError, type Result } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import type { Attachments } from '../../engine/src/attachments.ts'
import type { IdeaAddition } from '../../engine/src/idea-additions.ts'
import { Ideas } from '../../engine/src/ideas.ts'
import type { Store } from '../../engine/src/store.ts'
import { changeDraft, flushDrafts, keepTyped, readDraft, readIdea } from '../src/renderer/composer/drafts.ts'
import { selectEnd } from '../src/renderer/composer/editor.ts'
import { AddedNote } from '../src/renderer/ideas/AddedNote.tsx'
import { IdeaBox } from '../src/renderer/ideas/IdeaBox.tsx'
import { IdeasPage } from '../src/renderer/ideas/IdeasPage.tsx'
import type { AddedTo, Kept } from '../src/renderer/ideas/keeping.ts'
import { ideaName, NEW_IDEA } from '../src/renderer/ideas/plan.ts'
import { engineOf, fillPage, openWindow, settle, taskOf } from './chat-window.ts'
import { edit, keysLikeChromium, pasteInto } from './editing.ts'

// The box for a new idea adds to the end of an older one too, as the owner asked on 2026-12-29: found and chosen with
// the keys alone, said afterwards with Undo, and without a word lost on the way. What becomes of the ideas here decides
// what decides it in the engine.

beforeAll(async () => {
  fillPage()
  keysLikeChromium()
  Object.defineProperty(document, 'execCommand', { configurable: true, value: edit })
  await import('../src/renderer/shell/Shell.tsx')
}, 60_000)
const ends: (() => void)[] = []
/** Everything goes from the screen, like when the app ends. */
const away = () => {
  for (const end of ends.splice(0)) end()
  document.body.innerHTML = ''
}
const rootIn = (holder: HTMLElement): Root => {
  document.body.append(holder)
  const root = createRoot(holder)
  ends.push(() => act(() => root.unmount()))
  return root
}
beforeEach(() => {
  changeDraft(NEW_IDEA, { text: '' })
})
afterEach(() => {
  away()
  flushDrafts()
  localStorage.clear()
  vi.useRealTimers()
})

const shop = { id: 'p1', name: 'Teashop ဆိုင်', usedAt: 1, computer: false } as unknown as Project
type Method = 'idea.save' | 'idea.append' | 'idea.undoAppend' | 'idea.use' | 'idea.list' | 'attachment.read'

/** The ideas by the rules of the engine, kept in memory alone, and what a window asks of it. */
function engine(...words: string[]) {
  const all = new Map<string, { idea: Idea; additions: IdeaAddition[] }>()
  const store = {
    findIdea: (id: string) => structuredClone(all.get(id)?.idea),
    additionsTo: (id: string) => structuredClone(all.get(id)?.additions ?? []),
    saveIdea: (idea: Idea, additions = all.get(idea.id)?.additions ?? []) => {
      all.set(idea.id, structuredClone({ idea, additions }))
      return idea
    },
    removeIdea: (id: string) => void all.delete(id),
    listIdeas: () => [...all.values()].map(({ idea }) => idea).toSorted((a, b) => b.createdAt - a.createdAt),
  }
  /** The files on the disk, by their ids. */
  const disk = new Map<string, AttachmentUpload>()
  const attachments = {
    keep: (uploads: AttachmentUpload[]) =>
      uploads.map((upload) => {
        disk.set(upload.id, upload)
        const { data, ...file } = upload
        return { ...file, size: atob(data).length, path: '' }
      }),
    forget: (ids: string[]) => {
      for (const id of ids) disk.delete(id)
    },
  }
  let clock = Date.now() - 100_000
  const ideas = new Ideas({
    ...{ store: store as unknown as Store, attachments: attachments as unknown as Attachments, now: () => ++clock },
    look: () => (path) => ({ path, name: path, files: 1, bytes: 1, more: false, entries: [] }),
  })
  const save = (id: string, text: string, more: Partial<Params<'idea.save'>> = {}) =>
    ideas.save({ id, text, chips: [], attachments: [], folders: [], projectId: null, ...more })
  for (const [index, text] of words.entries()) save(`i${index + 1}`, text)
  const asked: { method: Method; params: Record<string, unknown> }[] = []
  /**
   * `fails`: it does not get there. `loses`: it does, but its answer does not come back. `breaks`: it is done, but not to
   * the end, like when a file cannot be removed. `until`: it takes as long. `answers`: only its answer does. `next`: what
   * another window does right after.
   */
  const line = {
    is: 'works' as 'works' | 'fails' | 'loses' | 'breaks',
    until: Promise.resolve(),
    answers: Promise.resolve(),
    next: () => {},
  }
  const request = async <M extends Method>(method: M, params: never) => {
    asked.push({ method, params })
    await line.until
    if (line.is === 'fails') throw new Error('The engine does not answer')
    const done =
      method === 'idea.save'
        ? ideas.save(params)
        : method === 'idea.append'
          ? ideas.append(params)
          : method === 'idea.use'
            ? ideas.use(params)
            : method === 'idea.list'
              ? store.listIdeas()
              : method === 'attachment.read'
                ? (disk.get((params as { id: string }).id) ?? expect.fail('There is no such file'))
                : ideas.undoAppend(params)
    line.next()
    if (line.is === 'loses') throw new Error('The connection to the engine was closed')
    if (line.is === 'breaks') throw new RequestError('internal', 'EBUSY: the file is in use')
    const answer = structuredClone(done) as Result<M>
    await line.answers
    return answer
  }
  const textOf = (id: string) => store.findIdea(id)?.text
  /** Another window adds this to an idea. */
  const adds = (ideaId: string, text: string) =>
    ideas.append({ id: crypto.randomUUID(), ideaId, text, chips: [], attachments: [], folders: [] })
  /** What all ideas say, the oldest first. */
  const texts = () =>
    store
      .listIdeas()
      .map(({ text }) => text.trim())
      .toReversed()
  return { client: { request } as never, request, ideas, store, disk, asked, line, save, adds, textOf, texts }
}
type PlayedEngine = ReturnType<typeof engine>

/** Draws the box over that engine as the window does, and what a user does in it. */
function open({ client, store }: PlayedEngine, more: Partial<Parameters<typeof IdeaBox>[0]> = {}) {
  const root = rootIn(document.createElement('div'))
  const kept: Kept[] = []
  const did: string[] = []
  const draw = (props: Partial<Parameters<typeof IdeaBox>[0]> = {}) =>
    act(() =>
      root.render(
        createElement(IdeaBox, {
          ...{ client, projects: [shop], ideas: store.listIdeas(), idea: null, project: shop.id },
          onKept: (one) => void kept.push(one),
          onUndone: () => void did.push('undone'),
          onClose: () => void did.push('closed'),
          ...more,
          ...props,
        }),
      ),
    )
  draw()
  return { ...hands, kept, did, draw }
}

const button = (name: string) =>
  [...document.querySelectorAll('button')].find(
    (one) => one.textContent?.trim() === name || one.getAttribute('aria-label') === name,
  )
const box = () => document.querySelector('[data-composer]') as HTMLElement
/** Where the keys go, and what they do there. */
const key = (name: string, more: KeyboardEventInit = {}) =>
  act(async () => {
    const at = document.activeElement ?? document.body
    at.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...more }))
  })
const hands = {
  key,
  find: () => key('f', { metaKey: true }),
  click: (name: string) => act(async () => (button(name) ?? expect.fail(`There is no "${name}"`)).click()),
  write: (words: string) =>
    act(async () => {
      box().append(words)
      selectEnd(box())
      box().dispatchEvent(new Event('input', { bubbles: true }))
    }),
  /** Selects all of it, and types over it. */
  writeOver: (words: string) =>
    act(async () => {
      box().textContent = words
      selectEnd(box())
      box().dispatchEvent(new Event('input', { bubbles: true }))
    }),
  paste: (name: string) =>
    act(async () => {
      pasteInto(box(), [new File(['png'], name, { type: 'image/png' })])
      await new Promise((resolve) => setTimeout(resolve, 20))
    }),
  /** One that takes a while to read: until it is there, or cannot be read. */
  pasteSlowly: async (name: string) => {
    const file = new File(['png'], name, { type: 'image/png' })
    const { promise, resolve, reject } = Promise.withResolvers<ArrayBuffer>()
    Object.defineProperty(file, 'arrayBuffer', { value: () => promise })
    await act(async () => pasteInto(box(), [file]))
    const after = (what: () => void) =>
      act(async () => {
        what()
        await new Promise((done) => setTimeout(done, 20))
      })
    return {
      comes: () => after(() => resolve(new TextEncoder().encode('png').buffer)),
      fails: () => after(() => reject(new Error('It is gone'))),
    }
  },
  /** Types into the search of the menu. */
  search: (words: string) =>
    act(async () => {
      const field = document.activeElement as HTMLInputElement
      expect(field.placeholder).toBe('Search ideas')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, words)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    }),
  rows: () => [...document.querySelectorAll('[role="menuitem"]')].map((row) => row.textContent?.trim()),
  title: () => document.querySelector('h2')?.textContent,
  says: () => document.querySelector('h2 + span')?.textContent,
  problem: () => document.querySelector('[role="alert"]')?.textContent ?? null,
}

test('a new idea takes no key more than before', async () => {
  const played = engine('Bigger cards')
  const { write, key, kept, did, title } = open(played)
  expect([title(), document.activeElement]).toEqual(['New idea', box()])
  await write('A timeline')
  await key('Enter')
  expect(did).toEqual(['closed'])
  expect(kept).toMatchObject([{ added: null, beside: false }])
  expect(played.asked).toEqual([
    { method: 'idea.save', params: expect.objectContaining({ text: 'A timeline', projectId: 'p1', since: 0 }) },
  ])
  expect(played.store.listIdeas()).toHaveLength(2)
})

test('⌘F finds an older one by its words, Return chooses it, and Return adds to its end', async () => {
  const played = engine('Bigger cards\nand a shadow under each', 'Smaller buttons', 'A shadow of a doubt')
  const { find, search, rows, key, title, write, kept, did, says } = open(played)
  await find()
  // Held down a little longer, it is still open.
  await key('f', { metaKey: true, repeat: true })
  // The last changed first, and nothing is lit until something is searched: Return alone chooses nothing.
  expect(rows()?.map((row) => row?.split(/ and |·/)[0])).toEqual([
    expect.stringContaining('A shadow of a doubt'),
    expect.stringContaining('Smaller buttons'),
    expect.stringContaining('Bigger cards'),
  ])
  await key('Enter')
  expect(title()).toBe('New idea')
  // Each of the words anywhere in it, also in other lines and in another order.
  await search('shadow  CARDS')
  expect(rows()).toHaveLength(1)
  await key('Enter')
  // Held down a little longer, it does not close the box as well.
  await key('Enter', { repeat: true })
  expect(did).toEqual([])
  expect(document.querySelector('[role="menu"]')).toBeNull()
  expect(title()).toBe('Add to “Bigger cards”')
  expect(says()).toBe('Added when you close it')
  expect(document.querySelector('[aria-label="What this idea says now"]')?.textContent).toContain('a shadow under each')
  expect(document.activeElement).toBe(box())
  await write('Round at the corners')
  await key('Enter')
  expect(did).toEqual(['closed'])
  expect(played.textOf('i1')).toBe('Bigger cards\nand a shadow under each\n\nRound at the corners')
  expect(kept[0]?.added).toMatchObject({ idea: { id: 'i1' }, text: 'Round at the corners' })
  expect(played.store.listIdeas()).toHaveLength(3)
  expect(readDraft(NEW_IDEA)).toBe('')
})

test('files that are added keep their places, and those that the idea has stay', async () => {
  const played = engine()
  const data = btoa('one')
  played.save('i1', 'See notes.txt', {
    attachments: [{ id: 'a1', name: 'notes.txt', mediaType: 'text/plain', data }],
    chips: [{ at: 4, length: 9, attachment: 'a1' }],
  })
  const { find, search, key, write, did } = open(played)
  await write('Also ')
  await act(async () => {
    pasteInto(box(), [new File(['two'], 'more.txt', { type: 'text/plain' })])
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
  // What was written before the older one was chosen goes there too.
  await find()
  await search('notes')
  await key('Enter')
  // Return held down a little longer is still the one that chose, and adds nothing yet.
  await key('Enter', { repeat: true })
  expect([did, played.texts()]).toEqual([[], ['See notes.txt']])
  await key('Escape')
  const idea = played.store.findIdea('i1') as Idea
  expect(idea.text).toBe('See notes.txt\n\nAlso more.txt')
  expect(idea.chips.map(({ at, length }) => idea.text.slice(at, at + length))).toEqual(['notes.txt', 'more.txt'])
  expect(idea.attachments.map(({ name, size }) => [name, size])).toEqual([
    ['notes.txt', 3],
    ['more.txt', 3],
  ])
})

test('a search finds Burmese words however they were typed, and the ideas of a project by its name', async () => {
  // "ခွင့်", with the dot below before the asat and behind it.
  const played = engine('ခွင\u1037\u103Aပြုချက် ကတ်ကို ကြီးပေးပါ', 'Something else')
  played.save('i3', 'Milk tea', { projectId: 'p1' })
  const { find, search, rows, key } = open(played)
  await find()
  await search('ကြီး ခွင\u103A\u1037')
  expect(rows()).toEqual([expect.stringContaining('ပြုချက်')])
  // Return that only ends a word of the keyboard chooses nothing.
  await key('Enter', { isComposing: true })
  await key('Enter', { keyCode: 229 })
  expect(rows()).toHaveLength(1)
  await search('teashop')
  expect(rows()).toEqual([expect.stringContaining('Milk tea')])
  await search('nothing like it')
  expect(rows()).toEqual([])
})

test('another one can be chosen, and a new one again, without a word less', async () => {
  const played = engine('Bigger cards', 'Smaller buttons')
  const { find, search, rows, click, key, title, write } = open(played)
  await write('Blue')
  await find()
  expect(rows()).toHaveLength(2)
  await search('cards')
  await key('Enter')
  await click('Add to “Bigger cards”')
  await search('buttons')
  await key('Enter')
  expect(title()).toBe('Add to “Smaller buttons”')
  await find()
  expect(rows()[0]).toBe('New idea')
  // The same keys close it again, and the words have the cursor.
  await find()
  expect([rows(), document.activeElement]).toEqual([[], box()])
  await find()
  await click('New idea')
  expect([title(), box().textContent]).toEqual(['New idea', 'Blue'])
  await key('Enter')
  expect(played.asked.map(({ method }) => method)).toEqual(['idea.save'])
  expect([played.textOf('i1'), played.textOf('i2')]).toEqual(['Bigger cards', 'Smaller buttons'])
})

const toCards = async ({ find, search, key }: typeof hands) => {
  await find()
  await search('cards')
  await key('Enter')
}

test('Escape adds what is written, Discard does not, and nothing is added without words', async () => {
  const played = engine('Bigger cards')
  const first = open(played)
  await toCards(first)
  await first.write('One')
  await first.key('Escape')
  expect(played.textOf('i1')).toBe('Bigger cards\n\nOne')
  away()
  const second = open(played)
  await toCards(second)
  await second.write('Two')
  await second.click('Discard')
  away()
  const third = open(played)
  await toCards(third)
  await third.key('Escape')
  expect([second.did, third.did]).toEqual([['closed'], ['closed']])
  expect(played.asked).toHaveLength(1)
  expect(played.textOf('i1')).toBe('Bigger cards\n\nOne')
})

test('the words and the one that they go to are there again after the app ended, and an empty box is for a new one', async () => {
  const played = engine('Bigger cards')
  const first = open(played)
  await toCards(first)
  await first.write('Not kept yet')
  away()
  const again = open(played)
  expect([again.title(), box().textContent]).toEqual(['Add to “Bigger cards”', 'Not kept yet'])
  // In a window that does not know the ideas yet, too.
  again.draw({ ideas: null })
  expect(again.title()).toBe('Add to an older idea')
  again.draw()
  await again.click('Discard')
  away()
  const empty = open(played)
  await toCards(empty)
  away()
  expect(open(played).title()).toBe('New idea')
  expect(played.asked).toEqual([])
})

test('when the older one was deleted meanwhile, the words are a new idea, and the box says so', async () => {
  const played = engine('Bigger cards', 'Smaller buttons')
  const { write, title, says, draw, key, find, search } = open(played)
  await write('Round')
  await toCards(hands)
  played.ideas.remove('i1')
  // A window that did not hear of it yet is told by the engine.
  await key('Enter')
  expect(hands.problem()).toBe('This idea is not there any more. Choose another one, or keep this as a new one.')
  draw()
  expect([title(), says()]).toEqual(['New idea', 'That idea was deleted, so this is a new one'])
  await find()
  await search('buttons')
  await key('Enter')
  expect(title()).toBe('Add to “Smaller buttons”')
  played.ideas.remove('i2')
  draw()
  await key('Enter')
  expect(played.store.listIdeas()).toMatchObject([{ text: 'Round' }])
})

test('what does not get there stays in the box for the same one, and is added once however often it is sent', async () => {
  const played = engine('Bigger cards')
  const { write, key, did, title, problem } = open(played)
  await toCards(hands)
  await write('Round')
  played.line.is = 'fails'
  await key('Enter')
  expect([did, title(), box().textContent]).toEqual([[], 'Add to “Bigger cards”', 'Round'])
  expect(problem()).toBe('The engine does not answer')
  played.line.is = 'loses'
  await key('Enter')
  expect(played.textOf('i1')).toBe('Bigger cards\n\nRound')
  // More was written before it is sent again: that takes the place of the first.
  await write(' and blue')
  played.line.is = 'works'
  await key('Enter')
  expect(did).toEqual(['closed'])
  expect(played.textOf('i1')).toBe('Bigger cards\n\nRound and blue')
})

test('what is written while it is on its way is kept with it, and nothing twice', async () => {
  const becomes = {
    ...{ new: ['Bigger cards', 'Round and blue'], older: ['Bigger cards\n\nRound and blue'] },
    changed: ['Bigger cards Round and blue'],
  }
  for (const [which, says] of Object.entries(becomes)) {
    const played = engine('Bigger cards')
    const idea = which === 'changed' ? (played.store.findIdea('i1') as Idea) : null
    const { write, key, did, kept } = open(played, { idea, first: idea?.text ?? '' })
    if (which === 'older') await toCards(hands)
    await write(' Round')
    const { promise, resolve } = Promise.withResolvers<void>()
    played.line.until = promise
    await key('Enter')
    expect(hands.says(), which).toMatch(/Keeping it…$/)
    await write(' and blue')
    await act(async () => resolve())
    expect(played.texts(), which).toEqual(says)
    expect([did, kept.length, kept[0]?.beside], which).toEqual([['closed'], 1, false])
    expect(kept[0]?.added?.text.trim(), which).toBe(which === 'older' ? 'Round and blue' : undefined)
    expect(readDraft(idea ? 'idea:i1' : NEW_IDEA), which).toBe('')
    away()
  }
})

test('what another window adds while words are on their way stays, however often these are sent', async () => {
  /** Return, with more words before the answer is there. */
  const keep = async (played: PlayedEngine, words: string, more: string) => {
    await hands.write(words)
    const { promise, resolve } = Promise.withResolvers<void>()
    played.line.until = promise
    await hands.key('Enter')
    await hands.write(more)
    await act(async () => resolve())
  }
  const change = (played: PlayedEngine) => {
    const idea = played.store.findIdea('i1') as Idea
    return open(played, { idea, first: idea.text })
  }
  // Added after the first request: the second one knows what the first one made of the idea.
  for (const which of ['new', 'changed']) {
    const played = engine('Bigger cards')
    const { kept } = which === 'new' ? open(played) : change(played)
    played.line.next = () => {
      played.line.next = () => {}
      played.adds(which === 'new' ? (played.store.listIdeas()[0]?.id as string) : 'i1', 'Yellow')
    }
    await keep(played, ' Round', ' and blue')
    expect(played.texts(), which).toEqual(
      which === 'new' ? ['Bigger cards', 'Round and blue\n\nYellow'] : ['Bigger cards Round and blue\n\nYellow'],
    )
    expect(kept, which).toMatchObject([{ beside: false }])
    away()
  }
  // Added before the first one, which finds it there: what the box does not know it does not write over.
  const played = engine('Bigger cards')
  const { kept } = change(played)
  played.adds('i1', 'Yellow')
  await keep(played, ' Round', ' and blue')
  expect(played.texts()).toEqual(['Bigger cards Round\n\nYellow', 'Bigger cards Round and blue'])
  expect(kept).toMatchObject([{ beside: true }])
})

test('what was kept without an answer is kept once, also when it is sent again after the app ended', async () => {
  for (const which of ['new', 'older']) {
    const played = engine('Bigger cards')
    const first = open(played)
    if (which === 'older') await toCards(hands)
    await first.write('Round')
    played.line.is = 'loses'
    await first.key('Enter')
    expect(hands.problem(), which).toBe('The connection to the engine was closed')
    away()
    // Somebody else adds to it meanwhile, and more is written before it goes there again.
    played.adds(which === 'new' ? (played.store.listIdeas()[0]?.id as string) : 'i1', 'Yellow')
    played.line.is = 'works'
    const again = open(played)
    await again.write(' and blue')
    await again.key('Enter')
    expect(again.did, which).toEqual(['closed'])
    expect(played.texts(), which).toEqual(
      which === 'new' ? ['Bigger cards', 'Round and blue\n\nYellow'] : ['Bigger cards\n\nYellow\n\nRound and blue'],
    )
    away()
    // The next words are others.
    const next = open(played)
    await next.write('A timeline')
    await next.key('Enter')
    expect(played.texts().at(-1), which).toBe('A timeline')
    away()
  }
})

/** The app ends and starts again: what was written is there, but not the bytes of a file, which only a window has. */
const startsAnew = () => {
  away()
  flushDrafts()
  const drafts = localStorage.getItem('vecdo.drafts') ?? ''
  localStorage.setItem('vecdo.drafts', drafts.replaceAll('"k\\":\\"file\\",\\"id\\":\\"', '$&gone-'))
}

test('what may be kept already stays when other words go there later, or the same without their picture', async () => {
  for (const which of ['new', 'older'])
    for (const over of [null, 'Dark mode']) {
      const played = engine('Bigger cards')
      const first = open(played)
      if (which === 'older') await toCards(hands)
      await first.write('Round ')
      await first.paste('cards.png')
      played.line.is = 'loses'
      await first.key('Enter')
      startsAnew()
      played.line.is = 'works'
      const again = open(played)
      expect(box().textContent?.trim(), which).toBe('Round')
      if (over) await again.writeOver(over)
      await again.key('Enter')
      const [now, name] = [over ?? 'Round', `${which}: ${over}`]
      expect(played.texts(), name).toEqual(
        which === 'new' ? ['Bigger cards', 'Round cards.png', now] : [`Bigger cards\n\nRound cards.png\n\n${now}`],
      )
      expect(played.disk.size, name).toBe(1)
      away()
    }
})

test('in the box from which they were sent, the words take the place of what may be kept, whatever they are by then', async () => {
  for (const which of ['new', 'older']) {
    const played = engine('Bigger cards')
    const { write, writeOver, paste, key } = open(played)
    if (which === 'older') await toCards(hands)
    await write('Round ')
    await paste('cards.png')
    played.line.is = 'loses'
    await key('Enter')
    played.line.is = 'works'
    await writeOver('Very round')
    await key('Enter')
    expect(played.texts(), which).toEqual(
      which === 'new' ? ['Bigger cards', 'Very round'] : ['Bigger cards\n\nVery round'],
    )
    expect(played.disk.size, which).toBe(0)
    away()
  }
})

/** Opens an idea that is kept already, as it is by now. */
const change = (played: PlayedEngine, id = 'i1') => {
  const idea = played.store.findIdea(id) as Idea
  return open(played, { idea, first: idea.text })
}

test('a change that was kept without an answer goes on in the same idea, however often it does not get there', async () => {
  const played = engine('Bigger cards')
  const { write, key, click, kept, problem } = change(played)
  // Another project at first, before a word of it is written.
  await click('Any project')
  await click('Teashop ဆိုင်')
  played.line.is = 'loses'
  await key('Enter')
  expect(problem()).toBe('The connection to the engine was closed')
  await write(' and round')
  played.line.is = 'fails'
  await key('Enter')
  await write(' ones')
  await click('Teashop ဆိုင်')
  await click('Any project')
  played.line.is = 'loses'
  await key('Enter')
  expect(played.store.listIdeas()).toMatchObject([{ text: 'Bigger cards', projectId: 'p1' }])
  played.line.is = 'works'
  await key('Enter')
  expect(played.store.listIdeas()).toMatchObject([{ text: 'Bigger cards and round ones', projectId: null }])
  expect(kept).toMatchObject([{ beside: false }])
  away()

  // Also when the app ended meanwhile.
  await change(played).write(', please')
  played.line.is = 'loses'
  await key('Enter')
  startsAnew()
  played.line.is = 'works'
  const again = change(played)
  await again.write('!')
  await again.key('Enter')
  expect(played.texts()).toEqual(['Bigger cards and round ones, please!'])
  expect(again.kept).toMatchObject([{ beside: false }])
})

/** A new idea, or "Bigger cards", in a box of its own. */
const opens = (played: PlayedEngine, which: string) => (which === 'new' ? open(played) : change(played))

/** Nothing gets an answer until this is called. */
const holds = (played: PlayedEngine) => {
  const { promise, resolve } = Promise.withResolvers<void>()
  played.line.until = promise
  return () => act(async () => resolve())
}

test('what was kept of it already goes on as the same idea after the app ended, whichever answer nobody heard', async () => {
  const answers = [
    ...[['works', 'fails'] as const, ['works', 'loses'] as const],
    ...[['loses', 'fails'] as const, ['loses', 'loses'] as const],
  ]
  for (const which of ['new', 'changed'])
    for (const [first, second] of answers) {
      const played = engine('Bigger cards')
      const { write, key, did } = opens(played, which)
      await write(' Round')
      if (first === 'works') {
        // What is written while that is on its way goes right after it.
        const answer = holds(played)
        await key('Enter')
        await write(' and blue')
        let saves = 0
        played.line.next = () => {
          saves++
          if (saves === (second === 'fails' ? 1 : 2)) played.line.is = second
        }
        await answer()
      } else {
        played.line.is = first
        await key('Enter')
        await write(' and blue')
        played.line.is = second
        await key('Enter')
      }
      expect([did, hands.problem()], which).toEqual([[], expect.stringMatching(/^The /)])
      startsAnew()
      Object.assign(played.line, { is: 'works', next: () => {} })
      const again = opens(played, which)
      await again.write(' and green')
      await again.key('Enter')
      expect(played.texts(), `${which}: ${first}, ${second}`).toEqual(
        which === 'new' ? ['Bigger cards', 'Round and blue and green'] : ['Bigger cards Round and blue and green'],
      )
      expect(again.kept).toMatchObject([{ beside: false }])
      away()
    }
})

test('another box goes on with words that are on their way from the one before, and they are kept once', async () => {
  const ways = [
    ...[['', '', false] as const, ['', ' and green', false] as const, ['', ' and green', true] as const],
    ...[[' and blue', '', false] as const, [' and blue', ' and green', false] as const],
    [' and blue', ' and green', true] as const,
  ]
  for (const which of ['new', 'changed'])
    for (const [meanwhile, more, early] of ways) {
      const played = engine('Bigger cards')
      const first = opens(played, which)
      await first.write(' Round')
      const answer = holds(played)
      await first.key('Enter')
      if (meanwhile) await first.write(meanwhile)
      // Like when the key of the box over the other apps is pressed again.
      away()
      const second = opens(played, which)
      const has = `${which === 'new' ? '' : 'Bigger cards '}Round${meanwhile}`
      expect(box().textContent?.trim()).toBe(has)
      if (more) await second.write(more)
      if (early) await second.key('Enter')
      await answer()
      const name = `${which}:${meanwhile}, ${more}, ${early}`
      // The words that the user sees stay there until they are kept from there.
      if (!early) {
        expect(box().textContent?.trim(), name).toBe(has + more)
        await second.key('Enter')
      }
      expect(played.texts(), name).toEqual(which === 'new' ? ['Bigger cards', has + more] : [has + more])
      expect([first.did, second.did, second.kept.length], name).toEqual([[], ['closed'], 1])
      expect(readDraft(which === 'new' ? NEW_IDEA : 'idea:i1'), name).toBe('')
      away()
    }
})

test('an answer to the box before says nothing of the words that went from the next one since', async () => {
  for (const [words, all] of [
    ['Blue', ['Round', 'Blue']],
    ['Round and blue', ['Round and blue']],
  ] as const) {
    const played = engine()
    const first = open(played)
    await first.write('Round')
    const { promise, resolve } = Promise.withResolvers<void>()
    played.line.answers = promise
    await first.key('Enter')
    away()
    const second = open(played)
    await second.writeOver(words)
    played.line.answers = Promise.resolve()
    played.line.next = () => {
      if (played.asked.at(-1)?.params.text === words) played.line.is = 'loses'
    }
    await second.key('Enter')
    await act(async () => resolve())
    expect([hands.problem(), played.texts()], words).toEqual(['The connection to the engine was closed', all])
    // Nobody heard what became of those, also not after the app ended.
    startsAnew()
    Object.assign(played.line, { is: 'works', next: () => {} })
    const third = open(played)
    act(() => box().focus())
    await third.key('Enter')
    expect([third.did, played.texts()], words).toEqual([['closed'], all])
    away()
  }
})

/** A connection as the window has one: once it is lost it stays so, and the window gets another one. */
const connection = (played: PlayedEngine) => {
  const line = { open: true }
  const request = (method: never, params: never) =>
    line.open ? played.request(method, params) : Promise.reject(new Error('The connection to the engine is not open'))
  const lose = () => {
    line.open = false
  }
  return { client: { request } as never, lose }
}

test('what could not be kept without the engine is kept with the next Return, once the window has it again', async () => {
  const becomes = {
    ...{ new: ['Bigger cards', 'Round'], older: ['Bigger cards\n\nRound'] },
    changed: ['Bigger cards Round'],
  }
  for (const [which, says] of Object.entries(becomes)) {
    const played = engine('Bigger cards')
    const { client, lose } = connection(played)
    const idea = which === 'changed' ? (played.store.findIdea('i1') as Idea) : null
    const { write, key, did, draw } = open(played, { client, idea, first: idea?.text ?? '' })
    if (which === 'older') await toCards(hands)
    await write(' Round')
    lose()
    await key('Enter')
    expect([did, hands.problem()], which).toEqual([[], 'The connection to the engine is not open'])
    draw({ client: connection(played).client })
    await key('Enter')
    expect([did, played.texts()], which).toEqual([['closed'], says])
    away()
  }
})

test('while the words are on their way nothing else is chosen for them', async () => {
  const played = engine('Bigger cards')
  const { write, find, key, rows, title } = open(played)
  await write('Round')
  const answer = holds(played)
  await key('Enter')
  await find()
  expect([rows(), title()]).toEqual([[], 'New idea'])
  expect([button('New idea'), button('Teashop ဆိုင်')]).toMatchObject([{ disabled: true }, { disabled: true }])
  await answer()
  expect(played.store.listIdeas()).toMatchObject([{ text: 'Round', projectId: 'p1' }, { text: 'Bigger cards' }])
})

test.each([
  ['a new idea', 'Round ', ['Bigger cards', 'Round cards.png']],
  ['a new idea without a word', '', ['Bigger cards', 'cards.png']],
  ['an older idea', 'Round ', ['Bigger cards\n\nRound cards.png']],
  ['a kept idea', ' Round ', ['Bigger cards Round cards.png']],
  ['a kept idea without another word', '', ['Bigger cards cards.png']],
  ['the field of the page', 'Round ', ['Bigger cards', 'Round cards.png']],
])('a picture that is still read when Return is pressed goes along: %s', async (which, words, texts) => {
  const played = engine('Bigger cards')
  const isPage = which === 'the field of the page'
  const idea = which.startsWith('a kept') ? (played.store.findIdea('i1') as Idea) : null
  if (isPage) openPage(played)
  const did = isPage ? [] : open(played, idea ? { idea, first: idea.text } : {}).did
  if (which === 'an older idea') await toCards(hands)
  else act(() => box().focus())
  if (words) await hands.write(words)
  const before = box().textContent
  const picture = await hands.pasteSlowly('cards.png')
  await hands.key('Enter')
  await hands.key('Enter')
  expect([did, played.asked, box().textContent]).toEqual([[], [], before])
  if (!isPage) expect(hands.says()).toMatch(/Keeping it…$/)
  await picture.comes()
  expect(played.texts()).toEqual(texts)
  expect(played.store.listIdeas().flatMap(({ attachments }) => attachments)).toHaveLength(1)
  expect(played.asked).toHaveLength(1)
  expect(did).toEqual(isPage ? [] : ['closed'])
  away()
  expect(readDraft(NEW_IDEA)).toBe('')
})

test('so does one that is added while the words are on their way', async () => {
  for (const which of ['new', 'older', 'kept']) {
    const played = engine('Bigger cards')
    const idea = which === 'kept' ? (played.store.findIdea('i1') as Idea) : null
    const { did } = open(played, idea ? { idea, first: idea.text } : {})
    if (which === 'older') await toCards(hands)
    else act(() => box().focus())
    await hands.write(' Round ')
    const answer = holds(played)
    await hands.key('Enter')
    const picture = await hands.pasteSlowly('cards.png')
    await answer()
    expect([which, did]).toEqual([which, []])
    await picture.comes()
    expect([did, played.disk.size]).toEqual([['closed'], 1])
    expect(played.texts().at(-1), which).toMatch(/Round cards\.png$/)
    expect(played.texts()).toHaveLength(which === 'new' ? 2 : 1)
    away()
    expect(readDraft(NEW_IDEA)).toBe('')
  }
})

test('when the picture cannot be read, the box stays and says so, and the next Return keeps the words without it', async () => {
  const played = engine('Bigger cards')
  const { write, key, did, problem, pasteSlowly, says } = open(played)
  await write('Round')
  const picture = await pasteSlowly('cards.png')
  await key('Enter')
  expect(says()).toBe('Keeping it…')
  await picture.fails()
  expect(problem()).toMatch(/^Vecdo cannot read cards\.png\./)
  expect([did, played.texts(), box().textContent]).toEqual([[], ['Bigger cards'], 'Round'])
  await key('Enter')
  expect([did, played.texts()]).toEqual([['closed'], ['Bigger cards', 'Round']])
})

test('so it does for one that is added while the words are on their way, and they are there once', async () => {
  const becomes = {
    ...{ new: ['Bigger cards', 'Round'], older: ['Bigger cards\n\nRound'] },
    changed: ['Bigger cards Round'],
  }
  for (const [which, says] of Object.entries(becomes))
    for (const isFirst of [true, false]) {
      const played = engine('Bigger cards')
      const { write, key, did, problem, pasteSlowly } = which === 'changed' ? change(played) : open(played)
      if (which === 'older') await toCards(hands)
      await write(' Round')
      const answer = holds(played)
      await key('Enter')
      const picture = await pasteSlowly('cards.png')
      if (isFirst) await picture.fails()
      await answer()
      if (!isFirst) await picture.fails()
      const way = `${which}, ${isFirst}`
      expect([did, problem()], way).toEqual([[], expect.stringMatching(/^Vecdo cannot read cards\.png\./)])
      await key('Enter')
      expect([did, played.texts(), readDraft(NEW_IDEA)], way).toEqual([['closed'], says, ''])
      away()
    }
})

test('what the engine does not take holds up nothing that is written after it', async () => {
  const played = engine('Bigger cards')
  const { write, writeOver, key, problem, did } = change(played)
  const refuses = vi.spyOn(played.ideas, 'save').mockImplementation(({ text }) => {
    if (text.endsWith(' and so on')) throw new RequestError('invalid', 'This is too long')
    return played.store.saveIdea({ ...(played.store.findIdea('i1') as Idea), text })
  })
  await write(' and so on')
  await key('Enter')
  expect(problem()).toBe('This is too long')
  await writeOver('Bigger cards!')
  await key('Enter')
  expect([did, played.texts()]).toEqual([['closed'], ['Bigger cards!']])
  refuses.mockRestore()
})

test('another project for an idea leaves the words that somebody gave it meanwhile, with their files', async () => {
  const file = { id: 'a1', name: 'notes.txt', mediaType: 'text/plain', data: btoa('one') }
  const says = { attachments: [file], chips: [{ at: 4, length: 9, attachment: 'a1' }] }
  for (const more of ['', ' and round']) {
    const played = engine('Bigger cards')
    const { click, key, write, kept } = change(played)
    played.save('i1', 'See notes.txt first', says)
    await click('Any project')
    await click('Teashop ဆိုင်')
    const { promise, resolve } = Promise.withResolvers<void>()
    played.line.until = promise
    await key('Escape')
    if (more) await write(more)
    await act(async () => resolve())
    await settle()
    expect(played.store.findIdea('i1')).toMatchObject({ text: 'See notes.txt first', projectId: 'p1' })
    expect([...played.disk.keys()]).toEqual(['a1'])
    // What is written meanwhile goes on from the words before, so it stands beside them.
    expect(played.texts()).toEqual(['See notes.txt first', ...(more ? ['Bigger cards and round'] : [])])
    expect(kept).toMatchObject([{ beside: more !== '' }])
    away()
  }
})

test('nothing can be discarded while it is on its way, and only what was kept leaves the draft', async () => {
  const played = engine()
  const { write, key, did } = open(played)
  await write('A timeline')
  const { promise, resolve } = Promise.withResolvers<void>()
  played.line.until = promise
  await key('Enter')
  expect(button('Discard')).toMatchObject({ disabled: true })
  away()
  // Another box has the same words meanwhile, and goes on with them.
  changeDraft(NEW_IDEA, { text: 'A timeline of a day' })
  await act(async () => resolve())
  expect([did, played.texts()]).toEqual([[], ['A timeline']])
  expect(readDraft(NEW_IDEA)).toBe('A timeline of a day')
})

/** Draws the page Ideas over that engine. It hears of what changed there only with `hears`. */
function openPage(played: PlayedEngine) {
  const root = rootIn(document.createElement('div'))
  /** Where the user went with an idea, and the window says that words went to the end of one. */
  const went: unknown[] = []
  const hears = () =>
    act(() =>
      root.render(
        createElement(IdeasPage, {
          ...{ state: { client: played.client }, tasks: [taskOf('prices', 'Prices')] },
          data: { ideas: played.store.listIdeas(), projects: [shop] },
          ...{ onStart: () => void went.push('new'), onOpenTask: (id: string) => void went.push(id) },
          onAdded: ({ idea }: AddedTo) => void went.push(`added to ${idea.id}`),
        } as never),
      ),
    )
  hears()
  return { went, hears }
}

test('the field of the page is empty once its words are kept, but not without those of the box over it', async () => {
  const played = engine()
  openPage(played)
  act(() => box().focus())
  await hands.write('A timeline')
  await hands.key('Enter')
  expect([played.texts(), box().textContent, readDraft(NEW_IDEA)]).toEqual([['A timeline'], '', ''])
  await hands.write('Round')
  const { promise, resolve } = Promise.withResolvers<void>()
  played.line.until = promise
  await hands.key('Enter')
  // The box for a new idea has the same words, and the user goes on there.
  keepTyped(NEW_IDEA, 'Round and blue')
  await act(async () => resolve())
  expect([played.texts(), readDraft(NEW_IDEA)]).toEqual([['A timeline', 'Round'], 'Round and blue'])
})

test('the box that opens over the field of the page while its words are on their way keeps them no second time', async () => {
  for (const isThere of [true, false]) {
    const played = engine()
    openPage(played)
    act(() => box().focus())
    await hands.write('Round')
    const answer = holds(played)
    await hands.key('Enter')
    // The user may have left the page for another one by then.
    if (!isThere) away()
    const over = open(played)
    const words = [...document.querySelectorAll<HTMLElement>('[data-composer]')].at(-1)
    expect(words?.textContent).toBe('Round')
    act(() => words?.focus())
    await answer()
    expect(words?.textContent).toBe(isThere ? '' : 'Round')
    await hands.key('Escape')
    expect([over.did, played.texts()]).toEqual([['closed'], ['Round']])
    away()
  }
})

test('the words that the box has for an older idea go there from the field of the page too, or are a new one', async () => {
  const played = engine('Bigger cards')
  for (const [is, says] of [
    ['works', 'Bigger cards\n\nRound'],
    ['loses', 'Bigger cards\n\nRound\n\nRound'],
  ] as const) {
    // Written before the app ended, or sent, and nobody heard whether it arrived.
    const first = open(played)
    await toCards(first)
    await first.write('Round')
    if (is === 'loses') {
      played.line.is = is
      await first.key('Enter')
      played.line.is = 'works'
    }
    startsAnew()
    const { went, hears } = openPage(played)
    expect(document.body.textContent).toContain('Add to “Bigger cards”')
    expect(button('Any project')).toBeUndefined()
    act(() => box().focus())
    await hands.key('Enter')
    expect([went, played.texts(), box().textContent]).toEqual([['added to i1'], [says], ''])
    hears()
    // The next words are for a new one again.
    expect([button('Add'), button('Any project') !== undefined]).toEqual([undefined, true])
    away()
  }
  const second = open(played)
  await toCards(second)
  await second.write('A timeline')
  startsAnew()
  const { went } = openPage(played)
  await hands.click('Keep it as a new idea instead')
  expect(button('Add')).toBeUndefined()
  await hands.click('Keep')
  expect([went, played.texts().at(-1)]).toEqual([[], 'A timeline'])
  away()

  // One that is gone by then gets no words either.
  const third = open(played)
  await toCards(third)
  await third.write('Dark mode')
  played.ideas.remove('i1')
  startsAnew()
  openPage(played)
  await hands.click('Keep')
  expect(played.texts()).toEqual(['A timeline', 'Dark mode'])
})

/** Adds this to "Bigger cards", and what it was. */
async function added(played: PlayedEngine, words = 'Round') {
  const first = open(played)
  await toCards(first)
  await first.write(words)
  await first.key('Enter')
  away()
  return first.kept[0]?.added as AddedTo
}

test('an empty box takes back what went to an older one last, with the button or ⌘Z', async () => {
  const played = engine('Bigger cards')
  for (const how of ['button', '⌘Z']) {
    const last = await added(played)
    const { click, key, did, title, says } = open(played, { last })
    expect(says()).toBe('Added to “Bigger cards”Undo')
    if (how === 'button') await click('Undo')
    else await key('z', { metaKey: true })
    expect(played.textOf('i1')).toBe('Bigger cards')
    // In the box they are for that one still, with the cursor behind them, and Return adds them once more.
    expect([did, title(), box().textContent]).toEqual([['undone'], 'Add to “Bigger cards”', 'Round'])
    expect(document.activeElement).toBe(box())
    await click('Discard')
    away()
  }
  expect(played.store.listIdeas()).toHaveLength(1)
})

test('⌘Z is of the words once something is written, and the offer ends after ten minutes', async () => {
  const played = engine('Bigger cards')
  const last = await added(played)
  const { write, key, says, did } = open(played, { last })
  await write('Something new')
  expect(says()).toBe('Kept when you close it')
  await key('z', { metaKey: true })
  expect(played.textOf('i1')).toBe('Bigger cards\n\nRound')
  expect(did).toEqual([])
  await hands.click('Discard')
  away()
  expect(open(played, { last: { ...last, at: Date.now() - 11 * 60_000 } }).says()).not.toContain('Added')
})

test('⌘Z in the search of the menu, and Escape that only ends a word, do nothing to the ideas or the box', async () => {
  const played = engine('Bigger cards')
  const last = await added(played)
  const { find, search, rows, key, did, write } = open(played, { last })
  await find()
  await search('cards')
  await key('z', { metaKey: true })
  expect(played.textOf('i1')).toBe('Bigger cards\n\nRound')
  await key('Escape', { isComposing: true })
  await key('Escape', { keyCode: 229 })
  expect(rows()).toHaveLength(1)
  await key('Escape')
  // Held down a little longer, it does not close the box as well.
  await key('Escape', { repeat: true })
  expect([rows(), document.activeElement, did]).toEqual([[], box(), []])
  await write('Yell')
  await key('Escape', { isComposing: true })
  expect([did, played.asked.length]).toEqual([[], 1])
})

test('an Undo without an answer leaves the words in the box, from where they go into the idea once', async () => {
  // It did not get there, or it did: nobody knows.
  for (const is of ['fails', 'loses'] as const) {
    const played = engine('Bigger cards')
    const last = await added(played)
    const { click, title, problem, did } = open(played, { last })
    played.line.is = is
    await click('Undo')
    expect([title(), box().textContent, did], is).toEqual(['Add to “Bigger cards”', 'Round', []])
    expect(problem(), is).toMatch(/^The .+\. The words are in the box again\.$/)
    expect(played.textOf('i1'), is).toBe(is === 'fails' ? 'Bigger cards\n\nRound' : 'Bigger cards')
    away()
    played.line.is = 'works'
    // Also after the app ended, and with more words by then.
    const again = open(played, { last })
    if (is === 'loses') await again.write(' and blue')
    await again.key('Enter')
    expect(played.textOf('i1'), is).toBe(`Bigger cards\n\n${is === 'loses' ? 'Round and blue' : 'Round'}`)
    away()
    expect(open(played).title()).toBe('New idea')
    away()
  }
})

test('an Undo after which the words stand nowhere else leaves them in the box', async () => {
  // The engine took them out, and could not clear away a file of them after that.
  const played = engine('Bigger cards')
  const last = await added(played)
  const first = open(played, { last })
  played.line.is = 'breaks'
  await first.click('Undo')
  expect(played.textOf('i1')).toBe('Bigger cards')
  expect([first.title(), box().textContent]).toEqual(['Add to “Bigger cards”', 'Round'])
  expect(first.problem()).toBe('EBUSY: the file is in use. The words are in the box again.')
  played.line.is = 'works'
  await first.key('Enter')
  expect(played.textOf('i1')).toBe('Bigger cards\n\nRound')
  away()

  // The idea is gone, of which a window that does not follow the ideas has not heard.
  const ideas = played.store.listIdeas()
  played.ideas.remove('i1')
  const again = open(played, { last, ideas })
  await again.click('Undo')
  expect([again.title(), box().textContent]).toEqual(['New idea', 'Round'])
  expect(again.problem()).toBe('This idea is not there any more. The words are in the box again.')
  await again.key('Enter')
  expect(played.texts()).toEqual(['Round'])
})

test('an Undo that the engine refuses leaves everything as it is, and says why', async () => {
  const played = engine('Bigger cards')
  const last = await added(played)
  // Somebody wrote on in it meanwhile.
  const now = played.store.findIdea('i1') as Idea
  played.save('i1', `${now.text}, and red`, { since: now.changedAt })
  const { click, title, says, problem, did } = open(played, { last })
  await click('Undo')
  expect(problem()).toBe('What you added was changed there meanwhile, so it stays')
  // That it cannot be taken back is known now, so it is offered no more.
  expect(says()).toMatch(/^Kept when you close it/)
  expect([did, title(), box().textContent, readDraft(NEW_IDEA)]).toEqual([[], 'New idea', '', ''])
  expect(played.textOf('i1')).toBe('Bigger cards\n\nRound, and red')
})

/** The line that says into which one the words went. */
function note(played: PlayedEngine, last: AddedTo, alone = false) {
  const holder = document.createElement('div')
  const root = rootIn(holder)
  const did: string[] = []
  act(() =>
    root.render(
      createElement(AddedNote, {
        ...{ client: played.client, added: last, draftKey: NEW_IDEA, alone },
        onUndone: () => void did.push('undone'),
        onDone: () => void did.push('done'),
      }),
    ),
  )
  return { ...hands, did, line: () => holder.querySelector('[role="status"]') as HTMLElement }
}

test('the line that says where the words went brings them back to the box, before what is written there now', async () => {
  const played = engine('Bigger cards')
  const last = await added(played)
  changeDraft(NEW_IDEA, { text: 'Another thought' })
  const { line, click, did } = note(played, last)
  expect(line().textContent).toBe('Added to “Bigger cards”UndoOK')
  await click('Undo')
  expect(did).toEqual(['undone'])
  expect(played.textOf('i1')).toBe('Bigger cards')
  expect([readDraft(NEW_IDEA), readIdea(NEW_IDEA)]).toEqual([
    ...['Round\n\nAnother thought', { into: 'i1', id: last.id, sent: 'Round' }],
  ])
  away()

  // Without an answer they are in the box too, and it says so. When the engine refuses it, all is as it was.
  for (const is of ['fails', 'works'] as const) {
    changeDraft(NEW_IDEA, { text: '' })
    const other = await added(played, is)
    changeDraft(NEW_IDEA, { text: 'Another thought' })
    if (is === 'works') played.save('i1', `${other.idea.text}!`, { since: other.idea.changedAt })
    const { line, click, did } = note(played, other)
    played.line.is = is
    await click('Undo')
    expect(line().textContent).toBe(
      is === 'fails'
        ? 'The engine does not answer. The words are in the box again.OK'
        : 'What you added was changed there meanwhile, so it staysOK',
    )
    expect([readDraft(NEW_IDEA), readIdea(NEW_IDEA)]).toEqual(
      is === 'fails'
        ? ['fails\n\nAnother thought', { into: 'i1', id: other.id, sent: 'fails' }]
        : ['Another thought', {}],
    )
    expect(did).toEqual([])
    played.line.is = 'works'
    away()
  }
})

test('that line goes after ten seconds, and stays while the pointer moves on it', async () => {
  const played = engine('Bigger cards')
  const last = await added(played)
  vi.useFakeTimers()
  const { did, line } = note(played, last)
  const move = (type: string, movementX: number) =>
    act(() => {
      const event = new MouseEvent(type, { bubbles: true })
      Object.defineProperty(event, 'movementX', { value: movementX })
      Object.defineProperty(event, 'movementY', { value: 0 })
      line().dispatchEvent(event)
    })
  const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms))
  // The line came under a pointer that rests: nobody holds it.
  move('mousemove', 0)
  wait(9_000)
  move('mousemove', 3)
  wait(60_000)
  expect(did).toEqual([])
  move('mouseout', 0)
  wait(10_000)
  expect(did).toEqual(['done'])
})

test('who changes an idea says which one they read, also with words from before the app ended', async () => {
  const played = engine('Bigger cards')
  const read = played.store.findIdea('i1') as Idea
  changeDraft('idea:i1', { text: '' })
  const first = open(played, { idea: read, first: read.text })
  await first.write(', please')
  away()
  // Meanwhile another window added to it, and this one hears of that only now.
  played.ideas.append({ id: 'n1', ideaId: 'i1', text: 'Round', chips: [], attachments: [], folders: [] })
  const now = played.store.findIdea('i1') as Idea
  const again = open(played, { idea: now, first: now.text })
  expect(box().textContent).toBe('Bigger cards, please')
  await again.key('Escape')
  expect(played.asked).toMatchObject([{ method: 'idea.save', params: { id: 'i1', since: read.changedAt } }])
  expect(again.kept).toMatchObject([{ beside: false }])
  expect(played.textOf('i1')).toBe('Bigger cards, please\n\nRound')
})

test('two who change the same idea at once both keep their words, each with files of their own', async () => {
  const played = engine()
  const attachments = [{ id: 'a1', name: 'notes.txt', mediaType: 'text/plain', data: btoa('one') }]
  const read = played.save('i1', 'See notes.txt', { attachments, chips: [{ at: 4, length: 9, attachment: 'a1' }] })
  const { composerOf } = await import('../src/renderer/ideas/plan.ts')
  const readSent = async () => ({ name: 'notes.txt', mediaType: 'text/plain', data: btoa('one') })
  const first = await composerOf(read, { readSent } as never, false)
  changeDraft('idea:i1', { text: '' })
  const { write, key, kept } = open(played, { idea: read, first })
  await write(' first')
  played.save('i1', 'Never mind', { since: read.changedAt })
  await key('Escape')
  expect(kept).toMatchObject([{ added: null, beside: true }])
  const all = played.store.listIdeas()
  expect(all.map(({ text }) => text).toSorted()).toEqual(['Never mind', 'See notes.txt first'])
  const own = all.find(({ id }) => id !== 'i1')
  expect(own?.attachments).toMatchObject([{ name: 'notes.txt', size: 3 }])
  expect(own?.attachments[0]?.id).not.toBe('a1')
})

test('without older ideas, and for one that is open itself, there is nothing to choose', async () => {
  const none = engine()
  const { title, find } = open(none)
  await find()
  expect([title(), document.querySelector('h2 button'), document.querySelector('[role="menu"]')]).toEqual([
    ...['New idea', null, null],
  ])
  away()
  const played = engine('Bigger cards', 'Smaller buttons')
  const idea = played.store.findIdea('i1') as Idea
  open(played, { idea, first: idea.text })
  await find()
  expect(document.querySelector('[role="menu"]')).toBeNull()
})

test('⌘F opens the menu before the ideas are known, and what is typed there finds them once they are', async () => {
  const played = engine('Bigger cards', 'Smaller buttons')
  const { find, search, rows, draw, key, title } = open(played, { ideas: null })
  await find()
  const menu = () => document.querySelector('[role="menu"]')
  expect(menu()?.textContent).toContain('Looking for your ideas…')
  await search('cards')
  await key('Enter')
  expect(menu()).not.toBeNull()
  draw({ ideas: played.store.listIdeas() })
  expect(rows()).toEqual([expect.stringContaining('Bigger cards')])
  await key('Enter')
  expect([title(), menu(), document.activeElement]).toEqual(['Add to “Bigger cards”', null, box()])
  away()

  // Where there is none the menu goes, and does not come by itself with the first one.
  const alone = open(engine(), { ideas: null })
  await alone.find()
  alone.draw({ ideas: [] })
  expect([menu(), document.querySelector('h2 button'), document.activeElement]).toEqual([null, null, box()])
  alone.draw({ ideas: played.store.listIdeas() })
  expect([menu(), alone.title()]).toEqual([null, 'New idea'])
})

test('an idea is called by its first line, with the names of its files, and no letter is cut in the middle', () => {
  const idea = (text: string, more: Partial<Idea> = {}): Idea => ({
    ...{ id: 'i', text, chips: [], attachments: [], folders: [], projectId: null },
    ...{ createdAt: 1, changedAt: 1, usedAt: null },
    ...more,
  })
  expect(ideaName(idea('\n  Bigger cards \nand more'))).toBe('Bigger cards')
  const attachments = [{ id: 'a', name: 'shot.png', mediaType: 'image/png', size: 1 }]
  expect(ideaName(idea('shot.png', { attachments, chips: [{ at: 0, length: 8, attachment: 'a' }] }))).toBe('shot.png')
  const long = ideaName(idea('ကြိုး'.repeat(40)))
  expect(long.length).toBeLessThanOrEqual(91)
  expect(long).toMatch(/^(ကြိုး)+(ကြို)?…$/)
})

test('an idea goes into a task as it is by now, also when it was open, or its menu, while somebody added to it', async () => {
  const played = engine('Bigger cards', 'Smaller buttons', 'A timeline')
  const press = (name: string, within: string) =>
    act(async () => {
      const all = [...(document.querySelector(within)?.querySelectorAll('button') ?? [])]
      const found = all.find((one) => one.textContent?.trim().startsWith(name))
      ;(found ?? expect.fail(`There is no "${name}"`)).click()
    })
  const opens = (id: string) => act(async () => (document.querySelector(`[data-idea="${id}"]`) as HTMLElement).click())
  for (const draft of ['new', 'chat:prices']) changeDraft(draft, { text: '' })
  const { went, hears } = openPage(played)
  await opens('i1')
  played.adds('i1', 'Round')
  hears()
  await press('New task', '[role="dialog"]')
  expect([readDraft('new'), went]).toEqual(['Bigger cards\n\nRound', ['new']])

  await press('Add to a task…', '[data-idea="i2"]')
  played.adds('i2', 'Blue')
  hears()
  await press('Prices', '[role="menu"]')
  expect([readDraft('chat:prices'), went.at(-1)]).toEqual(['Smaller buttons\n\nBlue', 'w-prices'])

  // What was changed in the box goes as it was written, although the window has not heard of it.
  changeDraft('new', { text: '' })
  await opens('i3')
  await act(async () => {
    const field = document.querySelector('[role="dialog"] [data-composer]') as HTMLElement
    field.append(' of a day')
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await press('New task', '[role="dialog"]')
  expect(readDraft('new')).toBe('A timeline of a day')
  for (const draft of ['new', 'chat:prices']) changeDraft(draft, { text: '' })
})

test('what is written in a task while the picture of an idea is read for it stays there', async () => {
  const played = engine()
  played.save('i1', 'Bigger cards cards.png', {
    chips: [{ at: 13, length: 9, attachment: 'a1' }],
    attachments: [{ id: 'a1', name: 'cards.png', mediaType: 'image/png', data: btoa('png') }],
  })
  changeDraft('new', { text: 'Round' })
  openPage(played)
  const answer = holds(played)
  await hands.click('New task')
  keepTyped('new', 'Round and blue')
  await answer()
  expect(readDraft('new')).toMatch(/^Round and blue\n\nBigger cards .+cards\.png/)
  changeDraft('new', { text: '' })
})

test('an idea whose button is pressed twice goes into the new conversation once', async () => {
  const file = { id: 'a1', name: 'cards.png', mediaType: 'image/png', data: btoa('png') }
  const withPicture = { attachments: [file], chips: [{ at: 13, length: 9, attachment: 'a1' }] }
  for (const [says, more] of [['Bigger cards'], ['Bigger cards cards.png', withPicture]] as const) {
    const played = engine()
    played.save('i1', says, more)
    const { went } = openPage(played)
    const answer = holds(played)
    await hands.click('New task')
    await hands.click('New task')
    await answer()
    expect(readDraft('new').match(/Bigger cards/g), says).toHaveLength(1)
    expect(went, says).toEqual(['new'])
    // The next time it goes there again.
    await hands.click('New task')
    expect(readDraft('new').match(/Bigger cards/g), says).toHaveLength(2)
    changeDraft('new', { text: '' })
    away()
  }
})

test('a window that has not read the ideas yet does not say that one was deleted', async () => {
  const played = engine('Bigger cards')
  changeDraft(NEW_IDEA, { text: 'Round', idea: { into: 'i1' } })
  const { promise, resolve } = Promise.withResolvers<Idea[]>()
  const { close } = await openWindow(engineOf({ tasks: [], answers: { 'idea.list': () => promise } }))
  ends.push(close)
  await hands.key('i', { code: 'KeyI', metaKey: true, shiftKey: true })
  expect([hands.title(), hands.says()]).toEqual(['Add to an older idea', 'Added when you close it'])
  await act(async () => resolve(played.store.listIdeas()))
  await settle()
  expect(hands.title()).toBe('Add to “Bigger cards”')
  await hands.click('Discard')
}, 30_000)

test('the window of the app says where the words went, and Undo opens the box with them again', async () => {
  const played = engine('Bigger cards')
  const window = engineOf({
    tasks: [taskOf('prices', 'Prices')],
    answers: {
      'idea.list': () => played.store.listIdeas(),
      ...Object.fromEntries(
        (['idea.save', 'idea.append', 'idea.undoAppend'] as const).map((method) => [
          method,
          async (params: unknown) => {
            const idea = await played.request(method, params as never)
            window.tells({ kind: 'idea', idea })
            return idea
          },
        ]),
      ),
    },
  })
  const { holder, close } = await openWindow(window)
  ends.push(close)
  const opens = () => hands.key('i', { code: 'KeyI', metaKey: true, shiftKey: true })
  const dialog = () => document.querySelector('[role="dialog"]')
  const line = () => [...holder.querySelectorAll('[role="status"]')].find((one) => /Undo/.test(one.textContent ?? ''))
  await opens()
  await toCards(hands)
  const words = (text: string) =>
    act(async () => {
      const field = dialog()?.querySelector<HTMLElement>('[data-composer]') as HTMLElement
      field.append(text)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
  await words('Round')
  await hands.key('Enter')
  await settle()
  expect([dialog(), line()?.textContent]).toEqual([null, 'Added to “Bigger cards”UndoOK'])
  expect(played.textOf('i1')).toBe('Bigger cards\n\nRound')
  await act(async () => line()?.querySelector('button')?.click())
  await settle()
  expect(played.textOf('i1')).toBe('Bigger cards')
  expect(line()).toBeUndefined()
  expect(dialog()?.querySelector('h2')?.textContent).toBe('Add to “Bigger cards”')
  expect(dialog()?.querySelector('[data-composer]')?.textContent).toBe('Round')

  // Kept once more, and OK puts only the line away: an empty box still offers to take it back.
  await hands.key('Escape')
  await settle()
  await act(async () => [...(line()?.querySelectorAll('button') ?? [])].at(-1)?.click())
  expect(line()).toBeUndefined()
  await opens()
  expect(dialog()?.querySelector('h2 + span')?.textContent).toBe('Added to “Bigger cards”Undo')
  // A new one after it is nothing to take back.
  await words('A timeline')
  await hands.key('Enter')
  await settle()
  await opens()
  expect(dialog()?.querySelector('h2 + span')?.textContent).toMatch(/^Kept when you close it/)
  await hands.key('Escape')

  // An Undo that did not get there is said until the words are in an idea again.
  await opens()
  await toCards(hands)
  await words('Blue')
  await hands.key('Enter')
  await settle()
  played.line.is = 'fails'
  await act(async () => line()?.querySelector('button')?.click())
  await settle()
  const says = () => [...holder.querySelectorAll('[role="status"]')].map((one) => one.textContent)
  expect(says()).toContain('The engine does not answer. The words are in the box again.OK')
  played.line.is = 'works'
  await opens()
  await hands.key('Enter')
  await settle()
  expect([dialog(), line()?.textContent]).toEqual([null, 'Added to “Bigger cards”UndoOK'])
  expect(played.textOf('i1')).toBe('Bigger cards\n\nRound\n\nBlue')
}, 30_000)
