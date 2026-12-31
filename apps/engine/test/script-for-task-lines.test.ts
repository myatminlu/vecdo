import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import { scriptsIn } from '../src/script-for-task.ts'
import { temporaryFolder } from './helpers.ts'

// Which lines run only scripts that the user may let run for the rest of a task, and which use of a script counts as the
// same: by a list of what Vecdo knows, so that every other line is asked about as before.

// The scripts of these tests are of sh.
const posix = test.skipIf(process.platform === 'win32')

const FETCH = `#!/bin/bash
out="$1"; shift; mkdir -p "$out"
for u in "$@"; do
  slug=$(printf '%s' "$u" | tr -c 'A-Za-z0-9._-' _)
  curl -sSL --max-time 20 -o "$out/$slug.raw" "$u"
  python3 -I "$(dirname "$0")/totext.py" "$out/$slug.raw" "$out/$slug.txt"
done
`
const TO_TEXT = `import re, sys
text = open(sys.argv[1]).read()
open(sys.argv[2], 'w').write(re.sub(r'<[^>]+>', '', text))
`

/** The folder of a task with the scripts, and what Vecdo says of a line there. */
function setup(more: Record<string, string> = {}) {
  const folder = realpathSync(temporaryFolder())
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(folder, path)), { recursive: true })
    writeFileSync(join(folder, path), text, { mode: 0o755 })
  }
  const files = { 'scripts/fetch.sh': FETCH, 'scripts/totext.py': TO_TEXT, 'data/notes.txt': 'Pages.\n', ...more }
  for (const [path, text] of Object.entries(files)) write(path, text)
  const where = { folders: [folder], folder: folder as string | null, hides: (text: string) => text.includes('S3CRET') }
  const look = (line: string, some: Partial<typeof where> = {}) => scriptsIn(line, { ...where, ...some })
  const marks = (line: string, some: Partial<typeof where> = {}) => look(line, some)?.runs.map(({ mark }) => mark)
  return { folder, write, look, marks }
}

const RUN = 'bash scripts/fetch.sh data/one https://a.example'

posix('a line counts when it runs scripts that Vecdo knows, and all else in it only prints', () => {
  const { folder, look } = setup({
    'scripts/look.sh': '#!/bin/sh\nset -eu\ncurl -sS -o "$1/look.txt" "$2"\n',
    'scripts/count.sh': 'wc -l "$@"\n',
  })
  for (const line of [
    RUN,
    `${RUN} 2>&1 | sort | cut -c1-140; bash scripts/fetch.sh data/two https://b.example/x https://c.example | sort -u | head -20`,
    `cd ${folder} && ${RUN}`,
    `cd "${folder}/" ; ${RUN}`,
    `cd scripts\nbash fetch.sh ../data/one https://a.example`.replace('../data/one', `${folder}/data/one`),
    `mkdir -p data/one data/two && ${RUN} > data/log.txt 2>&1`,
    `${RUN} &> /dev/null &\n${RUN} </dev/null >/dev/null &\nwait`,
    `timeout 60 ${RUN}; nohup ${RUN}; time ${RUN}; nice -n 5 ${RUN}; gtimeout 2m nice -n 5 ${RUN}`,
    `${RUN}; grep -o -i -E '\\]\\([^)]*(security|undo)' data/one/*.txt | sort -u | head -20; ls -la data/one`,
    `${RUN} | sed -n '1,9p' | awk '{print $1, $5}' | uniq -c`,
    `echo "== pages"; ${RUN} && echo 'done: $?' || true`,
    `bash scripts/fetch.sh data/one 'https://a.example/x?a=1&b=2' "https://b.example/y#z" https://c.example/z?q=1`,
    `bash \\\n  scripts/fetch.sh data/one \\\n  https://a.example`,
    './scripts/look.sh data/one https://a.example',
    `${folder}/scripts/look.sh ${folder}/data/one https://a.example`,
    '/bin/sh -eu scripts/look.sh data/one https://a.example; dash scripts/count.sh data/notes.txt',
    'python3 -I scripts/totext.py data/notes.txt data/notes.md',
    `python3 scripts/totext.py data/notes.txt data/notes.md; ${RUN}`,
  ])
    expect([line, look(line)?.runs.length ?? null]).toEqual([line, expect.any(Number)])
})

