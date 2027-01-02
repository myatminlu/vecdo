import { type Chat, type ChatEvent, type TurnEvent, withTextsJoined } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { longChat } from '../../engine/test/long-chat.ts'
import { type FamilyEvent, type FamilyLine, withFamily } from '../src/renderer/task/family.ts'
import {
  drawnTo,
  lineOf,
  type Now,
  newsSince,
  type Part,
  type Place,
  type Shown,
  type Side,
  sawOf,
  type Visit,
  visitOf,
  withLine,
  wroteIn,
} from '../src/renderer/task/new-part.ts'
import { type Block, blocksAfter, isOwnWords, seqOf, transcript } from '../src/renderer/task/transcript.ts'
import { withWakesFolded } from '../src/renderer/task/wakes.ts'

// Where the new begins in a chat, and how much it is, as the user asked on 2027-01-01. What the window does with it is in
// new-line.test.ts.

/** When the event of a chat with this number was. */
const timeAt = (seq: number): number => 1_000 * seq

/** The events of a chat, said one after the other. Each gives the number of its last event. */
function chatOf() {
  const events: ChatEvent[] = []
  let turn = 0
  const add = (...all: TurnEvent[]): number => {
    for (const event of all) {
      const seq = events.length + 1
      events.push({ chatId: 'chat', seq, turnId: `turn-${turn}`, at: timeAt(seq), event })
    }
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
/** The words above which the line of a part stands, or what of which task, and how much is new. */
const line = (shown: Shown, part: Part, unread = false) => {
  const found = lineOf(shown, { part, unread })
  const block = shown.blocks.find(({ key }) => key === found?.key)
  if (block?.type === 'member') return [`${block.line.member} ${block.line.kind}`, found?.count]
  return found && [block && 'text' in block ? block.text : (block?.type ?? null), found.count]
}
/** A place in the chat itself, which says nothing of its tasks. */
const own = (seq: number): Place => ({ seq, at: 0 })
const between = (seq: number, to: number | null) => ({ from: own(seq), to: to === null ? null : own(to) })
const from = (seq: number, to: number | null = null, whole = true): Part => ({ ...between(seq, to), whole })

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

test('an answer whose pieces are read as one is the same that went on after they had gone', () => {
  const chat = chatOf()
  chat.asks('Tell me more')
  chat.says('It begins here')
  const read = chat.says(' and goes on,')
  chat.says(' further')
  chat.says(' until here.')
  const last = chat.ends()
  // Of its pieces only the first one and the last one are there, so the events are not where their numbers would say.
  const events = withTextsJoined(chat.events)
  expect(events.length).toBe(last - 2)
  const whole = 'It begins here and goes on, further until here.'
  expect(line(shownOf({ events }), from(read))).toEqual([whole, 1])
  expect(line(shownOf({ events }), from(last - 1))).toBeNull()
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
  expect([newsSince(after, own(quiet)), newsSince(after, own(chat.events.length))]).toEqual([1, 0])
})

/** What a task of a main chat did, by its number, and after which event of the chat itself. */
type Did = [task: number, after: number, what: FamilyEvent]
const SAID: FamilyEvent = { kind: 'said', text: 'It is done.' }
const TOLD: FamilyEvent = { kind: 'to', text: 'Go on', by: 'agent' }
const ASKED: FamilyEvent = { kind: 'asked', question: 'Blue or green?', order: 0 }
const PAGE: FamilyEvent = {
  kind: 'artifact',
  name: 'colours',
  artifact: 'Colours',
  artifactKind: 'html',
  projectId: 'p',
}
const PICTURES: FamilyEvent = { kind: 'files', files: [], workspaceId: 'w' }
const LIST: FamilyEvent = {
  kind: 'delivered',
  handedOver: { title: null, items: [] },
  workspaceId: 'w',
  projectId: 'p',
}
const ended = (how: 'failed' | 'stopped' | 'paused'): FamilyEvent => ({ kind: 'ended', how, text: '' })

/** A main chat, with what its tasks did one after the other. */
const mainOf = (chat: Pick<Made, 'events'>, did: Did[], more: Partial<Shown> = {}): Shown => {
  const { blocks, events, ...shown } = shownOf(chat, more)
  const lines = did.map(
    ([member, after, what], n): FamilyLine => ({
      ...{ at: timeAt(after) + n + 1, seq: n + 1, member, title: `Task ${member}`, chatId: `task-${member}` },
      ...what,
    }),
  )
  return { ...shown, events, blocks: withFamily([...blocks], [...events], lines, [], shown.since) }
}

test('in a main chat what its tasks say, ask and show is new as well, and each of them answers for itself', () => {
  const chat = chatOf()
  chat.asks('Split it')
  const read = chat.says('Two tasks do it.')
  const count = (...did: [task: number, what: FamilyEvent][]) => {
    const main = mainOf(
      chat,
      did.map(([task, what]) => [task, read, what]),
    )
    const found = line(main, from(read))
    // The way to the end counts the same.
    expect(newsSince(main, own(read))).toBe(found?.[1] ?? 0)
    return found
  }
  expect(count([1, SAID])).toEqual(['1 said', 1])
  // What one shows and hands over comes with its answer, whatever another one says between that.
  expect(count([1, PAGE], [2, SAID], [1, PICTURES], [1, SAID], [1, LIST])).toEqual(['1 artifact', 2])
  // A question counts by itself. So do an answer to another message, and that one failed.
  expect(count([2, ASKED], [1, SAID], [2, ASKED])).toEqual(['2 asked', 3])
  expect(count([1, SAID], [2, TOLD], [1, TOLD], [1, SAID])).toEqual(['1 said', 2])
  expect(count([1, ended('failed')], [2, SAID])).toEqual(['1 ended', 2])
  // What they or the main chat told one is nothing to read, and nor is that it was stopped, paused or answered.
  const answered: FamilyEvent = { kind: 'answered', decisionId: 'd', question: 'Blue or green?', answer: 'Blue' }
  const quiet = [TOLD, answered, { kind: 'letDo', text: 'Let it go on' } as const, ended('stopped'), ended('paused')]
  for (const what of quiet) {
    expect(count([1, what])).toBeNull()
    expect(count([1, what], [2, SAID])).toEqual(['2 said', 1])
  }
})

test('the line of a main chat stands above what came first, of a task or of the chat itself', () => {
  const chat = chatOf()
  chat.asks('Split it')
  chat.says('Two tasks do it.')
  const read = chat.ends()
  chat.begins('Task 1 has ended', { byVecdo: true })
  const says = chat.says('The first one is done.')
  const last = chat.ends()
  const main = mainOf(chat, [
    [2, 1, SAID],
    [1, read, SAID],
    [2, last, SAID],
  ])
  // What a task did is as old as what stands around it, so the first line of task 2 is none of this.
  expect(line(main, from(read))).toEqual(['1 said', 3])
  expect(line(main, from(read + 1))).toEqual(['The first one is done.', 2])
  expect(line(main, from(last))).toEqual(['2 said', 1])
  expect(line(main, from(0))).toEqual(['2 said', 4])
  // With how far they saw the tasks there, and of a part that has ended only what came until then.
  const { at } = drawnTo(main)
  expect([drawnTo(main), at]).toEqual([{ seq: last, at }, timeAt(last) + 3])
  expect(line(main, { from: { seq: last, at }, to: null, whole: true })).toBeNull()
  expect(line(main, { from: { seq: read, at: timeAt(read) + 2 }, to: null, whole: true })).toEqual([
    'The first one is done.',
    2,
  ])
  expect(line(main, { from: own(read), to: { seq: read, at: timeAt(read) + 2 }, whole: true })).toEqual(['1 said', 1])
  // They write to the main chat only once they have read all of that.
  chat.asks('And now?')
  expect(line(mainOf(chat, [[1, read, SAID]]), from(read))).toBeNull()

  // The lists call it unread, and its own agent had nothing to say: above its last answer, or what came before that.
  const quiet = chatOf()
  quiet.asks('Split it')
  quiet.says('Two tasks do it.')
  const over = quiet.ends()
  expect(line(mainOf(quiet, [[1, over, SAID]]), from(over - 1), true)).toEqual(['Two tasks do it.', 2])
  quiet.begins('Task 1 has ended', { byVecdo: true })
  quiet.step('a')
  quiet.ends()
  expect(line(mainOf(quiet, [[1, over, SAID]]), from(over), true)).toEqual(['1 said', 1])
  expect(line(mainOf(quiet, [[1, over + 1, SAID]]), from(over), true)).toEqual(['Task 1 has ended', 1])
  expect(says).toBe(last - 1)
})

test('words that the agent of a main chat still writes are not new below the line of a task that came meanwhile', () => {
  const chat = chatOf()
  chat.asks('Split it')
  const read = chat.says('It begins here')
  const goes = chat.says(' and goes on.')
  const did: Did[] = [[1, goes, SAID]]
  expect(line(mainOf(chat, did, { running: true }), from(read))).toEqual(['1 said', 1])
  expect(line(mainOf(chat, did), from(read))).toEqual(['It begins here and goes on.', 2])
})

test('in a main chat the line is further up until its tasks are read back as far as the chat itself', () => {
  const chat = chatOf()
  chat.asks('Split it')
  const read = chat.ends()
  for (let n = 1; n <= 3; n++) {
    chat.begins(`Look ${n}`, { byBot: true })
    chat.says(`Answer ${n}.`)
    chat.ends()
  }
  const did: Did[] = [
    [1, read, SAID],
    [1, 6, SAID],
    [2, 9, SAID],
  ]
  // Of a task only what came from there on is read, so what is before that would have gaps, also of the chat itself.
  const late = mainOf(chat, did, { since: timeAt(6) })
  expect(line(late, from(read))).toEqual([null, 4])
  expect(line(late, from(5))).toEqual([null, 4])
  expect(line(late, from(6))).toEqual(['1 said', 4])
  expect(line(mainOf(chat, did, { since: timeAt(read) }), from(read))).toEqual(['1 said', 5])
  // Its tasks are read from their beginning, and the chat itself is not.
  const events = chat.events.slice(5)
  const own5 = mainOf({ events }, did, { start: 5, since: timeAt(6) })
  expect(line(own5, from(read))).toEqual([null, 4])
  // Before anything of it is read nobody knows, and where all of it is read nothing is further up.
  expect(lineOf({ blocks: [], events: [], start: 0, running: false }, { part: from(read), unread: true })).toBeNull()
  expect(line(mainOf(chat, [[1, 1, SAID]]), from(0))).toEqual(['1 said', 4])
})

/** A user who comes to a chat with this many events, of which they have read so many. */
function visits(more: Partial<Now['chat']> = {}, begins: Partial<Omit<Now, 'chat'>> = {}) {
  let chat: Now['chat'] = { id: 'chat', status: 'finished', lastSeq: 10, readSeq: 10, ...more }
  let now: Omit<Now, 'chat' | 'line'> = {
    ...{ drawn: own(1), seen: true, up: false, hasNews: () => true, sends: false, wrote: 0, knew: null },
  }
  /** Where the line was seen last, and of which part it was. */
  let place: { of: Place | undefined; at: Side } | null = null
  let visit: Visit | null = null
  const asks = () => {
    const line = place && place.of === visit?.part?.from ? place.at : null
    return visitOf(visit, { chat, ...now, line })
  }
  /** `line`: where the line that there is stands now. */
  const look = (change: Partial<Now['chat']> = {}, { line, ...how }: Partial<Omit<Now, 'chat'>> = {}): Visit => {
    chat = { ...chat, ...change } as Chat
    now = { ...now, ...how }
    if (line) place = { of: visit?.part?.from, at: line }
    visit = asks()
    // Asked again with the same it is the same object: a window that draws by it comes to an end.
    expect(asks()).toBe(visit)
    return visit
  }
  look({}, begins)
  return { look, get: () => look() }
}

test('they come to an unread chat: what is unread then is new, and what comes while they look is not', () => {
  const { look, get } = visits({ readSeq: 4 })
  expect(get()).toMatchObject({ part: between(4, 10), unread: true, passed: false })
  // The engine hears that it is read, and the line stays.
  expect(look({ readSeq: 10 }).part).toMatchObject(between(4, 10))
  expect(look({ lastSeq: 15 }).part).toMatchObject(between(4, 10))
  expect(look({ readSeq: 15 }).saw).toEqual(own(15))
  // In another chat they begin anew, and coming back to this one later too.
  expect(look({ id: 'other', lastSeq: 3, readSeq: 3 })).toMatchObject({ chatId: 'other', part: null })
  expect(look({ id: 'chat', lastSeq: 15, readSeq: 15 }).part).toBeNull()
})

test('what comes while another window is in front is new when they come back, also where they had a line before', () => {
  const { look } = visits({ status: 'running' })
  expect(look({ lastSeq: 12, readSeq: 12 }).part).toBeNull()
  expect(look({}, { seen: false }).part).toBeNull()
  expect(look({ lastSeq: 14 }).part).toMatchObject(between(12, null))
  expect(look({ lastSeq: 18 }).part).toMatchObject(between(12, null))
  expect(look({}, { seen: true }).part).toMatchObject(between(12, 18))
  // They have it in sight, read on, and go again.
  expect(look({ readSeq: 18 }, { line: 'shows' }).passed).toBe(true)
  look({ lastSeq: 20, readSeq: 20 }, { line: 'above' })
  look({}, { seen: false })
  expect(look({ lastSeq: 25 })).toMatchObject({ part: between(20, null), passed: false })
  // One that they have not come to yet stays, and has what comes now too.
  expect(look({}, { seen: true }).part).toMatchObject(between(20, 25))
  look({ readSeq: 25 }, { line: 'above' })
  look({}, { seen: false })
  expect(look({ lastSeq: 30 }).part).toMatchObject(between(20, null))
})

test('the line goes with a message of theirs, also one that they wrote elsewhere, and the answer to that which they see come has none', () => {
  const { look } = visits({ readSeq: 4 }, { wrote: 3 })
  // What they wrote before is none of it.
  expect(look({ readSeq: 10 })).toMatchObject({ part: between(4, 10), unread: true })
  expect(look({ lastSeq: 11 }, { wrote: 11 })).toMatchObject({ part: null, unread: false })
  expect(look({ lastSeq: 14, readSeq: 14 })).toMatchObject({ part: null, unread: false })
  // The same where they marked it as unread, and where they read further up. What comes after that is new then.
  expect(look({ readSeq: 13 })).toMatchObject({ part: between(13, 14), byHand: true })
  expect(look({}, { up: true, line: 'above' }).part).toMatchObject(between(13, 14))
  expect(look({ lastSeq: 15 }, { wrote: 15, hasNews: () => false })).toMatchObject({ part: null, byHand: false })
  expect(look({ lastSeq: 17 }, { hasNews: () => true }).part).toMatchObject(between(14, null))
  // Which message that is.
  const chat = chatOf()
  expect(wroteIn([])).toBe(0)
  const asked = chat.asks('One')
  chat.says('First answer.')
  chat.begins('Look once more', { byBot: true })
  const sending = { type: 'user', key: 'sending:x', text: 'Two', about: null, at: 1 } as Block
  expect(wroteIn([...shownOf(chat).blocks, sending])).toBe(asked)
})

test('words that they saw an agent write are not new to them, though the engine has told of none of them', () => {
  const { look, get } = visits({ status: 'running' })
  const before = get()
  // At the end they read them as they come, and nothing is kept of it for each of them.
  expect(look({}, { drawn: own(14) })).toBe(before)
  expect([sawOf(before, own(14)), sawOf(before, own(0))]).toEqual([own(14), own(10)])
  // Another window is in front: what comes from now on is new, before the engine tells of that.
  const away = look({}, { drawn: own(16), seen: false })
  expect([away.part, away.saw, sawOf(away, own(20))]).toEqual([null, own(16), own(16)])
  expect(look({}, { drawn: own(20) }).part).toMatchObject(between(16, null))
  expect(look({}, { seen: true }).part).toMatchObject(between(16, 20))
  // The same further up in the chat.
  look({}, { drawn: own(25), line: 'shows' })
  expect(look({}, { up: true, line: 'above' }).part).toMatchObject(between(16, 20))
  expect(look({}, { drawn: own(31) })).toMatchObject({ part: between(25, null), saw: own(25) })
  // Who is back in a moment finds what was written meanwhile, and not what they had seen.
  const back = visits({ status: 'running', lastSeq: 25, readSeq: 25 })
  expect(back.look({ id: 'again' }, { drawn: own(31) }).part).toMatchObject(between(25, 31))
})

test('a chat that lay under another one hears of all at once when it is there again', () => {
  const { look } = visits()
  look({}, { seen: false })
  // It was not drawn meanwhile, and knows nothing of this until now.
  expect(look({ lastSeq: 16 }, { seen: true }).part).toMatchObject(between(10, 16))
  // Only steps came: nothing is new, and a line that is there stays.
  look({ readSeq: 16 }, { line: 'shows' })
  look({}, { seen: false, line: 'above' })
  expect(look({ lastSeq: 19 }, { seen: true, hasNews: ({ from: { seq } }) => seq < 16 }).part).toMatchObject(
    between(10, 16),
  )
})

test('what comes while they read further up is new, and the line never moves while they have it in sight', () => {
  const { look } = visits({ status: 'running' })
  expect(look({}, { up: true }).part).toBeNull()
  expect(look({ lastSeq: 13 })).toMatchObject({ part: between(10, null), saw: own(10) })
  // They go to it, and read on from there while more comes.
  expect(look({}, { line: 'below' }).passed).toBe(false)
  expect(look({}, { line: 'shows' }).passed).toBe(true)
  expect(look({ lastSeq: 20 }).part).toMatchObject(between(10, null))
  // At the end they have seen all, and go up again to the same place.
  expect(look({}, { up: false }).part).toMatchObject(between(10, 20))
  look({ readSeq: 20 }, { up: true })
  expect(look({ lastSeq: 24 }).part).toMatchObject(between(10, 20))
  // Out of sight it goes to what is newer.
  expect(look({ lastSeq: 25 }, { line: 'above' })).toMatchObject({
    part: between(20, null),
    passed: false,
  })
})

test('they have come to the line once it was in sight, and not by a jump over it', () => {
  const { look } = visits({ readSeq: 2 })
  expect(look({ readSeq: 10 }, { line: 'above' }).passed).toBe(false)
  expect(look({}, { up: true, line: 'below' }).passed).toBe(false)
  // Nor while nobody looks.
  expect(look({}, { seen: false, line: 'shows' }).passed).toBe(false)
  expect(look({}, { seen: true, line: 'shows' }).passed).toBe(true)
  expect(look({}, { line: 'above' }).passed).toBe(true)
  // Nor by where the line before this one stood, also where both begin at the same place: in two chats, or marked by hand.
  expect(look({ readSeq: 9 }, { line: 'shows' })).toMatchObject({ part: between(9, 10), passed: false })
  look({ readSeq: 10 })
  expect(look({ readSeq: 9 }).passed).toBe(false)
  look({}, { line: 'shows' })
  expect(look({ id: 'other', lastSeq: 12, readSeq: 9 })).toMatchObject({ part: between(9, null), passed: false })
})

test('what the tasks of a main chat did is new from where they were when they looked away from it', () => {
  // Nobody knows that yet, so it goes by what the lists say of the chat itself.
  const { look } = visits({}, { drawn: own(0) })
  expect(look({}, { drawn: { seq: 10, at: 500 } })).toMatchObject({ part: null, saw: { seq: 10, at: 500 } })
  const unread = visits({ readSeq: 4 }, { drawn: own(0) })
  expect(unread.get().part).toMatchObject(between(4, null))
  expect(unread.look({}, { drawn: { seq: 10, at: 500 } }).part).toMatchObject({
    from: own(4),
    to: { seq: 10, at: 500 },
  })
  // While they look at the end of the chat nothing is, and once they read further up or are elsewhere all of it.
  expect(look({}, { drawn: { seq: 10, at: 600 } }).part).toBeNull()
  look({}, { up: true })
  expect(look({}, { drawn: { seq: 10, at: 700 } })).toMatchObject({
    ...{ part: { from: { seq: 10, at: 600 }, to: null, whole: false }, saw: { seq: 10, at: 600 } },
  })
  // It goes on with what comes, also when a question went from there once it was answered.
  expect(look({}, { drawn: { seq: 10, at: 650 } }).part).toMatchObject({ from: { seq: 10, at: 600 }, to: null })
  expect(look({ lastSeq: 12 }, { drawn: { seq: 12, at: 800 }, up: false }).part).toEqual({
    ...{ from: { seq: 10, at: 600 }, to: { seq: 12, at: 800 }, whole: false },
  })
  look({ readSeq: 12 }, { line: 'shows' })
  look({}, { seen: false, line: 'above' })
  expect(look({}, { drawn: { seq: 12, at: 900 } }).part).toMatchObject({ from: { seq: 12, at: 800 }, to: null })
  // Who was here before finds what came since then, also where the chat itself has nothing new.
  const back = (lastSeq: number, at: number) => {
    const again = visits({ lastSeq }, { drawn: own(0), knew: 500 })
    return again.look({}, { drawn: { seq: lastSeq, at } })
  }
  const since = { from: { seq: 10, at: 500 }, whole: true }
  expect(back(10, 700)).toMatchObject({ part: { ...since, to: { seq: 10, at: 700 } }, unread: false, passed: false })
  expect(back(12, 700)).toMatchObject({ part: { ...since, to: { seq: 12, at: 700 } }, unread: true })
  expect(back(10, 500).part).toBeNull()
  const nothing = visits({}, { drawn: { seq: 10, at: 700 }, knew: 500, hasNews: () => false })
  expect(nothing.get().part).toBeNull()
  // What they mark as unread is the chat itself.
  const marked = visits({}, { drawn: { seq: 10, at: 500 } })
  expect(marked.look({ readSeq: 9 }).part).toMatchObject({ from: { seq: 9, at: 500 }, to: { seq: 10, at: 500 } })
  // What they read of it in another window says nothing of its tasks.
  const elsewhere = visits({}, { drawn: { seq: 10, at: 500 } })
  elsewhere.look({}, { seen: false })
  elsewhere.look({ lastSeq: 14 }, { drawn: { seq: 14, at: 600 } })
  expect(elsewhere.look({ readSeq: 14 }).part).toMatchObject({ from: { seq: 14, at: 500 }, to: null })
})

test('marked as unread while it is open it has the line at once, and marked as read again it has none', () => {
  const { look } = visits()
  expect(look({ readSeq: 9 })).toMatchObject({ part: between(9, 10), unread: true })
  expect(look({ readSeq: 10 }).part).toBeNull()
  // Opened later it has it as any unread chat, and opening it takes nothing away.
  const later = visits({ readSeq: 9 })
  expect(later.look({ readSeq: 10 })).toMatchObject({ part: between(9, 10), unread: true })
})

test('what they read in another window meanwhile is not new here', () => {
  const { look } = visits()
  look({}, { seen: false })
  expect(look({ lastSeq: 14 }).part).toMatchObject(between(10, null))
  expect(look({ readSeq: 12 }).part).toMatchObject(between(12, null))
  expect(look({ readSeq: 14 }).part).toBeNull()
  expect(look({}, { seen: true }).part).toBeNull()
})

test('the line goes when they send something, and an engine that does not say what was read has none', () => {
  const { look } = visits({ readSeq: 4 })
  expect(look({}, { sends: true }).part).toBeNull()
  expect(look({ lastSeq: 12, readSeq: 12 }, { sends: false }).part).toBeNull()
  const { readSeq: _, ...old } = { id: 'chat', status: 'finished', lastSeq: 10, readSeq: 0 } as const
  const how = { up: false, line: null, hasNews: () => true, sends: false, wrote: 0, knew: null }
  const visit = visitOf(null, { chat: old, drawn: own(12), seen: true, ...how })
  expect(visit.part).toBeNull()
  const later = { ...old, lastSeq: 20 }
  expect(visitOf(visit, { chat: later, drawn: own(24), seen: false, ...how }).part).toBeNull()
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
