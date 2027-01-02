import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { lineFiles } from '../src/line-files.ts'
import { type Copy, type CopyOf, isOnlyThere, proofOf, thereIn } from '../src/line-there.ts'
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
  for (const [line, runs] of [
    ["ssh shop-1 'bash -s -- a b' < go.sh", 'bash'],
    ['ssh shop-1 bash -s -- a b < go.sh', 'bash'],
    ['ssh -T -o BatchMode=yes -o ConnectTimeout=5 -p 2222 shop-1 bash -s < go.sh', 'bash'],
    ['ssh -qTp2222 -l web shop-1 bash -s < go.sh', 'bash'],
    ['timeout 60 ssh shop-1 bash < go.sh', 'bash'],
    ['cat go.sh | ssh shop-1 bash -s', 'bash'],
    ["ssh shop-1 'WINDOW=6 sudo -u nginx bash -s -- shop' < go.sh", 'bash'],
    ["ssh shop-1 'cd /srv/shop && timeout -s kill 60 bash -euo pipefail -s' < go.sh 2>&1 | tail -20", 'bash'],
    // The shell that a computer starts by itself may be any.
    ['ssh shop-1 < go.sh', 'sh'],
    ["ssh shop-1 'sh -s' < go.sh", 'sh'],
    // In the home folder there nobody else put a module.
    ['ssh shop-1 python3 - a < go.sh', 'python -I'],
    ["ssh shop-1 'cd /tmp/x && python3 - a' < go.sh", 'python'],
    ["ssh shop-1 'python3 -I - a' < go.sh", 'python -I'],
  ] as const)
    expect([line, there(line)]).toEqual([
      line,
      [
        {
          host: 'shop-1',
          files: [
            {
              name: 'go.sh',
              host: 'shop-1',
              runs,
              as: 'its text runs on shop-1',
              ...(line.includes('cd ') && { moves: true }),
            },
          ],
          hidden: [],
        },
      ],
    ])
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
    ["ssh shop-1 'find /srv -exec /tmp/go.sh {} +'", 'What /tmp/go.sh {} runs on shop-1'],
    ["ssh shop-1 'sudo -u nginx bash /opt/deploy.sh'", 'What bash /opt/deploy.sh runs on shop-1'],
    ["ssh shop-1 'timeout -s kill 5 /tmp/go.sh'", 'What /tmp/go.sh runs on shop-1'],
    ["ssh shop-1 'trap /tmp/go.sh EXIT'", 'What /tmp/go.sh runs on shop-1'],
    ["ssh shop-1 'bash /tmp/next.sh -s' < go.sh", 'What bash /tmp/next.sh -s runs on shop-1'],
    ["ssh shop-1 'read x; bash -s' < go.sh", 'What bash -s runs on shop-1'],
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
    'ssh shop-1 bash -s <<EOF\necho \\\\$NAME\nEOF',
    'ssh shop-1 bash -s <<< "docker start $NAME"',
    // Only the last of several goes there.
    "ssh shop-1 bash -s <<'A' <<'B'\nls\nA\nls\nB",
    "ssh shop-1 bash -s <<'A' < go.sh\nls\nA",
  ])
    expect([line, hidden(line)]).toEqual([line, ['What comes in for shop-1']])
  // With a \ in front it goes there as it is, and is a command there.
  expect(hidden('ssh shop-1 bash -s <<EOF\necho a \\$HOME\nEOF')).toEqual([])
  expect(hidden("ssh shop-1 bash -s <<< 'docker start $NAME'")).toEqual([])
  expect(hidden('ssh shop-1 bash -s <<EOF\necho \\$(/tmp/go.sh)\nEOF')).toEqual(['What /tmp/go.sh runs on shop-1'])
  const filled = ['What a value of this line is when it goes to shop-1']
  expect(hidden('ssh shop-1 "docker start $NAME"')).toEqual(filled)
  expect(hidden("ssh shop-1 'docker start $NAME'")).toEqual([])
  expect(hidden('ls | xargs ssh shop-1 echo')).toEqual([...filled, 'What comes in for shop-1'])
  // A file in the home folder, or with a gap in its name.
  for (const file of ['~/go.sh', '"$HOME/go.sh"', "'my script.sh'"])
    expect([file, hidden(`ssh shop-1 bash -s < ${file}`)]).toEqual([file, []])
})

