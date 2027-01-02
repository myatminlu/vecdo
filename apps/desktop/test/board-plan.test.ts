import type { BotAside, BotGoal, BotLeft, Chat, Decision, PullIs, TaskPull, TaskState } from '@vecdo/protocol'
import { describe, expect, test } from 'vitest'
import {
  type Board,
  type BoardCard,
  boardOf,
  type ColumnIs,
  cardWords,
  choicesOf,
  DEFAULT_BOARD,
  goalsOf,
  hasWork,
  KINDS,
  type KindIs,
  keptBoard,
  numberOf,
  shownBy,
  timeWords,
  viewOf,
  withFolded,
} from '../src/renderer/board/plan.ts'
import { decisionBoxOf } from '../src/renderer/shell/lead.ts'
import type { Task } from '../src/renderer/shell/plan.ts'
import { asking, stands } from './states.ts'

// What stands where on the Board (board/plan.ts). How it looks is in board.test.ts.

const HOUR = 60 * 60_000
const DAY = 24 * HOUR
const NOW = new Date(2026, 11, 30, 15, 0).getTime()

const pull = (number: number, is: PullIs, more: Partial<TaskPull> = {}): TaskPull => ({
  ...{ number, is, at: NOW - HOUR, title: `Pull ${number}`, url: `https://github.com/acme/shop/pull/${number}` },
  ...more,
})

interface About extends Partial<Chat> {
  project?: string
  lead?: string | null
  archivedAt?: number | null
}

/** A task that stands as `state` says, whose chat is `c-` and its id. */
function task(id: string, state: TaskState, { project = 'shop', lead = null, archivedAt = null, ...chat }: About = {}) {
  const made: Task = {
    workspace: {
      ...{ id, projectId: project, name: id, branch: 'b', path: '/t', base: null, copy: false, repositories: [] },
      ...{ leadChatId: lead ? `c-${lead}` : null, automationId: null, createdAt: 0, archivedAt },
    },
    chat: {
      ...{ id: `c-${id}`, workspaceId: id, title: `Task ${id}`, createdAt: 0, lastTurn: null, lastSeq: 1 },
      ...{ status: 'finished', waitingFor: null, updatedAt: state.at, context: null, continues: null, state },
      ...chat,
    },
  }
  return made
}

/** One whose agent waits for an answer, as `decisionBoxOf` finds it too. */
const waits = (id: string, title: string, at = NOW - HOUR, about: About = {}) =>
  task(id, stands('needs', { waitsFor: 'answer', what: 'Waits for your answer', detail: title, at }), {
    ...{ status: 'waiting', updatedAt: at, waitingFor: { decisionId: `d-${id}`, title, category: 'question' } },
    ...about,
  })

/** How one stands whose pull request waits for somebody who brings it on. */
const ofPull = (what: string, detail: string | null, at = NOW): TaskState =>
  stands('needs', { waitsFor: 'pull', what, detail, at })

const questionOf = ({ chat }: Task): Decision =>
  ({
    id: `d-${chat.workspaceId}`,
    chatId: chat.id,
    title: chat.waitingFor?.title,
    createdAt: chat.updatedAt,
  }) as Decision

/** The Board of these tasks, with what the Decision Box has of them. */
function board(tasks: Task[], more: Partial<Parameters<typeof boardOf>[0]> = {}): Board {
  const waiting = tasks.filter(({ chat }) => chat.status === 'waiting').map(questionOf)
  const box = decisionBoxOf(
    tasks,
    tasks.map(({ chat }) => chat),
    waiting,
  )
  return boardOf({ tasks, box, ...more }, NOW)
}

const columnOf = ({ columns }: Board, is: ColumnIs) => {
  const column = columns.find((one) => one.is === is)
  if (!column) throw new Error(`No column ${is}`)
  return column
}
const idsOf = (cards: readonly BoardCard[]) => cards.map(({ id }) => id)
/** The groups of a column with the ids of their cards, like `{ now: ['a'] }`. */
const groupsOf = (made: Board, is: ColumnIs) =>
  Object.fromEntries(columnOf(made, is).groups.map((group) => [group.is, idsOf(group.cards)]))
const linesOf = (made: Board, is: ColumnIs) =>
  columnOf(made, is).groups.flatMap(({ cards }) => cards.map(({ line }) => line))

