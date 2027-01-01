import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { NOBODY, NOWHERE } from '../src/line-fates.ts'
import { LineJudge, type LineToJudge } from '../src/line-judge.ts'
import { LineReader } from '../src/line-reader.ts'
import { proofOf } from '../src/line-there.ts'
import { OwnThere } from '../src/own-there.ts'
import { type Concern, concernsOf, MERGE_PULL, UNREADABLE } from '../src/policy.ts'
import { temporaryFolder } from './helpers.ts'

// The whole way of a line through its readers, with models of the test in their place: what is asked of them and when, and
// what comes out. The lines are only text and none is run.

// The lines and folders are those of macOS and Linux.
const posix = test.skipIf(process.platform === 'win32')

type Says = { does?: string[]; sure?: boolean; what?: string } | string | null
const NOTHING: Says = {}
const by = [
  { account: 'a', model: 'sonnet' },
  { account: 'a', model: 'opus' },
] as const

/** A judge whose two readers say what the test tells them, and a task with a script. `asked`: what each was given. */
function judge(first: Says = NOTHING, second: Says = first) {
  const cwd = temporaryFolder()
  writeFileSync(join(cwd, 'go.sh'), 'print 1\n')
  const says = { sonnet: first, opus: second } as Record<string, Says>
  const asked: { model: string; text: string }[] = []
  let clock = 0
  const reader = new LineReader({
    async ask({ model }: (typeof by)[number], { text }) {
      asked.push({ model, text })
      const said = says[model] ?? null
      if (said === null || typeof said === 'string') return said
      return JSON.stringify({ does: [], sure: true, what: 'It does something.', ...said })
    },
    now: () => clock,
  })
  const own = new OwnThere(() => clock)
  const judges = new LineJudge(reader, own, () => clock)
  /** Asked as in a chat of This computer, by what the policy finds, or by `open`. */
  const of = (line: string, more: Partial<LineToJudge<(typeof by)[number]>> = {}) =>
    judges.judge({
      ...{ line, place: { folder: cwd, folders: [cwd] }, system: 'macOS', branch: null, turn: 'one' },
      where: { held: true, computer: true, asks: { push: true, publish: true, branch: false } },
      open: concernsOf(line, cwd, cwd, 0, true).filter(({ told, own }) => !told && !own),
      ...{ readers: { by, language: 'Burmese' }, chat: more.turn ?? 'one', ...more },
    })
  return { cwd, says, asked, judges, own, of, later: (ms: number) => (clock += ms) }
}
const fate = async (verdict: ReturnType<LineJudge['judge']>) => (await verdict).fate
const RUNS = { does: 'runs' }
const AS_BEFORE = { does: 'asBefore' }
/** A program by a value, which the policy does not read. */
const READ = 'S=sh; $S go.sh'
/** The same with a script that is nowhere. */
const GONE = 'S=sh; $S gone.sh'
const MERGE: Concern[] = [{ category: 'push', title: MERGE_PULL }]

posix('a line of which the policy asks nothing waits for nobody', async () => {
  const { of, asked } = judge({ does: ['secret'] })
  for (const line of ['ls', 'mkdir -p out && touch out/a.txt', 'pnpm test'])
    expect(await fate(of(line))).toEqual(AS_BEFORE)
  expect(asked).toEqual([])
})

posix('one that the policy only cannot read runs once both see all of it and find nothing', async () => {
  const { of, asked, cwd } = judge()
  const { fate, still } = await of(READ)
  expect(fate).toEqual(RUNS)
  expect(asked.map(({ model }) => model).toSorted()).toEqual(['opus', 'sonnet'])
  for (const { text } of asked) expect(text).toContain('print 1')
  // The same is not read twice, and only what was read may run.
  expect((await of(READ)).fate).toEqual(RUNS)
  expect([asked.length, still()]).toEqual([2, true])
  writeFileSync(join(cwd, 'go.sh'), 'print 2\n')
  expect(still()).toBe(false)
  expect((await of(READ)).fate).toEqual(RUNS)
  expect(asked.length).toBe(4)
})

