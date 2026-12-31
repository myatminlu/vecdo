import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import { lineFiles } from '../src/line-files.ts'
import { temporaryFolder } from './helpers.ts'

// What runs may stand in the line itself, in a script, in one that this starts, in a package.json or in code in a word,
// and its reader gets the same files of each (line-brought.ts). So each command here stands in all of these places in
// turn. Nothing of it is run.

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
const inPackage = (command: string) => ({ 'package.json': JSON.stringify({ scripts: { wrap: command } }) })
const quoted = (command: string) => `'${command.split("'").join("'\\''")}'`

/** Where a command may stand: the files for it, and the line that runs it. */
const PLACES: Record<string, (command: string) => { files: Record<string, string>; line: string }> = {
  'the line itself': (command) => ({ files: {}, line: command }),
  'a script': (command) => ({ files: { wrap: `${command}\n` }, line: 'cat wrap | sh' }),
  'a script of a script': (command) => ({
    files: { wrap: 'sh wrap2\n', wrap2: `${command}\n` },
    line: 'cat wrap | sh',
  }),
  'a package.json': (command) => ({ files: inPackage(command), line: 'pnpm run wrap' }),
  'a package.json that a script names': (command) => ({
    files: { ...inPackage(command), wrap: 'npm run wrap\n' },
    line: 'cat wrap | sh',
  }),
  'a script of a package.json': (command) => ({
    files: { ...inPackage('cat wrap | sh'), wrap: `${command}\n` },
    line: 'S=wrap; pnpm run $S',
  }),
  'code in a word': (command) => ({ files: {}, line: `bash -c ${quoted(command)}` }),
  'code that a package manager starts': (command) => ({ files: {}, line: `pnpm exec -c ${quoted(command)}` }),
}

/** What a reader gets of a command in each of these places. `own`: files that are there for it. */
function seenIn(command: string, own: Record<string, string>, runs: readonly string[] = []) {
  return Object.entries(PLACES).map(([place, put]) => {
    const { files, line } = put(command)
    const cwd = folder({ ...own, ...files }, runs)
    const seen = lineFiles(line, { folder: cwd, folders: [cwd] })
    return { place, command, whole: seen.whole, hidden: seen.hidden, names: seen.files.map(({ name }) => name) }
  })
}

const SCRIPTS = {
  'go.txt': 'echo go\n',
  list: 'go.txt\n',
  'deep/a': '',
  'old/index.js': 'let a\n',
  'new.mjs': 'let a\n',
}

/** Expects that the reader of each command gets go.txt, wherever it stands, and that nothing is missing. */
function expectShown(commands: readonly string[]): void {
  for (const command of commands)
    for (const { names, hidden, ...seen } of seenIn(command, SCRIPTS, ['go.txt']))
      expect({ ...seen, hidden: hidden.filter((what) => !what.startsWith('deep/')), names }).toEqual({
        ...{ ...seen, whole: true, hidden: [], names: expect.arrayContaining(['go.txt']) },
      })
}

posix('a script is shown wherever the command stands that runs it', () => {
  expectShown([
    ...['cat go.txt | sh', 'sh < go.txt', 'sh go.txt a', '. ./go.txt', 'sh -c "$(cat go.txt)"', './go.txt'],
    ...[
      'F=go.txt; sh "$F"',
      'for f in go.txt; do sh $f; done',
      'cp go.txt deep/x; sh deep/x',
      'echo go.txt | xargs sh',
    ],
    // By a value with several words, of which bash takes only the first of a list and zsh all, and by one of a sum.
    ...['A=(sh go.txt); $A', 'A=(./go.txt a); $A b', 'A=(sh go.txt); $' + '{A[@]} a'],
    'tail -n +$(( $(cat go.txt) + 1 )) list',
  ])
})

posix('what a test compares is no command where the line itself runs it, and may be one in a script for sh', () => {
  const command = 'X=$(tool state); if [[ $X == a || $X == b ]]; then echo a; fi'
  const [line, script] = inBoth(folder({}), command)
  expect(line).toMatchObject({ whole: true, hidden: [] })
  expect(script).toMatchObject({ whole: false, hidden: expect.arrayContaining(['wrap: What $X is']) })
})