describe('whose turn it is', () => {
  test('each task stands once, in the column that the engine says, and an archived one nowhere', () => {
    const made = board([
      waits('asks', 'Which colour?'),
      task('red', stands('problem', { what: 'Checks failed on #12', at: NOW }), { pulls: [pull(12, 'red')] }),
      task('writes', stands('works', { at: NOW }), { status: 'running' }),
      task('checked', stands('watches', { waitsFor: 'checks', what: 'Checks run on #13', at: NOW }), {
        pulls: [pull(13, 'running')],
      }),
      task('over', stands('done', { at: NOW })),
      task('away', stands('done', { at: NOW }), { archivedAt: NOW }),
    ])
    expect(groupsOf(made, 'needs')).toEqual({ now: ['asks'], problem: ['red'] })
    expect(groupsOf(made, 'works')).toEqual({ works: ['writes'] })
    expect(groupsOf(made, 'watches')).toEqual({ checks: ['checked'] })
    expect(groupsOf(made, 'done')).toEqual({ finished: ['over'] })
    expect(made).toMatchObject({ all: 5, out: 0, needs: 1, beyond: [] })
  })

  test('"Needs you" counts what the Decision Box counts, and a problem stands under it without being counted', () => {
    const made = board([
      waits('asks', 'Which colour?'),
      task('end', asking('Merge #12?', NOW - HOUR)),
      task('red', stands('problem', { what: 'Failed', at: NOW })),
    ])
    expect(columnOf(made, 'needs').count).toBe(2)
    expect(made.needs).toBe(2)
    expect(groupsOf(made, 'needs').problem).toEqual(['red'])
  })

  test('what needs the user is told apart by what it needs, and an agent that waits is first', () => {
    const made = board([
      task('step', stands('needs', { waitsFor: 'step', what: 'A step waits for your yes', detail: 'Push', at: NOW })),
      task('hands', {
        ...asking('Sign in to the shop', NOW),
        ...{ waitsFor: 'you', what: 'Waits for something that only you can do' },
      }),
      task('end', asking('Merge #12?', NOW, 3)),
      waits('asks', 'Which colour?'),
    ])
    expect(Object.keys(groupsOf(made, 'needs'))).toEqual(['now', 'you', 'answer', 'step'])
    expect(columnOf(made, 'needs').groups.flatMap(({ cards }) => cards.map(({ line, more }) => [line, more]))).toEqual([
      ['Which colour?', 0],
      ['Sign in to the shop', 0],
      ['Merge #12?', 2],
      ['Push', 0],
    ])
  })

  test('a pull request that nothing brings on by itself needs them, by how new it is like all else, and a draft apart', () => {
    const made = board([
      task('draft', ofPull('#2 is a draft', 'Nobody goes on with it'), { pulls: [pull(2, 'draft')] }),
      task('open', ofPull('Merge #3', 'Nothing checks it'), { pulls: [pull(3, 'none')] }),
      task('green', ofPull('Merge #1', 'Its checks passed', NOW - DAY), { pulls: [pull(1, 'green')] }),
      // What there is to do says more than that it is to merge.
      task('wants', ofPull('A review of #4 wants changes', null, NOW - 2 * DAY), { pulls: [pull(4, 'green')] }),
      task('end', asking('Which colour?', NOW - 3 * DAY)),
      waits('asks', 'Which size?', NOW - 4 * DAY),
    ])
    expect(groupsOf(made, 'needs')).toEqual({
      ...{ now: ['asks'], merge: ['open', 'green', 'wants'], draft: ['draft'], answer: ['end'] },
    })
    // The name of the group and the mark of the pull request say it already.
    expect(linesOf(made, 'needs')).toEqual([
      'Which size?',
      null,
      null,
      'A review of #4 wants changes',
      null,
      'Which colour?',
    ])
    expect(columnOf(made, 'needs').count).toBe(6)
  })

  test('what goes on by itself where nobody answers stands apart from what waits for them, and under it', () => {
    const goesOn = (id: string, at: number, { count = 1, since = NOW - HOUR } = {}) =>
      task(id, { ...asking(`Which ${id}?`, since, count), goesOn: { at, turnId: `t-${id}`, asks: [1] } })
    const made = board([
      goesOn('late', NOW + 2 * HOUR),
      goesOn('soon', NOW + HOUR, { since: NOW - 8 * DAY }),
      // Only one of the two things that it asks does: the other waits for them.
      goesOn('part', NOW + HOUR, { count: 2 }),
      waits('asks', 'Which colour?'),
    ])
    expect(groupsOf(made, 'needs')).toEqual({ now: ['asks'], answer: ['part'], goes: ['late', 'soon'] })
    // As the Decision Box counts and marks them. An old one of these is never folded away, because it goes on.
    expect(columnOf(made, 'needs')).toMatchObject({ count: 4, older: [] })
    expect(columnOf(made, 'needs').groups.map(({ mark }) => mark)).toEqual(['needs', 'asks', 'later'])
    const [, soon] = columnOf(made, 'needs').groups.at(-1)?.cards ?? []
    expect(cardWords(soon as BoardCard, { project: 'shop', led: false, unread: false }, NOW)).toBe(
      'Task soon. shop. Needs you, or goes on at 4:00 pm: Which soon? Last activity on Dec 22 at 3:00 pm',
    )
  })

  test('what waits by itself is told apart by what it waits for', () => {
    const waiting = (id: string, waitsFor: TaskState['waitsFor'], what: string, more: About = {}) =>
      task(id, stands('watches', { waitsFor, what, at: NOW }), more)
    const made = board([
      waiting('checks', 'checks', 'Checks run on #1', { pulls: [pull(1, 'running')] }),
      waiting('limit', 'limit', 'Finds out when its limit resets'),
      waiting('runs', 'command', 'A command still runs'),
      waiting('main', 'tasks', '2 of its 5 tasks go on'),
      waiting('bot', 'bot', 'Vecdo Bot looks at it first'),
      waiting('decider', 'decider', 'The Decider looks at it first'),
      waiting('review', 'pull', '#2 waits for its review', { pulls: [pull(2, 'green')] }),
      waiting('merges', 'github', 'GitHub merges #3 by itself', { pulls: [pull(3, 'green')] }),
      waiting('later', 'time', 'Looks again later'),
      waiting('old', undefined, 'Waits for something new'),
    ])
    expect(groupsOf(made, 'watches')).toEqual({
      ...{ checks: ['checks'], limit: ['limit'], command: ['runs'], tasks: ['main'], first: ['bot', 'decider'] },
      ...{ pull: ['review'], github: ['merges'], time: ['later'], other: ['old'] },
    })
    expect([columnOf(made, 'watches').count, columnOf(made, 'holds').count]).toEqual([10, 0])
  })

  test('what nobody watches is on hold, never under "Watching", whether it is paused or waits for what does not come', () => {
    const resting = (id: string, waitsFor: TaskState['waitsFor'], what: string, more: Partial<TaskState> = {}) =>
      task(id, stands('watches', { waitsFor, what, at: NOW, rests: true, ...more }))
    const made = board([
      task('held', stands('paused', { at: NOW })),
      task('ended', stands('stopped', { what: 'Stopped by Vecdo Bot', detail: '2 files are not committed', at: NOW })),
      task('fresh', stands('new', { at: NOW }), { status: 'new' }),
      resting('main', 'tasks', 'Of its 3 tasks, 1 needs you'),
      resting('after', 'pull', '#2 goes in after #1'),
      resting('lost', 'checks', 'Checks run on #3', { asOf: NOW - 2 * DAY }),
    ])
    expect(groupsOf(made, 'holds')).toEqual({
      ...{ below: ['main'], behind: ['after'], silent: ['lost'] },
      ...{ paused: ['held'], stopped: ['ended'], new: ['fresh'] },
    })
    expect(linesOf(made, 'holds')).toEqual([
      ...['Of its 3 tasks, 1 needs you', '#2 goes in after #1', 'Checks run on #3'],
      ...[null, 'Stopped by Vecdo Bot · 2 files are not committed', null],
    ])
    expect(columnOf(made, 'watches')).toMatchObject({ count: 0, groups: [], older: [] })
    expect(columnOf(made, 'holds')).toMatchObject({ name: 'On hold', count: 6 })
  })

  test('what is over is told apart by its pull request, and merged never means that users have it', () => {
    const made = board([
      task('in', stands('done', { what: '#4 was merged', at: NOW }), { pulls: [pull(4, 'merged')] }),
      task('out', stands('done', { what: '#5 was closed without being merged', at: NOW }), {
        pulls: [pull(5, 'closed')],
      }),
      task('words', stands('done', { at: NOW })),
    ])
    expect(groupsOf(made, 'done')).toEqual({ merged: ['in'], closed: ['out'], finished: ['words'] })
    expect(columnOf(made, 'done').groups[0]?.name).toBe('Merged, maybe not released yet')
  })

  test('a task that goes on soon, and one whose question Vecdo Bot looks at, do not look as if they worked', () => {
    const made = board([
      task('writes', stands('works', { at: NOW }), { status: 'running' }),
      task('soon', stands('works', { what: 'Goes on soon', at: NOW }), {
        lined: { since: NOW, before: 1, waitsFor: 'turn' } as never,
      }),
      task('looked', stands('works', { waitsFor: 'bot', what: 'Vecdo Bot looks at what it asks', detail: 'Which?' })),
    ])
    expect(groupsOf(made, 'works')).toEqual({ works: ['writes'], looks: ['looked'], next: ['soon'] })
    expect(linesOf(made, 'works')).toEqual([null, null, 'Which?'])
    // So the name of the column moves only for the first.
    expect(hasWork(columnOf(made, 'works'))).toBe(true)
  })

  test('the name of "Working" moves for nothing that only waits, and not when it is empty', () => {
    const waiting = board([
      task('soon', stands('works', { what: 'Goes on soon', at: NOW }), {
        lined: { since: NOW, before: 1, waitsFor: 'turn' } as never,
      }),
      task('looked', stands('works', { waitsFor: 'bot', what: 'Vecdo Bot looks at what it asks', detail: 'Which?' })),
      task('limit', stands('watches', { waitsFor: 'limit', what: 'At its limit', at: NOW })),
      task('held', stands('paused', { at: NOW })),
    ])
    expect([hasWork(columnOf(waiting, 'works')), hasWork(columnOf(board([]), 'works'))]).toEqual([false, false])
  })
})