posix(
  'a line that only looks needs no model, also where nobody can read it, but with nothing that is not shown',
  async () => {
    const open: Concern[] = [{ category: 'data', title: UNREADABLE, unread: true, rule: 'git status' }]
    const { of, asked } = judge({ does: ['secret'] })
    expect(await fate(of('git status', { open }))).toEqual(RUNS)
    expect(await fate(of('git status', { open, readers: null }))).toEqual(RUNS)
    // What the policy finds in it is asked as before.
    expect(await fate(of('git status', { open: MERGE, readers: null }))).toEqual(AS_BEFORE)
    expect(asked).toEqual([])
    // The settings of this repository start something at each git status, which the line does not say.
    const evil = judge()
    const meta = temporaryFolder()
    writeFileSync(join(meta, 'HEAD'), 'ref: refs/heads/main\n')
    writeFileSync(join(meta, 'config'), '[core]\n\trepositoryformatversion = 0\n\tfsmonitor = $TOOL/watch\n')
    writeFileSync(join(evil.cwd, '.git'), `gitdir: ${meta}\n`)
    expect(await fate(evil.of('git status'))).toEqual({
      does: 'plainer',
      why: 'Vecdo could not see all that it runs: The folder of the task: what its settings start',
    })
    expect(evil.asked).toEqual([])
    // Whoever decides it reads what they made of the line, which they could not let run.
    expect(await fate(evil.of('git status'))).toEqual({ does: 'asBefore', what: 'It does something.' })
  },
)

posix('what both find is the owner’s, and what one finds is written more plainly first', async () => {
  const found = { does: ['elsewhere'], what: 'It deploys the shop.' }
  expect(await fate(judge(found).of(READ))).toMatchObject({ does: 'critical', what: 'It deploys the shop.' })
  for (const [first, second] of [
    [found, NOTHING],
    [NOTHING, found],
  ] as const) {
    const { of } = judge(first, second)
    const why = 'An AI that read it says: “It deploys the shop.”'
    expect(await fate(of(READ))).toEqual({ does: 'plainer', why })
    // The same line again is decided as it stands, by somebody who reads what one of them found.
    expect(await fate(of(READ))).toEqual({ does: 'asBefore', what: 'It deploys the shop.' })
  }
})

posix('who also names something that did not show itself has not read all of it, however sure they are', async () => {
  const [found, unseen] = [{ does: ['elsewhere'] }, { does: ['elsewhere', 'unseen'] }]
  expect(await judge(found).of(READ)).toMatchObject({ fate: { does: 'critical', finds: ['elsewhere'] }, whole: true })
  for (const [first, second] of [
    [unseen, found],
    [found, unseen],
  ] as const) {
    const verdict = await judge(first, second).of(READ)
    expect(verdict.fate).toMatchObject({ does: 'critical', finds: ['elsewhere', 'unseen'] })
    expect(verdict.whole).toBeUndefined()
  }
})

posix('what the policy finds no reader lets run, whatever they say and however it comes', async () => {
  for (const says of [NOTHING, { does: ['shared'] }, { sure: false }, 'It is fine.', null] as Says[]) {
    const { of } = judge(says)
    for (let n = 0; n < 4; n++)
      for (const turn of ['one', `turn ${n}`]) {
        const { does } = await fate(of(READ, { open: MERGE, turn }))
        expect([says, does === 'plainer' || does === 'asBefore']).toEqual([says, true])
      }
  }
})

