import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { BotNotes, type NoteEdit, noteNamed, ORDERS_LETTERS, type SaidThen } from '../src/bot-notes.ts'
import { type NoteChange, type Twin, UNKNOWN } from '../src/note-entries.ts'
import { type NoteChangeRow, Store } from '../src/store.ts'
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
    edit: (name: string, one: Partial<NoteChange>, twin: Twin | null = null) =>
      notes.edit(name, { under: '', was: null, now: null, ...one }, twin),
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

test('the same words under two headings are each from whom they are, and stay that below another one', () => {
  const { bot, edit, notes, clock, again, textOf } = notesWith({ memory: `${MEMORY}\n\n# Shop\n- It closes at six.` })
  const words = '- I have two shops.'
  edit('memory', { under: 'Facts', now: words })
  const mine = clock.now
  clock.now += MINUTE
  bot('memory', [{ new: words, under: 'Shop' }])
  const whose = (its = notes) =>
    its.standing('memory').flatMap(({ title, entries }) => {
      const one = entries.find(({ text }) => text === words)
      return one ? [[title, one.from?.by, one.from?.theirs, one.twin]] : []
    })
  const each = [
    ['Facts', 'user', mine, null],
    ['Shop', 'bot', null, null],
  ]
  expect([whose(), whose(again())]).toEqual([each, each])
  // So the bot takes back its own, and not theirs.
  clock.now += MINUTE
  bot('memory', [{ old: `# Shop\n${words}`, new: '# Shop' }])
  expect(() => bot('memory', [{ old: words }])).toThrow('the owner wrote this')

  // One that only moves is no other one, whoever looks at it later.
  clock.now += MINUTE
  bot('memory', [{ old: words }, { new: words, under: 'Shop' }])
  expect([whose(), whose(again())]).toEqual(Array(2).fill([['Shop', 'user', mine, null]]))
  expect(() => bot('memory', [{ old: words }])).toThrow('the owner wrote this')
  expect(textOf('memory')).toContain(`# Shop\n${words}`)
})

test('what is left of two that read the same is still known, and what comes there once more is a new one', () => {
  const { bot, edit, from, clock, again } = notesWith({ memory: MEMORY })
  const words = '- I have two shops.'
  edit('memory', { under: 'Facts', now: words })
  const mine = clock.now
  clock.now += MINUTE
  bot('memory', [{ old: words, new: `${words}\n${words}` }])
  edit('memory', { under: 'Facts', was: words }, { nth: 0, of: 2 })
  expect([from('memory', 'two shops'), from('memory', 'two shops', again())]).toEqual(
    Array(2).fill(expect.objectContaining({ noted: expect.any(Number) })),
  )
  edit('memory', { under: 'Facts', was: words })
  clock.now += MINUTE
  bot('memory', [{ new: words, under: 'Facts' }], 'Two shops, as I said')
  for (const its of [undefined, again()])
    expect(from('memory', 'two shops', its)).toMatchObject({ noted: clock.now, by: 'said', theirs: null })
  expect(clock.now).toBeGreaterThan(mine)
})