describe('a main chat', () => {
  test('stands there once for the questions of its tasks, which stand nowhere else', () => {
    const made = board([
      task('main', stands('needs', { waitsFor: 'answer', what: 'A question from one of its tasks', at: NOW })),
      waits('one', 'Which colour?', NOW, { lead: 'main' }),
      task('two', stands('works', { at: NOW }), { lead: 'main', status: 'running' }),
    ])
    expect(groupsOf(made, 'needs')).toEqual({ now: ['main'] })
    expect(linesOf(made, 'needs')).toEqual(['Task one: Which colour?'])
    expect(groupsOf(made, 'works')).toEqual({ works: ['two'] })
    expect(columnOf(made, 'needs').count).toBe(1)
  })
})

describe('what a card says', () => {
  test('nothing twice: not what its group is called, nor what the mark of its pull request shows', () => {
    const made = board([
      task('red', stands('problem', { what: 'Checks failed on #12', at: NOW }), { pulls: [pull(12, 'red')] }),
      task('other', stands('problem', { what: 'Checks failed on #12', at: NOW }), { pulls: [pull(1, 'red')] }),
      task('broke', stands('problem', { what: 'Failed', detail: 'No room on the disk', at: NOW })),
      task('same', stands('problem', { what: 'Failed', detail: 'Failed', at: NOW })),
      task('runs', stands('watches', { waitsFor: 'command', what: 'A command still runs', at: NOW })),
      task('named', {
        ...stands('watches', { waitsFor: 'command', what: 'A command still runs', at: NOW }),
        detail: 'CI of main',
      }),
    ])
    expect(linesOf(made, 'needs')).toEqual([null, 'Checks failed on #12', 'Failed · No room on the disk', 'Failed'])
    expect(linesOf(made, 'watches')).toEqual([null, 'CI of main'])
  })

  test('what says more than the mark of a pull request is never left out, and a repository before the number neither', () => {
    const closed = (id: string, n: number, what: string) =>
      task(id, stands('done', { what, at: NOW - n }), { pulls: [pull(12, 'closed')] })
    const made = board([
      closed('all', 1, '#12 was closed without being merged'),
      closed('repo', 2, 'shop#12 was closed without being merged'),
      closed('left', 3, '#12 was closed, and 7 files are not committed'),
      closed('other', 4, 'api#12 was closed without being merged'),
    ])
    expect(linesOf(made, 'done')).toEqual([
      ...[null, null, '#12 was closed, and 7 files are not committed'],
      'api#12 was closed without being merged',
    ])
  })

  test('a card begins with what is nowhere but in the folder of its task, and not with what its mark shows already', () => {
    const closed = (id: string, n: number, more: string) => {
      const what = `#12 was closed without being merged${more}`
      return task(id, stands('done', { what, at: NOW - n }), { pulls: [pull(12, 'closed')] })
    }
    const made = board([
      closed('one', 1, ', and not all of its folders can be read'),
      closed('more', 2, ', 1 commit did not go in, and 7 files are not committed'),
    ])
    expect(linesOf(made, 'done')).toEqual([
      'Not all of its folders can be read',
      '1 commit did not go in, and 7 files are not committed',
    ])
    // Who hears the screen hears it once.
    const [card] = made.columns.find(({ is }) => is === 'done')?.groups.flatMap(({ cards }) => cards) ?? []
    const words = card ? cardWords(card, { project: 'Shop', led: false, unread: false }, NOW) : ''
    expect(words.match(/folders can be read/gi)).toHaveLength(1)
  })

  test('when it goes on, and once above those that go on together', () => {
    const at = (hour: number) => new Date(2026, 11, 30, hour, 0).getTime()
    const limit = (id: string, until: number) =>
      task(id, stands('watches', { waitsFor: 'limit', what: 'At its limit', until, at: NOW }))
    const apart = board([limit('late', at(22)), limit('early', at(17))])
    expect(linesOf(apart, 'watches')).toEqual(['Goes on at 10:00 pm', 'Goes on at 5:00 pm'])

    const together = board([limit('a', at(17)), limit('b', at(17))])
    expect(columnOf(together, 'watches').groups[0]?.says).toBe('Goes on at 5:00 pm')
    expect(linesOf(together, 'watches')).toEqual([null, null])

    const looks = (detail: string | null, until = at(17)) =>
      stands('watches', { waitsFor: 'time', what: 'Looks again later', detail, until, at: NOW })
    const later = board([
      task('plain', looks(null)),
      task('named', looks('Count the carts', at(18))),
      // Its time is over, and it begins in a moment.
      task('over', looks('Look at the logs', at(14))),
    ])
    expect(linesOf(later, 'watches')).toEqual([
      'Looks again at 5:00 pm',
      'Looks again at 6:00 pm · Count the carts',
      'Look at the logs',
    ])
  })

  test('what is asked, where Vecdo Bot, the Decider or a main chat looks at it first', () => {
    const first = (id: string, waitsFor: TaskState['waitsFor'], detail: string | null) =>
      task(id, stands('watches', { waitsFor, what: 'Vecdo Bot looks at it first', detail, at: NOW }))
    const made = board([first('a', 'bot', 'Which runner?'), first('b', 'decider', null)])
    expect(linesOf(made, 'watches')).toEqual(['Which runner?', 'Vecdo Bot looks at it first'])
  })

  test('questions stay on their cards, also when they are the same words', () => {
    const made = board([waits('a', 'Merge it?'), waits('b', 'Merge it?')])
    expect(columnOf(made, 'needs').groups[0]?.says).toBeNull()
    expect(linesOf(made, 'needs')).toEqual(['Merge it?', 'Merge it?'])
  })

  test('only what an ended answer asks can be put away: an agent that waits cannot', () => {
    const made = board([waits('waits', 'Which?'), task('end', asking('Merge it?', NOW - HOUR))])
    const cards = columnOf(made, 'needs').groups.flatMap((group) => group.cards)
    expect(cards.map(({ id, asked }) => [id, asked])).toEqual([
      ['waits', undefined],
      ['end', { chatId: 'c-end', at: NOW - HOUR }],
    ])
  })
})

