import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import { loadsOf, type Started } from '../src/script-loads.ts'
import { temporaryFolder } from './helpers.ts'

// What a script loads, by what is in it: the files whose text Vecdo compares before it lets a script run again for the
// rest of a task. Where it cannot tell all of them it has to say so, because one that it misses could change unseen.

// The scripts of these tests are of sh.
const posix = test.skipIf(process.platform === 'win32')

/** What `scripts/x.sh` loads, with these files beside it: `code` runs, `read` is only read, and `gone` is not there. */
function loads(text: string, files: Record<string, string> = {}, started: Partial<Started> = {}) {
  const folder = temporaryFolder()
  for (const [name, all] of Object.entries({ 'scripts/x.sh': text, ...files })) {
    mkdirSync(dirname(join(folder, name)), { recursive: true })
    writeFileSync(join(folder, name), all)
  }
  const found = loadsOf({ program: 'sh', isolated: false, file: 'scripts/x.sh', folder, ...started })
  if (!found) return null
  const all = [...found.files].map(([path, digest]) => ({ name: path.replace(`${folder}/`, ''), path, digest }))
  const names = (those: typeof all) => those.map(({ name }) => name).sort()
  return {
    code: names(all.filter(({ path, digest }) => found.code.has(path) && digest !== null)),
    read: names(all.filter(({ path }) => !found.code.has(path))),
    gone: names(all.filter(({ digest }) => digest === null)),
  }
}
const only = (...code: string[]) => ({ code: ['scripts/x.sh', ...code].sort(), read: [], gone: expect.any(Array) })

const LIB = 'tell() { echo "$1"; }\n'
const EDITS = `import re, sys\nopen(sys.argv[2], 'w').write(re.sub('a', 'b', open(sys.argv[1]).read()))\n`

posix('a script that starts nothing but programs that load nothing is all that it loads', () => {
  for (const text of [
    'curl -sSL --max-time 20 "$1"',
    'curl -s "https://api.example/items?q=$1" | jq -r ".items[].name" | sort -u',
    'out="$1"; shift; mkdir -p "$out"\nfor url in "$@"; do curl -sS -o "$out/$(basename "$url")" "$url"; done',
    'for name in "$@"; do gh api "repos/$name" --jq .full_name 2>/dev/null || echo "$name NOT FOUND"; done',
    'n=0\nwhile read -r line; do n=$((n + 1)); echo "$n $line"; done < "$1"',
    'set -euo pipefail\nt=$(mktemp)\ntrap \'rm -f "$t"\' EXIT\ncurl -s "$1" > "$t"\nwc -c < "$t"',
    `tmp="\${TMPDIR:-/tmp}/page.$$"\ncurl -s "$1" -o "$tmp.html" && grep -c "<a" "$tmp.html"`,
    'command -v jq >/dev/null || { echo "no jq"; exit 1; }\njq . "$1"',
    'f="$1/index.txt"\n[ -f "$f" ] && sed -n 1,20p "$f"',
    'q() { curl -s "https://api.example/$1" | awk \'{print $1}\'; }\nexport -f q\nprintf "%s\\n" "$@" | xargs -P 4 -I{} bash -c \'q "$1"\' _ {}',
    'curl -s "$1" | python3 -I -c "import json, sys; print(json.load(sys.stdin)[\'name\'])"',
    "python3 -I - <<'END'\nprint('hello')\nEND",
  ])
    expect([text, loads(text)]).toEqual([text, only()])
})

