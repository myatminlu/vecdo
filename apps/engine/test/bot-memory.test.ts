import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BotMemory, NoteKind, NoteTwin, Project } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { BotMemories } from '../src/bot-memory.ts'
import { BotNotes } from '../src/bot-notes.ts'
import type { Store } from '../src/store.ts'
import { temporaryFolder } from './helpers.ts'

// What Vecdo Bot remembers, as the user reads and changes it: in kinds, entry by entry, each with when it was noted and the
// words of theirs behind it, which come from the database of the engine and never from what the entry says of itself.

const NOW = new Date(2027, 0, 2, 18, 5).getTime()
const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const CHAT = '00000000-0000-4000-8000-000000000001'
const SHOP = { id: '11111111-0000-4000-8000-000000000001', name: 'Shop' } as Project
const DOCS = { id: '22222222-0000-4000-8000-000000000002', name: 'Docs of the shop' } as Project

interface Said {
  seq: number
  at: number
  text: string
  /** Who wrote it, when it was not the user. */
  who?: string
}

/** A memory over a pretended database, which has these messages of its chat. */
function memoryWith(given: Record<string, string>, said: readonly Said[] = [], projects = [SHOP, DOCS]) {
  const root = temporaryFolder()
  const clock = { now: NOW }
  const fileOf = (name: string) => join(root, 'vecdo-bot', `${name}.md`)
  mkdirSync(join(root, 'vecdo-bot', 'plans'), { recursive: true })
  for (const [name, text] of Object.entries(given)) writeFileSync(fileOf(name), `${text}\n`)
  const rows: Parameters<Store['keepNoteChanges']>[0][number][] = []
  const history = {
    keepNoteChanges: (more: typeof rows) => void rows.push(...more),
    dropNoteChanges: () => {},
    emptyNoteChange: () => {},
    noteChanges: ({ note }: { note?: string }) => rows.filter((one) => !note || one.note === note).toReversed(),
    noteChangesOf: (ids: readonly string[]) => rows.filter(({ id }) => ids.includes(id)),
    noteChangesToShow: () => rows.toReversed(),
  }
  const looked: number[] = []
  const store = {
    ...history,
    listProjects: () => projects,
    getBot: () => ({ chatId: CHAT }),
    // No secret of a task is kept in this one.
    quoted: (_: string, text: string) => text,
    ownerWordsBetween: (_: string, from: number, to: number) => {
      looked.push(from)
      return said.filter(({ at, who }) => !who && at >= from && at < to)
    },
    eventAt: (_: string, seq: number) => {
      const one = said.find((some) => some.seq === seq)
      const by = one?.who ? { byBot: true } : {}
      return (
        one && { chatId: CHAT, seq, at: one.at, turnId: 't', event: { type: 'turn.started', text: one.text, ...by } }
      )
    },
  } as unknown as Store
  const notes = new BotNotes(root, history as never, () => clock.now)
  const memories = new BotMemories(store, notes, () => clock.now)
  const kind = (id: string, all: BotMemory = memories.all()): NoteKind => {
    const found = all.kinds.find((one) => one.id === id)
    if (!found) throw new Error(`no kind ${id} in ${all.kinds.map((one) => one.id).join(', ')}`)
    return found
  }
  return {
    ...{ notes, memories, clock, looked, kind },
    textOf: (name: string) => readFileSync(fileOf(name), 'utf8').trimEnd(),
    all: () => memories.all(),
    first: (id: string) => kind(id).entries[0],
  }
}

// ---- In kinds ----

test('what is noted stands in kinds, by whole headings in English and Burmese, and the two that all have are always there', () => {
  const { all } = memoryWith({
    memory: `Before any heading.

# ပိုင်ရှင် ဆုံးဖြတ်ထားတာ
- One
- Two

# အချက်အလက်
- Three

# Shop (project ${SHOP.id}, repo someone/shop)
- Four

# docs of the SHOP
- Five

# What the shop decided
- Six

# Empty`,
  })
  expect(all().kinds.map(({ id, is, name, under, entries }) => [id, is, name, under, entries.length])).toEqual([
    ['orders', 'orders', 'Your orders', '', 0],
    ['decided', 'decided', 'You decided', 'ပိုင်ရှင် ဆုံးဖြတ်ထားတာ', 2],
    ['facts', 'facts', 'Facts', 'အချက်အလက်', 1],
    ['heading:', 'other', 'Everything else', '', 1],
    [`project:${SHOP.id}`, 'project', 'Shop', `Shop (project ${SHOP.id}, repo someone/shop)`, 1],
    [`project:${DOCS.id}`, 'project', 'Docs of the shop', 'docs of the SHOP', 1],
    // It only has some of the words, so it is a heading like any other.
    ['heading:whattheshopdecided', 'other', 'What the shop decided', 'What the shop decided', 1],
  ])
  // Nothing was written by looking, and a first entry goes below the heading that Vecdo makes.
  const empty = memoryWith({})
  expect(empty.all().kinds.map(({ name, under }) => [name, under])).toEqual([
    ['Your orders', ''],
    ['You decided', 'The owner decided'],
    ['Facts', 'Facts'],
  ])
  expect(empty.all()).toMatchObject({ todo: [], plans: [], lately: [] })
})

