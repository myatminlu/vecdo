import type { Chat, ChatEvent, TurnEvent } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { longChat } from '../../engine/test/long-chat.ts'
import {
  lineOf,
  type Now,
  newsSince,
  type Part,
  type Shown,
  sawOf,
  visitOf,
  withLine,
} from '../src/renderer/task/new-part.ts'
import { type Block, blocksAfter, isOwnWords, seqOf, transcript } from '../src/renderer/task/transcript.ts'
import { withWakesFolded } from '../src/renderer/task/wakes.ts'

// Where the new begins in a chat, and how much it is, as the user asked on 2027-01-01. What the window does with it is in
// new-line.test.ts.

/** The events of a chat, said one after the other. Each gives the number of its last event. */
function chatOf() {
  const events: ChatEvent[] = []
  let turn = 0
  const add = (...all: TurnEvent[]): number => {
    for (const event of all)
      events.push({ chatId: 'chat', seq: events.length + 1, turnId: `turn-${turn}`, at: 1_000 + events.length, event })
    return events.length
  }
  const begins = (text: string, more: object = {}) => {
    turn += 1
    return add({ type: 'turn.started', accountId: 'account', model: 'opus', effort: null, text, ...more } as TurnEvent)
  }
  return {
    ...{ events, add, begins },
    asks: (text: string) => begins(text),
    says: (text: string) => add({ type: 'text.delta', text }),
    step: (id: string) =>
      add({ type: 'tool.started', id, kind: 'command', title: 'pnpm test' }, { type: 'tool.finished', id, ok: true }),
    ends: () => add({ type: 'turn.finished' }),
  }
}
type Made = ReturnType<typeof chatOf>

const shownOf = ({ events }: Pick<Made, 'events'>, more: Partial<Shown> = {}): Shown => ({
  ...{ blocks: transcript(events), events, start: 0, running: false },
  ...more,
})
/** The words above which the line of a part stands, and how much is new. */
const line = (shown: Shown, part: Part, unread = false) => {
  const found = lineOf(shown, { part, unread })
  const block = shown.blocks.find(({ key }) => key === found?.key)
  return found && [block && 'text' in block ? block.text : (block?.type ?? null), found.count]
}
const from = (seq: number, to: number | null = null, whole = true): Part => ({ from: seq, to, whole })

test('the line stands above the first answer that they have not read, and each answer counts once', () => {
  const chat = chatOf()
  chat.asks('Build the page')
  chat.says('The page is there.')
  const read = chat.ends()
  chat.begins('Look at the colours', { byBot: true })
  chat.step('a')
  chat.says('I look at them.')
  chat.step('b')
  chat.says('They are fine.')
  chat.ends()
  chat.begins('And the letters', { byBot: true })
  chat.step('c')
  chat.says('So are these.')
  const last = chat.ends()
  // What Vecdo Bot wrote to the agent is new to them too, and is no answer. What an agent says between its steps is one.
  expect(line(shownOf(chat), from(read))).toEqual(['Look at the colours', 2])
  // Once they have read that, it is the first answer, and never a step before it.
  expect(line(shownOf(chat), from(read + 1))).toEqual(['I look at them.', 2])
  expect(line(shownOf(chat), from(last - 1))).toBeNull()
  expect(line(shownOf(chat), from(last))).toBeNull()
  // What comes after the part is none of it.
  expect(line(shownOf(chat), from(read + 1, read + 8))).toEqual(['I look at them.', 1])
})

test('it never stands above words of their own, which they wrote after they had read what was there', () => {
  const chat = chatOf()
  chat.asks('One')
  const read = chat.says('First answer.')
  chat.ends()
  chat.asks('Two, from the terminal')
  chat.step('a')
  chat.says('Second answer.')
  chat.ends()
  expect(line(shownOf(chat), from(0))).toEqual(['Second answer.', 1])
  expect(line(shownOf(chat), from(read))).toEqual(['Second answer.', 1])
  // So it goes as soon as they write, also before the engine has that.
  chat.asks('Three')
  expect(line(shownOf(chat), from(read))).toBeNull()
  const sending = { type: 'user', key: 'sending:x', text: 'Four', about: null, at: 1 } as Block
  const { blocks, ...shown } = shownOf({ events: chat.events.slice(0, -1) })
  expect(line({ ...shown, blocks: [...blocks, sending] }, from(read), true)).toBeNull()
})

