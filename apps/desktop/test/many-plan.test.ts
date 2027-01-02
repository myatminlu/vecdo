import type { Account, Chat, Family, Model, TaskLook, Turn } from '@vecdo/protocol'
import { describe, expect, test, vi } from 'vitest'
import { type ModelChoice, modelChoices } from '../src/renderer/composer/choice.ts'
import { goingOf, lossOf } from '../src/renderer/selection/loss-plan.ts'
import { type Now, offeredFor, ownOf, pickedOf } from '../src/renderer/selection/plan.ts'
import {
  joined,
  NOTHING_DONE,
  noteOf,
  type Report,
  sayOf,
  waitingLines,
  whenWords,
} from '../src/renderer/selection/result.ts'
import {
  effortsThere,
  isSo,
  modelsThere,
  realChanges,
  withAccount,
  withEffort,
  withModel,
  workersOf,
} from '../src/renderer/selection/working.ts'
import type { Task } from '../src/renderer/shell/plan.ts'
import { NOW, over, task, waits, works } from './board-tasks.ts'
import { stands } from './states.ts'

// What can be done with the tasks that the user chose, for how many of them, and what is said of it before and after. That
// the engine does it is in apps/engine/test/many.test.ts and switch-many.test.ts, the bar in many.test.ts.

const worked = (one: Task, turn: Partial<Turn> = {}): Task => ({
  ...one,
  chat: {
    ...one.chat,
    lastTurn: { id: 't', accountId: 'saya', model: 'opus', effort: 'high', status: 'finished', ...turn } as Turn,
  },
})
const hide = (one: Task, at = NOW): Task => ({ ...one, workspace: { ...one.workspace, hiddenAt: at } })
const archive = (one: Task): Task => ({ ...one, workspace: { ...one.workspace, archivedAt: NOW } })
const below = (main: Task, one: Task): Task => ({ ...one, workspace: { ...one.workspace, leadChatId: main.chat.id } })
const paused = (title: string): Task => worked(task(title, stands('paused'), { status: 'paused' }))
const nowOf = (tasks: Task[], pausing: Task[] = []): Now => ({
  ...{ tasks, chats: tasks.map(({ chat }) => chat), pausing: pausing.map(({ chat }) => chat.id) },
})
const names = (tasks: readonly Task[]) => tasks.map(({ chat }) => chat.title)
const offer = (chosen: Task[], now = nowOf(chosen)) =>
  Object.fromEntries(
    offeredFor(chosen, now).map(({ act, tasks, count, title }) => [act, { names: names(tasks), count, title }]),
  )

