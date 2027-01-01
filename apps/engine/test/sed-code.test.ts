import { describe, expect, test } from 'vitest'
import { concernsOf, forReadOnlyTurns } from '../src/policy.ts'
import { codeOfSed, ranBySed } from '../src/sed-code.ts'

describe('which words of sed are its code', () => {
  const PICKER = 'apps/web/src/components/purchases/order-item-picker.tsx'

  test.each([
    [['-n', '1,20p', PICKER], ['1,20p']],
    [['-n', '-e', 'p', '-e', 'q', PICKER], ['p\nq']],
    [['-ne', 'p', PICKER], ['p']],
    [['-ep', PICKER], ['p']],
    [['--expression=p', PICKER], ['p']],
    [['--expression', 'p', PICKER], ['p']],
    // The beginning of an option is that option where no other one begins so.
    [['--exp', 'p', PICKER], ['p']],
    [['--e=p', PICKER], ['p']],
    [['-l', '5', 'p', PICKER], ['p']],
    [['-l5', 'p', PICKER], ['p']],
    [['--line-length', '5', 'p', PICKER], ['p']],
    [['--line-length=5', 'p', PICKER], ['p']],
    // Behind -i stands the ending of the copies, also when it is an e.
    [['-ie', 's/a/b/', PICKER], ['s/a/b/']],
    [['-ni.bak', 's/a/b/', PICKER], ['s/a/b/']],
    [['--in-place=.bak', 's/a/b/', PICKER], ['s/a/b/']],
    // Options may stand behind the files, and after -- no word is one.
    [[PICKER, '-n'], [PICKER]],
    [['-n', '--', '-p', PICKER], ['-p']],
    [['-', 'x'], ['-']],
  ])('of %j', (words, codes) => {
    expect(codeOfSed(words)).toEqual({ codes, files: [] })
  })

  test('a file of code is named, and what stands beside it is no code', () => {
    expect(codeOfSed(['-nf', 'a.sed', PICKER])).toEqual({ codes: [], files: ['a.sed'] })
    expect(codeOfSed(['-fa.sed', '-e', 'p', PICKER])).toEqual({ codes: ['p'], files: ['a.sed'] })
    expect(codeOfSed(['--file=a.sed', '--file', 'b.sed', PICKER])).toEqual({ codes: [], files: ['a.sed', 'b.sed'] })
    expect(codeOfSed(['--fi=a.sed', PICKER])).toEqual({ codes: [], files: ['a.sed'] })
  })

  test('where the first word may be no code, the next one counts as well', () => {
    expect(codeOfSed(['-i', '', 's/a/b/', PICKER]).codes).toEqual(['', 's/a/b/'])
    expect(codeOfSed(['-i', '.bak', 's/a/b/', PICKER]).codes).toEqual(['.bak', 's/a/b/'])
    expect(codeOfSed(['$OPTIONS', 's/a/b/', PICKER]).codes).toEqual(['$OPTIONS', 's/a/b/'])
    // And a word before the first -e, which is the code where the shell says POSIXLY_CORRECT.
    expect(codeOfSed(['1e date', '-e', 'p', PICKER]).codes).toEqual(['p', '1e date'])
  })
})

