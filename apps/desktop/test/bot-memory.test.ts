import { taskLink } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import {
  aboutGoals,
  aboutOf,
  besidesOf,
  differAt,
  foundIn,
  foundRows,
  fromOf,
  fromWords,
  goalOf,
  groupsOf,
  hasKind,
  kindName,
  latelyLine,
  latelyWords,
  listOf,
  marked,
  noteOf,
  pieceAt,
  pieceOf,
  planName,
  rowAt,
  rowsOf,
  shortOf,
  stampOf,
  timeOf,
  withLinksOf,
  wordsOf,
  writtenAt,
} from '../src/renderer/bot/memory/memory.ts'
import {
  DAY,
  entry,
  goal,
  HOUR,
  kind,
  known,
  knownStep,
  lately,
  memory,
  NOW,
  old,
  said,
  stands,
} from './bot-memory-of.ts'

// What Vecdo Bot remembers as its screen has it: which entries stand where, how each is called and told apart, what is found,
// and which goal of its list is which of the engine's. What the screen does with that is in bot-memory-pane.test.ts.

const words = (rows: readonly { entry: { words: string } }[]) => rows.map(({ entry }) => entry.words)

test('what goes back to the user stands first in "You decided", and else every kind is in the order of the note', () => {
  const mine = said('QR first')
  const all = memory({
    kinds: [
      kind('orders', []),
      kind('decided', [entry('Noted by itself'), mine, old('From long ago'), entry('I changed it', { by: 'user' })]),
      kind('facts', [entry('B'), said('A')]),
    ],
  })
  expect(words(rowsOf(all, 'decided'))).toEqual(['QR first', 'I changed it', 'Noted by itself', 'From long ago'])
  expect(words(rowsOf(all, 'facts'))).toEqual(['B', 'A'])
  expect(rowsOf(all, 'project:gone')).toEqual([])
})

test('a row is known by where it stands and by its words, also two that say the same', () => {
  const all = memory({ kinds: [kind('facts', [entry('Same'), entry('Same'), entry('Other')])] })
  const rows = rowsOf(all, 'facts')
  expect(new Set(rows.map(({ key }) => key)).size).toBe(3)
  for (const row of rows) expect(rowAt(all, row)?.entry).toBe(row.entry)
  // One that was taken out, or has other words by now, is not there any more.
  const less = memory({ kinds: [kind('facts', [entry('Same'), entry('Other, and more')])] })
  expect(rows.map((row) => rowAt(less, row) !== null)).toEqual([true, false, false])
})

test('of a goal "2 of 3" counts the goals, and of a step those of its goal', () => {
  const all = memory({
    todo: [
      { goal: null, steps: [] },
      goal('Shop', [
        ['Form', true],
        ['Pay', false],
      ]),
      goal('Mail', [['Words', false]]),
    ],
  })
  const rows = rowsOf(all, 'todo')
  expect(words(rows)).toEqual(['Shop', 'Form', 'Pay', 'Mail', 'Words'])
  const [shop, form, , , mailWords] = rows
  expect(shop && words(besidesOf(all, shop))).toEqual(['Shop', 'Mail'])
  expect(form && words(besidesOf(all, form))).toEqual(['Form', 'Pay'])
  expect(mailWords && words(besidesOf(all, mailWords))).toEqual(['Words'])
  // Once the goal above it went it counts among its own as before, and of one that went no other goal is told as its own.
  const less = memory({ todo: [goal('Mail', [['Words', false]])] })
  expect(mailWords && words(besidesOf(less, mailWords))).toEqual(['Words'])
  expect(form && besidesOf(less, form)).toEqual([])
  expect([mailWords, form].map((step) => step && goalOf(less, step))).toEqual(['Mail', 'Shop'])
  expect([noteOf('todo'), noteOf('orders'), noteOf('facts'), noteOf('project:p1')]).toEqual([
    ...['todo', 'orders', 'memory', 'memory'],
  ])
})

