import type { Idea } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { chipsIn, keepFile, keptFile, outgoing, textOf } from '../src/renderer/composer/chips.ts'
import {
  after,
  composerOf,
  hasIdea,
  ideasOf,
  partsOfIdea,
  savedIdea,
  textOfDropped,
} from '../src/renderer/ideas/plan.ts'
import { shortcutOf } from '../src/renderer/shell/shortcuts.ts'

const FILE = '11111111-1111-4111-8111-111111111111'
const folder = { path: '/Users/me/designs', files: 2, folders: 0, bytes: 10, more: false }
const reads = {
  describe: async () => folder as never,
  readSent: async () => ({ name: 'shot.png', mediaType: 'image/png', data: btoa('png') }),
}
const keep = (id: string) =>
  keepFile({
    ...{ id, name: 'shot.png', mediaType: 'image/png', data: btoa('png'), size: 3, preview: null },
    ...{ from: null, thumb: null },
  })

test('a text of a composer becomes an idea with its files in their places, and a text again', async () => {
  keep(FILE)
  const text = textOf(['  The button in ', { k: 'file', id: FILE, name: 'shot.png' }, ' is too small'])
  const params = savedIdea('i', text, 'p')
  expect(params).toMatchObject({
    ...{
      text: 'The button in shot.png is too small',
      chips: [{ at: 14, length: 8, attachment: FILE }],
      projectId: 'p',
    },
  })
  expect(savedIdea('i', '   ', null)).toBeNull()
  expect(hasIdea('  ')).toBe(false)
  const idea = {
    ...{ id: 'i', text: params?.text ?? '', chips: params?.chips ?? [], folders: [], projectId: null },
    ...{ attachments: [{ id: FILE, name: 'shot.png', mediaType: 'image/png', size: 3 }] },
    ...{ createdAt: 1, changedAt: 1, usedAt: null },
  } satisfies Idea
  expect(partsOfIdea(idea)).toHaveLength(3)

  // To change it, its file stays the same; to use it, the message gets a copy of its own.
  expect(chipsIn(await composerOf(idea, reads, false))).toEqual([{ k: 'file', id: FILE, name: 'shot.png' }])
  const used = await composerOf(idea, reads, true)
  const [chip] = chipsIn(used)
  expect(chip?.k === 'file' && chip.id !== FILE && keptFile(chip.id)?.name).toBe('shot.png')
  expect(outgoing(used).words).toBe('The button in shot.png is too small')
})

test('an idea has the name of a secret, never where its file is, since every task may use it', () => {
  const chatId = '44444444-4444-4444-8444-444444444444'
  const secret = { k: 'secret' as const, chatId, name: 'shop-login', path: `/data/secrets/${chatId}/shop-login` }
  const idea = savedIdea('i', textOf(['Sign in with ', secret, ' first']), null)
  expect(idea).toMatchObject({ text: 'Sign in with shop-login first', chips: [] })
  expect(JSON.stringify(idea)).not.toContain('/data/secrets')
})

test('an idea of a picture alone keeps the picture in its place', () => {
  keep(FILE)
  const text = textOf([{ k: 'file', id: FILE, name: 'shot.png' }])
  expect(savedIdea('i', text, null)).toMatchObject({ text: 'shot.png', chips: [{ at: 0, length: 8 }] })
  expect(outgoing(text)).toMatchObject({ words: 'Look at the attached files.', chips: [] })
})

test('what is dropped becomes words, files as chips, or a piece of a message with copies of its files', async () => {
  const none = { parts: null, files: [], folders: [], words: '' }
  expect((await textOfDropped({ ...none, words: 'Make it blue' }, reads)).text).toBe('Make it blue')
  const file = new File(['x'], 'a.txt', { type: 'text/plain' })
  const dropped = await textOfDropped({ ...none, files: [file], folders: [folder.path] }, reads)
  expect(chipsIn(dropped.text).map(({ k }) => k)).toEqual(['file', 'folder'])
  const piece = await textOfDropped({ ...none, parts: ['see ', { k: 'file', id: FILE, name: 'shot.png' }] }, reads)
  const [chip] = chipsIn(piece.text)
  expect(chip?.k === 'file' && chip.id !== FILE).toBe(true)
  const big = { name: 'big.mov', size: 11 * 1024 * 1024 } as File
  expect((await textOfDropped({ ...none, files: [big] }, reads)).problem).toContain('larger than 10 MB')
})

test('those that wait and those that were used, and words after what a composer has', () => {
  const idea = (id: string, usedAt: number | null) => ({ id, usedAt }) as Idea
  const { open, used } = ideasOf([idea('a', null), idea('b', 1), idea('c', 2)])
  expect([open.map(({ id }) => id), used.map(({ id }) => id)]).toEqual([['a'], ['c', 'b']])
  expect(after('', 'x')).toBe('x')
  expect(after('y \n', 'x')).toBe('y\n\nx')
})

test('⇧⌘I keeps an idea, and ⌘I stays the Decision Box', () => {
  const press = (shiftKey: boolean) => ({
    ...{ key: 'i', code: 'KeyI', metaKey: true, ctrlKey: false, altKey: false, shiftKey },
  })
  expect(shortcutOf(press(true), true)).toBe('idea')
  expect(shortcutOf(press(false), true)).toBe('decisions')
})