test('a script that the line itself writes first is seen as it stands in the line', () => {
  const sends = (name: string, text = 'docker ps\n') =>
    `cat > ${name} <<'EOF'\n${text}EOF\nssh shop-1 'bash -s' < ${name}`
  const written = (line: string) => there(line).flatMap(({ files }) => files.map((file) => file.isWritten === true))
  for (const line of [
    ...[sends('go.sh'), sends('/tmp/go.sh'), sends('deploy/go.sh'), sends('"$TMPDIR/x/go.sh"'), sends('$HOME/go.sh')],
    ...[`mkdir -p deploy; ${sends('deploy/go.sh')} 2>&1 | tail -5; date`, `cd deploy\n${sends('go.sh')} > /tmp/out`],
    `cat > go.sh <<'EOF'\ndocker ps\nEOF\ncat go.sh | ssh shop-1 bash -s`,
  ]) {
    expect([line, hidden(line)]).toEqual([line, []])
    expect([line, written(line)]).toEqual([line, [true]])
  }
  expect(hidden(sends('go.sh', '/tmp/next.sh\n'))).toEqual(['What /tmp/next.sh runs on shop-1'])
  const text = "cat > go.sh <<'EOF'\ndocker ps\nEOF\n"
  const goes = 'ssh shop-1 bash -s < go.sh'
  for (const line of [
    // What is in it then the line does not say: a value, more of it, a second time, or only sometimes.
    `cat > go.sh <<EOF\ndocker ps $X\nEOF\n${goes}`,
    `cat >> go.sh <<'EOF'\ndocker ps\nEOF\n${goes}`,
    ...[`${text}${text}${goes}`, `false && ${text}${goes}`, `for n in 1 2; do ${text}${goes}; done`],
    ...[`cat a.sh - > go.sh <<'EOF'\nls\nEOF\n${goes}`, `ls | cat > go.sh; ${goes}`, `${goes}; ${text}`],
    // Something else may write there too, also by another name for it, and a cat of its own is another one.
    ...[`${text}node make.mjs; ${goes}`, `${text}cp a.sh go.sh; ${goes}`, `${text}echo a >> go.sh; ${goes}`],
    ...[`${text}echo a > other.sh; ${goes}`, `${text}uniq a.sh go.sh; ${goes}`, `${text}${goes} >> go.sh`],
    `cat() { ./other.sh; }; ${text}${goes}`,
    // From another folder the name means another file, and so does one of another folder.
    ...[`${text}cd deploy; ${goes}`, `cat > /tmp/go.sh <<'EOF'\nls\nEOF\n${goes}`],
  ])
    expect([line, written(line).includes(true)]).toEqual([line, false])
  // Where such a folder is another one by then, nobody can tell the file at all.
  for (const line of [
    ...['TMPDIR=/tmp/x; ssh shop-1 bash -s < $TMPDIR/go.sh', 'export TMPDIR; ssh shop-1 bash -s < $TMPDIR/go.sh'],
    ...['. ./env; ssh shop-1 bash -s < $TMPDIR/go.sh', `: \${HOME:=/tmp/x}; ssh shop-1 bash -s < $HOME/go.sh`],
    ...["ssh shop-1 bash -s < '$TMPDIR/go.sh'", 'TMPDIR=/tmp/x ssh shop-1 bash -s < $TMPDIR/go.sh'],
  ])
    expect([line, hidden(line)]).toEqual([line, ['What comes in for shop-1']])
  expect(hidden('echo $TMPDIR $TMPDIRS; ssh shop-1 bash -s < $TMPDIR/go.sh')).toEqual([])
})

