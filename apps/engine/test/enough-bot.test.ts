import { randomUUID } from 'node:crypto'
import { type ChatEvent, ENDED_HERE, STATUS_FENCE } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { pullFailed } from '../src/enough-words.ts'
import { textOf } from './helpers.ts'
import { DONE, MERGE, ran, shop } from './merges-setup.ts'
import {
  agreed,
  DAY,
  does,
  endsWith,
  gate,
  HOUR,
  hands,
  MINUTE,
  PATIENTLY,
  restsWith,
  type Script,
  says,
  settled,
  setup,
  tool,
  uses,
  type World,
  wordsOf,
  works,
  write,
} from './vecdo-bot-setup.ts'

// "Good, I like it, stop here" about a task that Vecdo Bot leads, or said to the bot (enough.ts): the bot does not wake
// for what is left in it, does not write to it and drops its waits, its goal shows that the user ended it themselves, and
// it goes on only when they ask for work there. What Vecdo does after an agent ends is in enough-rounds.test.ts.

const LIKES = 'ဒီ version ကို ကြိုက်တယ်၊ ဒီမှာပဲ ရပ်တော့။'
const STOPS = endsWith('ဒီမှာပဲ ရပ်တော့')
/** It asks about pull requests at once, and looks around as soon as a test moves the clock, which is no sleep. */
const delays = { pullsMs: 40, sleptMs: 60 * DAY, stuckMs: 60 * DAY, heartbeatMs: 30 * MINUTE }

/** An answer that leaves something open. */
const leaves = (...left: string[]): Script =>
  async function* () {
    const status = JSON.stringify({ left: { title: 'Left', items: left } })
    yield { type: 'text.delta', text: `Built.\n\n\`\`\`${STATUS_FENCE}\n${status}\n\`\`\`\n` }
    yield { type: 'turn.finished' }
  }
const answers = (text: string): Script =>
  async function* () {
    yield { type: 'text.delta', text }
    yield { type: 'turn.finished' }
  }

/** A task that the bot leads, whose agent left the footer open, and which is a step of a goal. */
async function begun(options: Parameters<typeof setup>[0] = {}) {
  const world = await setup({ delays, ...options })
  const { plan, tell, has, project } = world
  plan.tasks.set('Build', leaves('The footer'))
  plan.tasks.set('ဒီ version', answers('အိုကေ၊ ဒီအတိုင်း ထားလိုက်ပါမယ်။'))
  await tell('I want a shop.', tool('new_task', { project: project.name, name: 'Shop', task: 'Build the shop' }))
  const { id } = await has('Shop', 'finished')
  const short = id.slice(0, 8)
  await tell('Go on', tool('write_todo', { text: `# Orders\n- [ ] The shop (${short})\n- [ ] The mail` }))
  return { ...world, id, short }
}
const kindsOf = ({ wakesOf }: Pick<World, 'wakesOf'>) =>
  wakesOf().flatMap(({ tasks }) => tasks.map(({ kind, name }) => `${kind} ${name}`))
/** A time as the bot gives it: that of the clock on the wall. */
const localTime = (at: number) => new Date(at - new Date(at).getTimezoneOffset() * MINUTE).toISOString().slice(0, 16)
const chatOf = async ({ chats }: Pick<World, 'chats'>, id: string) => {
  const chat = (await chats()).find((one) => one.id === id)
  if (!chat) throw new Error('It is gone')
  return chat
}
const lineOf = (events: ChatEvent[]) =>
  events.flatMap(({ event }) => (event.type === 'notice' && event.enough ? [event.enough] : []))
const goalsIn = (events: ChatEvent[]) => events.flatMap(({ event }) => (event.type === 'goal' ? [event.text] : []))
/** The user writes in the chat of a task, and its agent has answered. */
async function writesIn(world: World, id: string, text: string) {
  const { client, idOf } = world
  const message = randomUUID()
  await client().write({ id: message, chatId: id, accountId: idOf('Saya'), model: 'sonnet', text })
  await vi.waitFor(async () => {
    const { status, lastTurn } = await chatOf(world, id)
    expect([status, lastTurn?.text]).toEqual(['finished', text])
  }, PATIENTLY)
}

