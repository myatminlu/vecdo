import { taskLink } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { type Mark, readStep } from '../src/todo-marks.ts'
import { readTodo } from '../src/vecdo-bot-board.ts'

// What Vecdo Bot writes behind a step that cannot go on now. What the engine makes of it is in goal-stands.test.ts.

const mark = (words: string) => readStep(`Docs (${words})`).mark
const at = (...when: [number, number, number, number?, number?]) => new Date(...when).getTime()

test('each form of a mark is read, whatever its capitals, and what waits is not part of the name', () => {
  const owner: Mark = { is: 'owner' }
  for (const words of ['waits: owner', 'Waits for the owner', 'wait: user', 'WAITING FOR: Owner', 'waits owner'])
    expect([words, mark(words)]).toEqual([words, owner])
  for (const words of ['put off', 'Put off by the owner', 'put off by owner'])
    expect([words, mark(words)]).toEqual([words, { is: 'off' }])
  const pull = (number: number, repo: string | null = null): Mark => ({ is: 'pull', number, repo })
  expect(mark('waits: #12')).toEqual(pull(12))
  expect(mark('waits for PR #12')).toEqual(pull(12))
  expect(mark('waits: pull request #12 merged')).toEqual(pull(12))
  expect(mark('waits: acme/shop#12')).toEqual(pull(12, 'acme/shop'))
  expect(mark('waits: https://github.com/acme/shop.js/pull/12')).toEqual(pull(12, 'acme/shop.js'))
  expect(mark('waits: account')).toEqual({ is: 'account', name: null })
  expect(mark('waits: an account')).toEqual({ is: 'account', name: null })
  expect(mark('waits: login “Main two”')).toEqual({ is: 'account', name: 'Main two' })
  expect(mark('waits: account ရုံးသုံး')).toEqual({ is: 'account', name: 'ရုံးသုံး' })
  const day = { is: 'time', at: at(2027, 0, 5), over: at(2027, 0, 6), day: true }
  for (const words of ['waits: 2027-01-05', 'waits until 2027-01-05', 'put off until 2027-01-05'])
    expect([words, mark(words)]).toEqual([words, day])
  const time = at(2027, 0, 5, 8, 30)
  for (const words of ['waits: 2027-01-05 08:30', 'waits: 2027-01-05T08:30', 'waits: 2027-01-05 8:30 AM'])
    expect([words, mark(words)]).toEqual([words, { is: 'time', at: time, over: time, day: false }])
  // The words of the step stay as they are, also with brackets of their own.
  expect(readStep('Docs (short) (waits: owner)')).toMatchObject({ plain: 'Docs (short)', text: 'Docs (short)' })
  expect(readStep('စာရေး (အတို) (waits: #3)')).toMatchObject({ plain: 'စာရေး (အတို)', mark: pull(3) })
})

test('a step that names one task by a link, as the bot does in its answers, is a step of that one', () => {
  const header = taskLink('Header', 'a1b2c3d4')
  const read = { plain: 'Check Header', text: 'Check Header (a1b2c3d4)', task: 'a1b2c3d4', mark: null, unknown: null }
  expect(readStep(`Check ${header}`)).toEqual(read)
  expect(readStep(`Check ${header} (waits: owner)`)).toEqual({ ...read, mark: { is: 'owner' } })
  expect(readStep(`Check ${header} and ${header}`)).toMatchObject({
    plain: 'Check Header and Header',
    task: 'a1b2c3d4',
  })
  // Its id behind it counts first, and of two nobody can tell whose step it is.
  expect(readStep(`Check ${header} (b2c3d4e5)`)).toMatchObject({ plain: 'Check Header', task: 'b2c3d4e5' })
  expect(readStep(`Compare ${header} with ${taskLink('Footer', 'b2c3d4e5')}`)).toEqual({
    ...{ plain: 'Compare Header with Footer', text: 'Compare Header with Footer' },
    ...{ task: null, mark: null, unknown: null },
  })
})

test('the id of the task and the mark stand in any order, and each is read once', () => {
  const read = { plain: 'Header', text: 'Header (a1b2c3d4)', task: 'a1b2c3d4', mark: { is: 'owner' }, unknown: null }
  expect(readStep('Header (a1b2c3d4) (waits: owner)')).toEqual(read)
  expect(readStep('Header (waits: owner) (A1B2C3D4)')).toEqual({ ...read, text: 'Header (A1B2C3D4)' })
  expect(readStep('Header (a1b2c3d4-e5f6-47a8-9b0c-1d2e3f4a5b6c)')).toMatchObject({ task: 'a1b2c3d4', mark: null })
  // A second one of each is a word of the step.
  expect(readStep('Header (put off) (waits: owner)')).toMatchObject({
    plain: 'Header (put off)',
    mark: { is: 'owner' },
  })
  // Without a word of its own it is the step.
  expect(readStep('(waits: owner)')).toEqual({
    plain: '(waits: owner)',
    text: '(waits: owner)',
    task: null,
    mark: { is: 'owner' },
    unknown: null,
  })
  expect(readStep('(a1b2c3d4)')).toEqual({
    plain: '(a1b2c3d4)',
    text: '(a1b2c3d4)',
    task: 'a1b2c3d4',
    mark: null,
    unknown: null,
  })
})

test('what nobody can tell for sure is a part of the step and is told as unknown', () => {
  const words = [
    'waits: 2027-02-30',
    'waits: 2027-13-01',
    'waits: 2027-01-05 25:00',
    'waits: 2027-01-05 13:00 PM',
    'waits: tomorrow',
    'waits for the designer',
    'waits: #0',
    'waits: #12 and #13',
    'waits',
    'put off a little',
  ]
  for (const inside of words) {
    const step = `Docs (${inside})`
    expect(readStep(step)).toEqual({ plain: step, text: step, task: null, mark: null, unknown: `(${inside})` })
  }
  // What does not begin like one is nothing that the bot has to hear of.
  for (const step of [
    'Docs (awaits: owner)',
    'Docs (for later)',
    'Docs waits: owner',
    'Docs (waits: owner).',
    'Docs )',
    '',
  ])
    expect(readStep(step)).toMatchObject({ plain: step, mark: null, unknown: null })
  // Its task is known all the same.
  for (const step of ['Docs (a1b2c3d4) (waits: soon)', 'Docs (waits: soon) (a1b2c3d4)'])
    expect(readStep(step)).toMatchObject({ plain: 'Docs (waits: soon)', unknown: '(waits: soon)', task: 'a1b2c3d4' })
})

test('a step that is made to take long is read at once', () => {
  const from = performance.now()
  readStep(`Docs ${'(waits: '.repeat(40_000)}`)
  readStep(`Docs ${'(waits: owner) '.repeat(40_000)}`)
  readStep(`Docs (${' '.repeat(200_000)}waits: owner)`)
  readStep(`Docs (waits:${' '.repeat(200_000)}x)`)
  expect(performance.now() - from).toBeLessThan(1_000)
})

test('the list keeps what the bot wrote, and names each step without its mark', () => {
  const [goal] = readTodo('# Shop\n- [ ] Merge it (a1b2c3d4) (waits: #12)\n- [x] Docs (put off)\n- [ ] Old way')
  expect(goal?.steps.map(({ text, unmarked, plain, ticked, task }) => [text, unmarked, plain, ticked, task])).toEqual([
    ['Merge it (a1b2c3d4) (waits: #12)', 'Merge it (a1b2c3d4)', 'Merge it', false, 'a1b2c3d4'],
    ['Docs (put off)', 'Docs', 'Docs', true, null],
    ['Old way', 'Old way', 'Old way', false, null],
  ])
})
