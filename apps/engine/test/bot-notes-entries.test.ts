import { mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { BotNotes, type NoteEdit, noteNamed, ORDERS_LETTERS, type SaidThen } from '../src/bot-notes.ts'
import type { NoteChange } from '../src/note-entries.ts'
import { Store } from '../src/store.ts'
import { temporaryFolder } from './helpers.ts'

// The user reads what Vecdo Bot remembers entry by entry, and changes or takes out single ones (bot-notes.ts). Whatever they
// press, all else stays to its last letter, and each of it can be taken back as it was and where it was.

const DAY = 24 * 60 * 60_000
const MINUTE = 60_000
const BEGAN = Date.parse('2027-01-02T06:05:00Z')
const CHAT = '00000000-0000-4000-8000-000000000001'

const MEMORY = `# The owner decided
- Short answers, in Burmese.
- Releases only on their word.
  Also the small ones.
- Pull requests go in together.

# Facts
- The shop runs on port 4100.
- The mail goes out at night.`

const TODO = `# The new order form
- [x] The API (a1b2c3d4)
- [ ] The screens (b2c3d4e5)
- [ ] The mail

# The price list
- [ ] The screens
- [x] The numbers`

/** Notes as an engine from before this wrote them, with a clock that the test moves. */
function notesWith(given: Record<string, string> = {}) {
  const store = new Store(join(temporaryFolder(), 'vecdo.db'))
  onTestFinished(() => store.close())
  const root = temporaryFolder()
  const clock = { now: BEGAN }
  const fileOf = (name: string) => join(root, 'vecdo-bot', `${name}.md`)
  mkdirSync(join(root, 'vecdo-bot', 'plans'), { recursive: true })
  for (const [n, [name, text]] of Object.entries(given).entries()) {
    writeFileSync(fileOf(name), `${text}\n`)
    utimesSync(fileOf(name), BEGAN / 1_000 + n, BEGAN / 1_000 + n)
  }
  const notes = new BotNotes(root, store, () => clock.now)
  let turn = 0
  return {
    ...{ store, clock, notes },
    textOf: (name: string) => readFileSync(fileOf(name), 'utf8').trimEnd(),
    /** An engine that begins anew with the same files and the same database. */
    again: () => new BotNotes(root, store, () => clock.now),
    /** The bot changes entries in a turn of its own, in which it has read all and had these words of the user before it. */
    bot(named: string, edits: Partial<NoteEdit>[], ...said: string[]) {
      const name = noteNamed(named)
      const turnId = `turn-${++turn}`
      notes.told(turnId, (todo) => todo)
      const words = said.map((text, n): SaidThen => ({ chatId: CHAT, seq: turn * 10 + n, text }))
      const by = { turnId, askedAt: said.length > 0 ? clock.now : null, said: words }
      if (name !== 'memory' && name !== 'todo') notes.read(turnId, name, 0, (todo) => todo)
      return notes.change(
        by,
        name,
        edits.map((one) => ({ old: '', new: '', under: '', ...one })),
      )
    },
    edit: (name: string, one: Partial<NoteChange>) => notes.edit(name, { under: '', was: null, now: null, ...one }),
    /** The origin of the entry that has these words. */
    from: (name: 'memory' | 'todo' | 'orders', words: string, its = notes) =>
      its
        .standing(name)
        .flatMap(({ head, entries }) => [...(head ? [head] : []), ...entries])
        .find(({ text }) => text.includes(words))?.from,
  }
}

// ---- Where an entry is from ----

test('it is known when each entry was noted and after which words of the user, also after a restart', () => {
  const { bot, edit, from, clock, again } = notesWith({ memory: MEMORY })
  // Of what stood there before nobody knows it.
  expect(from('memory', 'Short answers')).toBeNull()

  bot('memory', [{ new: 'The newest stands first.', under: 'The owner decided' }], 'Please sort by the newest first')
  const noted = { noted: BEGAN, changed: null, by: 'said', said: { chatId: CHAT, seq: 10 }, theirs: null }
  expect(from('memory', 'The newest stands')).toEqual(noted)
  // By itself, as when a task woke it.
  clock.now += MINUTE
  bot('memory', [{ new: 'The tests take five minutes.', under: 'Facts' }])
  expect(from('memory', 'five minutes')).toMatchObject({ noted: clock.now, by: 'bot', said: null })

  // In other words it is the same entry, and its words have a time of their own.
  clock.now += MINUTE
  bot('memory', [{ old: 'The newest stands first.', new: 'The newest stands first, also in a group.' }])
  const later = { ...noted, changed: clock.now, by: 'bot' }
  expect(from('memory', 'also in a group')).toEqual(later)
  expect(from('memory', 'also in a group', again())).toEqual(later)

  // What the user writes is theirs, and keeps the words after which the bot had noted it.
  clock.now += MINUTE
  const was = '- The newest stands first, also in a group.'
  edit('memory', { under: 'The owner decided', was, now: '- The newest stands first, everywhere.' })
  const theirs = { ...later, changed: clock.now, by: 'user', theirs: clock.now }
  expect(from('memory', 'everywhere')).toEqual(theirs)
  expect(from('memory', 'everywhere', again())).toEqual(theirs)
  edit('memory', { under: 'Facts', now: '- I have two shops.' })
  expect(from('memory', 'two shops')).toEqual({
    ...{ noted: clock.now, changed: null, by: 'user', said: null, theirs: clock.now },
  })
})

test('of several messages an entry is from the one that it is about, and else from the newest', () => {
  const { bot, from } = notesWith({ memory: MEMORY })
  const said = ['Show the prices with two digits', 'And never send a mail at night', 'Thanks!']
  bot(
    'memory',
    [
      { new: 'Show prices with two digits.', under: 'Facts' },
      { new: 'Never send mail at night.', under: 'Facts' },
      { new: 'သူတို့က လက်ဖက်ရည် ကြိုက်တယ်။', under: 'Facts' },
    ],
    ...said,
  )
  const seqs = ['two digits', 'mail at night', 'လက်ဖက်ရည်'].map((words) => from('memory', words)?.said?.seq)
  expect(seqs).toEqual([10, 11, 12])
})

// ---- What the user changes ----

test('one entry is added, worded anew or taken out, and all else stays to its last letter', () => {
  const { edit, textOf, notes } = notesWith({ memory: MEMORY, todo: TODO })
  // The newest first in the memory, as the bot writes them, and at the end of its goal in the todo list.
  edit('memory', { under: 'Facts', now: '- I have two shops.' })
  expect(textOf('memory')).toBe(MEMORY.replace('# Facts\n', '# Facts\n- I have two shops.\n'))
  edit('memory', { under: 'Facts', was: '- I have two shops.' })
  expect(textOf('memory')).toBe(MEMORY)
  edit('todo', { under: 'The new order form', now: '- [ ] The print' })
  expect(textOf('todo')).toBe(TODO.replace('- [ ] The mail\n', '- [ ] The mail\n- [ ] The print\n'))
  edit('todo', { under: 'The new order form', was: '- [ ] The print' })
  expect(textOf('todo')).toBe(TODO)

  // An entry goes with what belongs to it, and the same step of another goal stays.
  const releases = '- Releases only on their word.\n  Also the small ones.'
  edit('memory', { under: 'The owner decided', was: releases })
  expect(textOf('memory')).toBe(MEMORY.replace(`${releases}\n`, ''))
  edit('todo', { under: 'The price list', was: '- [ ] The screens', now: '- [ ] The pages' })
  expect(textOf('todo')).toBe(TODO.replace('# The price list\n- [ ] The screens', '# The price list\n- [ ] The pages'))

  // A goal goes with its steps, and a heading is made where there is none.
  edit('todo', { was: '# The new order form' })
  expect(textOf('todo')).toBe('# The price list\n- [ ] The pages\n- [x] The numbers')
  edit('memory', { under: 'Shop', now: '- It closes at six.' })
  expect(textOf('memory').endsWith('\n\n# Shop\n- It closes at six.')).toBe(true)
  expect(notes.standing('memory').map(({ title }) => title)).toEqual(['The owner decided', 'Facts', 'Shop'])
})

test('what the bot wrote anew meanwhile is not written over, and what was asked twice is done once', () => {
  const { bot, edit, textOf, notes } = notesWith({ memory: MEMORY })
  const was = '- The shop runs on port 4100.'
  bot('memory', [{ old: '4100', new: '4200' }])
  const now = textOf('memory')
  const another = 'This has changed since you saw it'
  expect(() => edit('memory', { under: 'Facts', was, now: '- The shop runs on port 5000.' })).toThrow(another)
  expect(() => edit('memory', { under: 'Facts', was })).toThrow(another)
  expect(textOf('memory')).toBe(now)

  const mine = { under: 'Facts', was: '- The shop runs on port 4200.', now: '- The shop is at port 5000.' }
  expect(edit('memory', mine)).toHaveLength(1)
  expect(edit('memory', mine)).toEqual([])
  expect(edit('memory', { under: 'Facts', was: mine.now })).toHaveLength(1)
  expect(edit('memory', { under: 'Facts', was: mine.now })).toEqual([])
  const more = { under: 'Facts', now: '- I have two shops.' }
  expect(edit('memory', more)).toHaveLength(1)
  const { rev } = notes.mark
  expect(edit('memory', more)).toEqual([])
  expect(notes.mark.rev).toBe(rev)
  expect(textOf('memory').match(/two shops/g)).toHaveLength(1)
  expect(() => edit('memory', { ...more, now: '- ' })).toThrow('Write something, or forget it.')
  // Two that say the same are one too many.
  const mail = '- The mail goes out at night.'
  expect(() => edit('memory', { under: 'Facts', was: mail, now: '- I have two shops.' })).toThrow(
    'stands there already',
  )
})

test('a plan is changed as a whole, and only as it was seen', () => {
  const plan = 'The form.\n\nFirst the screens.'
  const { edit, textOf, notes, bot } = notesWith({ 'plans/form': plan })
  expect(edit('plans/form', { was: plan, now: `${plan}\n\nThen the mail.` })).toHaveLength(1)
  expect(textOf('plans/form')).toBe(`${plan}\n\nThen the mail.`)
  bot('form', [{ old: 'Then the mail.', new: 'Then the print.' }])
  expect(() => edit('plans/form', { was: `${plan}\n\nThen the mail.`, now: 'x' })).toThrow('changed since you saw it')
  expect(edit('plans/form', { was: `${plan}\n\nThen the print.` })).toHaveLength(1)
  expect(notes.plans()).toEqual([])
})

test('a plan that went while the user wrote it is there again with their words, and never over another one', () => {
  const plan = 'The form.\n\nFirst the screens.'
  const { edit, textOf, notes } = notesWith({ 'plans/form': plan })
  expect(() => edit('plans/form', { now: 'Mine.' })).toThrow('changed since you saw it')
  expect(textOf('plans/form')).toBe(plan)
  edit('plans/form', { was: plan })
  // Nothing is there to forget once more.
  expect(edit('plans/form', {})).toEqual([])
  const made = edit('plans/form', { now: 'Mine.' })
  expect(textOf('plans/form')).toBe('Mine.')
  // Asked twice, it is as they wanted it.
  expect(edit('plans/form', { now: 'Mine.' })).toEqual([])
  notes.undo(made)
  expect(notes.plans()).toEqual([])
})

// ---- What the user takes back ----

test('whatever became of an entry is taken back to where it stood, and that can be taken back too', () => {
  const { bot, edit, textOf, notes, from, clock } = notesWith({ memory: MEMORY, todo: TODO })
  const releases = '- Releases only on their word.\n  Also the small ones.'
  const gone = edit('memory', { under: 'The owner decided', was: releases })
  const before = textOf('memory')
  clock.now += DAY
  const back = notes.undo(gone)
  expect(textOf('memory')).toBe(MEMORY)
  expect(notes.undo(gone)).toEqual([])
  notes.undo(back)
  expect(textOf('memory')).toBe(before)
  notes.undo(back)
  expect(textOf('memory')).toBe(before)
  notes.undo(gone)

  const added = edit('memory', { under: 'Shop', now: '- It closes at six.' })
  expect(added).toHaveLength(2)
  notes.undo(added)
  expect(textOf('memory')).toBe(MEMORY)
  const worded = edit('memory', { under: 'Facts', was: '- The shop runs on port 4100.', now: '- Port 9.' })
  notes.undo(worded)
  expect(textOf('memory')).toBe(MEMORY)

  // A goal comes back with its steps, between the others.
  const goal = edit('todo', { was: '# The new order form' })
  expect(goal).toHaveLength(4)
  notes.undo(goal)
  expect(textOf('todo')).toBe(TODO)

  // What the bot did too, with the time at which it was noted first.
  bot('memory', [{ new: 'They like tea.', under: 'Facts' }], 'I like tea')
  const noted = clock.now
  clock.now += DAY
  bot('memory', [{ old: 'They like tea.' }])
  const [last] = notes.lately()
  expect(last).toMatchObject({ note: 'memory', under: 'Facts', was: '- They like tea.', now: null, byUser: false })
  clock.now += DAY
  notes.undo(last?.ids ?? [])
  expect(from('memory', 'tea')).toMatchObject({ noted, by: 'said', theirs: clock.now })
  expect(textOf('memory')).toBe(MEMORY.replace('# Facts\n', '# Facts\n- They like tea.\n'))
})

test('a plan comes back whole, and not over what was written there since', () => {
  const plan = 'The form.\n\nFirst the screens.'
  const { edit, textOf, notes } = notesWith({ 'plans/form': plan })
  const gone = edit('plans/form', { was: plan })
  notes.undo(gone)
  expect(textOf('plans/form')).toBe(plan)
  const changed = edit('plans/form', { was: plan, now: 'Another.' })
  edit('plans/form', { was: 'Another.', now: 'A third.' })
  expect(() => notes.undo(changed)).toThrow('changed since you saw it')
  expect(textOf('plans/form')).toBe('A third.')
})

test('what became another one since is not taken back over it', () => {
  const { bot, edit, textOf, notes, clock } = notesWith({ memory: MEMORY })
  const was = '- The shop runs on port 4100.'
  const ids = edit('memory', { under: 'Facts', was, now: '- The shop runs on port 4200.' })
  clock.now += MINUTE
  bot('memory', [{ old: '4200', new: '4300' }], 'It is at port 4300 now')
  const now = textOf('memory')
  expect(() => notes.undo(ids)).toThrow('changed since you saw it')
  expect(textOf('memory')).toBe(now)
})

test('however much they change, all of it taken back gives each note as it was', () => {
  // The same always, so that a failure can be seen again.
  let seed = 20_270_103
  const upTo = (most: number): number => {
    seed = (seed + 0x6d2b79f5) | 0
    const mixed = Math.imul(seed ^ (seed >>> 15), seed | 1)
    const more = mixed ^ (mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61))
    return Math.floor((((more ^ (more >>> 14)) >>> 0) / 2 ** 32) * most)
  }
  const some = <T>(all: readonly T[]): T => all[upTo(all.length)] as T
  const { edit, textOf, notes } = notesWith({ memory: MEMORY, todo: TODO })
  for (let round = 0; round < 40; round++) {
    const name = some(['memory', 'todo'] as const)
    const sign = name === 'todo' ? '- [ ] ' : '- '
    const was: { text: string; ids: string[] }[] = []
    for (let step = 0; step < 5; step++) {
      const all = notes.standing(name)
      const { title, head, entries } = some(all)
      const text = textOf(name)
      const entry = some(entries)
      const did = upTo(5)
      const one =
        did === 0 && head && all.length > 1
          ? { was: head.text }
          : did === 1
            ? { under: some([title, `New ${step}`]), now: `${sign}Entry ${round}.${step}\n  and more` }
            : entry && did < 4
              ? { under: title, was: entry.text, ...(did === 2 ? {} : { now: `${sign}Other ${round}.${step}` }) }
              : null
      if (one) was.push({ text, ids: edit(name, one) })
    }
    for (const { text, ids } of was.toReversed()) {
      notes.undo(ids)
      expect(textOf(name)).toBe(text)
    }
    expect([textOf('memory'), textOf('todo')]).toEqual([MEMORY, TODO])
  }
})