describe('what code of sed runs', () => {
  test.each([
    // Nothing, however many an e there are.
    ['s/e/e/', []],
    ['/e/d', []],
    ['/a;e date/d', []],
    ['s|a|;e date|', []],
    ['y/e;/;e/', []],
    ['a e date', []],
    ['a\\\ne date', []],
    ['a one\\\ne date', []],
    ['a\\ one\\\ne date', []],
    ['# e date', []],
    ['r e date', []],
    [':e;s/a/b/;te', []],
    ['p;be', []],
    ['s/[/]e/x/;s/[^/]*$//', []],
    ['s/[]/]e/x/', []],
    ['s/[[:alpha:]/]e/x/', []],
    ['s/a/b/w e', []],
    ['$!N;P;D', []],
    ['1!G;h;$!d', []],
    ['/a/,/b/{/b/!p;}', []],
    ['0~3p;5,+2d;/x/,~4s/a/b/2g', []],
    ['$a\\', []],
    ['\\|a|Id', []],
    ['p}', []],
    // A command for the shell, wherever it stands.
    ['e date', ['date']],
    ['1edate', ['date']],
    ['1e/tmp/go.sh', ['/tmp/go.sh']],
    ['$!e date', ['date']],
    ['/x/Ie date', ['date']],
    ['\\;a;e date', ['date']],
    ['1~2e date', ['date']],
    ['/a/,+3 e date', ['date']],
    ['p;e date', ['date']],
    ['{p;{e date\n}}', ['date']],
    ['a one\ne date', ['date']],
    // The second \ is the text, and does not take the end of the line along.
    ['a\\\\\ne date', ['date']],
    ['r file\ne date', ['date']],
    [':a;e date', ['date']],
    ['#\ne date', ['date']],
    ['}e date', ['date']],
    ['s/[/]/x/;e date', ['date']],
    // Up to the end of its line, also over several ones.
    ['e date; id', ['date; id']],
    ['e\\\ndate', ['date']],
    ['e date\\\nid', ['date\nid']],
    // What s puts in the place of the whole line.
    ['s/.*/date/e', ['date']],
    ['s,^.*$,date /x,ge', ['date /x']],
    ['s/.*/date\\/x/ e', ['date/x']],
    ['s\\.*\\date\\e', ['date']],
    ['s/.*/date/ew file', ['date']],
    ['s/.*/echo &/e', ['echo $CODE']],
    ['s/.*/\\x67it/e', ['$CODE67it']],
    // What stands in the line that is read nobody knows: one that e has no words for, and the rest of one that s changes.
    ['e', ['$CODE']],
    ['1e', ['$CODE']],
    ['e\\', ['$CODE']],
    ['p;e\np', ['$CODE']],
    ['s/#//e', ['', '$CODE']],
    ['s/a/date/e', ['date', '$CODE']],
    ['s/.*/date/2e', ['date', '$CODE']],
    ['s/.*/date/Me', ['date', '$CODE']],
    ['s//date/e', ['date', '$CODE']],
  ])('%j', (code, lines) => {
    expect(ranBySed(code)).toEqual(lines)
  })

  test('where the letter that ends a pattern stands in […] or behind \\c, each version of sed counts', () => {
    expect(ranBySed('s/[/]/date/e;s/a/b/')).toEqual(['date', '$CODE'])
    // An older one ends the pattern at that letter.
    expect(ranBySed('s/[/date/e')).toEqual(['date', '$CODE'])
    expect(ranBySed('s/\\c/a/date/e')).toEqual(['date', '$CODE'])
    expect(ranBySed('s/\\c/date/e')).toEqual(['date', '$CODE'])
  })

  test('where the shell fills something in, a command counts wherever one may begin', () => {
    for (const code of [`$A,\${B}p;1e date`, 's/a/$B;1e date', 's/$A/;1e date', `\${A}e date`])
      expect(ranBySed(code), code).toContain('date')
    expect(ranBySed('s/a/b/$FLAGS')).toEqual(['$CODE'])
    for (const code of [`\${A},\${B}p`, 's|$A|$B|g', 's/^/$(date) /', '$A']) expect(ranBySed(code), code).toEqual([])
  })

  test('a long text is read once, whatever stands in it', { timeout: 5_000 }, () => {
    for (const piece of [';', '{', ';a', ';e x', ';s/', ';/x', '[', 's/[', '\\c', ';s/a/b/', '$A;s/a/b', '1,']) {
      const code = piece.repeat(Math.floor(64_000 / piece.length))
      expect(Array.isArray(ranBySed(code))).toBe(true)
    }
  })
})

describe('sed in a turn that may only look', () => {
  const FOLDER = '/srv/work/shop'
  const runs = (line: string) => forReadOnlyTurns(line, FOLDER)

  test('it reads files, whatever they are called', () => {
    for (const file of [
      'apps/web/src/components/purchases/order-item-picker.tsx',
      'src/services/orders/reserve.ts',
      'scripts/e2e/start.mjs',
      'docs/blueprint/05-database-schema.md',
      'packages/shared/src/schemas/e.ts',
    ]) {
      expect(runs(`sed -n '1,80p' ${file}`), file).toBe(true)
      expect(runs(`sed -n '/model Order /,/^}/p' ${file} | head -40`), file).toBe(true)
      expect(runs(`git show HEAD:${file} | sed -n '10,20p'; sed -n 5p ${file}`), file).toBe(true)
      expect(runs(`for f in ${file}; do echo "== $f"; sed -n '1,40p' "$f"; done`), file).toBe(true)
    }
    expect(runs("git log --oneline | sed -e 's/^/  /' -e '5q'")).toBe(true)
    expect(runs(`sed -n "\${A},\${B}p" src/a.ts`)).toBe(true)
  })

  test('what it lets run counts as before', () => {
    for (const line of [
      "sed -n '1e ssh prod uptime' a.txt",
      "sed -n '1essh prod uptime' a.txt",
      "sed 's/.*/ssh prod uptime/e' a.txt",
      "sed 's/x/y/e' a.txt",
      "sed -e p -e '$e git push' a.txt",
      "sed -n '1,3{e ssh prod uptime\n}' a.txt",
      'sed 1e/tmp/go.sh a.txt',
      "sed --exp='1e ssh prod uptime' a.txt",
      "sed '1e ssh prod uptime' -e p a.txt",
      "sed -i '' '1e ssh prod uptime' a.txt",
      "sed -n 'p;s/[/]/x/;e ssh prod uptime' a.txt",
      `sed -n "\${A}p;1e ssh prod uptime" a.txt`,
      "gsed -n '1e ssh prod uptime' a.txt",
      'sed -f not-there.sed a.txt',
    ])
      expect(runs(line), line).toBe(false)
  })
})

test('a command that sed runs is asked like one of the line', () => {
  const titles = (line: string) => concernsOf(line, '/srv/work/shop').map(({ title }) => title)
  for (const line of [
    "sed '1e git push origin main' a.txt",
    "sed '1egit push origin main' a.txt",
    "sed 's/.*/git push origin main/e' a.txt",
    "sed -e '1{p' -e 'e git push origin main' -e '}' a.txt",
  ])
    expect(titles(line), line).toContain('Push to the server?')
  // The rest of the line that it read runs as well, and that stands in a file.
  expect(titles("sed 's/#//e' a.txt")).not.toEqual([])
  expect(titles("sed 's/#//g' a.txt")).toEqual([])
})