test('a chat that the lists call unread has the line in any case: above its last answer, with the card of what that asks', () => {
  const chat = chatOf()
  chat.asks('Which colour?')
  chat.says('I looked at both.')
  chat.step('a')
  const status = JSON.stringify({
    decide: { title: 'Your decision', items: [{ text: 'Blue or green?', options: ['Blue', 'Green'] }] },
  })
  chat.says(`Both are good.\n\n\`\`\`vecdo-status\n${status}\n\`\`\``)
  const last = chat.ends()
  const shown = shownOf(chat)
  expect(shown.blocks.some(({ type }) => type === 'left')).toBe(true)
  // They marked it as unread, which takes back only its last event.
  const found = lineOf(shown, { part: from(last - 1, last), unread: true })
  expect(shown.blocks.find(({ key }) => key === found?.key)).toMatchObject({ type: 'text' })
  expect([found?.count, line(shown, from(last - 1, last), true)?.[0]]).toEqual([
    1,
    expect.stringContaining('Both are good.'),
  ])
  // The same where they had gone before its turn ended, and where it ended without a card.
  const plain = chatOf()
  plain.asks('Go')
  plain.says('Done so.')
  const over = plain.ends()
  expect(line(shownOf(plain), from(over - 1), true)).toEqual(['Done so.', 1])
  expect(line(shownOf(plain), from(over - 1))).toBeNull()
  // Nothing was said at all: above what came, like that it failed.
  const failed = chatOf()
  const began = failed.asks('Go')
  failed.add({ type: 'turn.failed', reason: 'other', message: 'It broke' })
  expect(line(shownOf(failed), from(began), true)).toEqual(['note', 1])
  expect(line(shownOf(failed), from(began))).toEqual(['note', 1])
})

test('an answer that went on after they had gone is new as a whole once it has ended, and not while it is written', () => {
  const chat = chatOf()
  chat.asks('Tell me more')
  chat.says('It begins here')
  const read = chat.says(' and goes on,')
  chat.says(' until here.')
  expect(line(shownOf(chat, { running: true }), from(read))).toBeNull()
  chat.step('a')
  expect(line(shownOf(chat, { running: true }), from(read))).toEqual(['It begins here and goes on, until here.', 1])
  // They saw all of its words: that a step came after them makes nothing new.
  expect(line(shownOf(chat), from(read + 1))).toBeNull()
  chat.says('More of it.')
  expect(line(shownOf(chat), from(read))).toEqual(['It begins here and goes on, until here.', 1])
  expect(line(shownOf(chat), from(read + 1))).toEqual(['More of it.', 1])
})

test('where the new began before the part that is read, the line is further up and there is more than what is read', () => {
  const chat = chatOf()
  for (let n = 1; n <= 6; n++) {
    chat.begins(`Look ${n}`, { byBot: true })
    chat.says(`Answer ${n}.`)
    chat.ends()
  }
  const start = 9
  const read = chat.events.slice(start)
  const shown = { ...shownOf(chat), blocks: blocksAfter(transcript(chat.events), start), events: read, start }
  expect(lineOf(shown, { part: from(4), unread: true })).toEqual({ key: null, count: 3 })
  expect(line(shown, from(9))).toEqual(['Look 4', 3])
  // Words of their own in it say that they had read all before these.
  chat.asks('And now?')
  chat.says('Answer 7.')
  const later = { ...shown, blocks: blocksAfter(transcript(chat.events), start), events: chat.events.slice(start) }
  expect(line(later, from(4))).toEqual(['Answer 7.', 1])
  // Nothing is read yet.
  expect(lineOf({ blocks: [], events: [], start: 0, running: false }, { part: from(4), unread: true })).toBeNull()
})

