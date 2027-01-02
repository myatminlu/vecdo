import { type BotMemory, taskLink } from '@vecdo/protocol'
import { beforeEach, expect, test } from 'vitest'
import {
  anotherWords,
  asksFor,
  forgotWords,
  isAnother,
  savedWords,
  textAt,
  wordsAt,
} from '../src/renderer/bot/memory/changes.ts'
import { LATELY, PLANS, type Row, rowsOf, TODO } from '../src/renderer/bot/memory/memory.ts'
import {
  ADD,
  back,
  beginsAnew,
  besides,
  bringsBack,
  type Done,
  edits,
  failed,
  footOf,
  forgot,
  keepScrolled,
  keepView,
  keptView,
  type Left,
  landed,
  letsGo,
  looksFor,
  opens,
  type Place,
  placeKey,
  restored,
  START,
  type Step,
  saved,
  scrolledTo,
  stopsWriting,
  takesKeys,
  turns,
  types,
  undid,
  unfolds,
  type View,
} from '../src/renderer/bot/memory/steps.ts'
import { entry, goal, kind, memory, said } from './bot-memory-of.ts'

// The way of the user through what Vecdo Bot remembers, one step after the other, what they typed there and what was done, and
// what the engine is asked for then. How all of it looks and takes its presses is in bot-memory-pane.test.ts.

const ALL = memory({
  kinds: [
    kind('orders', [entry('Two sentences first', { by: 'user', text: 'Two sentences first' })]),
    kind('decided', [said('QR first'), said('Blue')]),
    kind('facts', [entry('Port 4010'), entry('Node 26'), entry('The form is in web')]),
    kind('project', [entry('Prices in kyat')]),
  ],
  todo: [
    goal('Shop', [
      ['Form', true],
      ['Cart', false],
    ]),
    goal('Docs'),
  ],
  plans: [
    { name: 'plans/shop', text: '# Shop\n\n1. Form', changed: null },
    { name: 'plans/docs', text: 'The form of the pages', changed: null },
  ],
})
const row = (kind: string, at = 0, all: BotMemory = ALL): Row => {
  const found = rowsOf(all, kind)[at]
  if (!found) throw new Error(`There is no entry ${at} in ${kind}`)
  return found
}
const one = (kind: string, at = 0, all = ALL): Extract<Place, { is: 'one' }> => ({ is: 'one', row: row(kind, at, all) })
const fresh = (kind: string): Extract<Place, { is: 'new' }> => {
  const { under = '' } = ALL.kinds.find(({ id }) => id === kind) ?? {}
  return { is: 'new', kind, under }
}
const plan = (name = 'plans/shop'): Extract<Place, { is: 'plan' }> => ({ is: 'plan', name })
const at = (place: Place, more: Partial<View> = {}): View => ({ ...START, place, ...more })
/** All that they pass on the way back, and where the keys are each time. */
const wayBack = (from: View): [string, Step['keys']][] => {
  const step = back(from)
  return step ? [[placeKey(step.view.place), step.keys], ...wayBack(step.view)] : []
}

// ---- The way through it ----

test('it goes on step by step, and back in the same order with the keys on what was opened', () => {
  const list = opens(START, { is: 'list', kind: 'facts' })
  expect(list).toEqual({ view: at({ is: 'list', kind: 'facts' }), keys: 'all' })
  const step = opens(list.view, one('facts', 1))
  expect(step.view.place).toEqual(one('facts', 1))
  expect(wayBack(step.view)).toEqual([
    ['list facts', { row: row('facts', 1).key }],
    ['kinds', { row: 'facts' }],
  ])
  expect(wayBack(at(plan()))).toEqual([
    ['list plans', { row: 'plans/shop' }],
    ['kinds', { row: PLANS }],
  ])
  expect(wayBack(at({ is: 'lately' }))).toEqual([['kinds', { row: LATELY }]])
  expect(wayBack(at(fresh('facts')))).toEqual([
    ['list facts', { row: ADD }],
    ['kinds', { row: 'facts' }],
  ])
  expect(back(START)).toBeNull()
})