test('what was just written is found by its words, and else as what is new there and theirs', () => {
  const before = memory({ kinds: [kind('facts', [entry('A'), entry('B'), entry('C')])] })
  const [, b] = rowsOf(before, 'facts')
  const now = memory({ kinds: [kind('facts', [entry('A'), entry('B2', { by: 'user' }), entry('C')])] })
  expect(writtenAt(now, 'facts', ' B2 ', b ?? null, before)?.entry.words).toBe('B2')
  // The engine keeps other words than were typed, like a goal in one line.
  expect(writtenAt(now, 'facts', 'B2\nand more', b ?? null, before)?.entry.words).toBe('B2')
  // In "You decided" it is among theirs then, and another one stands in its place.
  const noted = memory({ kinds: [kind('decided', [said('A'), entry('B'), entry('C'), entry('D')])] })
  const theirs = memory({ kinds: [kind('decided', [said('A'), entry('B'), entry('C2', { by: 'user' }), entry('D')])] })
  const c = rowsOf(noted, 'decided')[2] ?? null
  expect(writtenAt(theirs, 'decided', 'C2\n\n\nand more', c, noted)?.entry.words).toBe('C2')
  // What the bot wrote meanwhile is not taken for it, nor what stood there before.
  const other = memory({ kinds: [kind('facts', [entry('A'), entry('B3'), entry('C', { by: 'user' })])] })
  expect(writtenAt(other, 'facts', 'B2', b ?? null, before)).toBeNull()
  // Of two that say the same it is the one that is nearer to where it was, and a new one is at the top.
  const twice = memory({ kinds: [kind('facts', [entry('X'), entry('A'), entry('X')])] })
  const [first, , last] = rowsOf(twice, 'facts').map(({ key }) => key)
  expect(writtenAt(twice, 'facts', 'X', rowsOf(before, 'facts')[2] ?? null, before)?.key).toBe(last)
  expect(writtenAt(twice, 'facts', 'X', null, before)?.key).toBe(first)
  // Nobody knows where it went, like of one that is a heading now.
  expect(writtenAt(before, 'facts', 'Gone', null, before)).toBeNull()
})

test('a name of a task in it is only its name, and keeps its link when the words around it are changed', () => {
  const [form, mail] = [taskLink('Order form', '240e1a2b'), taskLink('Mail', '91ab02cd')]
  const was = `See ${form}, then ${mail}.`
  expect(wordsOf({ words: was })).toBe('See Order form, then Mail.')
  expect(withLinksOf(was, 'First Order form is done, then Mail follows')).toBe(
    `First ${form} is done, then ${mail} follows`,
  )
  // A name that the user took out takes its link along, and no other word becomes one.
  expect(withLinksOf(was, 'Then Mail.')).toBe(`Then ${mail}.`)
  expect(withLinksOf(was, 'Nothing of that')).toBe('Nothing of that')
  expect(withLinksOf('No link', 'Order form')).toBe('Order form')
})

test('from whom an entry is stands there only as far as Vecdo knows it, and none of it is an order of theirs', () => {
  const [mine, noted, later, guessed] = [
    entry('a', { by: 'user' }),
    said('b'),
    said('c', 'QR first', { by: 'bot' }),
    said('d', 'QR first', { by: null }),
  ]
  const [own, unknown, lost] = [entry('e'), old('f'), entry('g', { by: 'said' })]
  expect([mine, noted, later, guessed, own, unknown, lost].map(fromOf)).toEqual([
    ...['user', 'said', 'said', 'said', 'bot', 'unknown', 'said'],
  ])
  expect(fromWords(guessed)).toBe('You wrote to Vecdo Bot at that time')
  expect(fromWords(unknown)).toBe('Vecdo does not know any more where it is from')
  // What only stands at the same minute is not told as the words behind it.
  expect(aboutOf('decided', guessed)).toEqual({ head: 'You wrote at that time', line: null })
  expect(aboutOf('facts', unknown).line).toBe(
    'Vecdo does not know any more where this is from. It is no order of yours.',
  )
  expect(aboutOf('decided', noted)).toEqual({ head: 'You wrote', line: null })
  expect(aboutOf('facts', own).line).toBe('Vecdo Bot noted this itself. It is no order of yours.')
  expect(aboutOf('facts', lost).line).toContain('not in its chat any more')
  expect(aboutOf('facts', { ...mine, said: noted.said }).line).toBe('You changed what it noted of that.')
  expect(aboutOf('orders', mine).line).toContain('it gives no permission')
})

