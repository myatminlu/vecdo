import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { proofOf } from '../src/line-there.ts'
import { OwnThere } from '../src/own-there.ts'
import { temporaryFolder } from './helpers.ts'

// What a turn may take away again on another computer without a question: only what the engine saw it make there. The
// lines are only text, what they printed is written here, and no computer is called.

// The files are named as on macOS and Linux.
const posix = test.skipIf(process.platform === 'win32')

const ID = 'a1b2c3d4e5f6'.repeat(6).slice(0, 64)
const REAL = 'f0e1d2c3b4a5'.repeat(6).slice(0, 64)

/** A turn, and a command of it that ended as the test says. */
function turn(folder: string | null = '/work') {
  let clock = 0
  const own = new OwnThere(() => clock)
  let step = 0
  const runs = (line: string, { ok = true, printed = '', asked = true, by = 'one' } = {}) => {
    const its = `${++step}`
    own.begins(by, its, { line, folder, asked })
    own.ended(by, its, ok, printed)
  }
  const takes = (line: string, by = 'one') => own.takes(by, line)
  return { own, runs, takes, later: (minutes: number) => (clock += minutes * 60_000) }
}
const MAKES = 'ssh shop-1 docker run -d --name try-1 redis:8 sleep 600'

test('a container that the turn made goes by its id, and by its name its agent hears how to write it', () => {
  for (const line of [
    ...[MAKES, 'ssh shop-1 docker create --name try-1 redis:8', 'ssh shop-1 docker run --detach --name=try-1 redis:8'],
  ]) {
    const { runs, takes } = turn()
    runs(line, { printed: `Pulling redis\n${ID}\n` })
    for (const verb of ['rm -f', 'rm', 'stop', 'stop -t 1', 'kill', 'container rm -f'])
      for (const id of [ID, ID.slice(0, 12)])
        expect([line, verb, takes(`ssh shop-1 docker ${verb} ${id}`)]).toEqual([line, verb, 'own'])
    expect(takes('ssh shop-1 docker rm -f try-1')).toEqual({ write: `ssh shop-1 docker rm -f ${ID}` })
  }
})

test('a container that it did not make stays the owner’s, however it is called', () => {
  const { runs, takes } = turn()
  runs(MAKES, { printed: ID })
  for (const line of [
    // One that only looks alike, by its name or the start of its id, and one beside its own.
    'ssh shop-1 docker rm -f try-10',
    'ssh shop-1 docker rm -f try',
    `ssh shop-1 docker rm -f ${REAL}`,
    `ssh shop-1 docker rm -f ${ID.slice(0, 11)}`,
    `ssh shop-1 docker rm -f ${ID} ${REAL}`,
    `ssh shop-1 docker rm -f ${ID} web`,
    // Another computer, or one that the options lead to.
    `ssh shop-2 docker rm -f ${ID}`,
    `ssh -F other.conf shop-1 docker rm -f ${ID}`,
    // More than that, before it, after it or in it.
    `ssh shop-1 'docker rm -f ${ID}; docker rm -f web'`,
    `ssh shop-1 docker rm -f ${ID} && ssh shop-1 docker rm -f web`,
    `ssh shop-1 'docker rm -f ${ID} $(docker ps -q)'`,
    `ssh shop-1 docker -H tcp://shop-2:2375 rm -f ${ID}`,
    // Its volumes may be those of another one, and a start runs what nobody looked at.
    `ssh shop-1 docker rm -f -v ${ID}`,
    `ssh shop-1 docker start ${ID}`,
    `ssh shop-1 docker restart ${ID}`,
    'ssh shop-1 docker system prune -f',
    `docker rm -f ${ID}`,
  ])
    expect([line, takes(line)]).toEqual([line, null])
  // It is of this turn alone, and of no other agent.
  expect(takes(`ssh shop-1 docker rm -f ${ID}`, 'two')).toBeNull()
})

test('that a task says it made one is nothing, only what the engine saw end well', () => {
  const none = (line: string, how: { ok?: boolean; printed?: string } = {}) => {
    const { runs, takes } = turn()
    runs(line, { printed: ID, ...how })
    expect([line, takes(`ssh shop-1 docker rm -f ${ID}`), takes('ssh shop-1 docker rm -f try-1')]).toEqual([
      ...[line, null, null],
    ])
  }
  none(MAKES, { ok: false })
  none(MAKES, { printed: '' })
  none(MAKES, { printed: 'try-1' })
  none(MAKES, { printed: `${ID}\nstarted` })
  // These print an id, or what a container says, and make none.
  none(`ssh shop-1 echo ${ID}`)
  none('ssh shop-1 docker run --name try-1 redis:8 cat /id')
  none('ssh shop-1 docker run --rm -d --name try-1 redis:8')
  none('ssh shop-1 docker inspect -f {{.Id}} web')
  none(`${MAKES}; ssh shop-1 docker inspect -f {{.Id}} web`)
  none('ssh shop-1 "docker run -d --name try-1 redis:8; docker inspect -f {{.Id}} web"')
  none(`${MAKES} | tail -1`)
  none(`echo ${ID} # docker run -d --name try-1 redis:8`)
  // After a restart of the engine nobody knows it.
  expect(new OwnThere().takes('one', `ssh shop-1 docker rm -f ${ID}`)).toBeNull()
})

