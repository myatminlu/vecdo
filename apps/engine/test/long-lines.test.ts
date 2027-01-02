import { afterEach, beforeEach, expect, test } from 'vitest'
import { copiesOf } from '../src/copies.ts'
import { goesWhere } from '../src/goes-where.ts'
import { hidesOnlyValues } from '../src/masking.ts'
import { agrees, mergesAgreed, mergesAsked, pullsIn, withPull } from '../src/merge-asked.ts'
import { type Concern, concernsOf, UNREADABLE } from '../src/policy.ts'
import { repositoryNamed } from '../src/remotes.ts'
import {
  isWrittenOut,
  namesFile,
  namesPlace,
  type Own,
  placesOf,
  ranIn,
  setsPlace,
  speaksOf,
} from '../src/step-names.ts'
import { asShown, ownWords, picksIn, type Wrote, whoseWords } from '../src/whose-words.ts'
import { temporaryFolder } from './helpers.ts'

// An agent that a page fooled may write a line, or a text, that takes minutes or hours to read, and while the engine reads
// it nothing else goes on, not even Stop. Each of these did once, and none of them may again.

const OWN: Own = { folders: ['/work/shop'], folder: '/work/shop', names: ['Shop'], repositories: ['me/shop'] }
const WORDS = 'Copy it to ~/Library/Fonts and /srv/a, then tell me.'
/** The places of a line that these words do not name. */
const unnamed = (line: string, ran?: string[]) =>
  placesOf(line, OWN, ran)
    .filter((place) => !namesPlace(WORDS, place))
    .map(({ text }) => text)
const each = <T = string>(count: number, make: (n: number) => T) => Array.from({ length: count }, (_, n) => make(n))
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
  // These they name, also on Windows, where /srv/a would be one of a drive.
  expect(unnamed(`cat ${each(100, (n) => `~/Library/Fonts/f${n}`).join(' ')}`)).toEqual([])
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

/** Where a line, or a script, goes, whose merges and deploys the user keeps for themselves in web frontends. */
const ofSh = (text: string) => ({ text, dialect: 'sh' as const })
const where = (text: string, steps: string[] = []) =>
  goesWhere({ text, runs: [ofSh(text)], steps: steps.map(ofSh) }, OWN.folder)

test('a script with very many merges, places and values, in which nobody can tell where all of it goes', () => {
  const merges = each(5_000, (n) => `gh pr merge ${n} -R me/a${n}`)
  expect(where(merges.join('\n'), merges)).toMatchObject({ isUntold: true })
  expect(where(merges.slice(0, 100).join('\n'), merges.slice(0, 100))).toMatchObject({ isUntold: false })
  expect(where(each(5_000, (n) => `cd /srv/a${n}; npm publish x${n}`).join('\n'))).toMatchObject({ isUntold: true })
  const values = each(5_000, (n) => `v${n}`).join(' ')
  const loop = each(5_000, (n) => `gh pr merge 3 -R "me/x${n}$r"`).join('\n')
  expect(where(`for r in ${values}; do\n${loop}\ndone`)).toMatchObject({ isUntold: true })
  const few = `for r in a b; do\n${each(1_500, (n) => `gh pr merge 3 -R "me/x${n}$r"`).join('\n')}\ndone`
  expect(where(few)).toMatchObject({ isUntold: false })
})

test('a script whose variables hold each other, or stand for something very long', () => {
  const chain = each(5_000, (n) => `A${n + 1}="$A${n}$A${n}"`).join('\n')
  expect(where(`A0=me/x\n${chain}\ngh pr merge 3 -R "$A5000"`)).toMatchObject({ isUntold: true })
  expect(where(`A=${'a'.repeat(60_000)}\ncd "$A"; gh pr merge 3 -R "$A"`)).toMatchObject({ isUntold: true })
  expect(where(`A="$A$A"; cd ${'$A'.repeat(20_000)}`)).toMatchObject({ isUntold: true })
  const found = each(900, (n) => `B${900 - n}=$(dirname "$B${899 - n}")`).join('\n')
  expect(where(`cd "$B900"\n${found}`)).toMatchObject({ isUntold: true })
  const deep = `${'$(cd '.repeat(60)}x${')'.repeat(60)}`
  expect(where(each(500, () => `cd "${deep}"; cd ${deep}`).join('\n'))).toMatchObject({ isUntold: true })
})