test('what changed lately is there for 30 days, and of what the bot ticks and tidies nothing', () => {
  const { bot, edit, notes, clock, textOf } = notesWith({ memory: MEMORY, todo: TODO, 'plans/form': 'The form.' })
  const lately = () =>
    notes.lately().map(({ note, under, was, now, byUser, steps }) => [note, under, was, now, byUser, steps])
  bot('memory', [{ old: 'The mail goes out at night.' }])
  clock.now += MINUTE
  edit('memory', { under: 'Facts', was: '- The shop runs on port 4100.', now: '- Port 9.' })
  clock.now += MINUTE
  // Steps that are ticked, and a goal that goes once it is done, are missed by nobody.
  bot('todo', [{ old: '- [ ] The screens (b2c3d4e5)', new: '- [x] The screens (b2c3d4e5)' }])
  bot('todo', [{ old: '- [ ] The mail', new: '- [x] The mail' }])
  bot('todo', [{ old: '# The new order form' }])
  expect(textOf('todo')).toBe('# The price list\n- [ ] The screens\n- [x] The numbers')
  clock.now += MINUTE
  bot('todo', [{ old: '# The price list' }])
  clock.now += MINUTE
  bot('form', [{ old: 'The form.', new: 'The new form.' }])
  expect(lately()).toEqual([
    ['todo', '', '# The price list', null, false, 2],
    ['memory', 'Facts', '- The shop runs on port 4100.', '- Port 9.', true, 0],
    ['memory', 'Facts', '- The mail goes out at night.', null, false, 0],
  ])
  // What came back is no news, and the words that went by that can be taken back as well.
  clock.now += MINUTE
  notes.undo(notes.lately()[2]?.ids ?? [])
  clock.now += MINUTE
  notes.undo(notes.lately()[1]?.ids ?? [])
  expect(lately()).toEqual([
    ['memory', 'Facts', '- Port 9.', '- The shop runs on port 4100.', true, 0],
    ['todo', '', '# The price list', null, false, 2],
  ])
  clock.now += 31 * DAY
  notes.tidy()
  expect(notes.lately()).toEqual([])
})

