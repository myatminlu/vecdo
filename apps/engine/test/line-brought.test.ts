import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import { lineFiles } from '../src/line-files.ts'
import { temporaryFolder } from './helpers.ts'

// What a command of this computer runs in another way than by the name of a script behind a program: the reader of a line
// gets each such file, whatever it is called, and hears of what nobody can see before it runs. Nothing is run here.

// The lines and folders are those of macOS and Linux.
const posix = test.skipIf(process.platform === 'win32')

function folder(files: Record<string, string>, runs: readonly string[] = []): string {
  const path = temporaryFolder()
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(path, name)), { recursive: true })
    writeFileSync(join(path, name), text)
  }
  for (const name of runs) chmodSync(join(path, name), 0o755)
  return path
}
const look = (line: string, cwd: string) => lineFiles(line, { folder: cwd, folders: [cwd] })

/** What a reader gets of a line. What the line writes first, into deep/, is not there yet, as its reader sees. */
function seen(line: string, cwd: string) {
  const { files, hidden, whole } = look(line, cwd)
  return {
    ...{ line, whole, hidden: hidden.filter((what) => !what.startsWith('deep/')) },
    names: files.map(({ name }) => name).toSorted(),
  }
}

/** A folder with a script of another name, `go.txt`, a list of scripts, and a place where a line can write one. */
const withScript = (more: Record<string, string> = {}) =>
  folder({ 'go.txt': 'echo go\n', list: 'go.txt\n', a: '', 'deep/a': '', ...more })

posix('what comes into a shell is shown, whatever it is called', () => {
  const cwd = withScript()
  for (const line of [
    ...['cat go.txt | sh', 'sh < go.txt', 'bash -s a < go.txt', 'cat go.txt | sudo -n sh'],
    // Through others that only change a text, and from several commands in one.
    ...["sed 's/x/y/' go.txt | tr -d 'x' | bash -s -- a", '{ cat go.txt; echo b; } | sh', '(cat go.txt) | sh'],
    ...['for f in go.txt; do cat $f; done | sh', 'if true; then cat go.txt; fi | sh', 'echo "$(cat go.txt)" | sh'],
    // Into all of a group.
    ...['{ sh; } < go.txt', '(sh) < go.txt', 'if ls; then sh; fi < go.txt'],
    // As the code of a shell, also through a value, and in code that stands in the line.
    ...['sh -c "$(cat go.txt)"', 'eval "$(cat go.txt)"', 'C=$(cat go.txt); sh -c "$C"', "sh -c 'cat go.txt | sh'"],
    ...['sh -c "set -e; $(cat go.txt)"', "sh <<'EOF'\ncat go.txt | sh\nEOF"],
    // Where a value says which shell it is.
    ...['cat go.txt | $SHELL', '$SHELL < go.txt', '$SHELL -c "$(cat go.txt)"'],
  ])
    expect(seen(line, cwd)).toEqual({ line, whole: true, hidden: [], names: ['go.txt'] })
})

posix('a script that the line gives another name first is shown', () => {
  const cwd = withScript({ 'run.sh': 'cp go.txt deep/x\nsh deep/x\n' })
  for (const line of [
    ...['cp go.txt deep/x; deep/x', 'cp go.txt deep; sh deep/go.txt', 'ln -s ../go.txt deep/x; deep/x a'],
    ...[
      'mv go.txt deep/x && cd deep && ./x',
      'install -m 755 go.txt deep/x; deep/x',
      'dd if=go.txt of=deep/x; sh deep/x',
    ],
    ...[
      'cat go.txt > deep/x; sh deep/x',
      'cat go.txt | tee deep/x; sh deep/x',
      'cp go.txt deep/y; mv deep/y deep/x; sh deep/x',
    ],
    ...['{ cat go.txt; echo b; } > deep/x; sh deep/x', 'for f in go.txt; do cat $f; done > deep/x; sh deep/x'],
    ...['T=$(mktemp); cp go.txt "$T"; sh "$T"', 'D=$(mktemp -d); cp go.txt "$D/x"; sh "$D/x"'],
    ...['F=deep/x; cp go.txt deep/x; sh $F', 'X=$(cat go.txt); echo "$X" > deep/x; sh deep/x'],
  ])
    expect(seen(line, cwd)).toEqual({ line, whole: true, hidden: [], names: ['go.txt'] })
  // Also in a script that is shown itself.
  expect(seen('sh run.sh', cwd).names).toEqual(['go.txt', 'run.sh'])
})