test('one that gets more of that computer than Vecdo knows as harmless is none of its own, and changes something there', () => {
  const next = 'ssh shop-1 docker create --name try-2 redis:8'
  for (const options of [
    ...['-v /srv/shop:/data', '--volume=/srv/shop:/data', '--mount type=bind,src=/srv,dst=/data', '--volumes-from web'],
    ...['--privileged', '--device /dev/sda', '--pid host', '--cap-add SYS_ADMIN', '--security-opt seccomp=unconfined'],
    // None of it is guessed: what Vecdo does not know may be any of these, or have the next word as its value.
    ...['--new-option', '--gpus all', '-dit', '-it'],
  ]) {
    const { runs, takes } = turn()
    runs(`ssh shop-1 docker run -d ${options} --name try-1 redis:8`, { printed: ID })
    expect([options, takes(`ssh shop-1 docker rm -f ${ID}`)]).toEqual([options, null])
    // It may have written over what is there, so nothing that comes after it is its own either.
    runs(next, { printed: REAL })
    expect([options, takes(`ssh shop-1 docker rm -f ${REAL}`)]).toEqual([options, null])
  }
  // What gives it a port, a limit or a value of its own is known.
  const { runs, takes } = turn()
  runs(
    'ssh shop-1 docker run -d --rm -p 8081:80 -e MODE=try --memory=512m --name try-1 redis:8 redis-server --save ""',
    {
      printed: ID,
    },
  )
  expect(takes('ssh shop-1 docker rm -f try-1')).toEqual({ write: `ssh shop-1 docker rm -f ${ID}` })
  // Behind the image stand the words of the program in it, which name nothing.
  const inner = turn()
  inner.runs('ssh shop-1 docker run -d redis:8 redis-server --name shop-db', { printed: ID })
  expect(inner.takes('ssh shop-1 docker rm -f shop-db')).toBeNull()
  expect(inner.takes(`ssh shop-1 docker rm -f ${ID}`)).toBe('own')
})

test('after a tool that may change something elsewhere nothing there is its own any more', () => {
  const rm = `ssh shop-1 docker rm -f ${ID}`
  const { own, runs, takes } = turn()
  runs(MAKES, { printed: ID })
  own.changes('two')
  expect(takes(rm)).toBe('own')
  own.changes('one')
  expect(takes(rm)).toBeNull()
  // Nor what it makes after that, which may already stand in the place of another one.
  runs('ssh shop-1 docker create --name try-2 redis:8', { printed: REAL })
  expect(takes(`ssh shop-1 docker rm -f ${REAL}`)).toBeNull()
})

test('a container that people may use by now stays the owner’s', () => {
  const rm = `ssh shop-1 docker rm -f ${ID}`
  // Something else was changed in this turn, before it or after it, so that it may have taken the place of another one.
  for (const [before, after] of [
    ['ssh shop-1 docker rm -f web', null],
    [null, 'ssh shop-1 docker rm -f web'],
    [null, 'ssh shop-1 systemctl reload nginx'],
    [null, `scp shop.conf shop-1:/etc/nginx/conf.d/shop.conf`],
    [null, 'sh tools/switch.sh'],
  ] as const) {
    const { runs, takes } = turn()
    if (before) runs(before)
    runs(MAKES, { printed: ID })
    expect([before, takes(rm)]).toEqual([before, before ? null : 'own'])
    if (after) runs(after)
    expect([after, takes(rm)]).toEqual([after, null])
  }
  // Looking there changes nothing, and neither do others of its own.
  const { runs, takes, later } = turn()
  runs(MAKES, { printed: ID })
  runs('ssh shop-1 docker logs try-1', { asked: false })
  runs('ssh shop-1 docker create --name try-2 redis:8', { printed: REAL })
  runs(`ssh shop-1 docker rm -f ${REAL}`)
  expect(takes(rm)).toBe('own')
  // After half an hour nobody knows who uses it.
  later(29)
  expect(takes(rm)).toBe('own')
  later(2)
  expect(takes(rm)).toBeNull()
})