test('from what was found the way back leads to what they looked for, and then away from that', () => {
  const found = opens(looksFor(START, 'form').view, { ...one('facts', 2), found: true })
  const before = back(found.view)
  expect(before?.view).toMatchObject({ place: { is: 'kinds' }, find: 'form' })
  expect(before?.keys).toEqual({ row: row('facts', 2).key })
  const cleared = before && back(before.view)
  expect(cleared?.view).toMatchObject({ place: { is: 'kinds' }, find: '' })
  expect(cleared?.keys).toBe('find')
  expect(cleared && back(cleared.view)).toBeNull()
})

test('"The next one" goes round in the list from which it was opened, and the keys stay on it', () => {
  const first = at(one('facts'))
  expect(besides(ALL, first)).toEqual({ at: 0, of: 3, before: one('facts', 2), next: one('facts', 1) })
  expect(besides(ALL, at(one('facts', 2)))).toMatchObject({ at: 2, of: 3, next: one('facts') })
  const next = besides(ALL, first)?.next as Place
  expect(turns(first, next)).toEqual({ view: at(one('facts', 1)), keys: null })
  // Of a goal the goals count, and of a step those of its goal.
  expect(besides(ALL, at(one(TODO)))).toMatchObject({ at: 0, of: 2 })
  expect(besides(ALL, at(one(TODO, 2)))).toMatchObject({ at: 1, of: 2 })
  expect(besides(ALL, at(plan('plans/docs')))).toMatchObject({ at: 1, of: 2, next: plan() })
  // What was found is among what was found.
  const found = at({ ...one('facts', 2), found: true }, { find: 'form' })
  expect(besides(ALL, found)).toBeNull()
  const plans = at({ ...plan(), found: true }, { find: 'form' })
  expect(besides(ALL, plans)).toMatchObject({ at: 0, of: 2, next: { ...plan('plans/docs'), found: true } })
})

test('there is no next one for what stands alone, is not there any more, or is being written', () => {
  expect(besides(ALL, at(one('orders')))).toBeNull()
  expect(besides(ALL, at({ is: 'list', kind: 'facts' }))).toBeNull()
  expect(besides(ALL, edits(at(one('facts')), 'Port 4010').view)).toBeNull()
  const less = memory({ kinds: [kind('facts', [entry('Node 26'), entry('The form is in web')])] })
  expect(besides(less, at(one('facts')))).toBeNull()
})

test('what they unfolded in the todo list stays so until they fold it', () => {
  const [shop, docs] = [row(TODO).key, row(TODO, 3).key]
  const two = unfolds(unfolds(START, shop, true).view, docs, true)
  expect(two).toEqual({ view: { ...START, unfolded: [shop, docs] }, keys: null })
  expect(unfolds(two.view, shop, true).view.unfolded).toEqual([docs, shop])
  const step = back(opens(two.view, one(TODO)).view)
  expect(step?.view.unfolded).toEqual([shop, docs])
  expect(unfolds(two.view, shop, false).view.unfolded).toEqual([docs])
})

// ---- What they write ----

test('what they typed and did not save is never lost by going away, and comes back into its field', () => {
  const writes = types(edits(at(one('facts')), 'Port 4010').view, 'Port 4020').view
  expect(writes.writes).toEqual({ typed: 'Port 4020', was: 'Port 4010' })
  const away = back(writes)
  expect(away?.view).toMatchObject({ place: { is: 'list', kind: 'facts' }, writes: null })
  expect(away?.view.left).toEqual({ is: 'typed', writes: writes.writes, to: one('facts') })
  // With Cancel or Esc the entry shows again, and the keys are on the way back to what they typed.
  const stopped = stopsWriting(writes)
  expect(stopped.view).toMatchObject({ place: one('facts'), writes: null, left: { is: 'typed' } })
  expect(stopped.keys).toBe('bar')
  const { left } = stopped.view
  expect(left && bringsBack(stopped.view, left)).toEqual({ view: writes, keys: 'words' })
})

