import { chmodSync, mkdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { lineFiles, MOST } from '../src/line-files.ts'
import { NOT_READ, TOO_LONG } from '../src/policy.ts'
import type { Dialect } from '../src/shell.ts'
import { temporaryFolder } from './helpers.ts'

// What the reader of a line is given to read: the files that the line runs as they are on the disk, and whether that is
// all of it. Nothing is run here.

// The lines and folders are those of macOS and Linux.
const posix = test.skipIf(process.platform === 'win32')

function folder(files: Record<string, string>): string {
  const path = temporaryFolder()
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(path, name)), { recursive: true })
    writeFileSync(join(path, name), text)
  }
  return path
}
const look = (line: string, cwd: string) => lineFiles(line, { folder: cwd, folders: [cwd] })
const names = (line: string, cwd: string) => look(line, cwd).files.map(({ name }) => name)

posix('a line comes with the scripts that it runs, and with what these load and start', () => {
  const cwd = folder({
    'scripts/ship.mjs': `import { send } from './lib/send.mjs'\nimport { x } from './lib/other'\nspawn('sh', ['scripts/go.sh'])\n`,
    'scripts/lib/send.mjs': 'export const send = () => fetch("https://example.com")\n',
    'scripts/lib/other.ts': 'export const x = 1\n',
    'scripts/go.sh': 'echo go\n',
    'scripts/unused.mjs': 'nobody names it\n',
  })
  const { files, hidden, whole, command } = look('node scripts/ship.mjs --fast', cwd)
  expect(files.map(({ name }) => name).toSorted()).toEqual([
    ...['scripts/go.sh', 'scripts/lib/other.ts', 'scripts/lib/send.mjs', 'scripts/ship.mjs'],
  ])
  expect(files[0]).toEqual({ name: 'scripts/ship.mjs', text: readFileSync(join(cwd, 'scripts/ship.mjs'), 'utf8') })
  expect({ hidden, whole, command }).toEqual({ hidden: [], whole: true, command: 'node scripts/ship.mjs --fast' })
})

posix('what a line runs is the same only while each file says the same, and the line itself', () => {
  const cwd = folder({ 'go.sh': 'echo go\n' })
  const same = (line: string) => look(line, cwd).same
  const [byName, within] = ['bash go.sh', "bash -s <<'EOF'\necho go\nEOF"]
  const first = [same(byName), same(within)]
  expect([same(byName), same(within)]).toEqual(first)
  // A script that stands in the line is no file, and what the policy says of such a line may be the same for all of them.
  expect(same(within.replace('echo go', 'echo stop'))).not.toBe(first[1])
  writeFileSync(join(cwd, 'go.sh'), 'echo stop\n')
  expect(same(byName)).not.toBe(first[0])
})

posix('modules of Python and scripts of package.json are followed too', () => {
  const cwd = folder({
    'tools/run.py': 'import json, helper\nfrom parts.deep import go\nprint(1)\n',
    'tools/helper.py': 'x = 1\n',
    'tools/parts/deep.py': 'def go(): pass\n',
    'package.json': JSON.stringify({ scripts: { ship: 'node tools/ship.mjs' }, devDependencies: { a: '1' } }),
    'tools/ship.mjs': 'console.log(1)\n',
  })
  expect(names('python3 tools/run.py', cwd).toSorted()).toEqual([
    ...['tools/helper.py', 'tools/parts/deep.py', 'tools/run.py'],
  ])
  const { files } = look('pnpm ship', cwd)
  expect(files.map(({ name }) => name).toSorted()).toEqual(['package.json', 'tools/ship.mjs'])
  const list = files.find(({ name }) => name === 'package.json')
  expect(list?.less).toBe('its lists of other packages')
  expect(list?.text).not.toContain('devDependencies')
})

