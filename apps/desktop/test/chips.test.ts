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
  lookOf,
  outgoing,
  PLACE,
  partsOf,
  partsOfClip,
  pathOfSecret,
  plainOf,
  replaced,
  secretsOfOthers,
  shifted,
  shownOf,
  sliceOf,
  textOf,
  titledBy,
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

test('a file that stays where it is sends its whole path like a folder, and looks like a file', () => {
  const film: Chip = { k: 'folder', path: '/Users/me/Movies/match.mov', file: true }
  expect(partsOf(textOf(['Cut ', film]))).toEqual(['Cut ', film])
  // Only a clear yes makes it a file, wherever the chip comes from.
  expect(partsOfClip('{"version":1,"parts":[{"k":"folder","path":"/x","file":"yes"}]}')).toEqual([
    { k: 'folder', path: '/x' },
  ])
  expect([film, folder, file('a')].map(lookOf)).toEqual(['place', 'folder', 'file'])
  expect(outgoing(textOf(['Cut ', film, ' to a minute']))).toEqual({
    words: 'Cut /Users/me/Movies/match.mov to a minute',
    chips: [{ at: 4, length: 26, folder: film.path }],
    files: [],
    folders: [film.path],
  })
  // Without words of its own, a message with files says that it has files, also beside a folder.
  expect(outgoing(textOf([film]))).toMatchObject({ words: FILES_ONLY, chips: [], folders: [film.path] })
  expect(outgoing(textOf([folder, ' ', film])).words).toBe(FILES_ONLY)
  expect(plainOf([film], () => null, '/Users/me')).toBe('~/Movies/match.mov')
})

test('a new task is called after its words with the names of its chips, never with their whole paths', () => {
  const film: Chip = { k: 'folder', path: '/Users/me/Movies/2026/December/match.mov', file: true }
  expect(titledBy(textOf([' Cut ', film, ' to a minute\nand keep ', folder, ' ']))).toBe(
    'Cut match.mov to a minute\nand keep VECDO Software',
  )
  expect(titledBy(textOf([film, ' ']))).toBe(FILES_ONLY)
  expect(titledBy(textOf([folder]))).toBe(FOLDERS_ONLY)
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

  // A letter stays whole: in Burmese its vowels and signs are letters of their own, which would stand there alone.
  const film = 'မြန်မာ့ရိုးရာ သီချင်းဗီဒီယို - ရန်ကုန်မြို့ ဖျော်ဖြေပွဲ အပြည့်အစုံ မှတ်တမ်း ၂၀၂၆.mov'
  for (const words of [
    film,
    `x${film}`,
    `xx${film}`,
    `xxx${film}`,
    `${film}x`,
    `${'ဗုဒ္ဓ'.repeat(20)}.mov`,
    '🎬'.repeat(40),
  ]) {
    const [start = '', end = ''] = shortName(words).split('…')
    expect(words.startsWith(start) && words.endsWith(end) && start.length > 15 && end.length > 15).toBe(true)
    expect(/^[\p{M}\udc00-\udfff]/u.test(end), end).toBe(false)
    expect(/^[\p{M}\udc00-\udfff]/u.test(words.slice(start.length)), start).toBe(false)
    expect(start.endsWith('\u1039')).toBe(false)
  }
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
  const words = `the secret "stripe-test-key" (in ${secret.path}: use it only inside a command, straight from this file, and never print or write its value)`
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

test('a message of a secret alone is sent with it, and a secret of another task is found before it goes', () => {
  const [chatId, other] = ['44444444-4444-4444-8444-444444444444', '55555555-5555-4555-8555-555555555555']
  const secret = (of: string, name: string): Chip => ({
    k: 'secret',
    chatId: of,
    name,
    path: `/data/secrets/${of}/${name}`,
  })
  // It has no other place than the words, so they are not "Look at the attached files." nor nothing at all.
  const alone = outgoing(textOf([' ', secret(chatId, 'admin'), ' ']))
  expect(alone.words).toContain(`the secret "admin" (in /data/secrets/${chatId}/admin`)
  expect(alone.chips).toMatchObject([{ secret: 'admin' }])
  const text = textOf(['Use ', secret(chatId, 'admin'), ' and ', secret(other, 'db')])
  expect(secretsOfOthers(text, chatId)).toEqual(['db'])
  expect(secretsOfOthers(text, other)).toEqual(['admin'])
  expect(secretsOfOthers('Use admin', other)).toEqual([])
})

test('the chat makes the chip of a secret again from the words of its message, and Copy says it by its name', () => {
  const chatId = '44444444-4444-4444-8444-444444444444'
  const paths = [
    `/home/me/vecdo/secrets/${chatId}/stripe-test-key`,
    // A folder with a colon, brackets and the words of the end in its name, and one of Windows.
    `/home/me/my: (in x: use it only inside a command, straight from this file, and never print or write its value)/secrets/${chatId}/stripe-test-key`,
    `C:\\Users\\me\\vecdo\\secrets\\${chatId}\\stripe-test-key`,
  ]
  for (const path of paths) {
    const secret: Chip = { k: 'secret', chatId, name: 'stripe-test-key', path }
    const sent = outgoing(textOf(['Use ', secret, ' and ', { ...secret, name: 'db' }, ' for checkout']))
    const [first, second] = sent.chips
    const words = (chip: typeof first) => sent.words.slice(chip?.at, (chip?.at ?? 0) + (chip?.length ?? 0))
    expect(pathOfSecret(words(first), 'stripe-test-key')).toBe(path)
    expect(pathOfSecret(words(second), 'db')).toBe(path)
    // Never the path of another secret, nor of words that only look like it.
    expect(pathOfSecret(words(first), 'db')).toBeNull()
    expect(pathOfSecret(` ${words(first)}`, 'stripe-test-key')).toBeNull()
    expect(pathOfSecret(words(first).slice(0, -1), 'stripe-test-key')).toBeNull()
    // Copy under the message: what the chat shows, never where the file is.
    expect(shownOf(sent.words, sent.chips)).toBe('Use 🔑 stripe-test-key and 🔑 db for checkout')
    expect(shownOf(sent.words, sent.chips)).not.toContain('secrets')
  }
  expect(pathOfSecret('', 'x')).toBeNull()
  expect(
    pathOfSecret(
      'the secret "x" (in : use it only inside a command, straight from this file, and never print or write its value)',
      'x',
    ),
  ).toBeNull()
  // Files and folders stay as their words say; a chip that does not fit the words changes nothing.
  expect(shownOf('Read report.pdf in /Users/me/shop', [{ at: 5, length: 10, attachment: 'f1' }])).toBe(
    'Read report.pdf in /Users/me/shop',
  )
  expect(shownOf('short', [{ at: 2, length: 99, secret: 'x' }])).toBe('short')
  expect(shownOf('no chips', [])).toBe('no chips')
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
