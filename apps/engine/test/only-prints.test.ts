import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, expect, test } from 'vitest'
import { concernsOf } from '../src/policy.ts'
import { temporaryFolder } from './helpers.ts'

// A script that a line only shows, or that stands beside a program that only prints, is still the one that Vecdo read,
// as the owner had to allow such lines again and again in a chat of This computer. Beside it what writes the script.

let folder = ''
beforeEach(() => {
  folder = temporaryFolder()
  mkdirSync(join(folder, 'scripts'))
  writeFileSync(join(folder, 'scripts', 'x.sh'), '#!/bin/sh\necho hello\n')
  writeFileSync(join(folder, 'list.txt'), 'a|b|c\n')
})
/** What is asked in a chat of This computer, where a script that Vecdo cannot read first is asked every time. */
const titles = (line: string) => [
  ...new Set(
    concernsOf(line, folder, folder, 0, true)
      .filter(({ told }) => !told)
      .map(({ title }) => title),
  ),
]
const RUN = 'bash scripts/x.sh'
const UNREADABLE = 'Run a script that Vecdo cannot read first?'

test('a program that only prints leaves the script that runs next as it was', () => {
  for (const line of [
    `sed -n '1,40p' scripts/x.sh`,
    `sed -n '/^usage/,/^}/p' scripts/x.sh`,
    `sed -E 's/a+/b/g; s/c/d/' scripts/x.sh | head -3`,
    `sed -e 's/hello/word/' scripts/x.sh`,
    `awk 'NR<5' scripts/x.sh`,
    `ls | awk '{print $1,$2}'`,
    `awk -F'|' -v n=3 'NR > n && $3 >= 5 {printf "%s %s\\n", $1, $2; next} {print}' list.txt scripts/x.sh`,
    `awk '{n[$1]++} END {for (k in n) if (n[k] > 1) print k, n[k]}' "$HOME/list.txt"`,
    'cut -d, -f1 scripts/x.sh',
    'tr a b < scripts/x.sh | rev',
    'date -r scripts/x.sh',
    'nl scripts/x.sh | tail -2',
    `sort -t'|' -k2,2 scripts/x.sh | uniq -c`,
    'sort --reverse -u scripts/x.sh list.txt',
    'uniq -c scripts/x.sh',
    'comm -12 scripts/x.sh list.txt',
    `jq -r --indent 2 '.a, .b' scripts/x.sh`,
    // More than one line, with what is compared after what is printed.
    `awk '{\n  print $1, $2 # a > b\n  if ($3 > 5) next\n  print "a > b;" $3 / 2, $4 / 2\n}' scripts/x.sh`,
    `awk '/[a-z]+"/ {print $1,$2} $2 ~ /b>/' scripts/x.sh`,
    `awk '{printf "%.1f %d\\n", ($1 + $2) / 1024 / 1024, a[$1] / 2} END {print n / NR}' list.txt`,
    `sed 's/[a-z/]*$//; s/[^]]/x/' list.txt | sed -n 's/[\\/]//p'`,
    'find scripts -name x.sh -newer list.txt',
    // Code of python that only reads, whatever it gets.
    `read x; python3 -I -c "import json,sys; print(sys.argv[1], len(json.load(sys.stdin)))" "$x"`,
  ])
    expect(titles(`${line}; ${RUN}`), line).toEqual([])
  const python = (code: string) => titles(`read x; python3 - "$x" <<'EOF'\nimport sys\n${code}\nEOF\n${RUN}`)
  expect(python('print(open(sys.argv[1]).read()[:80])')).toEqual([])
  expect(python(`open(sys.argv[1], 'a').write('b')`)).toContain(UNREADABLE)
  // Also where both run at once, so that nobody can tell which one ends first.
  expect(titles(`${RUN} & for i in 1 2; do (sleep $i) & done; wait; ls | awk '{print $1,$2}'`)).toEqual([])
})