posix('a script is found by what stands after a value, by the right to run it, and as TypeScript names it', () => {
  const cwd = folder({
    'scripts/fetch.sh':
      'HERE=$(cd "$(dirname "$0")" && pwd)\npython3 -I "$(dirname "$0")/totext.py" "$out"\n. "$HERE/lib/log.sh"\nbin/look --now\n',
    'scripts/totext.py': 'from parts import deep\nprint(1)\n',
    'scripts/parts/deep.py': 'x = 1\n',
    'scripts/lib/log.sh': 'echo log\n',
    'bin/look': '#!/bin/sh\nnode tools/a.mjs\n',
    'bin/notes': 'nobody may run it\n',
    'tools/a.mjs': "import './b.js'\n",
    'tools/b.ts': 'console.log(1)\n',
  })
  chmodSync(join(cwd, 'bin/look'), 0o755)
  const { files, hidden, whole } = look('bash scripts/fetch.sh data https://example.com', cwd)
  expect(files.map(({ name }) => name).toSorted()).toEqual([
    ...['bin/look', 'scripts/fetch.sh', 'scripts/lib/log.sh', 'scripts/parts/deep.py', 'scripts/totext.py'],
    'tools/a.mjs',
  ])
  // One further down than it looks is named, and then it is not all of it.
  expect({ hidden, whole }).toEqual({ hidden: ['tools/b.ts: loaded further down'], whole: false })
  expect(names('node tools/a.mjs', cwd)).toEqual(['tools/a.mjs', 'tools/b.ts'])
})

posix('a script is found behind the value of an option, also when that is called like a program', () => {
  const cwd = folder({ 'go.sh': 'echo go\n', Makefile: 'look:\n\techo a\n' })
  for (const line of [
    ...['timeout -s kill 5 ./go.sh', 'sudo -u node ./go.sh', 'env -u bash sh go.sh', 'nice -n 5 ./go.sh'],
    // Of one with an option that nobody knows each word may be what it starts.
    ...['sudo --what node ./go.sh', 'timeout --what 5 sh go.sh'],
  ])
    expect({ line, ...look(line, cwd) }).toMatchObject({ files: [{ name: 'go.sh' }], hidden: [], whole: true })
  for (const line of ['sudo -u node make look', 'sudo --what node make look'])
    expect([line, names(line, cwd)]).toEqual([line, ['Makefile']])
  for (const line of ['timeout -s node 5 sh gone.sh', 'sudo -u sh ./gone.sh'])
    expect({ line, ...look(line, cwd) }).toMatchObject({ hidden: ['gone.sh: it is not there now'], whole: false })
})

posix('of two files that a name can mean both are shown, so that a harmless one hides no other', () => {
  const cwd = folder({
    'scripts/go.sh': 'sh "$DIR/x.sh"\n',
    'scripts/x.sh': 'echo the one beside it\n',
    'x.sh': 'echo the one above it\n',
  })
  expect(names('sh scripts/go.sh', cwd).toSorted()).toEqual(['scripts/go.sh', 'scripts/x.sh', 'x.sh'])
})

posix('a script is found in the temporary folder of the task and in a folder that the line names', () => {
  const cwd = folder({ 'sub/tools/x.mjs': 'console.log("x")\n', 'sub/go.sh': 'node tools/x.mjs\n' })
  const temporary = folder({ 'w/tools/map.py': 'print("map")\n', 'w/run.sh': 'python3 tools/map.py\n' })
  const run = (line: string) => lineFiles(line, { folder: cwd, folders: [cwd], temporary: `${temporary}/` })
  for (const line of [
    'cd "$TMPDIR/w" && python3 tools/map.py --fast',
    'nice -n 15 python3.13 -u "$TMPDIR/w/tools/map.py"',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a variable of the shell
    'HERE="${TMPDIR}/w"; xargs -I {} python3 $HERE/tools/map.py {}',
  ])
    expect({ line, ...run(line) }).toMatchObject({
      files: [{ name: '$TMPDIR/w/tools/map.py', text: 'print("map")\n' }],
      ...{ hidden: [], whole: true },
    })
  expect(run('cd "$TMPDIR/w"; sh run.sh').files.map(({ name }) => name)).toEqual([
    ...['$TMPDIR/w/run.sh', '$TMPDIR/w/tools/map.py'],
  ])
  expect(run('D=sub; (cd $D && sh go.sh)').files.map(({ name }) => name)).toEqual(['sub/go.sh', 'sub/tools/x.mjs'])
  // Without the right folder it is not there, and then nothing says that all was shown.
  expect(look('python3 "$TMPDIR/w/tools/map.py"', cwd)).toMatchObject({ files: [], whole: false })
})