test('after the words in the chat of a task the bot is woken for nothing of it, writes nothing there, and its goal says who ended it', async () => {
  const world = await begun()
  const { plan, tell, clock, get, chat, reads, id, eventsOf } = world
  // What it has to hear of its first end it has heard by now.
  await settled()
  const before = kindsOf(world)
  plan.reads.push(STOPS)
  await writesIn(world, id, LIKES)
  // Its agent only answered and said nothing of it, so Vecdo reads the words itself, before anybody hears of the end.
  expect(reads().at(-1)?.text).toContain(LIKES)
  expect(await chatOf(world, id)).toMatchObject({ enough: { at: expect.any(Number) }, state: { what: ENDED_HERE } })
  expect(lineOf(await eventsOf(id))).toHaveLength(1)
  await vi.waitFor(() => expect(goalsIn(chat.events)).toHaveLength(1), PATIENTLY)
  expect(goalsIn(chat.events)).toEqual(['You ended “The shop” yourself. 1 of 2 steps are over.'])
  const [goal] = (await get()).board.goals
  expect(goal?.steps.map(({ now }) => now)).toMatchObject([
    { is: 'untested', what: ENDED_HERE, ended: true },
    { is: 'open' },
  ])

  // Told once that it is over, because the mail is still to be done, and never of what is left there.
  await vi.waitFor(() => expect(kindsOf(world).length).toBeGreaterThan(before.length), PATIENTLY)
  await settled()
  expect(kindsOf(world).slice(before.length)).toEqual(['task.finished Shop'])
  const told = world.botInputs().at(-1)?.text ?? ''
  expect(told).toContain('The user ended the work in it themselves')
  expect(told).not.toContain('The footer')
  for (let days = 0; days < 3; days++) {
    clock.ahead += 25 * HOUR
    await settled()
  }
  expect(kindsOf(world).filter((kind) => kind.includes('Shop'))).toHaveLength(before.length + 1)

  // The bot may not go on there by its own judgment, nor for words of the user that are about something else.
  const go = tool('message_task', { task: 'Shop', message: 'Go on with the footer.' })
  plan.checks.push(says('no', 'They ask about the mail.'))
  expect(await tell('How is the mail?', go)).toContain('The user ended the work in "Shop" at')
  // It stands in the todo list of the bot as that, also days later.
  expect(world.botInputs().at(-1)?.text).toContain(
    `- [ ] The shop (${world.short}) — ENGINE: ended by the owner, so leave it as it is`,
  )
  expect(await wordsOf(world, id)).not.toContain('Go on with the footer.')
  // Once they ask for work there again, it goes on as before.
  plan.tasks.set('Go on', answers('The footer is there.'))
  plan.checks.push(agreed('add the footer to the shop'))
  expect(await tell('OK, add the footer to the shop.', go)).toContain('"Shop" works on it now')
  await vi.waitFor(async () => expect(await wordsOf(world, id)).toContain('The footer is there.'), PATIENTLY)
})

test('the agent of a task cannot stop the bot itself with what they wrote there', async () => {
  const world = await begun()
  const { plan, id, get, tell } = world
  plan.tasks.set('Vecdo Bot ကို', does(tool('user_stops_work', { task: 'Vecdo Bot' })))
  // Of the chat of the bot they would say that it is to stop, and of this task nothing.
  const read: Script = (input, stopped) => {
    const ofBot = input.text.includes('The task: "Vecdo Bot"')
    return answers(ofBot ? restsWith('ရပ်ထား') : says('no', 'They mean the bot.'))(input, stopped)
  }
  plan.reads.push(read, read)
  await writesIn(world, id, 'Vecdo Bot ကို ရပ်ထား')
  expect(await wordsOf(world, id)).toContain('This is Vecdo Bot, to which only the user writes.')
  expect(await chatOf(world, (await get()).chatId ?? '')).not.toHaveProperty('enough')
  expect(await tell('How is it?', 'All is well.')).toContain('All is well.')
})