describe('what a card says to who hears the screen', () => {
  const about = { project: 'shop', led: false, unread: false }
  const only = (made: Board) => {
    const cards = made.columns.flatMap(({ groups }) => groups.flatMap((group) => group.cards))
    if (cards.length !== 1 || !cards[0]) throw new Error(`${cards.length} cards`)
    return cards[0]
  }
  const wordsOf = (one: Task, more: Partial<Parameters<typeof cardWords>[1]> = {}) =>
    cardWords(only(board([one])), { ...about, ...more }, NOW)

  test('all that its marks and its place say to the eye, each once', () => {
    const green = task(
      'green',
      stands('watches', { waitsFor: 'pull', what: '#12 is green, not merged yet', at: NOW }),
      {
        pulls: [pull(12, 'green'), pull(13, 'draft')],
      },
    )
    expect(wordsOf(green, { led: true, unread: true })).toBe(
      [
        ...['Task green', 'shop', 'Watching'],
        'Pull request #12 · Checks passed, not merged yet · since 2:00 pm',
        ...['Pull request #13 · A draft · since 2:00 pm', 'Last activity at 3:00 pm', 'Led by Vecdo Bot', 'Unread'],
      ].join('. '),
    )
    expect(wordsOf(waits('asks', 'Which colour?'))).toBe(
      'Task asks. shop. Needs you now: Which colour? Last activity at 2:00 pm',
    )
    expect(wordsOf(task('end', asking('Merge it?', NOW - 26 * HOUR, 3)))).toBe(
      'Task end. shop. Needs you: Merge it? +2. Last activity on Dec 29 at 1:00 pm',
    )
    expect(wordsOf(task('writes', stands('works', { at: NOW }), { status: 'running' }))).toBe(
      'Task writes. shop. Working. Last activity at 3:00 pm',
    )
  })

  test('what its time is: when something last happened in its task, with the day where that is not today', () => {
    expect(timeWords({ at: NOW - HOUR }, NOW)).toBe('Last activity at 2:00 pm')
    expect(timeWords({ at: NOW - 5 * DAY }, NOW)).toBe('Last activity on Dec 25 at 3:00 pm')
    // A step of a task that goes on has waited since then, whatever its task did meanwhile.
    expect(timeWords({ at: NOW - HOUR, aside: 'step' }, NOW)).toBe('Since 2:00 pm')
    expect(timeWords({ at: NOW - 5 * DAY, aside: 'question' }, NOW)).toBe('Since Dec 25 at 3:00 pm')
  })
})