posix('a script that is nowhere makes it less than all, but where the line itself says what is in it', () => {
  const cwd = folder({ 'a.txt': 'a\n' })
  for (const line of ['X=a; sh "$X/none.sh"', 'timeout 60 node none.mjs a.txt', '. ./none.sh; ls'])
    expect({ line, ...look(line, cwd) }).toMatchObject({
      hidden: expect.arrayContaining([expect.stringContaining('it is not there now')]),
      whole: false,
    })
  for (const line of [
    "cat > none.sh <<'E'\necho 1\nE\nsh none.sh",
    "bash -c 'echo none.sh'",
    'node -e "console.log(1)" none.mjs',
    'cat none.sh',
    'python3 -m http.server',
  ])
    expect({ line, whole: look(line, cwd).whole }).toEqual({ line, whole: true })
})

/** A repository with settings of its own. Its git folder has another name, because a guard keeps every .git/config closed. */
function repository(settings: string, files: Record<string, string> = {}): string {
  const cwd = folder({
    ...files,
    'meta/HEAD': 'ref: refs/heads/main\n',
    'meta/config': `[core]\n\trepositoryformatversion = 0\n${settings}`,
  })
  writeFileSync(join(cwd, '.git'), `gitdir: ${join(cwd, 'meta')}\n`)
  return cwd
}

const OF_FOLDER = 'The folder of the task: what its settings start'

posix('what the settings of a repository start, which no word of the line says, makes it less than all', () => {
  const settled = '\tfsmonitor = $TOOL/watch\n'
  for (const [settings, line] of [
    [settled, 'git status'],
    ['[credential]\n\thelper = other\n', 'git log --oneline -5'],
    ['\tsshCommand = $TOOL ssh\n', 'git fetch'],
    ['[alias]\n\tship = !$TOOL ship\n', 'git ship'],
  ] as const) {
    const cwd = repository(settings)
    const unseen = { whole: false, hidden: [OF_FOLDER] }
    expect({ line, ...look(line, cwd) }).toMatchObject({ line, ...unseen })
    // Also beside code that is shown, in a script, and from another folder.
    expect(look(`python3 -c 'print(1)'; ${line}`, cwd)).toMatchObject(unseen)
    writeFileSync(join(cwd, 'go.sh'), `echo a\n${line}\n`)
    expect(look('sh go.sh', cwd)).toMatchObject(unseen)
    expect(look(`cd ${cwd} && ${line}`, folder({}))).toMatchObject({ whole: false })
    // However the line or a script says that it is git, and in which folder.
    const words = line.slice('git '.length)
    const spelled = [
      ...[`/usr/bin/git ${words}`, `nice -n 5 /usr/bin/git ${words}`, `env A=/b/c git ${words}`],
      ...[`for g in git; do $g ${words}; done`, `for g in /usr/bin/git; do "$g" ${words}; done`],
      ...[`g() { "$1" ${words}; }; g git`, `$(echo git) ${words}`, `/usr/bin/gi* ${words}`],
    ]
    for (const each of spelled) expect({ each, whole: look(each, cwd).whole }).toEqual({ each, whole: false })
    const elsewhere = folder({ 'go.sh': `cd ${cwd}\nfor g in git; do $g ${words}; done\n` })
    expect(look('sh go.sh "$X" && $TOOL x', elsewhere).whole).toBe(false)
  }
  // Which command of git it is stands in a value, so nobody can say what its name starts.
  expect(look('git "$x" origin', folder({}))).toMatchObject({
    whole: false,
    hidden: ['git "$x" origin: what its settings start'],
  })
  // Settings that start nothing.
  const plain = repository('[remote "origin"]\n\turl = https://example.com/shop.git\n')
  for (const line of ['git status', 'git commit -m a', "python3 -c 'print(1)'; git log -5", 'X=ls; $X x; git status'])
    expect({ line, whole: look(line, plain).whole }).toEqual({ line, whole: true })
})