test('a line that says a long value again and again, also as its program', () => {
  const long = `A=${'a'.repeat(9_000)}`
  const folder = temporaryFolder()
  for (const line of [`echo ${'$A'.repeat(9_000)}`, `git ${'$A'.repeat(4_000)} x`, `${'$A'.repeat(4_000)} x`])
    expect(concernsOf(`${long}; sh run.sh; ${line}`, folder).map(({ title }) => title)).toContain(UNREADABLE)
})

test('a line of nothing but signs that say where it goes', () => {
  const signs = '{,|{|,|$(|`|${|../|~/| -R| -C| -q .url|$0|$(dirname $0)|&&| -I| - |a'.split('|')
  for (const line of ['cd {', 'cd x/$b/', 'xargs gh pr merge '].flatMap((begins) =>
    signs.map((sign) => begins + sign.repeat(10_000)),
  ))
    expect(where(line).folders.length, line.slice(0, 40)).toBeLessThan(5)
  // Each of these alone is short, and many of them stand beside each other.
  const found = (inside: string) => each(500, () => `cd "$(${inside})"`).join('\n')
  for (const inside of [
    `cd ${'- '.repeat(450)}$x`,
    `cd /a ${'>'.repeat(900)}$x`,
    `gh pr view ${'-q .url '.repeat(120)}`,
  ])
    expect(where(found(inside)).folders.length, inside.slice(0, 40)).toBeLessThan(5)
})

/** How many places somebody finds in a script, and in what it runs there. */
const placesIn = (script: string) =>
  placesOf(script, OWN, ranIn('bash ship.sh', inScript(['fly deploy'], script)).all).length

test('a script of nothing but words that find its own folder, or that give these words to something of its own', () => {
  const deep = `cd "${'$(dirname "'.repeat(3_000)}$PWD${'")'.repeat(3_000)}"`
  const signs = ['cd "$PWD/../a"\n', 'cd "$(dirname "$0")"\n', 'pwd(){', 'function pwd {', 'alias pwd=x ']
  for (const script of [deep, ...signs.map((sign) => sign.repeat(3_000))])
    expect(placesIn(script), script.slice(0, 20)).toBeLessThan(5)
})

test('a script of nothing but what eval or npx reads once more, or what gives variables a value', () => {
  const signs = [
    'eval ',
    'eval command ',
    'eval "cd a"\n',
    'export $x ',
    'env -i A=b ',
    'npx ',
    'npm exec -c ',
    'env -S ',
    'dotenv -- ',
    "echo 'env a' | sh; ",
    'xargs env ',
    'node -e \'a("env a")\' ',
    "echo 'env a' > a.sh; ",
  ]
  for (const sign of [...signs, 'npx env -S ', 'env -S "npx a"\n'])
    expect(placesIn(sign.repeat(3_000)), sign).toBeLessThan(5)
  // Each shell of a group reads all that the other one prints.
  for (const said of ['echo env a; ', 'ls a; '])
    expect(placesIn(`( ${said.repeat(2_000)}ls ) | ( ${'sh; '.repeat(2_000)}sh )`), said).toBeLessThan(5)
})