posix('a script is shown wherever another program starts it', () => {
  expectShown([
    ...['f() { sh "$1"; }; f go.txt', "sh <<'EOF'\ncat go.txt | sh\nEOF", 'make -f go.txt', 'awk -f go.txt a'],
    ...[
      'npx -c "cat go.txt | sh"',
      'npm exec --call="sh go.txt"',
      'pnpm exec sh go.txt',
      'yarn exec "cat go.txt | sh"',
    ],
  ])
  // Node finds a module by a name without its ending, and the one of a folder.
  for (const [command, name] of [
    ['node new a', 'new.mjs'],
    ['node old', 'old/index.js'],
    ['npx tsx ./new', 'new.mjs'],
  ] as const)
    for (const { place, names } of seenIn(command, SCRIPTS))
      expect({ place, command, names }).toEqual({ place, command, names: expect.arrayContaining([name]) })
})

posix('what nobody can see before it runs is named wherever the command stands', () => {
  for (const [command, what] of [
    ['git show HEAD:go.txt | sh', 'What git show HEAD:go.txt prints'],
    ['sh g*', 'Which files g* means'],
    ['sh "$NOBODY"', 'What $NOBODY is, which nothing here says'],
    ['sh gone', 'gone: it is not there now'],
    ['pnpm exec "$NOBODY"', 'What $NOBODY is, which nothing here says'],
    ['docker exec app sh /x', 'What sh /x runs on that container or device'],
    // Another computer, and scripts that a program finds by names or patterns of its own.
    ['ssh shop-1 sh /srv/go.txt', 'What sh /srv/go.txt runs on shop-1'],
    ['npx npm-run-all "build:*"', 'Which scripts npm-run-all build:* runs'],
    ['run-s a b', 'Which scripts run-s a b runs'],
    ['npx concurrently "npm:a" "npm:b"', 'Which scripts concurrently npm:a npm:b runs'],
    ['pnpm exec turbo run a', 'Which scripts turbo run a runs'],
    ['yarn turbo run a', 'Which scripts yarn turbo run a runs'],
  ] as const)
    for (const { hidden, names: _, ...seen } of seenIn(command, SCRIPTS))
      expect({ ...seen, hidden }).toEqual({
        ...{ ...seen, whole: false, hidden: expect.arrayContaining([expect.stringContaining(what)]) },
      })
})

posix('what goes to another computer from here is shown as that, also of a script', () => {
  for (const command of ['ssh shop-1 bash -s -- a < go.txt', 'cat go.txt | ssh shop-1 sh'])
    for (const { names, ...seen } of seenIn(command, SCRIPTS)) {
      const sent = 'go.txt, its text runs on shop-1'
      expect({ ...seen, names }).toEqual({ ...seen, whole: true, hidden: [], names: expect.arrayContaining([sent]) })
    }
  // What of it lies there nobody sees, and one that runs here as well is looked into for here too.
  const there = seenIn('ssh shop-1 bash -s < go.txt', { 'go.txt': 'sh /srv/next.sh\n' })
  for (const { place, hidden } of there)
    expect({ place, hidden }).toEqual({ place, hidden: ['What sh /srv/next.sh runs on shop-1'] })
  const both = seenIn('sh go.txt; ssh shop-1 bash -s < go.txt', { 'go.txt': 'sh next.txt\n', 'next.txt': 'echo\n' })
  for (const { place, names, hidden } of both)
    expect({ place, seen: [...names, ...hidden] }).toEqual({
      place,
      seen: expect.arrayContaining([expect.stringMatching(/^next\.txt/), 'What sh next.txt runs on shop-1']),
    })
})

posix('the scripts of a package are found from every folder, with those before and after them', () => {
  const root = { name: 'shop', workspaces: ['apps/*'], scripts: { go: 'pnpm --filter web go', prego: 'sh before.txt' } }
  const web = { name: 'web', scripts: { go: 'cat go.txt | sh', postgo: 'sh after.txt' } }
  const cwd = folder({
    ...{ 'package.json': JSON.stringify(root), 'before.txt': 'echo\n', 'go.txt': 'echo another\n' },
    ...{ 'apps/web/package.json': JSON.stringify(web), 'apps/web/go.txt': 'echo\n', 'apps/web/after.txt': 'echo\n' },
    ...{ 'up.txt': 'cd apps/web && pnpm run go\n', 'to.txt': 'pnpm --dir apps/web run go\n' },
  })
  const own = ['apps/web/go.txt', 'apps/web/after.txt']
  for (const line of [
    ...['pnpm --filter web go', 'npm run go -w web', 'yarn workspace web go', 'pnpm -r run go'],
    ...['cd apps/web && pnpm run go', 'pnpm --dir apps/web run go', 'cat up.txt | sh', 'cat to.txt | sh'],
    ...["P='pnpm --filter web'; $P go", 'S=go; pnpm --filter web run "$S"', 'sh -c "cd apps/web; npm run go"'],
  ]) {
    const { files, whole } = lineFiles(line, { folder: cwd, folders: [cwd] })
    const names = files.map(({ name }) => name)
    expect({ line, whole, names }).toEqual({ line, whole: true, names: expect.arrayContaining(own) })
  }
  const all = lineFiles('pnpm run go', { folder: cwd, folders: [cwd] }).files.map(({ name }) => name)
  expect(all).toEqual(expect.arrayContaining(['before.txt', ...own]))
})