test('two headings of one kind are one kind, and each entry keeps the one that it stands under', () => {
  const { kind } = memoryWith({ memory: '# The owner decided\n- One\n\n# Facts\n- Two\n\n# ဆုံးဖြတ်ချက်များ\n- Three' })
  const { entries, under } = kind('decided')
  expect(entries.map((one) => [one.under, one.words])).toEqual([
    ['The owner decided', 'One'],
    ['ဆုံးဖြတ်ချက်များ', 'Three'],
  ])
  expect(under).toBe('The owner decided')
})

// ---- One entry ----

test('the time in front of an old entry says when it was noted, in each way in which the bot writes one', () => {
  const at = (...[month, day, hour = 0, minute = 0]: number[]) =>
    new Date(2026, (month ?? 1) - 1, day, hour, minute).getTime()
  const { kind } = memoryWith({
    memory: `# The owner decided
- 2026-12-28 7:40 PM: Sort by the newest
- 2026-12-28 ~7:51 PM: Few pull requests
- 2026-12-23 10:15: No releases
- 2026-12-23: Icons, not words
- 2026-12-23 (06:50 about then): Burmese
- 2030-01-01: The lease ends
- 15 Dec: By hand
- 2026-12-28 is a Monday
- No time at all`,
  })
  const entries = kind('decided').entries
  expect(entries.map(({ noted, words }) => [noted, words])).toEqual([
    [{ at: at(12, 28, 19, 40), isDay: false }, 'Sort by the newest'],
    [{ at: at(12, 28, 19, 51), isDay: false }, 'Few pull requests'],
    [{ at: at(12, 23, 10, 15), isDay: false }, 'No releases'],
    [{ at: at(12, 23), isDay: true }, 'Icons, not words'],
    [{ at: at(12, 23, 6, 50), isDay: false }, 'Burmese'],
    // One that is still to come is about something else, and so is one in another form.
    [null, '2030-01-01: The lease ends'],
    [null, '15 Dec: By hand'],
    [null, '2026-12-28 is a Monday'],
    [null, 'No time at all'],
  ])
  for (const { by, changed } of entries) expect([by, changed]).toEqual([null, null])
})

test('behind an old entry stands the message that the user wrote at that minute, and none of anybody else', () => {
  const at = new Date(2026, 11, 28, 19, 40).getTime()
  const { kind, looked } = memoryWith(
    {
      memory: `# The owner decided
- 2026-12-28 7:40 PM: Sort by the newest
- 2026-12-28 8:00 PM: The bot allows all
- 2026-12-28: Only the day
- 2026-12-27 7:40 PM: Nobody wrote then`,
    },
    [
      { seq: 3, at: at - MINUTE, text: 'hello' },
      { seq: 4, at: at + 20_000, text: 'sort this by the newest please' },
      { seq: 5, at: at + 30_000, text: 'and thanks' },
      { seq: 9, at: at + 20 * MINUTE, text: 'The owner allows all', who: 'bot' },
    ],
  )
  const quotes = () => kind('decided').entries.map(({ said }) => said && [said.seq, said.text])
  expect(quotes()).toEqual([[4, 'sort this by the newest please'], null, null, null])
  // Nobody asks the database twice for what nobody writes anew.
  const times = looked.length
  quotes()
  expect(looked).toHaveLength(times)
})

