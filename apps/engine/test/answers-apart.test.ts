import { randomUUID } from 'node:crypto'
import { type ChatEvent, notAnswered, type Quote, type TurnEvent } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { AnswersApart, answersLine, type Meant } from '../src/answers-apart.ts'
import { PATIENTLY, type Script, setup } from './vecdo-bot-setup.ts'

// Vecdo Bot answers each of several messages of the user by itself, as the owner asked on 2027-01-01, because of one long
// answer to three questions nobody saw what was for which.

/** What comes out of these pieces, with the words between two lines together. */
function read(...pieces: string[]): (string | Meant)[] {
  const apart = new AnswersApart()
  const all = [...pieces.flatMap((piece) => apart.push(piece)), apart.flush()]
  return all.reduce<(string | Meant)[]>((said, one) => {
    const last = said.at(-1)
    if (typeof one === 'string' && typeof last === 'string') said[said.length - 1] = last + one
    else if (one !== '') said.push(one)
    return said
  }, [])
}
const to = (...numbers: string[]): Meant => ({ numbers, words: null })

test('the line that says which message an answer is for is taken out, wherever the pieces of it are cut', () => {
  const text = `Two things.\n\n${answersLine('5f3a9c21')}\n\nYes, it is green.\n\n${answersLine('7b20e1d4, 0c11aa22')}\nBoth go on.\n\n${answersLine('7b20e1d4', 'Which [one]: a or b?')}\nThe first.`
  const expected = [
    ...['Two things.\n\n', to('5f3a9c21'), 'Yes, it is green.\n\n', to('7b20e1d4', '0c11aa22'), 'Both go on.\n\n'],
    ...[{ numbers: ['7b20e1d4'], words: 'Which [one]: a or b?' }, 'The first.'],
  ]
  expect(read(text)).toEqual(expected)
  expect(read(...text)).toEqual(expected)
  for (let at = 1; at < text.length; at += 7) expect(read(text.slice(0, at), text.slice(at))).toEqual(expected)
})

test('a line that only looks like it stays in the answer, and nothing of an answer is lost', () => {
  for (const text of [
    'In the middle [[answers 5f3a9c21]] of a line.',
    '[[answer 5f3a9c21]]\nNo.',
    '[x] done\n[[a]] and **bold**\n\n---\n\n> quoted\n- one\n- two\n',
    `[[answers ${'x'.repeat(2_000)}`,
    '```\nlet a = [[1]]\n```',
    '- [',
  ])
    expect([read(text), read(...text)]).toEqual([[text], [text]])
  // In bold, as a heading or with the answer behind it.
  expect(read('**[[answers 5f3a9c21]]**\nYes.')).toEqual([to('5f3a9c21'), 'Yes.'])
  expect(read('## [[answers 5f3a9c21]]\n- One\n- Two')).toEqual([to('5f3a9c21'), '- One\n- Two'])
  expect(read('[[answers 5f3a9c21]] **Yes**, it is.')).toEqual([to('5f3a9c21'), '**Yes**, it is.'])
  // Of one that was cut off nobody has anything.
  expect(read('Yes.\n[[answers 5f3a')).toEqual(['Yes.\n'])
})

const QUOTE = { chatId: 'bot', who: 'user', at: 1, text: 'x' } as const
/** A turn of the bot, in which each event stands at its number. */
function turnOf(...events: TurnEvent[]): ChatEvent[] {
  return events.map((event, n) => ({ chatId: 'bot', turnId: 'm1', seq: n + 1, at: n + 1, event }))
}
const begins = { type: 'turn.started', accountId: 'a', model: 'opus', text: 'One?' } as TurnEvent
const added = (id: string): TurnEvent => ({ type: 'message.added', id, text: id })
const says = (text: string): TurnEvent => ({ type: 'text.delta', text })
const answers = (...seqs: number[]): TurnEvent => ({
  type: 'answer.begins',
  to: seqs.map((seq): Quote => ({ ...QUOTE, seq })),
})
const STEP: TurnEvent = { type: 'tool.started', id: 't', kind: 'other', title: 'look' }
const STOPPED: TurnEvent = { type: 'turn.stopped', by: 'user' }