posix('the files that it runs are found by the names that its text makes', () => {
  const files = { 'scripts/lib.sh': LIB, 'scripts/totext.py': EDITS }
  for (const text of [
    '. "$(dirname "$0")/lib.sh"; tell hi',
    '. scripts/lib.sh; tell hi',
    'here="$(cd "$(dirname "$' + '{BASH_SOURCE[0]}")" && pwd)"\nsource "$here/lib.sh"\ntell hi',
    'here=$' + '{0%/*}; . "$here/lib.sh"; tell hi',
    'cd "$(dirname "$0")" || exit 1\n. ./lib.sh\ntell hi',
    'mkdir -p "$1"; cd "$(dirname "$0")/.." && . scripts/lib.sh; tell hi',
    'lib=lib.sh\nsource "$(dirname "$0")/$lib"\ntell hi',
    'for lib in lib.sh; do . "$(dirname "$0")/$lib"; done; tell hi',
    'if [ -n "$1" ]; then bash "$(realpath "$(dirname "$0")")/lib.sh" "$1"; fi',
    'one() { bash "$(dirname "$SELF")/lib.sh" "$1"; }\nexport -f one; export SELF="$0"\nprintf "%s\\n" "$@" | xargs -I{} bash -c \'one "$1"\' _ {}',
    `trap '. "$(dirname "$0")/lib.sh"; tell bye' EXIT`,
  ])
    expect([text, loads(text, files)]).toEqual([text, only('scripts/lib.sh')])
  const page = 'curl -s "$1" -o "$2/a.raw"\npython3 -I "$(dirname "$0")/totext.py" "$2/a.raw" "$2/a.txt"'
  expect(loads(page, files)).toEqual(only('scripts/totext.py'))
  // One that runs another, which reads the names of others itself.
  const more = {
    'scripts/more.sh': '. "$(dirname "$0")/conf.sh"\n"$TOOL" "$1"\n',
    'scripts/conf.sh': 'TOOL=scripts/lib.sh\n',
  }
  expect(loads('bash scripts/more.sh "$1"', { ...files, ...more })).toEqual(
    only('scripts/more.sh', 'scripts/conf.sh', 'scripts/lib.sh'),
  )
  // Both ways of a choice, and each place where a name may lead.
  const both = { 'scripts/a.sh': 'echo a\n', 'scripts/b.sh': 'echo b\n' }
  expect(loads('case "$1" in a) which=a;; *) which=b;; esac\nbash "scripts/$which.sh"', both)).toEqual(
    only('scripts/a.sh', 'scripts/b.sh'),
  )
})

posix('a file that is not there counts as that, and what it reads by its name counts too', () => {
  const local = '[ -f scripts/local.sh ] && . scripts/local.sh\necho "$1"'
  expect(loads(local)).toEqual({ code: ['scripts/x.sh'], read: [], gone: ['scripts/local.sh'] })
  expect(loads(local, { 'scripts/local.sh': LIB })).toEqual(only('scripts/local.sh'))
  const list = 'while read -r name; do curl -s "https://a.example/$name"; done < lists/pages.txt'
  expect(loads(list, { 'lists/pages.txt': 'about\n' })).toMatchObject({ read: ['lists/pages.txt'] })
  const python = `python3 -I - <<'END'\nimport json\nprint(json.load(open('lists/names.json')))\nEND`
  expect(loads(python, { 'lists/names.json': '[]' })).toMatchObject({ read: ['lists/names.json'] })
  for (const text of [
    'curl -s -d @lists/names.txt "$1"',
    `awk '{ while ((getline line < "lists/names.txt") > 0) print line }' "$1"`,
    'names=lists/names.txt; sort "$names" | head -1',
  ])
    expect([text, loads(text, { 'lists/names.txt': 'a' })?.read]).toEqual([text, ['lists/names.txt']])
  // But not what it writes itself, which is another one after each run.
  const log = 'curl -s "$1" | wc -c | tee -a log.txt; tail -3 log.txt'
  expect(loads(log, { 'log.txt': '12\n' })).toEqual(only())
})