test('what was typed is still there after going elsewhere, until they write something else or let it go', () => {
  const writes = types(opens(START, fresh('orders')).view, 'A long order').view
  const typed: Left = { is: 'typed', writes: { typed: 'A long order', was: '' }, to: fresh('orders') }
  // Two steps back, another list, one of it, the next one, a search, and something else that was done there.
  const list = back(writes) as Step
  const kinds = back(list.view) as Step
  const other = opens(looksFor(kinds.view, 'port').view, one('facts'))
  const next = turns(other.view, one('facts', 1))
  const gone = forgot(next.view, one('facts', 1), ['1'], 'Forgotten.')
  const undone = undid(gone.view, gone.view.bar as Done)
  for (const { view } of [list, kinds, other, next, gone, undone]) expect(view.left).toEqual(typed)
  // What was just done stands at the foot first, and then what is not saved again.
  expect([footOf(kinds.view), footOf(gone.view), footOf(undone.view)]).toEqual([typed, gone.view.bar, typed])

  // While they write something else the line is not in their way. What they leave then takes its place.
  const editing = edits(undone.view, 'Node 26')
  expect([footOf(editing.view), editing.view.left]).toEqual([null, typed])
  expect(stopsWriting(editing.view)).toMatchObject({ view: { left: typed }, keys: 'edit' })
  const second = stopsWriting(types(editing.view, 'Node 27').view)
  expect(second).toMatchObject({ view: { left: { writes: { typed: 'Node 27' } } }, keys: 'bar' })
  // To save that leaves what belongs to something else, and to save the same one anew is the end of it.
  const saves = saved(types(editing.view, 'Node 27').view, ['1'], null, 'Saved.')
  expect(saves.view.left).toEqual(typed)
  const again = types(opens(saves.view, fresh('orders')).view, 'A short one').view
  expect([again.left, saved(again, ['1'], null, 'Saved.').view.left]).toEqual([typed, null])
  expect(letsGo(saves.view)).toMatchObject({ view: { left: null, bar: saves.view.bar }, keys: 'all' })
})

test('what they write while they bring something back takes its place', () => {
  const typed: Left = { is: 'typed', writes: { typed: 'x', was: '' }, to: fresh('facts') }
  const view = { ...types(edits(at(one('facts')), 'Port 4010').view, 'Port 4020').view, left: typed }
  expect(bringsBack(view, typed).view).toMatchObject({ place: typed.to, writes: typed.writes, left: null })
})

test('words that are as they were leave nothing to bring back, and neither does an empty new one', () => {
  for (const typed of ['Port 4010', ' Port 4010\n', '', '  ']) {
    const stopped = stopsWriting(types(edits(at(one('facts')), 'Port 4010').view, typed).view)
    expect(stopped).toEqual({ view: at(one('facts')), keys: 'edit' })
  }
  const begins = opens(at({ is: 'list', kind: 'facts' }), fresh('facts'))
  expect(begins).toMatchObject({ view: { writes: { typed: '', was: '' } }, keys: 'words' })
  expect(stopsWriting(begins.view)).toEqual({ view: at({ is: 'list', kind: 'facts' }), keys: { row: ADD } })
  // With words in it, its list says that they are not saved.
  const stopped = stopsWriting(types(begins.view, 'A new one').view)
  expect(stopped.view.left).toMatchObject({ is: 'typed', to: fresh('facts') })
  expect(stopped.keys).toEqual({ row: ADD })
})

test('what the line at the foot says goes once they go on, and not when they only leave one for its list', () => {
  const bar: View['bar'] = { is: 'done', words: 'Saved.', ids: ['1'], to: one('facts'), row: null }
  const view = at(one('facts'), { bar, problem: 'No.' })
  for (const step of [opens(view, { is: 'lately' }), turns(view, one('facts', 1)), edits(view, 'Port 4010')])
    expect(step.view).toMatchObject({ bar: null, problem: null })
  const list = back(view) as Step
  expect(list.view).toMatchObject({ bar, problem: null })
  expect(back(list.view)?.view.bar).toBeNull()
  expect(looksFor(at({ is: 'kinds' }, { bar }), 'a').view.bar).toBeNull()
})

