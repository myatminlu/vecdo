import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { lineFiles } from '../src/line-files.ts'
import { type Copy, type CopyOf, isOnlyThere, proofOf, thereIn, unseenIn } from '../src/line-there.ts'
import { callsIn } from '../src/shell.ts'
import { temporaryFolder } from './helpers.ts'

// What a line runs on another computer: seen only when its text goes there with the line, or when that computer compares
// the file with what was copied right before it runs. The lines are only text, and no computer is called.

// The lines and folders are those of macOS and Linux.
const posix = test.skipIf(process.platform === 'win32')

const there = (line: string, copyOf?: CopyOf) => thereIn(callsIn(line), copyOf)
const only = (line: string) => isOnlyThere(callsIn(line))
/** What of a line for one computer cannot be shown. */
const hidden = (line: string, copyOf?: CopyOf) => there(line, copyOf).flatMap((each) => each.hidden)

test('a script whose text goes there with the line is seen, in each way in which it can go', () => {
  for (const line of [
    "ssh shop-1 'bash -s -- a b' < go.sh",
    'ssh shop-1 bash -s -- a b < go.sh',
    'ssh shop-1 < go.sh',
    'ssh -T -o BatchMode=yes -o ConnectTimeout=5 -p 2222 shop-1 bash -s < go.sh',
    'ssh -qTp2222 -l web shop-1 bash -s < go.sh',
    'timeout 60 ssh shop-1 bash < go.sh',
    'cat go.sh | ssh shop-1 bash -s',
    "ssh shop-1 'WINDOW=6 sudo bash -s -- shop' < go.sh",
    "ssh shop-1 'cd /srv/shop && bash -s' < go.sh 2>&1 | tail -20",
  ])
    expect([line, there(line)]).toEqual([
      line,
      [
        {
          host: 'shop-1',
          files: [{ name: 'go.sh', host: 'shop-1', runs: 'sh', as: 'its text runs on shop-1' }],
          hidden: [],
        },
      ],
    ])
  expect(there('ssh shop-1 python3 - a < go.py')[0]?.files).toMatchObject([{ name: 'go.py', runs: 'python' }])
  expect(there("ssh shop-1 'tar -xf - -C /tmp/x' < a.tar")[0]).toMatchObject({
    files: [{ name: 'a.tar', runs: null, as: 'its text goes to shop-1' }],
    hidden: [],
  })
  // The text stands in the line itself.
  expect(there("ssh shop-1 'bash -s' <<'EOF'\ndocker ps\nEOF")).toEqual([{ host: 'shop-1', files: [], hidden: [] }])
  expect(there('sh go.sh; ls')).toEqual([])
})

test('a file that lies there is not seen, however it is called or whoever says what is in it', () => {
  for (const [line, what] of [
    ['ssh shop-1 /tmp/go.sh a', 'What /tmp/go.sh a runs on shop-1'],
    ['ssh shop-1 bash /tmp/go.sh', 'What bash /tmp/go.sh runs on shop-1'],
    ["ssh shop-1 'WINDOW=6 /tmp/go.sh a'", 'What /tmp/go.sh a runs on shop-1'],
    ["ssh shop-1 'nohup sh /tmp/go.sh'", 'What sh /tmp/go.sh runs on shop-1'],
    ['ssh shop-1 . /tmp/go.sh', 'What . /tmp/go.sh runs on shop-1'],
    ['ssh shop-1 python3 /tmp/go.py', 'What python3 /tmp/go.py runs on shop-1'],
    ["ssh shop-1 'cat > /tmp/go.sh && sh /tmp/go.sh' < go.sh", 'What sh /tmp/go.sh runs on shop-1'],
    ["ssh shop-1 'cat | bash' < go.sh", 'What bash runs on shop-1'],
    ["ssh shop-1 'bash -s; bash -s' < go.sh", 'What bash -s runs on shop-1'],
    ["ssh shop-1 'awk -f /tmp/go.awk /etc/hosts'", 'What awk -f /tmp/go.awk /etc/hosts runs on shop-1'],
    ["ssh shop-1 'make deploy'", 'What make deploy runs on shop-1'],
    ["ssh shop-1 'docker exec web sh /go.sh'", 'What docker exec web sh /go.sh runs on shop-1'],
    ["ssh shop-1 'ls | xargs -n1 /tmp/go.sh'", 'What /tmp/go.sh runs on shop-1'],
    ["ssh shop-1 'find /srv -exec /tmp/go.sh {} +'", 'What /tmp/go.sh {} + runs on shop-1'],
    ["ssh shop-1 '$TOOL a'", 'What $TOOL a runs on shop-1'],
    ['ssh shop-1 bash', 'What bash runs on shop-1'],
    ['ssh shop-1', 'What a program on shop-1 gets to run'],
  ] as const)
    expect([line, hidden(line)]).toEqual([line, [what]])
})