test('what Undo took away leaves the line above what is left of it, or none', () => {
  const chat = chatOf()
  chat.asks('One')
  const read = chat.ends()
  chat.begins('Two', { byBot: true })
  chat.says('Second.')
  chat.ends()
  chat.begins('Three', { byBot: true })
  chat.says('Third.')
  chat.ends()
  const shown = shownOf(chat)
  const without = (...words: string[]) => ({
    ...shown,
    blocks: shown.blocks.filter((block) => !('text' in block && words.includes(block.text))),
  })
  expect(line(without('Two', 'Second.'), from(read))).toEqual(['Three', 1])
  expect(line(without('Two', 'Second.', 'Three', 'Third.'), from(read))).toBeNull()
})

test('in the chat of Vecdo Bot only what stands there counts: not the times that it was woken for nothing', () => {
  const chat = chatOf()
  const woke = (name: string) => ({
    byVecdo: true,
    woke: {
      ...{ tasks: [{ kind: 'task.finished', workspaceId: `w-${name}`, chatId: name, name, number: null }] },
      ...{ heartbeat: false, away: false, everything: false },
    },
  })
  chat.asks('Lead it')
  chat.says('I do.')
  const read = chat.ends()
  chat.begins('Woken', woke('one'))
  chat.ends()
  chat.begins('Woken', woke('two'))
  const quiet = chat.ends()
  const shownBy = () => {
    const shown = shownOf(chat)
    const folded = withWakesFolded(shown.blocks).shown
    const keys = new Set(folded.map(({ key }) => key))
    return { ...shown, folded, stands: (key: string) => keys.has(key) }
  }
  const before = shownBy()
  expect(before.folded.at(-1)?.type).toBe('quiet')
  expect(lineOf(before, { part: from(read), unread: false })).toBeNull()
  // Its row in the sidebar says that something is there, so the line does too: above the one line that stands for them.
  const found = lineOf(before, { part: from(read), unread: true })
  expect(withLine(before.folded, found?.key ?? null).map(({ type }) => type)).toEqual([
    ...['user', 'text', 'worked', 'new', 'quiet'],
  ])
  chat.begins('Woken', woke('three'))
  chat.says('The third one is done.')
  chat.ends()
  const after = shownBy()
  expect(line(after, from(read))).toEqual(['The third one is done.', 1])
  expect(newsSince(after.blocks, String(quiet), after.stands)).toBe(1)
  expect(newsSince(after.blocks, 'gone', after.stands)).toBe(0)
})

/** A user who comes to a chat with this many events, of which they have read so many. */
function visits(more: Partial<Now['chat']> = {}) {
  let chat: Now['chat'] = { id: 'chat', status: 'finished', lastSeq: 10, readSeq: 10, ...more }
  let now: Omit<Now, 'chat'> = { drawn: 0, seen: true, up: false, line: null, hasNews: () => true, sends: false }
  let visit = visitOf(null, { chat, ...now })
  const look = (change: Partial<Now['chat']> = {}, how: Partial<typeof now> = {}) => {
    chat = { ...chat, ...change } as Chat
    now = { ...now, ...how }
    visit = visitOf(visit, { chat, ...now })
    // Asked again with the same it is the same object: a window that draws by it comes to an end.
    expect(visitOf(visit, { chat, ...now })).toBe(visit)
    return visit
  }
  return { look, get: () => visit }
}

test('they come to an unread chat: what is unread then is new, and what comes while they look is not', () => {
  const { look, get } = visits({ readSeq: 4 })
  expect(get()).toMatchObject({ part: { from: 4, to: 10 }, unread: true, passed: false })
  // The engine hears that it is read, and the line stays.
  expect(look({ readSeq: 10 }).part).toMatchObject({ from: 4, to: 10 })
  expect(look({ lastSeq: 15 }).part).toMatchObject({ from: 4, to: 10 })
  expect(look({ readSeq: 15 }).saw).toBe(15)
  // In another chat they begin anew, and coming back to this one later too.
  expect(look({ id: 'other', lastSeq: 3, readSeq: 3 })).toMatchObject({ chatId: 'other', part: null })
  expect(look({ id: 'chat', lastSeq: 15, readSeq: 15 }).part).toBeNull()
})