test('words to the bot end a task that rests, also one of their own, and one that they may have meant rests until they say so', async () => {
  const world = await begun()
  const { plan, task, has, reads, log, id, eventsOf, client } = world
  await task('Mail', 'Build the mail')
  await has('Mail', 'finished')
  const ends = (name: string) => tool('user_stops_work', { task: name })
  // Which one they mean is not clear, so this one rests, and Vecdo asks them itself, once.
  plan.reads.push(says('unsure', 'It may be the mail as well.'))
  const asked = await write(world, 'ကြိုက်ပြီ၊ ရပ်လိုက်တော့', ends('Shop'))
  expect(asked).toContain('Vecdo cannot tell whether the user wants the work in "Shop" to stop. So it rests now')
  expect(reads().at(-1)?.text).toContain('They may mean another task: "Mail"')
  const { goOn, enough, state } = await chatOf(world, id)
  expect([goOn?.why, goOn?.opens, enough?.now, state?.is]).toEqual([
    ...['Vecdo is not sure whether you wanted it to stop: “ကြိုက်ပြီ၊ ရပ်လိုက်တော့”', true, true, 'needs'],
  ])
  expect((await has('Mail', 'finished')).enough).toBeUndefined()
  // They let it go on: its work had ended, so nothing begins for that.
  await client().request('chat.enough', { id, on: false })
  expect(await chatOf(world, id)).not.toHaveProperty('goOn')
  expect((await chatOf(world, id)).lastTurn?.text).toBe('Build the shop')

  plan.reads.push(endsWith('Shop ကို ဒီမှာ ရပ်လိုက်တော့'), endsWith('Mail လည်း ရပြီ'))
  const said = await write(world, 'Shop ကို ဒီမှာ ရပ်လိုက်တော့၊ ကြိုက်ပြီ။ Mail လည်း ရပြီ။', async function* (input, stopped) {
    for (const name of ['Shop', 'Mail'])
      for await (const event of does(ends(name))(input, stopped)) if (event.type !== 'turn.finished') yield event
    yield { type: 'turn.finished' }
  })
  expect(said).toContain('Yes, the user ended the work in "Shop"')
  expect(said).toContain('Yes, the user ended the work in "Mail"')
  for (const name of ['Shop', 'Mail'])
    expect(await has(name, 'finished')).toMatchObject({ enough: { at: expect.any(Number) }, state: { is: 'done' } })
  // It rested, went on, and is over now.
  const lines = [{ on: true, now: true }, { on: false, now: true }, { on: true }]
  await vi.waitFor(async () => expect(lineOf(await eventsOf(id))).toMatchObject(lines), PATIENTLY)
  expect((await log('enough')).map(({ text }) => text)).toEqual([
    ...['Mail', 'Shop'].map((name) => expect.stringContaining(`You ended the work in "${name}", as you wrote: “`)),
    expect.stringContaining('It is not clear whether you paused the work in "Shop", as you wrote: “'),
  ])
  // Without a word of theirs in the turn it is nothing that the bot may do.
  plan.bot.push(ends('Shop'))
  await world.client().request('chat.enough', { id, on: false })
  await world.start(id, 'Build more')
  await vi.waitFor(() => expect(plan.bot).toEqual([]), PATIENTLY)
  await settled()
  expect((await has('Shop', 'finished')).enough).toBeUndefined()
})