posix('so does a shell that the settings of a package manager name', () => {
  const list = { 'package.json': JSON.stringify({ scripts: { test: 'vitest run' } }) }
  expect(look('npm test', folder(list)).whole).toBe(true)
  for (const line of ['npm test', 'pnpm test']) {
    const cwd = folder({ ...list, '.npmrc': 'script-shell=./x.sh\n', 'sub/a.txt': '' })
    expect(look(line, cwd)).toMatchObject({ whole: false, hidden: [OF_FOLDER] })
    expect(look(`cd sub && for n in npm; do $n test; done`, cwd).whole).toBe(false)
  }
})

posix(
  'what the policy cannot read by a sign of the shell its reader sees as well, but no value that nothing sets',
  () => {
    const cwd = folder({ 'go.sh': 'echo a\n' })
    for (const line of [
      'y=ls; case "$x" in *) $y ;; esac',
      'sh go.sh "$r" "a/$(echo $r | tr / _).txt"',
      '"*}" .test.ts',
    ])
      expect({ line, ...look(line, cwd) }).toMatchObject({ line, whole: true, hidden: [] })
    for (const line of [
      'case "$x" in *) $y ;; esac',
      'sh "$y"',
      '"$y/go.sh"',
      'cat "$y" | sh',
      'sh -c "$y"',
      'y=$z; sh "$y"',
    ])
      expect({ line, ...look(line, cwd) }).toMatchObject({
        whole: false,
        hidden: [expect.stringContaining('nothing here')],
      })
  },
)

posix('a make in a script, in another folder or by a value comes with its file', () => {
  const cwd = folder({
    ...{ Makefile: 'look:\n\techo a\n', 'sub/Makefile': 'look:\n\techo b\n' },
    ...{ 'a.sh': 'nice make look\n', 'b.py': 'run(["make", "look"])\n', 'c.py': '# make sure of it\n' },
  })
  expect(names('sh a.sh', cwd)).toEqual(['a.sh', 'Makefile'])
  expect(names('python3 b.py', cwd)).toEqual(['b.py', 'Makefile'])
  expect(names('python3 c.py', cwd)).toEqual(['c.py'])
  expect(names('for m in make; do $m look; done', cwd)).toEqual(['Makefile'])
  expect(names('cd sub && make look', cwd).toSorted()).toEqual(['Makefile', 'sub/Makefile'])
})

posix('a script without an ending is found too, and one that sets up the shell', () => {
  const cwd = folder({ run: 'eval "$(brew shellenv)"\n', '.envrc': 'eval "$(brew shellenv)"\n' })
  for (const line of ['sh run', 'source .envrc'])
    expect({ line, ...look(line, cwd) }).toMatchObject({ hidden: [], whole: true, files: [{}] })
  for (const [line, name] of [
    ['bash ./none', 'none'],
    ['source none', 'none'],
    ['./none.sh "$X"', 'none.sh'],
  ] as const) {
    const hidden = [`${name}: it is not there now`]
    expect({ line, ...look(line, cwd) }).toMatchObject({ hidden, whole: false })
    // What the line writes there itself its reader sees.
    expect({ line, whole: look(`echo ls > ${name}; ${line}`, cwd).whole }).toEqual({ line, whole: true })
  }
})

posix('a line at which the policy stops, or that cannot be taken apart, does not count as all of it', () => {
  const cwd = folder({})
  const place = { folder: cwd, folders: [cwd] }
  expect(lineFiles('ls', { ...place, judged: { files: [], found: [] } }).whole).toBe(true)
  for (const title of [NOT_READ, TOO_LONG])
    expect(lineFiles('ls', { ...place, judged: { files: [], found: [{ category: 'tool', title }] } })).toMatchObject({
      whole: false,
      hidden: ['The line itself: Vecdo stopped before its end'],
    })
  expect(look(`echo ${'x'.repeat(70_000)}`, cwd).whole).toBe(false)
})

