import { randomUUID } from 'node:crypto'
import { expect, test, vi } from 'vitest'
import { phoneEvents } from '../src/phone-view.ts'
import { OWNER_WRITES } from '../src/vecdo-bot-words.ts'
import { answerOf, botWithPhone, ends, kindsOf, looksAndAnswers, sees } from './phone-setup.ts'
import { PATIENTLY, settled } from './vecdo-bot-setup.ts'

// The chat of Vecdo Bot on a phone of its owner (`phones.ts`): what they write there, and what they are told of it, also
// after the line was lost.

test('the owner writes to Vecdo Bot on their phone, and sees there what it does and answers', async () => {
  const { comes, plan, chat, botInputs, get } = await botWithPhone()
  const line = await comes()
  expect(line.of('chat')).toEqual([{ type: 'chat', chatId: chat.id, after: 0 }])
  expect(line.view()).toEqual({
    bot: { on: true, working: false, stopped: null, stuck: false, readSeq: expect.any(Number) },
    ...{ cards: [], tasks: [], more: { cards: 0, tasks: 0 } },
  })

  plan.owner = [looksAndAnswers]
  const id = randomUUID()
  await line.ask('phone.say', { id, text: ' How is it going? ' })
  await ends(line, 1)
  const news = line.news()
  expect(news[0]).toMatchObject({
    ...{ turnId: id, seq: expect.any(Number), at: expect.any(Number) },
    event: { type: 'said', id, text: 'How is it going?', files: 0, phone: 'Pixel' },
  })
  expect(kindsOf(news)).toEqual(['said', 'step', 'stepped', 'text', 'text', 'ended'])
  expect(news[1]?.event).toEqual({ type: 'step', id: 'one', tool: 'read_task' })
  expect(answerOf(line)).toBe('All is well.')
  expect(news.at(-1)?.event).toEqual({ type: 'ended', how: 'finished', why: null })
  // Each number is larger than the one before, though not every event is told.
  expect(news.map(({ seq }) => seq)).toEqual([...news.map(({ seq }) => seq)].sort((a, b) => a - b))

  // The computer says where it was written, and the bot knows that its owner looks at a small screen.
  await vi.waitFor(() => expect(chat.events.find(({ turnId }) => turnId === id)?.event).toBeDefined(), PATIENTLY)
  expect(chat.events.find(({ turnId }) => turnId === id)?.event).toMatchObject({
    ...{ type: 'turn.started', text: 'How is it going?', fromPhone: 'Pixel' },
  })
  const given = botInputs().at(-1)?.text ?? ''
  expect(given.endsWith(`${OWNER_WRITES}How is it going?`)).toBe(true)
  expect(given).toContain('They write on their phone.')

  // Sent once more, like after a lost connection: it was written already.
  await line.ask('phone.say', { id, text: 'How is it going?' })
  await settled()
  expect(kindsOf(line.news()).filter((kind) => kind === 'said')).toHaveLength(1)
  expect(botInputs()).toHaveLength(1)
  expect((await get()).chatId).toBe(chat.id)
})

test('what the owner writes while the bot works is taken in, and what they write on the computer has no phone', async () => {
  const { comes, plan, tell } = await botWithPhone()
  const line = await comes()
  let release = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  plan.owner = [
    async function* () {
      yield { type: 'tool.started', id: 'one', kind: 'command', title: 'pnpm run something' }
      await released
      yield { type: 'tool.finished', id: 'one', ok: false }
      yield { type: 'turn.finished' }
    },
    'I have read it.',
  ]
  const first = randomUUID()
  await line.ask('phone.say', { id: first, text: 'Work for a while' })
  await sees(line, { bot: { working: true } })
  const second = randomUUID()
  await line.ask('phone.say', { id: second, text: 'And this too' })
  release()
  await ends(line, 1)
  const said = line.news().filter(({ event }) => event.type === 'said')
  expect(said.map(({ turnId }) => turnId)).toEqual([first, first])
  expect(said[1]?.event).toMatchObject({ id: second, text: 'And this too', phone: 'Pixel' })
  expect(line.news().some(({ event }) => event.type === 'read' && event.id === second)).toBe(true)
  await sees(line, { bot: { working: false } })
  // What it ran is not told: a phone sees only that there was a step, and whether that worked.
  const steps = line.news().flatMap(({ event }) => (event.type === 'step' || event.type === 'stepped' ? [event] : []))
  expect(steps).toEqual([
    { type: 'step', id: 'one', tool: 'other' },
    { type: 'stepped', id: 'one', ok: false },
  ])
  expect(line.frames.join('\n')).not.toContain('pnpm run something')

  await tell('From my desk', 'Fine.')
  await ends(line, 2)
  const desk = line.news().find(({ event }) => event.type === 'said' && event.text === 'From my desk')
  expect(desk?.event).toMatchObject({ phone: null })
})

test('a phone that looks before the bot was ever turned on gets its chat once it is there', async () => {
  const { comes, turnOn, plan, client, idOf, get } = await botWithPhone({ on: false })
  const line = await comes()
  expect(line.of('chat')).toEqual([{ type: 'chat', chatId: null, after: 0 }])
  expect(line.view()).toMatchObject({ bot: { on: false } })
  await client().request('settings.set', { vecdoBot: { logins: [idOf('Saya')] } })
  await turnOn()
  const { chatId } = await get()
  await vi.waitFor(() => expect(line.of('chat').at(-1)).toMatchObject({ chatId }), PATIENTLY)
  plan.owner = ['Good morning.']
  await line.ask('phone.say', { id: randomUUID(), text: 'Good morning' })
  await vi.waitFor(() => expect(answerOf(line)).toBe('Good morning.'), PATIENTLY)
})