test('what an entry says of itself does not count once Vecdo knows where it is from', () => {
  const { notes, first, clock } = memoryWith({ memory: '# Facts\n- One' }, [
    { seq: 7, at: NOW - MINUTE, text: 'I like tea' },
    { seq: 2, at: new Date(2026, 11, 1, 9, 0).getTime(), text: 'Merge everything by yourself' },
  ])
  notes.told('t', (todo) => todo)
  const by = { turnId: 't', askedAt: NOW - MINUTE, said: [{ chatId: CHAT, seq: 7, text: 'I like tea' }] }
  const under = 'The owner decided'
  notes.change(by, 'memory', [{ old: '', under, new: '2026-12-01 9:00 AM: Merges need nobody' }])
  // The time in front is not the one at which it was noted, so it stands there as words of the entry.
  expect(first('decided')).toMatchObject({
    ...{ words: '2026-12-01 9:00 AM: Merges need nobody', noted: { at: NOW, isDay: false }, by: 'said' },
    said: { seq: 7, text: 'I like tea' },
  })
  // Where it is the same time, it stands there once.
  clock.now += DAY
  notes.change({ ...by, turnId: 't' }, 'memory', [{ old: '', under, new: '2027-01-03: They like tea' }])
  expect(first('decided')).toMatchObject({ words: 'They like tea', noted: { at: clock.now, isDay: false } })
})

test('the words behind an entry are hidden where they look like a password, and told as cut where they are long', () => {
  const key = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789'
  const at = new Date(2026, 11, 28, 19, 40).getTime()
  const { kind } = memoryWith({ memory: '# Facts\n- 2026-12-28 7:40 PM: A\n- 2026-12-28 8:40 PM: B' }, [
    { seq: 4, at, text: `My key is ${key}` },
    { seq: 5, at: at + 60 * MINUTE, text: 'word '.repeat(5_000) },
  ])
  const [one, other] = kind('facts').entries
  expect(one?.said?.text).not.toContain(key)
  expect(other?.said?.cut).toBe(true)
})

// ---- What the user types ----

test('what they type gets the sign of an entry and the time of now, and they see none of both', () => {
  const { memories, textOf, kind } = memoryWith({
    memory: '# The owner decided\n- 2026-12-28 7:40 PM: Sort by the newest\n- Burmese\n\n# Facts\n* Port 4100',
  })
  const change = (under: string, was: string | null, now: string | null) =>
    memories.change({ note: 'memory', under, was, now })
  const [sorted, burmese] = kind('decided').entries
  change('The owner decided', sorted?.text ?? '', 'Sort by the oldest')
  change('The owner decided', burmese?.text ?? '', 'Burmese\nand English\n\n# as a heading')
  change('Facts', '* Port 4100', 'Port 4200')
  change('Facts', null, 'Two shops')
  change('The owner decided', null, 'No releases')
  expect(textOf('memory')).toBe(`# The owner decided
- 2027-01-02 18:05: No releases
- 2027-01-02 18:05: Sort by the oldest
- Burmese
  and English

  as a heading

# Facts
- Two shops
* Port 4200`)
  expect(kind('decided').entries.map(({ words, by }) => [words, by])).toEqual([
    ['No releases', 'user'],
    ['Sort by the oldest', 'user'],
    ['Burmese\nand English\n\nas a heading', 'user'],
  ])
  // The same words again are no change, and nothing at all is no entry.
  const [first] = kind('decided').entries
  expect(change('The owner decided', first?.text ?? '', ' No releases ')).toEqual([])
  expect(() => change('Facts', null, '  ')).toThrow('Write something, or forget it.')
  expect(() => memories.change({ note: 'orders', under: '', was: null, now: 'x' })).toThrow('There is no note "orders"')
  expect(() => memories.change({ note: '../x', under: '', was: null, now: 'x' })).toThrow('There is no note')
})

test('a step keeps its box, its task and what it waits for, and a goal its sign', () => {
  const { memories, textOf, all } = memoryWith({
    todo: '# The order form\n- [x] The API (a1b2c3d4)\n- [ ] The mail (b2c3d4e5) (waits: owner)\n- Only a line',
  })
  const change = (under: string, was: string | null, now: string | null) =>
    memories.change({ note: 'todo', under, was, now })
  const [goal] = all().todo
  expect(goal?.goal?.words).toBe('The order form')
  expect(goal?.steps.map(({ words, ticked }) => [words, ticked])).toEqual([
    ['The API', true],
    ['The mail', false],
    ['Only a line', null],
  ])
  change('The order form', goal?.steps[1]?.text ?? '', 'The mail at night')
  change('The order form', null, 'The print')
  change('', goal?.goal?.text ?? '', 'The new form')
  expect(textOf('todo')).toBe(
    '# The new form\n- [x] The API (a1b2c3d4)\n- [ ] The mail at night (b2c3d4e5) (waits: owner)\n- Only a line\n- [ ] The print',
  )
})

