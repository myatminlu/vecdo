import { expect, test } from 'vitest'
import { type Chip, oneLineBreak, partsOf, textOf, withoutSigns } from '../src/renderer/composer/chips.ts'
import {
  chipInPlaceOf,
  chipsInPlace,
  inWords,
  LOOKED_THROUGH,
  notFound,
  secretsOfPaste,
} from '../src/renderer/composer/pasted-secrets.ts'

// What was pasted and looks like a password or a key becomes a chip in the composer, from the review of PR #201 (B4):
// the message never keeps the value, whatever line breaks it came with, however often it is there, and however many of
// them one paste has. The values are made of parts, so that no key of a known format is in the repository as it is.

const CHAT = '11111111-1111-4111-8111-111111111111'
const chip = (name: string): Chip => ({ k: 'secret', chatId: CHAT, name, path: `/data/secrets/${CHAT}/${name}` })
const PEM = ['-----BEGIN OPENSSH PRIVATE KEY-----', 'b3BlbnNzaC1rZXk', 'AAAA', '-----END OPENSSH PRIVATE KEY-----']
const PASSWORD = ['Pa55', 'w0rd', '2026'].join('-')
const TOKEN = ['Ab12', 'cd34', 'ef56'].join('-')

/** The text of the composer after words were pasted into it, as the box takes them: `MessageEditor.take` and `insert`. */
const pastedInto = (before: string, clipboard: string) =>
  textOf(partsOf(before + oneLineBreak(withoutSigns(clipboard))))
const wordsOf = (text: string) => partsOf(text).filter((part) => typeof part === 'string')

test('a key with the line breaks of Windows is found in the message, and its chip takes its place', () => {
  for (const lineBreak of ['\r\n', '\r', '\n']) {
    const clipboard = `my key:${lineBreak}${PEM.join(lineBreak)}${lineBreak}`
    const text = pastedInto('Use this. ', clipboard)
    const [found, ...more] = secretsOfPaste(clipboard)
    expect(more).toEqual([])
    expect(found?.value).toBe(PEM.join('\n'))
    expect(inWords(text, found?.value ?? '')).toBe(true)
    const next = chipInPlaceOf(text, found?.value ?? '', chip('private-key'))
    expect(next.places).toBe(1)
    expect(partsOf(next.text)).toEqual(['Use this. my key:\n', chip('private-key'), '\n'])
    expect(next.text).not.toContain('b3BlbnNzaC1rZXk')
  }
})

test('a value that the message has more than once leaves none of them', () => {
  const folder: Chip = { k: 'folder', path: '/home/me/shop' }
  const text = textOf([
    `user: admin / password: ${PASSWORD} in `,
    folder,
    ` and again password: ${PASSWORD}, ${PASSWORD}`,
  ])
  const next = chipInPlaceOf(text, PASSWORD, chip('password'))
  expect(next.places).toBe(3)
  expect(partsOf(next.text)).toEqual([
    'user: admin / password: ',
    chip('password'),
    ' in ',
    folder,
    ' and again password: ',
    chip('password'),
    ', ',
    chip('password'),
  ])
  expect(wordsOf(next.text).join('')).not.toContain(PASSWORD)
  // Words that do not have it stay as they are, and say so.
  expect(chipInPlaceOf('nothing here', PASSWORD, chip('password'))).toEqual({ text: 'nothing here', places: 0 })
  expect(chipInPlaceOf(text, '', chip('password'))).toEqual({ text, places: 0 })
})

test('every secret of a paste is offered, each value once, and a later paste only with what is new', () => {
  const env = `DB_PASSWORD=${PASSWORD}\r\nAPI_TOKEN=${TOKEN}\r\nAGAIN=${PASSWORD}\r\n`
  const first = secretsOfPaste(env)
  expect(first.map(({ name }) => name)).toEqual(['db-password', 'api-token'])
  expect(first.map(({ value }) => value)).toEqual([PASSWORD, TOKEN])
  // The same paste again offers nothing; one with another secret offers that one.
  const offered = new Set(first.map(({ value }) => value))
  expect(secretsOfPaste(env, offered)).toEqual([])
  const other = ['Zx9', 'qw8', 'er7', 'ty6'].join('_')
  expect(secretsOfPaste(`DB_PASSWORD=${PASSWORD}\nADMIN_PASSWORD=${other}`, offered)).toEqual([
    { name: 'admin-password', value: other },
  ])
  expect(secretsOfPaste('just some words about a password')).toEqual([])
})

test('the chips of several secrets go into their places, the longest value first', () => {
  const longer = `${PASSWORD}-and-more`
  const text = pastedInto('', `DB_PASSWORD=${PASSWORD}\nAPI_TOKEN=${longer}\n`)
  const kept = [
    { value: PASSWORD, chip: chip('db-password') },
    { value: longer, chip: chip('api-token') },
    { value: TOKEN, chip: chip('gone') },
  ]
  const next = chipsInPlace(text, kept)
  expect(partsOf(next.text)).toEqual(['DB_PASSWORD=', chip('db-password'), '\nAPI_TOKEN=', chip('api-token'), '\n'])
  // One that the words no longer have is named, and never put in as if its value were gone.
  expect(next.missing).toEqual([{ value: TOKEN, chip: chip('gone') }])
  expect(notFound(['gone'])).toContain('Kept as gone. Its value was not found in the message any more')
  expect(notFound(['a', 'b'])).toContain('The values of a, b were not found in the message any more')
})

test('a value is looked for in the words alone, never in what a chip is written as', () => {
  const text = textOf(['see ', chip('stripe-test-key')])
  expect(inWords(text, 'stripe-test-key')).toBe(false)
  expect(inWords(text, 'see')).toBe(true)
  expect(inWords(text, '')).toBe(false)
  expect(chipInPlaceOf(text, 'stripe-test-key', chip('other')).places).toBe(0)
})

test('a paste longer than 64 KB is not looked through, so that it never holds the window up', () => {
  const line = `DB_PASSWORD=${PASSWORD}\n`
  expect(secretsOfPaste(line.repeat(100))).toHaveLength(1)
  const long = `${line}${'x'.repeat(LOOKED_THROUGH)}`
  const started = performance.now()
  expect(secretsOfPaste(long)).toEqual([])
  // A megabyte of words that all look like the start of a password, on one line, which took seconds to look through.
  expect(secretsOfPaste('a password='.repeat(100_000))).toEqual([])
  expect(performance.now() - started).toBeLessThan(1_000)
  expect(LOOKED_THROUGH).toBe(65_536)
})