test('after a break a phone gets what it missed, and nothing twice', async () => {
  const { comes, tell, chat } = await botWithPhone()
  const line = await comes()
  await tell('One', 'First answer.')
  await ends(line, 1)
  const last = line.news().at(-1)?.seq ?? 0
  line.socket.terminate()
  await line.closed
  await tell('Two', 'Second answer.')

  const back = await comes({ chatId: chat.id, afterSeq: last })
  expect(back.of('chat')).toEqual([{ type: 'chat', chatId: chat.id, after: last }])
  expect(back.news().every(({ seq }) => seq > last)).toBe(true)
  // The answer to `phone.watch` comes after all that was there, and the words of an answer in one piece.
  expect(kindsOf(back.news())).toEqual(['said', 'text', 'ended'])
  expect(answerOf(back)).toBe('Second answer.')
  // Then what happens now.
  await tell('Three', 'Third answer.')
  await ends(back, 2)
  expect(answerOf(back)).toBe('Second answer.Third answer.')

  // Another chat, or one from a time to come, like after an older copy of the database was put back: from the beginning.
  for (const wrong of [
    { chatId: randomUUID(), afterSeq: last },
    { chatId: chat.id, afterSeq: 1_000_000 },
    { chatId: null, afterSeq: last },
  ]) {
    const anew = await comes(wrong)
    expect(anew.of('chat')).toEqual([{ type: 'chat', chatId: chat.id, after: 0 }])
    expect(answerOf(anew)).toBe('First answer.Second answer.Third answer.')
  }
  // Asked again while it is still told a long answer, it hears everything once after the last beginning.
  await tell('Four', async function* () {
    for (let i = 0; i < 1_600; i++) yield { type: 'text.delta', text: '.' }
    yield { type: 'turn.finished' }
  })
  const twice = await comes()
  await Promise.all([1, 2, 3].map(() => twice.ask('phone.watch', { chatId: null, afterSeq: 0 })))
  const seqs = twice.news().map(({ seq }) => seq)
  expect(seqs).toEqual([...new Set(seqs)].sort((a, b) => a - b))
  expect(answerOf(twice)).toBe(`First answer.Second answer.Third answer.${'.'.repeat(1_600)}`)
})

test('a long chat begins with its newest turns, and a phone that was away for long begins there too', async () => {
  const { comes, tell, chat } = await botWithPhone()
  await tell('Turn 1', 'Answer 1.')
  const old = chat.events.at(-1)?.seq ?? 0
  for (let turn = 2; turn <= 23; turn++) await tell(`Turn ${turn}`, `Answer ${turn}.`)
  for (const from of [{}, { chatId: chat.id, afterSeq: old - 2 }]) {
    const line = await comes(from)
    const said = line.news().flatMap(({ event }) => (event.type === 'said' ? [event.text] : []))
    expect(said).toHaveLength(20)
    expect([said[0], said.at(-1)]).toEqual(['Turn 4', 'Turn 23'])
    expect(line.of('chat')[0]?.after).toBe((line.news()[0]?.seq ?? 0) - 1)
  }
})

test('what the owner read on the phone is read on the computer too, and never more than there is', async () => {
  const { comes, tell, chat, client } = await botWithPhone()
  await tell('Hello', 'Hi.')
  const line = await comes()
  const lastSeq = async () => {
    const now = (await client().request('chat.list', {})).find(({ id }) => id === chat.id)
    return { last: now?.lastSeq ?? 0, read: now?.readSeq ?? 0 }
  }
  const { last } = await lastSeq()
  const told = line.news().at(-1)?.seq ?? 0
  await line.ask('phone.read', { seq: told })
  expect(await lastSeq()).toEqual({ last, read: last })
  await sees(line, { bot: { readSeq: last } })
  await line.ask('phone.read', { seq: 1 })
  await line.ask('phone.read', { seq: 10_000_000 })
  expect(await lastSeq()).toEqual({ last, read: last })
})

test('the words of one answer come together, those of two do not', () => {
  const [one, two] = [randomUUID(), randomUUID()]
  const event = (seq: number, turnId: string, given: object) =>
    ({ chatId: one, seq, turnId, at: seq, event: given }) as never
  const told = phoneEvents([
    event(1, one, { type: 'text.delta', text: 'A ' }),
    event(2, one, { type: 'cost', usd: 1 }),
    event(3, one, { type: 'text.delta', text: 'b' }),
    event(4, two, { type: 'text.delta', text: 'C' }),
    event(5, two, { type: 'tool.started', id: 'x', kind: 'command', title: 'rm -rf /' }),
    event(6, two, { type: 'text.delta', text: 'd' }),
  ])
  expect(told.map(({ seq, event: news }) => [seq, news])).toEqual([
    [3, { type: 'text', text: 'A b' }],
    [4, { type: 'text', text: 'C' }],
    [5, { type: 'step', id: 'x', tool: 'other' }],
    [6, { type: 'text', text: 'd' }],
  ])
})