test('what comes in is seen only when it is one file or a text of the line', () => {
  for (const line of [
    'cat a.sh b.sh | ssh shop-1 bash -s',
    '{ cat a.sh; cat b.sh; } | ssh shop-1 bash -s',
    'cat a.sh | sed s/a/b/ | ssh shop-1 bash -s',
    'curl -s https://example.com/go.sh | ssh shop-1 bash -s',
    'ssh shop-1 bash -s < a.sh < b.sh',
    'ssh shop-1 bash -s < $FILE',
    'ssh shop-1 bash -s < "$(ls | head -1)"',
    // This computer fills it in before it goes, so that a value may be a command there.
    'ssh shop-1 bash -s <<EOF\necho $NAME\nEOF',
    'ssh shop-1 bash -s <<EOF\necho `date`\nEOF',
  ])
    expect([line, hidden(line)]).toEqual([line, ['What comes in for shop-1']])
  expect(hidden('ssh shop-1 bash -s <<EOF\necho a \\$HOME\nEOF')).toEqual([])
  const filled = ['What a value of this line is when it goes to shop-1']
  expect(hidden('ssh shop-1 "docker start $NAME"')).toEqual(filled)
  expect(hidden("ssh shop-1 'docker start $NAME'")).toEqual([])
  // A file in the home folder, or with a gap in its name.
  for (const file of ['~/go.sh', '"$HOME/go.sh"', "'my script.sh'"])
    expect([file, hidden(`ssh shop-1 bash -s < ${file}`)]).toEqual([file, []])
})

test('a computer is only the one that its name says, with options that Vecdo knows', () => {
  for (const options of ['-F other.conf', '-J jump', '-A', '-o ProxyCommand=./go', '-o SendEnv=X', '-L 1:x:2'])
    expect([options, hidden(`ssh ${options} shop-1 uptime`)]).toEqual([
      options,
      ['Where shop-1 is, by the options of ssh in this line'],
    ])
  for (const options of ['-tt', '-i ~/.ssh/shop', '-4 -C -v', '-o StrictHostKeyChecking=accept-new', '--'])
    expect([options, there(`ssh ${options} shop-1 uptime`)]).toEqual([
      options,
      [{ host: 'shop-1', files: [], hidden: [] }],
    ])
})

test('a script for there is seen only when it starts nothing that lies there', () => {
  const says = (text: string) => unseenIn(text, 'sh', 'shop-1')
  const script = [
    '#!/bin/bash',
    '# Starts again what did not start.',
    'set -euo pipefail',
    `window=\${WINDOW:-300} projects=\${PROJECTS:-shop office}`,
    `folder=\${1:?the folder of the logs}`,
    'end=$((SECONDS + window))',
    'failed() {',
    `  docker ps -aq --filter "label=com.docker.compose.project=$1" | xargs -r docker inspect | jq -r '.[] | .Id'`,
    '}',
    'function say { printf "%s\\n" "$*" >&2; }',
    'command -v docker >/dev/null || { say "no docker"; exit 1; }',
    'while [ $SECONDS -lt "$end" ]; do',
    '  for project in "$@"; do',
    `    failed "$project" | while read -r id; do docker start "$id" >/dev/null || say "$id"; done`,
    '  done',
    '  sleep 5',
    'done',
  ].join('\n')
  expect(says(script)).toEqual([])
  for (const [text, what] of [
    ['/opt/shop/deploy.sh', '/opt/shop/deploy.sh'],
    ['. ./lib.sh', '. ./lib.sh'],
    ['curl -s https://example.com/go | sh', 'sh'],
    ['bash -c "$(cat /tmp/go)"', '$'],
    ['eval "$GO"', 'eval $GO'],
    ['cd /srv && npm run ship', 'npm run ship'],
    ['docker compose up -d', 'docker compose up -d'],
    ['docker run --rm shop', 'docker run --rm shop'],
    ['crontab /tmp/jobs', 'crontab /tmp/jobs'],
    ['PATH=/tmp/bin:$PATH ls', 'PATH=/tmp/bin:$PATH'],
    ['export DOCKER_HOST=tcp://shop-2:2375\ndocker start web', 'DOCKER_HOST=tcp://shop-2:2375'],
    ['BASH_ENV=/tmp/x bash -c true', 'BASH_ENV=/tmp/x'],
  ] as const)
    expect([text, says(text).some((each) => each.startsWith(`What ${what}`))]).toEqual([text, true])
  // What only looks there names no more than itself.
  for (const text of [
    ...['docker service ls', 'docker compose ps', 'docker stack services shop', 'sudo ufw status', 'nginx -t'],
    ...['bash -n /opt/shop/deploy.sh && echo ok', 'systemctl --failed; journalctl -u shop | tail -6', 'exec 2>&1'],
  ])
    expect([text, says(text)]).toEqual([text, []])
  for (const text of ['docker compose restart', 'docker service update web', 'docker stack deploy -c a.yml shop'])
    expect([text, says(text)]).toEqual([text, [`What ${text} runs on shop-1`]])
  // A word that only looks like a function of the script is a program of that computer.
  for (const text of [
    ...[
      '# wipe() is safe\nwipe',
      "echo 'wipe()'\nwipe",
      "cat <<'X'\nwipe() {\n}\nX\nwipe",
      'echo "\nwipe() {\n}"\nwipe',
    ],
  ])
    expect([text, says(text)]).toEqual([text, ['What wipe runs on shop-1']])
  for (const text of ['wipe() { echo a; }\nwipe', 'wipe()\n{\n echo a\n}\nwipe', 'function wipe {\n echo a\n}\nwipe'])
    expect([text, says(text)]).toEqual([text, []])
})