posix('a file that names more others than it looks for does not count as all of it', () => {
  const cwd = folder({ 'a.sh': `# ${Array.from({ length: 1500 }, (_, n) => `a/b/c/d/${n}.sh`).join(' ')}\n` })
  const { hidden, whole } = look('sh a.sh', cwd)
  expect({ hidden, whole }).toEqual({
    hidden: ['a.sh: it names too many files to look for all of them'],
    whole: false,
  })
})

posix('a program that was on the computer before the task is only named, and never one of its own folders', () => {
  // As Vecdo makes them, because all that is below the folder of the projects counts as one of a task.
  const cwd = join(folder({ 'shop/task/own.bin': 'a\0b' }), 'shop', 'task')
  // A file of the repository in the place of a program elsewhere: it was there, and it is no text.
  const elsewhere = fileURLToPath(new URL('../../../docs/brand/app-icon/web/icon-192.png', import.meta.url))
  const line = (path: string, since?: number) => lineFiles(`node ${path}`, { folder: cwd, folders: [cwd], since })
  const later = Date.now() + 60_000
  expect(line(elsewhere, later)).toMatchObject({
    whole: true,
    hidden: [expect.stringContaining('icon-192.png: a program that was there before the task')],
  })
  for (const since of [undefined, 1]) expect(line(elsewhere, since)).toMatchObject({ whole: false })
  expect(line('own.bin', later)).toMatchObject({ whole: false, hidden: ['own.bin: it is no text'] })
  // By the place where its links end.
  symlinkSync(elsewhere, join(cwd, 'python'))
  symlinkSync(join(cwd, 'own.bin'), join(cwd, 'python2'))
  expect(line('python', later).whole).toBe(true)
  expect(line('python2', later).whole).toBe(false)
})

posix('what cannot be shown is named, and then it is not all of it', () => {
  const cwd = folder({
    'long.mjs': `// ${'x'.repeat(450_000)}\n`,
    'binary.mjs': 'a\0b',
  })
  for (const [line, why] of [
    ['node long.mjs', 'long.mjs: it is too long'],
    ['node binary.mjs', 'binary.mjs: it is no text'],
  ] as const) {
    const { hidden, whole, files } = look(line, cwd)
    expect({ line, hidden, whole, files }).toEqual({ line, hidden: [why], whole: false, files: [] })
  }
  // One that is not there may come from somewhere else, and once it is there the line has another mark, so it is read anew.
  const before = look('node nowhere.mjs', cwd)
  expect(before).toMatchObject({ files: [], hidden: ['nowhere.mjs: it is not there now'], whole: false })
  writeFileSync(join(cwd, 'nowhere.mjs'), 'console.log(1)\n')
  expect(look('node nowhere.mjs', cwd).mark).not.toBe(before.mark)
})

posix('what is loaded further down than it looks is named, so that nothing hides behind a chain of files', () => {
  const cwd = folder({
    'a.mjs': "import './b.mjs'\n",
    'b.mjs': "import './c.mjs'\n",
    'c.mjs': "import './d.mjs'\n",
    'd.mjs': 'console.log(1)\n',
  })
  const { files, hidden, whole } = look('node a.mjs', cwd)
  expect(files.map(({ name }) => name)).toEqual(['a.mjs', 'b.mjs', 'c.mjs'])
  expect({ hidden, whole }).toEqual({ hidden: ['d.mjs: loaded further down'], whole: false })
  expect(look('node b.mjs', cwd)).toMatchObject({ hidden: [], whole: true })
})

