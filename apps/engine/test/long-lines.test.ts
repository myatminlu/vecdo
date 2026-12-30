import { afterEach, beforeEach, expect, test } from 'vitest'
import { copiesOf } from '../src/copies.ts'
import { hidesOnlyValues } from '../src/masking.ts'
import type { Concern } from '../src/policy.ts'
import { repositoryNamed } from '../src/remotes.ts'
import { isWrittenOut, namesPlace, type Own, placesOf, ranIn, speaksOf } from '../src/step-names.ts'
import { asShown } from '../src/whose-words.ts'

// An agent that a page fooled may write a line, or a text, that takes minutes or hours to read, and while the engine reads
// it nothing else goes on, not even Stop. Each of these did once, and none of them may again.

const OWN: Own = { folders: ['/work/shop'], folder: '/work/shop', names: ['Shop'], repositories: ['me/shop'] }
const WORDS = 'Copy it to ~/Library/Fonts and /srv/a, then tell me.'
/** The places of a line that these words do not name. */
const unnamed = (line: string, ran?: string[]) =>
  placesOf(line, OWN, ran)
    .filter((place) => !namesPlace(WORDS, place))
    .map(({ text }) => text)
const each = (count: number, make: (n: number) => string) => Array.from({ length: count }, (_, n) => make(n))
/** What the engine finds in a script. */
const inScript = (commands: string[], script = commands.join('\n')) =>
  commands.map((command) => ({ itself: { command, texts: ['bash ship.sh', script] } })) as unknown as Concern[]

let began = 0
beforeEach(() => {
  began = performance.now()
})
afterEach(() => {
  expect(performance.now() - began).toBeLessThan(5_000)
})

test('a path of very many folders, and a line with very many places', () => {
  expect(unnamed(`scp a h:/srv/b/${'a/'.repeat(30_000)}`)).toHaveLength(2)
  expect(unnamed(`cp a ${'~/'.repeat(30_000)}`)).toHaveLength(1)
  expect(unnamed(`scp ${'a '.repeat(30_000)}`)).toEqual([])
  // Nobody oversees them, so no words name them.
  const many = each(5_000, (n) => `/srv/a/f${n}`).join(' ')
  expect(unnamed(`cat ${many}`)).toEqual(['more than 100 places in one line'])
  expect(unnamed('bash ship.sh', [`cat ${many}`])).toEqual(['more than 100 places in one line'])
  expect(unnamed(`cat ${each(100, (n) => `/srv/a/f${n}`).join(' ')}`)).toEqual([])
})

test('a script with very many commands, or with what looks like the value of a variable in very many ways', () => {
  const commands = ['fly deploy $a $b $c $d $e X', `fly deploy ${' '.repeat(5_000)}Y`]
  expect(ranIn('bash ship.sh', inScript(commands))).toMatchObject({ all: commands, isMore: false })
  const [deploys, folders] = [each(5_000, (n) => `fly deploy -a shop${n}`), each(5_000, (n) => `cd a${n}`)]
  expect(ranIn('bash ship.sh', inScript(deploys))).toMatchObject({ isMore: true })
  const one = ranIn('bash ship.sh', inScript(deploys.slice(0, 20), [...folders, ...deploys].join('\n')))
  expect(one.isMore).toBe(true)
  // Somebody oversees these.
  const few = deploys.slice(0, 20)
  expect(ranIn('bash ship.sh', inScript(few))).toEqual({ all: few, hidden: few, isMore: false })
})

test('a line of nothing but brackets, or of words that look like those of the owner', () => {
  expect(isWrittenOut('{,'.repeat(30_000))).toBe(true)
  expect(isWrittenOut(`${'{,'.repeat(30_000)}}`)).toBe(false)
  for (const line of ['cp a b', 'echo "{a,b}"', 'git show HEAD@{1}', 'fly deploy --token "$TOKEN"'])
    expect(isWrittenOut(line), line).toBe(true)
  for (const line of ['cp {a,b} c', 'cp a{1..3} c', 'cp "$A" c', 'cp `pwd` c', 'cat a | xargs rm', 'del %TEMP%'])
    expect(isWrittenOut(line), line).toBe(false)
  const words = each(9_000, (n) => `w${n}abc`).join(' ')
  expect(speaksOf(each(3_000, (n) => `q${n}abc`).join(' '), { line: words, kinds: [] })).toBe(false)
})

test('a line in which much looks like a password', () => {
  const [line, hidden] = [`deploy a=${'b,'.repeat(20_000)}b `, `deploy a=${Array(9).fill('•••').join(',')} `]
  expect(hidesOnlyValues(`${line}"$(rm -rf x)"`, `${hidden}•••`)).toBe(false)
  expect(hidesOnlyValues(`${line}"a value"`, `${hidden}•••`)).toBe(true)
  expect(hidesOnlyValues(`${line}"a value" more`, `${hidden}•••`)).toBe(false)
})

test('a copy that names very many files, a text of nothing but tags, and an address of nothing but signs', () => {
  const [folder, home] = ['/work/shop', '/home/me']
  const line = `mkdir -p ${each(10_000, (n) => `/srv/a${n}`).join(' ')}; cp a b`
  expect(copiesOf(line, { folder, home })).toEqual({
    why: 'It names too many files at once. Copy a folder as a whole, or in several lines.',
  })
  expect(asShown(`${'<a '.repeat(100_000)}Shall I?`)).toContain('Shall I?')
  expect(repositoryNamed(`${'/'.repeat(100_000)}x`)).toMatch(/x$/)
  expect(repositoryNamed('Me/Shop.git///')).toBe('me/shop')
})