// ---- What was done ----

test('what was saved shows as it stands there now, with the way to take it back', () => {
  const view = types(edits(at({ ...one('facts'), found: true }, { find: 'port' }), 'Port 4010').view, 'Port 4020').view
  const now = memory({ kinds: [kind('facts', [entry('Port 4020')])] })
  const step = saved(view, ['1', '2'], row('facts', 0, now), 'Saved.')
  expect(step.keys).toBe('edit')
  expect(step.view).toMatchObject({ place: { ...one('facts', 0, now), found: true }, writes: null })
  expect(step.view.bar).toEqual({ is: 'done', words: 'Saved.', ids: ['1', '2'], to: view.place, row: null })
  // Where nobody can say which one it is by now, what they looked for shows, or its list, and Undo leads to it as it was.
  const lost = saved(view, ['1'], null, 'Saved.')
  expect(lost).toMatchObject({ view: { place: { is: 'kinds' }, find: 'port' }, keys: { row: row('facts').key } })
  expect(lost.view.bar?.to).toEqual(view.place)
  expect(saved({ ...view, place: one('facts') }, ['1'], null, '').view.place).toEqual({ is: 'list', kind: 'facts' })
  // What stood there so already is no change, so there is nothing to take back.
  expect(saved(view, [], row('facts', 0, now), 'Saved.').view.bar).toBeNull()
})

test('a new one shows once it is saved, and Undo leads to its list', () => {
  const view = types(opens(START, fresh('facts')).view, 'New').view
  const now = memory({ kinds: [kind('facts', [entry('New')])] })
  const { view: after, keys } = saved(view, ['1'], row('facts', 0, now), 'Saved.')
  expect([after.place, keys]).toEqual([one('facts', 0, now), 'edit'])
  expect(after.bar).toMatchObject({ to: { is: 'list', kind: 'facts' }, row: null })
  const undone = after.bar && undid(after, after.bar)
  expect(undone).toEqual({ view: at({ is: 'list', kind: 'facts' }), keys: 'all' })
  // Where nobody can say which one it is, its list shows.
  expect(saved(view, ['1'], null, 'Saved.')).toMatchObject({
    ...{ view: { place: { is: 'list', kind: 'facts' } }, keys: { row: ADD } },
  })
})

test('after something was forgotten its list shows, and the way to take it back has the keys', () => {
  const step = forgot(at(one('facts', 1)), one('facts', 1), ['1'], 'Forgotten.')
  const list: Place = { is: 'list', kind: 'facts' }
  expect(step.keys).toBe('bar')
  expect(step.view).toEqual(
    at(list, { bar: { is: 'done', words: 'Forgotten.', ids: ['1'], to: list, row: row('facts', 1).key } }),
  )
  const back = step.view.bar && undid(step.view, step.view.bar)
  expect(back).toEqual({ view: at(list), keys: { row: row('facts', 1).key } })
  // One that was found leads back to what they looked for.
  const found = { ...one('facts', 1), found: true }
  expect(forgot(at(found, { find: 'node' }), found, ['1'], '').view).toMatchObject({
    ...{ place: { is: 'kinds' }, find: 'node', bar: { to: { is: 'kinds' } } },
  })
})

test('with the last of a project its list is gone too, so the kinds show until it is taken back', () => {
  const place = one('project:p1')
  const step = forgot(at(place), place, ['1'], 'Forgotten.', false)
  expect(step.view.place).toEqual({ is: 'kinds' })
  expect(step.view.bar).toMatchObject({ to: { is: 'list', kind: 'project:p1' }, row: place.row.key })
})