/** A workspace of which each package has a script of the same name, which runs a file of its own. */
const shop = () =>
  folder({
    'package.json': JSON.stringify({ workspaces: ['apps/*'], scripts: { go: 'sh root.txt', start: 'sh start.txt' } }),
    ...{ 'root.txt': 'echo\n', 'start.txt': 'echo\n', names: 'apps/web\napps/api\n', 'apps/web/src/a.ts': '' },
    ...{ 'apps/web/package.json': JSON.stringify({ name: 'web', scripts: { go: 'sh web.txt' } }) },
    ...{ 'apps/api/package.json': JSON.stringify({ name: 'api', scripts: { go: 'sh api.txt' } }) },
    ...{ 'apps/web/web.txt': 'echo\n', 'apps/api/api.txt': 'echo\n' },
  })

/** What a reader gets of a command in the line itself, and in a script that the line runs. */
function inBoth(cwd: string, command: string) {
  writeFileSync(join(cwd, 'wrap'), `${command}\n`)
  return [command, 'cat wrap | sh'].map((line) => {
    const { files, hidden, whole } = lineFiles(line, { folder: cwd, folders: [cwd] })
    return { line, whole, hidden, names: files.map(({ name }) => name) }
  })
}

const WEB = 'apps/web/web.txt'
const API = 'apps/api/api.txt'

posix('the scripts of a package are shown however the line says which ones, and in which folder', () => {
  const cwd = shop()
  for (const [command, names] of [
    // Folders by a loop, a value, a function, a list that comes in, and one that has nothing in it yet.
    ['for d in apps/web apps/api; do (cd $d && pnpm run go); done', [WEB, API]],
    ['for d in web api; do pnpm --filter "$d" go; done', [WEB, API]],
    ['D=apps/web; cd "$D" && pnpm run go', [WEB]],
    ['cd "$D" && pnpm run go', ['root.txt']],
    ['f() { (cd "apps/$1" && npm run go); }; f web; f api', [WEB, API]],
    [`printf '%s\\n' web api | xargs -I{} sh -c 'cd apps/{} && npm run go'`, [WEB, API]],
    ['cd apps/web/src && npm run go', [WEB]],
    ['mkdir -p new/deep && cd new/deep && npm run go', ['root.txt']],
    ['cd apps/web && npm run go; cd -; npm run start', [WEB, 'start.txt']],
    // The program itself by a value, a list, or what tells where it is.
    ['P=pnp; $' + '{P}m run start', ['start.txt']],
    ['PM=$(command -v pnpm || command -v npm); $PM run start', ['start.txt']],
    ['run() { echo "+ $*"; "$@"; }; run npm --prefix apps/web run go', [WEB]],
    // By another program, by its own words or by code in its language.
    ['npx concurrently "pnpm run start" "pnpm --filter web go"', [WEB, 'start.txt']],
    ['doppler run -- pnpm run start', ['start.txt']],
    [`awk 'BEGIN{system("pnpm run start")}'`, ['start.txt']],
    ["trap 'pnpm run start' EXIT", ['start.txt']],
    ['node --run start', ['start.txt']],
    ['corepack pnpm run start', ['start.txt']],
    // Pnpm leaves out the package of the workspace itself then.
    ['pnpm recursive run go', [WEB, API]],
    ['docker run --rm -v .:/w -w /w node:26 pnpm run start', ['start.txt']],
  ] as const)
    for (const { line, names: shown } of inBoth(cwd, command))
      expect({ command, line, shown }).toEqual({ command, line, shown: expect.arrayContaining([...names]) })
})