test('of each entry that stands it stays known from whom it is, however long ago that was', () => {
  const { bot, edit, notes, clock, again, store } = notesWith({ memory: MEMORY })
  edit('memory', { under: 'Facts', now: '- I have two shops.' })
  bot('memory', [{ new: 'I have two shops.', under: 'The owner decided' }])
  const whose = (its: BotNotes) =>
    its.standing('memory').map(({ entries }) => entries.find(({ text }) => text.includes('two shops'))?.from?.by)
  clock.now += MINUTE
  edit('memory', { under: 'Facts', was: '- The mail goes out at night.' })
  clock.now += 40 * DAY
  notes.tidy()
  expect(store.noteChanges({})).toHaveLength(2)
  expect([whose(notes), whose(again())]).toEqual(Array(2).fill(['bot', 'user']))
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

test('beside a passage each entry stays one of its own, whoever adds it and whatever comes back', () => {
  const memory = '# Facts\nThe shop opens at nine\n\nThe bakery is next door'
  const { bot, edit, from, notes, textOf } = notesWith({ memory })
  const words = () => notes.standing('memory').flatMap(({ entries }) => entries.map(({ text }) => text))
  const old = ['The shop opens at nine', 'The bakery is next door']
  const mine = edit('memory', { under: 'Facts', now: '- I have two shops.' })
  expect(words()).toEqual(['- I have two shops.', ...old])
  expect([from('memory', 'two shops')?.by, from('memory', 'opens at nine')]).toEqual(['user', null])
  // So their own words alone are theirs, and the bot goes on with the passage below them.
  bot('memory', [{ old: 'opens at nine', new: 'opens at ten' }])
  bot('memory', [{ old: 'opens at ten', new: 'opens at nine' }])
  notes.undo(mine)
  expect(textOf('memory')).toBe(memory)
  bot('memory', [{ new: 'They like tea.', under: 'Facts' }])
  expect(words()).toEqual(['- They like tea.', ...old])

  // One that goes and comes back stays apart from it as well.
  const other = notesWith({ memory: '# Facts\n- The shop runs on port 4100.\n\nThe bakery is next door.' })
  const gone = other.edit('memory', { under: 'Facts', was: '- The shop runs on port 4100.' })
  other.notes.undo(gone)
  expect(other.textOf('memory')).toBe('# Facts\n- The shop runs on port 4100.\n\nThe bakery is next door.')
})

test('what stands further in stays with what it stands below', () => {
  const memory = '# Facts\n\n  - The shop runs on port 4100.\n  - The bakery has none.\n- The mail goes out at night.'
  const added = '# Facts\n\n  - The shop runs on port 4100.\n  - The bakery has none.\n- I have two shops.\n- The mail'
  const { bot, edit, notes, textOf } = notesWith({ memory })
  const mine = edit('memory', { under: 'Facts', now: '- I have two shops.' })
  expect(textOf('memory')).toBe(`${added} goes out at night.`)
  notes.undo(mine)
  expect(textOf('memory')).toBe(memory)
  bot('memory', [{ new: 'They like tea.', under: 'Facts' }])
  expect(textOf('memory')).toBe(`${added.replace('I have two shops', 'They like tea')} goes out at night.`)
})

test('what the user wrote with empty lines in it is theirs like any other, and can be taken back', () => {
  const { bot, edit, from, notes, textOf, clock } = notesWith({ memory: MEMORY })
  const now = '- The shop has a key.\n\n\n\n  Ask at the door for it.  '
  const ids = edit('memory', { under: 'Facts', now })
  expect(textOf('memory')).toContain('# Facts\n- The shop has a key.\n\n  Ask at the door for it.\n- The shop runs')
  expect(from('memory', 'has a key')).toMatchObject({ by: 'user', theirs: BEGAN })
  expect(notes.lately()[0]).toMatchObject({ byUser: true, ids })
  // Asked twice it is there once.
  expect(edit('memory', { under: 'Facts', now })).toEqual([])
  clock.now += MINUTE
  expect(() => bot('memory', [{ old: 'Ask at the door for it.', new: 'It is lost.' }])).toThrow('the owner wrote this')
  const was = '- The shop has a key.\n\n  Ask at the door for it.'
  const worded = edit('memory', { under: 'Facts', was, now: '- The shop has two keys.\n\n\n  Ask there.' })
  expect(from('memory', 'two keys')).toMatchObject({ by: 'user', theirs: clock.now })
  notes.undo(worded)
  notes.undo(ids)
  expect(textOf('memory')).toBe(MEMORY)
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

test('of goals with the same name that one goes that was pressed, and it comes back where it was', () => {
  const todo = '# Shop\n- [ ] The form\n\n# Mail\n- [ ] The letters\n\n# Shop\n- [ ] The cart\n- [x] The prices'
  const { edit, textOf, notes } = notesWith({ todo })
  const [first, , second] = notes.standing('todo').map(({ head }) => head?.twin ?? null)
  expect([first, second]).toEqual([
    { nth: 0, of: 2 },
    { nth: 1, of: 2 },
  ])
  // Who does not say which one takes none.
  expect(() => edit('todo', { was: '# Shop' })).toThrow('changed since you saw it')
  const last = edit('todo', { was: '# Shop' }, second)
  expect(textOf('todo')).toBe('# Shop\n- [ ] The form\n\n# Mail\n- [ ] The letters')
  // By now there is one of them, so nobody can tell whether it is the one that was seen.
  expect(() => edit('todo', { was: '# Shop' }, first)).toThrow('changed since you saw it')
  notes.undo(last)
  expect(textOf('todo')).toBe(todo)
  const upper = edit('todo', { was: '# Shop' }, first)
  expect(textOf('todo')).toBe('# Mail\n- [ ] The letters\n\n# Shop\n- [ ] The cart\n- [x] The prices')
  notes.undo(upper)
  expect(textOf('todo')).toBe(todo)
  notes.undo(edit('todo', { was: '# Shop', now: '# The other shop' }, second))
  expect(textOf('todo')).toBe(todo)
})

test('of steps that read the same that one is changed or goes that was pressed', () => {
  const todo = '# Shop\n- [x] Try it\n- [ ] The form\n- [ ] Try it\n\n# Shop\n- [ ] Try it'
  const { edit, textOf, notes } = notesWith({ todo })
  const twins = notes.standing('todo').flatMap(({ entries }) => entries.map(({ twin }) => twin?.nth ?? null))
  expect(twins).toEqual([0, null, 1, 2])
  const step = { under: 'Shop', was: '- [ ] Try it' }
  for (const [nth, left] of [
    [0, '# Shop\n- [ ] The form\n- [ ] Try it\n\n# Shop\n- [ ] Try it'],
    [1, '# Shop\n- [x] Try it\n- [ ] The form\n\n# Shop\n- [ ] Try it'],
    [2, '# Shop\n- [x] Try it\n- [ ] The form\n- [ ] Try it\n\n# Shop'],
  ] as const) {
    const gone = edit('todo', step, { nth, of: 3 })
    expect(textOf('todo')).toBe(left)
    notes.undo(gone)
    expect(textOf('todo')).toBe(todo)
  }
  edit('todo', { ...step, now: '- [ ] Try it on a phone' }, { nth: 2, of: 3 })
  expect(textOf('todo')).toBe(todo.replace(/Try it$/, 'Try it on a phone'))
})

test('a heading that the user takes out goes with what stands right below it, and no other heading does', () => {
  const todo = '# Todo\n\n## Shop\n- [ ] The form\n\n## Mail\n- [ ] The letters'
  const { edit, textOf, notes } = notesWith({ todo })
  const gone = edit('todo', { was: '# Todo' })
  expect(gone).toHaveLength(1)
  expect(textOf('todo')).toBe('## Shop\n- [ ] The form\n\n## Mail\n- [ ] The letters')
  notes.undo(gone)
  expect(textOf('todo')).toBe(todo)
  edit('todo', { was: '## Shop' })
  expect(textOf('todo')).toBe('# Todo\n\n## Mail\n- [ ] The letters')
})

test('what somebody ticked since stays ticked when its words are taken back', () => {
  const { bot, edit, textOf, notes } = notesWith({ todo: TODO })
  const step = { under: 'The new order form', was: '- [ ] The mail', now: '- [ ] The letters' }
  const ids = edit('todo', step)
  bot('todo', [{ old: '- [ ] The letters', new: '- [x] The letters' }])
  const back = notes.undo(ids)
  expect(textOf('todo')).toBe(TODO.replace('- [ ] The mail', '- [x] The mail'))
  bot('todo', [{ old: '- [x] The mail', new: '- [ ] The mail' }])
  notes.undo(back)
  expect(textOf('todo')).toBe(TODO.replace('- [ ] The mail', '- [ ] The letters'))
})

test('a plan with a long name is the same one by the name that it got', () => {
  const { notes, edit, textOf } = notesWith()
  const long = [`${'a'.repeat(59)} and more`, 'Order form for the web shop with the new prices and the QR code payment']
  for (const [n, name] of long.entries()) {
    notes.rewrite({ turnId: 't', askedAt: null }, noteNamed(name), `Plan ${n}`)
    const [made = ''] = notes.newestPlans()
    expect([notes.plan(made), notes.plan(name)]).toEqual([`Plan ${n}`, `Plan ${n}`])
    edit(`plans/${made}`, { was: `Plan ${n}`, now: 'Mine' })
    expect(notes.plans()).toHaveLength(1)
    expect(textOf(`plans/${made}`)).toBe('Mine')
    edit(`plans/${made}`, { was: 'Mine' })
    expect(notes.plans()).toEqual([])
  }
  // What only looks like one that was cut gets a name that a file can have.
  for (const name of ['-'.repeat(60), `../${'a'.repeat(57)}`, `${'a'.repeat(58)}./`]) {
    const made = () => notes.rewrite({ turnId: 't', askedAt: null }, `plans/${name}`, 'x')
    if (/a/.test(name)) made()
    else expect(made).toThrow('Give the plan a name')
  }
  for (const name of notes.plans()) expect(name).toMatch(/^a+$/)
})

test('a file that no plan is called like is none, and hides no other', () => {
  const { notes, edit } = notesWith({ 'plans/My plan': 'By hand.', 'plans/___': 'x', 'plans/form': 'The form.' })
  expect([notes.plans(), notes.newestPlans()]).toEqual([['form'], ['form']])
  expect(notes.index()).toContain('- Plan "form"')
  expect(notes.index()).not.toMatch(/My plan|___/)
  edit('plans/form', { was: 'The form.', now: 'Mine' })
  expect(notes.plan('form')).toBe('Mine')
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

test('a heading that a first entry of the user made stays while anything else stands below it', () => {
  const { bot, edit, notes, textOf, clock } = notesWith({ memory: MEMORY })
  const ids = edit('memory', { under: 'Shop', now: '- It closes at six.' })
  clock.now += MINUTE
  bot('memory', [{ new: 'It has two doors.', under: 'Shop' }])
  notes.undo(ids)
  expect(textOf('memory')).toBe(`${MEMORY}\n\n# Shop\n- It has two doors.`)
  // All of it that can be taken back is, so the same Undo says that there is no more.
  expect(() => notes.undo(ids)).toThrow('changed since you saw it')
  expect(textOf('memory')).toBe(`${MEMORY}\n\n# Shop\n- It has two doors.`)
  bot('memory', [{ old: '- It has two doors.' }])
  notes.undo(ids)
  expect(textOf('memory')).toBe(MEMORY)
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

test('however much the bot writes, what the user did and what was of them can be taken back', () => {
  const { bot, edit, notes, clock, textOf } = notesWith({ memory: MEMORY, todo: TODO, 'plans/form': 'The form.' })
  const mail = '- The mail goes out at night.'
  edit('memory', { under: 'Facts', was: mail })
  edit('todo', { under: 'The price list', now: '- [ ] The discount for friends' })
  edit('plans/form', { was: 'The form.', now: 'As I want it.' })
  clock.now += MINUTE
  bot('todo', [{ old: 'for friends', new: 'for good friends' }])
  bot('form', [{ old: 'As I want it.', new: 'As the bot wants it.' }])
  clock.now += MINUTE
  bot('form', [{ old: 'As the bot wants it.', new: 'In other words.' }])
  clock.now += MINUTE
  const many = Array.from({ length: 130 }, (_, n) => ({ new: `Number ${n} is so.`, under: 'Facts' }))
  bot('memory', many)

  const all = notes.lately()
  expect(all.filter(({ now }) => now?.includes('is so.'))).toHaveLength(100)
  const theirs = all.filter(({ now }) => !now?.includes('is so.'))
  expect(theirs.map(({ note, was, now, byUser }) => [note, was, now, byUser])).toEqual([
    ['plans/form', 'As I want it.', 'As the bot wants it.', false],
    ['todo', '- [ ] The discount for friends', '- [ ] The discount for good friends', false],
    ['memory', mail, null, true],
  ])
  const [plan, step, fact] = theirs
  clock.now += MINUTE
  // What the bot wrote there since is kept as well.
  const back = notes.undo(plan?.ids ?? [])
  expect(textOf('plans/form')).toBe('As I want it.')
  notes.undo(back)
  expect(textOf('plans/form')).toBe('In other words.')
  for (const one of [step, fact]) notes.undo(one?.ids ?? [])
  expect(textOf('todo')).toBe(`${TODO}\n- [ ] The discount for friends`)
  expect(textOf('memory')).toContain(mail)
})

test('of all that the bot changed only the newest is looked at, and whole, but all that is of the user', () => {
  const { store } = notesWith()
  const row = (minute: number, more: Partial<NoteChangeRow> = {}): NoteChangeRow => ({
    ...{ id: randomUUID(), at: BEGAN + minute * MINUTE, note: 'memory', under: 'Facts', turnId: 't', about: null },
    ...{ was: `Was so at ${minute}`, now: null },
    ...more,
  })
  const theirs = { was: { ...UNKNOWN, theirs: BEGAN }, now: null }
  store.keepNoteChanges([
    row(0, { id: 'mine', turnId: null }),
    row(1, { id: 'of them', note: 'todo', now: 'Another', about: theirs }),
    row(2, { id: 'too old' }),
    row(3, { id: 'worded anew', note: 'todo', now: 'Another' }),
    // Of a goal with its steps the last one that is looked at stands in the middle.
    ...Array.from({ length: 5 }, (_, n) => row(3, { id: `goal ${n}`, note: 'todo' })),
    ...Array.from({ length: 997 }, (_, n) => row(4 + n)),
  ])
  const shown = store.noteChangesToShow(BEGAN).map(({ id }) => id)
  expect(shown).toHaveLength(997 + 5 + 2)
  expect(shown.slice(-7)).toEqual(['goal 4', 'goal 3', 'goal 2', 'goal 1', 'goal 0', 'of them', 'mine'])
  expect(store.noteChangesToShow(BEGAN + 1_000 * MINUTE)).toHaveLength(1)
})

test('one of two that read the same is missed once it is gone', () => {
  const { bot, edit, notes, clock, textOf } = notesWith({
    memory: `${MEMORY}\n\n# Docs\n- The mail goes out at night.`,
  })
  edit('memory', { under: 'Facts', was: '- The mail goes out at night.' })
  clock.now += MINUTE
  const lately = () => notes.lately().map(({ under, was, now }) => [under, was, now])
  expect(lately()).toEqual([['Facts', '- The mail goes out at night.', null]])
  const words = '- The shop runs on port 4100.'
  bot('memory', [{ old: 'The shop runs', new: `The shop runs on port 4100.\n- The shop runs` }])
  expect(textOf('memory').split(words)).toHaveLength(3)
  clock.now += MINUTE
  bot('memory', [{ old: `${words}\n${words}`, new: words }])
  expect(lately()[0]).toEqual(['Facts', words, null])
  notes.undo(notes.lately()[0]?.ids ?? [])
  expect(textOf('memory').split(words)).toHaveLength(3)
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

test('of two that differ only in a sign the one that the user took out stays out', () => {
  const { bot, edit, clock, textOf } = notesWith({ memory: '# Facts\n- The tax is 15 %' })
  edit('memory', { under: 'Facts', was: '- The tax is 15 %', now: '- The tax is 1.5 %' })
  clock.now += MINUTE
  expect(() => bot('memory', [{ new: 'The tax is 15 %', under: 'Facts' }])).toThrow('the owner took this out')
  expect(textOf('memory')).toBe('# Facts\n- The tax is 1.5 %')
  // Theirs is there already, so writing it once more is nothing that they took out.
  expect(bot('memory', [{ new: 'The tax is 1.5 %.', under: 'Facts' }])).toContain('there')
  bot('memory', [{ old: '1.5 %', new: '15 %' }], 'The tax is 15 % after all')
  expect(textOf('memory')).toBe('# Facts\n- The tax is 15 %')
})

test('a step that the user took out does not come back with a tick', () => {
  const { bot, edit, clock, textOf } = notesWith({ todo: TODO })
  edit('todo', { under: 'The new order form', was: '- [ ] The screens (b2c3d4e5)' })
  clock.now += MINUTE
  const now = textOf('todo')
  const again = { new: '- [x] The screens (b2c3d4e5)', under: 'The new order form' }
  expect(() => bot('todo', [again])).toThrow('the owner took this out of your todo list themselves')
  expect(textOf('todo')).toBe(now)
  clock.now += MINUTE
  bot('todo', [again], 'The screens are done after all')
  expect(textOf('todo')).toContain('- [x] The screens (b2c3d4e5)')
})

test('a password that takes the place of a word beside its name is hidden, and no other line is touched', () => {
  const key = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789'
  const memory = `# Facts\n- The staging password: TBD\n- By hand: ${key}\n- The passcode is\n  not there yet`
  const { bot, textOf, store } = notesWith({ memory })
  bot('memory', [{ old: 'TBD', new: 'hunter2hunter2X' }])
  bot('memory', [{ old: 'not there yet', new: 'correct-horse-9' }])
  expect(textOf('memory')).toBe(
    `# Facts\n- The staging password: [hidden password]\n- By hand: ${key}\n- The passcode is\n  [hidden password]`,
  )
  expect(JSON.stringify(store.noteChanges({}))).not.toMatch(/hunter2|correct-horse/)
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