describe('the newest first, as the owner asked on 2027-01-02', () => {
  const names = (made: Board, is: ColumnIs) => columnOf(made, is).groups.map((group) => group.is)
  const watches = (id: string, waitsFor: TaskState['waitsFor'], at: number, more: About = {}) =>
    task(id, stands('watches', { waitsFor, what: null, at }), more)

  test('the cards of a group, all of them, by when something last happened in their tasks', () => {
    const over = (n: number) => task(`over-${n}`, stands('done', { at: NOW - n * HOUR }))
    const made = board([
      ...[5, 2, 8, 1, 7, 3, 6, 4].map(over),
      // It has stood like that for long, and its agent did something a moment ago, or it was let go on.
      task('answered', stands('done', { at: NOW - 9 * HOUR }), { updatedAt: NOW - HOUR / 2 }),
    ])
    const { cards } = columnOf(made, 'done').groups[0] ?? { cards: [] }
    expect(idsOf(cards)).toEqual(['answered', ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `over-${n}`)])
    // And that time stands on them.
    expect(cards.slice(0, 2).map(({ at }) => at)).toEqual([NOW - HOUR / 2, NOW - HOUR])
  })

  test('the groups of a column by their newest card, and those of the same moment as before', () => {
    const made = board([
      watches('reviewed', 'pull', NOW - 17 * HOUR, { pulls: [pull(1, 'running')] }),
      watches('runs-1', 'command', NOW - HOUR / 4),
      watches('runs-2', 'command', NOW - HOUR / 8),
      watches('main', 'tasks', NOW - 15 * HOUR),
      watches('later-1', 'time', NOW - 30 * HOUR),
      watches('later-2', 'time', NOW - 7 * HOUR),
      watches('asked', 'github', NOW - 7 * HOUR),
      task('new', stands('new', { at: NOW - 9 * HOUR })),
      task('stopped', stands('stopped', { at: NOW - 2 * HOUR })),
      task('paused', stands('paused', { at: NOW - 9 * HOUR })),
    ])
    expect(names(made, 'watches')).toEqual(['command', 'github', 'time', 'tasks', 'pull'])
    expect(groupsOf(made, 'watches')).toMatchObject({ command: ['runs-2', 'runs-1'], time: ['later-2', 'later-1'] })
    expect(names(made, 'holds')).toEqual(['stopped', 'paused', 'new'])
  })

  test('but an agent that waits is always first, and what does not wait for the user never above what does', () => {
    const goes = { ...asking('Which link?', NOW), goesOn: { at: NOW + HOUR, turnId: 't', asks: [1] } }
    const made = board([
      task('red', stands('problem', { what: 'Failed', at: NOW })),
      task('goes', goes),
      task('step', stands('needs', { waitsFor: 'step', what: 'A step waits for your yes', at: NOW - 2 * HOUR })),
      task('asks', asking('Which colour?', NOW - 3 * HOUR)),
      waits('blocked', 'Which folder?', NOW - 4 * HOUR),
    ])
    expect(names(made, 'needs')).toEqual(['now', 'step', 'answer', 'goes', 'problem'])
    // What agents work on has no name above it but that of the column, so it stands right under that.
    const working = board([
      task('soon', stands('works', { what: 'Goes on soon', at: NOW }), {
        lined: { since: NOW, before: 1, waitsFor: 'turn' } as never,
      }),
      task('writes', stands('works', { at: NOW - 5 * HOUR }), { status: 'running' }),
    ])
    expect(names(working, 'works')).toEqual(['works', 'next'])
  })

  test('nothing moves while agents only write, and those of the same moment stay as they are', () => {
    const working = (written: number) =>
      board(
        ['c', 'a', 'b'].map((id, n) =>
          task(id, stands('works', { at: NOW - HOUR }), { status: 'running', lastSeq: n === 2 ? written : 1 }),
        ),
      )
    expect(groupsOf(working(1), 'works')).toEqual({ works: ['c', 'a', 'b'] })
    expect(groupsOf(working(500), 'works')).toEqual(groupsOf(working(1), 'works'))
  })
})