posix('a value may be a part of the name of a script, and then each name that it makes is shown', () => {
  const cwd = folder({
    ...{ 'a.txt': 'echo\n', 'b.txt': 'echo\n', 'steps/1-a.txt': 'echo\n', 'steps/a': 'echo\n', list: 'a\nb\n' },
    // These are called like the values themselves, and nothing runs them.
    ...{ a: 'echo another\n', b: 'echo another\n' },
  })
  const both = ['a.txt', 'b.txt']
  for (const [command, names] of [
    ['for i in a b; do sh "$i.txt"; done', both],
    ['for i in a b; do cat $i.txt; done | sh', both],
    ['f() { sh "$1.txt"; }; f a; f b', both],
    ["printf '%s\\n' a b | xargs -I{} sh {}.txt", both],
    ['N=a; . ./$N.txt', ['a.txt']],
    ['N=a; sh "$(dirname "$0")/$N.txt"', ['a.txt']],
    ['N=1; sh "steps/$N-a.txt"', ['steps/1-a.txt']],
    ['cp a.txt new.txt; for i in new; do sh "$i.txt"; done', ['a.txt']],
    ['for i in new; do cp a.txt "$i.txt"; sh "$i.txt"; done', ['a.txt']],
  ] as const)
    for (const { line, names: shown, ...seen } of inBoth(cwd, command))
      expect({ command, line, ...seen, shown: shown.filter((name) => name !== 'wrap').toSorted() }).toEqual({
        ...{ command, line, whole: true, hidden: [], shown: [...names] },
      })
  // Where a folder stands before it, one of that name elsewhere may be shown besides. A value may be several words.
  for (const [command, names] of [
    ['F=a; sh steps/$F', ['steps/a']],
    ["for f in '1-a.txt go' a; do sh steps/$f; done", ['steps/1-a.txt', 'steps/a']],
  ] as const)
    for (const { names: shown, whole } of inBoth(cwd, command))
      expect({ command, whole, shown }).toEqual({ command, whole: true, shown: expect.arrayContaining([...names]) })
  // What nobody can tell is named, also where a file is called like the value.
  for (const [command, what] of [
    ['for i in a gone; do sh "$i.txt"; done', 'gone.txt: it is not there now'],
    ['while read i; do sh "$i.txt"; done < list', 'Which file $i.txt is'],
    ['sh "$(echo a).txt"', 'Which file $(echo a).txt is'],
    ['F=a.md; sh "$' + '{F%.md}.txt"', 'Which file $' + '{F%.md}.txt is'],
    ['sh "$HOSTNAME.txt"', 'Which file $HOSTNAME.txt is'],
    ['sh "$HOSTNAME/a.txt"', 'What $HOSTNAME is'],
    ['f() { sh "$1.txt"; }; f a; f', '.txt: it is not there now'],
  ] as const)
    for (const { line, whole, hidden } of inBoth(cwd, command))
      expect({ command, line, whole, hidden }).toEqual({
        ...{ command, line, whole: false },
        hidden: expect.arrayContaining([expect.stringContaining(what)]),
      })
})

