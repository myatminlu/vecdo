import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { PERMISSION } from '@vecdo/protocol'
import Database from 'better-sqlite3'
import { expect, test, vi } from 'vitest'
import {
  BROKE,
  DAY,
  HOUR,
  hands,
  isLeft,
  looks,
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
  // A name is told in plain words, whatever was written in it (`asName`).
  expect(summedOf(chat.events)[0]).toMatch(
    /^What happened in the last 21 h while you were not asked, from \w+ \d+, 12:\d\d\sPM to \w+ \d+, 9:\d\d\sAM: 1 failed, 1 task finished\. “Broke it”: Failed\.$/,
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
  expect(summedOf(chat.events)[1]).toContain(': 1 failed, 1 task finished. “Broke it”: Failed.')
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
  // They were there when they handed it over, and have not been since.
  time.ahead += HOUR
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
  expect((await seen(world, to)).away).toMatchObject({ from: to, to: null })
  expect((await seen(world, to)).away).toMatchObject({ from: to, to: null })
  expect((await seen(world, 1)).away).toMatchObject({ from: to, to: null })
  expect(await awayOf(world)).toMatchObject({ from: to, finished: 0, trouble: [], before: 1 })
  await start(broke.id, 'Hello')
  await has('Broke', 'finished')
  expect(await awayOf(world)).toMatchObject({ finished: 1, before: 0 })

  // Taken back, it waits for them until they have seen all of it.
  time.ahead += MINUTE
  await handEverything(false)
  const { away } = await get()
  expect(away).toMatchObject({ from: to, to: expect.any(Number) })
  time.ahead += DAY
  await restart()
  expect(await awayOf(world)).toMatchObject({ open: false, to: away?.to, finished: 1 })
  expect((await seen(world, (away?.to ?? 0) - 1)).away).not.toBeNull()
  expect((await seen(world, Date.now())).away).toBeNull()
  expect(await awayOf(world)).toBeNull()
})

test('their app says when they are there, so the card is of the last night and not of the week since they handed it over', async () => {
  const world = await unasked({ delays: AT_ONCE })
  const { task, has, tell, get, clock: time, client, restart } = world
  const isHere = () => client().request('user.here', {})
  const span = async () => {
    const away = await awayOf(world)
    return away && { hours: (away.to - away.from) / HOUR, finished: away.finished, open: away.open }
  }
  const { away: began } = await get()
  // They pressed it, so they were there, and nothing that happens before they go is told as if they had been away.
  await task('While they look', 'Hello')
  await has('While they look', 'finished')
  expect([began?.back, await span()]).toEqual([began?.from, { hours: 0, finished: 0, open: true }])
  // Six days on which they worked with it, each with a night.
  for (let day = 0; day < 6; day++) {
    for (let hour = 0; hour < 3; hour++) {
      await isHere()
      time.ahead += 20 * MINUTE
    }
    await isHere()
    time.ahead += 8 * HOUR
  }
  await task('At night', 'Hello')
  await has('At night', 'finished')
  // Nobody came back yet, like for another window of theirs.
  expect((await span())?.hours).toBeCloseTo(8, 1)
  await isHere()
  await vi.waitFor(async () => expect((await get()).away?.back).toBeGreaterThan((began?.back ?? 0) + DAY), PATIENTLY)
  expect(await span()).toMatchObject({ hours: expect.closeTo(8, 1), finished: 1 })

  // Now they work, and it stays what it was, also after a restart, until they put it away.
  const before = await awayOf(world)
  time.ahead += 20 * MINUTE
  await isHere()
  await task('By day', 'Hello')
  await has('By day', 'finished')
  await tell('Go on.', 'Yes.')
  await restart()
  await isHere()
  const now = await awayOf(world)
  expect(now).toMatchObject({ from: before?.from, to: before?.to, finished: 1, since: began?.from })
  expect(now?.at).toBeGreaterThan(before?.to ?? 0)
  expect((await seen(world, now?.at ?? 0)).away).toMatchObject({ from: now?.at, to: null })
  expect(await span()).toEqual({ hours: 0, finished: 0, open: true })
})

