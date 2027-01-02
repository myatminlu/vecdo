import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { BotWaits, type Wait, waitWords } from '../src/bot-waits.ts'
import { cameWords } from '../src/goal-stands.ts'
import { Store } from '../src/store.ts'
import { personTime } from '../src/vecdo-bot-board.ts'
import { temporaryFolder } from './helpers.ts'

// What Vecdo Bot puts off until something happens: the engine looks itself, and tells each once.

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const NOW = new Date(2026, 11, 27, 8).getTime()

function setup() {
  const store = new Store(join(temporaryFolder(), 'vecdo.db'))
  onTestFinished(() => store.close())
  const github = {
    pulls: new Map<number, { state: string; headRefOid: string }>([[7, { state: 'OPEN', headRefOid: 'a' }]]),
    checks: [{ name: 'test', state: 'running' }],
    tags: ['v0.1.9'],
    fails: false,
    asked: [] as number[],
  }
  const answers = <T>(what: () => T) =>
    github.fails ? Promise.reject(new Error('GitHub gives no answer')) : Promise.resolve(what())
  const told: string[] = []
  const open = () =>
    new BotWaits({
      store,
      github: {
        pullRequestOf: (_repo: string, number: string | number) => {
          github.asked.push(Number(number))
          return answers(() => github.pulls.get(Number(number)) ?? null) as never
        },
        ci: () => answers(() => github.checks) as never,
        releases: () => answers(() => github.tags.map((tag) => ({ tag, at: 0, early: false, files: [] }))),
      },
      tells: (wait: Wait, happened: string) => void told.push(`${wait.why} ${happened}`),
    })
  let waits = open()
  return {
    ...{ store, github, told },
    now: () => waits,
    /** The engine starts again. */
    again: () => {
      waits = open()
    },
  }
}

test('a time is told once when it has come, also after a restart, with AM and PM', () => {
  const { now, told, again } = setup()
  void now().add({ at: NOW + HOUR }, 'Look again.', NOW)
  void now().add({ at: NOW + 13 * HOUR }, 'And later.', NOW)
  now().tick(NOW + 59 * MINUTE)
  expect(told).toEqual([])
  again()
  now().tick(NOW + HOUR)
  now().tick(NOW + HOUR)
  expect(told).toEqual([`Look again. ${personTime(NOW + HOUR)} has come`])
  expect(personTime(NOW + HOUR)).toMatch(/^Dec 27, 9:00\sAM$/)
  // The computer slept for a day.
  now().tick(NOW + DAY)
  expect(told).toHaveLength(2)
  expect(now().list()).toEqual([])
})

test('a pull request is told when it is merged, closed or green, and once', async () => {
  const { now, told, github } = setup()
  await now().add({ pull: 7, repo: 'o/shop', is: 'merged' }, 'Go on.', NOW)
  await now().add({ pull: 7, repo: 'o/shop', is: 'green' }, 'Merge it.', NOW)
  await now().look(NOW)
  expect(told).toEqual([])
  github.checks = [{ name: 'test', state: 'pass' }]
  await now().look(NOW + MINUTE)
  expect(told).toEqual(['Merge it. All checks of #7 of o/shop are green'])
  github.pulls.set(7, { state: 'MERGED', headRefOid: 'a' })
  github.fails = true
  await now().look(NOW + 2 * MINUTE)
  expect(told).toHaveLength(1)
  github.fails = false
  await now().look(NOW + 3 * MINUTE)
  await now().look(NOW + 4 * MINUTE)
  expect(told).toEqual([expect.anything(), 'Go on. #7 of o/shop was merged'])
  // What is so already is not waited for, and what GitHub does not know is said at once.
  expect(await now().add({ pull: 7, repo: 'o/shop', is: 'merged' }, 'Go on.', NOW)).toEqual({
    already: '#7 of o/shop was merged',
  })
  await expect(now().add({ pull: 99, repo: 'o/shop', is: 'merged' }, 'Go on.', NOW)).rejects.toThrow('#99')
  expect(now().list()).toEqual([])
})