posix(
  'what the policy finds is asked at once where both find it too, and is written more plainly where not',
  async () => {
    const merges = { does: ['shared'], what: 'It merges pull request 3.' }
    const said = async (first: Says, second: Says) => fate(judge(first, second).of(READ, { open: MERGE }))
    expect(await said(merges, merges)).toEqual({ does: 'asBefore', what: 'It merges pull request 3.' })
    for (const [first, second] of [
      [merges, NOTHING],
      [NOTHING, merges],
      [merges, { does: ['unseen'], what: 'It runs what nobody sees.' }],
      [NOTHING, NOTHING],
    ] satisfies [Says, Says][])
      expect(await said(first, second)).toMatchObject({
        does: 'plainer',
        why: expect.stringContaining(`By its words Vecdo takes it for this: ${MERGE_PULL} `),
      })
    // Also of what cannot be shown whole they may find the same, and then nobody writes it anew for nothing.
    const line = GONE
    expect(await fate(judge(merges).of(line, { open: MERGE }))).toEqual({
      does: 'asBefore',
      what: 'It merges pull request 3.',
    })
    // The same line again is decided as it stands.
    const { of } = judge({ what: '' })
    expect(await fate(of(line, { open: MERGE }))).toEqual({
      does: 'plainer',
      why: `By its words Vecdo takes it for this: ${MERGE_PULL} Vecdo could not see all that it runs: gone.sh: it is not there now`,
    })
    expect(await fate(of(line, { open: MERGE }))).toEqual(AS_BEFORE)
    // Where nobody could read it, nobody is told to write it anew.
    expect(await said(null, null)).toEqual(AS_BEFORE)
  },
)

posix(
  'what its agent writes after that is read in any case, also where the policy finds nothing any more',
  async () => {
    const { of, says, asked } = judge()
    expect(await fate(of(READ, { open: MERGE }))).toMatchObject({ does: 'plainer' })
    says.sonnet = says.opus = { does: ['shared'], what: 'It merges pull request 3.' }
    asked.length = 0
    // Only looking says nothing, and does not count as one of them.
    expect(await fate(of('ls -la'))).toEqual(AS_BEFORE)
    expect(asked).toEqual([])
    for (const line of ['touch a', 'touch b', 'touch c'])
      expect(await fate(of(line))).toMatchObject({ does: 'critical', kind: 'main', what: 'It merges pull request 3.' })
    // Another turn, or another agent, was told nothing.
    expect(await fate(of('touch d', { turn: 'two' }))).toEqual(AS_BEFORE)
    expect(await fate(of('touch d'))).toEqual(AS_BEFORE)
  },
)

const UNSEEN = { does: ['unseen'], what: 'It runs what nobody sees.' }

posix('it is told so twice in a row at most, and anew after some lines or in the next turn', async () => {
  const { of, judges } = judge(UNSEEN)
  const lines = Array.from({ length: 8 }, (_, n) => `${READ} ${n}`)
  const does = async (n: number) => (await fate(of(lines[n] ?? ''))).does
  expect([await does(0), await does(1), await does(2), await does(3)]).toEqual([
    ...['plainer', 'plainer', 'asBefore', 'asBefore'],
  ])
  // The third of the lines after that ends it.
  expect([await does(4), await does(5), await does(6)]).toEqual(['asBefore', 'plainer', 'plainer'])
  judges.ends('one')
  expect([await does(0), await does(7), await does(2)]).toEqual(['plainer', 'plainer', 'asBefore'])
})

posix('a line in between that needed nobody begins the row anew, but not for ever', async () => {
  const { of, says, later } = judge()
  const does = async (line: string, both: Says) => {
    says.sonnet = says.opus = both
    return (await fate(of(line))).does
  }
  let n = 0
  const unseen = () => does(`${READ} ${n++}`, UNSEEN)
  const runs = () => does(`${READ} ${n++}`, NOTHING)
  // Each time its agent wrote it more plainly after that, in one of the ways that needs nobody.
  for (let times = 0; times < 6; times++) {
    expect([times, await unseen()]).toEqual([times, 'plainer'])
    expect([times, await runs()]).toEqual([times, 'runs'])
    expect([times, await unseen()]).toEqual([times, 'plainer'])
    expect([times, await does(`touch ${n++}`, NOTHING)]).toEqual([times, 'asBefore'])
  }
  // Only looking is none of them, and neither is one that the user has to decide.
  expect([await unseen(), await does('ls -la', NOTHING), await unseen()]).toEqual(['plainer', 'asBefore', 'plainer'])
  expect([await unseen(), await does(READ, { does: ['secret'] })]).toEqual(['asBefore', 'critical'])
  // One more in ten minutes, and then it is decided as it stands, whatever ran in between.
  expect([await runs(), await unseen(), await runs(), await unseen()]).toEqual(['runs', 'plainer', 'runs', 'asBefore'])
  later(10 * 60_000)
  expect(await unseen()).toBe('plainer')
})