test('that they are there is kept only while there is something to tell them, and is nothing that they asked for', async () => {
  const world = await setup({ answers: true, delays: AT_ONCE })
  const { tell, get, client, clock: time } = world
  const { handEverything } = hands(world)
  const isHere = () => client().request('user.here', {})
  await tell('Hello', 'Hi')
  expect([await isHere(), (await get()).away]).toEqual([{}, null])
  await handEverything(true)
  time.ahead += 2 * HOUR
  await isHere()
  const { away } = await get()
  expect((away?.back ?? 0) - (away?.from ?? 0)).toBeGreaterThanOrEqual(2 * HOUR)
  await handEverything(false)
  await seen(world, Date.now())
  expect([await isHere(), (await get()).away]).toEqual([{}, null])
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
  // The bot has ended what it was woken for, or the end of the engine would cut that off.
  await settled()
  await vi.waitFor(async () => {
    expect((await world.chats()).find(({ id }) => id === chat.id)?.status).toBe('finished')
  }, PATIENTLY)
  await restart(() => {
    time.ahead += 5 * HOUR
  })
  expect((await awayOf(world))?.off.map(({ why }) => why)).toEqual(['slept', 'off'])

  await usedUp(world)
  expect((await awayOf(world))?.bot).toMatchObject({ what: 'Vecdo Bot has no account to work on' })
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

test('a task that its main chat stopped is told, because nobody goes on with it and the user did not stop it', async () => {
  const world = await unasked({ delays: AT_ONCE })
  const { plan, task, start, has, eventsOf, botInputs } = world
  plan.tasks.set('Work', works)
  const main = await task('Main', 'Hello')
  await has('Main', 'finished')
  const part = await task('Part', 'Work', { leadChatId: main.id })
  await has('Part', 'running')
  plan.answers.push([{ answer: PERMISSION.once }])
  await start(main.id, tool('stop_task', { task: 'Part' }))
  await has('Part', 'stopped')
  expect((await eventsOf(part.id)).at(-1)?.event).toEqual({ type: 'turn.stopped', by: 'user', byTask: true })
  expect((await awayOf(world))?.trouble).toMatchObject([
    { tone: 'stands', name: 'Part', what: 'Stopped by the agent of another task', workspaceId: part.workspaceId },
  ])
  // The bot, which leads both, does not hear that the user stopped it either.
  const stands = 'With its 1 task: 1 stopped by the agent of another task.'
  await vi.waitFor(() => expect(botInputs().some(({ text }) => text.includes(stands))).toBe(true), PATIENTLY)
})

test('what they never put away stays in the chat when they hand everything over again, and disturbs nobody', async () => {
  const world = await unasked({ delays: AT_ONCE })
  const { plan, task, has, get, chat, clock: time } = world
  const { handEverything } = hands(world)
  let end = () => {}
  const ended = new Promise<void>((resolve) => (end = resolve))
  plan.tasks.set('Forever', works)
  plan.tasks.set('Long', async function* () {
    await ended
    yield { type: 'text.delta', text: 'Done.' }
    yield { type: 'turn.finished' }
  })
  await task('Done', 'Hello')
  await task('Broke', BROKE)
  await task('Works on', 'Long')
  await has('Done', 'finished')
  await has('Broke', 'failed')
  await has('Works on', 'running')
  time.ahead += 3 * HOUR
  // Taken back before the morning, so no summary told it, and never looked at.
  await handEverything(false)
  time.ahead += 2 * HOUR
  // It ends while they are there again, so what is told of the night does not have it as finished.
  end()
  await has('Works on', 'finished')
  expect([summedOf(chat.events), (await get()).told]).toEqual([[], null])
  await handEverything(true)
  await vi.waitFor(() => expect(summedOf(chat.events)).toHaveLength(1), PATIENTLY)
  expect(summedOf(chat.events)[0]).toMatch(
    /^What happened in 3 h while you were not asked, from \w+ \d+, 12:\d\d\sPM to \w+ \d+, 3:\d\d\sPM: 1 failed, nothing ran for 3 h, 1 task finished, 1 task still works\. “Broke”: Failed\.$/,
  )
  // They are here, so nothing calls them. The new card counts anew, and does not forget what is still wrong.
  expect((await get()).told).toBeNull()
  expect(await awayOf(world)).toMatchObject({ finished: 0, troubles: { failed: 1 } })
  // Another end for the same time is no new time, and one in which nothing happened leaves no line.
  await handEverything(true, Date.now() + HOUR)
  await handEverything(false)
  time.ahead += MINUTE
  await handEverything(true)
  await settled()
  expect(summedOf(chat.events)).toHaveLength(1)
  // Nor does one in which a task only worked on, or whose summary they were told already.
  await task('Works too', 'Forever')
  await has('Works too', 'running')
  await handEverything(false)
  await handEverything(true)
  await task('Told', 'Hello')
  await has('Told', 'finished')
  time.ahead += DAY
  await vi.waitFor(() => expect(summedOf(chat.events)).toHaveLength(2), PATIENTLY)
  await handEverything(false)
  time.ahead += MINUTE
  await handEverything(true)
  await settled()
  expect(summedOf(chat.events)).toHaveLength(2)
})

test('a time that ran out before the clock saw it ends as always, and the new one that they hand over then counts', async () => {
  // The clock looks only when it is asked to, like in the half minute after the computer woke.
  const world = await setup({ answers: true, delays: { ...AT_ONCE, tickMs: HOUR } })
  const { plan, task, has, tell, clock: time, get, chat } = world
  const { handEverything } = hands(world)
  await tell('Hello', 'Hi')
  await handEverything(true, Date.now() + 8 * HOUR)
  await task('Broke', BROKE)
  await has('Broke', 'failed')
  plan.tasks.set('Work', works)
  await task('Works', 'Work')
  await has('Works', 'running')
  time.ahead += 7 * HOUR
  // Another end for the same time. It looks at the clock with the signature that still counts: the night is not lost.
  const until = Date.now() + 3 * HOUR
  expect((await handEverything(true, until)).everything?.until).toBe(until)
  expect((await awayOf(world))?.off).toHaveLength(1)
  time.ahead += 4 * HOUR
  expect((await get()).everything).toBeNull()

  await handEverything(true)
  expect((await get()).everything).toMatchObject({ until: null })
  expect(saidOf(chat.events).filter(({ did }) => did === 'ended')).toHaveLength(1)
  expect(summedOf(chat.events)).toHaveLength(1)
  expect(summedOf(chat.events)[0]).toContain('“Broke”: Failed')
  // They have been told, so the line of the time before does not come again.
  expect((await get()).told?.title).toBe('Vecdo Bot: 1 failed')
})

test('a night in which the computer slept is told also when they turn the bot off before the clock saw it', async () => {
  const world = await unasked({ delays: { ...AT_ONCE, tickMs: HOUR } })
  const { plan, task, has, clock: time, chat, client, turnOn } = world
  const { handEverything } = hands(world)
  const places = { projectId: randomUUID(), workspaceId: randomUUID(), chatId: randomUUID() }
  const turnOff = () => client().request('bot.switch', { on: false, ...places })
  plan.tasks.set('Work', works)
  await task('Works', 'Work')
  await has('Works', 'running')
  time.ahead += 9 * HOUR
  await turnOff()
  expect(await awayOf(world)).toMatchObject({ open: false, trouble: [], working: 1, off: [{ why: 'slept' }] })

  // One that ran out is told as always, before the bot goes off.
  await turnOn(true)
  await handEverything(true, Date.now() + 2 * HOUR)
  await task('Broke', BROKE)
  await has('Broke', 'failed')
  time.ahead += 3 * HOUR
  await turnOff()
  expect(saidOf(chat.events).at(-1)?.did).toBe('ended')
  expect(summedOf(chat.events).at(-1)).toContain('“Broke”: Failed')
})

test('what they take back is asked, also when the bot had looked at it since before the computer slept', async () => {
  const world = await unasked({ delays: { ...AT_ONCE, tickMs: HOUR } })
  const { task, clock: time, busy, decided } = world
  const release = await busy()
  await task('Asks', 'ask Which? | A | B (Recommended)')
  await decided('Which?', looks)
  time.ahead += 8 * HOUR
  await hands(world).handEverything(false)
  // It is theirs, and Vecdo did not answer it in the moment in which they took it back.
  expect(await decided('Which?', isLeft)).toMatchObject({ answer: null })
  await release()
})

test('a hand-over whose signature counts no more ends, so that the days in which they were asked are not told', async () => {
  const world = await unasked({ delays: AT_ONCE })
  const { task, has, get, clock: time, data, restart } = world
  await task('Of the night', BROKE)
  await has('Of the night', 'failed')
  // Like after the app that signed it was removed.
  await restart(() => {
    const database = new Database(join(data, 'data.db'))
    database.prepare("delete from granted where what = 'handed everything, without asking'").run()
    database.close()
  })
  await vi.waitFor(async () => expect((await get()).away?.to).toEqual(expect.any(Number)), PATIENTLY)
  time.ahead += 2 * DAY
  await task('Of the day', BROKE)
  await has('Of the day', 'failed')
  await hands(world).handEverything(true)
  expect((await get()).everything).not.toBeNull()
  expect(await awayOf(world)).toMatchObject({ trouble: [{ name: 'Of the night' }], before: 1, open: true })
})

test('what Vecdo Bot allowed is counted, and nothing that a task says of itself is', async () => {
  const world = await unasked({ gate: { sampled: () => false } })
  const { plan, task, has, decided, client, clock: time } = world
  plan.answers.push([{ answer: PERMISSION.once }])
  await client().request('settings.set', { askBefore: { push: true, publish: true, branch: true, backedUp: false } })
  await task('Shop', 'run git push -u origin HEAD')
  await decided('Push', ({ status }) => status === 'answered')
  await has('Shop', 'finished')
  await task('Proud', 'All 12 tests are green, 3 pull requests merged and nothing failed.')
  await has('Proud', 'finished')
  time.ahead += HOUR
  expect(await awayOf(world)).toMatchObject({
    ...{ finished: 2, allowed: { all: 1, kept: 0, undo: 0 }, aside: 0, spent: 0 },
    pulls: { green: 0, merged: 0, at: null },
  })
})