describe('the bar', () => {
  test('offers only what means something to one of the chosen tasks', () => {
    const acts = (...chosen: Task[]) => offeredFor(chosen, nowOf(chosen)).map(({ act }) => act)
    expect(acts(worked(over('Done')))).toEqual(['hide', 'archive', 'change', 'remove'])
    // Nobody wrote there yet, so there is no account to change.
    expect(acts(over('New'))).toEqual(['hide', 'archive', 'remove'])
    expect(acts(hide(worked(over('Away'))))).toEqual(['show', 'archive', 'change', 'remove'])
    expect(acts(archive(worked(over('Old'))))).toEqual(['restore', 'remove'])
    expect(acts(paused('Held'))).toEqual(['done', 'hide', 'archive', 'resume', 'change', 'remove'])
    expect(acts()).toEqual([])
  })

  test('says for how many it is where that is not all of them, and why not for the others', () => {
    const [run, asks, done, held, old] = [
      worked(works('Run')),
      worked(waits('Asks', 'Which?')),
      worked(over('Done')),
      paused('Held'),
      archive(over('Old')),
    ]
    const { hide, archive: away, restore, pause, resume, change, remove } = offer([run, asks, done, held, old])
    expect(hide).toMatchObject({ names: ['Run', 'Asks', 'Done', 'Held'], count: 4 })
    expect(away).toMatchObject({ names: ['Done', 'Held'], count: 2 })
    expect(away?.title.split('\n').slice(1)).toEqual([
      'Not the 2 that are at work or waiting for you: stop or pause them first.',
      'Not the one that is archived.',
    ])
    expect(restore).toMatchObject({ names: ['Old'], count: 1 })
    expect(pause).toMatchObject({ names: ['Run', 'Asks'], count: 2 })
    expect(resume).toMatchObject({ names: ['Held'], count: 1 })
    expect(change).toMatchObject({ count: 4 })
    expect(remove).toMatchObject({ names: ['Done', 'Held', 'Old'], count: 3 })
    // All of them: no number, and nothing about others.
    const all = offer([run, asks])
    expect(all.pause).toMatchObject({ count: null })
    expect(all.pause?.title).not.toContain('Not the')
  })

  test('has Archive and Delete also when all of them work, with why they cannot be pressed', () => {
    const { archive: away, remove } = offer([worked(works('Run'))])
    for (const one of [away, remove]) {
      expect(one).toMatchObject({ names: [], count: 0 })
      expect(one?.title).toContain('It is at work or waiting for you: stop or pause it first.')
    }
  })

  test('takes a task that still ends its step for one that is paused, so that it can be taken back', () => {
    const run = worked(works('Run'))
    const acts = Object.keys(offer([run], nowOf([run], [run])))
    expect(acts).toEqual(['done', 'hide', 'archive', 'resume', 'change', 'remove'])
  })

  test('marks those as done that are not, and says why not the others', () => {
    const left = worked(task('Left', stands('done', { notes: 2 })))
    const said = worked(task('Said', stands('done', { byUser: true }), { enough: { at: NOW, left: [] } }))
    const chosen = [worked(waits('Asks', 'Which?')), left, worked(over('Over')), said, over('New'), archive(left)]
    const { done } = offer(chosen)
    expect(done).toMatchObject({ names: ['Asks', 'Left'], count: 2 })
    expect(done?.title.split('\n')).toEqual([
      'They are over as they are. Nothing is asked and nothing goes on in them any more, until you write there again.',
      'Not the 2 that are done already.',
      'Not the one that is without a message yet.',
      'Not the one that is archived.',
    ])
    expect(offer([said]).done).toBeUndefined()
  })

  test('tells the tasks of a chosen main chat apart, and adds them only when the user says so', () => {
    const main = worked(over('Main'))
    const [one, two, deep, old] = [
      below(main, worked(works('One'))),
      below(main, worked(over('Two'))),
      below(works('One'), worked(over('Deep'))),
      archive(below(main, over('Old'))),
    ]
    const now = nowOf([main, one, two, deep, old])
    expect(names(ownOf([main], now))).toEqual(['One', 'Two', 'Deep'])
    const alone = pickedOf({ ids: ['w-Main', 'w-gone'], along: false }, now)
    expect([names(alone.ticked), names(alone.own), names(alone.tasks)]).toEqual([
      ['Main'],
      ['One', 'Two', 'Deep'],
      ['Main'],
    ])
    expect(names(pickedOf({ ids: ['w-Main', 'w-Two'], along: true }, now).tasks)).toEqual([
      'Main',
      'Two',
      'One',
      'Deep',
    ])
    // An archived main chat is with its archived ones.
    const gone = archive(main)
    expect(names(ownOf([gone], nowOf([gone, one, old])))).toEqual(['Old'])
    // The engine hides them with it whatever is ticked, which the button says; all else is for the main chat alone.
    const { hide, archive: away } = offer([main], now)
    expect(hide).toMatchObject({ names: ['Main', 'One', 'Two', 'Deep'], count: 4 })
    expect(hide?.title).toContain('And 3 tasks that were split off from it.')
    expect(away).toMatchObject({ names: ['Main'], count: null })
  })

  test('leaves one out that the user had hidden by itself when a main chat is shown again', () => {
    const main = hide(over('Main'), NOW)
    const [along, alone] = [hide(below(main, over('Along')), NOW), hide(below(main, over('Alone')), NOW - 1)]
    expect(offer([main], nowOf([main, along, alone])).show).toMatchObject({ names: ['Main', 'Along'], count: 2 })
  })
})