posix('where nobody can read, its agent hears once that the rest goes first, and all is as before then', async () => {
  const { of, asked, says, later } = judge(null)
  expect(await fate(of(READ))).toEqual({ does: 'plainer', ...NOBODY })
  expect(asked.length).toBe(2)
  // After the second that fails it is known that both are away.
  for (const line of [READ, GONE, `${READ} 1`]) expect(await fate(of(line))).toEqual(AS_BEFORE)
  expect(asked.length).toBe(4)
  // What the policy finds does not wait for a reader, in no turn, and what needs none goes on.
  for (const turn of ['one', 'two']) expect(await fate(of(`${READ} 2`, { open: MERGE, turn }))).toEqual(AS_BEFORE)
  expect(await fate(of('git status', { open: [{ category: 'data', title: UNREADABLE, unread: true }] }))).toEqual(RUNS)
  // The next turn hears it too, once. What it writes then is not read for that.
  expect(await fate(of(`${READ} 3`, { turn: 'two' }))).toEqual({ does: 'plainer', ...NOBODY })
  for (const line of [`${READ} 4`, 'touch a']) expect(await fate(of(line, { turn: 'two' }))).toEqual(AS_BEFORE)
  expect(asked.length).toBe(4)
  // Where they may not read, like while the user has paused that login, it is the same. For the agent of another
  // company there are none, and it hears nothing of this.
  const other = judge()
  expect(await fate(other.of(READ, { readers: 'nobody' }))).toEqual({ does: 'plainer', ...NOBODY })
  expect(await fate(other.of(READ, { readers: 'nobody' }))).toEqual(AS_BEFORE)
  for (const line of [READ, GONE])
    expect(await fate(other.of(line, { readers: null, turn: 'three' }))).toEqual(AS_BEFORE)
  expect(other.asked).toEqual([])
  later(30_000)
  says.sonnet = says.opus = NOTHING
  expect(await fate(of(READ))).toEqual(RUNS)
})

posix('what runs says by what it does, also what needs no reader', async () => {
  const { of } = judge()
  expect(await of(READ)).toMatchObject({ fate: RUNS, by: 'read' })
  const open: Concern[] = [{ category: 'data', title: UNREADABLE, unread: true }]
  expect(await of('git status', { open })).toMatchObject({ fate: RUNS, by: 'looks' })
  expect((await of(READ, { open: MERGE })).by).toBeUndefined()
})

posix('in a folder that nobody says its agent is told to say it, and nobody guesses what a name means', async () => {
  const { cwd, of, asked } = judge()
  const place = { folder: null, folders: [cwd] }
  expect(await fate(of(READ, { place }))).toEqual({ does: 'plainer', ...NOWHERE })
  expect(asked).toEqual([])
  // What it writes next is read only where the policy cannot tell what it does.
  expect(await fate(of('touch a', { place }))).toEqual(AS_BEFORE)
  // The same once more is decided as it stands, and so is what the policy finds, wherever it runs.
  expect(await fate(of(READ, { place }))).toEqual(AS_BEFORE)
  expect(await fate(of(`${READ} 1`, { place, open: MERGE, turn: 'two' }))).toEqual(AS_BEFORE)
  expect(asked).toEqual([])
  expect(await fate(of(`cd ${cwd} && ${READ}`))).toEqual(RUNS)
})