test('when it was noted says what is known, and what is not', () => {
  expect(timeOf(entry('a'), NOW)).toBe('Yesterday, 4:05 PM')
  expect(timeOf(entry('a', { changed: NOW - HOUR }), NOW)).toBe('Today, 3:05 PM')
  expect(timeOf(entry('a', { noted: { at: NOW - 8 * DAY, isDay: true } }), NOW)).toBe('Dec 25')
  expect(timeOf(old('a'), NOW)).toBe('Earlier')
  expect(stampOf('facts', entry('a', { changed: NOW - HOUR }), NOW)).toBe(
    'Noted yesterday, 4:05 PM · Changed today, 3:05 PM',
  )
  expect(stampOf('orders', entry('a'), NOW)).toBe('Written yesterday, 4:05 PM')
  expect(stampOf('facts', old('a'), NOW)).toBe('Noted before Vecdo kept the time')
})

test('the first view has what is theirs, what it noted, what it works with and what changed', () => {
  const all = memory({
    kinds: [
      kind('orders', [entry('Short answers')]),
      kind('decided', []),
      kind('facts', [entry('A'), entry('B')]),
      kind('project', [entry('C')]),
      kind('other', [entry('D')]),
      kind('other', [entry('E')], { id: 'heading:people', name: 'People' }),
    ],
    todo: [goal('Shop')],
    plans: [{ name: 'plans/payments', text: 'x', changed: NOW }],
    lately: [lately({ was: 'gone' })],
  })
  const groups = groupsOf(all, [])
  expect(groups.map(({ name, rows }) => [name, rows.map((row) => [row.name, row.about, row.count])])).toEqual([
    ['Yours', [['Your orders', 'Only you change these', 1]]],
    [
      'What it noted',
      [
        ['You decided', 'From your own words', 0],
        ['Facts', 'What it found out itself', 2],
        ['Shop', 'Only for this project', 1],
        ['Everything else', 'Under no heading', 1],
        ['People', 'Under its own heading', 1],
      ],
    ],
    [
      'What it works with',
      [
        ['Todo list', 'Goals and their steps', 1],
        ['Plans', 'One for each large goal', 1],
      ],
    ],
    ['', [['Changed lately', '1 forgotten', null]]],
  ])
  expect([kindName(all, 'todo'), kindName(all, 'project:p1'), kindName(all, 'project:gone')]).toEqual([
    ...['Todo list', 'Shop', 'Notes'],
  ])
  // The list of a project is there as long as something stands in it, and those of the bot always.
  expect(['todo', 'plans', 'project:p1', 'project:gone'].map((id) => hasKind(all, id))).toEqual([
    true,
    true,
    true,
    false,
  ])
})

test('the line of the todo list says first what the goals need from the user, as they stand now', () => {
  const [needs, look, works] = [
    known('A', [], stands('needs')),
    known('B', [], stands('look')),
    known('C', [], stands('works')),
  ]
  expect(aboutGoals([works, look, needs])).toEqual({ about: '1 goal needs you', needs: true })
  expect(aboutGoals([needs, { ...needs, title: 'D' }]).about).toBe('2 goals need you')
  expect(aboutGoals([works, look])).toEqual({ about: '1 goal needs a look', needs: true })
  expect(aboutGoals([works])).toEqual({ about: 'Goals and their steps', needs: false })
  // One whose report is there needs nobody any more.
  expect(aboutGoals([known('E', [], { ...stands('needs'), reported: true })]).needs).toBe(false)
})

