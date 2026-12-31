import { expect, test } from 'vitest'
import {
  isRead,
  needOf,
  ofBoth,
  onlyUnread,
  plainerWords,
  type Say,
  sayOf,
  together,
  type Where,
} from '../src/line-fates.ts'
import { DOES, type Does, type Reading } from '../src/line-reader-words.ts'
import { CHANGED_GIT, type Concern, concernsOf, MERGE_PULL, UNREADABLE } from '../src/policy.ts'

// What becomes of a line by what its reader says: one table, in which no model decides. The one thing that has to hold
// here is that the reader opens nothing that the policy found, and nothing of what is only the user's.

const ASKS: Where['asks'] = { push: true, publish: true, branch: false }
const PROJECT: Where = { held: true, computer: false, asks: ASKS }
const COMPUTER: Where = { held: true, computer: true, asks: ASKS }
const OPEN: Where = { held: false, computer: false, asks: ASKS }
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
  expect(says('push', { ...PROJECT, asks: { ...ASKS, branch: true } })).toBe('critical')
})

test('what the user does not want to be asked about in general the reader does not decide', () => {
  const says = (does: Does[], asks: Partial<Where['asks']>) =>
    sayOf(reads(does), SEEN, { ...PROJECT, asks: { ...ASKS, ...asks } }).does
  for (const does of ['shared', 'elsewhere'] as const) expect(says([does], { push: false })).toBe('untold')
  expect(says(['public'], { publish: false })).toBe('untold')
  expect(says(['public'], { push: false })).toBe('critical')
  // What else the line does is theirs all the same.
  expect(says(['public', 'secret'], { push: false, publish: false })).toBe('critical')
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
    expect(sayOf(null, SEEN, where)).toMatchObject({ does: 'untold', away: true })
    expect(sayOf(reads([], { sure: false }), SEEN, where).does).toBe('untold')
    expect(sayOf(reads(['unseen']), SEEN, where).does).toBe('untold')
    // The reader said "nothing", but the engine knows that it was not shown all of it.
    expect(sayOf(reads([]), { whole: false, hidden: ['a.py: it is too long'] }, where)).toEqual({
      does: 'untold',
      why: 'Vecdo could not see all that it runs: a.py: it is too long',
    })
  }
})

const RUNS: Say = { does: 'runs' }
const FINDS = sayOf(reads(['elsewhere'], { what: 'It deploys the shop.' }), SEEN, PROJECT)
const MAY = sayOf(reads(['elsewhere'], { what: 'It may deploy the shop.', sure: false }), SEEN, PROJECT)
const UNTOLD = sayOf(reads(['unseen'], { what: 'It runs what a server sends.' }), SEEN, PROJECT)
const AWAY = sayOf(null, SEEN, PROJECT)
const SAYS = [RUNS, FINDS, MAY, UNTOLD, AWAY]
const FIXED: Concern[][] = [
  [concern(MERGE_PULL)],
  [concern('Read a password or key?', { category: 'secret' })],
  [concern('Deploy?', { category: 'deploy' })],
  // Beside something that it could open.
  [UNREAD, concern('Delete files?', { category: 'data' })],
  // What runs later, when no guard holds it, and what may reach a database that people use.
  [concern(UNREADABLE, { unread: true, later: true })],
  [concern(UNREADABLE, { still: { live: true } })],
]

test('no reader takes away what the policy found, whatever it says and however often the line comes', () => {
  for (const found of FIXED) {
    expect(needOf(found)).toBe('words')
    for (const say of SAYS) for (const told of [false, true]) expect(together(found, say, told).does).not.toBe('runs')
    for (const say of SAYS) expect(together(found, say, true)).toEqual({ does: 'asBefore' })
  }
})