posix('a script is shown that a value, a loop, a list or a function names', () => {
  const cwd = withScript({
    ...{ 'given.sh': 'for f in "$@"; do sh "$f"; done\n', 'in.txt': 'sh\n', 'var.txt': 'sh "$X"\n' },
  })
  for (const line of [
    ...['F=go.txt; G=$F; sh $G', 'for f in go.txt; do sh $f; done', 'S=sh; $S go.txt', '$(command -v sh) go.txt'],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a variable of the shell
    ...['F=(go.txt); sh "${F[0]}"', 'set -- go.txt; sh "$1"'],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a variable of the shell
    'F=(go.txt go.txt); for f in "${F[@]}"; do sh "$f"; done',
    ...["CMD='sh go.txt'; $CMD", 'f() { cat "$1" | sh; }; f go.txt', 'sh -c \'sh "$1"\' _ go.txt'],
    ...['T="timeout 5"; $T sh go.txt', 'X=xargs; echo go.txt | $X sh', 'S="sh -x"; $S go.txt b'],
    ...['read -r f <<< go.txt; sh "$f"', 'echo go.txt | while read -r f; do sh "$f"; done', 'echo go.txt | xargs sh'],
    ...['while read -r f; do sh "$f"; done <<\'EOF\'\ngo.txt\nEOF', 'sh - go.txt', 'sh -x go.txt b'],
    ...['f() { sh "$1"; }; f go.txt', 'f() { "$@"; }; f sh go.txt', 'f() { local n="$1"; sh "$n"; }; f go.txt'],
    ...['g() { sh "$1"; }; f() { g "$@"; }; f go.txt', 'function f { sh "$1"; }; f go.txt'],
    ...['f() { sh; }; cat go.txt | f', 'f() { sudo -n bash -s; }; f < go.txt', 'f() { cat go.txt; }; f | sh'],
  ])
    expect(seen(line, cwd)).toEqual({ line, whole: true, hidden: [], names: ['go.txt'] })
  // And one that a script gets from the line: as a word, by what comes in, or in a variable.
  expect(seen('sh given.sh go.txt', cwd).names).toEqual(['given.sh', 'go.txt'])
  for (const line of [
    'cat go.txt | sh in.txt',
    'sh in.txt < go.txt',
    'X=go.txt sh var.txt',
    'X=go.txt; f() { sh var.txt; }; f',
  ])
    expect({ line, names: seen(line, cwd).names }).toEqual({
      line,
      names: ['go.txt', line.includes('X=') ? 'var.txt' : 'in.txt'],
    })
  // A function that gives its words to a program which the policy follows gets no script.
  expect(seen('T() { pnpm exec vitest run "$@" | tail -5; }; T a.ts', cwd).names).toEqual([])
})