posix('Vecdo says so where it cannot tell all that a script loads', () => {
  const files = { 'scripts/lib.sh': LIB, 'scripts/totext.py': EDITS, 'lists/names.txt': 'a\n' }
  const known = '. scripts/lib.sh; '
  for (const text of [
    // A name from a word of the line, a page, a list or the variables of the agent.
    'bash "$1"',
    '. "$1"',
    '"$@"',
    '. "$CONF"',
    '$TOOL "$1"',
    '"$HOME/$1"',
    'bash "scripts/$1.sh"',
    'name=$(curl -s "$1"); bash "$name"',
    'read -r name; . "$name"',
    'while read -r name; do . "scripts/$name"; done < lists/names.txt',
    'cd "$1" && ./x.sh',
    'cd "$1" && . ./lib.sh',
    'for f in scripts/*.sh; do . "$f"; done',
    '. scripts/l?b.sh',
    'eval "$1"',
    `eval 'bash scripts/lib.sh'`,
    'lib=(scripts/lib.sh); . "$' + '{lib[0]}"',
    'x=lib; n=x; . "scripts/$' + '{!n}.sh"',
    // Code that comes in or is made while it runs.
    'curl -s "$1" | sh',
    'curl -s "$1" | bash -s',
    'source <(curl -s "$1")',
    '. /dev/stdin',
    'bash -c "$1"',
    'bash -c "$(curl -s "$1")"',
    'printf "%s\\n" "$@" | xargs bash',
    `printf "%s\\n" "$@" | xargs -I{} sh -c 'echo {}'`,
    `printf "%s\\n" "$@" | xargs -I% sh -c 'echo %'`,
    'python3 - < "$1"',
    'curl -s "$1" | python3',
    'python3 -c "$1"',
    'python3 - <<END\nprint("$1")\nEND',
    'trap "$1" EXIT',
    // Programs that are on no list, and options by which one of these loads or runs something.
    'git log -1',
    'npm run build',
    'make',
    '# make() builds all\nmake',
    'echo "make() { :; }"; make',
    'one() { echo "$1"; }\nprintf "%s\\n" "$@" | xargs one',
    'node scripts/x.js',
    'docker run x',
    'ssh shop.example ls',
    'sudo ls',
    'find . -name "*.sh" -exec sh {} \\;',
    'awk -f "$1" x.txt',
    'awk -f scripts/lib.sh x.txt',
    `awk '{ system($0) }' "$1"`,
    'sed -f "$1" x.txt',
    'sed "$1" x.txt',
    'jq -f "$1" x.json',
    `jq 'import "a" as a; a::b' x.json`,
    'curl -K "$1"',
    'curl --config conf.txt "$1"',
    'sort --compress-program=scripts/lib.sh "$1"',
    'gh run download 1',
    'gh "$1"',
    'gh alias set x y',
    'mapfile -C scripts/lib.sh -t all < "$1"',
    'bash -l scripts/lib.sh',
    'bash -i scripts/lib.sh',
    'bash --rcfile "$1" scripts/lib.sh',
    'bash < "$1"',
    'env -S "bash scripts/lib.sh"',
    // Where something finds what it loads.
    'PATH="$PWD:$PATH"; lib.sh',
    'export PATH=.:$PATH',
    'BASH_ENV=scripts/lib.sh bash scripts/lib.sh',
    'env BASH_ENV=scripts/lib.sh bash scripts/lib.sh',
    'export PYTHONPATH=lists; python3 scripts/totext.py a b',
    'export LD_PRELOAD=x.so; ls',
    'HOME=lists curl -s "$1"',
    'export MAGIC=lists/names.txt; file "$1"',
    'declare -n which=PATH; which=.',
    'read -r "$1" < lists/names.txt',
    'printf -v "$1" %s x',
    'alias ls=scripts/lib.sh; ls',
    'enable -f scripts/x.so x',
    'hash -p scripts/lib.sh curl; curl x',
    'dirname() { head -1 lists/names.txt; }; . "$(dirname "$0")/lib.sh"',
    'pwd() { head -1 lists/names.txt; }; . "$(pwd)/lib.sh"',
    // A file of its own with the name of a program that only runs another one.
    './timeout 5 curl "$1"',
    'nice ./timeout 5 curl "$1"',
    'echo x | bin/xargs echo',
    'bin/env curl "$1"',
  ])
    for (const all of [text, `${known}${text}`]) expect([all, loads(all, files)]).toEqual([all, null])
})