test('a computer is only the one that its name says, with options that Vecdo knows', () => {
  for (const options of ['-F other.conf', '-J jump', '-A', '-o ProxyCommand=./go', '-o SendEnv=X', '-L 1:x:2'])
    expect([options, hidden(`ssh ${options} shop-1 uptime`)]).toEqual([
      options,
      ['Where shop-1 is, by the options of ssh in this line'],
    ])
  // Another user, and another PATH, may have another ssh, or other settings of it.
  for (const before of ['sudo', 'sudo -u web', 'doas', 'PATH=/tmp/x', 'env HOME=/tmp/x', '/tmp/ssh; sudo'])
    expect([before, hidden(`${before} ssh shop-1 uptime`)]).toEqual([
      before,
      ['Where shop-1 is, by the options of ssh in this line'],
    ])
  // A value that may be several words may bring another option, or another computer.
  for (const line of ['ssh -p $PORT shop-1 uptime', 'ssh -l $WHO shop-1 uptime', 'timeout $LIMIT ssh shop-1 uptime'])
    expect([line, hidden(line)]).toEqual([line, ['Where shop-1 is, by the options of ssh in this line']])
  for (const line of ['ssh $WHERE uptime', 'ssh "$WHERE" uptime', 'ssh "$@" shop-1 uptime', 'ssh {-p,22} shop-1 ls'])
    expect([line, hidden(line).length > 0]).toEqual([line, true])
  for (const options of [
    '-tt',
    '-i ~/.ssh/shop',
    '-4 -C -v',
    '-o StrictHostKeyChecking=accept-new',
    '--',
    '-p "$PORT"',
  ])
    expect([options, there(`ssh ${options} shop-1 uptime`)]).toEqual([
      options,
      [{ host: 'shop-1', files: [], hidden: [] }],
    ])
})

const COPY: Copy = { file: '/work/go.sh', sum: createHash('sha256').update('docker ps\n').digest('hex') }
const copied: CopyOf = (host, path) => (host === 'shop-1' && path === '/tmp/go.sh' ? COPY : null)

test('a copy there counts only when that computer compares it first and runs it alone', () => {
  const proof = proofOf('/tmp/go.sh', COPY)
  const shown = { host: 'shop-1', as: 'the same text as /tmp/go.sh on shop-1', name: COPY.file, sum: COPY.sum }
  expect(there(`ssh shop-1 '${proof}bash /tmp/go.sh a b'`, copied)).toEqual([
    { host: 'shop-1', files: [{ ...shown, runs: 'bash' }], hidden: [] },
  ])
  for (const [rest, runs] of [
    ['/tmp/go.sh a b', 'own'],
    ['sh -eu /tmp/go.sh a b', 'sh'],
    ['sudo -u nginx bash /tmp/go.sh', 'bash'],
    ['WINDOW=6 timeout -s kill 5 /tmp/go.sh', 'own'],
    ['python3 -I /tmp/go.sh', 'python -I'],
  ] as const)
    expect([rest, there(`ssh shop-1 '${proof}${rest}'`, copied)]).toEqual([
      rest,
      [{ host: 'shop-1', files: [{ ...shown, runs }], hidden: [] }],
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
    // What starts it runs another file, or gives it to one.
    `ssh shop-1 '${proof}/tmp/sudo /tmp/go.sh'`,
    `ssh shop-1 '${proof}sudo --what bash /tmp/go.sh'`,
    `ssh shop-1 '${proof}env -S /tmp/go.sh'`,
    `ssh shop-1 '${proof}PATH=/tmp/x bash /tmp/go.sh'`,
    `ssh shop-1 '${proof}xargs bash /tmp/go.sh'`,
    `ssh shop-1 '${proof}bash -c /tmp/x /tmp/go.sh'`,
    `ssh shop-1 '${proof}cat /tmp/go.sh | bash'`,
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

posix(
  'where the line writes the script first, its reader gets what is there already too, because that may fail',
  () => {
    const { look, writes } = task('docker ps\n/tmp/next.sh\n')
    const line = (name: string) => `cat > ${name} <<'EOF'\ndocker ps\nEOF\nssh shop-1 'bash -s' < ${name}`
    expect(look(line('new.sh'))).toMatchObject({ files: [], hidden: [], whole: true })
    expect(look(line('go.sh'))).toMatchObject({
      files: [{ name: 'go.sh, its text runs on shop-1', text: 'docker ps\n/tmp/next.sh\n' }],
      ...{ hidden: ['What /tmp/next.sh runs on shop-1'], whole: false },
    })
    writes('docker ps -a\n')
    expect(look(line('go.sh'))).toMatchObject({ files: [{ text: 'docker ps -a\n' }], hidden: [], whole: true })
  },
)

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