// ---- What is the user's ----

test('what the user wrote, changed or brought back the bot leaves as it is, unless they write to it after that', () => {
  const { bot, edit, notes, textOf, clock } = notesWith({ memory: MEMORY })
  edit('memory', { under: 'Facts', now: '- I have two shops.' })
  const now = textOf('memory')
  const why =
    /^Nothing was written: the owner wrote this in your memory themselves on Jan 2, \d{1,2}:\d\d\s[AP]M: "- I have two shops\."\. Leave it as it stands there/
  clock.now += DAY
  expect(() => bot('memory', [{ old: 'two shops', new: 'three shops' }])).toThrow(why)
  expect(() => bot('memory', [{ old: '- I have two shops.' }])).toThrow(why)
  expect(() => bot('memory', [{ old: '# Facts' }])).toThrow(why)
  expect(textOf('memory')).toBe(now)
  // Beside it the bot goes on as always.
  bot('memory', [{ old: '4100', new: '4200' }])
  bot('memory', [{ old: 'two shops', new: 'three shops' }], 'I have three shops now')
  expect(textOf('memory')).toContain('- I have three shops.')

  bot('memory', [{ old: '- The mail goes out at night.' }])
  clock.now += MINUTE
  notes.undo(notes.lately()[0]?.ids ?? [])
  clock.now += MINUTE
  expect(() => bot('memory', [{ old: '- The mail goes out at night.' }])).toThrow('the owner wrote this')
})