test('words to the bot end the work of an agent that runs, no other task, and take back what they wanted before', async () => {
  const world = await setup({ delays })
  const { plan, tell, has, project, client, restart, clock } = world
  plan.tasks.set('Build', works)
  for (const name of ['Shop', 'Mail'])
    await tell(`I want a ${name}.`, tool('new_task', { project: project.name, name, task: `Build the ${name}` }))
  for (const name of ['Shop', 'Mail']) await has(name, 'running')
  plan.reads.push(endsWith('The shop is good now, stop there'))
  await write(world, 'The shop is good now, stop there.', tool('user_stops_work', { task: 'Shop' }))
  const { id } = await has('Shop', 'stopped')
  await vi.waitFor(async () => {
    expect(await chatOf(world, id)).toMatchObject({
      enough: { left: ['its agent had not finished'] },
      state: { is: 'done', what: ENDED_HERE },
    })
  }, PATIENTLY)
  expect((await has('Mail', 'running')).enough).toBeUndefined()

  // "Pause all" and a restart change nothing of it, and "Resume all" lets only the other one go on.
  await client().request('pause.start', { id: randomUUID(), chatIds: null })
  await has('Mail', 'paused')
  await client().request('pause.resume', { id: randomUUID(), chatIds: null })
  await has('Mail', 'running')
  await restart()
  await has('Mail', 'running')
  clock.ahead += 26 * HOUR
  await settled()
  expect(await chatOf(world, id)).toMatchObject({ status: 'stopped', state: { is: 'done', what: ENDED_HERE } })
})

test('Stop for an answer that had just ended stops what the bot began there meanwhile, and the bot begins nothing after it', async () => {
  const world = await begun()
  const { plan, tell, has, client, id } = world
  const seen = (await chatOf(world, id)).lastTurn?.id ?? ''
  plan.tasks.set('Go on', works)
  const go = tool('message_task', { task: 'Shop', message: 'Go on with the footer.' })
  await tell('And the mail?', go)
  const { lastTurn } = await has('Shop', 'running')
  expect(lastTurn?.id).not.toBe(seen)
  // They still see the answer before it, and press Stop for that one.
  expect((await client().request('turn.stop', { id: seen })).id).toBe(lastTurn?.id)
  await has('Shop', 'stopped')
  plan.checks.push(says('no', 'They ask about the mail.'))
  expect(await tell('How is the mail?', go)).toContain('The user stopped the work in "Shop" at')
  await settled()
  expect((await has('Shop', 'stopped')).lastTurn?.id).toBe(lastTurn?.id)
})

test('a stop that no agent had read when its turn failed is read before the bot, which is woken for that, begins there again', async () => {
  const world = await setup({ delays })
  const { plan, tell, has, project, client, idOf, reads, eventsOf } = world
  const failing = gate()
  plan.tasks.set('Build', async function* (_, stopped) {
    yield { type: 'text.delta', text: 'Working.' }
    await Promise.race([failing.opened, stopped])
    yield { type: 'turn.failed', reason: 'invalid', message: 'It broke' }
  })
  await tell('I want a shop.', tool('new_task', { project: project.name, name: 'Shop', task: 'Build the shop' }))
  const { id } = await has('Shop', 'running')
  const message = { id: randomUUID(), chatId: id, accountId: idOf('Saya'), model: 'sonnet', text: 'ခဏ ရပ်ထားဦး' }
  await client().write(message)
  await vi.waitFor(async () => {
    const added = (await eventsOf(id)).filter(({ event }) => event.type === 'message.added')
    expect(added).toHaveLength(1)
  }, PATIENTLY)
  // The check takes its time, and the bot wants to try again as soon as it hears that the task failed.
  const reading = gate()
  plan.reads.push(async function* () {
    await reading.opened
    yield { type: 'text.delta', text: restsWith('ခဏ ရပ်ထားဦး') }
    yield { type: 'turn.finished' }
  })
  plan.bot.push(tool('message_task', { task: 'Shop', message: 'Try again.' }))
  failing.open()
  await vi.waitFor(() => expect(plan.bot).toEqual([]), PATIENTLY)
  await settled()
  expect(reads()).toHaveLength(1)
  expect((await chatOf(world, id)).lastTurn?.text).toBe('Build the shop')
  reading.open()
  await vi.waitFor(
    () => expect(textOf(world.chat.events)).toContain('The user paused the work in "Shop" at'),
    PATIENTLY,
  )
  await settled()
  expect((await chatOf(world, id)).lastTurn?.text).toBe('Build the shop')
})

