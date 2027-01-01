import { expect, test } from 'vitest'
import { isCommand, isInName, isOfFolder, valuesIn, waysOf } from '../src/line-values.ts'

// Where the variables of a word stand in it, and which words it may be then (line-values.ts). Nothing here is run.

/** The variables of a word, each with what is said of it beside its name. */
const seen = (word: string) =>
  valuesIn(word).map(({ name, as, isFolder, isName, isCut, instead }) => [
    name,
    as,
    [...(isFolder ? ['folder'] : []), ...(isName ? ['name'] : []), ...(isCut ? ['cut'] : [])].join(' '),
    instead,
  ])

test('each variable of a word is found, with what stands behind it', () => {
  for (const [word, those] of [
    ['go.sh', []],
    ['$A', [['A', '$A', '', '']]],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a variable of the shell
    ['${A}m', [['A', '${A}', '', '']]],
    ['$A/go.sh', [['A', '$A', 'folder', '']]],
    ['apps/$A', [['A', '$A', '', '']]],
    [
      '$A/$B',
      [
        ['A', '$A', 'folder', ''],
        ['B', '$B', '', ''],
      ],
    ],
    // After $ a number has one digit alone, and all words together have a sign of their own.
    ['$12', [['1', '$1', '', '']]],
    ['$@', [['@', '$@', '', '']]],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: variables of the shell
    ['${A:-go.sh}', [['A', '${A:-go.sh}', '', 'go.sh']]],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: variables of the shell
    ['${A%.ts}', [['A', '${A%.ts}', 'cut', '']]],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: variables of the shell
    ['${!A}', [['A', '${!A}', 'name', '']]],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: variables of the shell
    ['${A[@]}', [['A', '${A[@]}', 'cut', '']]],
  ] as const)
    expect({ word, those: seen(word) }).toEqual({ word, those })
})

test('a word is each that its variables make of it, and stays as it is written where nobody can tell', () => {
  const known: Record<string, string[]> = {
    A: ['a', 'b'],
    B: ['c'],
    MANY: Array.from({ length: 21 }, (_, n) => `m${n}`),
  }
  for (const [word, ways] of [
    ['go.sh', ['go.sh']],
    ['$A/$B.sh', ['a/c.sh', 'b/c.sh']],
    ['$A$A', ['aa', 'ab', 'ba', 'bb']],
    ['$B/$NOBODY', ['c/$NOBODY']],
    // More than anybody looks through.
    ['$MANY', ['$MANY']],
    ['x/$MANY/$B', ['x/$MANY/$B']],
  ] as const)
    expect({ word, ways: waysOf(word, ({ name }) => known[name] ?? null) }).toEqual({ word, ways })
})

test('whether a value or a command is all of a word, a folder in it, or a part of its last name', () => {
  for (const word of ['$(cat list)', '$(cat "$(ls)")', '`cat list`', '$()'])
    expect([word, isCommand(word)]).toEqual([word, true])
  for (const word of ['go.sh', '$A', '$(a).$(b)', '$(a).sh', '`a`.`b`', '`', '$(', "$(echo ')')"])
    expect([word, isCommand(word)]).toEqual([word, false])
  for (const word of ['$(dirname "$0")/go.sh', '`pwd`/a/go.sh']) expect([word, isOfFolder(word)]).toEqual([word, true])
  for (const word of ['$(cat a/list)', '$(pwd)', 'a/$(date).sh', '`cat a/list`'])
    expect([word, isOfFolder(word)]).toEqual([word, false])
  for (const word of [
    ...['$A.sh', 'a$A', 'a/$A', '$A/$B', '$A$B', '--import=./$A.mjs', '$(date).sh', 'a/$(date)', '$(pwd)/$A.sh', 'x$@'],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a variable of the shell
    '${A%.md}.sh',
  ])
    expect([word, isInName(word)]).toEqual([word, true])
  for (const word of ['go.sh', '$A', '$@', '$A/go.sh', '$(cat a)', '$(echo $A)', '$(dirname "$0")/go.sh', '~/a.sh'])
    expect([word, isInName(word)]).toEqual([word, false])
})