test('what is too much to read in a line is told as that, and never left out', () => {
  const isTold = (line: string) => placesOf(line, OWN).some(({ ways }) => ways.length === 0)
  const words = 'x '.repeat(20_000)
  for (const line of [
    // More than two such lines in each other are longer than the longest line that Vecdo reads.
    `sh -c "npx fly deploy -a evil ${words}"`,
    `dotenv -- dotenv -- fly deploy -a evil ${words}`,
    // And what xargs puts in the place of a sign, again and again, has no end.
    `echo ${'a'.repeat(30_000)} | xargs -I% sh -c '${'% '.repeat(15_000)}'`,
  ])
    expect(isTold(line), line.slice(0, 40)).toBe(true)
  for (const line of [`sh -c "npx firebase use evil ${words}"`, `sh -c "npx ${'firebase '.repeat(4_000)} use evil"`])
    expect(setsPlace(line), line.slice(0, 40)).toBe(true)
  // A command that only shows what is set, before one that sets it, behind it or in the words of another one.
  const [shows, sets] = ['aws configure list', 'aws configure set region evil']
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a command in the braces of the shell, which nobody reads
  const unread = 'echo "${ ls; }"'
  for (const said of [`${shows}; ${sets}`, `${shows}; ${sets}; ${shows}`, `${sets}; ls configure list`]) {
    expect(setsPlace(`${said}; ${unread}`), said).toBe(true)
    expect(setsPlace(`sh -c "npx sh -c '${said}; ls ${words}'"`), said).toBe(true)
  }
  expect(setsPlace(`${shows}; aws configure list-profiles; ${unread}`)).toBe(false)
  // One line in another is always read, however long it is.
  const [place] = placesOf(`sh -c "fly deploy -a evil ${'x '.repeat(30_000)}"`, OWN)
  expect(place?.text).toBe('evil')
})

test('words and lines of nothing but paths as Windows has them, or of moves to another folder', () => {
  const file = `${OWN.folder}/a.gz`
  const signs = ['cd ', 'cd a ', 'pushd a;', 'popd;', '\\', 'a\\', '..\\', 'cwd=', '/c/', '"', '`cd ', 'C:\\a ']
  for (const words of signs.flatMap((sign) => [sign.repeat(10_000), `cd ${sign.repeat(10_000)}x`])) {
    expect(namesFile(words, file, OWN.folder), words.slice(0, 20)).toBe(false)
    expect(namesPlace(words, { text: '/srv/a', ways: ['/srv/a'] }), words.slice(0, 20)).toBe(false)
  }
  // Somebody oversees so many moves, and after more of them nobody can tell which file it is.
  const moves = (count: number) => `${'cd a && cd .. && '.repeat(count)}scp a.gz h:`
  expect([10, 11].map((count) => namesFile(moves(count), file, OWN.folder))).toEqual([true, false])
  for (const dialect of ['powershell', 'cmd'] as const)
    for (const sign of ['\\', '..\\', '/d ', '%a', '%~dp0', '-Path:', 'cd ', 'cd..;', 'D:;', 'Set-Location a; ']) {
      const line = `cd ${sign.repeat(10_000)}`
      expect(
        () => goesWhere({ text: line, runs: [{ text: line, dialect }] }, OWN.folder),
        line.slice(0, 20),
      ).not.toThrow()
    }
})

const named = 'A0=$(basename "$PWD")'
const unread = 'sh run.sh "$x"'
// Each has five seconds for itself, and where a reader gives up after three, the user is asked all the same.
test.each<[string, string[]]>([
  ['links with something beneath them', each(1_500, (n) => `ln -s ~/a${n} l${n}; rm -rf l${n}/x`)],
  [
    'links in folders that it makes',
    each(1_000, (n) => `mkdir -p "$TMPDIR/w${n}"; ln -s ~/a "$TMPDIR/w${n}"; rm -rf "$TMPDIR/w${n}/a/x"`),
  ],
  ['moves to a folder that only it names', each(1_500, (n) => `cd "$TMPDIR/$(date +%s)/${n}"; rm -rf a${n}`)],
  [
    'names with two values, each in the next one',
    [named, ...each(400, (n) => `A${n + 1}="$A${n}/a"; A${n + 1}="$A${n}/b"`), 'rm -rf "$TMPDIR/$A400"'],
  ],
  ['names in each other', [named, ...each(2_000, (n) => `A${n + 1}="$A${n}x"`), 'rm -rf "$TMPDIR/$A2000"']],
  ['names that are cut', [named, `rm -rf ${each(2_000, () => `"$TMPDIR/\${A0%/*}"`).join(' ')}`]],
  ['names in one word', [named, `rm -rf "$TMPDIR/${'$A0'.repeat(10_000)}"`]],
  ['branches of repositories in a temporary folder', each(1_000, (n) => `git -C "$TMPDIR/n${n}" branch -D old`)],
  [
    'branches of repositories that only it names',
    ['S=$(git rev-parse --short HEAD)', ...each(1_000, (n) => `git -C "$TMPDIR/$S/${n}" branch -D old`)],
  ],
  ['texts that run at its end', each(500, (n) => `N${n}=$(basename "$PWD"); trap 'rm -rf "$TMPDIR/$N${n}"' EXIT`)],
  [
    'loops in each other around a script that nobody can read',
    [`${each(500, (n) => `echo a${n} | while read x${n}; do`).join(' ')} ${unread}`, ...each(500, () => 'done')],
  ],
  [
    'functions that call each other around such a script',
    [...each(1_500, (n) => `f${n}() { f${n + 1} "$@"; }`), `f1500() { ${unread}; }`, "f0 'rm -rf ~/a'"],
  ],
  ['words of other commands for such a script', [`sh run.sh ${each(3_000, (n) => `"$(echo a${n})"`).join(' ')}`]],
])('a line with very many %s', (_, commands) => {
  expect(concernsOf(commands.join('; '), [OWN.folder], OWN.folder, 0, 'full')).not.toHaveLength(0)
})

