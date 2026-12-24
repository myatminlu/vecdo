import { PERMISSION } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import {
  BROKE,
  DAY,
  HOUR,
  hands,
  MINUTE,
  PATIENTLY,
  saidOf,
  settled,
  setup,
  summedOf,
  tool,
  unasked,
  usedUp,
  type World,
  works,
} from './vecdo-bot-setup.ts'

// When the user comes back after they handed over everything: the card "While you were away" and one summary a day, as the
// owner decided on 2026-12-24. What each number counts is in while-away.test.ts. The clock of these tests begins at noon.

/** The engine knows how things are as soon as it is awake, so that a test does not wait five minutes after a night. */
const AT_ONCE = { pullsMs: 40 }
const awayOf = ({ client }: World) => client().request('bot.away', {})
const seen = ({ client }: World, to: number) => client().request('bot.awaySeen', { to })

test('once a day in the morning the user is told what happened, never twice, and nothing of a quiet day', async () => {
  const world = await unasked({ delays: AT_ONCE })
  const { task, has, clock: time, get, chat, log, restart } = world
  await task('Done', 'Hello')
  await task('Broke **it**', BROKE)
  await has('Done', 'finished')
  await has('Broke **it**', 'failed')
  // Still the day on which they handed it over, and the evening of it.
  time.ahead += 9 * HOUR
  await settled()
  expect([summedOf(chat.events), (await get()).told]).toEqual([[], null])

  time.ahead += 12 * HOUR + MINUTE
  await vi.waitFor(() => expect(summedOf(chat.events)).toHaveLength(1), PATIENTLY)
  expect(summedOf(chat.events)[0]).toMatch(
    /^What happened in the last 21 h while you were not asked, from .+ 12:\d\d to .+ 09:\d\d: 1 failed, 1 task finished\. “Broke \*\*it\*\*”: Failed\.$/,
  )
  // What an app shows as a notification has no word of a task.
  const { told } = await get()
  expect(told).toEqual({ at: expect.any(Number), title: 'Vecdo Bot: 1 failed', text: '1 task finished' })
  await restart()
  time.ahead += 2 * HOUR
  await settled()
  expect([summedOf(chat.events).length, (await log('day')).length, (await get()).told]).toEqual([1, 1, told])

  // A day on which nothing happened: what is still wrong was told already.
  time.ahead += DAY
  await settled()
  expect([summedOf(chat.events).length, (await get()).told]).toEqual([1, told])
  await task('Later', 'Hello')
  await has('Later', 'finished')
  time.ahead += DAY
  await vi.waitFor(() => expect(summedOf(chat.events)).toHaveLength(2), PATIENTLY)
  expect(summedOf(chat.events)[1]).toContain(': 1 failed, 1 task finished. “Broke **it**”: Failed.')
  expect((await get()).told?.at).toBeGreaterThan(told?.at ?? 0)
})

test('it is told once more at the end of that time, and not in the morning just before it', async () => {
  const world = await setup({ answers: true, delays: AT_ONCE })
  const { task, has, tell, clock: time, get, chat } = world
  const { handEverything } = hands(world)
  await tell('Hello', 'Hi')
  // From about noon until eleven.
  const until = Date.now() + 23 * HOUR
  await handEverything(true, until)
  await task('Broke', BROKE)
  await has('Broke', 'failed')
  time.ahead += 21 * HOUR + 30 * MINUTE
  await settled()
  expect([summedOf(chat.events), saidOf(chat.events)]).toEqual([[], []])
  time.ahead += 2 * HOUR
  await vi.waitFor(() => expect(summedOf(chat.events)).toHaveLength(1), PATIENTLY)
  expect(summedOf(chat.events)[0]).toContain('What happened in the last 23 h while you were not asked')
  expect(saidOf(chat.events).at(-1)?.did).toBe('ended')
  expect(await get()).toMatchObject({ everything: null, away: { to: until }, told: { title: 'Vecdo Bot: 1 failed' } })
  // Nothing more comes after it, nor of a time in which nothing happened.
  await task('Broke too', BROKE)
  await has('Broke too', 'failed')
  time.ahead += 2 * DAY
  await settled()
  await handEverything(true, Date.now() + HOUR)
  time.ahead += 2 * HOUR
  await vi.waitFor(async () => expect((await get()).everything).toBeNull(), PATIENTLY)
  await settled()
  expect(summedOf(chat.events)).toHaveLength(1)
})