test('a main chat that the user ends ends alone, its tasks go on, and all of them end when they plainly mean that', async () => {
  const world = await setup({ delays, settings: { wakeLeads: true } })
  const { plan, task, has, client, eventsOf, reads } = world
  plan.tasks.set('ဒီ version', answers('အိုကေ။'))
  plan.tasks.set('Stop all', answers('All right.'))
  let finish = () => {}
  const until = new Promise<void>((resolve) => (finish = resolve))
  plan.tasks.set('Slow', async function* (_, stopped) {
    await Promise.race([until, stopped])
    yield { type: 'text.delta', text: 'Done.' }
    yield { type: 'turn.finished' }
  })
  const top = await task('Top', 'Say hello')
  await has('Top', 'finished')
  await task('First', 'Slow', { leadChatId: top.id })
  await task('Second', 'Slow', { leadChatId: top.id })
  for (const name of ['First', 'Second']) await has(name, 'running')

  plan.reads.push(STOPS)
  await writesIn(world, top.id, LIKES)
  expect(reads().at(-1)?.text).toContain('Tasks below it, which go on when only it stops: "First", "Second".')
  expect(lineOf(await eventsOf(top.id))[0]?.left).toContain('its 2 tasks go on')
  // It is over, and still they go on: so it is watched, and nobody wakes it for them.
  expect(await chatOf(world, top.id)).toMatchObject({ enough: {}, state: { is: 'watches' } })
  finish()
  for (const name of ['First', 'Second']) await has(name, 'finished')
  await settled()
  const { lastTurn, state } = await chatOf(world, top.id)
  expect([lastTurn?.text, state?.is]).toEqual([LIKES, 'done'])

  // They ask for no work there, which is read first, and mean the tasks below it.
  plan.checks.push(says('no'))
  plan.reads.push(endsWith('Stop all of it, it is good', { all: true }))
  await writesIn(world, top.id, 'Stop all of it, it is good.')
  for (const name of ['First', 'Second'])
    await vi.waitFor(async () => expect((await has(name, 'finished')).enough).toBeDefined(), PATIENTLY)
  await client().request('chat.enough', { id: top.id, on: false })
  expect((await has('First', 'finished')).enough).toBeDefined()
})

test('a stop counts more than what lets a task merge itself, and a check that breaks later is seen, but wakes nobody', async () => {
  const world = await shop({ delays: { ...delays, pullsMs: 1 } })
  const { plan, own, does: tells, merged, github, client, whole } = world
  await vi.waitFor(async () => expect(await chatOf(world, own.id)).toBeDefined(), PATIENTLY)
  await tells('Build it')
  plan.tasks.set('ဒီ version', answers('အိုကေ။'))
  plan.reads.push(STOPS)
  await writesIn(world, own.id, LIKES)
  const { enough, state } = await chatOf(world, own.id)
  expect(enough?.left).toContain('#12 is not merged')
  expect(state).toMatchObject({ is: 'done', what: ENDED_HERE })
  const woken = kindsOf(world).length

  // Its checks fail after that: its state says so, and neither the bot nor its agent starts anything.
  const check = { id: 7, name: 'check', status: 'completed', app: { slug: 'github-actions' } }
  github({ checks: [ran('FAILURE')], checkRuns: [{ ...check, conclusion: 'failure' }] })
  world.clock.ahead += 10 * MINUTE
  await vi.waitFor(async () => {
    expect((await chatOf(world, own.id)).state).toMatchObject({ is: 'problem', what: 'Checks failed on #12' })
  }, PATIENTLY)
  await settled()
  expect(kindsOf(world)).toHaveLength(woken)
  expect((await chatOf(world, own.id)).lastTurn?.text).toBe(LIKES)

  // The bot wants it merged all the same, as the user had said before they ended it: its task is not even told.
  github({ checks: [ran('SUCCESS')], checkRuns: [{ ...check, conclusion: 'success' }] })
  world.clock.ahead += 10 * MINUTE
  await vi.waitFor(async () => expect((await chatOf(world, own.id)).state?.is).toBe('done'), PATIENTLY)
  const line = whole()
  plan.checks.push(says('no'))
  const said = await world.tell('And the rest?', tool('message_task', { task: 'Shop', message: `run ${line}` }))
  expect(said).toContain('The user ended the work in "Shop"')
  expect(merged()).toEqual([])
  expect(await wordsOf(world, own.id)).not.toContain(DONE)
  expect(line).toContain(MERGE)
  await client().request('chat.enough', { id: own.id, on: false })
  expect((await chatOf(world, own.id)).enough).toBeUndefined()
})

