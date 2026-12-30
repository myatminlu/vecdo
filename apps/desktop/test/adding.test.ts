import { ATTACHMENT_BYTES, MESSAGE_FILES, MESSAGE_PLACES, type SharedFolder } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { hasRoomFor, partsOfAdded, partsOfCopied, type Reads, rangeIn } from '../src/renderer/composer/adding.ts'
import {
  type Chip,
  chipsIn,
  keepFile,
  keptFile,
  keptFolder,
  nameOf,
  outgoing,
  type Part,
  textOf,
} from '../src/renderer/composer/chips.ts'

// Files that are too large, or too many, to come with a message go by their place, as the owner asked on 2026-12-28: no
// error, and a chip like any other. The engine still says of each whether an agent may have it.

const MB = 1024 * 1024

/** A file of the user, which says when its bytes are read. */
function file(name: string, size = 3, read: () => Promise<ArrayBuffer> = async () => new ArrayBuffer(3)): File {
  return { name, size, type: '', arrayBuffer: read } as unknown as File
}
const neverRead = () => Promise.reject(new Error('it was read'))

/** An engine that finds every file in ~/in, and a window that knows where each file is. */
function engine(more: Partial<Reads> = {}) {
  const asked: string[] = []
  const reads: Reads = {
    describe: async (path) => {
      asked.push(path)
      return at(path)
    },
    readSent: async () => ({ name: 'sent.txt', mediaType: 'text/plain', data: btoa('sent') }),
    pathOf: ({ name }) => `/Users/me/in/${name}`,
    ...more,
  }
  return { reads, asked }
}
const at = (path: string, folder = false): SharedFolder => ({
  ...{ path, name: path.split('/').at(-1) ?? '', files: 1, bytes: 40 * MB, more: false, entries: [] },
  ...(folder ? {} : { file: true }),
})
/** The names of the chips in order, those of files that stay where they are with "@" before them. */
const names = (parts: Part[]) =>
  parts.flatMap((part) =>
    typeof part === 'string' ? [] : [`${part.k === 'folder' && part.file ? '@' : ''}${nameOf(part)}`],
  )
const add = (files: File[], reads: Reads, text = '') => partsOfAdded({ files, folders: [] }, text, reads)
const many = (count: number) => Array.from({ length: count }, (_, n) => file(`${n}.txt`))

test('a file too large for a message goes by its place without being read, and the others come whole', async () => {
  const { reads, asked } = engine()
  const huge = file('match.mov', 11 * MB, neverRead)
  const { parts, problem } = await add([file('a.txt'), huge, file('b.txt')], reads)
  // In the order in which they were added, with a space between them.
  expect([names(parts), problem]).toEqual([['a.txt', '@match.mov', 'b.txt'], null])
  expect(parts.filter((part) => typeof part === 'string')).toEqual([' ', ' '])
  expect(asked).toEqual(['/Users/me/in/match.mov'])
  expect(keptFolder('/Users/me/in/match.mov')?.bytes).toBe(40 * MB)

  // The words have its whole path for the agent, and the engine gets it beside its folders.
  const sent = outgoing(textOf(['Cut ', ...parts.slice(2, 3), ' to a minute']))
  expect([sent.words, sent.folders, sent.files]).toEqual([
    'Cut /Users/me/in/match.mov to a minute',
    ['/Users/me/in/match.mov'],
    [],
  ])
  expect(sent.chips).toEqual([{ at: 4, length: 22, folder: '/Users/me/in/match.mov' }])
})

test('one file too many goes by its place, and so do those beside 25 MB, while a smaller one after them still fits', async () => {
  const { reads } = engine()
  const files = await add(many(MESSAGE_FILES + 3), reads)
  expect(names(files.parts).slice(MESSAGE_FILES - 1)).toEqual(['19.txt', '@20.txt', '@21.txt', '@22.txt'])
  expect(files.problem).toBeNull()

  // What the message has already counts too.
  const has = textOf((await add(many(MESSAGE_FILES - 1), reads)).parts)
  expect(names((await add(many(3), reads, has)).parts)).toEqual(['0.txt', '@1.txt', '@2.txt'])

  const large = [file('1.zip', 9 * MB), file('2.zip', 9 * MB), file('3.zip', 9 * MB), file('4.zip', 7 * MB)]
  expect(names((await add(large, reads)).parts)).toEqual(['1.zip', '2.zip', '@3.zip', '4.zip'])
})

test('a file that is in no folder, like a pasted picture or one of a phone, says what helps', async () => {
  const { reads, asked } = engine({ pathOf: () => '' })
  const { parts, problem } = await add([file('image.png', ATTACHMENT_BYTES + 1, neverRead), file('b.txt')], reads)
  expect(names(parts)).toEqual(['b.txt'])
  expect(problem).toBe('image.png is larger than 10 MB. Save image.png in a folder and add it from there.')
  const full = textOf((await add(many(MESSAGE_FILES), reads)).parts)
  expect((await add([file('image.png')], reads, full)).problem).toBe(
    'There are 20 files already. Save image.png in a folder and add it from there.',
  )
  // Nobody is asked about a place that is not known, and a pasted text without room for one more file stays words.
  expect(asked).toEqual([])
  expect([hasRoomFor('', 3), hasRoomFor(full, 3), hasRoomFor('', ATTACHMENT_BYTES + 1)]).toEqual([true, false, false])
})

test('what the engine refuses is said, with how many more there are, and the rest is added', async () => {
  const refuses = async (path: string) => {
    if (path.endsWith('.key')) throw new Error(`${path.split('/').at(-1)} can hold passwords or keys`)
    return at(path)
  }
  const { reads } = engine({ describe: refuses })
  const { parts, problem } = await add([file('a.key', 11 * MB), file('b.key', 11 * MB), file('c.mov', 11 * MB)], reads)
  expect(names(parts)).toEqual(['@c.mov'])
  expect(problem).toBe('a.key can hold passwords or keys. 1 more was not added.')
})

