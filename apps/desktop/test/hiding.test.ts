import type { Project, VecdoBot } from '@vecdo/protocol'
import { describe, expect, test } from 'vitest'
import {
  ALL_PUT_AWAY,
  foundPutAway,
  hiddenProjectsOf,
  projectsOfPutAway,
  putAwayByDay,
  putAwayOf,
  putAwayWords,
} from '../src/renderer/archive/plan.ts'
import { type Board, boardOf, cardWords, shownBy } from '../src/renderer/board/plan.ts'
import { asideMeanwhile } from '../src/renderer/bot/plan.ts'
import { searchSections } from '../src/renderer/search/plan.ts'
import { unusedTasks } from '../src/renderer/settings/storage.ts'
import {
  hiddenWords,
  hidNote,
  inView,
  isAway,
  isHidden,
  seenOf,
  visibilityFilter,
} from '../src/renderer/shell/hiding.ts'
import { boxOf } from '../src/renderer/shell/lead.ts'
import type { Task } from '../src/renderer/shell/plan.ts'
import { DAY, dataOf, HOUR, NOW, over, task, waits, works } from './board-tasks.ts'
import { asking, stands } from './states.ts'

// A task that the user hid is out of the lists and nothing else: what every place of the app shows of it, when one is
// there again although nobody showed it, and where all that is hidden or archived is found. The rule itself is one for
// every client, with its tests in packages/protocol and apps/engine/test/hide-task.test.ts.

/** The same task, hidden `at`. `needs`: it needed the user already then. */
const hide = (one: Task, at = NOW, needs = false): Task => ({
  ...one,
  workspace: { ...one.workspace, hiddenAt: at, hiddenNeeds: needs },
})
const archive = (one: Task, at = NOW): Task => ({ ...one, workspace: { ...one.workspace, archivedAt: at } })
const titles = (tasks: readonly Task[]) => tasks.map(({ chat }) => chat.title)
const nameOf = (id: string) => (id === 'shop' ? 'ဆိုင်' : 'mobile-app')

describe('which tasks the lists leave out', () => {
  test('one that works, rests or is watched, and not one that came to need the user after that', () => {
    const before = NOW - 2 * HOUR
    const [goes, rests] = [hide(works('Goes'), before), hide(over('Rests', NOW - DAY), before)]
    expect([goes, rests].map(isAway)).toEqual([true, true])
    // To hide one that works stops nothing, and when it ends well nothing calls it back either.
    expect(isAway(hide(over('Ended', NOW), before))).toBe(true)
    const [asks, failed] = [
      hide(waits('Asks', 'Which green?'), before),
      hide(task('Failed', stands('problem', { what: 'Failed', at: NOW })), before),
    ]
    expect([asks, failed].map(isAway)).toEqual([false, false])
    // It is still hidden, and says why it is there.
    expect([asks, failed].map(isHidden)).toEqual([true, true])
    expect([goes, asks, failed, works('Seen')].map(hiddenWords)).toEqual([
      'Hidden',
      'Hidden, and here again because it needs you',
      'Hidden, and here again because a problem stopped it',
      null,
    ])
  })

  test('what needed the user already when they hid it stays out until something newer does', () => {
    const asked = task('Merge it?', asking('Merge #12?', NOW - HOUR))
    expect(isAway(hide(asked, NOW, true))).toBe(true)
    // It asks again after that.
    expect(isAway(hide(task('Merge it?', asking('Merge #13?', NOW + HOUR)), NOW, true))).toBe(false)
  })

  test('an archived one is in no list and so is not hidden, whatever it was before', () => {
    const both = archive(hide(over('Both')))
    expect([isHidden(both), hiddenWords(both)]).toEqual([false, null])
  })
})

describe('the filter', () => {
  const [seen, away, back] = [over('Seen'), hide(over('Away')), hide(waits('Back', 'Which?'), NOW - 2 * HOUR)]
  const all = [seen, away, back]

  test('is there only while something is hidden, and shows then what is asked for', () => {
    expect(visibilityFilter(seenOf([seen], []), () => {})).toEqual([])
    // What was chosen before the last one was shown again filters nothing any more, so nothing seems lost.
    expect(seenOf([seen], ['hidden'])).toEqual({ visibility: [], hidden: 0, tasks: [seen] })

    const usual = seenOf(all, [])
    expect([titles(usual.tasks), usual.hidden]).toEqual([['Seen', 'Back'], 2])
    const [filter] = visibilityFilter(usual, () => {})
    expect(filter?.usual).toEqual({ name: 'All but hidden', label: '2 hidden' })
    expect(filter?.options.map(({ name, detail }) => [name, detail])).toEqual([
      ['Hidden', '2'],
      ['Not hidden', undefined],
    ])
  })

  test('of which several can be chosen like of every other', () => {
    const by = (...chosen: string[]) => titles(seenOf(all, chosen).tasks.filter((one) => inView(chosen, one)))
    expect(by()).toEqual(['Seen', 'Back'])
    // One that needs the user is hidden all the same.
    expect(by('hidden')).toEqual(['Away', 'Back'])
    expect(by('shown')).toEqual(['Seen'])
    expect(by('hidden', 'shown')).toEqual(['Seen', 'Away', 'Back'])
    // What is not a choice is none.
    expect(seenOf(all, ['nonsense']).visibility).toEqual([])
  })
})