test('a pull request that fails after the user stopped its task starts nobody: they are asked once, or it is one line of a list', async () => {
  const world = await shop({ delays: { ...delays, pullsMs: 1 } })
  const { plan, own, does: tells, github, client, clock, has, startOwn, eventsOf, get } = world
  const check = { id: 7, name: 'check', status: 'completed', app: { slug: 'github-actions' } }
  /** GitHub says that its checks failed, or that all of them passed, and Vecdo has looked. */
  const says = async (what: 'red' | 'green') => {
    const isRed = what === 'red'
    github({
      checks: [ran(isRed ? 'FAILURE' : 'SUCCESS')],
      checkRuns: [{ ...check, conclusion: isRed ? 'failure' : 'success' }],
    })
    clock.ahead += 10 * MINUTE
    await vi.waitFor(async () => {
      const pulls = (await chatOf(world, own.id)).pulls ?? []
      expect(pulls.map(({ is }) => is)).toEqual([what])
    }, PATIENTLY)
    await settled()
  }
  await tells('Build it')
  await says('green')
  plan.tasks.set('Slow', works)
  await startOwn(own.id, 'Slow')
  await client().request('turn.stop', { id: (await has('Shop', 'running')).lastTurn?.id ?? '' })
  await has('Shop', 'stopped')
  const begun = async () => (await eventsOf(own.id)).filter(({ event }) => event.type === 'turn.started').length
  const before = await begun()

  // Everything is handed over, so nobody asks them: it is one line of their list, and nobody works on it.
  await says('red')
  const now = await chatOf(world, own.id)
  expect(now.goOn).toBeUndefined()
  expect((await get()).board.left?.map(({ chatId, asks }) => [chatId, asks.map(({ text }) => text)])).toEqual([
    [own.id, [pullFailed(12)]],
  ])
  // They take everything back, and the same stands at its task with a button to let it go on.
  await hands(world).handEverything(false)
  const { goOn, state } = await chatOf(world, own.id)
  expect([goOn?.why, state?.is, state?.waitsFor]).toEqual([pullFailed(12), 'needs', 'answer'])
  // They leave it as it is. That it fails once more is no new question, and still nobody has begun anything there.
  await client().request('chat.enough', { id: own.id, on: true, asked: goOn?.at ?? 0 })
  await says('green')
  await says('red')
  clock.ahead += 26 * HOUR
  await settled()
  expect(await chatOf(world, own.id)).toMatchObject({ status: 'stopped' })
  expect((await chatOf(world, own.id)).goOn).toBeUndefined()
  expect(await begun()).toBe(before)
})

test('an order to finish everything opens nothing that they stopped, and the same is not begun in another task', async () => {
  const ALL = 'လိုအပ်တာတွေ ပြီးအောင် အကုန်လုပ်ထားလိုက်'
  const world = await shop({ settings: { review: true, fullPermission: true }, delays })
  const { plan, own, does: tells, project, clock, chat, client, merged, eventsOf, chatNamed, checks } = world
  await tells('Build it')
  await client().request('chat.enough', { id: own.id, on: true })
  const begun = async () => (await eventsOf(own.id)).filter(({ event }) => event.type === 'turn.started').length
  const before = await begun()

  // The order counts for all that the bot leads, and this one is not meant with it, which the check is told.
  const go = tool('message_task', { task: 'Shop', message: `run ${MERGE}` })
  plan.checks.push(agreed(ALL), says('no', 'They speak of everything.'))
  const said = await write(world, ALL, uses(tool('finish_everything'), go))
  expect(said).toContain('The order of the owner to finish everything stands since')
  expect(said).toContain('The user ended the work in "Shop" at')
  expect(checks().at(-1)?.text).toContain('do not mean this task, because they stopped it by itself')

  // Woken by itself while the order stands, it neither goes on there nor has the same done by another agent.
  const again = { project: project.name, name: 'Shop again', task: 'Build the shop and merge it' }
  await world.tell('Remind me', tool('wake_me_when', { at: localTime(Date.now() + HOUR), why: 'Go on.' }))
  plan.bot.push(uses(go, tool('new_task', { ...again, goes_on: ALL, besides: [own.id.slice(0, 8)] })))
  const looked = checks().length
  clock.ahead += 2 * HOUR
  await vi.waitFor(
    () => expect(textOf(chat.events)).toContain('Nothing was started: the owner stopped this work'),
    PATIENTLY,
  )
  await settled()
  expect(checks()).toHaveLength(looked)
  expect(await chatNamed('Shop again')).toBeUndefined()
  expect([await begun(), merged()]).toEqual([before, []])
  expect(await chatOf(world, own.id)).toMatchObject({ enough: { at: expect.any(Number) } })
})

