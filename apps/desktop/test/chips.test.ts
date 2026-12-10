import { expect, test } from 'vitest'
import { FILES_ONLY, FOLDERS_ONLY } from '../src/renderer/composer/attachments.ts'
import {
  type Chip,
  chipsIn,
  clipOf,
  flatOf,
  forChat,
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
import { shortName } from '../src/renderer/composer/editor.ts'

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

test('a secret is a chip of its name: the agent reads where its file is, and the value is never in the words', () => {
  const chatId = '44444444-4444-4444-8444-444444444444'
  const secret: Chip = {
    k: 'secret',
    chatId,
    name: 'stripe-test-key',
    path: '/home/me/vecdo/secrets/x/stripe-test-key',
  }
  const text = textOf(['Use ', secret, ' for checkout'])
  expect(partsOf(text)).toEqual(['Use ', secret, ' for checkout'])
  const sent = outgoing(text)
  const words = `the secret "stripe-test-key" (in ${secret.path}: read the file when you need it, and never write its value)`
  expect(sent.words).toBe(`Use ${words} for checkout`)
  expect(sent.chips).toEqual([{ at: 4, length: words.length, secret: 'stripe-test-key' }])
  expect(sent.files).toEqual([])
  expect(sent.folders).toEqual([])
  // Other apps get its name; the composers of Vecdo get the chip, but only that of its own task.
  expect(plainOf(['Use ', secret], () => null, '/home/me')).toBe('Use 🔑 stripe-test-key')
  expect(partsOfClip(clipOf(['Use ', secret]))).toEqual(['Use ', secret])
  expect(forChat(['Use ', secret], chatId)).toEqual(['Use ', secret])
  expect(forChat(['Use ', secret, ' now'], '55555555-5555-4555-8555-555555555555')).toEqual(['Use stripe-test-key now'])
  expect(partsOfClip('{"version":1,"parts":[{"k":"secret","name":"x"}]}')).toEqual([])
})