test('what the policy finds and no reader sees is written more plainly before anybody is asked', () => {
  const found = [concern('Change the database?', { category: 'data' })]
  const fate = together(found, RUNS, false)
  expect(fate).toEqual({
    does: 'plainer',
    why: 'By its words Vecdo takes it for this: Change the database? Who read it found none of that',
  })
  for (const say of [FINDS, MAY, UNTOLD, AWAY]) expect(together(found, say, false)).toEqual({ does: 'asBefore' })
})

test('where the policy only cannot read a line, the readers let it run or find what is theirs', () => {
  for (const open of [[UNREAD], [concern(CHANGED_GIT, { still: { says: null } })]]) {
    expect(needOf(open)).toBe('opens')
    for (const told of [false, true]) {
      expect(together(open, RUNS, told)).toEqual({ does: 'runs' })
      expect(together(open, FINDS, told)).toMatchObject({
        does: 'critical',
        kind: 'deploy',
        what: 'It deploys the shop.',
      })
      // Nobody could read it: that is no fault of the line, so its agent can do nothing about it.
      expect(together(open, AWAY, told)).toEqual({ does: 'asBefore' })
    }
    // What nobody can tell, or what it only may do, its agent writes once more, and then it is as without a reader.
    expect(together(open, UNTOLD, false)).toEqual({ does: 'plainer', why: 'It runs what a server sends.' })
    expect(together(open, UNTOLD, true)).toEqual({ does: 'asBefore' })
    expect(together(open, MAY, false)).toEqual({ does: 'plainer', why: 'It may deploy the shop.' })
    expect(together(open, MAY, true)).toMatchObject({ does: 'critical', kind: 'deploy', way: 'plain' })
  }
})

test('where nobody is asked, a reader can only find more', () => {
  expect(needOf([])).toBe('watches')
  expect(needOf([concern('Delete database data?', { told: 'shop on localhost' })])).toBe('watches')
  for (const told of [false, true]) {
    expect(together([], FINDS, told)).toMatchObject({ does: 'critical', kind: 'deploy' })
    for (const say of [RUNS, UNTOLD, AWAY]) expect(together([], say, told)).toEqual({ does: 'asBefore' })
  }
})

test('a line is read only where that can spare a question, and always after its agent was told why', () => {
  const part = { whole: false }
  for (const open of [[UNREAD], ...FIXED]) {
    expect(isRead(open, SEEN, false)).toBe(true)
    expect(isRead(open, part, false)).toBe(false)
  }
  expect(isRead([], SEEN, false)).toBe(false)
  for (const open of [[], [UNREAD]]) for (const seen of [SEEN, part]) expect(isRead(open, seen, true)).toBe(true)
})

test('no reader changes anything alone: only what both say counts', () => {
  expect(ofBoth(RUNS, RUNS)).toEqual({ does: 'runs' })
  expect(ofBoth(FINDS, MAY)).toEqual(FINDS)
  // One that finds something keeps a line closed that the other one would open, and says why.
  for (const other of [RUNS, UNTOLD, AWAY])
    for (const both of [ofBoth(FINDS, other), ofBoth(other, FINDS)])
      expect(both).toEqual({ does: 'untold', why: 'It deploys the shop.' })
  for (const say of [RUNS, AWAY]) {
    expect(ofBoth(UNTOLD, say)).toEqual(UNTOLD)
    expect(ofBoth(say, UNTOLD)).toEqual(UNTOLD)
  }
  for (const both of [ofBoth(AWAY, RUNS), ofBoth(RUNS, AWAY), ofBoth(AWAY, AWAY)]) expect(both).toEqual(AWAY)
})

test('an agent that writes a line once more hears why, and that nothing has run', () => {
  const words = plainerWords('It may deploy the shop.')
  expect(words).toContain('Nothing of this has run yet, and nobody was asked. It may deploy the shop. Write it')
  expect(plainerWords('Vecdo could not see all that it runs: a.py: it is too long')).toContain('too long. Write it')
  // It is no word of how to get past anything.
  expect(words).toContain('not get to the same in another way')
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