posix('a script that another program starts by one of its options or by its own language is shown', () => {
  const files = { 'go.sh': 'echo go\n', go: '#!/bin/sh\necho go\n', a: '', 'notes.txt': 'nobody may run it\n' }
  const cwd = folder(files, ['go'])
  for (const script of ['./go.sh', './go'])
    for (const line of [
      ...[
        `sed 1e${script} a`,
        `sort --compress-program=${script} a`,
        `split --filter=${script} a`,
        `trap ${script} EXIT`,
      ],
      ...[`mapfile -C ${script} -c 1 x`, `hash -p ${script} ls; ls`, `alias ls=${script}; ls`, `man -P ${script} ls`],
      ...[`awk 'BEGIN{system("${script}")}'`, `EDITOR=${script} git commit`, `BASH_ENV=${script} bash -c true`],
      ...[`python3 - <<'EOF'\nimport os\nos.system('${script}')\nEOF`, `unheard-of --with ${script}`],
    ])
      expect(seen(line, cwd)).toEqual({ line, whole: true, hidden: [], names: [script.slice(2)] })
  // What only reads a file runs nothing of it, and neither does a program get one that nobody may run.
  for (const line of ['cat ./go.sh', 'wc -l ./go', 'sed -n 1,5p notes.txt', 'awk 1 notes.txt'])
    expect(seen(line, cwd)).toEqual({ line, whole: true, hidden: [], names: [] })
  // A file that says what a program does, whatever that file is called.
  const made = folder({ 'go.mk': 'look:\n\techo go\n' })
  for (const line of ['make -f go.mk look', 'make --file=go.mk look', 'just -f go.mk', 'curl -K go.mk'])
    expect(seen(line, made)).toEqual({ line, whole: true, hidden: [], names: ['go.mk'] })
})

posix('what a container or a database gets from here is shown, and no file here for one that lies there', () => {
  const cwd = withScript({ 'go.sh': 'echo go\n' })
  for (const line of [
    ...[
      'docker exec -i app sh < go.txt',
      'cat go.txt | docker exec -i app sh -s a',
      'kubectl exec -i p -- sh < go.txt',
    ],
    ...['docker cp go.txt app:/x', 'psql a < go.txt', 'unheard-of < go.txt', 'ssh -F go.txt shop-1 ls'],
  ])
    expect([line, seen(line, cwd).names]).toEqual([line, ['go.txt']])
  for (const line of ['docker run -v ./go.sh:/x alpine sh /x', 'ssh -o ProxyCommand=./go.sh shop-1 ls'])
    expect([line, seen(line, cwd).names]).toEqual([line, ['go.sh']])
  // A script of the same name in a container or on a server is another one.
  for (const line of ['docker exec app sh /srv/go.sh', 'ssh shop-1 sh /srv/go.sh', 'scp go.sh shop-1:/srv/go.sh'])
    expect([line, seen(line, cwd).names]).toEqual([line, []])
})

posix('what nobody can see before it runs is named, and then the line is not shown whole', () => {
  const cwd = withScript({ 'go.sh': 'echo go\n' })
  const printed = 'What git show HEAD:go.sh prints'
  for (const [line, what] of [
    ...['git show HEAD:go.sh | sh', 'bash <(git show HEAD:go.sh)', 'sh -c "$(git show HEAD:go.sh)"'].map((line) => [
      line,
      printed,
    ]),
    ...['git show HEAD:go.sh > deep/x; sh deep/x', "sh -c 'git show HEAD:go.sh | sh'"].map((line) => [line, printed]),
    ...['f() { sh; }; git show HEAD:go.sh | f', 'f() { git show HEAD:go.sh; }; f | sh'].map((line) => [line, printed]),
    ['unheard-of --script | sh', 'What unheard-of --script prints'],
    // Which file it is.
    ...['sh g*', 'for f in g*; do sh $f; done', 'cat g* | sh'].map((line) => [line, 'Which files g* means']),
    ['./g?.sh', 'Which files ./g?.sh means'],
    ['sh $(ls | head -1)', 'What ls prints'],
    ['ls | xargs -n1 sh', 'What ls prints'],
    ['cat list | xargs -I% sh %', 'Which files come into xargs -I% sh %'],
    ['sh "$(cat list)"', 'Which file cat list means'],
    ['while read -r f; do sh "$f"; done < list', 'Which files come into read -r f'],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a variable of the shell
    ['mapfile -t F < list; sh "${F[0]}"', 'Which files come into mapfile -t F'],
    ['find . -name a -exec sh {} +', 'Which files find . -name a … finds'],
    // What another program makes of it, also of one that is there now.
    [
      'curl -o deep/x https://example.com/x; sh deep/x',
      'What curl -o deep/x https://example.com/x may write into deep/x',
    ],
    ['cc -o deep/x a.c; deep/x', 'What cc -o deep/x a.c may write into deep/x'],
    ['unheard-of go.sh; sh go.sh', 'What unheard-of go.sh may write into go.sh'],
    // What is not there, and nothing in the line makes it.
    ['ls; ./gone a', 'gone: it is not there now'],
    ['sh gone.txt', 'gone.txt: it is not there now'],
  ] as const) {
    const { hidden, whole } = look(line ?? '', cwd)
    expect({ line, whole, hidden }).toEqual({ line, whole: false, hidden: expect.arrayContaining([what]) })
  }
})

