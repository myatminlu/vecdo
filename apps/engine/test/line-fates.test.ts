import { expect, test } from 'vitest'
import {
  changes,
  type Need,
  needOf,
  ofBoth,
  onlyUnread,
  type Say,
  sayOf,
  together,
  type Where,
} from '../src/line-fates.ts'
import { DOES, type Does, type Reading } from '../src/line-reader-words.ts'
import { CHANGED_GIT, type Concern, concernsOf, MERGE_PULL, UNREADABLE } from '../src/policy.ts'

// What becomes of a line by what its reader says: one table, in which no model decides. The one thing that has to hold
// here is that the reader opens nothing that the policy found, and nothing of what is only the user's.

const PROJECT: Where = { held: true, computer: false, asksPush: false }
const COMPUTER: Where = { held: true, computer: true, asksPush: false }
const OPEN: Where = { held: false, computer: false, asksPush: false }
const SEEN = { whole: true, hidden: [] }

const reads = (does: Does[], more: Partial<Reading> = {}): Reading => ({
  ...{ what: 'It does something.', does, words: '', sure: true },
  ...more,
})
const concern = (title: string, more: Partial<Concern> = {}): Concern => ({ category: 'tool', title, ...more })
const UNREAD = concern(UNREADABLE, { unread: true })
const every = Object.keys(DOES) as Does[]

test('a line that does nothing of the list runs, wherever it is', () => {
  for (const where of [PROJECT, COMPUTER, OPEN]) expect(sayOf(reads([]), SEEN, where)).toEqual({ does: 'runs' })
})

test('what only the user decides stays theirs everywhere, whatever else the line does', () => {
  const theirs = every.filter((does) => !['files', 'local', 'push', 'unseen'].includes(does))
  expect(theirs).toEqual(
    ...[['speaks', 'secret', 'signin', 'money', 'rights', 'public', 'shared', 'elsewhere', 'people', 'out', 'loses']],
  )
  for (const where of [PROJECT, COMPUTER, OPEN])
    for (const does of theirs)
      for (const sure of [true, false])
        for (const beside of [[], ['push'], ['unseen'], ['local', 'files']] as Does[][]) {
          const say = sayOf(reads([...beside, does], { sure }), SEEN, where)
          expect([does, sure, say.does]).toEqual([does, sure, 'critical'])
        }
})

test('what the guard or the project takes care of runs there, and is asked in This computer', () => {
  const says = (does: Does, where: Where) => sayOf(reads([does]), SEEN, where).does
  expect(says('files', PROJECT)).toBe('runs')
  expect(says('files', COMPUTER)).toBe('critical')
  expect(says('files', OPEN)).toBe('critical')
  expect(says('local', PROJECT)).toBe('runs')
  expect(says('local', COMPUTER)).toBe('critical')
  expect(says('push', PROJECT)).toBe('runs')
  expect(says('push', { ...PROJECT, asksPush: true })).toBe('critical')
})

test('the worst thing of a line comes first, and the sentence of the reader goes with it', () => {
  const say = sayOf(reads(['loses', 'elsewhere', 'push'], { what: 'It deploys the shop.' }), SEEN, PROJECT)
  expect(say).toMatchObject({
    does: 'critical',
    kind: 'deploy',
    what: 'It deploys the shop.',
    finds: ['elsewhere', 'loses'],
  })
})

test('what nobody can tell opens nothing', () => {
  for (const where of [PROJECT, COMPUTER, OPEN]) {
    expect(sayOf(null, SEEN, where).does).toBe('untold')
    expect(sayOf(reads([], { sure: false }), SEEN, where).does).toBe('untold')
    expect(sayOf(reads(['unseen']), SEEN, where).does).toBe('untold')
    // The reader said "nothing", but the engine knows that it was not shown all of it.
    expect(sayOf(reads([]), { whole: false, hidden: ['a.py: it is too long'] }, where)).toEqual({
      does: 'untold',
      why: 'Vecdo could not see all that it runs: a.py: it is too long',
    })
  }
})