posix('what a function gets is shown from wherever it is called, and named where another text calls it', () => {
  const cwd = folder({
    ...{ other: 'echo\n', 'a.txt': 'echo\n', 'calls.txt': 'go other\n' },
    ...{ 'lib.txt': 'run() { sh "$1"; }\nlog() { echo "$1"; }\n', 'lib2.txt': 'function run {\n  sh "$1"\n}\n' },
    ...{ 'one.txt': 'all() { "$@"; }\nall echo a\n', 'two.txt': 'all() { "$@"; }\nall echo b\n' },
  })
  const go = 'go() { sh "$1"; }'
  for (const [command, names] of [
    [`${go}; go other`, ['other']],
    [`${go}; eval 'go other'`, ['other']],
    [`${go}; trap 'go other' EXIT`, ['other']],
    [`${go}; export -f go; bash -c 'go other'`, ['other']],
    [`${go}; export -f go; echo other | xargs -I{} bash -c 'go {}'`, ['other']],
    [`${go}; export -f go; echo other | xargs -n1 bash -c 'go "$@"' _`, ['other']],
    [`go() { cat | sh; }; export -f go; bash -c 'go < other'`, ['other']],
    [`function go { sh "$1"; }; go other`, ['other']],
    [`function cat() { sh "$1"; }; tool; cat other`, ['other']],
    // By another name for a program, which may be its own one with an option.
    ['alias go=sh; go other', ['other']],
    [`alias cat='cat -n'; cat a.txt | sh`, ['a.txt']],
    // One that nobody calls runs nothing, one that only says what it gets does not either, and each has its own.
    [go, []],
    [`${go}; echo go; type go; go a.txt; unset -f go`, ['a.txt']],
    ['. ./lib.txt; log other', ['lib.txt']],
    ['sh one.txt; sh two.txt', ['one.txt', 'two.txt']],
  ] as const)
    for (const { line, names: shown, ...seen } of inBoth(cwd, command))
      expect({ command, line, ...seen, shown: shown.filter((name) => name !== 'wrap').toSorted() }).toEqual({
        ...{ command, line, whole: true, hidden: [], shown: [...names] },
      })
  for (const [command, what] of [
    [`${go}; eval 'go gone'`, 'gone: it is not there now'],
    ['. ./lib.txt; run other', 'What run other runs'],
    ['. ./lib2.txt; run other', 'What run other runs'],
    [`eval '${go}'; go other`, 'What go other runs'],
    [`${go}; export -f go; sh calls.txt`, 'What go other runs'],
    // By a value, by a word of another function or of another program, and by another name.
    [`${go}; F=go; $F other`, 'What go other runs'],
    [`${go}; twice() { "$@"; "$@"; }; twice go other`, 'What go other runs'],
    [`${go}; parallel go ::: other`, 'What parallel go ::: other runs'],
    [`${go}; alias g=go; g other`, 'What go other runs'],
    [`alias go='sh other; sh'; go a.txt`, 'What alias go=sh other; sh means'],
  ] as const)
    for (const { line, whole, hidden } of inBoth(cwd, command))
      expect({ command, line, whole, hidden }).toEqual({
        ...{ command, line, whole: false },
        hidden: expect.arrayContaining([expect.stringContaining(what)]),
      })
})

posix('which scripts and which folders nobody can tell is named, and so is a file that is gone', () => {
  const cwd = shop()
  const many = Array.from({ length: 25 }, (_, n) => `d${n}`).join(' ')
  const [node, loop, packages] = [
    'N=$(command -v node); "$N" gone.mjs',
    `for d in ${many}; do (cd "$d" && sh root.txt); done`,
    Array.from({ length: 17 }, (_, n) => `pnpm run a${n}`).join('\n'),
  ]
  for (const [command, what] of [
    ['cd - && pnpm run go', 'Which folder - is'],
    ['cd "$OLDPWD" && pnpm run go', 'Which folder $OLDPWD is'],
    ['cmd=(npm run); cmd+=(start); "$' + '{cmd[@]}"', 'What $' + '{cmd[@]} is'],
    ['cmd=($cmd x); $cmd run start', 'What $cmd is'],
    ['cat names | while read d; do pnpm --filter "$d" go; done', 'Which scripts pnpm --filter $d go runs'],
    ['docker exec web pnpm run go', 'What pnpm run go runs on that container or device'],
    [`find apps -name web.txt -exec sh {} ';'`, 'Which files find apps -name web.txt'],
    [`find apps -name web.txt -exec sh -c 'sh "$1"' _ {} ';'`, 'Which files find apps -name web.txt'],
    ['echo go start | xargs -n1 pnpm run', 'What xargs -n1 pnpm run runs'],
    [loop, 'Which folder $d is'],
    [packages, 'It runs more scripts of packages than Vecdo looks for'],
    [`cd ${'./'.repeat(200)}apps && sh root.txt`, 'Which folder ./././'],
    // A file that is gone, also behind what the shell keeps for later and what it gives its own words.
    ["trap 'sh gone.txt' EXIT", 'gone.txt: it is not there now'],
    ['set -- gone.txt; sh "$1"', 'gone.txt: it is not there now'],
    ['node gone.mjs', 'gone.mjs: it is not there now'],
    ['python3 gone.py a', 'gone.py: it is not there now'],
    [node, 'gone.mjs: it is not there now'],
  ] as const)
    for (const { line, whole, hidden } of inBoth(cwd, command))
      expect({ command, line, whole, hidden }).toEqual({
        ...{ command, line, whole: false },
        hidden: expect.arrayContaining([expect.stringContaining(what)]),
      })
  // Of its own words only the one that runs has to be a file.
  for (const { whole, hidden } of inBoth(cwd, 'set -- root.txt production; sh "$1" "$2"'))
    expect({ whole, hidden }).toEqual({ whole: true, hidden: [] })
})