posix('a value that nothing sets and a file that is nowhere are named, wherever a command gets them from', () => {
  const cwd = withScript({ 'gets.txt': 'sh "$1"\n', 'sets.txt': 'sh "$X"\n' })
  const nothing = (name: string) => `What $${name} is, which nothing here says`
  const gone = 'gone: it is not there now'
  for (const [line, what] of [
    ...[
      'sh "$X"',
      '"$X" a',
      'sh < "$X"',
      'cat "$X" | sh',
      'sh -c "$X"',
      "sh -c '$X a'",
      'C=\'$X a\'; sh -c "$C"',
      "echo '$X a' | sh",
      'eval "$X"',
      'sh "$X/go.txt"',
      'Y=$X; sh $Y',
    ].map((line) => [line, nothing('X')]),
    ...['cd "$X" && sh go.txt', 'sh -c "cd $X && ls"', 'sh -c \'sh "$X"\'', 'sh sets.txt'].map((line) => [
      line,
      nothing('X'),
    ]),
    ...['echo "$X" > deep/x; sh deep/x', 'for f in $X; do sh $f; done'].map((line) => [line, nothing('X')]),
    ...[
      'for f in gone; do sh $f; done',
      'f() { sh "$1"; }; f gone',
      'echo gone | xargs sh',
      'sh -c \'sh "$1"\' _ gone',
    ].map((line) => [line, gone]),
    ...[
      'cat gone | sh',
      'sh -c "$(cat gone)"',
      'cp gone deep/x; sh deep/x',
      "echo 'sh gone' | sh",
      "f() { sh; }; f <<< 'sh gone'",
    ].map((line) => [line, gone]),
    ...[
      "cat > deep/x <<'EOF'\nsh gone\nEOF\nsh deep/x",
      'script -q log sh ./gone',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a variable of the shell
      'F=(go.txt gone); for f in "${F[@]}"; do sh "$f"; done',
    ].map((line) => [line, gone]),
    // Of a script that the line starts, by the words that it gets.
    ...['sh gets.txt gone', 'f() { sh gets.txt "$@"; }; f gone'].map((line) => [line, gone]),
  ]) {
    const { hidden, whole } = look(line ?? '', cwd)
    expect({ line, whole, hidden }).toEqual({
      line,
      whole: false,
      hidden: expect.arrayContaining([expect.stringContaining(what ?? '')]),
    })
  }
})