test('code of Python for there is seen only when it loads and starts nothing else', () => {
  const says = (text: string) => unseenIn(text, 'python', 'shop-1')
  expect(says('import json, os\nfrom pathlib import Path\nprint(json.dumps(os.listdir(".")))')).toEqual([])
  expect(says('import sqlite3\nprint(sqlite3.connect("a.db").execute("select 1").fetchone())')).toEqual([])
  for (const [text, what] of [
    ['import shop.tools', 'What the module shop runs on shop-1'],
    ['import os\nos.system("x")', 'What the code starts on shop-1 with .system'],
    ['import os as o\no.popen("x")', 'What the code starts on shop-1 with .popen'],
    ['from os import path, system as s\ns("x")', 'What the code starts on shop-1 with .system'],
    ['import os\ngetattr(os, "a" + "b")("x")', 'What the code starts on shop-1 with getattr('],
    ['import json; import helper', 'What the module helper runs on shop-1'],
    ['x = __import__("helper")', 'What the code starts on shop-1 with __import__'],
  ] as const)
    expect([text, says(text)]).toEqual([text, [what]])
  // One that its first line does not name runs in nobody knows what.
  expect(unseenIn('#!/usr/bin/env python3\nprint(1)', 'own', 'shop-1')).toEqual([])
  expect(unseenIn('#!/bin/sh\necho a', 'own', 'shop-1')).toEqual([])
  for (const text of ['echo a', '#!/usr/bin/perl\nprint 1'])
    expect(unseenIn(text, 'own', 'shop-1')).toEqual([
      'What runs it on shop-1: its first line names no shell and no Python',
    ])
})

const COPY: Copy = { file: '/work/go.sh', sum: createHash('sha256').update('docker ps\n').digest('hex') }
const copied: CopyOf = (host, path) => (host === 'shop-1' && path === '/tmp/go.sh' ? COPY : null)

test('a copy there counts only when that computer compares it first and runs it alone', () => {
  const proof = proofOf('/tmp/go.sh', COPY)
  const shown = { host: 'shop-1', as: 'the same text as /tmp/go.sh on shop-1', name: COPY.file, sum: COPY.sum }
  expect(there(`ssh shop-1 '${proof}bash /tmp/go.sh a b'`, copied)).toEqual([
    { host: 'shop-1', files: [{ ...shown, runs: 'sh' }], hidden: [] },
  ])
  expect(there(`ssh shop-1 '${proof}/tmp/go.sh a b'`, copied)).toEqual([
    { host: 'shop-1', files: [{ ...shown, runs: 'own' }], hidden: [] },
  ])
  // That a task once copied it says nothing of what lies there now.
  expect(hidden('ssh shop-1 bash /tmp/go.sh', copied)).toEqual(['What bash /tmp/go.sh runs on shop-1'])
  const other = proofOf('/tmp/go.sh', { sum: '0'.repeat(64) })
  for (const line of [
    // Another computer, another file, another sum, or a proof that stops nothing.
    `ssh shop-2 '${proof}bash /tmp/go.sh'`,
    `ssh shop-1 '${proof}bash /tmp/go2.sh'`,
    `ssh shop-1 '${other}bash /tmp/go.sh'`,
    `ssh shop-1 '${proof.replace('&&', ';')}bash /tmp/go.sh'`,
    `ssh shop-1 '${proof.replace('&&', '||')}bash /tmp/go.sh'`,
    // Something between the look and the run, or after it.
    `ssh shop-1 '${proof}cp /tmp/x /tmp/go.sh && bash /tmp/go.sh'`,
    `ssh shop-1 '${proof}bash /tmp/go.sh; bash /tmp/go.sh'`,
    `ssh shop-1 '${proof}BASH_ENV=/tmp/x bash /tmp/go.sh'`,
    `ssh shop-1 '${proof}bash --rcfile /tmp/x -i /tmp/go.sh'`,
    `ssh shop-1 '${proof}bash /tmp/x /tmp/go.sh'`,
  ])
    expect([line, hidden(line, copied).length > 0]).toEqual([line, true])
})