test('what writes the script, or may, is no program that only prints', () => {
  for (const line of [
    `sed -i '' s/a/b/ scripts/x.sh`,
    'sed -i.bak s/a/b/ scripts/x.sh',
    'sed -ni p scripts/x.sh',
    'sed --in-place s/a/b/ scripts/x.sh',
    'sed --in-pl s/a/b/ scripts/x.sh',
    `sed -n 'w scripts/x.sh' list.txt`,
    `sed -n 's/a/b/w scripts/x.sh' list.txt`,
    `sed -e p -e 'w scripts/x.sh' list.txt`,
    `sed 's/[/]/x/w scripts/x.sh' list.txt`,
    `sed -n '/[/]/w scripts/x.sh' list.txt`,
    `sed '1e cp list.txt scripts/x.sh' list.txt`,
    // Neither what comes in, a file nor a variable says that it writes nothing.
    'read o; sed -n p $o scripts/x.sh',
    'read o; sed -n "$o" scripts/x.sh',
    'sed -n "$(cat list.txt)" scripts/x.sh',
    'sed -f list.txt scripts/x.sh',
    'xargs sed -n p < list.txt',
    'xargs sort < list.txt',
    `awk '{print > "scripts/x.sh"}' list.txt`,
    `awk '{print $2 >> "scripts/x.sh"}' list.txt`,
    `awk '{print | "tee scripts/x.sh"}' list.txt`,
    `awk '{system("cp list.txt scripts/x.sh")}' list.txt`,
    // Into a file that has its name from what is read.
    `awk '{print $2 > $1}' list.txt`,
    `awk '{f = $1 ".sh"; print $2 > f}' list.txt`,
    `awk '{printf("%s", $2) > ($1 ".sh")}' list.txt`,
    `awk '{print $1,\n  $2 > $1}' list.txt`,
    `awk '{print $1 | "cat"; print $2 > $1}' list.txt`,
    'awk "{print \\$2 > \\$1}" list.txt',
    'x=n; awk "{print \\$$x > \\$1}" list.txt',
    `awk '{print $1 \\\n  > $1}' list.txt`,
    // What looks like a text or a regular expression hides nothing.
    `awk '/"/ {print > $1} /"/' list.txt`,
    `awk '{x = 4 / 2; print $2 > $1; y = 4 / 2}' list.txt`,
    `awk '{print "a\\"" > $1 "\\""}' list.txt`,
    // Nor a / of which nobody can tell whether it divides.
    `awk '$/"/ {print > $1} /"/' list.txt`,
    `awk '{if (1) /"/; print > $1; /"/}' list.txt`,
    `awk '{n++ / 2; print $2 > $1; y = 4 / 2}' list.txt`,
    `awk '{x = (n) / 2; print $2 > $1; y = 4 / 2}' list.txt`,
    `awk '{x = 4 \\\n/ 2; print $2 > $1; y = 4 / 2}' list.txt`,
    `gawk '{switch ($1) {case /"/: print > $1; break; case /"/: x = 1}}' list.txt`,
    `awk '# note \\\n{print > $1}' list.txt`,
    `awk '{print $1,\r\n  $2 > $1}' list.txt`,
    `awk -i inplace '{print $1,$2}' scripts/x.sh`,
    `gawk -oscripts/x.sh '{print}' list.txt`,
    `gawk --pretty-print=scripts/x.sh '{print}' list.txt`,
    'awk "{print \\$1,\\$2 $(cat list.txt)}" scripts/x.sh',
    'awk -f list.txt scripts/x.sh',
    'sort -o scripts/x.sh list.txt',
    'sort -uo scripts/x.sh list.txt',
    'sort list.txt -oscripts/x.sh',
    'sort --output=scripts/x.sh list.txt',
    'sort --out scripts/x.sh list.txt',
    'uniq list.txt scripts/x.sh',
    'uniq -c list.txt scripts/x.sh',
    'find . -name list.txt -fprint scripts/x.sh',
    `find scripts -name x.sh -exec sed -i '' s/a/b/ {} +`,
    'ffprobe -o scripts/x.sh a.mp4',
    'cut -c1 list.txt > scripts/x.sh; echo',
    `read x; python3 -c "import sys; open(sys.argv[1], 'w').write('a')" "$x"`,
    'read x; python3 -c "import sys; print(sys.argv[$x])" "$x"',
    'read x; python3 - "$x" < list.txt',
    'read x; python3 -m json.tool list.txt "$x"',
    `read x; python3 -c "import os,sys; os.system(sys.argv[1])" "$x"`,
    `python3 -c "print(1)" > scripts/x.sh`,
    'cut -c1 list.txt | tee scripts/x.sh',
  ])
    expect(titles(`${line}; ${RUN}`), line).toContain(UNREADABLE)
})