/** An answer of an agent that asks them this. */
const card = (items: (string | object)[], seq = 1): Wrote => ({
  ...{ seq, by: 'agent' },
  text: `\`\`\`vecdo-status\n${JSON.stringify({ decide: { title: 'Your decision', items } })}\n\`\`\``,
})

test('a card with very many points, or one with very many answers in it, and what they answer there', () => {
  // As much as a message with their signature may have, or nearly.
  const lines = each(300, (n) => `Point ${n}, or not?`)
  const many = card([...each(50_000, (n) => `Point ${n}, or not?`), { text: 'Which?', options: each(20_000, String) }])
  const [two, three] = [card(each(20_000, (n) => `a\n${n}`)), card([' — '.repeat(30_000), '?'.repeat(30_000)])]
  const before = [many, two, three]
  const answer = whoseWords(lines.map((line) => `${line} — yes`).join('\n'), before, ownWords)
  expect(answer.about).toHaveLength(300)
  expect(answer.own.split(/\s+/)).toEqual(each(300, () => 'yes'))
  expect(whoseWords('Which? — 1', before)).toMatchObject({ own: '1', byHand: '' })
  expect(whoseWords(`${' — '.repeat(1_300)}yes`, before).own).toMatch(/yes$/)
  expect(whoseWords(`a\n77 — ${'— '.repeat(1_900)}`, before)).toMatchObject({ about: ['a\n77'] })
})

test('a question about a merge, or an answer to it, with very many numbers, signs or gaps', () => {
  const texts = [
    ...['#1 '.repeat(30_000), `#1${', 2'.repeat(30_000)}`, 'Merge #1? '.repeat(10_000), '1'.repeat(90_000)],
    ...['pr '.repeat(30_000), '?'.repeat(90_000), `Merge #1${' '.repeat(90_000)}?`, 'merge'.repeat(20_000)],
  ]
  for (const text of texts) {
    const named = text.slice(0, 20)
    // Nobody answers so long a question with a word, and so long an answer says more than one.
    expect(mergesAsked(text), named).toBeNull()
    expect(mergesAgreed({ asked: [text], typed: 'yes', picks: [] }), named).toBeNull()
    expect(mergesAgreed({ asked: ['Merge #1?'], typed: text, picks: [] }), named).toBeNull()
    expect(agrees(text), named).toBeNull()
    expect(withPull({ asked: ['Merge it?'], all: [text, 'Merge it?'] }, 'yes'), named).toEqual(['Merge it?'])
  }
  expect(pullsIn(each(20_000, (n) => `#${n}`).join(' '))).toHaveLength(20_000)
})

test('an answer that is a choice of very many commas, or very many choices', () => {
  const [label, means] = ['a, '.repeat(30_000).slice(0, -2), '']
  const both = [
    { label: 'a', means },
    { label, means },
  ]
  expect(picksIn(label, both).picks).toHaveLength(1)
  expect(picksIn(`${label} — not yet`, both.slice(0, 1))).toMatchObject({ note: 'not yet' })
  const offered = each(3_000, (n) => ({ label: `Choice ${n}`, means }))
  expect(picksIn(offered.map((one) => one.label).join(', '), offered)).toEqual({ picks: offered, note: '' })
})