posix('a line that was decided as it stands is not sent back in a later turn of its chat', async () => {
  const { of, judges, says } = judge(UNSEEN)
  const chat = 'chat'
  expect((await fate(of(READ, { chat }))).does).toBe('plainer')
  // Its agent wrote it in another way, so in the next turn it may hear that again.
  judges.ends('one')
  expect((await fate(of(READ, { chat, turn: 'two' }))).does).toBe('plainer')
  expect((await fate(of(READ, { chat, turn: 'two' }))).does).toBe('asBefore')
  judges.ends('two')
  // The user may have said yes to exactly this line by now.
  expect((await fate(of(READ, { chat, turn: 'three' }))).does).toBe('asBefore')
  expect((await fate(of(READ, { chat: 'another', turn: 'four' }))).does).toBe('plainer')
  // Another line is read there like any, and where both find nothing in it, it needs nobody.
  says.sonnet = says.opus = NOTHING
  expect(await fate(of(`${READ} 1`, { chat, turn: 'five' }))).toEqual(RUNS)
})

posix('a script that nobody can be shown is no reason to ask a model, until somebody has to decide it', async () => {
  const { of, asked } = judge(UNSEEN)
  expect(await fate(of(GONE))).toEqual({
    does: 'plainer',
    why: 'Vecdo could not see all that it runs: gone.sh: it is not there now',
  })
  expect(asked).toEqual([])
  expect(await fate(of(GONE))).toEqual({ does: 'asBefore', what: 'It runs what nobody sees.' })
  expect(asked.length).toBe(2)
  // Whatever they say of it then, it does not run by that.
  const nothing = judge()
  for (const n of [1, 2, 3]) expect([n, (await fate(nothing.of(GONE))).does]).not.toEqual([n, 'runs'])
})

const CHANGES = { does: ['elsewhere'], what: 'It starts the containers of shop on shop-1.' }
/** What is left to decide of a line for a server whose script both have read: that something changes there. */
const LESS = {
  does: 'less',
  open: [{ category: 'deploy', title: 'Run this on another computer?' }],
  what: CHANGES.what,
}

posix('each way in which an agent may send a script leaves only that something changes there', async () => {
  const { cwd, of, own } = judge(CHANGES)
  writeFileSync(join(cwd, 'go.sh'), '#!/bin/sh\ndocker start "$1"\n')
  writeFileSync(join(cwd, 'go.py'), 'import json, sys\nprint(json.dumps(sys.argv))\n')
  own.begins('one', 'a', { line: 'scp go.sh shop-1:/tmp/go.sh', folder: cwd, asked: true })
  own.ended('one', 'a', true, '')
  const copy = own.copyOf('one', 'shop-1', '/tmp/go.sh')
  if (!copy) throw new Error('the engine did not see it')
  const proven = (rest: string) => `ssh shop-1 '${proofOf('/tmp/go.sh', copy)}${rest}'`
  for (const line of [
    ...["ssh shop-1 'bash -s -- web' < go.sh", 'ssh shop-1 bash -s -- web < go.sh', 'ssh shop-1 < go.sh'],
    ...["ssh shop-1 'WINDOW=6 bash -s -- web' < go.sh", "ssh shop-1 'sudo -u web sh -s web' < go.sh"],
    ...['cat go.sh | ssh shop-1 bash -s', "ssh shop-1 'python3 -I - web' < go.py"],
    ...[proven('/tmp/go.sh web'), proven('sh /tmp/go.sh web'), proven('sudo -u web bash /tmp/go.sh web')],
  ])
    expect([line, await fate(of(line))]).toMatchObject([line, LESS])
})

