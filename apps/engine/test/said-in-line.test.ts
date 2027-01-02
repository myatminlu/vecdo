import { expect, test } from 'vitest'
import { SaidIn } from '../src/said-in-line.ts'
import { callsIn, ownWords } from '../src/shell.ts'

// Whether who reads a line sees in it all that a word may be. Only then what they say of it counts, so one that is taken
// for said although it is not would let them guess.

/** Whether all that rm gets stands in the line, with every folder to which it goes. */
function isSaid(line: string): boolean {
  const said = new SaidIn(line)
  const words = callsIn(line, 'sh')
    .filter((call) => call.words.includes('rm'))
    .flatMap((call) => ownWords(call).filter((word) => word !== 'rm' && !word.startsWith('-')))
  expect(words.length, line).toBeGreaterThan(0)
  return said.goesTo() !== null && words.every((word) => said.says(word))
}

test('a word is said where the line gives each of its variables a value, before it and for sure', () => {
  for (const line of [
    'rm -rf dist "$HOME/x" "$TMPDIR/y" "$PWD/z"',
    'ROOT=$PWD/web; rm -rf "$ROOT/dist"',
    'D="$(git rev-parse --show-toplevel)/dist"; rm -rf "$D"',
    'T=$(mktemp -d "$TMPDIR/x.XXXX"); rm -rf "$T"/*',
    `T="\${TMPDIR%/}"; rm -f "$T/shots/a.png"`,
    'D=$(mktemp -d) && cd "$D" && git init -q && rm -rf x',
    `for f in a b; do rm -rf "dist/\${f%.ts}"; done`,
    'for i in $(seq 1 3); do rm "part-$i.json"; done',
    'for i in 1 2 3; do (cd "$TMPDIR/$i" && rm -rf dist); done',
    `A=("$TMPDIR/a" "$TMPDIR/b"); rm -rf "\${A[@]}"`,
    'set -e; S=.context/shots; rm -rf "$S/fix" && cp -R "$S/new" "$S/fix"',
    'N="$(basename "$PWD" | tr a-z A-Z)"; rm -rf "/tmp/$N"',
    'F=$(echo x.ts | sed \'s/.ts$//\'); rm "$F"',
    'case "$1" in a) D=/tmp/a; rm -rf "$D";; esac',
    // What is a number whatever it is.
    'D=/tmp/a$((1+2)); E="/tmp/b$((3*4))"; rm "$E" "/tmp/c.$$" "/tmp/d-$RANDOM"',
    // The words with which the line calls its function.
    'f() { rm -rf "$1"; }; f "$TMPDIR/a"; f /tmp/b',
    'f() { local t=$1; rm -rf "$t"; }; f "$TMPDIR/a"',
    'outer() { inner "$1"; }; inner() { rm -rf "$1"; }; outer /tmp/a',
    // A program by a name that the line gives it, or by its path.
    'NODE=node; "$NODE" a.mjs; D=/tmp/a; rm -rf "$D"',
    '"$ANDROID_HOME/platform-tools/adb" devices; D=/tmp/a; rm -rf "$D"',
    'trap \'rm -rf /tmp/a\' EXIT; D=/tmp/a; rm -rf "$D"',
    'cp /dev/null "$TMPDIR/a"; D=/tmp/a; rm -rf "$D" 2>/dev/null',
    // It has none after that, which stands there too.
    'D=/tmp/a; rm -rf "$D"; unset D',
    'unset -v D E; D=/tmp/a; rm -rf "$D" "$E"',
    // What reads gives other names something, and what its options get is no name.
    'D=/tmp/a; read -r -p "$X" -t 5 E; rm -rf "$D"',
    'D=/tmp/a; mapfile -t -d "$X" E; rm -rf "$D"',
    'D=/tmp/a; printf -v E "%s" "$X"; set -eo pipefail; rm -rf "$D"',
    'f() { local D E=/tmp/a; D=$E/x; rm -rf "$D"; }; f',
    'D=/tmp/a; export D; readonly D; rm -rf "$D"',
  ])
    expect(isSaid(line), line).toBe(true)
})

test('what only the computer knows is not said', () => {
  for (const line of [
    'rm -rf "$ROOT/dist"',
    `rm -rf "\${ROOT:-$HOME/x}"`,
    `D=\${D:-/tmp/x}; rm -rf "$D"`,
    'D=$D/x; rm -rf "$D"',
    'rm -rf "$1"',
    'for d; do rm -rf "$d"; done',
    'D=$(cat where); rm -rf "$D"',
    'D=$(< where); rm -rf "$D"',
    'D=`cat x`; rm -rf "$D"',
    'D=$(pwd < x); rm "$D"',
    'D=$(sed 1q where); rm -rf "$D"',
    'D=$(echo a | sed 1q where); rm -rf "$D"',
    'D=$(readlink x); rm -rf "$D"',
    'D=$(git rev-parse --git-common-dir); rm -rf "$D"',
    'rm -rf $(find . -name dist)',
    `A=($(ls)); rm -rf "\${A[@]}"`,
    `mapfile -t A < list; rm -rf "\${A[@]}"`,
    'ls | while read -r d; do rm -rf "$d"; done',
    'getopts d: o; rm -rf "$OPTARG" "$o"',
    'cd "$ROOT" && rm -rf dist',
    'cd "$(cat where)"; rm -rf dist',
  ])
    expect(isSaid(line), line).toBe(false)
})