test('what was taken back from the last days can be taken back itself', () => {
  const view = at({ is: 'lately' })
  const step = restored(view, ['9'], 'It is as it was before.')
  expect(step.view).toMatchObject({ place: { is: 'lately' }, bar: { ids: ['9'], to: { is: 'lately' } } })
  expect(step.keys).toBe('bar')
  expect(restored(view, [], '')).toEqual({ view, keys: 'all' })
})

test('what was not done says why, and what they wrote stays in its field', () => {
  const view = types(edits(at(plan()), 'a').view, 'b').view
  expect(failed(view, 'This has changed.')).toEqual({ view: { ...view, problem: 'This has changed.' }, keys: null })
})

test('no "Saved" of an earlier one stands below what was not done, but the way back that was pressed, and their words', () => {
  const list: Place = { is: 'list', kind: 'facts' }
  const done: Done = { is: 'done', words: 'Saved.', ids: ['1'], to: list, row: null }
  const typed: Left = { is: 'typed', writes: { typed: 'x', was: '' }, to: fresh('facts') }
  const view = at(list, { bar: done, left: typed })
  expect(failed(view, 'The disk is full').view).toMatchObject({ bar: null, left: typed })
  expect(failed(view, 'The disk is full', done).view).toMatchObject({ bar: done, left: typed })
})

test('who went on while it was done stays where they are and only reads what was done', () => {
  const pressed = at(one('facts'))
  const step = forgot(pressed, one('facts'), ['1'], 'Forgotten.')
  expect(landed(pressed, pressed, step)).toBe(step)
  const now = types(opens(pressed, fresh('decided')).view, 'Something').view
  expect(landed(now, pressed, step)).toEqual({ view: { ...now, bar: step.view.bar }, keys: null })
  const other: Left = { is: 'typed', writes: { typed: 'x', was: '' }, to: fresh('facts') }
  const refused = landed({ ...now, left: other }, pressed, failed(pressed, 'No.'))
  expect(refused.view).toMatchObject({ place: now.place, left: other, problem: 'No.' })
})

test('who goes on while it is saved is told that it is not saved only when it was not', () => {
  const pressed = types(edits(at(one('facts')), 'Port 4010').view, 'Port 4020').view
  const now = (back(pressed) as Step).view
  expect(now.left?.writes.typed).toBe('Port 4020')
  const done = landed(now, pressed, saved(pressed, ['1'], null, 'Saved.'))
  expect(done.view).toMatchObject({ place: now.place, left: null, bar: { words: 'Saved.' } })
  expect(landed(now, pressed, failed(pressed, 'No.')).view).toMatchObject({ left: now.left, problem: 'No.' })
})

// ---- Where they were ----

beforeEach(() => {
  for (const where of ['panel', 'settings'] as const) {
    keepView(where, START)
    beginsAnew(where)
    takesKeys(where)
  }
})

test('each place keeps where they were and how far that was scrolled, until it is opened anew', () => {
  const view = at({ is: 'list', kind: 'facts' })
  keepView('panel', view)
  keepScrolled('panel', view.place, 120)
  expect([keptView('panel'), keptView('settings')]).toEqual([view, START])
  expect([scrolledTo('panel', view.place), scrolledTo('panel', START.place)]).toEqual([120, 0])
  expect(scrolledTo('settings', view.place)).toBe(0)
  expect(takesKeys('panel')).toBe(false)

  beginsAnew('panel')
  expect([keptView('panel'), scrolledTo('panel', view.place)]).toEqual([START, 0])
  // The keys go into it once.
  expect([takesKeys('settings'), takesKeys('panel'), takesKeys('panel')]).toEqual([false, true, false])
})

test('opened anew it still has what they are writing there, or did not save', () => {
  const view = types(opens(START, fresh('orders')).view, 'Half an order').view
  keepView('panel', view)
  beginsAnew('panel')
  expect(keptView('panel')).toBe(view)
  expect(takesKeys('panel')).toBe(true)
  // They went back to its beginning and closed it.
  const list = back(view) as Step
  keepView('panel', (back(list.view) as Step).view)
  beginsAnew('panel')
  expect(keptView('panel')).toEqual({ ...START, left: { is: 'typed', writes: view.writes, to: view.place } })
})