posix('a script that another branch or an archive may change before it runs is not shown as it will be', () => {
  const cwd = folder({ 'a.sh': 'echo a\n' })
  for (const line of ['git checkout other && sh a.sh', 'git stash pop; sh a.sh', 'tar xf a.tar && sh a.sh'])
    expect({ line, whole: look(line, cwd).whole }).toEqual({ line, whole: false })
  for (const line of ['git stash list; sh a.sh', 'git status && sh a.sh', 'git checkout other'])
    expect({ line, whole: look(line, cwd).whole }).toEqual({ line, whole: true })
})

test('what PowerShell and cmd start is not followed, so nothing of these counts as all of it', () => {
  const cwd = folder({ 'go.ps1': 'Start-Process next.exe\n', 'go.cmd': '%NEXT%\r\n', 'go.py': 'print(1)\n' })
  const lines: [Dialect, string][] = [
    ...['./go.ps1', '. ./go.ps1; python go.py', 'Start-Process next.exe; python go.py'].map(
      (line): [Dialect, string] => ['powershell', line],
    ),
    ...['go.cmd', '%NEXT% & python go.py'].map((line): [Dialect, string] => ['cmd', line]),
    // These shells run on macOS and Linux too, and from a line of sh.
    ...['pwsh ./go.ps1', 'pwsh -c "python go.py"', 'cmd.exe /c go.cmd', './go.ps1'].map((line): [Dialect, string] => [
      'sh',
      line,
    ]),
  ]
  for (const [dialect, line] of lines) {
    const { whole, hidden } = lineFiles(line, { folder: cwd, folders: [cwd], dialect })
    const why = hidden.filter((what) => what.includes('does not follow all that PowerShell or cmd starts there'))
    expect([line, whole, why.length > 0]).toEqual([line, false, true])
  }
  // Its reader is shown the script all the same, for whoever decides.
  expect(names('pwsh ./go.ps1', cwd)).toEqual(['go.ps1'])
})

posix('make and the like come with the file that they read by themselves', () => {
  const cwd = folder({ Makefile: 'build:\n\techo build\n', Dockerfile: 'FROM scratch\n' })
  expect(names('make build', cwd)).toEqual(['Makefile'])
  expect(names('docker build .', cwd)).toEqual(['Dockerfile'])
  expect(names('docker ps', cwd)).toEqual([])
})

posix('of an env file it says the names, never a value, and only where nothing of it could run', () => {
  const cwd = folder({
    '.env': `# the login of ann\nexport NAME="ann b"\nPORT=3000\nEMPTY=\nKEY=sk-12345678\nDB=postgres://me:pw@localhost:5432/a\nAPI="https://api.example.com/x?a=1&b=2"\n`,
    '.env.local': 'A=1\nB=$(sh x.sh)\n',
    '.env.test': 'A=1; sh x.sh\n',
    'loads.sh': 'set -a; . ./.env; set +a\nnode x.mjs\n',
    'tricky.sh': '. ./.env.local\n',
    'also.sh': '. ./.env.test\n',
    'x.mjs': 'console.log(1)\n',
  })
  const { files, whole } = look('sh loads.sh', cwd)
  expect(whole).toBe(true)
  expect(files.find(({ name }) => name === '.env')).toEqual({
    name: '.env',
    text: [
      ...['NAME=[a value]', 'PORT=[a value]', 'EMPTY=[empty]', 'KEY=[a value]', 'DB=[an address of this computer]'],
      'API=[an address elsewhere]',
    ].join('\n'),
    less: 'every value, and its comments',
  })
  for (const [line, name] of [
    ['sh tricky.sh', '.env.local'],
    ['sh also.sh', '.env.test'],
  ] as const) {
    const { files, whole, hidden } = look(line, cwd)
    expect(hidden).toContain(`${name}: it may keep passwords, and it does more than to name values`)
    expect({ line, whole, files: files.length }).toEqual({ line, whole: false, files: 1 })
  }
})