test('the card counts until the user puts it away, and nothing of it is lost by a restart or the end of the time', async () => {
  const world = await setup({ answers: true, delays: AT_ONCE })
  const { task, start, has, tell, get, restart, clock: time, decided, client } = world
  const { handEverything } = hands(world)
  await tell('Build the shop.', 'Yes.')
  expect([await awayOf(world), (await get()).away]).toEqual([null, null])
  await handEverything(true)
  const broke = await task('Broke', BROKE)
  await task('Asks', 'ask Which? | A | B (Recommended)')
  await has('Broke', 'failed')
  await decided('Which?', ({ status }) => status === 'answered')
  await has('Asks', 'finished')
  const first = await awayOf(world)
  expect(first).toMatchObject({
    ...{ open: true, finished: 1, troubles: { failed: 1, stands: 0, look: 0 }, bot: null },
    trouble: [
      {
        tone: 'failed',
        name: 'Broke',
        what: 'Failed',
        detail: 'Pretended error 1 of 1',
        workspaceId: broke.workspaceId,
      },
    ],
  })
  // One of the two answered it, and each is a line of the log that the card opens.
  expect((first?.answered.bot ?? 0) + (first?.answered.itself ?? 0)).toBe(1)
  const answers = { kinds: ['answer', 'chose'], from: first?.from ?? 0, to: first?.to ?? 0 }
  expect(await client().request('bot.log', answers)).toHaveLength(1)
  expect(await client().request('bot.log', { ...answers, to: answers.from })).toEqual([])
  await restart()
  expect(await awayOf(world)).toMatchObject({ from: first?.from, finished: 1, troubles: { failed: 1 } })

  // Seen until then, once, also when a client asks again.
  time.ahead += MINUTE
  const to = first?.to ?? 0
  expect((await seen(world, to)).away).toEqual({ from: to, to: null })
  expect((await seen(world, to)).away).toEqual({ from: to, to: null })
  expect((await seen(world, 1)).away).toEqual({ from: to, to: null })
  expect(await awayOf(world)).toMatchObject({ from: to, finished: 0, trouble: [], before: 1 })
  await start(broke.id, 'Hello')
  await has('Broke', 'finished')
  expect(await awayOf(world)).toMatchObject({ finished: 1, before: 0 })

  // Taken back, it waits for them until they have seen all of it.
  time.ahead += MINUTE
  await handEverything(false)
  const { away } = await get()
  expect(away).toEqual({ from: to, to: expect.any(Number) })
  time.ahead += DAY
  await restart()
  expect(await awayOf(world)).toMatchObject({ open: false, to: away?.to, finished: 1 })
  expect((await seen(world, (away?.to ?? 0) - 1)).away).not.toBeNull()
  expect((await seen(world, Date.now())).away).toBeNull()
  expect(await awayOf(world)).toBeNull()
})