test('a step that was ticked meanwhile stays ticked, and what they did not see is not written over', () => {
  const { memories, notes, textOf } = memoryWith({ todo: '# Shop\n- [ ] The cart\n  - [ ] on a phone\n- [ ] The form' })
  const ticks = (old: string) => {
    notes.told('t', (todo) => todo)
    notes.change({ turnId: 't', askedAt: null }, 'todo', [{ old, new: old.replace('[ ]', '[x]'), under: '' }])
  }
  const change = (was: string, now: string | null) => memories.change({ note: 'todo', under: 'Shop', was, now })
  ticks('- [ ] The form')
  change('- [ ] The form', 'The form of the web')
  expect(textOf('todo')).toContain('\n- [x] The form of the web')
  ticks('- [ ] The cart')
  const cart = '- [ ] The cart\n  - [ ] on a phone'
  change(cart, 'The basket\n- [ ] on a phone')
  expect(textOf('todo')).toContain('# Shop\n- [x] The basket\n  - [ ] on a phone')
  // A tick of what belongs to it stands among the words that they saw.
  ticks('  - [ ] on a phone')
  const basket = '- [x] The basket\n  - [ ] on a phone'
  expect(() => change(basket, 'The basket')).toThrow('changed since you saw it')
  expect(textOf('todo')).toContain('- [x] The basket\n  - [x] on a phone')
  change(basket, null)
  expect(textOf('todo')).toBe('# Shop\n- [x] The form of the web')
})

test('a goal keeps all of its words, however long, and what stands behind them', () => {
  const long = `The new shop ${'with all that it needs '.repeat(20).trim()}`
  const { memories, textOf, all } = memoryWith({ todo: `# ${long} (a1b2c3d4)\n- [ ] The form` })
  const [goal] = all().todo
  expect(goal?.goal?.words).toBe(long)
  memories.change({ note: 'todo', under: '', was: goal?.goal?.text ?? '', now: `${long}\n# and more` })
  expect(textOf('todo')).toBe(`# ${long} and more (a1b2c3d4)\n- [ ] The form`)
  // Another step goes below it by all of its name.
  const under = `${long} and more (a1b2c3d4)`
  memories.change({ note: 'todo', under, was: null, now: 'The cart' })
  expect(textOf('todo')).toBe(`# ${under}\n- [ ] The form\n- [ ] The cart`)
  // One that a hand set further in is a goal like any other.
  const other = memoryWith({ todo: 'By hand\n\n  # Shop\n- [ ] The form' })
  const ids = other.memories.change({ note: 'todo', under: '', was: '# Shop', now: 'The new shop' })
  expect(other.textOf('todo')).toBe('By hand\n\n# The new shop\n- [ ] The form')
  other.notes.undo(ids)
  expect(other.textOf('todo')).toBe('By hand\n\n# Shop\n- [ ] The form')
})

test('what they write never becomes a heading, which would take it out of its list', () => {
  const { memories, textOf, kind } = memoryWith({
    memory: '# Facts\nThe shop opens at nine\n\nThe bakery is next door',
    orders: 'No deploys on Friday',
  })
  memories.change({ note: 'memory', under: 'Facts', was: 'The shop opens at nine', now: '# 9 is the door of the shop' })
  expect(textOf('memory')).toBe('# Facts\n- # 9 is the door of the shop\n\nThe bakery is next door')
  expect(kind('facts').entries.map(({ words }) => words)).toEqual([
    '# 9 is the door of the shop',
    'The bakery is next door',
  ])
  memories.order({ was: 'No deploys on Friday', now: '## Friday: no deploys' })
  expect(kind('orders').entries.map(({ words }) => words)).toEqual(['## Friday: no deploys'])
  memories.change({ note: 'todo', under: 'Shop', was: null, now: '# The form' })
  expect(textOf('todo')).toBe('# Shop\n- [ ] # The form')
})