describe('what nobody touched for a week', () => {
  const old = NOW - 8 * DAY

  test('is folded where nothing goes on by itself, and still counted', () => {
    const made = board([
      ...[1, 2, 3].map((n) => task(`new-${n}`, stands('done', { at: NOW - n }))),
      task('old', stands('done', { at: old })),
      task('older', stands('done', { at: old - DAY })),
    ])
    const done = columnOf(made, 'done')
    expect(idsOf(done.older)).toEqual(['old', 'older'])
    expect(done.count).toBe(5)
  })

  test('never is what goes on, an agent that waits, or a pull request that is to be merged, but a draft is', () => {
    const made = board([
      ...[1, 2].map((n) => task(`merge-${n}`, ofPull(`Merge #${n}`, null, old), { pulls: [pull(n, 'green')] })),
      task('draft', ofPull('#3 is a draft', null, old), { pulls: [pull(3, 'draft')] }),
      ...[1, 2, 3, 4].map((n) => waits(`waits-${n}`, 'Which?', old)),
      ...[1, 2, 3, 4].map((n) => task(`asked-${n}`, asking('Merge it?', old))),
      ...[1, 2, 3, 4].map((n) => task(`runs-${n}`, stands('watches', { waitsFor: 'command', at: old }))),
    ])
    expect(columnOf(made, 'watches').older).toEqual([])
    expect(groupsOf(made, 'needs')).toEqual({
      ...{ now: ['waits-1', 'waits-2', 'waits-3', 'waits-4'], merge: ['merge-1', 'merge-2'] },
    })
    expect(columnOf(made, 'needs').older).toHaveLength(5)
    // The number of the Decision Box has them all.
    expect(columnOf(made, 'needs').count).toBe(11)
  })

  test('is folded in its own group where the number of the column does not have it, so that each number says what it counts', () => {
    const made = board([
      ...[1, 2, 3].map((n) => task(`new-${n}`, stands('problem', { what: 'Failed', at: NOW - n }))),
      task('old', stands('problem', { what: 'Failed', at: old })),
    ])
    const needs = columnOf(made, 'needs')
    expect([needs.count, needs.older]).toEqual([0, []])
    const [problem] = needs.groups
    if (!problem) throw new Error('no group')
    expect([idsOf(problem.cards), idsOf(problem.older)]).toEqual([['new-1', 'new-2', 'new-3'], ['old']])
    expect(numberOf(problem)).toBe(4)
  })

  test('a column of three has nothing to fold', () => {
    const made = board([1, 2, 3].map((n) => task(`old-${n}`, stands('done', { at: old - n }))))
    expect(columnOf(made, 'done').older).toEqual([])
  })
})