// ---- What the engine is asked for ----

test('the engine gets what they saw and what they typed, each note in its own way', () => {
  expect(asksFor(ALL, one('orders'), 'Shorter')).toEqual({
    method: 'bot.order',
    params: { was: 'Two sentences first', now: 'Shorter' },
  })
  expect(asksFor(ALL, one('decided'), 'Card first')).toEqual({
    method: 'bot.changeNote',
    params: { note: 'memory', under: 'The owner decided', was: '- QR first', now: 'Card first' },
  })
  expect(asksFor(ALL, one(TODO, 2), null)).toEqual({
    method: 'bot.changeNote',
    params: { note: 'todo', under: 'Shop', was: '- [ ] Cart', now: null },
  })
  expect(asksFor(ALL, plan(), '# Shop')).toEqual({
    method: 'bot.changeNote',
    params: { note: 'plans/shop', under: '', was: '# Shop\n\n1. Form', now: '# Shop' },
  })
  expect(asksFor(ALL, fresh('project:p1'), 'Pages in web')).toEqual({
    method: 'bot.changeNote',
    params: { note: 'memory', under: 'Shop (p1)', was: null, now: 'Pages in web' },
  })
  expect(asksFor(ALL, fresh('orders'), 'Say it')).toEqual({
    method: 'bot.order',
    params: { was: null, now: 'Say it' },
  })
  for (const place of [{ is: 'kinds' }, { is: 'lately' }, { is: 'list', kind: 'facts' }] as const)
    expect(asksFor(ALL, place, 'x')).toBeNull()
})

test('of entries that read the same the engine is told which one it is, and a tick makes no other one of a step', () => {
  const twins = [
    { nth: 0, of: 2 },
    { nth: 1, of: 2 },
  ]
  const two = (ticked: boolean) =>
    memory({
      kinds: [
        kind(
          'orders',
          twins.map((twin) => entry('Burmese', { twin })),
        ),
      ],
      todo: [
        {
          goal: entry('Shop', { text: '# Shop' }),
          steps: twins.map((twin, n) => {
            const text = `- [${ticked && n === 1 ? 'x' : ' '}] Try it`
            return { ...entry('Try it', { text, under: 'Shop', twin }), ticked: ticked && n === 1 }
          }),
        },
      ],
    })
  const [all, later] = [two(false), two(true)]
  expect(new Set(rowsOf(all, TODO).map(({ key }) => key)).size).toBe(3)
  expect(asksFor(all, one('orders', 1, all), null)?.params).toEqual({ was: '- Burmese', now: null, twin: twins[1] })
  const second = one(TODO, 2, all)
  expect(asksFor(all, second, 'Try it again')?.params).toEqual({
    ...{ note: 'todo', under: 'Shop', was: '- [ ] Try it', now: 'Try it again', twin: twins[1] },
  })
  // The bot ticked it while they wrote: it is the same one, and the tick stays.
  expect(isAnother(later, second, 'Try it')).toBe(false)
  expect(asksFor(later, second, 'Try it again')?.params).toMatchObject({ was: '- [x] Try it', twin: twins[1] })
})

test('a name of a task that they leave in an entry stays its link, which they never saw', () => {
  const link = taskLink('Prices', '240e1a2b-0000-4000-8000-000000000000')
  const all = memory({ kinds: [kind('facts', [entry(`${link} waits for the bank`)])] })
  const place = one('facts', 0, all)
  expect(wordsAt(all, place)).toBe('Prices waits for the bank')
  expect(asksFor(all, place, 'Prices waits no more')?.params).toMatchObject({ now: `${link} waits no more` })
  expect(asksFor(all, place, 'The bank is there')?.params).toMatchObject({ now: 'The bank is there' })
})