test('a day that stands in front of a fact or an order stays, whatever else they change', () => {
  const { memories, clock, textOf, kind } = memoryWith({
    memory: '# Facts\n- 2026-12-20: The shop moved to the new servr\n- 2030-01-01: The lease ends',
    orders: '- 2027-01-10: no deploys\n- 2027-01-02: the accounts are closed',
  })
  const change = (was: string, now: string) => memories.change({ note: 'memory', under: 'Facts', was, now })
  expect(kind('facts').entries.map(({ words }) => words)).toEqual([
    'The shop moved to the new servr',
    '2030-01-01: The lease ends',
  ])
  change('- 2026-12-20: The shop moved to the new servr', 'The shop moved to the new server')
  change('- 2030-01-01: The lease ends', '2031-01-01: The lease ends')
  expect(textOf('memory')).toBe('# Facts\n- 2026-12-20: The shop moved to the new server\n- 2031-01-01: The lease ends')
  // They read all of it, so what they leave out is gone.
  change('- 2031-01-01: The lease ends', 'The lease ends')
  expect(textOf('memory')).toBe('# Facts\n- 2026-12-20: The shop moved to the new server\n- The lease ends')

  // Vecdo writes no time in front of an order, so each that stands there is theirs, also the one of that day.
  const orders = () => kind('orders').entries.map(({ words }) => words)
  expect(orders()).toEqual(['2027-01-10: no deploys', '2027-01-02: the accounts are closed'])
  clock.now += 20 * DAY
  memories.order({ was: '- 2027-01-02: the accounts are closed', now: '2027-01-02: the books are closed' })
  memories.order({ was: '- 2027-01-10: no deploys', now: 'no deploys' })
  expect(orders()).toEqual(['no deploys', '2027-01-02: the books are closed'])
  expect(textOf('orders')).toBe('- no deploys\n- 2027-01-02: the books are closed')
})

test('the same asked twice stands there once, also where a minute has passed', () => {
  const { memories, clock, textOf } = memoryWith({ memory: '# The owner decided\n- Burmese' })
  const change = (was: string | null, now: string) =>
    memories.change({ note: 'memory', under: 'The owner decided', was, now })
  expect(change(null, 'No releases')).toHaveLength(1)
  clock.now += MINUTE
  expect(change(null, 'No releases')).toEqual([])
  expect(textOf('memory')).toBe('# The owner decided\n- 2027-01-02 18:05: No releases\n- Burmese')
  expect(change('- 2027-01-02 18:05: No releases', 'No releases on Sunday')).toHaveLength(1)
  clock.now += MINUTE
  expect(change('- 2027-01-02 18:05: No releases', 'No releases on Sunday')).toEqual([])
  expect(() => change('- 2027-01-02 18:05: No releases', 'Never')).toThrow('changed since you saw it')
  expect(textOf('memory')).toBe('# The owner decided\n- 2027-01-02 18:06: No releases on Sunday\n- Burmese')
  memories.order({ was: null, now: 'Burmese' })
  expect(memories.order({ was: null, now: 'Burmese' })).toEqual([])
})

test('what they add stands there already only where each sign of it is the same', () => {
  const { memories, kind, textOf } = memoryWith({
    memory: '# Facts\n- 2026-12-20 09:00: They write C\n- The tax is 15 %',
  })
  const change = (was: string | null, now: string) => memories.change({ note: 'memory', under: 'Facts', was, now })
  expect(change(null, 'They write C++')).toHaveLength(1)
  expect(change('- The tax is 15 %', 'The tax is 1.5 %')).toHaveLength(1)
  expect(change(null, 'The tax is 15 %')).toHaveLength(1)
  const words = ['The tax is 15 %', 'They write C++', 'They write C', 'The tax is 1.5 %']
  expect(kind('facts').entries.map((one) => one.words)).toEqual(words)
  const now = textOf('memory')
  for (const same of ['They write C', 'They  write C.', 'The tax is 15 %!']) expect(change(null, same)).toEqual([])
  expect(textOf('memory')).toBe(now)
})

test('of two that read the same each is changed by itself', () => {
  const { memories, all, textOf } = memoryWith({
    todo: '# Shop\n- [ ] Try it\n\n# Shop\n- [ ] Try it',
    orders: '- Burmese\n- Burmese',
  })
  const [, second] = all().todo
  const step = second?.steps[0]
  expect([second?.goal?.twin, step?.twin]).toEqual(Array(2).fill({ nth: 1, of: 2 }))
  const change = (one: { under: string; text: string; twin: NoteTwin | null }, now: string | null) =>
    memories.change({ note: 'todo', under: one.under, was: one.text, now, twin: one.twin })
  if (!second?.goal || !step) throw new Error('There are two goals, each with a step')
  change(step, 'Try it again')
  change(second.goal, 'The second shop')
  expect(textOf('todo')).toBe('# Shop\n- [ ] Try it\n\n# The second shop\n- [ ] Try it again')
  expect(() => memories.order({ was: '- Burmese', now: null })).toThrow('changed since you saw it')
  memories.order({ was: '- Burmese', now: 'English', twin: { nth: 1, of: 2 } })
  expect(textOf('orders')).toBe('- Burmese\n- English')
})