const model = (id: string, more: Partial<Model> = {}): Model => ({
  ...{ id, name: id, isDefault: false, efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' },
  ...more,
})
const account = (id: string, family: Family, models: Model[], more: Partial<Account> = {}): Account => ({
  ...{ id, family, label: id, home: null, kind: 'login', budget: null, spent: 0, keyHint: null },
  ...{ createdAt: 0, checkedAt: 0, removedAt: null },
  info: { signedIn: true, email: null, plan: 'Max', models, limits: [] },
  ...more,
})
const [opus, sonnet, haiku, gpt] = [
  model('opus', { efforts: ['low', 'high', 'max'], defaultEffort: 'high' }),
  model('sonnet'),
  model('haiku', { efforts: [], defaultEffort: null }),
  model('gpt'),
]
const saya = account('saya', 'claude', [opus, sonnet, haiku])
const work = account('work', 'claude', [sonnet])
const codex = account('codex', 'codex', [gpt])
const gone = account('gone', 'claude', [opus, sonnet], { removedAt: 1 })
const accounts = [saya, work, codex, gone]
const models = modelChoices(accounts, [])
const choice = (id: string): ModelChoice => {
  const found = models.find((one) => one.model.id === id)
  if (!found) throw new Error(id)
  return found
}
/** Tasks with the account, the model and the effort that each has now. */
const workers = (...all: [title: string, accountId: string, model: string, effort: string | null][]) =>
  workersOf(
    all.map(([title, accountId, model, effort]) => worked(over(title), { accountId, model, effort } as Partial<Turn>)),
    () => null,
  )
const given = (changes: readonly { task: Task; to: { accountId: string; model: string; effort: string | null } }[]) =>
  changes.map(({ task: { chat }, to }) => [chat.title, to.accountId, to.model, to.effort])

describe('another account, model or effort', () => {
  const three = workers(['A', 'saya', 'opus', 'max'], ['B', 'saya', 'sonnet', 'low'], ['C', 'codex', 'gpt', null])

  test('gives no task a model that the account does not have', () => {
    const { ready, without } = withAccount(three, work, models)
    expect(given(ready)).toEqual([['B', 'work', 'sonnet', 'low']])
    expect(without.map(({ task: { chat } }) => chat.title)).toEqual(['A', 'C'])
    // With one that it has, these go on there, each with an effort that this one has.
    expect(given(withModel(without, choice('sonnet'), accounts, models, work))).toEqual([
      ['A', 'work', 'sonnet', 'medium'],
      ['C', 'work', 'sonnet', 'medium'],
    ])
    expect(withAccount(three, gone, models).ready).toEqual([])
  })

  test('a model never brings another account with it, and an effort is only for models that have it', () => {
    expect(given(withModel(three, choice('sonnet'), accounts, models))).toEqual([
      ['A', 'saya', 'sonnet', 'medium'],
      ['B', 'saya', 'sonnet', 'low'],
    ])
    expect(given(withModel(three, choice('haiku'), accounts, models))).toEqual([
      ['A', 'saya', 'haiku', null],
      ['B', 'saya', 'haiku', null],
    ])
    expect(modelsThere(three, accounts, models).map((one) => [one.choice.model.id, one.changes.length])).toEqual(
      expect.arrayContaining([
        ['opus', 2],
        ['sonnet', 2],
        ['haiku', 2],
        ['gpt', 1],
      ]),
    )
    expect(given(withEffort(three, 'max', accounts, models))).toEqual([['A', 'saya', 'opus', 'max']])
    expect(effortsThere(three, accounts, models).map((one) => [one.effort, one.changes.length])).toEqual([
      ['low', 3],
      ['medium', 2],
      ['high', 3],
      ['max', 1],
    ])
  })

  test('is ticked when all of them have it, and what was only picked in a message box counts as what they have', () => {
    const same = workers(['A', 'saya', 'opus', 'max'], ['B', 'saya', 'opus', 'max'])
    const all = withModel(same, choice('opus'), accounts, models)
    expect([isSo(all), realChanges(all).length]).toEqual([true, 0])
    const [a, b] = same.map(({ task }) => task)
    if (!a || !b) throw new Error('two')
    const picked = workersOf([a, b], (chatId) =>
      chatId === a.chat.id ? { accountId: 'saya', model: 'sonnet', effort: 'low' } : null,
    )
    const back = withModel(picked, choice('opus'), accounts, models)
    expect(isSo(back)).toBe(false)
    // The engine has it already, but its box would send another one.
    expect(given(realChanges(back))).toEqual([['A', 'saya', 'opus', 'low']])
  })

  test('is nothing for a task in which nobody wrote yet, and goes by what one goes on with', () => {
    const next = { accountId: 'work', model: 'sonnet', effort: 'low' } as unknown as NonNullable<Chat['next']>
    const later = worked(over('Later'))
    expect(workersOf([over('New'), { ...later, chat: { ...later.chat, next } }], () => null)).toMatchObject([
      { from: { accountId: 'work', model: 'sonnet', effort: 'low' } },
    ])
  })
})

const look = (more: Partial<TaskLook> = {}): TaskLook => ({
  ...{ workspaceId: 'w', files: 0, onlyHere: [], commits: 0, branches: [], known: true, mark: 'm' },
  ...more,
})

describe('what a delete takes', () => {
  const { workspace } = over('Any')

  test('says what is nowhere else, and what becomes of each branch', () => {
    expect(lossOf(look({ branches: [{ name: 'vecdo/a', becomes: 'goes', commits: 0 }] }), workspace)).toEqual({
      gone: [],
      branches: ['Branch vecdo/a goes, and nothing is lost with it.'],
    })
    const much = look({ files: 3, onlyHere: ['.env', 'data/'], commits: 1, known: false })
    const branches: TaskLook['branches'] = [
      { name: 'vecdo/a', becomes: 'stays', commits: 2 },
      { name: 'main', becomes: 'stays', commits: 0 },
    ]
    expect(lossOf({ ...much, branches }, workspace)).toEqual({
      gone: [
        '3 files that are not committed',
        '1 commit that is on no branch',
        '.env, data/, which only its folder has',
        'whatever else is there, because Vecdo could not look at all of it',
      ],
      branches: ['Branch vecdo/a stays, because 2 commits are not merged.', 'Branch main stays.'],
    })
    const pushed = look({ branches: [{ name: 'vecdo/a', becomes: 'pushed', commits: 1 }] })
    expect(lossOf(pushed, workspace).branches).toEqual([
      'Branch vecdo/a goes here and stays on its server: 1 commit is not merged.',
    ])
    // A folder without git: what the user did not put into it yet.
    expect(lossOf(look({ files: 1 }), { ...workspace, copy: true }).gone).toEqual([
      '1 file that is not in the project like this',
    ])
  })

  test('has those first that lose work once all were looked at, and nothing moves before', () => {
    const [a, b, c] = [over('A'), over('B'), over('C')]
    const looks = new Map([
      ['w-A', look()],
      ['w-B', look({ files: 1 })],
    ])
    const early = goingOf([a, b, c], looks)
    expect([early.ready, names(early.others.map(({ task }) => task)), early.losing]).toEqual([
      false,
      ['A', 'B', 'C'],
      [],
    ])
    // One that somebody else deleted meanwhile is not among them.
    const all = goingOf([a, b, c], new Map([...looks, ['w-C', null]]))
    expect([all.ready, names(all.losing.map(({ task }) => task)), names(all.others.map(({ task }) => task))]).toEqual([
      true,
      ['B'],
      ['A'],
    ])
  })
})

describe('what is said afterwards', () => {
  const report = (more: Partial<Report>): Report => ({ ...NOTHING_DONE, ...more })

  test('is one sentence for all, one Undo, and one line for each reason of those that stayed', () => {
    const undo = async () => ({})
    const said = noteOf(
      report({
        words: ['3 tasks are archived.'],
        undo: [undo],
        stayed: [{ titles: ['A', 'B'], why: 'It is not done: a question waits.' }],
      }),
      () => {},
    )
    expect(said).toMatchObject({
      words: '3 tasks are archived.',
      action: { name: 'Undo' },
      notDone: [{ titles: ['A', 'B'] }],
    })
    // With something to read it stays until the user has.
    expect(said.goesAfter).toBeUndefined()
    expect(noteOf(report({ words: ['Done.'] }), () => {})).toEqual({ words: 'Done.', goesAfter: 6_000 })
    expect(noteOf(NOTHING_DONE, () => {}).words).toBe('Nothing was changed.')
    // Files went for good, so what brings the tasks back is not called Undo.
    expect(noteOf(report({ words: ['Gone.'], undo: [undo], lost: true }), () => {}).action?.name).toBe('Restore')
  })

  test('goes on from what was done before, so that one Undo takes back all of it', () => {
    const [first, second] = [async () => ({}), async () => ({})]
    const go = vi.fn()
    const before = report({
      ...{ words: ['3 tasks are archived.'], undo: [first] },
      stayed: [
        { titles: ['A'], why: 'Files.', again: { name: 'See the files…', go } },
        { titles: ['B'], why: 'It works.' },
      ],
    })
    noteOf(before, () => {}).notDone?.[0]?.action?.onPick()
    // The line that the user does something about is gone from it, and all else stays.
    const rest = go.mock.calls[0]?.[0] as Report
    expect(rest).toMatchObject({ words: before.words, stayed: [{ titles: ['B'] }] })
    expect(joined(rest, { words: ['“A” is archived.', ''], undo: [second], lost: true })).toMatchObject({
      ...{ words: ['3 tasks are archived.', '“A” is archived.'], undo: [first, second], lost: true },
      stayed: [{ titles: ['B'], why: 'It works.' }],
    })
  })

  test('says when tasks have what they were given, and until when a limit holds them', () => {
    const at = (...all: ('step' | 'kept' | 'soon' | 'next')[]) =>
      whenWords(all.map((when, n) => ({ chatId: `c${n}`, when })) as Parameters<typeof whenWords>[0])
    expect(at('step')).toBe(' once the step that runs is done')
    expect(at('next', 'next')).toBe(' when they work again')
    expect(at('step', 'step', 'next', 'kept')).toBe(
      ': 1 now, 2 once the step that runs is done and 1 when it works again',
    )
    expect(sayOf([over('Pay')], ['goes on', 'go on'])).toBe('“Pay” goes on')
    expect(sayOf([over('Pay'), over('Ship')], ['goes on', 'go on'])).toBe('2 tasks go on')
    const until = NOW + 3 * 60 * 60_000
    const lines = waitingLines(
      [
        { chatId: 'c', title: 'Map', reason: 'limit', why: 'Saya is at its limit', until },
        { chatId: 'd', title: 'Pay', reason: 'answer', why: 'It waits for your answer' },
      ] as Parameters<typeof waitingLines>[0],
      NOW,
    )
    expect(lines).toEqual([
      { title: 'Map', why: expect.stringMatching(/^Saya is at its limit\. It goes on by itself .*\d (am|pm)\.$/) },
      { title: 'Pay', why: 'It waits for your answer. It goes on by itself after that.' },
    ])
  })
})