test('a value that may not be the one which stands in the line is not said', () => {
  for (const line of [
    // It comes later, or perhaps never.
    'rm -rf "$D/x"; D=/tmp/a',
    '[ -d a ] && D=/tmp/x; rm -rf "$D/x"',
    'D=/tmp/a & rm -rf "$D/x"',
    'D=/tmp/a | cat; rm -rf "$D/x"',
    '(D=/tmp/a); rm -rf "$D/x"',
    'D=/tmp/a true; rm -rf "$D/x"',
    'f() { rm -rf "$D/x"; }; D=/tmp/x; f',
    'f() { D=/tmp/a; }; f; rm -rf "$D"',
    // Something else gives it one as well.
    `D=/tmp/x; : "\${D:=$ROOT}"; rm -rf "$D"`,
    'printf -v D "%s" "$ROOT"; D=/tmp/a; rm -rf "$D"',
    'print -v D "$ROOT"; D=/tmp/a; rm -rf "$D"',
    'D=/tmp/a; wait -n -p D; rm -rf "$D"',
    'HOME=$(cat where); rm -rf "$HOME/a"',
    'D=/tmp/a; zstyle -s x y D; rm -rf "$D"',
    'trap \'D=/srv/x\' USR1; D=/tmp/a; rm -rf "$D"',
    'trap \'read D\' USR1; D=/tmp/a; rm -rf "$D"',
    'trap \'source env.sh\' USR1; D=/tmp/a; rm -rf "$D"',
    'declare -n D=ROOT; rm -rf "$D"',
    'D=/tmp/a; declare -n E=D; E=$(cat x); rm -rf "$D"',
    // By a name that is joined to its option, that is of a list, or that is one of several.
    ...['printf -vD', 'print -rvD', 'print -rv D', 'set -A D', 'set -AD', 'builtin printf -vD'].map(
      (gives) => `D=/tmp/a; ${gives} "$(cat x)"; rm -rf "$D"`,
    ),
    ...['read -aD', 'read -raD', "read 'D[0]'", 'mapfile -t D', 'sysread -cD', 'wait -npD', 'wait -np D'].map(
      (gives) => `D=/tmp/a; ${gives} < x; rm -rf "$D"`,
    ),
    'D=/tmp/a; zparseopts -aD x; rm -rf "$D"',
    'D=/tmp/a; for a D in 1 "$(cat x)"; do rm -rf "$D"; done',
    'D=/tmp/a; select D in a b; do rm -rf "$D"; done',
    // Which name that is does not stand there.
    'D=/tmp/a; export $(cat x); rm -rf "$D"',
    'N=D; D=/tmp/a; declare "$N=$(cat x)"; rm -rf "$D"',
    'f() { printf -v "$1" %s "$(cat x)"; }; D=/tmp/a; f D; rm -rf "$D"',
    'f() { read -r "$1" < x; }; D=/tmp/a; f D; rm -rf "$D"',
    `N=D; D=/tmp/a; : "\${(P)N::=$(cat x)}"; rm -rf "$D"`,
    // The shell gives it that by itself.
    'REPLY=/tmp/a; read < x; rm -rf "$REPLY"',
    'MAPFILE=/tmp/a; mapfile < x; rm -rf "$MAPFILE"',
    'D=/tmp/a; mapfile -C \'read D; true\' -c 1 E < x; rm -rf "$D"',
    `N=D; rm -rf "\${!N}"`,
    `D='$(cat x)'; rm -rf "\${D@P}"`,
    // What runs in the shell itself may do anything.
    'eval "$X"; D=/tmp/a; rm -rf "$D"',
    'source env.sh; D=/tmp/a; rm -rf "$D"',
    'X=read; $X D; D=/tmp/a; rm -rf "$D"',
    'X="read -r"; D=/tmp/a; $X D; rm -rf "$D"',
    'X=$(cat x); D=/tmp/a; $X D; rm -rf "$D"',
    'D=/tmp/a; $X D; rm -rf "$D"',
    'for X in read; do D=/tmp/a; $X D; rm -rf "$D"; done',
    // Who calls it, and with which words, does not all stand there.
    'f() { rm -rf "$1"; }; f "$ROOT"',
    'f() { rm -rf "$1"; }; ls | xargs -I{} bash -c "f {}"',
    'f() { rm -rf "$1"; }; trap "f /tmp/x" EXIT; f /tmp/a',
    'f() { set -- "$ROOT"; rm -rf "$1"; }; f /tmp/a',
    'function f { rm -rf "$1"; }; f /tmp/a',
    // A program by the name of one that only says what its words do.
    'rm -rf "$(f a)"; f() { cat where; }',
    'pwd() { cat where; }; D=$(pwd); rm -rf "$D"',
    'PATH=$PWD/bin:$PATH; D=$(date +%s); rm -rf "$D"',
  ])
    expect(isSaid(line), line).toBe(false)
})

