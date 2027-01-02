import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, test } from 'vitest'
import { concernsOf } from '../src/policy.ts'
import { givesNotes } from '../src/temporaries.ts'
import { temporaryFolder } from './helpers.ts'

// With Full access nothing holds a command, so what it deletes outside the folders of its task is asked. What it deletes
// in them, or in the temporary folders, is not, in all the ways in which agents write that. A place that the line does
// not say for sure is none of these.

// On each computer, as where a guard gives an agent one: in sh of Windows it is this one.
process.env.TMPDIR ??= process.platform === 'win32' ? '/tmp' : tmpdir()

const aboutDeleting = (line: string, folder: string) =>
  concernsOf(line, folder, folder, 0, 'full').filter(({ title }) => /^(Delete|Empty)/.test(title))

/** What is asked about deleting, with Full access. */
const deletesIn = (folder: string) => (line: string) => aboutDeleting(line, folder).map(({ title }) => title)

test('with Full access a task deletes in its own folders and the temporary ones without a question', () => {
  const folder = temporaryFolder()
  for (const name of ['apps', 'old', '.data']) mkdirSync(join(folder, name))
  const script = (name: string, text: string) => writeFileSync(join(folder, '.data', name), text)
  // As sh reads a path of Windows, where a backslash is none.
  const here = folder.replaceAll('\\', '/')
  script('env.sh', 'export MODE=test\n')
  script('a.sh', `. ./.data/env.sh\nd=${here}/.data/shots\nls "$d"\nrm -rf $d/open\n`)
  script('b.sh', 'rm -rf "$(dirname "$0")/out"\n')
  const asked = deletesIn(folder)
  for (const line of [
    'rm -rf old',
    // What it writes away is no file that goes.
    'rm old/a.txt 2>/dev/null',
    'rm -f old/a.txt > /dev/null 2>&1; ls',
    'rmdir old 2>/dev/null; ls',
    // A folder by a name that the line, or the guard, gives it.
    'cd "$TMPDIR" && rm walk.cjs && ls',
    'cd $TMPDIR/p3 && rm -rf prof && pwd',
    'cd "$TMPDIR/server/files" && find . -mindepth 1 -delete && ls',
    'D=/tmp/shop-1/review; cd $D && rm -f out.txt && ls',
    'D=/tmp/shop-1; cd "$D/review" && rm -f out.txt && ls',
    'rm -f /tmp/a.$$ /tmp/b.$$',
    // A function of the line that goes nowhere.
    's() { ls "$@"; }; cd /tmp/a; rm -rf b; s c',
    'run() { ls; }; (cd old && rm -rf a && ls)',
    // A script, also one that says from where it is where it works.
    'sh .data/a.sh',
    './.data/a.sh',
    'bash .data/b.sh',
  ])
    expect(asked(line), line).toEqual([])
})

test('where the line stands before it deletes is for who reads it, where only running it says that', () => {
  const folder = temporaryFolder()
  for (const name of ['apps', 'old', '.data']) mkdirSync(join(folder, name))
  const script = (name: string, text: string) => writeFileSync(join(folder, '.data', name), text)
  script('a.sh', 'cd "$(dirname "$0")/.."\nexport OUT=$PWD/.data/out\nrm -rf "$OUT" old\n')
  script(
    'b.sh',
    'ROOT="$(cd "$(dirname "$0")/.." && pwd)"\ncd "$ROOT" || exit 1\nold=apps/a.ts\nrm -f $old "$ROOT/b"\n',
  )
  for (const line of ['D=$(mktemp -d); cd "$D" && rm -rf a; ls', 'sh .data/a.sh', './.data/a.sh', 'bash .data/b.sh']) {
    const its = aboutDeleting(line, folder)
    expect(its.length, line).toBeGreaterThan(0)
    expect(
      its.every(({ untold }) => untold === true),
      line,
    ).toBe(true)
  }
})

