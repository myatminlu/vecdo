import { describe, expect, it } from 'vitest'
import {
  back,
  backToPage,
  besideOf,
  closed,
  type Frame,
  followed,
  frameAt,
  gone,
  goTo,
  MOST_UNDER,
  opened,
  returned,
  toPage,
  turnedTo,
  viewsOf,
  withBack,
  without,
} from '../src/renderer/shell/frame.ts'
import type { Route } from '../src/renderer/shell/plan.ts'

const BOARD: Route = { kind: 'board' }
const board = frameAt(BOARD)
const pageOf = ({ page: { route } }: Frame): string => (route.kind === 'task' ? route.workspaceId : route.kind)
const trailOf = (frame: Frame) => frame.trail.map(({ workspaceId }) => workspaceId)
/** What lies where, by the numbers of the views. */
const lying = (frame: Frame) => viewsOf(frame).map(({ view, is }) => `${view} ${is}`)
const isGone = (...ids: string[]) => ({ has: (id: string) => ids.includes(id) })
const stays = (route: Route) => route

describe('what stands in the frame of the window', () => {
  it('shows a task beside the page, and only the page is there again once it is closed', () => {
    const one = opened(board, 'a')
    expect([pageOf(one), besideOf(one), lying(one)]).toEqual(['board', 'a', ['0 page', '1 beside']])
    // It is there until it has slid out.
    const leaving = closed(one)
    expect([besideOf(leaving), lying(leaving)]).toEqual([null, ['0 page', '1 leaves']])
    expect(lying(gone(leaving, { view: 1, workspaceId: 'a' }))).toEqual(['0 page'])
    expect(lying(closed(one, false))).toEqual(['0 page'])
    expect(closed(board)).toBe(board)
  })

  it('changes only what is in the panel when another task is pressed on the page', () => {
    const two = opened(opened(board, 'a'), 'b')
    // In the same view, so that the panel does not come in once more.
    expect([trailOf(two), lying(two)]).toEqual([['b'], ['0 page', '1 beside']])
    // What is on the screen already stays as it is, with its way back.
    expect(opened(two, 'b')).toBe(two)
    const way = followed(two, 'c')
    expect(opened(way, 'c')).toBe(way)
    // Pressed on the page it is no way back any more: the user looks at that task, and not at where it came from.
    expect(trailOf(opened(way, 'b'))).toEqual(['b'])
  })

  it('goes on from a chat in the panel and back again, and never in a circle', () => {
    const part = followed(opened(board, 'main'), 'part')
    expect([trailOf(part), lying(part)]).toEqual([
      ['main', 'part'],
      ['0 page', '1 under', '2 beside'],
    ])
    // The one before is as it was, in its own view.
    expect(lying(back(part))).toEqual(['0 page', '1 beside'])
    expect(trailOf(followed(followed(part, 'other'), 'main'))).toEqual(['main'])
    expect(followed(part, 'part')).toBe(part)
    const first = opened(board, 'main')
    expect(back(first)).toBe(first)
    // So many wait under it at most. What was before them comes back in a new view.
    const long = ['b', 'c', 'd', 'e', 'f'].reduce(followed, opened(board, 'a'))
    expect(trailOf(long)).toHaveLength(6)
    expect(lying(long).filter((one) => one.endsWith('under'))).toHaveLength(MOST_UNDER)
  })

  it('never lets the chat that slides out take the place of one that comes', () => {
    const again = opened(closed(opened(board, 'a')), 'a')
    expect(lying(again)).toEqual(['0 page', '2 beside'])
    // The time of the one before is over by then, and says nothing of this one.
    expect(gone(again, { view: 1, workspaceId: 'a' })).toBe(again)
  })

  it('gives a chat the whole page in the view that it has, and Back gives the page before it back', () => {
    const whole = toPage(followed(opened(board, 'main'), 'part'))
    expect([pageOf(whole), trailOf(whole), lying(whole)]).toEqual(['part', [], ['0 under', '2 page']])
    const before = backToPage(whole)
    expect([pageOf(before), lying(before)]).toEqual(['board', ['0 page']])
    expect(backToPage(before)).toBe(before)
    expect(toPage(board)).toBe(board)
    // A new view has a number of its own, so that it is never one of those that were there.
    expect(lying(opened(before, 'a'))).toEqual(['0 page', '3 beside'])
  })

  it('never goes back to the page where the user is, and not through all that they opened', () => {
    const inMain = toPage(opened(board, 'main'))
    const inPart = toPage(opened(inMain, 'part'))
    const again = toPage(opened(inPart, 'main'))
    expect([pageOf(again), again.behind.map(({ route }) => route)]).toEqual([
      'main',
      [BOARD, { kind: 'task', workspaceId: 'part' }],
    ])
    const long = ['a', 'b', 'c', 'd', 'e'].reduce((frame, id) => toPage(opened(frame, id)), board)
    expect(long.behind).toHaveLength(MOST_UNDER)
  })

  it('gives Vecdo Bot its page from the Board, and Back gives the Board back as it was', () => {
    const beside = opened(board, 'a')
    const page = withBack(beside, { kind: 'bot' })
    expect([pageOf(page), besideOf(page), lying(page)]).toEqual(['bot', null, ['0 under', '2 page']])
    expect(lying(backToPage(page))).toEqual(['0 page'])
    expect(pageOf(backToPage(page))).toBe('board')
    // Back and forth leaves no row of the same pages behind it.
    const again = withBack(opened(backToPage(page), 'b'), { kind: 'bot' })
    expect(again.behind.map(({ route }) => route.kind)).toEqual(['board'])
    expect(withBack(again, { kind: 'board' }).behind.map(({ route }) => route.kind)).toEqual(['bot'])
  })

  it('goes to another page with nothing beside it, and turns the same page without touching the rest', () => {
    const open = followed(opened(toPage(opened(board, 'a')), 'b'), 'c')
    const other = goTo(open, { kind: 'ideas' })
    expect([pageOf(other), lying(other)]).toEqual(['ideas', ['1 page']])
    const accounts = opened(frameAt({ kind: 'accounts', adding: false }), 'a')
    const adding = turnedTo(accounts, { kind: 'accounts', adding: true })
    expect([adding.page.route, lying(adding)]).toEqual([{ kind: 'accounts', adding: true }, ['0 page', '1 beside']])
  })

  it('comes back from Settings to the page with the chat that was beside it', () => {
    const before = followed(opened(board, 'main'), 'part')
    const settings = goTo(before, { kind: 'settings', page: 'general' })
    const after = returned(opened(settings, 'other'), before)
    expect([pageOf(after), trailOf(after)]).toEqual(['board', ['main', 'part']])
    const numbers = viewsOf(after).map(({ view }) => view)
    expect(new Set(numbers).size).toBe(3)
    expect(Math.min(...numbers.slice(1))).toBeGreaterThan(3)
  })

  it('lets a task go that is gone, and shows what was open before it', () => {
    const open = followed(opened(toPage(opened(board, 'a')), 'b'), 'c')
    expect(trailOf(without(open, isGone('c'), stays))).toEqual(['b'])
    expect(trailOf(without(open, isGone('b', 'c'), stays))).toEqual([])
    expect(without(open, isGone('x'), stays)).toBe(open)
    // One that had the whole page gives it back to what waits under it, in the view that it has there. What is beside it
    // stays.
    const project: Route = { kind: 'project', projectId: 'shop' }
    const instead = (route: Route) => (route.kind === 'task' && route.workspaceId === 'a' ? project : route)
    const left = without(open, isGone('a'), instead)
    expect([left.page, left.behind, trailOf(left)]).toEqual([board.page, [], ['b', 'c']])
    // Where nothing waits, the page goes where the window says.
    const alone = without(opened(frameAt({ kind: 'task', workspaceId: 'a' }), 'b'), isGone('a'), instead)
    expect([alone.page.route, trailOf(alone)]).toEqual([project, ['b']])
    // Both gone at once: it is the page before them.
    const both = without(toPage(opened(toPage(opened(board, 'a')), 'b')), isGone('a', 'b'), instead)
    expect([both.page, both.behind]).toEqual([board.page, []])
    // Nor does anybody go back to one that is gone.
    const deep = toPage(opened(toPage(opened(board, 'a')), 'b'))
    expect(without(deep, isGone('a'), stays).behind.map(({ route }) => route)).toEqual([BOARD])
  })

  it('always has its views in the order in which they came, so that none of them moves', () => {
    const frames = [
      followed(opened(board, 'a'), 'b'),
      toPage(followed(opened(board, 'a'), 'b')),
      opened(toPage(opened(board, 'a')), 'b'),
      closed(followed(opened(toPage(opened(board, 'a')), 'b'), 'c')),
      back(followed(opened(backToPage(toPage(opened(board, 'a'))), 'b'), 'c')),
    ]
    for (const frame of frames) {
      const numbers = viewsOf(frame).map(({ view }) => view)
      expect(numbers).toEqual([...numbers].sort((a, b) => a - b))
      expect(new Set(numbers).size).toBe(numbers.length)
      expect(frame.next).toBeGreaterThan(Math.max(...numbers))
    }
  })
})