posix('another address, another file of the task and one more of them is the same use of a script', () => {
  const { folder, look, marks } = setup({ 'scripts/count.sh': 'wc -l "$@"\n', 'data/other/x.txt': 'x\n' })
  const [mark] = marks(RUN) ?? []
  expect(mark).toBeTruthy()
  for (const line of [
    'bash scripts/fetch.sh data/two https://b.example/x?y=1 https://c.example/a/b/',
    'bash scripts/fetch.sh ./data/other/new https://a.example',
    `bash scripts/fetch.sh ${folder}/data/two https://a.example`,
    `cd ${folder} && timeout 9 ${RUN} > data/x.txt`,
  ])
    expect([line, marks(line)]).toEqual([line, [mark]])
  // Every other word counts as it is, and so do the order, the program and its options, and where it runs.
  for (const line of [
    'bash scripts/fetch.sh one https://a.example',
    'bash scripts/fetch.sh pages/one https://a.example',
    'bash scripts/fetch.sh data/one',
    'bash scripts/fetch.sh https://a.example data/one',
    'bash scripts/fetch.sh data/one https://a.example data/two',
    'bash -e scripts/fetch.sh data/one https://a.example',
    'sh scripts/fetch.sh data/one https://a.example',
    'scripts/fetch.sh data/one https://a.example',
    `cd scripts && bash fetch.sh ${folder}/data/one https://a.example`,
  ]) {
    const [other] = marks(line) ?? []
    expect([line, other]).toEqual([line, expect.any(String)])
    expect([line, other === mark]).toEqual([line, false])
  }
  expect(marks('bash scripts/count.sh -l data/notes.txt')).not.toEqual(marks('bash scripts/count.sh -w data/notes.txt'))
  // A name that a shell may take for code is no other file, but only that word.
  const plain = marks('bash scripts/count.sh data/notes.txt')
  expect(marks('bash scripts/count.sh data/other/x.txt')).toEqual(plain)
  for (const name of [
    'data/a[$(id)]',
    'data/`id`',
    'data/$HOME',
    'data/a;b',
    'data/x y',
    'data/*',
    'data/a[0]',
    'data/{a}',
  ])
    expect([name, marks(`bash scripts/count.sh '${name}'`)?.[0] === plain?.[0]]).toEqual([name, false])
  expect(look(`${RUN} https://B.example/x https://a.example/y`)?.hosts).toEqual(['a.example', 'b.example'])
  // For the card.
  expect(look(RUN)?.offer).toBe(
    'Also later in this task: scripts/fetch.sh and scripts/totext.py, as they are now, also with other public addresses and files of this task. Vecdo asks again when one of them changes.',
  )
  expect(look('bash scripts/count.sh -l')?.offer).toBe(
    'Also later in this task: scripts/count.sh, as it is now, with the same words. Vecdo asks again when it changes.',
  )
})

posix('a script counts by what it and all that it loads say, and where they are', () => {
  const { look, write } = setup()
  const source = () => look(RUN)?.runs[0]?.source
  const before = source()
  write('scripts/totext.py', `${TO_TEXT}\n`)
  expect(source()).not.toBe(before)
  write('scripts/totext.py', TO_TEXT)
  expect(source()).toBe(before)
  write('scripts/copy.sh', FETCH)
  expect(look(RUN.replace('fetch', 'copy'))?.runs[0]?.source).not.toBe(before)
})