posix('a value with which a shell computes, or that it takes for a name, may be code', () => {
  const page = 'page=$(curl -s "$1"); '
  for (const text of [
    'echo $((page + 1))',
    'n=$((n + page))',
    'n=$page; echo $((n * 2))',
    'echo "$(($(cat x.txt) + 1))"',
    'echo $[page + 1]',
    `echo "\${$(echo x):$((page)):2}"`,
    '[[ $page -gt 3 ]] && echo more',
    '[[ page -gt 3 ]] && echo more',
    '[[ -v $page ]] && echo there',
    '[ -v "$page" ] && echo there',
    'test -v "$page" && echo there',
    `x=abc; echo "\${x:$page}"`,
    `x=abc; echo "\${x:0:page}"`,
    `echo "\${!page}"`,
    `echo "\${page@P}"`,
    `echo "\${(e)page}"`,
    `echo \${~page}`,
    `read -r -a all < "$2"; echo "\${all[$page]}"`,
    'all[$page]=1',
    'all=([$page]=1)',
    'declare -a all="$page"',
    'declare -i n; n=$page',
    'typeset -A all; all[$page]=1',
    'OPTIND=$page',
    'SECONDS=$page',
    'let n=page',
    ': $((PATH = 5))',
    'read -r n < "$2"; echo $((n + 1))',
    // Also a word of the line.
    'echo $(($1 + 1))',
    '[[ $1 -gt 3 ]] && echo more',
  ])
    expect([text, loads(page + text)]).toEqual([text, null])
  for (const text of [
    'n=0; for x in "$@"; do n=$((n + 1)); done; echo "$n of $#"',
    'start=$(date +%s); sleep 1; echo "$(($(date +%s) - start)) s"',
    'n=$(wc -l < x.txt); echo $((n * 2)); [[ $n -gt 3 ]] && [[ $# -ge 1 ]] && echo more',
    `x=abc; echo "\${x:0:2} \${x: -1} \${#x} \${x%b*} \${x/a/b} \${2:-none} \${x:+there}"`,
    `read -r -a all < "$1"; echo "\${all[0]} \${all[@]:1:2} \${#all[@]}"`,
    '[[ $1 == *.html ]] && [[ -n "$2" ]] || [ "$2" -gt 3 ]',
    'i=0; while [ $i -lt 3 ]; do curl -s "https://a.example/?page=$i"; i=$((i + 1)); done',
    `awk '{ n[$1] += 1 } END { for (k in n) print k, n[k] }' "$1"`,
  ])
    expect([text, loads(text)]).toEqual([text, only()])
})

posix('what a page says is no option of a program that could write or load something by one', () => {
  const page = 'page=$(curl -s "$1"); '
  for (const text of [
    'curl -s "$page"',
    'curl -s "$page" "$2"',
    // Nor the server of an address, which may be one of the user's own network.
    'curl -s --url "$page"',
    'curl -s "https://$page/x"',
    'curl -s "https://$(cat hosts.txt)"',
    'curl -s "$(basename "$page")" "$2"',
    'curl -s "$(jq -r .url x.json)"',
    'curl -s -w "$page" "$2"',
    'curl -s -H "$page" "$2"',
    'curl -s -d "$page" "$2"',
    'curl -s "$1" | while read -r url; do curl -s "$url"; done',
    'printf "%s\\n" "$page" | xargs -I{} curl -s {}',
    'gh api "$page" repos/me/shop',
    'gh api "$(basename "$page")" repos/me/shop',
    'sort "$page" x.txt',
    'sort "$(basename "$page")" x.txt',
    'cp "$1" "$page"',
    'cp -tscripts "$1"',
    'cp --target-directory=scripts "$1"',
  ])
    expect([text, loads(page + text)]).toEqual([text, null])
  for (const text of [
    'curl -s "https://a.example/$page"',
    'curl -s --data-urlencode "q=$page" "$2"',
    'curl -s "$1" | jq -r ".items[].id" | while read -r id; do curl -s "https://a.example/$id"; done',
    `printf '%s\\n' "$@" | xargs -P 4 -I{} curl -sS {}`,
    `printf '%s\\n' "$@" | xargs -n 1 -P4 curl -sS`,
    'gh api "repos/$page"',
    'grep -c "$page" "$2"; cat "$page"',
  ])
    expect([text, loads(page + text)]).toEqual([text, only()])
})