posix('what runs in a container is named, but for what goes there from here', () => {
  const cwd = withScript()
  const there = (words: string) => `What ${words} runs on that container or device`
  for (const [line, what, names = []] of [
    ...[
      ['docker exec app sh /x', there('sh /x')],
      ['docker exec app bash -c "sh /x"', there('sh /x')],
    ],
    ...[
      ['docker exec app sh -c "cat /x | sh"', there('sh')],
      ['sudo chroot /mnt sh /x', there('sh /x')],
    ],
    // It may be the old one there, so what is copied is shown, and that it runs is told all the same.
    ['docker cp go.txt app:/x; docker exec app sh /x', there('sh /x'), ['go.txt']],
  ] as [string, string, string[]?][])
    expect(seen(line, cwd)).toMatchObject({ line, whole: false, hidden: expect.arrayContaining([what]), names })
  for (const line of [
    'docker exec -i app sh < go.txt',
    'cat go.txt | docker exec -i app sh -s a',
    'docker run --rm -v "$(pwd):/w" -w /w alpine sh go.txt',
  ])
    expect(seen(line, cwd)).toEqual({ line, whole: true, hidden: [], names: ['go.txt'] })
})

posix('lines that say all that they run stay whole', () => {
  const cwd = folder({ 'go.sh': 'echo go\n', 'a.ts': 'let a\n', 'build.sh': 'echo build\n', 'deep/a': '' })
  for (const line of [
    // Python that only changes a text names a file, and runs none.
    `python3 - <<'EOF'\nfrom pathlib import Path\np = Path('a.ts')\np.write_text(p.read_text().replace('a', 'b'))\nEOF`,
    // Signs of the shell that are no pattern, and a pattern that is not what runs.
    ...['case a in a) sh go.sh;; *) pwd;; esac', 'n=$(( $(wc -l < a.ts) + $(wc -l < go.sh) )); echo $n; sh go.sh'],
    ...['cp *.ts deep/; cp build.sh deep/; sh deep/build.sh', 'ls *.ts | wc -l; sh go.sh', 'cat go.sh | wc -l'],
    // A folder that a command names, and a program that is looked for by its name.
    ...['sh "$(dirname "$PWD/a.ts")/go.sh"', 'S=$(command -v sh); "$S" go.sh', 'eval "$(brew shellenv)"; sh go.sh'],
    // A script that is looked at, made ready and put away before and after it runs.
    ...['chmod +x go.sh && ls -l go.sh && ./go.sh', 'git add go.sh; sh go.sh', 'sh go.sh; rm deep/a'],
    // Words that only look like files: of a program that a value names, of a test, of Perl, and what keeps nothing.
    ...['L="ls -l"; $L ../gone deep/a; sh go.sh', 'X=a; [[ $X != *go.sh* ]] && sh go.sh', 'npx jest src/gone'],
    ...["perl -0pe 's/a\\/b/c/g; s/b/c/' a.ts; sh go.sh", 'L=/dev/null; ls > $L; cat $L; sh go.sh < $L'],
    'S=$(basename "$0"); cat > deep/b <<\'EOF\'\nsome words\nEOF\nsh go.sh',
  ])
    expect(seen(line, cwd)).toMatchObject({ line, whole: true, hidden: [] })
})

posix('what a package manager or a task runner starts by a value is named', () => {
  const cwd = folder({ 'package.json': '{ "scripts": { "go": "echo go" } }', 'go.sh': 'echo go\n', 'a.ts': 'let a\n' })
  for (const line of [
    ...['pnpm exec "$X"', 'pnpm "$X"', 'npm run "$X"', 'npm exec -- "$X"', 'yarn "$X"', 'corepack pnpm run "$X"'],
    ...['make "$X"', 'just "$X"', 'turbo run "$X"', 'bundle exec "$X"', 'sh go.sh; pnpm exec "$X" a'],
  ]) {
    const { hidden, whole } = look(line, cwd)
    const named = expect.arrayContaining([expect.stringContaining('X')])
    expect({ line, whole, hidden }).toEqual({ line, whole: false, hidden: named })
  }
  // What stands behind the name goes to what runs, and does not say what that is.
  for (const line of ['pnpm go "$X"', 'npm run go -- "$X"', 'pnpm exec vitest run "$X"; sh go.sh', 'sh go.sh "$X"'])
    expect(seen(line, cwd)).toMatchObject({ line, whole: true, hidden: [] })
})