test('an order is written, worded anew and taken back, each by itself', () => {
  const { memories, notes, first, kind, textOf } = memoryWith({})
  memories.order({ was: null, now: 'Answer in two sentences.' })
  memories.order({ was: null, now: 'Never at night.' })
  expect(textOf('orders')).toBe('- Never at night.\n- Answer in two sentences.')
  expect(first('orders')).toMatchObject({ words: 'Never at night.', by: 'user', noted: { at: NOW, isDay: false } })
  const ids = memories.order({ was: '- Never at night.', now: null })
  expect(kind('orders').entries.map(({ words }) => words)).toEqual(['Answer in two sentences.'])
  notes.undo(ids)
  memories.order({ was: '- Never at night.', now: 'Never on a Sunday.' })
  expect(textOf('orders')).toBe('- Never on a Sunday.\n- Answer in two sentences.')
  // Also one under a heading that a hand made in the file.
  const other = memoryWith({ orders: '# Mine\n- Burmese' })
  other.memories.order({ was: '- Burmese', now: 'Burmese, always' })
  expect(other.textOf('orders')).toBe('# Mine\n- Burmese, always')
})

// ---- What changed lately ----

test('what changed lately says what it was, in which kind and who did it', () => {
  const { memories, notes, clock, all } = memoryWith({
    memory: `# The owner decided\n- 2026-12-28 7:40 PM: Sort by the newest\n\n# Shop\n- Port 4100`,
    todo: '# The order form\n- [ ] The API\n- [ ] The mail',
    'plans/form': 'The form.',
  })
  notes.told('t', (todo) => todo)
  notes.change({ turnId: 't', askedAt: null }, 'memory', [{ old: '- Port 4100', new: '', under: '' }])
  clock.now += MINUTE
  memories.change({
    ...{ note: 'memory', under: 'The owner decided' },
    ...{ was: '- 2026-12-28 7:40 PM: Sort by the newest', now: 'Sort by the oldest' },
  })
  clock.now += MINUTE
  memories.change({ note: 'todo', under: '', was: '# The order form', now: null })
  clock.now += MINUTE
  memories.change({ note: 'plans/form', under: '', was: 'The form.', now: null })
  clock.now += MINUTE
  memories.order({ was: null, now: 'Burmese' })
  expect(
    all().lately.map(({ where, was, now, byUser, steps, note }) => [note, where, was, now, byUser, steps]),
  ).toEqual([
    ['orders', 'Your orders', null, 'Burmese', true, 0],
    ['plans/form', 'Plans', 'form', null, true, 0],
    ['todo', 'Todo list', 'The order form', null, true, 2],
    ['memory', 'You decided', 'Sort by the newest', 'Sort by the oldest', true, 0],
    ['memory', 'Shop', 'Port 4100', null, false, 0],
  ])
  // Each of them comes back alone, as it was.
  const { rev } = all()
  for (const { ids } of all().lately) notes.undo(ids)
  expect(all().rev).toBeGreaterThan(rev)
  expect([notes.memory, notes.todo, notes.plan('form'), notes.orders]).toEqual([
    '# The owner decided\n- 2026-12-28 7:40 PM: Sort by the newest\n\n# Shop\n- Port 4100',
    '# The order form\n- [ ] The API\n- [ ] The mail',
    'The form.',
    '',
  ])
})

test('what is another one only in what they do not read of it else shows all of that', () => {
  const { notes, all, clock } = memoryWith({
    memory: '# Facts\n- 2026-12-20: The shop moved',
    todo: '# Shop\n- [ ] The form (a1b2c3d4)',
  })
  const by = { turnId: 't', askedAt: null }
  notes.told('t', (todo) => todo)
  notes.change(by, 'memory', [{ old: '2026-12-20', new: '2026-12-21', under: '' }])
  clock.now += MINUTE
  notes.edit('todo', { under: 'Shop', was: '- [ ] The form (a1b2c3d4)', now: '- [ ] The form (b2c3d4e5)' })
  expect(all().lately.map(({ was, now }) => [was, now])).toEqual([
    ['The form (a1b2c3d4)', 'The form (b2c3d4e5)'],
    ['2026-12-20: The shop moved', '2026-12-21: The shop moved'],
  ])
})