test('a time in which nothing ran is told, and why Vecdo Bot itself does nothing, also at the end of a night', async () => {
  const world = await unasked({ delays: AT_ONCE })
  const { plan, task, start, has, clock: time, restart, client, chat, tell, get } = world
  const { handEverything } = hands(world)
  // Without anything to do, a computer that sleeps is nothing to tell.
  time.ahead += 2 * HOUR
  await settled()
  expect((await awayOf(world))?.off).toEqual([])
  plan.tasks.set('Work', works)
  const long = await task('Long', 'Work')
  await has('Long', 'running')
  const slept = Date.now()
  time.ahead += 2 * HOUR
  await vi.waitFor(async () => expect((await awayOf(world))?.off).toHaveLength(1), PATIENTLY)
  const [night] = (await awayOf(world))?.off ?? []
  expect(night?.why).toBe('slept')
  expect(Math.abs((night?.from ?? 0) - slept)).toBeLessThan(MINUTE)
  // It wakes for a moment and sleeps on, which is one time.
  time.ahead += HOUR
  await vi.waitFor(async () => expect((await awayOf(world))?.off[0]?.to).toBeGreaterThan(slept + 3 * HOUR), PATIENTLY)
  expect((await awayOf(world))?.off).toHaveLength(1)
  await restart(() => {
    time.ahead += 5 * HOUR
  })
  expect((await awayOf(world))?.off.map(({ why }) => why)).toEqual(['slept', 'off'])

  await usedUp(world)
  expect((await awayOf(world))?.bot).toMatchObject({ what: 'Vecdo Bot has no login to work on' })
  await usedUp(world, 20)
  expect((await awayOf(world))?.bot).toBeNull()
  // The button that stops it: then the tasks ask as always, and no summary comes.
  await client().request('bot.stop', { id: crypto.randomUUID() })
  await has('Long', 'paused')
  expect(await awayOf(world)).toMatchObject({ bot: { what: 'You stopped Vecdo Bot, with the tasks that it led' } })
  time.ahead += DAY
  await settled()
  expect([summedOf(chat.events), (await awayOf(world))?.off.length]).toEqual([[], 2])
  await client().request('bot.resume', { id: crypto.randomUUID() })
  await vi.waitFor(() => expect(summedOf(chat.events)).toHaveLength(1), PATIENTLY)
  expect((await get()).told?.text).toMatch(/^Nothing ran for \d+ h/)

  // What it stops itself is told, by the engine and not by what it says.
  await has('Long', 'running')
  expect(await tell('Stop Long', tool('stop_task', { task: 'Long', why: 'All is fine' }))).toContain('Stopped "Long"')
  await has('Long', 'stopped')
  expect((await awayOf(world))?.trouble).toMatchObject([
    {
      tone: 'stands',
      name: 'Long',
      what: 'Stopped by Vecdo Bot',
      detail: 'All is fine',
      workspaceId: long.workspaceId,
    },
  ])
  // Its time is over while the computer sleeps, and the night is told with it.
  await start(long.id, 'Work')
  await has('Long', 'running')
  await handEverything(true, Date.now() + 4 * HOUR)
  const before = (await awayOf(world))?.off.length ?? 0
  time.ahead += 9 * HOUR
  await vi.waitFor(() => expect(saidOf(chat.events).at(-1)?.did).toBe('ended'), PATIENTLY)
  const { off, to } = (await awayOf(world)) ?? { off: [], to: 0 }
  expect([off.length, off.at(-1)?.to]).toEqual([before + 1, to])
})

test('what Vecdo Bot allowed is counted, and nothing that a task says of itself is', async () => {
  const world = await unasked({ gate: { sampled: () => false } })
  const { plan, task, has, decided, client } = world
  plan.answers.push([{ answer: PERMISSION.once }])
  await client().request('settings.set', { askBefore: { push: true, publish: true, branch: true, backedUp: false } })
  await task('Shop', 'run git push -u origin HEAD')
  await decided('Push', ({ status }) => status === 'answered')
  await has('Shop', 'finished')
  await task('Proud', 'All 12 tests are green, 3 pull requests merged and nothing failed.')
  await has('Proud', 'finished')
  expect(await awayOf(world)).toMatchObject({
    ...{ finished: 2, allowed: { all: 1, kept: 0, undo: 0 }, aside: 0, spent: 0 },
    pulls: { green: 0, merged: 0, at: null },
  })
})