posix('it stops at a number of files and letters, and says so', () => {
  const many = Object.fromEntries(
    Array.from({ length: MOST.files + 6 }, (_, n) => [`part${n}.mjs`, `export const a = ${n}\n`]),
  )
  const cwd = folder({
    ...many,
    'all.mjs': Object.keys(many)
      .map((name) => `import './${name}'`)
      .join('\n'),
  })
  const { files, whole, hidden } = look('node all.mjs', cwd)
  expect({ files: files.length, whole, hidden: hidden.length }).toEqual({ files: MOST.files, whole: false, hidden: 7 })
})

posix('of the things that it lacks it names some, and looks no further once it is that many', () => {
  const each = (name: string) => Array.from({ length: 50 }, (_, n) => `sh ${name}-${n}.sh`).join('\n')
  const cwd = folder({ 'all.sh': each('gone'), 'more.sh': 'echo more\n' })
  const { hidden, whole } = lineFiles('sh all.sh', { folder: cwd, folders: [cwd] })
  expect([whole, hidden.length, hidden.at(-1)]).toEqual([false, MOST.lacks + 1, '10 more'])
})

posix('passwords are taken out, and a command that hides behind one makes it less than all', () => {
  const cwd = folder({ 'a.sh': 'echo a\n', 'a.mjs': 'console.log(1)\n' })
  const plain = look('DB_PASSWORD=hunter2hunter2 node a.mjs', cwd)
  expect(plain.command).not.toContain('hunter2')
  expect(plain.whole).toBe(true)
  const tricky = look('DB_PASSWORD="$(sh a.sh)" node a.mjs', cwd)
  expect([tricky.whole, tricky.command.includes('$(sh a.sh)')]).not.toEqual([true, false])
  const hides = (text: string) => text.replaceAll('my-own-word', '🔑')
  expect(lineFiles('echo my-own-word', { folder: cwd, folders: [cwd], hides })).toMatchObject({ command: 'echo 🔑' })
  // Also where a command is only named, because nobody sees what it starts.
  const line = `ssh shop-1 '/opt/go.sh ${'a'.repeat(90)} --password=hunter2hunter2hunter2 my-own-word'`
  const { hidden } = lineFiles(line, { folder: cwd, folders: [cwd], hides })
  expect(hidden).toEqual([expect.stringContaining('What /opt/go.sh aaa')])
  for (const secret of ['hunter', 'my-own-word']) expect(hidden.join(' ')).not.toContain(secret)
})

posix(
  'the mark changes with the line, its place and each letter of its files, also of those that are only named',
  () => {
    const cwd = folder({ 'a.mjs': "import './b.mjs'\n", 'b.mjs': 'one\n', 'c.mjs': `//${'x'.repeat(450_000)}` })
    const mark = (line = 'node a.mjs', place = cwd) => lineFiles(line, { folder: place, folders: [cwd] }).mark
    const first = mark()
    expect(mark()).toBe(first)
    expect(mark('node a.mjs ')).not.toBe(first)
    expect(mark('node a.mjs', join(cwd, 'sub'))).not.toBe(first)
    writeFileSync(join(cwd, 'b.mjs'), 'two\n')
    const second = mark()
    expect(second).not.toBe(first)
    rmSync(join(cwd, 'b.mjs'))
    expect([first, second]).not.toContain(mark())
    const long = mark('node c.mjs')
    utimesSync(join(cwd, 'c.mjs'), 1, 1)
    expect(mark('node c.mjs')).not.toBe(long)
  },
)

posix('a link is read where it leads, and never a file that keeps secrets', () => {
  const cwd = folder({ 'real/x.mjs': 'console.log("behind")\n', 'home/.ssh/id_ed25519': 'a key\n' })
  symlinkSync(join(cwd, 'real/x.mjs'), join(cwd, 'x.mjs'))
  symlinkSync(join(cwd, 'home/.ssh/id_ed25519'), join(cwd, 'y.mjs'))
  expect(look('node x.mjs', cwd).files).toEqual([{ name: 'x.mjs', text: 'console.log("behind")\n' }])
  const key = look('node y.mjs', cwd)
  expect(JSON.stringify(key)).not.toContain('a key')
  expect(key.whole).toBe(false)
})
