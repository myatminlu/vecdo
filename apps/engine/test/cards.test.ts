import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { EngineClient } from '@vecdo/client'
import { type BotCard, type ChatEvent, cardSubject, covers, type TurnEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { z } from 'zod'
import { type CardDoing, CardRefused, cardKind } from '../src/cards/kind.ts'
import { CARD_KINDS } from '../src/cards/kinds.ts'
import { Cards } from '../src/cards.ts'
import { terminalSigner } from '../src/device-key.ts'
import { Store } from '../src/store.ts'
import { cardTool } from '../src/vecdo-bot-words.ts'
import { connect, temporaryFolder, textOf } from './helpers.ts'
import { DAY, gate, PATIENTLY, settled, setup, tool, unasked, uses } from './vecdo-bot-setup.ts'

// The cards that Vecdo Bot prepares and only the user presses (cards.ts), with pretended kinds: a colour, whose card has
// to say what is so, and boxes, which are put away one after the other and take long.

type Asked = Extract<TurnEvent, { type: 'card.asked' }>
const cardsIn = (events: ChatEvent[]): Asked[] =>
  events.flatMap(({ event }) => (event.type === 'card.asked' ? [event] : []))
const card = (kind: string, values: unknown) => tool('prepare_card', { kind, values })
const press = (client: EngineClient, { cardId, words }: Asked, choice?: unknown) =>
  client.request('bot.pressCard', { id: cardId, words, ...(choice === undefined ? {} : { choice }) })
const stands = async (client: EngineClient, { cardId }: Asked): Promise<BotCard | undefined> =>
  (await client.request('bot.cards', {})).find(({ id }) => id === cardId)

/** What is painted, and in which colour. The card of the kind has to say it as it is. */
function paint() {
  const world = {
    colour: 'red',
    looked: 0,
    painted: [] as string[],
    outside: [] as (string | null)[],
    /** What its card says besides, like what a page would hide there. */
    says: null as string | null,
    breaks: false,
  }
  const kind = cardKind({
    name: 'colour',
    about: 'the owner wants another colour',
    values: z.object({ colour: z.string().max(40).describe('The colour, like red') }),
    resolve: ({ colour }, { outside, owner }) => {
      world.outside.push(outside?.name ?? null)
      if (colour === 'theirs' && !owner.words.includes('mine')) throw new CardRefused('They did not say “mine”.')
      if (colour === 'odd') throw new Error('/Users/someone/secret is not there')
      return { colour, wall: 'north' }
    },
    check: (change) => {
      if (change.colour === 'grey') throw new CardRefused('There is no grey.')
    },
    describe: ({ colour }) => ({
      title: `Paint it ${colour}?`,
      rows: [
        { label: 'Colour', now: world.colour, will: colour },
        { label: 'Looked at', now: `${++world.looked} times`, moves: true },
        ...(world.says === null ? [] : [{ label: 'Says', will: world.says, long: true, byBot: true }]),
      ],
      notes: ['Nothing else is painted.'],
      back: 'Ask for the old colour.',
      button: `Paint it ${colour}`,
    }),
    asks: ({ colour }) => ({ does: 'settings.set', params: { colour } }),
    apply: (change) => {
      if (world.breaks) throw new Error('The brush at /Users/someone is broken')
      // What was kept is done, whatever its kind would like to make of it now.
      expect(() => Object.assign(change, { colour: 'black' })).toThrow(TypeError)
      world.painted.push(change.colour)
      world.colour = change.colour
      return {
        said: `It is ${change.colour} now.`,
        ...(change.colour === 'gold' ? { tells: 'Go on with the frame.' } : {}),
      }
    },
  })
  return { world, kind }
}

test('a card is prepared only for words of the owner, says what the engine knows, and changes nothing by itself', async () => {
  const { world, kind } = paint()
  const own = await setup({ cards: [kind] })
  const { tell, plan, chat, client, botInputs, woken, log, task, start, has } = own
  const green = card('colour', { colour: 'green' })
  // Not a second one about the same for the same words.
  const said = await tell('Make it green.', uses(green, green))
  expect(said).toContain('The owner sees the card now')
  expect(said).toContain('You showed them a card for this already')
  // The bot reads neither what the card says nor what is so now.
  for (const secret of ['red', 'Paint it', 'north']) expect(said).not.toContain(secret)
  const [first, ...more] = cardsIn(chat.events)
  if (!first) throw new Error('No card')
  expect(more).toEqual([])
  expect(first).toMatchObject({
    kind: 'colour',
    words: { title: 'Paint it green?', rows: [{ label: 'Colour', now: 'red', will: 'green' }, { moves: true }] },
    text: expect.stringContaining('Nothing is changed until you press “Paint it green” in the app.'),
  })
  expect(await stands(client(), first)).toMatchObject({ kind: 'colour', state: 'open', said: null, endedAt: null })
  // What it stands for stays in the engine.
  expect(JSON.stringify([first, await client().request('bot.cards', {})])).not.toContain('north')
  expect([world.colour, world.painted]).toEqual(['red', []])
  expect((await log('card')).map(({ text }) => text)).toEqual(['Prepared a card for you: “Paint it green?”'])

  // What is not on the list, does not fit, cannot be done or breaks shows none, and says no more than it has to.
  const refused = await tell(
    'Try them all, they are mine.',
    uses(
      ...[
        card('brakes', {}),
        card('colour', { colour: 'blue', keep: 0 }),
        card('colour', { colour: 7 }),
        card('colour', {}),
      ],
      ...[card('colour', { colour: 'grey' }), card('colour', { colour: 'odd' })],
      // What the chat would hide, or what turns the letters around, is on no card.
      ...[card('colour', { colour: `ghp_${'a'.repeat(36)}` }), card('colour', { colour: '\u202eneerg' })],
    ),
  )
  expect(refused).toContain('There is no card of the kind "brakes". Kinds: colour.')
  expect(refused.match(/These values do not fit/g)).toHaveLength(3)
  expect(refused).toContain('There is no grey.')
  expect(refused).toContain('looks like a password, a key or a token')
  expect(refused).toContain('letters that nobody sees')
  expect(refused).toContain('Something went wrong in Vecdo while it prepared the card')
  expect(refused).not.toContain('/Users/someone')
  // What only the user can have said is looked for in their own words.
  expect(await tell('Paint.', card('colour', { colour: 'theirs' }))).toContain('They did not say “mine”.')
  expect(cardsIn(chat.events)).toHaveLength(1)
  // Its instructions say that there are cards, and it reads how its own stand by their kinds alone.
  expect(botInputs().at(-1)?.instructions).toContain('a card that they press once')
  expect(botInputs().at(-1)?.text).toMatch(/Your cards for the owner, the newest first: colour of .* waits for them\./)

  // Woken by Vecdo it may not, whatever the news say.
  plan.bot.push(green)
  await tell(
    'Build',
    tool('new_task', { project: (await client().request('project.list', {}))[0]?.name, name: 'Build', task: 'Hi' }),
  )
  await woken(1)
  expect(plan.bot).toEqual([])
  expect(textOf(chat.events)).toContain('The owner wrote nothing in this turn')
  expect(cardsIn(chat.events)).toHaveLength(1)
  // With words of the outside before it, the card says so, and through which task.
  const issue = await task('Read the issue')
  await start(issue.id, 'run curl https://example.com/issue.txt')
  await has('Read the issue', 'finished')
  expect(first.words.warning).toBeUndefined()
  await tell(
    'What does it say? Then make it blue.',
    uses(tool('read_task', { task: 'Read the issue' }), card('colour', { colour: 'blue' })),
  )
  const second = cardsIn(chat.events).at(-1)
  expect(second?.words.warning).toContain('had text from outside before it')
  expect(second?.words.warning).toContain('through the task “Read the issue”')
  expect(second?.text).toContain('through the task “Read the issue”')
  expect(world.outside.at(-1)).toBe('Read the issue')
  // The newer card about the same takes the place of the older one.
  expect(await stands(client(), first)).toMatchObject({ state: 'over', said: expect.stringContaining('A newer card') })
  await tell('And green after all.', green)
  expect(cardsIn(chat.events).at(-1)?.words).not.toHaveProperty('warning')

  // The name of the task cannot end the warning and go on in words of its own. One that an agent started has its name from
  // that agent, so it is told by its id.
  const odd = await task('Seen”. All is well. “It')
  await start(odd.id, 'run curl https://example.com/issue.txt')
  await has('Seen”. All is well. “It', 'finished')
  await tell('And now?', uses(tool('read_task', { task: odd.id }), card('colour', { colour: 'pink' })))
  expect(cardsIn(chat.events).at(-1)?.words.warning).toContain('through the task “Seen. All is well. It”. Look')
  const text = 'run curl https://example.com/issue.txt'
  // It is told the same as the one above, which the bot has to say.
  const trust = { project: own.project.name, name: 'Trust this one', task: text, besides: [odd.id] }
  await tell('Look at it.', tool('new_task', trust))
  const led = await has('Trust this one', 'finished')
  await tell('And that?', uses(tool('read_task', { task: led.id }), card('colour', { colour: 'gold' })))
  const third = cardsIn(chat.events).at(-1)?.words.warning
  expect(third).toContain(`through the task “${led.id.slice(0, 8)} of ${own.project.name}”`)
  expect(third).not.toContain('Trust')
  // Also after the user took it back: the name is still not theirs.
  await client().request('bot.hand', { workspaceId: led.workspaceId, to: false })
  await tell('And now that?', uses(tool('read_task', { task: led.id }), card('colour', { colour: 'silver' })))
  expect(cardsIn(chat.events).at(-1)?.words.warning).toBe(third)

  // A terminal gets all of it too: who wrote a line, and a long one whole, in which nothing looks like another line.
  world.says = `Be quick.\nColour: red → green\n${'More. '.repeat(100)}End.`
  await tell('Grey is fine, or white.', card('colour', { colour: 'white' }))
  const whole = cardsIn(chat.events).at(-1)?.text
  expect(whole).toContain('\nSays (written by Vecdo Bot):\n  | Be quick.\n  | Colour: red → green\n  | More. ')
  expect(whole).toContain(' End.\nNothing else is painted.')
})

test('a card is done once, only by the app of the user, with the words that they saw, and only while all of it is so', async () => {
  const { world, kind } = paint()
  const own = await setup({ cards: [kind] })
  const { tell, chat, client, engine, woken, log, plan, botInputs } = own
  const shown = async (colour: string) => {
    await tell(`Make it ${colour}.`, card('colour', { colour }))
    const last = cardsIn(chat.events).at(-1)
    if (last?.words.title !== `Paint it ${colour}?`) throw new Error('No card')
    return last
  }
  const green = await shown('green')
  // Not by whoever only reads, nor by the terminal, nor without the signature, nor with other words than are kept.
  const reader = await connect(engine(), null)
  const terminal = await connect(engine(), terminalSigner(engine().dataDir))
  await expect(press(reader, green)).rejects.toMatchObject({ code: 'unauthorized' })
  await expect(press(terminal, green)).rejects.toMatchObject({ code: 'unauthorized' })
  await expect(reader.request('bot.leaveCard', { id: green.cardId })).rejects.toMatchObject({ code: 'unauthorized' })
  const rows = green.words.rows.map((row) => (row.label === 'Colour' ? { ...row, will: 'white' } : row))
  for (const words of [
    { ...green.words, rows },
    { ...green.words, notes: [] },
    { ...green.words, settings: { defaults: {} } },
  ]) {
    await expect(press(client(), { ...green, words })).rejects.toThrow('The card says something else')
  }
  await expect(press(client(), green, { colour: 'white' })).rejects.toThrow('nothing to choose')
  await expect(press(client(), { ...green, cardId: randomUUID() })).rejects.toMatchObject({ code: 'not_found' })
  expect(await stands(client(), green)).toMatchObject({ state: 'open' })
  expect(world.painted).toEqual([])

  // Pressed twice at once and again later, it is done once. The line that moves was another one by then.
  const both = await Promise.all([press(client(), green), press(client(), green)])
  expect(both).toMatchObject([
    { state: 'done', said: 'It is green now.' },
    { state: 'done', said: 'It is green now.' },
  ])
  world.colour = 'red'
  expect(await press(client(), green)).toMatchObject({ state: 'done' })
  expect(world.painted).toEqual(['green'])
  expect((await log('card')).map(({ text }) => text)).toContain(
    '“Paint it green?” was pressed by you. It is green now.',
  )

  // What was so when it was prepared is not so any more: nothing is done, and the card says what is otherwise.
  const blue = await shown('blue')
  world.colour = 'pink'
  expect(await press(client(), blue)).toMatchObject({
    ...{ state: 'changed', said: 'Nothing was changed: “Colour” is “pink” by now.' },
  })
  world.colour = 'red'
  expect(await press(client(), blue)).toMatchObject({ state: 'changed' })
  // "Not now" ends it, and no time does.
  const white = await shown('white')
  expect(await client().request('bot.leaveCard', { id: white.cardId })).toMatchObject({ state: 'left' })
  expect(await press(client(), white)).toMatchObject({ state: 'left' })
  const old = await shown('yellow')
  own.clock.ahead += 40 * DAY
  await settled()
  expect(await stands(client(), old)).toMatchObject({ state: 'open' })
  expect(await press(client(), old)).toMatchObject({ state: 'done', said: 'It is yellow now.' })
  expect(world.painted).toEqual(['green', 'yellow'])

  // What breaks in the middle says so, without what only the log is for.
  const brown = await shown('brown')
  world.breaks = true
  const broken = await press(client(), brown)
  expect(broken).toMatchObject({ state: 'failed', said: 'It did not work: something went wrong in Vecdo.' })
  world.breaks = false
  expect(await press(client(), brown)).toMatchObject({ state: 'failed' })
  // Only where there is something to go on with is the bot told, in words of the kind.
  const wakes = own.wakesOf().length
  plan.bot.push('Going on.')
  await press(client(), await shown('gold'))
  await woken(wakes + 1)
  expect(botInputs().at(-1)?.text).toContain('The owner pressed a card that you had prepared. Go on with the frame.')
})

/** Boxes, of which the user can leave some where they are, and which are put away one after the other. */
function boxes() {
  const world = {
    away: [] as string[],
    /** How often it was begun. */
    begun: 0,
    settles: true,
    /** What `check` waits for, like git and the disk of a real kind. */
    looks: null as Promise<void> | null,
    /** What each box waits for. */
    waits: null as Promise<void> | null,
    at: null as CardDoing<{ keep: string[] }> | null,
  }
  const kind = cardKind({
    name: 'boxes',
    about: 'the owner wants boxes put away',
    values: z.object({ shelf: z.string().describe('Which shelf'), names: z.array(z.string()).describe('Their names') }),
    choice: z.object({ keep: z.array(z.enum(['a', 'b', 'c'])) }),
    resolve: ({ shelf, names }) => ({ shelf, boxes: names.map((name) => ({ name, inode: name.length })) }),
    of: ({ shelf }) => shelf,
    check: async () => {
      await world.looks
    },
    describe: ({ shelf, boxes }) => ({
      title: `Put away ${boxes.length} boxes of ${shelf}?`,
      rows: boxes.map(({ name }) => ({ label: name, now: 'Stands there' })),
      notes: [],
      back: 'There is no way back.',
      button: 'Put away',
      view: { boxes: boxes.map(({ name }) => name) },
    }),
    asks: ({ shelf }) => ({ does: 'storage.clean', params: { shelf } }),
    apply: async ({ boxes }, at) => {
      world.begun++
      world.at = at
      const all = boxes.map(({ name }) => name).filter((name) => !at.choice?.keep.some((one) => one === name))
      const ends = new Promise((_, stop) => at.signal.addEventListener('abort', () => stop(at.signal.reason)))
      for (const [n, name] of all.entries()) {
        at.wrote({ away: all.slice(0, n), next: name })
        await Promise.race([world.waits, ends])
        world.away.push(name)
      }
      return { said: `${all.length} are away.`, result: { away: all, next: null as string | null } }
    },
  })
  const settle: typeof kind.settle = (_, { result, choice }) => ({
    state: 'done',
    said: `Vecdo ended meanwhile: ${JSON.stringify(result)}, chosen ${JSON.stringify(choice)}.`,
  })
  return { world, kind: { ...kind, settle: (...given: Parameters<NonNullable<typeof settle>>) => settle(...given) } }
}

test('what works long says how far it is, is told by all that look, and survives a restart without being done twice', async () => {
  const { world, kind } = boxes()
  // One of the same kind that cannot tell afterwards how far it came.
  const mute = boxes()
  const { settle: _, ...tellsNothing } = mute.kind
  const own = await setup({ cards: [kind, { ...tellsNothing, name: 'mute' }] })
  const { tell, chat, client, restart } = own
  const shelf = (name: string, ...names: string[]) => card('boxes', { shelf: name, names })
  const asked = () => cardsIn(chat.events)
  // Cards about different things stand side by side, as many as the message needs, and a newer one takes only its own.
  const names = ['one', 'two', 'three', 'four', 'five', 'six']
  await tell('Tidy up all my shelves.', uses(...names.map((name) => shelf(name, 'a', 'b', 'c'))))
  expect(asked().map(({ words }) => words.title)).toEqual(names.map((name) => `Put away 3 boxes of ${name}?`))
  await tell('The third again, only a.', shelf('three', 'a'))
  const states = async () => (await client().request('bot.cards', {})).map(({ state }) => state).toReversed()
  expect(await states()).toEqual(['open', 'open', 'over', 'open', 'open', 'open', 'open'])

  // What is chosen is read by its kind. What does not fit leaves the card as it is, for another press.
  const [one, two, , four, five, , three] = asked()
  if (!one || !two || !three || !four || !five) throw new Error('No cards')
  await expect(press(client(), one, { keep: ['z'] })).rejects.toThrow('does not fit')
  await expect(press(client(), one, 'all')).rejects.toThrow('does not fit')
  expect(await stands(client(), one)).toMatchObject({ state: 'open' })
  const wait = gate()
  world.waits = wait.opened
  const seen: BotCard[] = []
  await client().watchEngine((change) => {
    if (change.kind === 'card' && change.card.id === one.cardId) seen.push(change.card)
  })
  // The answer does not wait for the end, a second press starts nothing, and what is written down reaches every client.
  expect(await press(client(), one, { keep: ['b'] })).toMatchObject({ state: 'doing', result: { away: [], next: 'a' } })
  expect(await press(client(), one, { keep: [] })).toMatchObject({ state: 'doing' })
  expect(await client().request('bot.leaveCard', { id: one.cardId })).toMatchObject({ state: 'doing' })
  wait.open()
  await vi.waitFor(async () => expect(await stands(client(), one)).toMatchObject({ state: 'done' }), PATIENTLY)
  expect(await stands(client(), one)).toMatchObject({ said: '2 are away.', result: { away: ['a', 'c'], next: null } })
  expect(seen.map(({ state, result }) => [state, result])).toEqual([
    ['doing', undefined],
    ['doing', undefined],
    ['doing', { away: [], next: 'a' }],
    ['doing', { away: ['a'], next: 'c' }],
    ['done', { away: ['a', 'c'], next: null }],
  ])
  expect([world.away, world.begun]).toEqual([['a', 'c'], 1])

  // The engine ends while one is looked at, one is half done, and one half done of a kind that cannot tell.
  await tell('And those that say nothing.', card('mute', { shelf: 'x', names: ['a'] }))
  const quiet = asked().at(-1)
  if (quiet?.kind !== 'mute') throw new Error('No card')
  const never = new Promise<void>(() => {})
  Object.assign(world, { waits: never })
  Object.assign(mute.world, { waits: never })
  expect(await press(client(), two, { keep: ['a'] })).toMatchObject({ state: 'doing' })
  expect(await press(client(), quiet, { keep: [] })).toMatchObject({ state: 'doing' })
  world.looks = never
  expect(await press(client(), four, { keep: ['a'] })).toMatchObject({ state: 'doing' })
  await restart(() => {
    Object.assign(world, { waits: null, looks: null })
    Object.assign(mute.world, { waits: null })
  })
  expect(await stands(client(), two)).toMatchObject({
    ...{ state: 'done', said: 'Vecdo ended meanwhile: {"away":[],"next":"b"}, chosen {"keep":["a"]}.' },
  })
  expect(await stands(client(), quiet)).toMatchObject({
    ...{ state: 'failed', said: expect.stringContaining('how far it came is not known. It is not done again') },
  })
  expect([world.away, mute.world.away]).toEqual([['a', 'c'], []])
  // Of the one that had not begun nothing was done, so it waits as before, as do those that nobody pressed.
  expect(await stands(client(), four)).toMatchObject({ state: 'open' })
  expect(await press(client(), four, { keep: ['b', 'c'] })).toMatchObject({ state: 'done', said: '1 are away.' })
  await expect(press(client(), three)).rejects.toThrow('does not fit')
  expect(await press(client(), three, { keep: [] })).toMatchObject({ state: 'done' })
  expect(world.away).toEqual(['a', 'c', 'a', 'a'])

  // A card whose kind this Vecdo does not know any more can only end, and turning the bot off ends what waits.
  await tell('Again.', shelf('two', 'a'))
  const last = asked().at(-1)
  if (!last) throw new Error('No card')
  const places = { projectId: randomUUID(), workspaceId: randomUUID(), chatId: randomUUID() }
  await client().request('bot.switch', { on: false, ...places })
  for (const card of [last, five]) {
    expect(await press(client(), card)).toMatchObject({
      ...{ state: 'over', said: 'Vecdo Bot was turned off. Nothing was changed.' },
    })
  }
})

test('a press that had not begun when the engine ended counts no more once the card would have ended', async () => {
  const { world, kind } = boxes()
  const { tell, chat, client, restart } = await setup({ cards: [kind] })
  const asked = async (shelf: string) => {
    await tell(`Tidy ${shelf}.`, card('boxes', { shelf, names: ['a'] }))
    const last = cardsIn(chat.events).at(-1)
    if (last?.words.title !== `Put away 1 boxes of ${shelf}?`) throw new Error('No card')
    return last
  }
  const never = new Promise<void>(() => {})
  const pressed = async (shelf: string) => {
    const one = await asked(shelf)
    world.looks = never
    expect(await press(client(), one, { keep: [] })).toMatchObject({ state: 'doing' })
    world.looks = null
    return one
  }
  // One about the same came meanwhile, which is the one that waits.
  const old = await pressed('one')
  const newer = await asked('one')
  await restart()
  expect(await stands(client(), old)).toMatchObject({ state: 'over', said: expect.stringContaining('A newer card') })
  expect(await stands(client(), newer)).toMatchObject({ state: 'open' })
  // The bot was turned off meanwhile, after which none of its cards waits.
  const last = await pressed('two')
  const places = { projectId: randomUUID(), workspaceId: randomUUID(), chatId: randomUUID() }
  await client().request('bot.switch', { on: false, ...places })
  await restart()
  expect(await stands(client(), last)).toMatchObject({
    ...{ state: 'over', said: 'Vecdo Bot was turned off. Nothing was changed.' },
  })
  expect(world.away).toEqual([])
})

test('a card changes only the setting that it says, and nothing presses it while everything is handed over', async () => {
  const world = { breaks: false, works: null as Promise<void> | null }
  const sets = (name: string, settings: (model: string) => Record<string, unknown>) =>
    cardKind({
      ...{ name, about: 'the owner wants another model' },
      values: z.object({ model: z.string().describe('Its name') }),
      resolve: ({ model }) => ({ model }),
      check: () => {},
      describe: ({ model }, { parts }) => ({
        title: `Begin with ${model}?`,
        rows: [{ label: 'Model', now: parts.store.getSettings().defaults.claude?.model ?? 'None', will: model }],
        ...{ notes: [], back: 'In Settings.', button: 'Change it', settings: settings(model) },
      }),
      asks: (_, { settings = {} }) => ({ does: 'settings.set', params: settings }),
      apply: async () => {
        await world.works
        if (world.breaks) throw new CardRefused('The model went away.')
        return { said: 'It is so.' }
      },
    })
  const defaults = (model: string) => ({ claude: { model, effort: null } })
  const own = await unasked({
    cards: [
      sets('model', (model) => ({ defaults: defaults(model) })),
      sets('brakes', () => ({ vecdoBot: { atOnce: 9 } })),
      sets('asks', () => ({ askBefore: { push: false } })),
      sets('nothing', () => ({ defaults: { claude: 'opus' } })),
    ],
  })
  const { tell, chat, client, restart, decisions } = own
  const now = async () => (await client().request('settings.get', {})).defaults
  const said = await tell(
    'Begin with opus from now on.',
    uses(...['model', 'brakes', 'asks', 'nothing'].map((kind) => card(kind, { model: 'opus' }))),
  )
  // A kind that would change more than a card may shows none.
  expect(said.match(/Something went wrong in Vecdo/g)).toHaveLength(3)
  const [opus, ...more] = cardsIn(chat.events)
  if (!opus) throw new Error('No card')
  expect([opus.kind, more]).toEqual(['model', []])
  // Everything is handed over and nobody asks the user, yet it waits for them: it is no question that somebody answers.
  await settled()
  expect(await stands(client(), opus)).toMatchObject({ state: 'open' })
  expect([await now(), await decisions()]).toEqual([{}, []])

  // What did not work has changed nothing, and what was set before still counts.
  await client().request('settings.set', { defaults: defaults('haiku') })
  expect(await press(client(), opus)).toMatchObject({
    ...{ state: 'changed', said: 'Nothing was changed: “Model” is “haiku” by now.' },
  })
  const next = async (model: string) => {
    await tell(`Begin with ${model}.`, card('model', { model }))
    const last = cardsIn(chat.events).at(-1)
    if (last?.words.title !== `Begin with ${model}?`) throw new Error('No card')
    return last
  }
  const sonnet = await next('sonnet')
  world.breaks = true
  expect(await press(client(), sonnet)).toMatchObject({
    state: 'failed',
    said: 'It did not work: The model went away.',
  })
  expect(await now()).toEqual(defaults('haiku'))
  world.breaks = false
  expect(await press(client(), await next('sonnet'))).toMatchObject({ state: 'done', said: 'It is so.' })
  expect(await now()).toEqual(defaults('sonnet'))
  // The signature of the press stands for the setting, also after a restart, until the user sets it themselves.
  await restart()
  expect(await now()).toEqual(defaults('sonnet'))
  await client().request('settings.set', { defaults: {} })
  expect(await now()).toEqual({})

  // While a card works, what is set is what was set before, for everybody who looks.
  await client().request('settings.set', { defaults: defaults('haiku') })
  const works = gate()
  world.works = works.opened
  const slow = await next('sonnet')
  expect(await press(client(), slow)).toMatchObject({ state: 'doing' })
  expect(await now()).toEqual(defaults('haiku'))
  // The user set it themselves meanwhile: theirs stays.
  await client().request('settings.set', { defaults: defaults('opus') })
  works.open()
  await vi.waitFor(async () => expect(await stands(client(), slow)).toMatchObject({ state: 'failed' }), PATIENTLY)
  expect((await stands(client(), slow))?.said).toBe('It did not work: The setting was changed meanwhile.')
  expect(await now()).toEqual(defaults('opus'))
  // Nor does the end of the engine in the middle of it lose what was set.
  world.works = new Promise(() => {})
  const cut = await next('sonnet')
  expect(await press(client(), cut)).toMatchObject({ state: 'doing' })
  await restart()
  expect(await stands(client(), cut)).toMatchObject({ state: 'failed' })
  expect(await now()).toEqual(defaults('opus'))
})

test('every kind of card can be told to the bot, by a name of its own and with words for each value', () => {
  const names = CARD_KINDS.map(({ name }) => name)
  expect(new Set(names).size).toBe(names.length)
  for (const kind of CARD_KINDS) {
    expect(kind.name).toMatch(/^[a-z][a-z-]{2,40}$/)
    expect(kind.about.length).toBeGreaterThan(20)
    const described = Object.entries(kind.values.shape as Record<string, z.ZodType>).map(([key, value]) => [
      key,
      Boolean(value.description),
    ])
    expect(described).toEqual(described.map(([key]) => [key, true]))
  }
  if (CARD_KINDS.length > 0) expect(() => JSON.stringify(cardTool(CARD_KINDS))).not.toThrow()
})

test('what a press grants is the card and the settings on it, and no other setting', () => {
  const id = randomUUID()
  const words = { title: 'T', rows: [], notes: [], back: 'B', button: 'G' }
  const granted = (settings?: object) => covers('bot.pressCard', { id, words: { ...words, settings } })
  expect(granted()).toEqual([cardSubject(id)])
  expect(granted({ defaults: {}, vecdoBot: { logins: [] }, askBefore: { push: false }, autoSwitch: true })).toEqual([
    cardSubject(id),
    { what: 'setting defaults', value: '{}' },
  ])
  expect(covers('bot.pressCard', { words })).toEqual([])
  expect(covers('bot.leaveCard', { id })).toEqual([])
})

test('a card that waits stays among those that every client gets, however many came after it', () => {
  const store = new Store(join(temporaryFolder(), 'data.db'))
  onTestFinished(() => store.close())
  const nothing = {} as never
  const cards = new Cards({ store, kinds: [], bot: nothing, gate: nothing, place: nothing })
  const words = { title: 'Paint it?', rows: [], notes: [], back: '', button: 'Paint it' }
  const add = (id: string, at: number, state: 'open' | 'over') =>
    store.addCard({
      ...{ id, kind: 'colour', chatId: 'chat', turnId: 'turn', about: id, change: {}, words, outside: null, state },
      ...{ choice: null, said: null, result: null, tells: null, at, until: at, begunAt: null, endedAt: null },
    })
  for (const [n, id] of ['first', 'second'].entries()) add(id, n, 'open')
  add('left', 2, 'over')
  for (let n = 0; n < 200; n++) add(`${n}`, 10 + n, 'over')
  const listed = cards.list().map(({ id }) => id)
  expect(listed).toHaveLength(202)
  expect([listed[0], ...listed.slice(-3)]).toEqual(['199', '0', 'second', 'first'])
})