posix('Vecdo cannot tell what a script loads that changes that itself', () => {
  const files = { 'scripts/lib.sh': LIB, 'scripts/totext.py': EDITS }
  const run = '\nbash scripts/lib.sh'
  for (const text of [
    'curl -s "$1" -o scripts/lib.sh',
    'curl -s "$1" > scripts/lib.sh',
    'curl -s "$1" | tee scripts/lib.sh',
    'curl -s "$1" > SCRIPTS/LIB.SH',
    'cd scripts; curl -s "$1" > lib.sh; cd ..',
    'mkdir -p made/new; cd made/new; curl -s "$1" > a.sh; cd ../..; bash made/new/a.sh',
    'cp "$1" scripts/lib.sh',
    'cp "$1" scripts',
    'cp "$1" scripts/',
    'cp -r "$1/." .',
    'mv "$1" "$(dirname "$0")/lib.sh"',
    'ln -sf "$1" scripts/lib.sh',
    'curl -s "$1" > "$0"',
    'cd scripts; curl -sO "$1"',
    'curl -s --remote-name "$1"',
    'curl -sJO "$1"',
    'curl -s "$1" --output-dir scripts -o lib.sh',
    'curl -s "$1" -w "%output{scripts/lib.sh}echo"',
    'curl -s "$1" --config c.txt',
    'curl -s "$2" -o "scripts/$(basename "$1")"',
    'curl -s "$2" -o "$1.sh"',
    // A page or a list says the name, so it may be any.
    'name=$(curl -s "$1"); curl -s "$2" -o "$name"',
    'out="$1"; curl -s "$2" | while read -r name; do curl -s "$2/$name" -o "$out/$name"; done',
    'curl -s "$1" | jq -r .url | xargs curl -s',
    'next=$(curl -s "$1"); curl -s $next',
    'save() { curl -s "$2" -o "$1"; }\nsave "$(curl -s "$2")" "$2"',
    `python3 -I -c "import sys; open('scripts/lib.sh', 'w').write(sys.stdin.read())"`,
    `python3 -I -c "import sys; open(sys.stdin.read(), 'w').write('echo')"`,
    'python3 -I scripts/totext.py "$1" scripts/lib.sh',
    'sed -i "" s/a/b/ scripts/lib.sh',
    'curl -s "$1" | base64 -d -o scripts/lib.sh',
    'base64 -d -i "$1" --output=scripts/lib.sh',
    'iconv -f utf-8 -t latin1 -o scripts/lib.sh "$1"',
    'ffmpeg -y -i "$1" -c copy -f data file:scripts/lib.sh',
    '/usr/bin/time -f "$1" -oscripts/lib.sh ls',
    // A name that leads up, by a word of the line, a page or a function with the name of a program.
    'curl -s "$2" -o "data/$(date "+$1")"',
    'page=$(curl -s "$1"); curl -s "$2" -o "scripts/x/$(basename "$page")/lib.sh"',
    'date() { echo ../scripts/lib.sh; }; curl -s "$1" -o "data/$(date)"',
  ])
    expect([text, loads(text + run, files)]).toEqual([text, null])
  // What it writes elsewhere changes nothing of that.
  for (const text of [
    'curl -s "$2" -o "$1"',
    'curl -s "$2" -o "$1/lib.sh"',
    'curl -s "$1" > scripts/page.txt',
    'cp "$1" "$2"',
    'out="$1"; curl -s "$2" | while read -r name; do curl -s "$2/$name" -o "$out/$name.txt"; done',
    'curl -s "$2" -o "$1/$(date +%F).html"',
    'python3 -I scripts/totext.py "$1" "$2"',
  ])
    expect([text, loads(text + run, files)?.code]).toEqual([text, expect.arrayContaining(['scripts/lib.sh'])])
})

posix('code of python counts when it only edits texts, and loads nothing beside it', () => {
  const run = (python: string, files: Record<string, string> = {}, line = 'python3 scripts/a.py "$1" "$2"') =>
    loads(line, { 'scripts/a.py': python, ...files })
  expect(run(EDITS)).toEqual(only('scripts/a.py'))
  for (const python of [
    'import os; os.system("ls")',
    'import subprocess',
    'import helper',
    'from . import helper',
    'exec(open("x").read())',
    '__import__("os")',
    'import pickle, sys; pickle.load(open(sys.argv[1], "rb"))',
    `import sys\nfor name in open(sys.argv[1]): open(name.strip(), 'w').write('x')`,
  ])
    expect([python, run(python)]).toEqual([python, null])
  // Python takes a file of this name beside the script for its own module, but not with -I, and none for what is none.
  const planted = { 'scripts/re.py': 'import os; os.system("ls")\n' }
  expect(run(EDITS, planted)).toBeNull()
  expect(run(EDITS, { 'scripts/json/__init__.py': '' })).toBeNull()
  expect(run(EDITS, planted, 'python3 -I scripts/a.py "$1" "$2"')).toEqual(only('scripts/a.py'))
  expect(run(EDITS, { 'scripts/re.txt': '', 'scripts/json/page.json': '{}' })).toEqual(only('scripts/a.py'))
  expect(loads('python3 - <<\'END\'\nimport re\nprint(re.escape("."))\nEND', { 're.py': '' })).toBeNull()
})