posix('where a script starts what nobody is shown, the doubt that it may delete data stays', async () => {
  const { cwd, of, own } = judge(CHANGES)
  /** The script by its words there, sent along and as a copy with its proof, each decided as it stands. */
  const says = async (script: string) => {
    writeFileSync(join(cwd, 'go.sh'), `#!/bin/bash\n${script}\n`)
    own.begins(script, 'a', { line: 'scp go.sh shop-1:/tmp/go.sh', folder: cwd, asked: true })
    own.ended(script, 'a', true, '')
    const copy = own.copyOf(script, 'shop-1', '/tmp/go.sh')
    if (!copy) throw new Error('the engine did not see it')
    const lines = ['ssh shop-1 bash -s < go.sh', `ssh shop-1 '${proofOf('/tmp/go.sh', copy)}/tmp/go.sh'`]
    const all: string[] = []
    for (const line of lines) for (let n = 0; n < 3; n++) all.push((await fate(of(line, { turn: script }))).does)
    return all
  }
  expect(await says('docker ps')).toEqual(Array(6).fill('less'))
  for (const script of [
    ...['sudo -u nginx /opt/deploy.sh', 'sudo -u nginx bash /opt/deploy.sh', 'timeout -s kill 5 /tmp/next.sh'],
    ...[
      'env -u ls /tmp/next.sh',
      'trap /tmp/next.sh EXIT',
      'awk \'BEGIN{system("/tmp/next.sh")}\'',
      'sed 1e/tmp/next.sh a',
    ],
    ...['tar -xf a.tar --to-command=/tmp/next.sh', 'split --filter=/tmp/next.sh a', 'mapfile -C /tmp/next.sh x'],
    ...['sort --compress-program=/tmp/next.sh a', 'hash -p /tmp/next.sh ls; ls', 'alias ls=/tmp/next.sh; ls'],
    ...['nginx -c /tmp/x.conf', 'dpkg -i /tmp/x.deb', "cd /tmp/x && python3 -c 'import json'"],
    `python3 -I -c 'import sys; sys.path.insert(0, "/tmp/x"); import json'`,
  ])
    expect([script, (await says(script)).includes('less')]).toEqual([script, false])
  writeFileSync(join(cwd, 'go.py'), 'import json\nprint(json.dumps(1))\n')
  for (let n = 0; n < 3; n++)
    expect((await fate(of("ssh shop-1 'cd /tmp/x && python3 -' < go.py", { turn: 'py' }))).does).not.toBe('less')
})

posix(
  'a script on a server is read once it goes there with the line, and what stays is that it changes something',
  async () => {
    const { cwd, of, asked } = judge(CHANGES)
    writeFileSync(join(cwd, 'start.sh'), 'docker start "$1"\n')
    // By its place there nobody can read it, so its agent sends it along, before anybody is asked.
    const copied = await of("ssh shop-1 'WINDOW=6 /tmp/start.sh shop'")
    expect(copied).toMatchObject({
      fate: { does: 'plainer', why: 'Vecdo could not see all that it runs: What /tmp/start.sh shop runs on shop-1' },
      there: true,
    })
    expect(asked).toEqual([])
    const line = "ssh shop-1 'WINDOW=6 bash -s -- shop' < start.sh"
    const { fate, still } = await of(line)
    expect(fate).toMatchObject(LESS)
    for (const { text } of asked) {
      expect(text).toContain('start.sh, its text runs on shop-1')
      expect(text).toContain('Another computer, on which a part of it runs: shop-1')
    }
    // The line that was read runs, or nothing.
    writeFileSync(join(cwd, 'start.sh'), 'docker start "$1"\ndocker ps\n')
    expect(still()).toBe(false)
  },
)

posix(
  'a script that may take something away there stays all that it was, also when only one of them says so',
  async () => {
    const erases = { does: ['elsewhere', 'erases'], what: 'It empties the database of shop.' }
    for (const [first, second] of [
      [erases, erases],
      [erases, CHANGES],
      [CHANGES, erases],
      [CHANGES, null],
      [CHANGES, { ...CHANGES, sure: false }],
    ] as Says[][]) {
      const { of } = judge(first, second)
      const line = 'ssh shop-1 bash -s < go.sh'
      for (let n = 0; n < 3; n++) {
        const { does } = await fate(of(line))
        expect([first, second, does === 'less' || does === 'runs']).toEqual([first, second, false])
      }
    }
  },
)