test('a text that runs in the shell of a line has the variables of that line', () => {
  const inside = (line: string, text: string, word: string) => new SaidIn(text, new SaidIn(line)).says(word)
  const text = 'rm -rf "$D"'
  const trap = `trap '${text}' EXIT`
  expect(new SaidIn(text).says('$D')).toBe(false)
  expect(inside(`D=$(mktemp -d)/a; ${trap}; ls`, text, '$D')).toBe(true)
  // Here it is set after that, and there by nobody.
  expect(inside(`${trap}; D=$(mktemp -d)/a`, text, '$D')).toBe(false)
  expect(inside(`${trap}; ls`, text, '$D')).toBe(false)
  expect(inside(`D=$(cat where); ${trap}`, text, '$D')).toBe(false)
  expect(inside(`eval "$X"; D=/tmp/a; ${trap}`, text, '$D')).toBe(false)
  // Its own value counts there, and not that of the line.
  expect(inside(`D=/tmp/a; trap 'D=$(cat where); ${text}' EXIT`, `D=$(cat where); ${text}`, '$D')).toBe(false)
})

test('with what a path may begin is told by all values that the line gives its first variable', () => {
  const known = (name: string) => (name === 'HOME' ? '/home/mia' : name === 'PWD' ? '/work/shop' : '/tmp/own')
  const begins = (line: string, word: string) =>
    new SaidIn(line).beginnings(word, known)?.map(({ path, isBare }) => `${path}${isBare ? ' bare' : ''}`)
  expect(begins('rm -rf "$HOME/a" "$TMPDIR/b" "$PWD/c" ~/d', '$HOME/a')).toEqual(['/home/mia/a'])
  expect(begins('D=~/a; E=$D/b; rm -rf "$E/c"', '$E/c')).toEqual(['~/a/b/c'])
  // Where a command prints nothing, or nobody gave it a value, the rest begins at the top of the disk.
  expect(begins('D=$(date +%s); rm -rf "$D/a"', '$D/a')).toEqual(['/a bare'])
  expect(begins('D=$(mktemp -d)/b; rm -rf "$D"/*', '$D/*')).toEqual(['/b/* bare'])
  expect(begins('rm -rf "$D/"*', '$D/*')).toEqual(['/* bare'])
  // So it does after the line took its value away, or gave a name of its own none.
  expect(begins('D=/srv/a; unset D; rm -rf "$D"/*', '$D/*')).toEqual(['/srv/a/*', '/* bare'])
  expect(begins('D=/srv/a; f() { local D; rm -rf "$D"/*; }; f', '$D/*')).toEqual(['/srv/a/*', '/* bare'])
  // What stands behind that is a name, or nothing where it may have none.
  expect(begins('for d in a b; do rm -rf "/srv/$d/c"; done', '/srv/$d/c')).toEqual(['/srv/x/c'])
  expect(begins('X=$(date); rm -rf "/srv/$X"', '/srv/$X')).toEqual(['/srv/'])
  // Each value of it, and those of a list and of the words that a function gets.
  expect(begins('for d in /a ~/b; do rm -rf "$d/c"; done', '$d/c')).toEqual(['/a/c', '~/b/c'])
  expect(begins(`A=(/a "$HOME/b"); rm -rf "\${A[@]}"`, `\${A[@]}`)).toEqual([' bare', '/a', '/home/mia/b'])
  expect(begins('f() { rm -rf "$2/c"; }; f ~/a /b', '$2/c')).toEqual(['/b/c'])
  expect(begins('f() { shift; rm -rf "$1/c"; }; f ~/a /b', '$1/c')).toEqual(['/c bare', '~/a/c', '/b/c'])
  // The folder around another one, and what its braces take away.
  expect(begins('W=$(dirname "$PWD"); rm -rf "$W/a"', '$W/a')).toEqual(['/work/a'])
  expect(begins('W=$(cd "$HOME/a" && pwd); rm -rf "$W"', '$W')).toEqual(['/home/mia/a'])
  expect(begins('T=$(git rev-parse --show-toplevel); rm -rf "$T/a"', '$T/a')).toEqual(['/work/shop/a', '/a bare'])
  expect(begins(`B=\${PWD%/*}; rm -rf "$B/a"`, '$B/a')).toEqual(['/work/a', '/a bare'])
  expect(begins(`B="\${X:-$HOME}"; rm -rf "$B/a"`, '$B/a')).toEqual(['/home/mia/a'])
  // Nobody can tell how these change it.
  for (const rest of ['//a/b', '^^', ':2', '%[a-z]*'])
    expect(begins(`D=/srv/a; rm -rf "\${D${rest}}/c"`, `\${D${rest}}/c`), rest).toBeUndefined()
})
