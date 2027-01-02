import { expect, test } from 'vitest'
import { bareAwk, piecesOfAwk, startedByAwk } from '../src/awk-code.ts'

// Code of awk, as awk itself parts it: what is a text, a pattern or a division, and which commands it gives a shell. The
// code is only read here, and nothing of it runs.

test('texts, patterns and comments are told apart from the code between them', () => {
  for (const [code, bare] of [
    ['{ print $1 }', '{ print $1 }'],
    ['/^(GET|POST) \\//{n++} END{print n+0}', '//{n++} END{print n+0}'],
    ['$1 ~ /a|b/ && $2 !~ /c/ { print "x | y" }', '$1 ~ // && $2 !~ // { print "" }'],
    ['{ print $1 / 2, $2/3, a[1]/2, f(x)/2, "a"/1, n++/2 }', '{ print $1 / 2, $2/3, a[1]/2, f(x)/2, ""/1, n++/2 }'],
    ['BEGIN { x = "a\\"b" } # | system("x")\n{ print }', 'BEGIN { x = "" } \n{ print }'],
    ['{ split($0, a, /[;|]/); print \\\n a[1] }', '{ split($0, a, //); print   a[1] }'],
    // The ] right at the beginning is one of its letters.
    ['/[]|]/ { print }', '// { print }'],
  ] as const)
    expect([code, bareAwk(code)]).toEqual([code, bare])
  expect(piecesOfAwk('{print "a" /b/}')).toBeDefined()
})

test('where each awk may end a text or a pattern otherwise, nobody can tell what is code', () => {
  for (const code of [
    // A / in [ … ] ends the pattern for one awk and not for another.
    '/[/]/ { print }',
    'if (x) /a/ { print }',
    '{ print /a/ }',
    '{ print "a\n" }',
    '/a\nb/',
    '{ print "a',
    '/[]/ { print }',
  ])
    expect([code, piecesOfAwk(code)]).toEqual([code, null])
})

test('the commands that it gives a shell are told, each that stands there as a text alone', () => {
  for (const [code, lines] of [
    ['/GET|POST/ { n[$1]++ } END { for (x in n) print n[x], x | "sort -nr | head -5" }', ['sort -nr | head -5']],
    ['{ print | "sort"; close("sort") }', ['sort']],
    ['BEGIN { "date +%s" | getline now; print now }', ['date +%s']],
    ['BEGIN { while ("ls /srv" | getline line) n++; print n }', ['ls /srv']],
    ['{ print |& "cat" }', ['cat']],
    ['{ printf "%s\\n", $0 | "sh -c \\"cat\\"" }', ['sh -c "cat"']],
    ['$1 > 5 || $2 == "a|b" { print "a | b" }', []],
    ['{ print $1 }', []],
  ] as const)
    expect([code, startedByAwk(code)]).toEqual([code, lines])
})

test('and of one that may start something else than stands there nobody says that these are all', () => {
  for (const code of [
    // By a word of its own, from a value, or put together.
    ...['{ system("ls") }', '{ system ("ls") }', '{ system($0) }', '{ print | $1 }', '{ cmd = "ls"; print | cmd }'],
    ...[
      '{ print | "sort " $1 }',
      '{ print | "sort" x }',
      '{ "ls " $1 | getline }',
      '{ x "ls" | getline }',
      '{ $0 | getline }',
    ],
    ...['{ print | ("sort") }', '{ "ls" | getline; $1 | getline }', '{ print | "a\\x41" }'],
    // Other code that it loads, or calls by a name that it makes.
    ...['@include "x"\n{ print }', '@load "x"', '{ f = "sys" "tem"; @f("ls") }'],
    // Where nobody can tell what is code.
    ...['{ print /a/ | "x" }', '/[/]/ | "x"'],
  ])
    expect([code, startedByAwk(code)]).toEqual([code, null])
})

test('it is quick, also with code that is made to be slow', () => {
  for (const code of ['(', ')', '"a" | ', '/a/ ', '| ', 'a /', '[/', '\\'].map((part) => part.repeat(20_000))) {
    const began = performance.now()
    startedByAwk(code)
    expect(performance.now() - began).toBeLessThan(4_000)
  }
})