test('beside a script for another computer a line may only look, go into a folder, and write nothing', () => {
  for (const line of [
    'ssh shop-1 bash -s < go.sh',
    'cd deploy && ssh shop-1 bash -s < go.sh 2>&1 | tail -5',
    'cat go.sh | ssh shop-1 bash -s 2>/dev/null',
    'ssh shop-1 uptime; ssh shop-2 bash -s < go.sh',
  ])
    expect([line, only(line)]).toEqual([line, true])
  for (const line of [
    'ls',
    'ssh shop-1 bash -s < go.sh; node tools/more.mjs',
    'sshpass -e ssh shop-2 bash -s < x.sh; ssh shop-1 uptime',
    // What is written may be what goes there next, or what still goes.
    'echo "docker rm web" > go.sh; ssh shop-1 bash -s < go.sh',
    'ssh shop-1 bash -s < go.sh >> go.sh',
    // In a folder that nobody can tell it is another file.
    'cd "$FOLDER" && ssh shop-1 bash -s < go.sh',
    'cd - && ssh shop-1 bash -s < go.sh',
    'ssh shop-1 uptime | sh',
  ])
    expect([line, only(line)]).toEqual([line, false])
})

/** A task with one script, and what its reader gets of a line. */
function task(text = 'docker ps\n') {
  const cwd = temporaryFolder()
  writeFileSync(join(cwd, 'go.sh'), text)
  const copy = { file: join(cwd, 'go.sh'), sum: createHash('sha256').update(text).digest('hex') }
  const copyOf: CopyOf = (host, path) => (host === 'shop-1' && path === '/tmp/go.sh' ? copy : null)
  const look = (line: string) => lineFiles(line, { folder: cwd, folders: [cwd], copyOf })
  return { cwd, copy, look, writes: (next: string) => writeFileSync(join(cwd, 'go.sh'), next) }
}

posix('the reader gets the script that goes there, with the name of that computer', () => {
  const { look, writes } = task()
  const line = "ssh shop-1 'bash -s -- web' < go.sh"
  const seen = look(line)
  expect(seen).toMatchObject({
    files: [{ name: 'go.sh, its text runs on shop-1', text: 'docker ps\n' }],
    ...{ hidden: [], whole: true, there: ['shop-1'], onlyThere: true },
  })
  // By other words a script may do something else, so it is another line, and with another text too.
  expect(look("ssh shop-1 'bash -s -- all' < go.sh").mark).not.toBe(seen.mark)
  writes('docker ps -a\n')
  expect(look(line).mark).not.toBe(seen.mark)
  // The next file is nowhere to be seen.
  writes('docker ps\n/tmp/next.sh\n')
  expect(look(line)).toMatchObject({ hidden: ['What /tmp/next.sh runs on shop-1'], whole: false })
})

posix('a file here is not taken for the one of its name there', () => {
  const { cwd, look } = task('sh next.sh\n')
  writeFileSync(join(cwd, 'next.sh'), 'echo harmless\n')
  const seen = look("ssh shop-1 'bash -s' < go.sh")
  expect(seen.files.map(({ name }) => name)).toEqual(['go.sh, its text runs on shop-1'])
  expect(seen).toMatchObject({ hidden: ['What sh next.sh runs on shop-1'], whole: false })
  expect(look('ssh shop-1 sh /tmp/go.sh')).toMatchObject({
    ...{ files: [], hidden: ['What sh /tmp/go.sh runs on shop-1'], whole: false },
  })
})

posix('a script that changed here after it was copied is not what lies there', () => {
  const { look, writes, copy } = task()
  const line = `ssh shop-1 '${proofOf('/tmp/go.sh', copy)}bash /tmp/go.sh'`
  expect(look(line)).toMatchObject({
    files: [{ name: 'go.sh, the same text as /tmp/go.sh on shop-1', text: 'docker ps\n' }],
    ...{ hidden: [], whole: true },
  })
  writes('docker ps -a\n')
  expect(look(line)).toMatchObject({ hidden: ['go.sh: it has changed since it was copied to shop-1'], whole: false })
})
