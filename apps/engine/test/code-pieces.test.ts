import { describe, expect, test } from 'vitest'
import { type Piece, PUT_IN, piecesOfPython, piecesOfScript } from '../src/code-pieces.ts'

// What is a name, a text and a sign in code: a text that only stands there has to stay one, however it is written.

/** The pieces of the code itself in one line: a name as it is, a text in «», anything else by its kind or its sign. */
const show = (pieces: readonly Piece[] | undefined): string =>
  (pieces ?? [])
    .map(({ kind, text }) =>
      kind === 'text'
        ? `«${text.replaceAll(PUT_IN, '$')}»`
        : kind === 'other'
          ? `#${text}`
          : kind === 'line'
            ? '/'
            : text,
    )
    .join(' ')
const script = (code: string) => piecesOfScript(code)?.map(show) ?? null
const python = (code: string) => piecesOfPython(code)?.map(show) ?? null

describe('JavaScript and TypeScript', () => {
  test('names, texts, numbers and signs', () => {
    expect(script(`run("git", ['log', "-3"], 1.5)`)).toEqual(['run ( «git» , [ «log» , «-3» ] , #1.5 )'])
    expect(script("a.b?.c;\nd = 'it\\'s'")).toEqual(["a . b ? . c ; d = «it's»"])
    expect(script('1..toFixed(2) + .5 + 0x1f')).toEqual(['#1. . toFixed ( #2 ) + #.5 + #0x1f'])
  })

  test('a comment is nothing, and a text keeps what looks like one', () => {
    expect(script("// run('x')\na /* run('y') */ b")).toEqual(['a b'])
    expect(script(`a = 'http://x/*'; b`)).toEqual(['a = «http://x/*» ; b'])
    expect(script("#!/usr/bin/env node\nrun('a')")).toEqual(['run ( «a» )'])
    expect(script('a /* never ends')).toBe(null)
  })

  test('letters that are written in another way are the letters that they stand for', () => {
    expect(script(`'\\x67it' + "\\u0067it" + '\\u{67}it' + '\\147it'`)).toEqual(['«git» + «git» + «git» + «git»'])
    expect(script(`'a\\\nb' + '\\0' + '\\n'`)).toEqual([`«ab» + «\0» + «\n»`])
    expect(script('String.raw`a\\x67` + `a\\x67`')).toEqual(['String . raw «a\\x67» + «ag»'])
  })

  test('what a text puts in is code of its own, also in one another', () => {
    expect(script(`\`a\${b('c')}d\``)).toEqual(['«a$d»', 'b ( «c» )'])
    expect(script(`\`a\${\`b\${c}\`}\` + d`)).toEqual(['«a$» + d', '«b$»', 'c'])
    expect(script(`\`\${{ a: 1 }}\``)).toEqual(['«$»', '{ a : #1 }'])
    expect(script(`\`\${a\``)).toBe(null)
    expect(script(`${'`${'.repeat(40)}a${'}`'.repeat(40)}`)).toBe(null)
  })

  test('a / begins a pattern or divides, by what stands before it', () => {
    expect(script(`a = /run('x')/g.test(b)`)).toEqual(['a = # . test ( b )'])
    expect(script(`if (a) /['"]/.exec(b)`)).toEqual(['if ( a ) # . exec ( b )'])
    expect(script("a = b / c; d = 'e' / 2")).toEqual(['a = b / c ; d = «e» / #2'])
    expect(script("(a + b) / c / 'd'")).toEqual(['( a + b ) / c / «d»'])
    expect(script("/a[/]'/.test(b)")).toEqual(['# . test ( b )'])
    expect(script("return /'/")).toEqual(['return #'])
    // Behind a } or ++ it may be either, and a pattern ends in its line.
    expect(script("a = {} / 'b' / 1")).toBe(null)
    expect(script('n++ / 2')).toBe(null)
    expect(script("a = /b\n'c'")).toBe(null)
  })

  test('what it cannot tell for sure it does not read', () => {
    for (const code of [
      "return <b>it's</b>",
      'a = <A x="1" />',
      '</b>',
      'a <!-- b',
      "'a",
      '"a\nb"',
      '`a',
      'a)',
      '(a',
      '(a]',
    ])
      expect(script(code), code).toBe(null)
    // A comparison and the types of TypeScript are none.
    expect(script('a < b && c > d')).toEqual(['a < b & & c > d'])
    expect(script('for (; i++ < 4; ) a()')).toEqual(['for ( ; i + + < #4 ; ) a ( )'])
    expect(script('const a = new Map<string, number>()')).toEqual(['const a = new Map < string , number > ( )'])
    expect(script('1 << 2')).toEqual(['#1 < < #2'])
  })
})

describe('Python', () => {
  test('names, texts and where a statement ends', () => {
    expect(python("import os\nos.system('git log')")).toEqual(['import os / os . system ( «git log» )'])
    expect(python("run(['git',\n  'log'])")).toEqual(['run ( [ «git» , «log» ] )'])
    expect(python("a = 'b' # run('c')")).toEqual(['a = «b»'])
    expect(python(`a = """b\n'c'"""`)).toEqual([`a = «b\n'c'»`])
  })

  test('letters that are written in another way, and a \\ that stays one', () => {
    expect(python(`'\\x67it' + '\\u0067it' + '\\U00000067it' + '\\147it'`)).toEqual(['«git» + «git» + «git» + «git»'])
    expect(python(`r'\\x67' + '\\d' + '\\a'`)).toEqual([`«\\x67» + «\\d» + «\u0007»`])
    // A letter by its name nobody looks up.
    expect(python(`'\\N{LATIN SMALL LETTER G}it'`)).toEqual(['«$it»'])
  })

  test('what a text puts in is code of its own', () => {
    expect(python("f'{rev}:a.ts'")).toEqual(['«$:a.ts»', 'rev'])
    expect(python("f'{{a}} {b!r:>10}'")?.[0]).toEqual('«{a} $»')
    expect(python("'{a}'")).toEqual(['«{a}»'])
  })

  test('code that Python may read in other letters than these it does not read', () => {
    expect(python('# coding: utf-7\na = 1')).toBe(null)
    expect(python('# coding: utf-8\na = 1')).toEqual(['/ a = #1'])
    expect(python('a = 1\0')).toBe(null)
    expect(python("a = 'b")).toBe(null)
  })
})

test('a long text is read once, whatever stands in it', { timeout: 5_000 }, () => {
  for (const piece of [
    "'",
    '"',
    '`',
    '`${',
    '/',
    '/a',
    '(',
    '{}',
    '\\',
    "'\\x67'",
    '<',
    'a ',
    '1.',
    '/*',
    '//',
    "f'{",
    '#',
  ]) {
    const code = piece.repeat(Math.floor(64_000 / piece.length))
    for (const read of [piecesOfScript, piecesOfPython]) {
      const pieces = read(code)
      expect(pieces === null || Array.isArray(pieces)).toBe(true)
    }
  }
})