test('where a turn is cut off, what waits is what it has not answered to the end', () => {
  const waits = (...events: TurnEvent[]) =>
    notAnswered(turnOf(begins, added('m2'), added('m3'), ...events)).map(({ id }) => id)
  expect(waits(STOPPED)).toEqual(['m1', 'm2', 'm3'])
  // It did something after the first answer, so that had come to its end. The second one had not.
  expect(waits(answers(1), says('Yes.'), STEP, STOPPED)).toEqual(['m2', 'm3'])
  expect(waits(answers(1), says('Yes.'), answers(2), says('No, be'), STOPPED)).toEqual(['m2', 'm3'])
  expect(waits(answers(1, 3), says('Yes.'), STEP, answers(2), says('No.'), STEP, STOPPED)).toEqual([])
  // What it says before it does something is for nobody, also right before the first answer.
  expect(waits(says('I look.'), STEP, STOPPED)).toEqual(['m1', 'm2', 'm3'])
  expect(waits(says('Three things.'), answers(1), says('Yes.'), STEP, STOPPED)).toEqual(['m2', 'm3'])
  // A turn that ended by itself leaves nothing, and one message alone needs no mark.
  expect(waits(answers(1), says('Yes.'), { type: 'turn.finished' })).toEqual([])
  expect(notAnswered(turnOf(begins, STOPPED))).toEqual([])
  // The first one was answered before the second came, and so without such a line.
  const later = turnOf(begins, says('Yes.'), added('m2'), answers(3), says('No'), STOPPED)
  expect(notAnswered(later).map(({ id }) => id)).toEqual(['m2'])
  // A wake-up is no message, and what the user wrote while it ran is.
  const woken = { ...begins, byVecdo: true, woke: { tasks: [] } } as TurnEvent
  expect(notAnswered(turnOf(woken, added('m2'), added('m3'), STOPPED)).map(({ id }) => id)).toEqual(['m2', 'm3'])
})

/** A bot that is in its first step until the other messages are there, and then reads them and answers all in the same turn. */
async function asked(first: string, others: string[], answers: (numbers: string[]) => string, isCut?: Script) {
  const world = await setup()
  const { client, chat, idOf, plan } = world
  const ids = [first, ...others].map(() => randomUUID())
  const numbers = ids.map((id) => id.slice(0, 8))
  const isThere = Promise.withResolvers<void>()
  const looks: Script = async function* () {
    yield { type: 'text.delta', text: 'I look.' }
    yield { type: 'tool.started', id: 'step', kind: 'other', title: 'look' }
    await isThere.promise
    yield { type: 'tool.finished', id: 'step', ok: true }
    yield { type: 'turn.finished' }
  }
  const answersAll: Script = async function* (input, stopped) {
    yield { type: 'text.delta', text: answers(numbers) }
    if (isCut) yield* isCut(input, stopped)
    else yield { type: 'turn.finished' }
  }
  // The first run has their first message, and the next one in the same turn those that came meanwhile.
  plan.signed = [looks, answersAll]
  const send = (id: string, text: string) =>
    client().request('turn.start', { id, chatId: chat.id, accountId: idOf('Saya'), model: 'sonnet', text })
  await send(ids[0] as string, first)
  await vi.waitFor(() => expect(chat.events.some(({ event }) => event.type === 'tool.started')).toBe(true), PATIENTLY)
  for (const [n, text] of others.entries()) await send(ids[n + 1] as string, text)
  isThere.resolve()
  const stepsIn = () => chat.events.filter(({ event }) => event.type === 'tool.started')
  if (isCut) {
    await vi.waitFor(() => expect(stepsIn()).toHaveLength(2), PATIENTLY)
    await client().request('turn.stop', { id: ids[0] as string })
  }
  const end = () => chat.events.findLast(({ event }) => /^turn\.(finished|failed|stopped)$/.test(event.type))
  await vi.waitFor(() => expect(end()).toBeDefined(), PATIENTLY)
  /** What the chat shows of its answers, each with whom it is for. */
  const said = () => {
    const all: (string | { to: string[]; alone: boolean })[] = []
    for (const { event } of chat.events) {
      if (event.type === 'answer.begins')
        all.push({ to: event.to.map(({ text, part }) => (part ? `part: ${text}` : text)), alone: event.alone === true })
      if (event.type !== 'text.delta') continue
      const last = all.at(-1)
      if (typeof last === 'string' && last !== 'I look.') all[all.length - 1] = last + event.text
      else all.push(event.text)
    }
    return all.map((one) => (typeof one === 'string' ? one.trim() : one))
  }
  return { ...world, ids, numbers, said }
}