test('a file that cannot be read as a whole goes by its place, like a log that is written or a folder that looks like a file', async () => {
  const { reads } = engine({ describe: async (path) => at(path, path.endsWith('.key')) })
  const { parts, problem } = await add([file('live.log', 3, neverRead), file('Talk.key', 96, neverRead)], reads)
  expect([names(parts), problem]).toEqual([['@live.log', 'Talk.key'], null])
  const nowhere = await add([file('live.log', 3, neverRead)], engine({ pathOf: () => '' }).reads)
  expect(nowhere.problem).toBe('Vecdo cannot read live.log. Save live.log in a folder and add it from there.')
})

test('a file that takes long to read, like one that is only in a cloud, goes by its place and holds nothing up', async () => {
  vi.useFakeTimers()
  try {
    const slow = () => new Promise<ArrayBuffer>(() => {})
    const added = add([file('1.heic', 3, slow), file('here.txt'), file('2.heic', 3, slow)], engine().reads)
    // All of them together, and not each of them, wait for so long.
    await vi.advanceTimersByTimeAsync(5_000)
    expect(names((await added).parts)).toEqual(['@1.heic', 'here.txt', '@2.heic'])
  } finally {
    vi.useRealTimers()
  }
})

test('a message takes many places, and what does not fit any more says that its folder does', async () => {
  const { reads, asked } = engine()
  const all = await add(many(MESSAGE_FILES + MESSAGE_PLACES + 4), reads)
  expect(names(all.parts)).toHaveLength(MESSAGE_FILES + MESSAGE_PLACES)
  expect(asked).toHaveLength(MESSAGE_PLACES)
  expect(all.problem).toBe(
    '120.txt does not fit any more. Add the folder that it is in instead. 3 more were not added.',
  )
  // One that is there already may be named again, and folders count with them.
  const text = textOf(all.parts)
  const again = await partsOfAdded({ files: [], folders: ['/Users/me/in/20.txt', '/Users/me/more'] }, text, reads)
  expect(names(again.parts)).toEqual(['@20.txt'])
  expect(again.problem).toBe('more does not fit any more. Add the folder that it is in instead.')
})

test('files go where the user put them, also when they write on before the files are read', () => {
  const before = 'one two three'
  const [two, point] = [
    { from: 4, to: 7 },
    { from: 4, to: 4 },
  ]
  /** What the range has in the words of now, and what is before it. */
  const has = (now: string, range = two) => {
    const { from, to } = rangeIn(now, range, before)
    return [now.slice(0, from), now.slice(from, to)]
  }
  expect(has(before)).toEqual(['one ', 'two'])
  // Words before it, behind it and right beside it.
  expect(has('and one two three')).toEqual(['and one ', 'two'])
  expect(has('one two three four')).toEqual(['one ', 'two'])
  expect(has('one a two three')).toEqual(['one a ', 'two'])
  expect(has('one twoo three')).toEqual(['one ', 'two'])
  expect(has('one a two three', point)).toEqual(['one ', ''])
  // What the user changed in it stays, all of it or a part.
  expect(has('one zwei three')).toEqual(['one zwei', ''])
  expect(has('one tao three')).toEqual(['one tao', ''])
  expect(has('one three')).toEqual(['one ', ''])
  expect(has('on hree')).toEqual(['on ', ''])
  // The message was sent meanwhile.
  expect(has('')).toEqual(['', ''])
})

test('what is copied from another message comes whole while it fits, else by the place that it came from', async () => {
  const kept = (id: string, from: string | null) =>
    keepFile({
      ...{ id, name: `${id}.txt`, mediaType: 'text/plain', data: btoa('abc'), size: 3, preview: null },
      ...{ from, thumb: null },
    })
  kept('here', '/Users/me/in/here.txt')
  kept('pasted', null)
  const { reads } = engine({
    describe: async (path) => {
      if (path.endsWith('gone.mov')) throw new Error('gone.mov is not in /Users/me/in any more.')
      return at(path, !path.includes('.'))
    },
  })
  const place = (path: string): Chip => ({ k: 'folder', path, file: true })
  const copied: Part[] = [
    'See ',
    { k: 'file', id: 'here', name: 'here.txt' },
    { k: 'file', id: 'pasted', name: 'pasted.txt' },
    { k: 'folder', path: '/Users/me/designs' },
    place('/Users/me/in/film.mov'),
    place('/Users/me/in/gone.mov'),
  ]
  const { parts, problem } = await partsOfCopied(copied, '', reads)
  expect(names(parts)).toEqual(['here.txt', 'pasted.txt', 'designs', '@film.mov'])
  // Copies of their own, so that deleting one never takes the other. What is gone is still in the words, and said.
  const [first] = chipsIn(textOf(parts))
  expect(first?.k === 'file' && first.id !== 'here' && keptFile(first.id)?.name).toBe('here.txt')
  expect(parts.at(-1)).toBe('/Users/me/in/gone.mov')
  expect(problem).toBe('gone.mov is not in /Users/me/in any more.')

  // In a message that is full, one with a place still goes along, and of the other its name stays.
  const full = textOf((await add(many(MESSAGE_FILES), reads)).parts)
  const more = await partsOfCopied(copied.slice(0, 3), full, reads)
  expect(more.parts).toEqual(['See ', place('/Users/me/in/here.txt'), 'pasted.txt'])
  expect(more.problem).toBe('There are 20 files already. Save pasted.txt in a folder and add it from there.')
})