describe('steps that were set aside', () => {
  const step = (decisionId: string, workspaceId: string): BotAside =>
    ({
      ...{ decisionId, workspaceId, chatId: `c-${workspaceId}`, name: 'Task', project: 'shop', category: 'push' },
      ...{ title: 'Push to main?', detail: 'git push', about: null, consequence: null, backup: null, why: null },
      ...{ times: 1, at: NOW },
    }) as BotAside

  test('stand with what needs the user while their tasks go on, and once where the task itself waits for the yes', () => {
    const made = board(
      [
        task('goes', stands('works', { at: NOW }), { status: 'running' }),
        task(
          'ended',
          stands('needs', { waitsFor: 'step', what: 'A step waits for your yes', detail: 'Push', at: NOW }),
        ),
      ],
      { aside: [step('s-1', 'goes'), step('s-2', 'ended'), step('s-3', 'gone')] },
    )
    expect(groupsOf(made, 'needs')).toEqual({ step: ['ended'], aside: ['s-1'] })
    // What it is, and its command, so that no two look the same.
    expect(linesOf(made, 'needs')).toEqual(['Push', 'Push to main: git push'])
    // Its task works on, and nobody waits for that yes.
    expect(columnOf(made, 'needs').count).toBe(1)
    expect(groupsOf(made, 'works')).toEqual({ works: ['goes'] })
  })
})

describe('what Vecdo Bot left to the user of what tasks asked', () => {
  const left = (workspaceId: string, ...asks: string[]): BotLeft =>
    ({
      ...{ workspaceId, chatId: `c-${workspaceId}`, name: 'Task', project: 'shop', at: NOW - 2 * HOUR },
      asks: asks.map((text) => ({ text, options: [], recommended: null })),
    }) as BotLeft
  const goes = (id: string, about: About = {}) =>
    task(id, stands('works', { at: NOW }), { status: 'running', ...about })

  test('stands with what needs them while its task goes on, with all of it, and can be taken off', () => {
    const asks = [
      { text: 'Release 0.2 now?', options: ['Now', 'On Monday'], recommended: 'On Monday' },
      { text: 'Which day?', options: [], recommended: null },
    ]
    const made = board([goes('goes')], { left: [{ ...left('goes'), asks }] })
    expect(groupsOf(made, 'needs')).toEqual({ asked: ['c-goes'] })
    const [card] = columnOf(made, 'needs').groups[0]?.cards ?? []
    // In the chat of its task it stands far above by now, so none of it is cut or only counted here.
    expect(card).toMatchObject({
      ...{ line: null, more: 0, asks, at: NOW - 2 * HOUR, aside: 'question' },
      asked: { chatId: 'c-goes', at: NOW - 2 * HOUR },
    })
    expect(asks.map(choicesOf)).toEqual(['Now · On Monday (recommended)', ''])
    expect(cardWords(card as BoardCard, { project: 'shop', led: true, unread: false }, NOW)).toContain(
      'Release 0.2 now? Now · On Monday (recommended). Which day? Since',
    )
    // Its task works on, so it is not what needs them now, and the task itself stands where it is.
    expect(columnOf(made, 'needs').count).toBe(0)
    expect(groupsOf(made, 'works')).toEqual({ works: ['goes'] })
  })

  test('is not said twice where the task itself needs them, nor of one that is gone', () => {
    const made = board([task('end', asking('Release 0.2 now?', NOW - HOUR))], {
      left: [left('end', 'Release 0.2 now?'), left('gone', 'Merge it?'), left('end')],
    })
    expect(groupsOf(made, 'needs')).toEqual({ answer: ['end'] })
  })

  test('is told of a task that the filters leave out too', () => {
    const made = board([goes('shop-goes'), goes('app-goes', { project: 'app' })], {
      left: [left('app-goes', 'Which day?')],
      isShown: shownBy({ projects: ['shop'], goals: [], visibility: [] }, []),
    })
    expect(groupsOf(made, 'needs')).toEqual({})
    expect(idsOf(made.beyond)).toEqual(['c-app-goes'])
  })
})