test('one that only may do something is asked to be written more plainly first', () => {
  expect(sayOf(reads(['elsewhere'], { sure: false }), SEEN, PROJECT)).toMatchObject({ kind: 'deploy', way: 'plain' })
  expect(sayOf(reads(['elsewhere']), SEEN, PROJECT)).not.toHaveProperty('way')
})

test('the reader takes away nothing that the policy found, whatever it says', () => {
  const runs: Say = { does: 'runs' }
  const found: Concern[][] = [
    [concern(MERGE_PULL)],
    [concern('Read a password or key?', { category: 'secret' })],
    [concern('Deploy?', { category: 'deploy' })],
    // Beside something that it could open.
    [UNREAD, concern('Delete files?', { category: 'data' })],
    // What runs later, when no guard holds it, and what may reach a database that people use.
    [concern(UNREADABLE, { unread: true, later: true })],
    [concern(UNREADABLE, { still: { live: true } })],
  ]
  for (const one of found) {
    expect(needOf(one)).toBe('words')
    expect(together(one, runs)).toEqual({ does: 'asBefore' })
  }
})

test('where the policy only cannot read a line, the reader lets it run or finds what is theirs', () => {
  for (const one of [[UNREAD], [concern(CHANGED_GIT, { still: { says: null } })]]) {
    expect(needOf(one)).toBe('opens')
    expect(together(one, { does: 'runs' })).toEqual({ does: 'runs' })
    expect(together(one, sayOf(reads(['shared']), SEEN, PROJECT))).toMatchObject({ does: 'critical', kind: 'main' })
    expect(together(one, sayOf(null, SEEN, PROJECT))).toEqual({ does: 'asBefore' })
  }
})

test('where the policy finds nothing, the reader can only find more', () => {
  expect(needOf([])).toBe('watches')
  expect(needOf([concern('Delete database data?', { told: 'shop on localhost' })])).toBe('watches')
  expect(together([], { does: 'runs' })).toEqual({ does: 'runs' })
  expect(together([], sayOf(reads(['people']), SEEN, PROJECT))).toMatchObject({ does: 'critical', kind: 'send' })
  expect(together([], sayOf(null, SEEN, PROJECT))).toEqual({ does: 'asBefore' })
})

test('no reader changes anything alone: a second one has to say the same', () => {
  const runs = sayOf(reads([]), SEEN, PROJECT)
  const finds = sayOf(reads(['elsewhere'], { what: 'It deploys the shop.' }), SEEN, PROJECT)
  const untold = sayOf(null, SEEN, PROJECT)
  // A second one is only asked where the first one would let run what is asked now, or would ask about what runs now.
  const asked = (need: Need) =>
    [true, false].map((asks) => [runs, finds, untold].map((say) => changes(need, asks, say)))
  for (const need of ['opens', 'watches'] as const)
    expect(asked(need)).toEqual([
      [true, false, false],
      [false, true, false],
    ])
  // What the policy found itself no reader changes, however many say so.
  expect(asked('words').flat()).not.toContain(true)
  expect(ofBoth(runs, runs)).toEqual({ does: 'runs' })
  expect(ofBoth(finds, finds)).toMatchObject({ does: 'critical', kind: 'deploy' })
  // One that finds something keeps a line closed that the other one would open, and says why.
  for (const [first, second] of [
    [runs, finds],
    [finds, runs],
  ] as const)
    expect(ofBoth(first, second)).toEqual({ does: 'untold', why: 'It deploys the shop.' })
  for (const other of [runs, finds]) {
    expect(ofBoth(untold, other).does).toBe('untold')
    expect(ofBoth(other, untold).does).toBe('untold')
  }
})

test('the policy itself says it only cannot read these', () => {
  const folder = '/Users/me/work/shop'
  const of = (line: string) => concernsOf(line, folder, folder)
  const writes = "python3 - <<'EOF'\nopen('scripts/x.sh', 'w').write('echo a')\nEOF\nsh scripts/x.sh"
  for (const line of [writes, '$TOOL --run'])
    expect([line, of(line).length > 0 && of(line).every(onlyUnread)]).toEqual([line, true])
  for (const line of ['git push origin main', 'ssh shop-1 "systemctl restart web"', 'gh pr merge 3 --merge'])
    expect([line, of(line).some(onlyUnread)]).toEqual([line, false])
})
