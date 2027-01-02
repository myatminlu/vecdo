import { mkdirSync, symlinkSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { concernsOf } from '../src/policy.ts'
import { temporaryFolder } from './helpers.ts'

// Where a command deletes is told by where its words lead on the disk, with each link on the way, and by all that the line
// gives its variables. Where Vecdo cannot follow that, but all of it stands in the line, who reads the line may tell it
// (`Concern.untold`), and never where Vecdo sees itself that it may be a place of the user.

// On each computer, as where a guard gives an agent one: in sh of Windows it is this one.
process.env.TMPDIR ??= process.platform === 'win32' ? '/tmp' : tmpdir()

const aboutDeleting = (line: string, folder: string, computer: boolean | 'full' = 'full') =>
  concernsOf(line, folder, folder, 0, computer).filter(({ title }) => /^(Delete|Empty)/.test(title))

/** What is asked about deleting, with Full access. */
const deletesIn = (folder: string) => (line: string) => aboutDeleting(line, folder).map(({ title }) => title)

/** Windows makes links only with a right of its own, and its shells have other names for folders. */
const notOnWindows = test.skipIf(process.platform === 'win32')

notOnWindows('where a link leads counts, and not how it is written', () => {
  const folder = temporaryFolder()
  for (const name of ['old', 'web']) mkdirSync(join(folder, name))
  symlinkSync(homedir(), join(folder, 'home'))
  symlinkSync(join(folder, 'old'), join(folder, 'web', 'near'))
  const asked = deletesIn(folder)
  for (const line of [
    // What is not there yet, what a pattern names, and all of it.
    ...['home/not-there', 'home/a/not-there', 'home/*', 'home/a*', 'home/', 'home/.'].map((path) => `rm -rf ${path}`),
    'rm -rf old ./web/../home/a',
    'for f in home/*.log; do rm "$f"; done',
    'cd home && rm -rf a',
    'cd home; rm -rf ./*',
    'find home/ -name x -delete',
    'find home/a -exec rm {} +',
    'shred home/a',
    'rmdir home/a',
    'rsync -a --delete old/ home/',
    // The system goes through it before it goes up again.
    'rm -rf home/../not-there',
    'D=home; rm -rf "$D/a"',
  ])
    expect(asked(line).length, line).toBeGreaterThan(0)
  // The link itself, which is the one of the task, and one that stays in its folders.
  for (const line of [
    'rm home',
    'rm -rf home old',
    'rm -f ./web/../home',
    'unlink home',
    'D=home; rm "$D"',
    'rm -rf web/near/*',
    'rm -rf web/near/',
    'rm -rf web/near/../not-there',
    'cd web/near && rm -rf a',
  ])
    expect(asked(line), line).toEqual([])
  // In a chat of This computer a link of its own folder leads out of it as well.
  const here = (line: string) => aboutDeleting(line, folder, true).length
  expect(here('rm -rf home/a')).toBe(1)
  expect(here('rm -rf home/*')).toBe(1)
  expect(here('rm home')).toBe(0)
})

notOnWindows('so does a link that the line makes first', () => {
  const folder = temporaryFolder()
  for (const name of ['old', 'web']) mkdirSync(join(folder, name))
  const asked = deletesIn(folder)
  for (const line of [
    'ln -s ~/Documents docs; rm -rf docs/a',
    'ln -s ~/Documents docs && rm -rf docs/*',
    'ln -sfn ~/Documents "$TMPDIR/docs"; rm -rf "$TMPDIR/docs/"',
    'L="$TMPDIR/shots"; ln -sfn ~/Pictures/shots "$L"; rm -f "$L"/*.png',
    'L="$TMPDIR/shots"; ln -sfn ~/Pictures/shots "$L"; for f in "$L"/*.png; do rm -f "$f"; done',
    'ln -s ~/Documents docs; cd docs && rm -rf a',
    // In a folder it has the name of what it leads to.
    'ln -s ~/Documents web; rm -rf web/Documents/a',
    'mkdir -p new/one; ln -s ~/Documents new/one; rm -rf new/one/Documents/a',
    'ln -s ~/Documents old/; rm -rf old/Documents/a',
    'ln -s ~/Documents; rm -rf Documents/a',
    // Where nobody can tell to what it leads.
    'ln -s "$(cat where)" docs; rm -rf docs/a',
    'ln -s "$ROOT" docs; rm -rf docs/a',
    // The words of a link that is not whole begin where it stands.
    'ln -s ../../../../../../../../../../../../srv docs; rm -rf docs/a',
  ])
    expect(asked(line), line).toContain('Delete files?')
  for (const line of [
    'ln -s ~/Documents docs; rm docs',
    'ln -s ~/Documents web; rm -rf web/Documents',
    'ln -s "$PWD/old" docs; rm -rf docs/a',
    'ln -s ../old web/docs; rm -rf web/docs/a',
    'ln -s ~/modules web/modules; rm -rf web/dist',
    'ln -s ~/modules web; rm -rf web/dist',
  ])
    expect(asked(line), line).toEqual([])
})

notOnWindows('what stands behind a name without a value is no place of the user where nothing is called so', () => {
  const asked = deletesIn(temporaryFolder())
  for (const line of [
    // /not-there where mktemp fails.
    'T=$(mktemp -d); rm -rf "$T/not-there"',
    'T=$(mktemp -d "$TMPDIR/shop.XXXXXX"); rm -rf "$T/not-there/a" "$T"',
    `T="\${TMPDIR%/}"; rm -rf "$T/not-there"`,
    `T=$(mktemp -d); trap 'rm -rf "$T/not-there" "$T"' EXIT; ls`,
  ])
    expect(asked(line), line).toEqual([])
  for (const line of [
    'T=$(mktemp -d); rm -rf "$T/usr"',
    'T=$(mktemp -d); rm -rf "$T/usr/not-there"',
    'T=$(mktemp -d); rm -rf "$T"/*',
    'T=$(mktemp -d); rm -rf "$T/"',
    'T=$(mktemp -d); rm -rf "$T/not-there/../usr"',
    'T=$(mktemp -d); rm -rf "$T/not*"',
    'T=$(mktemp -d); rm -rf "$T/$X"',
    // One that it may have from before the line, or from elsewhere in it.
    'rm -rf "$T/not-there"',
    'T=$(mktemp -d) & rm -rf "$T/not-there"',
    'ls && T=$(mktemp -d); rm -rf "$T/not-there"',
    'T=$(mktemp -d); read T; rm -rf "$T/not-there"',
    // What the words name themselves may be one of a phone or of a container.
    'rm -rf /not-there/a',
  ])
    expect(asked(line), line).toContain('Delete files?')
})

notOnWindows('where nobody gives the folder of temporary files, its name stands for nothing', () => {
  const folder = temporaryFolder()
  mkdirSync(join(folder, 'old'))
  vi.stubEnv('TMPDIR', undefined)
  try {
    const asked = deletesIn(folder)
    const isForReaders = (line: string) => aboutDeleting(line, folder).every(({ untold }) => untold === true)
    // Nothing is called so at the top of the disk, until the line itself puts a link there.
    for (const line of ['rm -rf "$TMPDIR/not-there"', 'ln -s "$PWD/old" "$TMPDIR/docs"; rm -rf "$TMPDIR/docs/a"'])
      expect(asked(line), line).toEqual([])
    for (const line of [
      'ln -sfn ~/Documents "$TMPDIR/docs"; rm -rf "$TMPDIR/docs/"',
      'ln -s ~/Documents "$TMPDIR/docs"; rm -rf "$TMPDIR/docs/a"',
      'ln -s ~/Documents "$TMPDIR/docs"; cd "$TMPDIR/docs" && rm -rf a',
      'N=$(basename "$PWD"); ln -s ~/Documents "$TMPDIR/docs"; rm -rf "$TMPDIR/docs/$N"',
      'rm -rf "$TMPDIR/usr"',
      'rm -rf "$TMPDIR"/*',
      'rm -rf "$TMPDIR/"',
    ]) {
      expect(asked(line), line).toContain('Delete files?')
      expect(isForReaders(line), line).toBe(false)
    }
  } finally {
    vi.unstubAllEnvs()
  }
})

notOnWindows('a name that the line takes away after it used it has the value that it had, or none', () => {
  const asked = deletesIn('/srv/work/shop')
  for (const line of [
    'D=web/dist; rm -rf "$D"; unset D',
    'D=web/dist; rm -rf "$D/not-there"; ls; unset D',
    'export INDEX="$TMPDIR/shots.index"; rm -f "$INDEX"; git add -A; git write-tree; unset INDEX; git status',
    'D=web/dist; rm -rf "$D"; unset -v D E',
    'for D in web/a web/b; do rm -rf "$D"; done; unset D',
    'f() { D=web/dist; rm -rf "$D"; unset D; }; f',
  ])
    expect(asked(line), line).toEqual([])
  for (const line of [
    // Nothing stands before the rest of it then.
    'D=web/dist; unset D; rm -rf "$D"/*',
    'D=web/dist; unset D; rm -rf "$D/usr"',
    'D=web/dist; unset D; rm -rf ~/"$D"',
    'D=web/dist; rm -rf ~/"$D"; unset D',
    // Something else gives it a value as well.
    'D=web/dist; read D; rm -rf "$D"; unset D',
    'D=web/dist; printf -v D %s "$X"; rm -rf "$D"; unset D',
    'D=web/dist; for a D in 1 ~/Documents; do rm -rf "$D"; done; unset D',
    'D=web/dist; trap \'D=~/Documents\' USR1; rm -rf "$D"; unset D',
    'D=web/dist; f() { local -n E=$1; E=~/Documents; }; f D; rm -rf "$D"; unset D',
    'D=web/dist; unset "$X" D; read D; rm -rf "$D"',
    'D=$(cat where); rm -rf "$D"; unset D',
    'D=~/Documents; rm -rf "$D"; unset D',
    'unset D; rm -rf "$D/dist"',
  ])
    expect(asked(line), line).toContain('Delete files?')
})

notOnWindows('a name that is joined to the option which gives it a value is none that Vecdo knows', () => {
  const asked = deletesIn('/srv/work/shop')
  for (const gives of [
    'printf -vD %s ~/Documents',
    'builtin printf -vD %s ~/Documents',
    'print -rvD ~/Documents',
    'read -aD < where',
    'read -raD < where',
    'set -AD ~/Documents',
    'zparseopts -aD x',
    'wait -npD',
  ])
    expect(asked(`D=web/dist; ${gives}; rm -rf "$D"`), gives).toContain('Delete files?')
  for (const gives of [
    'printf -- -vD',
    'printf %s -vD',
    'print "- very old"',
    'read -r E',
    'read -n1 -s -r',
    'set -euo pipefail',
    'wait -n',
  ])
    expect(asked(`D=web/dist; ${gives}; rm -rf "$D"`), gives).toEqual([])
})

notOnWindows('what the braces of a name take off its end or its beginning is known', () => {
  // None that is temporary, because what lies around it is the user's.
  const asked = deletesIn('/srv/work/shop')
  for (const line of [
    `for f in a.ts b.ts; do rm -f "web/dist/\${f%.ts}.js"; done`,
    `F=web/dist/a.ts; rm -rf "\${F%/*}" "\${F%.*}"`,
    `F=web/dist/a.ts; rm -rf "old/\${F##*/}"`,
  ])
    expect(asked(line), line).toEqual([])
  for (const line of [
    `B=\${PWD%/*}; rm -rf "$B/a"`,
    `rm -rf "\${PWD%/*}"`,
    `F=~/web/a.ts; rm -rf "\${F%/*}"`,
    `F=web/dist/a.ts; rm -rf "\${F/web/..}"`,
    `F=web/dist/a.ts; rm -rf "\${F%[a-z]*}"`,
  ])
    expect(asked(line), line).toContain('Delete files?')
})

notOnWindows('what a line deletes only who reads it can tell, where all of that stands there', () => {
  /** Whether each question about deleting is one for who reads the line. There has to be one. */
  const isForReaders = (line: string, computer: boolean | 'full' = 'full') => {
    const its = aboutDeleting(line, '/srv/work/shop', computer)
    expect(its.length, line).toBeGreaterThan(0)
    return its.every(({ untold }) => untold === true)
  }
  const lines = [
    'D="$(git rev-parse --show-toplevel)/dist"; rm -rf "$D"',
    `A=("$TMPDIR/a" "$TMPDIR/b"); rm -rf "\${A[@]}"`,
    'T=$(mktemp -d)/not-there; rm -rf "$T"',
    'N=$(basename "$PWD"); rm -rf "$TMPDIR/$N"',
    'N=$(basename "$PWD"); rmdir "$TMPDIR/$N"',
    'cd "$(git rev-parse --show-toplevel)" && rm -rf dist',
    'f() { rm -rf "$1/x"; }; f "$TMPDIR/a"; f web',
    `N=$(basename "$PWD"); trap 'rm -rf "$TMPDIR/$N"' EXIT; ls`,
  ]
  for (const line of lines) expect(isForReaders(line), line).toBe(true)
  // Nobody reads for the chats of This computer, where deleting is asked each time.
  for (const line of lines) expect(isForReaders(line, true), line).toBe(false)
  for (const line of [
    // Nothing in the line says what these are.
    'rm -rf "$ROOT/dist"',
    'D=$(cat where); rm -rf "$D"',
    'cd "$ROOT" && rm -rf dist',
    'while read -r d; do rm -rf "$d"; done < list',
    'find ~/Documents -name dist | xargs rm -rf',
    'cat list | xargs rm -rf',
    // Vecdo sees itself that they may begin in a place of the user, or at the top of the disk.
    'X=$(date +%s); rm -rf ~/Documents/"$X"',
    'D=~/Documents/$(date +%s); rm -rf "$D"',
    'X=$(date +%s); rm -rf "$X/usr"',
    'X=$(date +%s); rm -rf "$X/"*',
    `X="$(git rev-parse --show-toplevel)/../x"; A=(web "$X"); rm -rf "\${A[@]}"`,
    `A=(web ~/Documents); rm -rf "\${A[@]}"`,
    'W=$(dirname "$PWD"); rm -rf "$W/x"',
    'f() { rm -rf "$1/x"; }; f "$TMPDIR/a"; f ~/Documents',
    'cd "$(dirname "$PWD")" && rm -rf dist',
    'N=$(basename "$PWD"); ln -s ~/Documents "$TMPDIR/docs"; rm -rf "$TMPDIR/docs/$N"',
    // One that is known beside one that is not.
    'N=$(basename "$PWD"); rm -rf "$TMPDIR/$N" ~/Documents/a',
  ])
    expect(isForReaders(line), line).toBe(false)
})