test('what they let rest with words to the bot goes on only when they ask for this one, and when it has to they are asked once', async () => {
  const world = await setup({ delays, settings: { wakeLeads: true } })
  const { plan, tell, has, project, client, checks, eventsOf } = world
  plan.tasks.set('Build', works)
  plan.tasks.set('Go on', answers('Going on.'))
  await tell('I want a shop.', tool('new_task', { project: project.name, name: 'Shop', task: 'Build the shop' }))
  const { id } = await has('Shop', 'running')
  plan.reads.push(restsWith('Shop ကို ခဏ ရပ်ထားဦး'))
  const told = await write(world, 'Shop ကို ခဏ ရပ်ထားဦး၊ မနက်ဖြန်မှ ကြည့်မယ်', tool('user_stops_work', { task: 'Shop' }))
  expect(told).toContain('Yes, the user wants the work in "Shop" to rest for now')
  await has('Shop', 'paused')
  expect((await eventsOf(id)).at(-1)?.event).toMatchObject({ type: 'turn.paused', by: 'user' })

  // General words do not mean it, which the check is told, and the bot hears what it can do when it has to go on.
  const go = (more: object = {}) => tool('message_task', { task: 'Shop', message: 'Go on.', ...more })
  plan.checks.push(says('no', 'They speak of everything.'))
  const refused = await write(world, 'အကုန် ဆက်လုပ်ကြ', go())
  expect(refused).toContain('The user paused the work in "Shop" at')
  expect(refused).toContain('call message_task once more with why in has_to_go_on')
  expect(checks().at(-1)?.text).toContain('General words, like "go on with everything"')
  // Nor may the bot resume it with a tool of its own, or do the same in another task.
  expect(await tell('How is it?', go({ has_to_go_on: 'The shop is down for everybody.' }))).toContain(
    'Vecdo asks the user once whether it goes on, with your reason',
  )
  expect((await chatOf(world, id)).goOn?.why).toBe(
    'Vecdo Bot says that it has to go on: “The shop is down for everybody.”',
  )
  expect(await tell('And now?', go({ has_to_go_on: 'It is really down.' }))).toContain('Do not ask them again')
  await settled()
  expect(await has('Shop', 'paused')).toMatchObject({ state: { is: 'needs', waitsFor: 'answer' } })

  // Words that name it let the bot write there, and it goes on. That they asked for more than an answer is looked at once
  // its agent is done, so after that it is a task like any other.
  const names = agreed('Shop ကို ဆက်လုပ်ခိုင်း')
  plan.checks.push(names, names)
  expect(await write(world, 'အိုကေ၊ Shop ကို ဆက်လုပ်ခိုင်းလိုက်', go())).toContain('"Shop" works on it now')
  const goesOn = await has('Shop', 'finished')
  expect(goesOn.lastTurn?.text).toBe('Go on.')
  for (const kept of ['goOn', 'enough']) expect(goesOn).not.toHaveProperty(kept)
  await client().request('chat.enough', { id, on: true })
  expect(await chatOf(world, id)).toMatchObject({ enough: { at: expect.any(Number) } })
})