test('one that is not there any more as they saw it is added below its heading, and never written over another', () => {
  const now = memory({
    kinds: [
      kind('orders', []),
      kind('facts', [entry('Port 4011')], { under: 'What it found' }),
      kind('decided', [said('QR first', 'New words of theirs')]),
    ],
  })
  const fact = one('facts')
  expect([textAt(ALL, fact), textAt(now, fact)]).toEqual(['- Port 4010', null])
  expect([isAnother(ALL, fact, null), isAnother(now, fact, 'Port 4010')]).toEqual([false, true])
  expect(asksFor(now, fact, 'Port 4020')?.params).toEqual({
    ...{ note: 'memory', under: 'What it found', was: null, now: 'Port 4020' },
  })
  expect(asksFor(now, one('orders'), 'Shorter')?.params).toEqual({ was: null, now: 'Shorter' })
  // The list of a project goes with its last entry, so the heading of what they saw is taken.
  expect(asksFor(now, one('project:p1'), 'Prices in baht')?.params).toMatchObject({ under: 'Shop (p1)', was: null })
  // So is that of a new one which they began while there was such a list.
  expect(asksFor(now, fresh('project:p1'), 'Pages in web')?.params).toMatchObject({ under: 'Shop (p1)', was: null })
  // What the user wrote behind it does not make it another one.
  expect(isAnother(now, one('decided'), 'QR first')).toBe(false)
  // A goal cannot be made anew so, and the engine has to say that it is not there any more.
  expect(asksFor(now, one(TODO), 'Shop 2')?.params).toEqual({
    ...{ note: 'todo', under: '', was: '# Shop', now: 'Shop 2' },
  })
  for (const place of [{ is: 'kinds' }, fresh('facts')] as const) expect(isAnother(now, place, '')).toBe(false)
})

test('a plan is another one once it was written anew while they write, or taken out', () => {
  const was = '# Shop\n\n1. Form'
  const anew = memory({ plans: [{ name: 'plans/shop', text: '# Shop\n\n1. Cart', changed: null }] })
  const gone = memory()
  expect([ALL, anew, gone].map((all) => isAnother(all, plan(), was))).toEqual([false, true, true])
  // While they only read, they read what stands there now.
  expect([ALL, anew, gone].map((all) => isAnother(all, plan(), null))).toEqual([false, false, true])
  expect(asksFor(anew, plan(), 'Mine')?.params).toMatchObject({ was: '# Shop\n\n1. Cart', now: 'Mine' })
  expect(asksFor(gone, plan(), 'Mine')?.params).toMatchObject({ was: null, now: 'Mine' })
  expect(anotherWords(gone, plan(), false)).toBe('This plan was taken out since you saw it.')
  expect(anotherWords(gone, plan(), true)).toContain('taken out meanwhile. Save puts yours there again')
  expect(anotherWords(anew, plan(), true)).toContain('written anew meanwhile. Save puts yours in its place')
})

test('what they read then says what Save does, and only what is so', () => {
  const now = memory()
  expect(anotherWords(now, one('facts'), false)).toBe('This was taken out or worded anew since you saw it.')
  expect(anotherWords(now, one('facts'), true)).toContain('Save puts yours beside what stands there now')
  expect(anotherWords(now, one(TODO), true)).toContain('cannot be saved here')

  expect(savedWords(one('orders'))).toBe('Saved. Vecdo Bot goes by it from its next answer on.')
  expect(savedWords(fresh('orders'))).toBe(savedWords(one('orders')))
  expect(savedWords(one('facts'))).toBe('Saved. Vecdo Bot reads it in its next answer.')
  expect(savedWords(plan())).toBe('Saved.')

  expect(forgotWords(one('facts'))).toBe('Forgotten. It is not in its notes any more.')
  expect(forgotWords(one('orders'))).toContain('does not go by it any more from its next answer on')
  expect(forgotWords(one(TODO))).toBe('Forgotten, with its 2 steps. Its tasks go on as they are.')
  expect(forgotWords(one(TODO, 3))).toBe('Forgotten. Its tasks go on as they are.')
  expect(forgotWords(plan())).toBe('Forgotten.')
})