test('the notes of a task are its own, and those of another one are not', () => {
  const folder = temporaryFolder()
  const asked = deletesIn(folder)
  expect(asked('rm -rf /srv/notes/one/wip; ls')).toEqual(['Delete files?'])
  givesNotes(folder, [resolve(folder, '/srv/notes/one')])
  expect(asked('rm -rf /srv/notes/one/wip; ls')).toEqual([])
  expect(asked('rmdir /srv/notes/one/wip && ls')).toEqual([])
  for (const line of ['rm -rf /srv/notes/two/wip', 'rm -rf /srv/notes/one/../two', 'rm -rf /srv/notes/one-more'])
    expect(asked(line), line).toEqual(['Delete files?'])
  expect(deletesIn(temporaryFolder())('rm -rf /srv/notes/one/wip')).toEqual(['Delete files?'])
})

test('what may be another place than the line seems to say is asked as before', () => {
  const folder = temporaryFolder()
  mkdirSync(join(folder, '.data'))
  writeFileSync(join(folder, '.data', 'up.sh'), 'cd "$(dirname "$0")/../../../../../../../.."\nrm -rf Users\n')
  writeFileSync(join(folder, '.data', 'moves.sh'), 'cd ~/Documents\ncd "$(dirname "$0")"\nrm -rf old\n')
  writeFileSync(join(folder, '.data', 'names.sh'), `sh -c 'rm -rf "$(dirname "$0")/x"' ~/Documents/y\n`)
  writeFileSync(join(folder, '.data', 'goes.sh'), 'D=$(cd ~/Documents && pwd)\nrm -rf "$D/x"\n')
  writeFileSync(join(folder, '.data', 'sets.sh'), 'D=~/Documents\n')
  const asked = deletesIn(folder)
  const code = "<<'EOF'"
  for (const line of [
    'rm -rf ~/a 2>/dev/null',
    // Each once: the file that it writes away is one that goes as well.
    'rm ~/a > ~/a',
    'rm -rf -- ~/a > /tmp/x',
    'cd $D; rm -rf b',
    'cd "$D" && rm -rf b',
    'D=~/Documents; cd $D && rm -f a',
    'D=/tmp/a; D=$HOME; cd $D; rm -rf b',
    'D=/tmp/a; read D < x; cd $D; rm -rf b',
    'for D in /tmp/a ~; do cd $D; rm -rf b; done',
    'export CDPATH=/; D=Users; cd $D && rm -rf b',
    'cd /tmp; cd ../Users; rm -rf b',
    'D=/tmp; cd $D/../Users; rm -rf b',
    // A function that goes somewhere, or a loop that goes further each time.
    's() { ls; }; cd ~/Documents; rm -rf b',
    's() { cd ~/Documents; }; s; rm -rf b',
    's() { cd ..; }; s; s; s; s; s; s; s; rm -rf b',
    'while true; do cd ..; rm -rf b; done',
    // A variable that may have another value there.
    'rm -rf "$D/b"',
    'D=/tmp/a & rm -rf "$D/b"',
    '(D=/tmp/a); rm -rf "$D/b"',
    '{ D=/tmp/a; } | cat; rm -rf "$D/b"',
    'if false; then D=/tmp/a; fi; rm -rf "$D/b"',
    'false && D=/tmp/a; rm -rf "$D/b"',
    'D=/tmp/a ls; rm -rf "$D/b"',
    'D=/tmp/a; f() { D=/; }; f; rm -rf $D/b',
    'D=/tmp/a; printf -v D /; rm -rf $D/b',
    'D=/tmp/a; declare -n E=D; E=/; rm -rf $D/b',
    `trap 'rm -rf "$D/x"' EXIT; D=/tmp/a; ls`,
    `T=/tmp/a\nread T ${code}\n/\nEOF\nrm -rf $T/b`,
    `T=/tmp/a; eval "$(python3 - ${code}\nprint('T=/')\nEOF\n)"; rm -rf $T/b`,
    // Nobody knows where a line without a script of its own is, and this script goes out of the task.
    'rm -rf "$(dirname "$0")/../../x"',
    'sh .data/up.sh',
    'sh .data/moves.sh',
    // A text that another shell runs has a $0 of its own.
    'sh .data/names.sh',
    'sh .data/goes.sh',
    // One that a file gives, which the line takes in, and one that is no variable.
    'D=/tmp/a; . ./.data/sets.sh; cd "$D"; rm -rf b',
    `cd ~/Documents; cd '$TMPDIR'; rm -rf b`,
    `cd ~/Documents; D=/tmp/a; cd '$D'; rm -rf b`,
  ])
    expect(asked(line), line).toContain('Delete files?')
})