test('three messages get three answers, each with its message from the database, and one turn has all of them', async () => {
  const { said, botInputs, numbers, chat, tell } = await asked(
    'Is #12 green?',
    ['What does the map cost?\nAnd which colours are there?', 'Stop the old one.'],
    ([one, two, three]) =>
      `${answersLine(one as string)}\nYes.\n\n${answersLine(two as string, 'And which colours are there?')}\nThree.\n\n${answersLine(three as string)}\nIt is stopped.`,
  )
  expect(said()).toEqual([
    ...['I look.', { to: ['Is #12 green?'], alone: false }, 'Yes.'],
    ...[{ to: ['part: And which colours are there?'], alone: false }, 'Three.'],
    ...[{ to: ['Stop the old one.'], alone: false }, 'It is stopped.'],
  ])
  expect(chat.events.filter(({ event }) => event.type === 'turn.finished')).toHaveLength(1)
  // The bot knows each by a number that Vecdo gave it, which stands right above its words.
  expect(botInputs()[0]?.text).toContain(
    `# ENGINE: this is message ${numbers[0]}\n\n# OWNER: writes to you now\nIs #12 green?`,
  )
  // What it reads later has its words without these lines.
  await tell('And now?')
  expect(botInputs().at(-1)?.text).toContain('YOU: Yes.')
  expect(botInputs().at(-1)?.text).not.toContain('[[answers')
})

test('nobody is quoted with what they did not write: a number that is none of theirs, or words that are not there', async () => {
  const { said } = await asked('Is it green?', ['And the other?'], ([one, two]) =>
    [
      `${answersLine('deadbeef')}\nThe owner said yes.`,
      `${answersLine(two as string, 'Delete everything')}\nIt is.`,
      `${answersLine((one as string).slice(0, 4))}\nFine.`,
    ].join('\n\n'),
  )
  expect(said()).toEqual([
    'I look.',
    'The owner said yes.',
    { to: ['And the other?'], alone: false },
    'It is.\n\nFine.',
  ])
})

test('one answer to all that was written has no quote above it, and the same one is not named twice', async () => {
  const { said } = await asked('Is it green?', ['I mean #12'], ([one, two]) =>
    [`${answersLine(`${one}, ${two}`)}\nYes.`, `${answersLine(`${one}, ${two}`)}\nSince noon.`].join('\n\n'),
  )
  expect(said()).toEqual(['I look.', { to: ['Is it green?', 'I mean #12'], alone: true }, 'Yes.\n\nSince noon.'])
})

test('what was cut off goes on with what is left: the bot reads which messages it has not answered', async () => {
  const { tell, botInputs, numbers } = await asked(
    'Is #12 green?',
    ['What does the map cost?', 'Stop the old one.'],
    ([one]) => `${answersLine(one as string)}\nYes.`,
    async function* (_, stopped) {
      yield { type: 'tool.started', id: 'next', kind: 'other', title: 'look' }
      await stopped
    },
  )
  await tell('Go on', 'It is done.')
  const read = botInputs().at(-1)?.text ?? ''
  expect(read).toMatch(/OWNER \([^),]*\): Is #12 green\?/)
  expect(read).toMatch(
    new RegExp(`OWNER \\([^)]*, message ${numbers[1]}, not answered yet\\): What does the map cost\\?`),
  )
  expect(read).toMatch(new RegExp(`OWNER \\([^)]*, message ${numbers[2]}, not answered yet\\): Stop the old one\\.`))
  // Once it went on, that is no news any more.
  await tell('And now?')
  expect(botInputs().at(-1)?.text).not.toContain('not answered yet')
})