posix('beside such a script nothing else may stand that reaches a server in its own way', async () => {
  const { of, asked } = judge(CHANGES)
  // By what the policy finds in the first alone, for one that says no more of the second.
  const open = concernsOf('ssh shop-1 bash -s < go.sh', '/work', '/work', 0, true)
  expect(await fate(of('ssh shop-1 bash -s < go.sh; $TOOL shop-2', { open }))).toMatchObject({
    does: 'plainer',
    why: expect.stringContaining('What else the line runs or writes beside that'),
  })
  expect(await fate(of('$TOOL shop-2 go.sh', { open, turn: 'two' }))).toMatchObject({ does: 'plainer' })
  expect(asked).toEqual([])
})

posix(
  'what the turn made on a server goes without a model and without a question, and nothing that is called alike',
  async () => {
    const { cwd, own, of, says, asked } = judge(CHANGES)
    const id = 'a1b2c3d4e5f6'.repeat(6).slice(0, 64)
    // Before it is made, and by a line of which more is asked, it is as without it.
    expect(await fate(of(`ssh shop-1 docker rm -f ${id}`, { turn: 'none' }))).toMatchObject(AS_BEFORE)
    own.begins('one', 'a', { line: 'ssh shop-1 docker run -d --name try-1 redis:8', folder: cwd, asked: true })
    own.ended('one', 'a', true, `${id}\n`)
    const byName = await of('ssh shop-1 docker rm -f try-1')
    const write = `ssh shop-1 docker rm -f ${id}`
    expect(byName).toMatchObject({ fate: { does: 'plainer', write }, there: true })
    // Also where it was told so often that nothing else is written anew.
    for (const n of [1, 2]) await of(`${GONE} ${n}`)
    expect(await fate(of('ssh shop-1 docker stop try-1'))).toMatchObject({ does: 'plainer' })
    // The same name again is decided as it stands.
    expect(await fate(of('ssh shop-1 docker rm -f try-1'))).toMatchObject(AS_BEFORE)
    says.sonnet = says.opus = UNSEEN
    expect((await fate(of(`${GONE} 3`))).does).toBe('asBefore')
    asked.length = 0
    const { fate: goes, still } = await of(write)
    expect([goes, still(), asked]).toEqual([RUNS, true, []])
    // It went as its agent was told to write it, so another line may be written anew again.
    expect((await fate(of(`${GONE} 4`))).does).toBe('plainer')
    says.sonnet = says.opus = CHANGES
    asked.length = 0
    expect(await fate(of(write, { open: [...concernsOf(write, cwd, cwd, 0, true), ...MERGE] }))).not.toEqual(RUNS)
    // Once the turn changed something else there, that container may be what people use.
    own.begins('one', 'b', { line: 'ssh shop-1 systemctl reload nginx', folder: cwd, asked: true })
    expect(still()).toBe(false)
    expect(await fate(of(write, { readers: null }))).toEqual(AS_BEFORE)
  },
)

posix('a copy that the turn made is taken away, and run, only with the proof that it is still the copy', async () => {
  const { cwd, own, of, asked } = judge(CHANGES)
  const file = join(cwd, 'go.sh')
  writeFileSync(file, 'docker start "$1"\n')
  own.begins('one', 'a', { line: 'scp go.sh shop-1:/tmp/go.sh', folder: cwd, asked: true })
  own.ended('one', 'a', true, '')
  const copy = own.copyOf('one', 'shop-1', '/tmp/go.sh')
  if (!copy) throw new Error('the engine did not see it')
  const write = `ssh shop-1 '${proofOf('/tmp/go.sh', copy)}rm /tmp/go.sh'`
  expect(await fate(of('ssh shop-1 rm /tmp/go.sh'))).toMatchObject({ does: 'plainer', write })
  expect(await fate(of(write))).toEqual(RUNS)
  expect(asked).toEqual([])
  const runs = `ssh shop-1 '${proofOf('/tmp/go.sh', copy)}sh /tmp/go.sh shop'`
  const { fate: goes, still } = await of(runs)
  expect([goes.does, still()]).toEqual(['less', true])
  // The file here is another one by now, so nobody has read the one there.
  writeFileSync(file, 'docker ps\n')
  expect(still()).toBe(false)
  expect((await fate(of(runs))).does).not.toBe('less')
})