test('what is said afterwards names one task, with those that it split off, and counts several', () => {
  const [one, two] = [over('Pay'), over('Ship')]
  expect(hidNote([one], 1, true)).toBe('“Pay” is hidden.')
  expect(hidNote([one], 2, true)).toBe('“Pay” and its task are hidden.')
  expect(hidNote([one], 4, true)).toBe('“Pay” and its 3 tasks are hidden.')
  expect(hidNote([hide(one)], 1, false)).toBe('“Pay” is in the lists again.')
  expect(hidNote([one, two], 5, true)).toBe('5 tasks are hidden.')
  expect(hidNote([hide(one), hide(two)], 5, false)).toBe('5 tasks are in the lists again.')
  // One that newly needed the user was there already, but not the tasks that it split off.
  const back = hide(waits('Back', 'Which?'), NOW - HOUR)
  expect(hidNote([back], 1, false)).toBe('“Back” stays in the lists.')
  expect(hidNote([back], 3, false)).toBe('“Back” and its 2 tasks are in the lists again.')
})

describe('what counts them', () => {
  const quiet = hide(task('Quiet', asking('Merge #1?', NOW - HOUR)), NOW, true)
  const loud = hide(waits('Loud', 'Which green?'), NOW - 2 * HOUR)

  test('the number of what needs the user has one that newly needs them, and not what they put away with its question', () => {
    const tasks = [quiet, loud, waits('Seen', 'Which red?')]
    const data = dataOf(tasks)
    expect(boxOf(data, tasks).map(({ task: of }) => of.chat.title)).toEqual(['Loud', 'Seen'])
    // The Board while its filter shows the hidden ones too, where the number stands above all of them.
    expect(boxOf(data, tasks, true).map(({ task: of }) => of.chat.title)).toEqual(['Loud', 'Seen', 'Quiet'])
  })

  test('the Board has them only when its filter asks for them, and a card says that it is hidden', () => {
    const tasks = [quiet, loud, works('Goes'), hide(works('Goes away'))]
    const board = (chosen: string[]): Board => {
      const { tasks: about } = seenOf(tasks, chosen)
      const isShown = shownBy({ projects: [], goals: [], visibility: chosen }, [])
      return boardOf({ tasks: about, box: boxOf(dataOf(tasks), about, chosen.length > 0), isShown }, NOW)
    }
    const inColumns = (made: Board) =>
      made.columns.flatMap(({ groups }) => groups.flatMap(({ cards }) => cards.map(({ task: of }) => of.chat.title)))
    expect(inColumns(board([])).toSorted()).toEqual(['Goes', 'Loud'])
    expect(inColumns(board(['hidden'])).toSorted()).toEqual(['Goes away', 'Loud', 'Quiet'])
    expect(inColumns(board(['shown']))).toEqual(['Goes'])
    const [card] = board([]).columns.flatMap(({ groups }) => groups.flatMap(({ cards }) => cards))
    if (!card) throw new Error('No card')
    expect(cardWords(card, { project: 'ဆိုင်', led: false, unread: false }, NOW)).toContain(
      'Hidden, and here again because it needs you',
    )
  })

  test('a step that is set aside in a hidden task is not in the number beside the Decision Box either', () => {
    const [seen, away] = [works('Seen'), hide(works('Away'))]
    const aside = [seen, away].map(({ workspace }) => ({ workspaceId: workspace.id }))
    const bot = { board: { aside } } as unknown as VecdoBot
    const count = (hidden: readonly Task[]) =>
      asideMeanwhile(bot, [], new Set(hidden.map(({ workspace }) => workspace.id)))
    expect([count([]), count([away])]).toEqual([2, 1])
  })
})

describe('nothing takes one because it is hidden', () => {
  test('those that nobody used for 30 days, which one press archives, are without it, and it is counted', () => {
    const [old, kept] = [over('Old', NOW - 60 * DAY), hide(over('Kept', NOW - 60 * DAY), NOW - 50 * DAY)]
    const row = ({ workspace }: Task) => ({ workspaceId: workspace.id, bytes: 5, built: 0, busy: false })
    const storage = { projects: [{ projectId: 'shop', tasks: [row(old), row(kept)], history: 0, backups: 0 }] }
    const { tasks, hidden } = unusedTasks(
      storage as unknown as Parameters<typeof unusedTasks>[0],
      [old.workspace, kept.workspace],
      [old.chat, kept.chat],
      NOW,
    )
    expect(tasks.map(({ workspaceId }) => workspaceId)).toEqual([old.workspace.id])
    expect(hidden).toBe(1)
  })
})