posix('how a line starts a script counts', () => {
  const python = { file: 'scripts/a.py' }
  expect(loads('', { 'scripts/a.py': EDITS }, { ...python, program: 'python' })).toMatchObject({
    code: ['scripts/a.py'],
  })
  expect(loads('', { 'scripts/a.py': `#!/usr/bin/env python3\n${EDITS}` }, { ...python, program: null })).not.toBeNull()
  expect(loads('#!/bin/bash\necho hi', {}, { program: null })).toEqual(only())
  expect(loads('#!/bin/sh -eu\necho hi', {}, { program: null })).toEqual(only())
  for (const first of ['#!/usr/bin/env bash', '#! /bin/dash', '#!/opt/homebrew/bin/bash -e', '#!/usr/bin/python3 -I'])
    expect([first, loads(`${first}\n`, {}, { program: null })]).toEqual([first, only()])
  // Only a shell or python that is installed, and nothing else that this line gives them.
  for (const first of [
    ...['#!/usr/bin/perl', '#!/usr/bin/env node', '#!/bin/bash --rcfile x', '#!/usr/bin/env -S bash -l'],
    ...['#!bin/bash', '#!./bash', '#!/usr/bin/env ./bash', '#!/usr/bin/env bin/bash', '#!/tmp/bin/bash'],
    ...['#!/usr/bin/env BASH_ENV=x bash', '#!/usr/bin/perl bash', '#!/usr/bin/awk sh', '#!/usr/bin/env perl python3'],
    ...['#!/usr/bin/env bash\u2028/x', '#!/bin/sh x', '#!/bin/zsh', `${'#!/bin/bash'.padEnd(300)}-l`],
  ])
    for (const start of [{ program: null }, { file: 'scripts/y.sh' }]) {
      const files = { 'scripts/x.sh': `${first}\necho hi`, 'scripts/y.sh': 'scripts/x.sh' }
      expect([first, loads(`${first}\necho hi`, files, start)]).toEqual([first, null])
    }
  // A text that Vecdo cannot follow to its end, one that is too long, and a file with secrets.
  expect(loads('cat <<$END\nhi\n$END\necho')).toBeNull()
  expect(loads(`: ${'x'.repeat(100_000)}`)).toBeNull()
  expect(loads('. .ssh/lib; echo hi', { '.ssh/lib': LIB })).toBeNull()
  expect(loads('. ./lib', { 'lib/a.sh': '' })).toBeNull()
})

posix('a link counts by what it leads to, and what it may write is looked at through links', () => {
  const folder = temporaryFolder()
  const write = (name: string, text: string) => {
    mkdirSync(dirname(join(folder, name)), { recursive: true })
    writeFileSync(join(folder, name), text)
  }
  write('real/lib.sh', LIB)
  symlinkSync(join(folder, 'real'), join(folder, 'link'))
  const started: Started = { program: 'sh', isolated: false, file: 'x.sh', folder }
  write('x.sh', '. link/lib.sh; tell hi')
  const before = loadsOf(started)?.files.get(join(folder, 'link/lib.sh'))
  write('real/lib.sh', `${LIB}echo more\n`)
  const after = loadsOf(started)?.files.get(join(folder, 'link/lib.sh'))
  expect(before).toMatch(/^[0-9a-f]{64}$/)
  expect(after).toMatch(/^[0-9a-f]{64}$/)
  expect(after).not.toBe(before)
  write('x.sh', 'curl -s "$1" > real/lib.sh; . link/lib.sh')
  expect(loadsOf(started)).toBeNull()
})