test('what comes while another window is in front is new when they come back, also where they had a line before', () => {
  const { look } = visits({ status: 'running' })
  expect(look({ lastSeq: 12, readSeq: 12 }).part).toBeNull()
  expect(look({}, { seen: false }).part).toBeNull()
  expect(look({ lastSeq: 14 }).part).toMatchObject({ from: 12, to: null })
  expect(look({ lastSeq: 18 }).part).toMatchObject({ from: 12, to: null })
  expect(look({}, { seen: true }).part).toMatchObject({ from: 12, to: 18 })
  // They have it in sight, read on, and go again.
  expect(look({ readSeq: 18 }, { line: { of: 12, at: 'shows' } }).passed).toBe(true)
  look({ lastSeq: 20, readSeq: 20 }, { line: { of: 12, at: 'above' } })
  look({}, { seen: false })
  expect(look({ lastSeq: 25 })).toMatchObject({ part: { from: 20, to: null }, passed: false })
  // One that they have not come to yet stays, and has what comes now too.
  expect(look({}, { seen: true }).part).toMatchObject({ from: 20, to: 25 })
  look({ readSeq: 25 }, { line: { of: 20, at: 'above' } })
  look({}, { seen: false })
  expect(look({ lastSeq: 30 }).part).toMatchObject({ from: 20, to: null })
})

test('words that they saw an agent write are not new to them, though the engine has told of none of them', () => {
  const { look, get } = visits({ status: 'running' })
  const before = get()
  // At the end they read them as they come, and nothing is kept of it for each of them.
  expect(look({}, { drawn: 14 })).toBe(before)
  expect([sawOf(before, 14), sawOf(before, 0)]).toEqual([14, 10])
  // Another window is in front: what comes from now on is new, before the engine tells of that.
  const away = look({}, { drawn: 16, seen: false })
  expect([away.part, away.saw, sawOf(away, 20)]).toEqual([null, 16, 16])
  expect(look({}, { drawn: 20 }).part).toMatchObject({ from: 16, to: null })
  expect(look({}, { seen: true }).part).toMatchObject({ from: 16, to: 20 })
  // The same further up in the chat.
  look({}, { drawn: 25, line: { of: 16, at: 'shows' } })
  expect(look({}, { up: true, line: { of: 16, at: 'above' } }).part).toMatchObject({ from: 16, to: 20 })
  expect(look({}, { drawn: 31 })).toMatchObject({ part: { from: 25, to: null }, saw: 25 })
  // Who is back in a moment finds what was written meanwhile, and not what they had seen.
  const back = visits({ status: 'running', lastSeq: 25, readSeq: 25 })
  expect(back.look({ id: 'again' }, { drawn: 31 }).part).toMatchObject({ from: 25, to: 31 })
})

test('a chat that lay under another one hears of all at once when it is there again', () => {
  const { look } = visits()
  look({}, { seen: false })
  // It was not drawn meanwhile, and knows nothing of this until now.
  expect(look({ lastSeq: 16 }, { seen: true }).part).toMatchObject({ from: 10, to: 16 })
  // Only steps came: nothing is new, and a line that is there stays.
  look({ readSeq: 16 }, { line: { of: 10, at: 'shows' } })
  look({}, { seen: false, line: { of: 10, at: 'above' } })
  expect(look({ lastSeq: 19 }, { seen: true, hasNews: ({ from: begins }) => begins < 16 }).part).toMatchObject({
    from: 10,
    to: 16,
  })
})

test('what comes while they read further up is new, and the line never moves while they have it in sight', () => {
  const { look } = visits({ status: 'running' })
  expect(look({}, { up: true }).part).toBeNull()
  expect(look({ lastSeq: 13 })).toMatchObject({ part: { from: 10, to: null }, saw: 10 })
  // They go to it, and read on from there while more comes.
  expect(look({}, { line: { of: 10, at: 'below' } }).passed).toBe(false)
  expect(look({}, { line: { of: 10, at: 'shows' } }).passed).toBe(true)
  expect(look({ lastSeq: 20 }).part).toMatchObject({ from: 10, to: null })
  // At the end they have seen all, and go up again to the same place.
  expect(look({}, { up: false }).part).toMatchObject({ from: 10, to: 20 })
  look({ readSeq: 20 }, { up: true })
  expect(look({ lastSeq: 24 }).part).toMatchObject({ from: 10, to: 20 })
  // Out of sight it goes to what is newer.
  expect(look({ lastSeq: 25 }, { line: { of: 10, at: 'above' } })).toMatchObject({
    part: { from: 20, to: null },
    passed: false,
  })
})