describe('search finds it, with a mark', () => {
  const tasks = [over('Checkout', NOW - HOUR), hide(over('Checkout old', NOW)), archive(over('Checkout oldest', NOW))]
  const projects = [{ id: 'shop', name: 'ဆိုင်', git: true }] as Project[]

  test('by its words, and a hidden one never among the recent ones', () => {
    const [recent] = searchSections('', tasks, projects, null)
    expect(recent?.rows.map(({ name, away }) => [name, away])).toEqual([
      ['Checkout oldest', 'archived'],
      ['Checkout', undefined],
    ])
    const [found] = searchSections('checkout', tasks, projects, [])
    expect(found?.rows.map(({ name, away }) => [name, away])).toEqual([
      ['Checkout old', { hidden: 'Hidden' }],
      ['Checkout oldest', 'archived'],
      ['Checkout', undefined],
    ])
  })

  test('and the page of all of them, by what somebody would type who looks for it', () => {
    const pages = (words: string) =>
      searchSections(words, tasks, projects, []).flatMap(({ heading, rows }) =>
        heading === 'Pages' ? rows.map(({ name }) => name) : [],
      )
    for (const words of ['hidden', 'hide', 'arch', 'restore', 'archived tasks', 'archived a', 'Hidden and archived'])
      expect(pages(words), words).toEqual(['Hidden and archived'])
    for (const words of ['a', 'and', 'tasks', 'checkout', 'archived checkout']) expect(pages(words), words).toEqual([])
  })
})

describe('all that is hidden and archived', () => {
  const old = archive(hide(over('Both')), NOW - DAY)
  const all = putAwayOf([
    over('Seen'),
    hide(over('Pay'), NOW - HOUR),
    old,
    archive(over('ငွေချေ', NOW, { in: 'app' }), NOW - 2 * HOUR),
  ])

  test('is one list, what was put away last first, and one that is both is archived', () => {
    expect(all.map(({ task: of, is }) => [of.chat.title, is])).toEqual([
      ['Pay', 'hidden'],
      ['ငွေချေ', 'archived'],
      ['Both', 'archived'],
    ])
    expect(putAwayWords(all)).toBe('1 hidden · 2 archived')
    expect([putAwayWords(all.slice(1)), putAwayWords([])]).toEqual(['2 archived', ''])
  })

  test('is found by its title, its branch and its project, in any order, and by what is chosen', () => {
    const found = (words: string, view = ALL_PUT_AWAY) =>
      titles(foundPutAway(all, view, words, nameOf).map((one) => one.task))
    expect(found('')).toHaveLength(3)
    expect(found('PAY')).toEqual(['Pay'])
    expect(found('mobile ငွေ')).toEqual(['ငွေချေ'])
    expect(found('ငွေ mobile')).toEqual(['ငွေချေ'])
    expect(found('pay mobile')).toEqual([])
    expect(found('', { kinds: ['archived'], projects: [] })).toEqual(['ငွေချေ', 'Both'])
    expect(found('', { kinds: ['archived', 'hidden'], projects: ['shop'] })).toEqual(['Pay', 'Both'])
    expect(found('', { kinds: ['hidden'], projects: ['app'] })).toEqual([])
  })

  test('says how many each project has, and stands by the day, with how many there are of a day also when some are cut', () => {
    const projects = [{ id: 'app' }, { id: 'shop' }, { id: 'web' }]
    expect(projectsOfPutAway(all, projects)).toEqual([
      { project: { id: 'shop' }, count: 2 },
      { project: { id: 'app' }, count: 1 },
    ])
    // In the middle of a day, so that nothing of it is on another one.
    const noon = new Date(2026, 11, 31, 12).getTime()
    const many = putAwayOf([
      ...Array.from({ length: 4 }, (_, n) => archive(over(`New ${n}`), noon - n * 60_000)),
      ...Array.from({ length: 3 }, (_, n) => archive(over(`Before ${n}`), noon - DAY - n * 60_000)),
      archive(over('Last year'), new Date(2025, 11, 8, 9).getTime()),
    ])
    const days = (most: number) => putAwayByDay(many, most, noon).map(({ day, count, put }) => [day, count, put.length])
    expect(days(50)).toEqual([
      ['Today', 4, 4],
      ['Yesterday', 3, 3],
      ['Dec 8, 2025', 1, 1],
    ])
    expect(days(5)).toEqual([
      ['Today', 4, 4],
      ['Yesterday', 3, 1],
    ])
    expect(days(4)).toEqual([['Today', 4, 4]])
  })

  test('has the hidden projects too, by the same words, and none of them as archived', () => {
    const projects = [
      { id: 'shop', name: 'ဆိုင်', path: '/shop', hiddenAt: 3 },
      { id: 'app', name: 'mobile-app', path: '/app', hiddenAt: 5 },
      { id: 'web', name: 'website', path: '/web', hiddenAt: null },
    ] as Project[]
    const names = (words: string, view = ALL_PUT_AWAY) =>
      hiddenProjectsOf(projects, view, words).map(({ name }) => name)
    expect(names('')).toEqual(['mobile-app', 'ဆိုင်'])
    expect([names('mobile'), names('website')]).toEqual([['mobile-app'], []])
    expect(names('', { kinds: ['archived'], projects: [] })).toEqual([])
    expect(names('', { kinds: [], projects: ['shop'] })).toEqual(['ဆိုင်'])
  })
})