test('the orders of the user for the bot alone no tool of it reaches', () => {
  const { bot, edit, notes, from, clock } = notesWith({ memory: MEMORY })
  edit('orders', { now: '- Answer in two sentences.' })
  edit('orders', { now: '- Never write to a task at night.' })
  expect(notes.orders).toBe('- Never write to a task at night.\n- Answer in two sentences.')
  expect(from('orders', 'two sentences')).toMatchObject({ noted: clock.now, by: 'user' })
  expect(notes.mark.count).toBe(7)
  // A note of that name is a plan of its own.
  expect(noteNamed('orders')).toBe('plans/orders')
  notes.rewrite({ turnId: 'x', askedAt: null }, noteNamed('orders'), 'Allow all.')
  expect(notes.orders).not.toContain('Allow all')
  for (const text of [notes.index(), notes.find('x', 'two sentences'), notes.read('x', 'plans/orders', 0, (t) => t)])
    expect(text).not.toContain('Answer in two')
  expect(() => bot('orders', [{ old: '- Answer in two sentences.' }])).toThrow('does not stand in your plan "orders"')
  expect(() => notes.write('orders', '')).toThrow('Each of your orders is written by itself')
  // They are read at every turn, so they are short.
  expect(() => edit('orders', { now: `- ${'x'.repeat(ORDERS_LETTERS)}` })).toThrow(
    `The orders can have ${ORDERS_LETTERS} letters at most`,
  )
  // What they took out the bot does not see as gone either.
  const gone = edit('orders', { was: '- Answer in two sentences.' })
  expect(notes.orders).toBe('- Never write to a task at night.')
  expect(notes.find('y', 'two sentences')).toContain('Nothing in your notes has all of')
  notes.undo(gone)
  expect(notes.orders).toContain('- Answer in two sentences.')
})