// What a shell runs for each thing that comes in through xargs stands in its own line, which counts by itself.
test('a shell behind xargs writes what its line says, and nothing else', () => {
  const each = (line: string) => `printf '%s\\n' a b | xargs -P 4 -I{} bash -c '${line}' _ {}; ${RUN}`
  for (const line of ['echo "$1"', 'curl -s "https://a.example/?q=$1" | head -3', 'grep -c "$1" list.txt > /dev/null'])
    expect(titles(each(line)), line).toEqual([])
  const shown = `f() { cut -c1 "$1"; }; export -f f; ls | xargs -n1 bash -c 'f "$0"'; ${RUN}`
  expect(titles(shown)).toEqual([])
  // Also a script that does so, twice in a line.
  writeFileSync(
    join(folder, 'scripts', 'x.sh'),
    `q() { curl -s "https://a.example/?q=$1"; }\nexport -f q\nprintf '%s\\n' "$@" | xargs -P 6 -I{} bash -c 'q "$1"' _ {}\n`,
  )
  expect(titles(`${RUN} one two; ${RUN} three`)).toEqual([])
  for (const line of [
    'cp list.txt "$1"',
    'echo hi > "$1"',
    'curl -so "$1" https://a.example',
    'sed -i "" s/a/b/ "$1"',
    'cp list.txt scripts/x.sh',
    'curl -s "$1"',
    '{}',
    'echo {}; rm {}',
  ])
    expect(titles(each(line)), line).toContain(UNREADABLE)
  // Nor does the name of a function hide what it writes, or a program of the same name.
  for (const line of [
    'f() { cp list.txt "$1"; }; read x; f "$x"',
    'f() { "$@"; }; f cp list.txt scripts/x.sh',
    'read x; f "$x"',
    `f() { :; }; ls | xargs -n1 bash -c 'f "$0"'`,
  ])
    expect(titles(`${line}; ${RUN}`), line).toContain(UNREADABLE)
  expect(titles(`f() { head -1 "$1"; }; read x; f "$x"; ${RUN}`)).toEqual([])
  for (const line of ['xargs sh < list.txt', 'xargs -n1 sh -c < list.txt', `xargs sh -c 'cp list.txt "$0"' < list.txt`])
    expect(titles(`${line}; ${RUN}`), line).toContain(UNREADABLE)
})

// A name in a comment or in quotes makes no function, so the program of that name is itself, with all that it writes.
test('a function that a line only speaks of hides nothing of the program with its name', () => {
  expect(titles(`tar() { head -1 "$1"; }; tar list.txt; ${RUN}`)).toEqual([])
  for (const line of [
    `echo 'tar() { head -1 "$1"; }'; tar xf list.tar`,
    `echo "tar() { :; }" > /dev/null; tar xf list.tar`,
    '# tar() { head -1 "$1"; }\ntar xf list.tar',
    `cat <<'E'\ntar() { head -1 "$1"; }\nE\ntar xf list.tar`,
    'tar xf list.tar',
  ])
    expect(titles(`${line}\n${RUN}`), line).toContain(UNREADABLE)
})