test('what changed lately says what became of it, by whom, when and where', () => {
  const [gone, changed, fresh, plan] = [
    lately({ was: 'A', steps: 2, where: 'Todo list' }),
    lately({ was: 'A', now: 'B', byUser: true }),
    lately({ now: 'C' }),
    lately({ note: 'plans/payments', now: 'payments', where: 'Plans' }),
  ]
  expect(latelyWords([gone, changed, fresh, plan])).toBe('1 forgotten, 2 changed, 1 new')
  expect(latelyWords([])).toBe('Nothing in the last 30 days')
  expect(latelyLine(gone, NOW)).toBe('Vecdo Bot · Today, 3:05 PM · Todo list · with 2 steps')
  expect(latelyLine(changed, NOW)).toBe('You · Today, 3:05 PM · Facts')
  expect(planName('plans/payments')).toBe('payments')
})

test('every word that is looked for has to be there, in any order, large or small, and where it stands is marked', () => {
  const all = memory({
    kinds: [
      kind('decided', [said('Pay by QR first', 'the bank card next week'), entry('Mails in Burmese')]),
      kind('facts', [entry('The QR code of shop 3 is missing')]),
    ],
    todo: [goal('Payments', [['Try the QR', false]])],
    plans: [
      { name: 'plans/payments', text: '# Aim\n\n- QR first\n- **Then** the card', changed: NOW },
      { name: 'plans/qr-code', text: 'Nothing', changed: null },
    ],
  })
  const { notes, todo, plans } = foundIn(all, ' qr ')
  expect(notes.map(({ text, quote }) => [text, quote])).toEqual([
    ['Pay by QR first', null],
    ['The QR code of shop 3 is missing', null],
  ])
  expect(todo.map(({ text }) => text)).toEqual(['Try the QR'])
  // Of a plan the line in which it stands, unless its name says it.
  expect(plans.map(({ name, line }) => [name, line])).toEqual([
    ['plans/payments', 'QR first'],
    ['plans/qr-code', null],
  ])
  expect(foundIn(all, 'first qr').notes.map(({ text }) => text)).toEqual(['Pay by QR first'])
  // Their own words behind an entry are looked through too, and shown where it was found only there.
  expect(foundIn(all, 'card week').notes).toMatchObject([{ text: 'Pay by QR first', quote: 'the bank card next week' }])
  expect(foundIn(all, '   ')).toEqual({ notes: [], todo: [], plans: [] })
  // "2 of 3" counts among what was found, and steps apart from notes.
  expect(foundRows(all, 'qr', 'facts').map(({ entry }) => entry.words)).toEqual([
    'Pay by QR first',
    'The QR code of shop 3 is missing',
  ])
  expect(foundRows(all, 'qr', 'todo').map(({ entry }) => entry.words)).toEqual(['Try the QR'])
  expect(marked('The QR code', ['qr'])).toEqual([
    { at: 0, text: 'The ', on: false },
    { at: 4, text: 'QR', on: true },
    { at: 6, text: ' code', on: false },
  ])
})

test('a Burmese syllable is marked whole, because half of one is another letter', () => {
  const on = (text: string, find: string) => marked(text, [find]).flatMap((part) => (part.on ? [part.text] : []))
  const joined = (text: string, find: string) =>
    marked(text, [find])
      .map((part) => part.text)
      .join('')
  // The sign after the letters that were typed belongs to them, and so does the letter below another one.
  expect(on('ကိုယ်တိုင်', 'က')).toEqual(['ကို'])
  expect(on('သတ္တိ', 'တ')).toEqual(['တ္တိ'])
  expect(on('ကိုယ်တိုင်', 'ို')).toEqual(['ကို', 'တို'])
  for (const text of ['ကိုယ်တိုင် ကြည့်မယ်', 'သတ္တိ ရှိပါ', 'Plain words']) expect(joined(text, 'က')).toBe(text)
  // Of a letter whose small one has another length nobody can say where it stands: then nothing is marked.
  expect(marked('İstanbul', ['i'])).toEqual([{ at: 0, text: 'İstanbul', on: false }])
})