test('the next release is the one after that which was the newest then', async () => {
  const { now, told, github } = setup()
  await now().add({ release: true, repo: 'o/shop' }, 'Go on.', NOW)
  expect(
    now()
      .list()
      .map((one) => waitWords(one.for)),
  ).toEqual(['the next release of o/shop'])
  await now().look(NOW)
  expect(told).toEqual([])
  github.tags.unshift('v0.1.10')
  await now().look(NOW + MINUTE)
  expect(told).toEqual(['Go on. The release v0.1.10 of o/shop is out'])
  github.fails = true
  await expect(now().add({ release: true, repo: 'o/shop' }, 'Go on.', NOW)).rejects.toThrow()
})

test('the same is waited for once, one can be dropped, and what never happens is told after a month', async () => {
  const { now, told } = setup()
  await now().add({ pull: 7, repo: 'o/shop', is: 'merged' }, 'First.', NOW)
  await now().add({ pull: 7, repo: 'o/shop', is: 'merged' }, 'Second.', NOW)
  expect(now().list()).toMatchObject([{ why: 'Second.' }])
  now().tick(NOW + 31 * DAY)
  expect(told).toEqual([expect.stringMatching(/^Second\. Not yet: #7 of o\/shop is merged or closed, since Dec 27/)])
  const made = await now().add({ at: NOW + 2 * DAY }, 'Third.', NOW)
  const { id } = 'wait' in made ? made.wait : { id: '' }
  expect(now().drop('ffffffff')).toBeUndefined()
  expect(now().drop(id)).toMatchObject({ why: 'Third.' })
  now().tick(NOW + 3 * DAY)
  expect(told).toHaveLength(1)
})

test('a wait keeps the steps of the todo list that it is for, also when the same is waited for once more', async () => {
  const { now, again } = setup()
  const pull = { pull: 7, repo: 'o/shop', is: 'merged' as const }
  await now().add(pull, 'First.', NOW, 'aaaaaaaa')
  await now().add(pull, 'Second.', NOW, 'bbbbbbbb')
  await now().add(pull, 'Third.', NOW)
  await now().add({ at: NOW + HOUR }, 'Fourth.', NOW)
  again()
  const [third, fourth, ...others] = now().list()
  expect(third).toMatchObject({ why: 'Third.', steps: ['aaaaaaaa', 'bbbbbbbb'] })
  expect([fourth?.steps, others]).toEqual([undefined, []])

  // What stands at these steps then, in few words.
  if (!third || !fourth) throw new Error('It waits for two things')
  expect(cameWords(third, '#7 of o/shop was merged', NOW + DAY)).toBe('#7 of o/shop was merged')
  expect(cameWords(third, 'Not yet: …', NOW + 31 * DAY)).toBe('Has waited a month for #7 of o/shop')
  expect(cameWords(fourth, 'Dec 27, 9:00 AM has come', NOW + HOUR)).toBe('Its time has come')
  const release = { ...third, for: { release: true as const, repo: 'o/shop', tag: 'v1' } }
  expect(cameWords(release, 'Not yet: …', NOW + 31 * DAY)).toBe('Has waited a month for the next release of o/shop')
})

test('however many there are, GitHub is asked about some at a time and each comes in turn', async () => {
  const { now, github } = setup()
  for (let n = 100; n < 170; n++) github.pulls.set(n, { state: 'OPEN', headRefOid: 'a' })
  for (let n = 100; n < 170; n++) await now().add({ pull: n, repo: 'o/shop', is: 'merged' }, `${n}`, NOW)
  github.asked = []
  for (let n = 1; n <= 3; n++) await now().look(NOW + n * MINUTE)
  expect(github.asked).toHaveLength(90)
  expect(new Set(github.asked).size).toBe(70)
})