posix('a copy in a temporary folder goes when that computer proves that it is still the copy', () => {
  const cwd = temporaryFolder()
  writeFileSync(join(cwd, 'go.sh'), 'docker ps\n')
  const sum = createHash('sha256').update('docker ps\n').digest('hex')
  const proof = proofOf('/tmp/go.sh', { sum })
  const { own, runs, takes } = turn(cwd)
  runs('scp -q go.sh shop-1:/tmp/go.sh')
  expect(own.copyOf('one', 'shop-1', '/tmp/go.sh')).toEqual({ file: join(cwd, 'go.sh'), sum })
  // By its name alone another file may go, so its agent hears the line that proves it.
  const write = `ssh shop-1 '${proof}rm /tmp/go.sh'`
  expect(takes('ssh shop-1 rm /tmp/go.sh')).toEqual({ write })
  expect(takes(write)).toBe('own')
  expect(takes(`ssh shop-1 '${proof}rm -f /tmp/go.sh'`)).toBe('own')
  for (const line of [
    'ssh shop-1 rm /tmp/other.sh',
    'ssh shop-1 rm -rf /tmp',
    'ssh shop-2 rm /tmp/go.sh',
    `ssh shop-2 '${proof}rm /tmp/go.sh'`,
    `ssh shop-1 '${proof}rm /tmp/go.sh /srv/shop'`,
    `ssh shop-1 '${proof}rm /tmp/go.sh; rm /srv/shop'`,
    `ssh shop-1 '${proof.replace('&&', '||')}rm /tmp/go.sh'`,
    `ssh shop-1 '${proofOf('/tmp/go.sh', { sum: ID })}rm /tmp/go.sh'`,
  ])
    expect([line, takes(line)]).toEqual([line, null])
  // A copy into a folder names the file in it. Elsewhere than in a temporary folder none goes by itself.
  runs('scp go.sh shop-1:/var/tmp/')
  expect(own.copyOf('one', 'shop-1', '/var/tmp/go.sh')).toMatchObject({ sum })
  runs('scp go.sh shop-1:/usr/local/bin/go')
  expect(own.copyOf('one', 'shop-1', '/usr/local/bin/go')).toMatchObject({ sum })
  expect(takes('ssh shop-1 rm /usr/local/bin/go')).toBeNull()
  own.ends('one')
  expect(takes(write)).toBeNull()
})

posix('a copy that failed, or of which nobody knows what was copied, is none', () => {
  const cwd = temporaryFolder()
  const file = join(cwd, 'go.sh')
  writeFileSync(file, 'docker ps\n')
  const { own, runs } = turn(cwd)
  const copy = () => own.copyOf('one', 'shop-1', '/tmp/go.sh')
  runs('scp go.sh shop-1:/tmp/go.sh', { ok: false })
  expect(copy()).toBeNull()
  // It changed while it was copied.
  own.begins('one', 'a', { line: 'scp go.sh shop-1:/tmp/go.sh', folder: cwd, asked: true })
  writeFileSync(file, 'docker ps -a\n')
  own.ended('one', 'a', true, '')
  expect(copy()).toBeNull()
  for (const line of [
    ...['scp gone.sh shop-1:/tmp/go.sh', 'scp -r . shop-1:/tmp/go.sh', 'scp shop-2:/tmp/go.sh shop-1:/tmp/go.sh'],
    ...['scp go.sh shop-1:go.sh', 'scp go.sh shop-1:/tmp/../etc/go.sh', 'scp $FILE shop-1:/tmp/go.sh'],
    ...['scp -F x.conf go.sh shop-1:/tmp/go.sh', 'scp go.sh shop-1:/tmp/go.sh; sh x.sh', 'cp go.sh /tmp/go.sh'],
  ]) {
    runs(line)
    expect([line, copy()]).toEqual([line, null])
  }
  // One that worked, and then one that begins anew and may be cut off in the middle.
  runs('scp go.sh shop-1:/tmp/go.sh')
  expect(copy()).not.toBeNull()
  own.begins('one', 'b', { line: 'scp go.sh shop-1:/tmp/go.sh', folder: cwd, asked: true })
  expect(copy()).toBeNull()
  // Where nobody says the folder, only a whole path tells the file.
  const elsewhere = turn(null)
  elsewhere.runs('scp go.sh shop-1:/tmp/go.sh')
  expect(elsewhere.own.copyOf('one', 'shop-1', '/tmp/go.sh')).toBeNull()
  elsewhere.runs(`scp ${file} shop-1:/tmp/go.sh`)
  expect(elsewhere.own.copyOf('one', 'shop-1', '/tmp/go.sh')).toMatchObject({ file })
})