test('of a long entry a row has the part in which it was found, and never half a syllable of it', () => {
  const long = `${'word '.repeat(60)}the needle ${'more '.repeat(200)}`
  const piece = pieceOf(long, ['needle'])
  expect(piece.startsWith('…word ')).toBe(true)
  expect(piece.indexOf('needle')).toBeLessThan(60)
  expect(piece.endsWith('…')).toBe(true)
  expect(piece.length).toBeLessThanOrEqual(482)
  // What is in sight in its first lines anyway begins at the beginning.
  expect(pieceOf('A needle', ['needle'])).toBe('A needle')
  const burmese = 'ကိုယ်တိုင်'.repeat(100)
  const marks = /^\p{M}/u
  for (const most of [37, 38, 39, 40, 41]) {
    const cut = pieceOf(burmese, [], most).slice(0, -1)
    expect(marks.test(burmese.slice(cut.length))).toBe(false)
  }
  expect(shortOf({ words: `One\n  line of ${'x'.repeat(60)}` })).toBe(`One line of ${'x'.repeat(28)}…`)
})

test('no cut goes through an emoji, however many parts it has', () => {
  // A woman, the colour of her skin, and a computer.
  const coder = '\u{1f469}\u{1f3fd}\u200d\u{1f4bb}'
  const many = coder.repeat(40)
  for (let most = 1; most <= 2 * coder.length; most++)
    expect((pieceOf(many, [], most).length - 1) % coder.length).toBe(0)
  expect(pieceOf(`${many}needle`, ['needle'])).toBe(`…${coder.repeat(6)}needle`)
  expect(marked(`A ${coder}.`, ['\u{1f469}']).map(({ text }) => text)).toEqual(['A ', coder, '.'])
})

test('of a long entry that was changed the part shows in which it is another one', () => {
  const long = `${'All that belongs to the pages of the shop. '.repeat(20)}Its server is at port `
  const [was, now] = [`${long}4010.`, `${long}4200.`]
  const first = differAt(was, now)
  expect(first).toBe(long.length + 1)
  expect([pieceAt(was, first), pieceAt(now, first)]).toEqual([
    ...['…the shop. Its server is at port 4010.', '…the shop. Its server is at port 4200.'],
  ])
  // Also where more stands behind it, and where nothing that is read is another one.
  expect(pieceAt(`${was} And more.`, differAt(was, `${was} And more.`))).toMatch(/^….+ port 4010\. And more\.$/)
  expect([differAt(was, was), differAt('', 'New')]).toEqual([0, 0])
})

test('each goal of its list stands as the engine knows it, also where they write its name in another way', () => {
  const all = memory({
    todo: [
      goal('Open the shop', [
        ['The **form**', true],
        ['Pay by QR', false],
      ]),
      goal('Mails', [['Words', false]]),
    ],
  })
  const goals = [
    known('Mails', [knownStep('Words')]),
    known('open the shop.', [
      knownStep('Pay by QR', false, { is: 'works' }),
      knownStep('The form', true, { is: 'done' }),
    ]),
  ]
  const list = listOf(all, goals)
  expect(
    list.map(({ row, goal, steps }) => [row?.entry.words, goal?.title, steps.map(({ step }) => step?.text)]),
  ).toEqual([
    ['Open the shop', 'open the shop.', ['The form', 'Pay by QR']],
    ['Mails', 'Mails', ['Words']],
  ])
  // One that was just written has nothing of the engine yet, and takes nothing of another goal.
  const more = memory({ todo: [goal('New'), ...all.todo] })
  expect(listOf(more, goals).map(({ goal }) => goal?.title)).toEqual([undefined, 'open the shop.', 'Mails'])
  // Worded anew it is the one in the same place, as long as all the others are found.
  const other = memory({ todo: [goal('Open the shop online'), ...all.todo.slice(1)] })
  expect(listOf(other, goals.toReversed()).map(({ goal }) => goal?.title)).toEqual(['open the shop.', 'Mails'])
})
