import { expect, test } from 'vitest'
import { FILES_ONLY, FOLDERS_ONLY } from '../src/renderer/composer/attachments.ts'
import {
  type Chip,
  chipsIn,
  clipOf,
  flatOf,
  type KeptFile,
  keepFile,
  outgoing,
  PLACE,
  partsOf,
  partsOfClip,
  plainOf,
  replaced,
  shifted,
  sliceOf,
  textOf,
  tokenOf,
} from '../src/renderer/composer/chips.ts'
import { pictureName, shortName } from '../src/renderer/composer/editor.ts'

// Files and folders as chips in the words of a message, as the owner asked on 2026-12-10.

const folder: Chip = { k: 'folder', path: '/Users/me/Documents/VECDO Software' }
const file = (id: string, name = 'vecdo-brand-kit.zip'): Chip => ({ k: 'file', id, name })
const kept = (id: string, from: string | null = null): KeptFile => ({
  ...{ id, name: 'vecdo-brand-kit.zip', mediaType: 'application/zip', data: 'UEsDBA==', size: 4, preview: null },
  ...{ from, thumb: null },
})

test('the words of a composer keep their chips in order, and nothing typed can make one', () => {
  const text = textOf(['Compare ', folder, ' with ', file('a'), ' and write'])
  expect(partsOf(text)).toEqual(['Compare ', folder, ' with ', file('a'), ' and write'])
  expect(chipsIn(text)).toEqual([folder, file('a')])
  // The signs of chips are taken out of words, and a broken chip is left out.
  expect(textOf(['abc'])).toBe('abc')
  expect(partsOf(`x${'{"k":"nothing"}'}y${tokenOf(folder)}`)).toEqual(['xy', folder])
  expect(partsOf('not json')).toEqual([])
  // A chip twice is one file or folder of the message.
  expect(chipsIn(textOf([folder, ' ', folder]))).toEqual([folder])
})

test('the cursor counts a chip as one letter, and a range takes chips whole or not at all', () => {
  const parts = ['in ', folder, ' with ', file('a')]
  expect(flatOf(textOf(parts))).toBe(`in ${PLACE} with ${PLACE}`)
  expect(sliceOf(parts, 0, 4)).toEqual(['in ', folder])
  expect(sliceOf(parts, 4, 11)).toEqual([' with ', file('a')])
  expect(sliceOf(parts, 4, 10)).toEqual([' with '])
  expect(sliceOf(parts, 1, 3)).toEqual(['n '])
  expect(replaced(parts, 3, 4, ['the docs'])).toEqual({ parts: ['in the docs with ', file('a')], cursor: 11 })
  expect(replaced(parts, 0, 0, [file('b'), ' '])).toEqual({
    parts: [file('b'), ' in ', folder, ' with ', file('a')],
    cursor: 2,
  })
})

test('a message sends its words with each chip in its place: a folder as its path, a file as its name', () => {
  keepFile(kept('11111111-1111-4111-8111-111111111111'))
  const id = '11111111-1111-4111-8111-111111111111'
  const sent = outgoing(textOf(['  Compare ', folder, ' with ', file(id), ' and ', folder, ' ']))
  const words =
    'Compare /Users/me/Documents/VECDO Software with vecdo-brand-kit.zip and /Users/me/Documents/VECDO Software'
  expect(sent.words).toBe(words)
  expect(sent.chips).toEqual([
    { at: 8, length: 34, folder: folder.path },
    { at: 48, length: 19, attachment: id },
    { at: 72, length: 34, folder: folder.path },
  ])
  for (const chip of sent.chips) expect(words.slice(chip.at, chip.at + chip.length)).toMatch(/VECDO Software$|\.zip$/)
  expect(sent.files.map(({ id }) => id)).toEqual([id])
  expect(sent.folders).toEqual([folder.path])
  // A file whose bytes are gone is only its name; chips alone say what comes with them, like before.
  expect(outgoing(textOf(['See ', file('22222222-2222-4222-8222-222222222222', 'old.zip')]))).toEqual({
    ...{ words: 'See old.zip', chips: [], files: [], folders: [] },
  })
  expect(outgoing(textOf([' ', file(id), ' ']))).toMatchObject({ words: FILES_ONLY, chips: [] })
  expect(outgoing(textOf([folder]))).toMatchObject({ words: FOLDERS_ONLY, chips: [], folders: [folder.path] })
  // "@2 " in front, which names the task a message goes to, moves the chips after it.
  expect(
    shifted(
      [
        { at: 3, length: 4, folder: 'x' },
        { at: 9, length: 2, folder: 'y' },
      ],
      -3,
    ),
  ).toEqual([
    { at: 0, length: 4, folder: 'x' },
    { at: 6, length: 2, folder: 'y' },
  ])
})

test('the clipboard carries plain words for other apps and the chips for the composers of Vecdo', () => {
  keepFile(kept('33333333-3333-4333-8333-333333333333', '/Users/me/Downloads/vecdo-brand-kit.zip'))
  const parts = [
    'Compare ',
    folder,
    ' with ',
    file('33333333-3333-4333-8333-333333333333'),
    ' and ',
    file('gone', 'a.png'),
  ]
  const fromOf = (id: string) =>
    id === '33333333-3333-4333-8333-333333333333' ? '/Users/me/Downloads/vecdo-brand-kit.zip' : null
  expect(plainOf(parts, fromOf, '/Users/me')).toBe(
    'Compare ~/Documents/VECDO Software with ~/Downloads/vecdo-brand-kit.zip and a.png',
  )
  expect(partsOfClip(clipOf(parts))).toEqual(parts)
  for (const wrong of ['', 'words', '{"version":2,"parts":[]}', '{"version":1}']) expect(partsOfClip(wrong)).toBeNull()
  expect(partsOfClip('{"version":1,"parts":["a", {"k":"file"}, {"k":"folder","path":"/x"}]}')).toEqual([
    'a',
    { k: 'folder', path: '/x' },
  ])
})

test('a long name keeps its start and its end on a chip', () => {
  expect(shortName('report.docx')).toBe('report.docx')
  const long = `${'brand-guidelines-'.repeat(5)}final.pdf`
  const short = shortName(long)
  expect(short.length).toBe(47)
  expect(short.startsWith('brand-guidelines-')).toBe(true)
  expect(short.endsWith('final.pdf')).toBe(true)
  expect(short).toContain('…')
})

test('the chip of a screenshot says the time that tells it from the others, any other picture its short name', () => {
  // macOS writes a narrow no-break space before AM.
  expect(pictureName('Screenshot 2026-12-17 at 9.46.38\u202fAM.png')).toBe('9.46.38\u202fAM')
  expect(pictureName('Screenshot 2026-12-17 at 9.46.38 AM (2).png')).toBe('9.46.38 AM (2)')
  expect(pictureName('Screen Shot 2021-01-02 at 10.11.12.png')).toBe('10.11.12')
  expect(pictureName('logo.png')).toBe('logo.png')
  const long = pictureName('a-very-long-name-of-a-picture-of-the-checkout.png')
  expect(long.length).toBeLessThanOrEqual(24)
  expect(long.endsWith('out.png')).toBe(true)
})