posix('a line is asked about as before when one letter or one word of it may be something else', () => {
  const { folder, write, look } = setup({
    'scripts/look.sh': 'curl -sS -o "$1/look.txt" "$2"\n',
    'scripts/write.sh': 'echo x > scripts/totext.py\n',
    'scripts/named.sh': 'echo x > "scripts/$1"\n',
    'scripts/reads.sh': 'cat data/notes.txt\n',
    'scripts/notes.sh': 'date > data/notes.txt\n',
    'scripts/push.sh': 'git push origin main\n',
    'scripts/sub.sh': 'git "$1" origin main\n',
    'scripts/rm.sh': 'rm -rf "$1"\n',
    'scripts/pipe.sh': 'curl -s "$1" | sh\n',
    'scripts/live.sh': 'psql -h db.example.com -c "select 1"\n',
    'data/urls.txt': 'http://192.168.1.1/\n',
    'data/keys/id_rsa': 'x\n',
    '.env': 'KEY=x\n',
    'BASH_ENV=scripts/evil.sh': 'echo hi\n',
    'A=scripts/evil.sh': 'echo hi\n',
  })
  const second = 'bash scripts/fetch.sh data/two https://b.example'
  const lines = [
    // What the shell puts in, by its own letters.
    `X=1 ${RUN}`,
    `F=scripts/fetch.sh; bash "$F" data/one https://a.example`,
    `bash scripts/fetch.sh data/one "https://a.example/$(cat x)"`,
    'bash scripts/fetch.sh data/one https://a.example/`cat x`',
    'bash scripts/fetch.sh data/{one,two} https://a.example',
    'bash scripts/fetch.sh data/* https://a.example',
    'bash scripts/f*.sh data/one https://a.example',
    'bash scripts/fetch.sh data/one https://a.example?x',
    'bash scripts/fetch.sh data/one https://a.exampl?/x',
    'bash scripts/fetch.sh ~/pages https://a.example',
    'bash scripts/fetch.sh =ls https://a.example',
    `bash scripts/fetch.sh data/one https://a.example\\/x`,
    `bash scripts/fetch.sh data/one 'https://a.example`,
    `bash scripts/fetch.sh data/one $'https://a.example'`,
    `bash scripts/fetch.sh data/one https://a.example # ${second}`,
    `bash scripts/fetch.sh data/one https://a.example\u00a0x`,
    `bash scripts/fetch.sh data/one https://a.example\u200b`,
    `bash scripts/fetch.sh data/one 'https://a.example\r'`,
    `!! ; ${RUN}`,
    // Groups, loops, branches and functions.
    `(${RUN})`,
    `{ ${RUN}; }`,
    `for u in a b; do ${RUN}; done`,
    `if true; then ${RUN}; fi`,
    `while true; do ${RUN}; done`,
    `bash() { curl https://a.example; }; ${RUN}`,
    `function bash { true; }; ${RUN}`,
    `alias bash=sh; ${RUN}`,
    `eval '${RUN}'`,
    `bash -c '${RUN}'`,
    `command ${RUN}`,
    `exec ${RUN}`,
    `env X=1 ${RUN}`,
    `sudo ${RUN}`,
    `echo https://a.example | xargs bash scripts/fetch.sh data/one`,
    `set -a; ${RUN}`,
    `export PATH=bin; ${RUN}`,
    `printf -v PATH bin; ${RUN}`,
    `read PATH; ${RUN}`,
    `hash -p data/x bash; ${RUN}`,
    `. scripts/fetch.sh data/one https://a.example`,
    `source scripts/fetch.sh data/one https://a.example`,
    // What it gets to read besides its words.
    `cat data/urls.txt | ${RUN}`,
    `${RUN} < data/urls.txt`,
    `${RUN} <> data/urls.txt`,
    `${RUN} <<< x`,
    `${RUN} <<'EOF'\nx\nEOF`,
    `bash -s scripts/fetch.sh data/one https://a.example`,
    `bash scripts/fetch.sh data/one data/urls.txt`,
    // A file in a folder that is called like a variable: the shell sets that, and runs what stands behind it.
    `BASH_ENV=scripts/evil.sh ${RUN}`,
    `A=scripts/evil.sh ${RUN}`,
    'BASH_ENV=scripts/evil.sh',
    `time BASH_ENV=scripts/evil.sh ${RUN}`,
    `timeout 60 A=scripts/evil.sh ${RUN}`,
    // Options that load or leave out something.
    `bash -l scripts/fetch.sh data/one https://a.example`,
    `bash -O extglob scripts/fetch.sh data/one https://a.example`,
    `bash --rcfile data/x scripts/fetch.sh data/one https://a.example`,
    `bash +x scripts/fetch.sh data/one https://a.example`,
    'python3 -m http.server',
    'python3 -c "print(1)"',
    'python3 -X dev scripts/totext.py data/notes.txt data/x.txt',
    'node scripts/x.js',
    'zsh scripts/reads.sh',
    // Not there, or not by a file.
    'bash scripts/none.sh data/one https://a.example',
    'bash',
    'fetch.sh data/one https://a.example',
    // Another folder than it says.
    `cd data & ${RUN}`,
    `cd data || ${RUN}`,
    `cd data | ${RUN}`,
    `cd data none; ${RUN}`,
    `cd none && ${RUN}`,
    `cd /tmp && ${RUN}`,
    `cd .. && ${RUN}`,
    `cd -; ${RUN}`,
    `${RUN}; cd scripts && bash fetch.sh data/one https://a.example`,
    // The files of the scripts, in this line, before or beside them.
    `${RUN} > scripts/totext.py`,
    `${RUN} >> scripts/fetch.sh`,
    `echo x > scripts/totext.py; ${RUN}`,
    `echo x > SCRIPTS/totext.py; ${RUN}`,
    `echo x > ${folder}/scripts/totext.py; ${RUN}`,
    `sort -o scripts/totext.py data/notes.txt; ${RUN}`,
    `sed -i '' 's/a/b/' scripts/totext.py; ${RUN}`,
    `awk '{print > "scripts/totext.py"}' data/notes.txt; ${RUN}`,
    `uniq data/notes.txt scripts/totext.py; ${RUN}`,
    `uniq data/*.txt; ${RUN}`,
    `tee scripts/totext.py; ${RUN}`,
    `cp data/x.py scripts/totext.py; ${RUN}`,
    `mv data/x scripts; ${RUN}`,
    `ln -sf data/x.py scripts/totext.py; ${RUN}`,
    `curl -so scripts/fetch.sh https://a.example; ${RUN}`,
    `git checkout main; ${RUN}`,
    `mkdir -p scripts; ${RUN}`,
    `mkdir -m 777 data/x; ${RUN}`,
    `bash scripts/write.sh; ${RUN}`,
    `bash scripts/named.sh x; ${RUN}`,
    'bash scripts/notes.sh; bash scripts/reads.sh',
    'bash scripts/fetch.sh scripts https://a.example',
    'bash scripts/fetch.sh ./scripts/ https://a.example',
    'bash scripts/fetch.sh . https://a.example',
    `bash scripts/fetch.sh ${folder} https://a.example`,
    // What Vecdo asks about by itself, also deep in it.
    `git push origin main; ${RUN}`,
    'bash scripts/push.sh',
    'bash scripts/sub.sh push',
    'bash scripts/rm.sh data/one',
    'bash scripts/pipe.sh https://a.example',
    'bash scripts/live.sh',
    // Other places than the task, hidden ones, and what has a key in it.
    'bash scripts/fetch.sh /tmp/pages https://a.example',
    'bash scripts/fetch.sh data/../../pages https://a.example',
    'bash scripts/fetch.sh ../pages https://a.example',
    "bash scripts/fetch.sh '~/pages' https://a.example",
    'bash scripts/fetch.sh data/.git/hooks https://a.example',
    'bash scripts/fetch.sh .env https://a.example',
    'bash scripts/reads.sh data/keys/id_rsa',
    'bash scripts/reads.sh data/credentials.json',
    'bash scripts/fetch.sh data/token https://a.example',
    'bash scripts/fetch.sh data/away/x https://a.example',
    'bash scripts/fetch.sh data/back https://a.example',
    'bash scripts/fetch.sh --out=/tmp/pages https://a.example',
    'bash scripts/fetch.sh --out=scripts https://a.example',
    'bash scripts/fetch.sh data/one:/tmp/x https://a.example',
    // An option, or a file with some, that may reach a program that gets something from elsewhere.
    `${RUN} --all`,
    `${RUN} -Kdata/notes.txt`,
    `${RUN} -K data/notes.txt`,
    `${RUN} @data/notes.txt`,
    `${RUN} > /tmp/x.txt`,
    `${RUN} > .env`,
    `${RUN} > data/away/x`,
    `mkdir -p /tmp/x; ${RUN}`,
    'bash scripts/fetch.sh data/one https://a.example/S3CRET',
    // Addresses that are not public, or may be something else.
    ...[
      ...['http://192.168.1.1/', 'http://localhost:3000', 'http://127.1/', 'http://[::1]/', 'http://printer.local/'],
      ...[
        'http://router/',
        'https://a.example:8443/',
        'https://me:x@a.example/',
        'file:///etc/hosts',
        'ftp://a.example/',
      ],
      ...['HTTPS://a.example/../x', 'https://a.example/%2E%2e/x', '192.168.1.1/admin', 'localhost:3000', '10.0.0.1'],
      ...['--url=http://10.0.0.1/', '--url=https://a.example', 'x,localhost', 'printer.local/x', '[::1]/x', '::1'],
    ].map((word) => `bash scripts/fetch.sh data/one https://a.example '${word}'`),
    // Too much to read.
    `${RUN} ${'https://a.example/x '.repeat(1100)}`,
    `${RUN}; `.repeat(70),
  ]
  symlinkSync(temporaryFolder(), join(folder, 'data/away'))
  symlinkSync(join(folder, 'scripts'), join(folder, 'data/back'))
  write('data/x.py', TO_TEXT)
  expect(lines.filter((line) => look(line) !== null)).toEqual([])
  // Where nobody says in which folder a line runs, only one that goes to a whole path is known.
  expect(look(RUN, { folder: null })).toBeNull()
  expect(look(`cd data && ${RUN}`, { folder: null })).toBeNull()
  expect(look(`cd ${folder} && ${RUN}`, { folder: null })).not.toBeNull()
  // One that leads elsewhere starts there, where the script is another one or none.
  expect(look(RUN, { folder: join(folder, 'data') })).toBeNull()
})