describe('filters', () => {
  const tasks = [
    waits('shop-asks', 'Which?'),
    waits('app-asks', 'Which one?', NOW, { project: 'app' }),
    task('shop-works', stands('works', { at: NOW }), { status: 'running' }),
    task('app-works', stands('works', { at: NOW }), { status: 'running', project: 'app' }),
    task('web-works', stands('works', { at: NOW }), { status: 'running', project: 'web' }),
  ]
  const goal = (title: string, ...ids: string[]) =>
    ({ title, steps: ids.map((id) => ({ text: id, done: false, task: { workspaceId: id } })) }) as unknown as BotGoal
  const chats = tasks.map(({ chat }) => chat)

  test('several projects can be chosen, and what needs the user elsewhere is not hidden', () => {
    const made = board(tasks, { isShown: shownBy({ projects: ['shop', 'web'], goals: [], visibility: [] }, []) })
    expect(groupsOf(made, 'works')).toEqual({ works: ['shop-works', 'web-works'] })
    expect(groupsOf(made, 'needs')).toEqual({ now: ['shop-asks'] })
    expect(idsOf(made.beyond)).toEqual(['app-asks'])
    expect(made.out).toBe(1)
    // The number of the Decision Box has it all the same.
    expect([columnOf(made, 'needs').count, made.needs]).toEqual([1, 2])
  })

  test('several goals are "or", and a goal and a project are "and"', () => {
    const goals = goalsOf([goal('Checkout', 'shop-works', 'app-works'), goal('Site', 'web-works')], tasks, chats)
    const all = { projects: [], goals: [], visibility: [] }
    const both = board(tasks, { isShown: shownBy({ ...all, goals: ['Checkout', 'Site'] }, goals) })
    expect(groupsOf(both, 'works')).toEqual({ works: ['shop-works', 'app-works', 'web-works'] })
    const one = board(tasks, { isShown: shownBy({ ...all, projects: ['app'], goals: ['Checkout'] }, goals) })
    expect(groupsOf(one, 'works')).toEqual({ works: ['app-works'] })
  })

  test('a goal has the tasks that its tasks split off too, and one without a task there is no choice', () => {
    const more = [
      ...tasks,
      task('part', stands('works', { at: NOW }), { lead: 'shop-works' }),
      task('part-of-it', stands('works', { at: NOW }), { lead: 'part' }),
      task('put-away', stands('done', { at: NOW }), { archivedAt: NOW }),
    ]
    const known = goalsOf(
      [goal('Checkout', 'shop-works'), goal('Over', 'put-away'), goal('Checkout', 'web-works')],
      more,
      more.map(({ chat }) => chat),
    )
    expect(known.map(({ id, tasks }) => [id, [...tasks].toSorted()])).toEqual([
      ['Checkout', ['part', 'part-of-it', 'shop-works', 'web-works']],
    ])
  })

  test('tasks that belong to each other in a circle end nothing in a loop', () => {
    const round = [
      task('a', stands('works', { at: NOW }), { lead: 'b' }),
      task('b', stands('works', { at: NOW }), { lead: 'a' }),
    ]
    expect(
      goalsOf(
        [goal('Other', 'c')],
        round,
        round.map(({ chat }) => chat),
      ),
    ).toEqual([])
  })
})

test('a project or a goal that is gone filters nothing, and what is still there stays chosen', () => {
  const goals = [{ id: 'Checkout', tasks: new Set(['a']) }]
  const view = { ...DEFAULT_BOARD, projects: ['shop', 'gone'], goals: ['Over'] }
  expect(viewOf(view, [{ id: 'shop' }], goals)).toEqual({ ...DEFAULT_BOARD, projects: ['shop'], goals: [] })
  // Nothing to change: the same one, so that nothing is drawn again for it.
  const kept = { ...DEFAULT_BOARD, projects: ['shop'], goals: ['Checkout'] }
  expect(viewOf(kept, [{ id: 'shop' }, { id: 'app' }], goals)).toBe(kept)
})

test('the view of the Board is read back, and what is not one is as at the start', () => {
  expect(keptBoard(null)).toEqual(DEFAULT_BOARD)
  expect(keptBoard('nonsense')).toEqual(DEFAULT_BOARD)
  expect(
    keptBoard({ projects: ['a', 'a', 1], goals: 'One', open: ['holds', 'gone', 'needs'], beside: 'holds' }),
  ).toEqual({
    ...{ projects: ['a'], goals: ['One'], visibility: [], open: ['needs', 'holds'], beside: 'holds' },
  })
  expect(keptBoard({ visibility: ['hidden', 'hidden', 2] }).visibility).toEqual(['hidden'])
  // As a version kept it that had no column for what is on hold: what they folded there stays folded, and so is that one.
  expect(keptBoard({ folded: ['done', 'gone'], beside: 'done' })).toEqual({
    ...{ ...DEFAULT_BOARD, open: ['needs', 'works', 'watches'], beside: 'done' },
  })
  // Not one column would be left to look at.
  expect(keptBoard({ folded: ['needs', 'works', 'watches', 'done'], beside: 'needs' })).toEqual(DEFAULT_BOARD)
  expect(keptBoard({ open: [] })).toEqual(DEFAULT_BOARD)
})

test('a column folds and opens with the same press, and the last one that is open never leaves nothing to look at', () => {
  const { open } = DEFAULT_BOARD
  expect(open).toEqual(['needs', 'works', 'watches', 'done'])
  expect(withFolded(open, 'holds').toSorted()).toEqual([...open, 'holds'].toSorted())
  expect(withFolded(withFolded(open, 'done'), 'needs')).toEqual(['works', 'watches'])
  expect(withFolded(['done'], 'done')).toEqual(open)
})

test('every group says what it is, but for the one that is what its column is called', () => {
  const unnamed = (Object.keys(KINDS) as KindIs[]).filter((is) => KINDS[is].name === null)
  expect(unnamed).toEqual(['works'])
  const names = Object.values(KINDS).flatMap(({ name }) => name ?? [])
  expect(new Set(names).size).toBe(names.length)
})
