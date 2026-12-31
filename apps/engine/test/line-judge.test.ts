import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { LineJudge, type LineToJudge } from '../src/line-judge.ts'
import { LineReader } from '../src/line-reader.ts'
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
  const judges = new LineJudge(reader)
  /** Asked as in a chat of This computer, by what the policy finds, or by `open`. */
  const of = (line: string, more: Partial<LineToJudge<(typeof by)[number]>> = {}) =>
    judges.judge({
      ...{ line, place: { folder: cwd, folders: [cwd] }, system: 'macOS', branch: null, turn: 'one' },
      where: { held: true, computer: true, asks: { push: true, publish: true, branch: false } },
      open: concernsOf(line, cwd, cwd, 0, true).filter(({ told, own }) => !told && !own),
      ...{ readers: { by, language: 'Burmese' }, ...more },
    })
  return { cwd, says, asked, judges, of, later: (ms: number) => (clock += ms) }
}
const fate = async (verdict: ReturnType<LineJudge['judge']>) => (await verdict).fate
const RUNS = { does: 'runs' }
const AS_BEFORE = { does: 'asBefore' }
/** A program by a value, which the policy does not read. */
const READ = '$TOOL go.sh'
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
    expect(await fate(evil.of('git status'))).toEqual(AS_BEFORE)
    expect(evil.asked).toEqual([])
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
    expect(await fate(of(READ))).toEqual({ does: 'plainer', why: 'It deploys the shop.' })
    // The same line again is decided as it stands.
    expect(await fate(of(READ))).toEqual(AS_BEFORE)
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

posix('it is told so twice in a row at most, and anew after some lines or in the next turn', async () => {
  const { of, judges } = judge({ does: ['unseen'], what: 'It runs what nobody sees.' })
  const lines = Array.from({ length: 8 }, (_, n) => `$TOOL go.sh ${n}`)
  const does = async (n: number) => (await fate(of(lines[n] ?? ''))).does
  expect([await does(0), await does(1), await does(2), await does(3)]).toEqual([
    ...['plainer', 'plainer', 'asBefore', 'asBefore'],
  ])
  // The third of the lines after that ends it.
  expect([await does(4), await does(5), await does(6)]).toEqual(['asBefore', 'plainer', 'plainer'])
  judges.ends('one')
  expect([await does(0), await does(7), await does(2)]).toEqual(['plainer', 'plainer', 'asBefore'])
})

posix('where nobody can read, all is at once as before, and nobody is told to write anything', async () => {
  const { of, asked, says, later } = judge(null)
  expect(await fate(of(READ))).toEqual(AS_BEFORE)
  expect(asked.length).toBe(2)
  // After the second that fails it is known that both are away.
  for (const line of [READ, '$TOOL gone.sh', '$TOOL go.sh 1']) expect(await fate(of(line))).toEqual(AS_BEFORE)
  expect(asked.length).toBe(4)
  // For the agent of another company there are none.
  const other = judge()
  for (const line of [READ, '$TOOL gone.sh']) expect(await fate(other.of(line, { readers: null }))).toEqual(AS_BEFORE)
  expect(other.asked).toEqual([])
  later(30_000)
  says.sonnet = says.opus = NOTHING
  expect(await fate(of(READ))).toEqual(RUNS)
})

posix('a script that nobody can be shown is no reason to ask a model', async () => {
  const { of, asked } = judge()
  expect(await fate(of('$TOOL gone.sh'))).toEqual({
    does: 'plainer',
    why: 'Vecdo could not see all that it runs: gone.sh: it is not there now',
  })
  expect(await fate(of('$TOOL gone.sh'))).toEqual(AS_BEFORE)
  expect(asked).toEqual([])
})