test('they have come to the line once it was in sight, and not by a jump over it', () => {
  const { look } = visits({ readSeq: 2 })
  expect(look({ readSeq: 10 }, { line: { of: 2, at: 'above' } }).passed).toBe(false)
  expect(look({}, { up: true, line: { of: 2, at: 'below' } }).passed).toBe(false)
  // Nor while nobody looks, nor by where the line before this one was.
  expect(look({}, { seen: false, line: { of: 2, at: 'shows' } }).passed).toBe(false)
  expect(look({}, { seen: true, line: { of: 1, at: 'shows' } }).passed).toBe(false)
  expect(look({}, { line: { of: 2, at: 'shows' } }).passed).toBe(true)
  expect(look({}, { line: { of: 2, at: 'above' } }).passed).toBe(true)
})

test('marked as unread while it is open it has the line at once, and marked as read again it has none', () => {
  const { look } = visits()
  expect(look({ readSeq: 9 })).toMatchObject({ part: { from: 9, to: 10 }, unread: true })
  expect(look({ readSeq: 10 }).part).toBeNull()
  // Opened later it has it as any unread chat, and opening it takes nothing away.
  const later = visits({ readSeq: 9 })
  expect(later.look({ readSeq: 10 })).toMatchObject({ part: { from: 9, to: 10 }, unread: true })
})

test('what they read in another window meanwhile is not new here', () => {
  const { look } = visits()
  look({}, { seen: false })
  expect(look({ lastSeq: 14 }).part).toMatchObject({ from: 10, to: null })
  expect(look({ readSeq: 12 }).part).toMatchObject({ from: 12, to: null })
  expect(look({ readSeq: 14 }).part).toBeNull()
  expect(look({}, { seen: true }).part).toBeNull()
})

test('the line goes when they send something, and an engine that does not say what was read has none', () => {
  const { look } = visits({ readSeq: 4 })
  expect(look({}, { sends: true }).part).toBeNull()
  expect(look({ lastSeq: 12, readSeq: 12 }, { sends: false }).part).toBeNull()
  const { readSeq: _, ...old } = { id: 'chat', status: 'finished', lastSeq: 10, readSeq: 0 } as const
  const how = { up: false, line: null, hasNews: () => true, sends: false }
  const visit = visitOf(null, { chat: old, drawn: 12, seen: true, ...how })
  expect(visit.part).toBeNull()
  const later = { ...old, lastSeq: 20 }
  expect(visitOf(visit, { chat: later, drawn: 24, seen: false, ...how }).part).toBeNull()
})

test('in long chats of every kind the line stands above something to read, and never in the middle of a step', () => {
  for (const seed of [1, 2, 3]) {
    const events = longChat('chat', 40, seed)
    const blocks = transcript(events)
    const shown = { blocks, events, start: 0, running: false }
    for (let read = 0; read < events.length; read += 7) {
      for (const unread of [false, true]) {
        const found = lineOf(shown, { part: from(read), unread })
        if (!found) continue
        const block = blocks.find(({ key }) => key === found.key)
        expect(block && !isOwnWords(block)).toBe(true)
        expect(found.count).toBeGreaterThan(0)
        if (!unread) expect(['activity', 'skill', 'worked', 'answer']).not.toContain(block?.type)
        // Nothing of their own stands below it.
        const at = blocks.findIndex(({ key }) => key === found.key)
        expect(blocks.slice(at).some((one) => isOwnWords(one) && seqOf(one) > read && !('by' in one))).toBe(false)
      }
    }
  }
})
